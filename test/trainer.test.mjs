// The item trainer's simulation (tools/dlmod/trainer). The tests read the numbers from data.json,
// so a balance patch does not break them; what they check is that every rule runs and that the
// game's formulas come out right.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { ABILITIES } from "../tools/dlmod/trainer/abilities.mjs";
import { STATUS, Sim, imbuable, imbueSlot, investment, itemRules, itemState } from "../tools/dlmod/trainer/engine.mjs";
import { ITEMS } from "../tools/dlmod/trainer/items.mjs";
import { facts, imbueDiff, score, statDiff, withItem } from "../tools/dlmod/trainer/probe.mjs";
import { SCENARIOS } from "../tools/dlmod/trainer/scenarios.mjs";
import { STATES, TEXT } from "../tools/dlmod/trainer/text.mjs";

const read = name => fs.readFileSync(new URL("../tools/dlmod/trainer/" + name, import.meta.url), "utf8");
const data = JSON.parse(read("data.json"));
const item = cls => data.items.find(i => i.cls === "upgrade_" + cls);
const near = (a, b, slack = 1e-6) => assert.ok(Math.abs(a - b) <= slack * Math.max(1, Math.abs(b)), `${a} is not ${b}`);
const fight = (me = {}, foe = {}, more = {}, options = {}) => new Sim(data, {
  immortal: true, ...more,
  units: [{ id: "me", role: "me", hero: "hero_haze", level: 20, ...me }, { id: "foe", role: "enemy", hero: "hero_inferno", level: 20, x: 6, ...foe }, ...(more.others || [])],
}, options);
const finite = sim => { for (const u of sim.units) for (const [k, v] of Object.entries({ ...u.S, hp: u.hp, x: u.x, y: u.y, ammo: u.ammo, stamina: u.stamina })) assert.ok(Number.isFinite(v), `${u.hero.name[0]}: ${k} is ${v}`); };

test("the data is whole", t => {
  assert.ok(data.items.length > 100 && data.heroes.length > 30);
  for (const h of data.heroes) for (const a of h.abilities) assert.ok(data.abilities[a], `${h.name[0]}: ${a}`);
  // New ones may come with a game update before anybody writes their rules: the page says so.
  for (const i of data.items) if (itemState(i) === "stats") t.diagnostic(`${i.name[0]} (${i.cls}) has no rules: only its stats count`);
  for (const [cls, a] of Object.entries(data.abilities)) if (!ABILITIES[cls]) t.diagnostic(`${a.name[0]} (${cls}) has no rules`);
});

test("the rules read values that exist", () => {
  const source = read("items.mjs");
  for (const key of Object.keys(ITEMS)) {
    const i = item(key), body = source.match(new RegExp(`^  ${key}: ([\\s\\S]*?)\\n  (?=[a-z_0-9]+:|//)`, "m"))?.[1] || "";
    if (i) for (const [, name] of body.matchAll(/"([A-Z][A-Za-z]+)"/g)) assert.ok(i.props[name], `${key} reads ${name}`);
  }
  for (const [cls, spec] of Object.entries(ABILITIES)) {
    const a = data.abilities[cls];
    if (a) for (const [, name] of JSON.stringify([...spec, spec.range, spec.leech]).matchAll(/"([A-Z][A-Za-z]+)"/g)) assert.ok(a.props[name], `${cls} reads ${name}`);
  }
});

test("every ability can be used", () => {
  for (const h of data.heroes) h.abilities.forEach((cls, slot) => {
    const spec = ABILITIES[cls];
    if (!spec) return;
    const sim = fight({ hero: h.cls, tiers: [3, 3, 3, 3], order: { shoot: !!spec.passive, cast: [0, 1, 2, 3].map(i => i === slot) } }, { x: 4 }, { others: [{ id: "ally", role: "ally", hero: "hero_dynamo", level: 20, x: 2, y: 2, hpPct: 0.5 }] }, { quiet: true });
    let cast = false;
    for (let n = 0; n < 120; n++) { sim.step(); cast ||= sim.events.splice(0).some(e => e.type === "cast" && e.from === "me"); }
    assert.ok(spec.passive || cast, `${h.name[0]} never uses ${data.abilities[cls].name[0]}`);
    finite(sim);
  });
});

test("every item can be worn and used, by all sides", () => {
  for (const i of data.items) {
    const all = { shoot: true, use: true, headshots: 0.4, cast: [true, true, true, true] };
    const sim = fight({ items: [i.cls], order: all }, { items: [i.cls], order: { ...all, melee: "heavy" } }, { others: [{ id: "ally", role: "ally", hero: "hero_dynamo", level: 20, items: [i.cls], y: 2, hpPct: 0.4, order: { use: true, shoot: true } }] }, { quiet: true });
    sim.runFor(12);
    finite(sim);
  }
});

test("an item's page says what the item does", () => {
  const build = { hero: "hero_gigawatt", level: 20, tiers: [1, 1, 1, 1], items: [], imbue: {} };
  const seen = (key, side, kind) => facts(data, build, "upgrade_" + key)[side].filter(f => f.kind === kind);
  assert.ok(seen("toxic_bullets", "enemy", "effect").some(f => f.dot && f.mods?.healIn < 0), "Toxic Bullets bleeds and cuts healing");
  assert.ok(seen("divine_barrier", "ally", "barrier").length, "Divine Barrier shields a teammate");
  assert.ok(seen("cloaking_device_active", "me", "effect").some(f => f.status === "stealth"), "Shadow Weave hides you");
  assert.ok(seen("unstoppable", "me", "effect").some(f => f.status === "unstoppable"));
});

test("bullets: weapon damage, resist and headshots", () => {
  const sim = fight({ items: ["upgrade_rapid_rounds"] }, { items: ["upgrade_bullet_armor"] }), me = sim.unit("me"), foe = sim.unit("foe"), gun = me.hero.gun;
  const spent = item("rapid_rounds").cost, wp = investment(data, "weapon", spent) / 100;
  near(me.S.wp, wp);
  near(me.S.bullet, gun.damage + data.levels[19][1] * me.hero.perBoon.BASE_BULLET_DAMAGE_FROM_LEVEL);
  const before = foe.hp;
  sim.bulletHit(me, foe, { crit: false, wp: 0, flat: 0, extra: 0, mult: 1, extraTargets: [] }, 1, gun);
  near(before - foe.hp, me.S.bullet * gun.bullets * (1 + wp) * (1 - foe.S.bres));
  const hurt = foe.hp;
  sim.bulletHit(me, foe, { crit: true, wp: 0, flat: 0, extra: 0, mult: 1, extraTargets: [] }, 1, gun);
  near(hurt - foe.hp, (before - hurt) * (1 + (gun.crit - 1) * (foe.hero.stats.crit_damage_received_scale ?? 1)));
});

test("resists multiply, and what shreds them comes off at the end", () => {
  const sim = fight(), foe = sim.unit("foe"), me = sim.unit("me"), own = foe.S.bres;
  sim.effect(foe, { src: "a", by: foe, mods: { bres: 0.3 }, dur: 9 }); sim.effect(foe, { src: "b", by: foe, mods: { bres: 0.2 }, dur: 9 });
  near(foe.S.bres, 1 - (1 - own) * 0.7 * 0.8);
  sim.effect(foe, { src: "c", by: me, bad: true, mods: { bshred: 0.1 }, dur: 9 });
  near(foe.S.bres, 1 - (1 - own) * 0.7 * 0.8 - 0.1);
});

test("cooldown reductions multiply; debuff resist shortens debuffs", () => {
  const sim = fight(), me = sim.unit("me"), foe = sim.unit("foe"), base = me.cooldown(0);
  sim.effect(me, { src: "a", by: me, mods: { cdr: 0.2 }, dur: 9 }); sim.effect(me, { src: "b", by: me, mods: { cdr: 0.1 }, dur: 9 });
  near(me.cooldown(0), base * 0.8 * 0.9);
  sim.effect(me, { src: "c", by: me, mods: { tenacity: 0.4 }, dur: 9 });
  near(sim.effect(me, { src: "d", by: foe, bad: true, status: "silence", dur: 2 }).until - sim.time, 2 * 0.6);
});

test("states stop what the page says they stop", () => {
  for (const s of Object.keys(STATUS)) assert.ok(STATES[s], `${s} has a name`);
  const sim = fight({ items: ["upgrade_unstoppable"] }), me = sim.unit("me"), foe = sim.unit("foe");
  sim.effect(me, { src: "x", by: foe, bad: true, status: "silence", key: "s", dur: 3 });
  assert.equal(sim.cast(me, 0, foe), "stopped");
  assert.equal(sim.use(me, "upgrade_unstoppable"), "", "items still work under a silence");
  sim.step();
  assert.equal(me.stops("cast"), false, "Unstoppable holds the silence off");
});

test("the other team cannot see a stealthed hero until they attack", () => {
  const sim = fight({ items: ["upgrade_cloaking_device_active"] }, { x: 45 }), me = sim.unit("me"), foe = sim.unit("foe");
  sim.use(me, "upgrade_cloaking_device_active"); sim.runFor(2);
  assert.ok(sim.hidden(me, foe));
  foe.order.shoot = true;
  sim.events.length = 0; sim.runFor(1);
  assert.ok(!sim.events.some(e => e.type === "shot" && e.from === "foe"), "nobody shoots at what they cannot see");
  sim.unit("me").order.shoot = true; sim.runFor(0.2);
  assert.ok(!sim.hidden(me, foe));
});

test("imbuing changes the chosen ability alone", () => {
  const i = item("magic_tempo") || data.items.find(i => i.imbue === "imbue_modifier_value"), build = { hero: "hero_haze", level: 20, tiers: [0, 0, 0, 0], items: [], imbue: {} };
  assert.ok(imbueDiff(data, build, i.cls, 0).some(r => r.name === "AbilityCooldown" && r.to < r.from));
  const sim = fight({ items: [i.cls], imbue: { [i.cls]: 1 } }), plain = fight();
  near(sim.unit("me").cooldown(0), plain.unit("me").cooldown(0));
  assert.ok(sim.unit("me").cooldown(1) < plain.unit("me").cooldown(1));
  for (const x of data.items.filter(x => x.imbue)) for (const h of data.heroes) assert.ok([0, 1, 2, 3].every(s => !imbuable(data, x, h.cls, s)) || imbuable(data, x, h.cls, imbueSlot(data, x, h.cls, 3)));
});

test("the same seed plays the same fight, and items change it", () => {
  const setup = { units: [{ id: "me", role: "me", hero: "hero_haze", level: 20, order: { shoot: true, headshots: 0.3 } }, { id: "e", role: "enemy", hero: "hero_atlas", level: 20, x: 7 }], immortal: true };
  const a = score(data, setup, "me", 8);
  assert.deepEqual(a, score(data, setup, "me", 8));
  assert.ok(score(data, withItem(setup, "me", "upgrade_rapid_rounds"), "me", 8).dps > a.dps);
  assert.ok(statDiff(data, setup.units[0], "upgrade_rapid_rounds").some(r => r.stat === "fr" && r.to > r.from));
});

test("the scenarios and the page's words", () => {
  const classes = new Set([...data.items, ...data.heroes].map(x => x.cls)), named = new Set([...classes, ...Object.keys(data.abilities)]);
  for (const s of SCENARIOS) {
    for (const u of s.units) for (const cls of [u.hero, ...u.items]) assert.ok(classes.has(cls), `${s.id}: ${cls}`);
    for (const about of s.about) for (const [, c] of about.matchAll(/\[(\w+)\]/g)) assert.ok([c, "upgrade_" + c, "hero_" + c].some(x => named.has(x)), `${s.id}: [${c}]`);
  }
  for (const [key, row] of Object.entries(TEXT)) {
    assert.ok(row.length === 2 && row.every(Boolean), key);
    const marks = s => [...new Set(s.match(/\{\d\}/g))].sort().join();
    assert.equal(marks(row[0]), marks(row[1]), key);
  }
  for (const [, key] of read("app.mjs").matchAll(/\bt\("(\w+)"[,)]/g)) assert.ok(TEXT[key], `app.mjs says ${key}`);
});

// three.js is loaded by the browser, so this only guards the setting: without it a hero of the installed
// game is drawn in inches, lying down in the middle of the arena (issue 25).
test("the installed game's heroes keep their size and place", () => {
  assert.match(read("view.mjs"), /mesh\.bindMode = THREE\.DetachedBindMode; mesh\.bind\(/);
});
