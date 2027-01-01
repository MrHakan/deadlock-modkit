// The item trainer's simulation (tools/dlmod/trainer). The tests read the numbers from data.json,
// so a balance patch does not break them; what they check is that every rule runs and that the
// game's formulas come out right.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { allowed, find, dressed, search } from "../tools/dlmod/trainer/best.mjs";
import { arm, counters } from "../tools/dlmod/trainer/counters.mjs";
import { ABILITIES } from "../tools/dlmod/trainer/abilities.mjs";
import { earned, outfit, popular, published, upgraded } from "../tools/dlmod/trainer/builds.mjs";
import { STATUS, Sim, TICK, imbuable, imbueSlot, index, investment, itemRules, itemState } from "../tools/dlmod/trainer/engine.mjs";
import { GOALS, power } from "../tools/dlmod/trainer/goals.mjs";
import { bestOrder, curve, levelAt, replay, tiersAt, valueAt, wanted } from "../tools/dlmod/trainer/order.mjs";
import { ITEMS } from "../tools/dlmod/trainer/items.mjs";
import { facts, gradeDiff, imbueDiff, score, spellDamage, spellRanking, statChange, statDiff, withItem } from "../tools/dlmod/trainer/probe.mjs";
import { ART, LINE_ICONS, drawing, iconButton } from "../tools/dlmod/trainer/icons.mjs";
import { Recent, SPAN } from "../tools/dlmod/trainer/recent.mjs";
import { beside, called } from "../tools/dlmod/trainer/roster.mjs";
import { ACTIVES, SLOTS, components, invested, isActive, offer, pointsSpent, souls } from "../tools/dlmod/trainer/shop.mjs";
import { EDGE, jump, rush, steer, surge } from "../tools/dlmod/trainer/motion.mjs";
import { moves } from "../tools/dlmod/trainer/moves.mjs";
import { read as readPack, write as writePack } from "../tools/dlmod/trainer/pack.mjs";
import { series, useFree } from "../tools/dlmod/trainer/hero.mjs";
import { bundled, changed, past, span, withOld } from "../tools/dlmod/trainer/patches.mjs";
import { BOUTS, better, bouts } from "../tools/dlmod/trainer/duel.mjs";
import { FACE, SCENARIOS, field, sceneOf } from "../tools/dlmod/trainer/scenarios.mjs";
import { person, readLink, writeLink } from "../tools/dlmod/trainer/share.mjs";
import { Mixer } from "../tools/dlmod/trainer/sound.mjs";
import { STATES, TEXT } from "../tools/dlmod/trainer/text.mjs";
import { loose, upper } from "../tools/dlmod/trainer/view.mjs";

const read = name => fs.readFileSync(new URL("../tools/dlmod/trainer/" + name, import.meta.url), "utf8");
const data = JSON.parse(read("data.json")), book = JSON.parse(read("sounds.json")), history = JSON.parse(read("history.json"));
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

test("every hero's gun shoots as fast as in the game", () => {
  // shots gives when each shot of a magazine falls; the trigger is held, or pulled ever anew.
  const shots = (hero, { items = [], tap = false, seconds = 30 } = {}) => {
    const sim = fight({ hero, items, level: 1, order: { shoot: true } }), me = sim.unit("me"), at = [], clip = me.S.clip;
    for (let n = 0; sim.time < seconds && at.length < clip && !me.reloading; n++) {
      me.order.shoot = !tap || n % 2 === 0; sim.step();
      for (const e of sim.events.splice(0)) if (e.type === "shot" && e.from === "me") at.push(sim.time);
    }
    return { at, me };
  };
  for (const h of data.heroes) {
    const { cycle, burst, burstCycle, spin } = h.gun, name = h.name[0], turn = burst > 1 ? cycle + burst * burstCycle : cycle, { at, me } = shots(h.cls);
    const last = Math.floor((at.length - 1) / burst) * burst;
    if (!spin) { assert.ok(Math.abs((at[last] - at[0]) - last / burst * turn) <= TICK + 1e-6, `${name}: ${last} shots in ${at[last] - at[0]} s`); near(me.S.rps, burst / turn); }
    const tapped = shots(h.cls, { tap: true }).at; // pulling the trigger fast gains nothing
    for (let n = burst; n < tapped.length; n += burst) assert.ok(tapped[n] - tapped[0] >= n / burst * (spin ? spin[0] : turn) - TICK - 1e-6, `${name}: tapped shot ${n} at ${tapped[n]} s`);
  }
  const burst = data.heroes.find(h => h.gun.burst === 3), { gun } = burst;
  const { me } = shots(burst.cls, { items: ["upgrade_rapid_rounds"] });
  near(me.S.rps, 3 / (gun.cycle / (1 + me.S.fr) + 3 * gun.burstCycle)); // only the pause gets shorter
  const one = fight({ hero: burst.cls, order: { shoot: true } }), shooter = one.unit("me"); one.step(); shooter.order.shoot = false; one.runFor(2);
  assert.equal(one.events.filter(e => e.type === "shot").length, 3, "a burst is fired to its end");
  for (const h of data.heroes.filter(h => h.gun.spin)) {
    const { at } = shots(h.cls), [fast, up] = h.gun.spin, full = at.findIndex(t => t > 1 / up + 0.1);
    assert.ok(at[1] - at[0] > h.gun.cycle * 0.8 && Math.abs((at.at(-1) - at[full]) / (at.length - 1 - full) - fast) < 0.01, `${h.name[0]} spins up`);
  }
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

test("the roster finds a hero by either name, and with the arrows", () => {
  const named = s => called(data.heroes, s).map(h => h.cls);
  assert.deepEqual(named("duman"), ["hero_haze"]); assert.deepEqual(named("HAZE"), ["hero_haze"]); assert.deepEqual(named("mo k"), ["hero_krill"]); assert.deepEqual(named("king"), ["hero_ratking"]);
  assert.deepEqual(named("sarmasik"), named("Sarmaşık")); assert.equal(named("zzq").length + named(" ").length, 0);
  for (const h of data.heroes) { assert.ok(named(h.name[0]).includes(h.cls), h.name[0]); for (const k of ["tall", "logo", "back", "card"]) assert.ok(h[k], `${h.name[0]}: ${k}`); }
  const spots = Array.from({ length: 14 }, (_, i) => ({ x: i % 9 * 83, y: Math.floor(i / 9) * 133 })), go = (at, key) => beside(spots, at, "Arrow" + key);
  assert.deepEqual([go(0, "Left"), go(8, "Right"), go(2, "Down"), go(11, "Up"), go(8, "Down"), go(3, "Up")], [0, 9, 11, 2, 13, 3]);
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

test("the free animations hold what heroes do, for bones that heroes have", () => {
  const free = JSON.parse(read("clips.json")); useFree(free);
  assert.match(free.about, /Quaternius.*CC0/);
  for (const name of ["rest", "ready", "run", "jog", "air", "dash", "light", "heavy", "slash", "strike", "parry", "reload", "use", "cast", "stun", "sleep", "lift"]) {
    const c = free.clips[name]; assert.ok(c, name);
    assert.equal(c.q.length, c.frames * free.bones.length * 4, name); assert.equal(c.p.length, c.frames * 4, name);
    for (let i = 0; i < c.q.length; i += 4) assert.ok(Math.abs(Math.hypot(...c.q.subarray(i, i + 4)) - 1) < 2e-3, `${name}: a turn is a turn`);
  }
  for (const b of ["pelvis", "spine_0", "head", "hand_L", "hand_R", "ankle_L", "ball_R"]) assert.ok(free.at.has(b), b);
});

// A game of two bones and a piece of cloth: the hips 40 inches up, and a hand 10 inches to the left that a clip lifts.
const gameOf = more => {
  const at = (x, y, z) => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z], tipped = (x, y, z) => [1, 0, 0, x, 0, 0, -1, y, 0, 1, 0, z], matrices = rows => Buffer.from(new Float32Array(rows.flat()).buffer).toString("base64");
  const names = ["root", "pelvis", "hand_L", "$cloth_0"], parents = [-1, 0, 1, 1], still = [at(0, 0, 0), at(0, 0, 40), at(0, 10, 40), at(3, 0, 30)], clips = { weapon_stand_idle: [still, still], shoot_idle: [still, [still[0], still[1], tipped(0, 10, 50), still[3]]], ...more };
  return async (name, { hero, clip }) => {
    if (hero === "gone") throw new Error("no such hero");
    if (name === "stage/hero") return { skeleton: { names, parents, world: still.flat() } };
    if (name === "clips") return { clips: Object.keys(clips) };
    return { bones: names, parents, frames: clips[clip].length, duration: 0.5, matrices: matrices(clips[clip].flat()) };
  };
};
test("the game's animations come out of the file as they were in the game", async () => {
  const told = [], { blob, heroes, missed } = await writePack(gameOf(), 6969, ["hero_haze", "hero_gone"], () => [["a"], ["b"], ["c"], ["d"]], (...x) => told.push(x));
  assert.equal(heroes, 1); assert.deepEqual(missed, [["hero_gone", "no such hero"]]); assert.deepEqual(told[1], [1, 2, "hero_gone"]);
  const back = await readPack(blob); assert.equal(back.build, 6969); assert.equal(back.heroes.length, 1);
  const [cls, h] = back.heroes[0]; assert.equal(cls, "hero_haze"); assert.deepEqual(h.bones, ["pelvis", "hand_L"]); assert.deepEqual(h.parents, [-1, 0]);
  const near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-3, `${a} is not ${b}`));
  near(h.spots, [0, 1.016, 0, 0, 0.254, 0]); near(h.turns.slice(0, 4).map(v => v * Math.sign(h.turns[3])), [-0.5, -0.5, -0.5, 0.5]); // the hips in metres with y up; the hand as the hips see it, as in the game
  assert.deepEqual(Object.keys(h.clips).sort(), ["rest", "shoot"]); assert.deepEqual(h.clips.rest.turned.concat(h.clips.rest.moved), []);
  const c = h.clips.shoot, last = (list, width) => [...list.slice(-width)]; assert.deepEqual([c.turned, c.moved, c.time], [[1], [1], 0.5]);
  near(last(series(c.moves, 3, 4000), 3), [0, 0.254, 0.254]); near(last(series(c.turns, 4, 16000), 4), [Math.SQRT1_2, 0, 0, Math.SQRT1_2]);
});
test("only whole animation files are taken", async () => {
  const pressed = async json => new Response(new Blob([JSON.stringify(json)]).stream().pipeThrough(new CompressionStream("gzip"))).blob(), { blob } = await writePack(gameOf(), 1, ["hero_haze"], () => []);
  const good = JSON.parse(await new Response(blob.stream().pipeThrough(new DecompressionStream("gzip"))).text()), spoiled = async (change, says) => { const j = structuredClone(good); change(j, j.heroes.hero_haze); await assert.rejects(readPack(await pressed(j)), { message: says }); };
  await assert.rejects(readPack(new Blob(["no"])), { message: "not" });
  await spoiled(j => { j.kind = "x"; }, "not"); await spoiled(j => { j.version = 2; }, "newer");
  await spoiled((_, h) => { h.parents = [1, 0]; }, "not"); await spoiled((_, h) => { h.spots.pop(); }, "not"); await spoiled((_, h) => { delete h.clips.rest; }, "not"); await spoiled((_, h) => { h.clips.shoot.turns = h.clips.shoot.turns.slice(4); }, "not"); await spoiled((_, h) => { h.clips.shoot.moved = [7]; }, "not");
  await assert.rejects(writePack(gameOf(), 1, ["hero_gone"], () => []), { message: "no such hero" });
});

test("a hero moved by hand speeds up, sprints, slows down to shoot and dashes as far as the game says", () => {
  const go = (sim, seconds, x = 0, y = -1) => { const u = sim.unit("me"); for (let n = Math.round(seconds / TICK); n > 0; n--) { steer(sim, u, x, y, TICK); sim.step(); } return Math.hypot(...u.v); };
  const start = (items = [], order = {}) => { const sim = fight({ items, order }); return [sim, sim.unit("me")]; };
  let [sim, me] = start();
  assert.ok(go(sim, TICK) < me.S.speed / 2, "not at full speed at once");
  near(go(sim, 1), me.S.speed + me.S.sprint); near(go(sim, 1, 0, 0), 0);
  sim.damage(sim.unit("foe"), me, 10, "spirit", { src: "x" }); near(go(sim, 1), me.S.speed); near(go(sim, 3), me.S.speed + me.S.sprint); // no sprint for 3 s after being hurt
  [sim, me] = start(["upgrade_sprint_booster"]); assert.ok(me.S.sprint > 2.5); near(go(sim, 0.5), me.S.speed + 2.5, 0.1); near(go(sim, 9), me.S.speed + me.S.sprint);
  [sim, me] = start([], { shoot: true }); near(go(sim, 1), me.S.speed * 0.7);
  [sim, me] = start(["upgrade_fleetfoot_boots"], { shoot: true }); near(go(sim, 1), me.S.speed); // that is what Fleetfoot is for
  const dash = slow => { [sim, me] = start(); if (slow) sim.effect(me, { src: "x", by: me, mods: { dashSlow: slow }, dur: 9 }); assert.equal(rush(sim, me, 0, -3), ""); while (me.rush) go(sim, TICK, 0, 0); return -me.y; };
  assert.ok(dash() > 9.9 && dash() < 11, `${dash()} m`); assert.ok(dash(0.2) < 9);
  [sim, me] = start(); sim.effect(me, { src: "x", by: me, status: "immobilize", dur: 9 }); assert.equal(rush(sim, me, 0, 1), "stopped"); go(sim, 1); near(me.y, 0);
  [sim, me] = start(); go(sim, 3, 1, 0); assert.ok(me.x < 5.01, "not through the enemy at 6 m"); go(sim, 30); assert.ok(Math.hypot(me.x, me.y) <= EDGE + 1e-9);
  finite(sim);
});

test("in control of a hero, jumps, air dashes and dash-jumps cost the game's stamina", () => {
  const start = (items = []) => { const sim = fight({ items }); return [sim, sim.unit("me")]; }, go = (sim, n, x = 0) => { const u = sim.unit("me"); let top = 0; while (n-- > 0) { steer(sim, u, x, 0, TICK); sim.step(); top = Math.max(top, u.z || 0); } return top; };
  let [sim, me] = start(); const full = me.stamina;
  assert.equal(jump(sim, me, 0, 0), ""); assert.ok(me.has("airborne")); near(go(sim, 40), 1.6, 0.1); assert.equal(me.z, 0); assert.ok(!me.has("airborne")); near(me.stamina, full); // a jump is free
  jump(sim, me, 0, 0); go(sim, 4); jump(sim, me, 0, 0); assert.ok(me.stamina < full - 0.9); const left = me.stamina; jump(sim, me, 0, 0); near(me.stamina, left); // once more in the air, not twice
  const at = me.x; surge(sim, me, -1, 0); while (me.rush) go(sim, 1, -1); assert.ok(at - me.x > 7.5 && at - me.x < 8.6, `${at - me.x} m`); assert.ok(me.stamina < left - 0.8); const last = me.x; surge(sim, me, -1, 0); assert.ok(!me.rush, "one air dash"); assert.equal(me.x, last);
  [sim, me] = start(); surge(sim, me, -1, 0); assert.ok(!me.has("airborne")); go(sim, 6, -1); jump(sim, me, -1, 0); assert.ok(me.effects.some(e => e.src === "dashjump")); assert.ok(me.stamina < full - 1.9); assert.ok(Math.hypot(...me.v) > 12, "it keeps the speed of the dash");
  [sim, me] = start(["upgrade_superior_stamina"]); jump(sim, me, 0, 0); go(sim, 2); jump(sim, me, 0, 0); go(sim, 2); const had = me.stamina; jump(sim, me, 0, 0); assert.ok(me.stamina < had - 0.9, "Stamina Mastery adds one");
});

test("who aims by hand hits what the crosshair is on, and nothing else", () => {
  const shots = (aim, order = {}) => { const sim = fight({ order: { shoot: true, accuracy: 0, headshots: 1, ...order } }), me = sim.unit("me"); me.aim = { on: null, crit: false, near: null, yaw: Math.PI / 2, ...aim }; sim.runFor(1); return [sim, me]; };
  let [sim, me] = shots({}); assert.equal(sim.totals("me").damage, 0); assert.ok(me.ammo < me.S.clip, "bullets into the air are gone too"); assert.equal(sim.targetOf(me), null);
  [sim] = shots({ on: "foe", near: "foe" }); const body = sim.totals("me").bullet; assert.ok(body > 0, "no dice");
  [sim] = shots({ on: "foe", near: "foe", crit: true }); assert.ok(sim.totals("me").bullet / body > 1.6);
  [sim, me] = shots({ near: "foe" }, { shoot: false }); assert.equal(sim.targetOf(me).id, "foe"); me.ammo = 3; sim.reload(me); sim.runFor(me.S.reload + 0.2); assert.equal(me.ammo, me.S.clip, "a reload ends without the trigger");
  const foe = sim.unit("foe"); foe.x = 2; foe.y = 0; const hp = foe.hp; me.aim.yaw = -Math.PI / 2; assert.equal(sim.melee(me, false), ""); sim.runFor(1); near(foe.hp, hp, 5); me.aim.yaw = Math.PI / 2; sim.melee(me, false); sim.runFor(0.3); assert.ok(foe.hp < hp - 20);
  finite(sim);
});

// The lists are the clips these heroes have in the game (build 6965), less those that play no part here.
const CLIPS = JSON.parse(fs.readFileSync(new URL("hero-clips.json", import.meta.url), "utf8"));
const movesOf = id => moves(CLIPS[id], data.heroes.find(h => h.cls === "hero_" + id).abilities.map(a => [a, data.abilities[a].name[0], ...(book.sources[a]?.acts || [])]));
test("heroes play their own clips", () => {
  for (const id of Object.keys(CLIPS)) {
    const m = movesOf(id);
    for (const [k, name] of Object.entries(m)) for (const n of [name].flat()) assert.ok(CLIPS[id].includes(n), `${id} ${k}: ${n}`);
    assert.equal(m.run.length, 8); assert.equal(m.cast.length, 4);
    assert.match(m.run[2], /run_e$/); assert.match(m.run[4], /run_s$/);
  }
  const haze = movesOf("haze");
  assert.equal(haze.idle, "weapon_stand_idle"); assert.equal(haze.shoot, "shoot_idle_r");
  assert.equal(haze.cast[0], "ability_sleep_dagger"); assert.equal(haze.cast[3], "ability_bullet_flurry"); // named Bullet Dance on the screen
  assert.equal(movesOf("tengu").idle, "weapon_idle"); // a hero whose clips have the older names
  assert.equal(movesOf("vampirebat").idle, "vampirebat_weapon_stand_idle");
  assert.equal(moves(["ability_goo_ball"], [["x"], ["x"], ["x"], ["x"]]).idle, "", "no clip, no name");
});

// A body with a gun that hangs from the root, as most heroes' do, and a scrap of coat that hangs from nothing.
test("the upper body shoots with the gun, and the coat follows the legs", () => {
  const rows = [["root_motion", -1, 0, 0], ["pelvis", 0, 0, 40], ["spine_0", 1, 0, 45], ["spine_1", 2, 0, 55], ["arm_upper_R", 3, 8, 60], ["leg_upper_R", 1, 5, 38], ["leg_lower_R", 5, 5, 20], ["ankle_R", 6, 5, 4], ["weaponPivot", 0, 9, 50], ["weapon", 8, 9, 50], ["leg_R_IKTARGET", 0, 5, 4], ["$cloth_m0p1", -1, 6, 21]];
  const sk = { names: rows.map(r => r[0]), parents: rows.map(r => r[1]), world: rows.flatMap(([, , y, z]) => [1, 0, 0, 0, 0, 1, 0, y, 0, 0, 1, z]) };
  assert.deepEqual(sk.names.filter((_, i) => upper(sk).bones[i]), ["spine_0", "spine_1", "arm_upper_R", "weaponPivot", "weapon"]);
  assert.equal(sk.names[upper(sk).hips], "pelvis");
  const [[bone, near], ...rest] = loose(sk, new Set(rows.map((_, i) => i).filter(i => i < 11)));
  assert.equal(rest.length, 0); assert.equal(sk.names[bone], "$cloth_m0p1");
  assert.match(sk.names[near[0][0]], /^leg_/); assert.ok(Math.abs(near.reduce((s, [, w]) => s + w, 0) - 1) < 1e-9);
});

test("everything that is heard has a file", t => {
  const known = name => { assert.ok(book.events[name], name); const [db, files] = book.events[name]; assert.ok(files.length && Number.isFinite(db), name); };
  for (const h of data.heroes) for (const k of ["shot", "light", "heavy", "lightHit", "heavyHit"]) known(book.guns[h.cls]?.[k]);
  for (const s of Object.values(book.sources)) for (const k of ["cast", "hit"]) if (s[k]) known(s[k]);
  for (const s of Object.values(book.sources)) for (const [part, name] of Object.entries(s.lasts || {})) { assert.match(part, /^(channel|buff|debuff|zone|end)$/); known(name); }
  for (const k of ["hit", "crit", "kill", "dash", "parry", "parryup", "barrier", "heal"]) known(book.page[k]);
  for (const h of data.heroes) { // everybody can cast, hurt and be chosen
    const said = book.voices[h.cls]; for (const k of ["select", "pain_small", "pain_big", "pain_death", "use_power4"]) assert.ok(Array.isArray(said[k]) ? said[k].length : said[k] > 0, h.cls + " " + k);
  }
  for (const cls of [...Object.keys(data.abilities), ...data.items.filter(i => itemRules(i)?.active).map(i => i.cls)]) if (!book.sources[cls]?.cast && !book.sources[cls]?.hit) t.diagnostic(`${cls} is silent`);
});

test("a fight is heard", () => {
  const heard = [], mixer = new Mixer(book, (name, gain) => { assert.ok(book.events[name], name); assert.ok(gain > 0 && gain <= 1.2); heard.push(name); });
  const sim = fight({ items: ["upgrade_metal_skin"], order: { shoot: true, headshots: 0.3, cast: [true, false, false, false], use: true, melee: "light" } }, { x: 1.5, order: { shoot: true } });
  let shots = 0;
  for (let i = 0; i < 400; i++) { sim.step(); for (const e of sim.events.splice(0)) { if (e.type === "shot" && e.from === "me") shots++; mixer.event(e, sim); } }
  const times = name => heard.filter(n => n === name).length;
  assert.ok(shots > 10); assert.equal(times("Haze.Wpn.Fire.Main"), shots, "every shot");
  for (const name of [book.sources.upgrade_metal_skin.cast, book.sources[data.heroes.find(h => h.cls === "hero_haze").abilities[0]].cast, book.guns.hero_haze.light, book.page.crit, book.guns.hero_inferno.shot]) assert.ok(times(name), name);
  assert.ok(mixer.names([{ hero: "hero_haze", abilities: [], items: ["upgrade_metal_skin"] }]).includes(book.sources.upgrade_metal_skin.cast));
});

test("beams, buffs and debuffs are heard for as long as they last", () => {
  const mixer = new Mixer(book, () => {}), bebop = book.guns.hero_bebop, beam = book.sources.citadel_ability_bebop_laser_beam.lasts;
  const sim = fight({ hero: "hero_bebop", items: ["upgrade_metal_skin", "upgrade_toxic_bullets"], order: { shoot: true } }, { x: 8 }), heard = new Map(); let before = new Map();
  const run = seconds => { for (let i = 0; i < seconds * 20; i++) { sim.step(); const now = mixer.lasting(sim); for (const [k, v] of now) { assert.ok(book.events[v.name] && v.gain > 0 && v.gain <= 1); heard.set(v.name, (heard.get(v.name) || 0) + 0.05); } before = now; } };
  run(3);
  assert.ok(heard.get(bebop.loop) > 2, "the gun"); assert.equal([...before.values()].find(v => v.name === bebop.loop)?.end, bebop.stop);
  assert.ok(heard.get(book.sources.upgrade_toxic_bullets.lasts.debuff) > 0.5, "the bleeding");
  assert.ok(!heard.has(beam.channel)); assert.equal(sim.cast(sim.unit("me"), 3), ""); run(1.5); assert.ok([...before.values()].some(v => v.name === beam.channel && v.end === beam.end), "the hyper beam");
  sim.interrupt(sim.unit("me")); sim.unit("me").order.shoot = false; run(0.5); assert.ok(![...before.values()].some(v => [beam.channel, bebop.loop].includes(v.name)), "all over");
});

test("heroes talk", () => {
  const said = [], mixer = new Mixer(book, () => {}, (hero, lines, who, rank, gain, delay) => { const line = lines.find(l => book.voices[hero][l]); assert.ok(gain > 0 && gain <= 1 && delay >= 0); if (line) said.push([who, line, rank]); });
  const sim = fight({ items: ["upgrade_metal_skin"], order: { shoot: true, cast: [true, false, false, true], use: true } }, { x: 3, level: 1, order: { shoot: true } });
  for (let i = 0; i < 800; i++) { sim.step(); for (const e of sim.events.splice(0)) mixer.event(e, sim); }
  const has = (who, line) => said.filter(s => s[0] === who && s[1] === line).length;
  for (const [who, line] of [["me", "use_power1"], ["me", "use_power4"], ["me", "use_metal_skin"], ["foe", "pain_death"]]) assert.ok(has(who, line), `${who} ${line}: ${JSON.stringify(said)}`);
  assert.ok(said.some(([who, line]) => who === "me" && /^kill/.test(line)));
  assert.ok(said.length < 60, "but not all the time");
  const lines = mixer.lines([{ hero: "hero_haze", abilities: [], items: ["upgrade_metal_skin"] }, { hero: "hero_kelvin", abilities: [], items: [] }]).map(String);
  for (const l of ["hero_haze,kill_kelvin", "hero_haze,use_metal_skin", "hero_kelvin,kill_haze"]) assert.ok(lines.includes(l), l);
  assert.ok(!lines.includes("hero_haze,use_power3"), "what they have no words for");
});

test("items as they were before a patch", () => {
  const sample = { clientVersion: 9, labels: [["Cooldown", "Dolum", "", "s"]], items: [{ cls: "a", cost: 800, props: { AbilityCooldown: { v: 40, l: 0 }, Heal: { v: 5, s: [1.25, "sp", []], l: 0 }, New: { v: 1, l: 0 } } }, { cls: "b", cost: 800, props: {} }] };
  const patches = { patches: [{ build: 9, date: "", items: { a: { props: { AbilityCooldown: { v: 30 }, New: null } }, gone: { cost: 1 } } }, { build: 7, date: "", items: { a: { cost: 500, props: { Heal: { v: 5, s: [1, "sp", []] }, Lost: { v: 2, l: ["Lost", "Kayıp", "", ""] } } } } }] };
  const [last, first] = past(sample, patches).get("a"), today = sample.items[0];
  assert.deepEqual([last.item.cost, last.item.props.AbilityCooldown.v, last.item.props.New, last.item.props.Heal.s[0]], [800, 30, undefined, 1.25]);
  assert.deepEqual([first.item.cost, first.item.props.AbilityCooldown.v, first.item.props.Heal.s[0], sample.labels[first.item.props.Lost.l][1]], [500, 30, 1, "Kayıp"]);
  assert.equal(today.props.AbilityCooldown.v, 40, "today's item stays as it is");
  assert.deepEqual(changed(last.item, today).map(r => [r.name, r.part, r.from, r.to]), [["AbilityCooldown", "v", 30, 40], ["New", "v", undefined, 1]]);
  assert.deepEqual(changed(first.item, today).map(r => r.part), ["cost", "v", "sp", "v", "v"]);
  assert.equal(past(sample, patches, 8).get("a").length, 1, "an older game does not have the newest patch");
  assert.equal(withOld(sample, first.item).items[0].cost, 500);
  assert.equal(past(sample, { patches: [bundled(10, [{ cls: "a", name: "AbilityCooldown", prop: { v: 40 } }])] }).get("a")[0].item.props.AbilityCooldown.v, 40);
  assert.equal(span(15, last.item, today), 90); assert.equal(span(15, { props: {} }), 15);
});

test("every older item plays, and differs from today's in something the page can name", () => {
  for (const [cls, list] of past(data, history)) for (const { item, patch } of list) {
    const rows = changed(item, data.items.find(i => i.cls === cls));
    if (item === list[0].item) assert.ok(rows.length, `${cls} before ${patch.build}`);
    for (const r of rows) assert.ok(r.part === "cost" || data.labels[r.l]?.[0], `${cls} ${r.name}`);
    for (const r of rows) assert.ok(["cost", "v"].includes(r.part) || TEXT["per_" + r.part], `${cls} grows with ${r.part}`);
    const old = withOld(data, item), order = { shoot: true, use: true, headshots: 0.4, cast: [true, true, true, true] };
    const sim = new Sim(old, { immortal: true, units: [{ id: "me", role: "me", hero: "hero_haze", level: 20, items: [cls], order }, { id: "foe", role: "enemy", hero: "hero_atlas", level: 20, x: 8, items: [cls], order }] });
    sim.runFor(8);
    finite(sim);
  }
});

// --- links ---
const known = { ix: index(data), levels: data.levels.length, scenes: SCENARIOS.map(s => s.id) };
const page = (units, more = {}) => ({ scenario: "duel", auto: false, immortal: true, imbueSlot: 2, item: null, trying: null, face: "me", pov: null, selected: "me", units, rival: null, ...more });

test("a link opens the same build and scene", () => {
  const imbued = data.items.find(i => i.imbue).cls, items = data.items.slice(0, 12).map(i => i.cls).filter(c => c !== imbued);
  const state = page([
    person("me", "me", "hero_haze", { level: 31, tiers: [0, 3, 2, 1], items: [...items, imbued], imbue: { [imbued]: 3 }, hpPct: 0.35, order: { shoot: true, headshots: 0.55, accuracy: 0.8, melee: "heavy", cast: [true, false, false, true], use: true, move: "approach", target: "e2", parry: true, dash: true } }),
    person("a1", "ally", "hero_dynamo", { x: -2, y: 4, order: { melee: "light", move: "retreat" } }),
    person("e2", "enemy", "hero_atlas", { level: 1, x: 7.25, y: -3.5, order: { target: "a1", headshots: 0, accuracy: 0 } }),
  ], { item: imbued, trying: imbued, face: "sees", pov: "e2", auto: true });
  for (const s of state.units) for (const c of s.items) if (data.items.find(i => i.cls === c).imbue) s.imbue[c] ??= 0;
  const link = writeLink(state);
  assert.deepEqual(readLink("#" + link, known), { lost: 0, state });
  assert.deepEqual(readLink("#" + encodeURIComponent(link), known).state, state, "a chat app may escape it");
  assert.match(link, /^[\w=/.,-]+[a-z0-9]$/, "nothing in it that ends a link in a chat");
  assert.ok(link.length < 700, `${link.length} characters`);
});

test("links that were given out keep their meaning", () => {
  const { state } = readLink("#b=1/group.it2.toxic_bullets.enemy/me.haze.20.1111.toxic_bullets.s1/e1.atlas.20.1111......900.-250", known);
  assert.deepEqual([state.scenario, state.auto, state.immortal, state.imbueSlot, state.item, state.trying, state.face], ["group", false, true, 2, "upgrade_toxic_bullets", "upgrade_toxic_bullets", "enemy"]);
  const [me, foe] = state.units;
  assert.deepEqual([me.hero, me.items, me.order.shoot, me.order.cast, me.order.headshots], ["hero_haze", ["upgrade_toxic_bullets"], true, [true, false, false, false], 0.1]);
  assert.deepEqual([foe.role, foe.hero, foe.x, foe.y], ["enemy", "hero_atlas", 9, -2.5]);
});

test("a link takes over nothing the page does not know", () => {
  for (const bad of ["", "#", "#b=1", "#b=1/", "#b=2/duel/me.haze", "#b=1/duel/me.nobody", "#b=1/duel/e1.haze", "#b=1/%E0%A4%A", "#t=abc"]) assert.equal(readLink(bad, known), null, bad);
  const { lost, state } = readLink('#b=1/<b>.x."onload.zz.e9/me.haze.999.9x.gone_item,toxic_bullets,toxic_bullets-7.?.-5.1e999.NaN.1e9.-1e9.e7/me.haze/e1.nobody/e1"><i>.haze/e1.haze/e1.atlas', known);
  assert.equal(lost, 1);
  assert.deepEqual(state, page([person("me", "me", "hero_haze", { level: 36, items: ["upgrade_toxic_bullets"], hpPct: 0.05, x: 100, y: -100 }), person("e1", "enemy", "hero_haze")], { scenario: SCENARIOS[0].id, immortal: false, imbueSlot: 0 }));
  new Sim(data, state).step();
});

// --- the shop, the cards and what is invested ---
test("a link keeps the rival of a duel apart from who is on the field", () => {
  const build = hero => { const { level, tiers, items, imbue } = person("", "", hero, { level: 24, tiers: [3, 0, 2, 1], items: ["upgrade_magic_reach", "upgrade_fervor"], imbue: { upgrade_magic_reach: 2 } }); return { hero, level, tiers, items, imbue }; };
  const state = page([person("me", "me", "hero_haze"), person("e1", "enemy", "hero_atlas", { x: 8 })], { rival: build("hero_wraith") });
  const link = writeLink(state);
  assert.deepEqual(readLink(link, known), { lost: 0, state });
  assert.match(link, /^b=1\/[^/]+\/me\.haze[^/]*\/r1\.wraith/, "after you, where pages that know no duels skip it");
  assert.equal(readLink(writeLink({ ...state, scenario: FACE }), known).state.scenario, FACE);
  assert.notEqual(readLink(writeLink({ ...state, scenario: FACE, rival: null }), known).state.scenario, FACE, "nobody to meet");
});

test("a duel finds the better build, whichever side it is on", () => {
  const build = (items, hero = "hero_haze") => ({ hero, level: 20, tiers: [1, 1, 1, 1], items: items.map(i => "upgrade_" + i), imbue: {} });
  const run = (a, b) => [...bouts(data, a, b)].filter(Boolean), bare = build([]), armed = build(["rapid_rounds", "fervor", "vampire", "headshot_booster"]);
  const rows = run(bare, armed), back = run(armed, bare), wins = (l, n) => l.filter(r => r.better === n).length;
  assert.deepEqual(rows.map(r => r.id), [FACE, ...BOUTS.map(s => s.id)]);
  assert.ok(wins(rows, 1) > rows.length / 2 && wins(rows, -1) <= 1, JSON.stringify(rows.map(r => [r.id, r.better])));
  assert.deepEqual(back.map(r => r.better), rows.map(r => 0 - r.better || 0));
  assert.ok(run(armed, armed).every(r => r.better === 0), "a build is as good as itself");
  const end = (won, died, wonAt, dps) => ({ n: 3, won, died, wonAt, dps });
  assert.equal(better(end(1, 2, 9, 500), end(2, 1, 20, 100)), 1, "wins before damage");
  assert.equal(better(end(0, 3, 0, 500), end(0, 0, 0, 100)), 1, "alive before damage");
  assert.equal(better(end(3, 0, 9, 500), end(3, 0, 12, 600)), -1, "the faster win");
  assert.deepEqual(field(sceneOf("support"), 12).map(u => [u.id, u.level, u.order.target]), [["a1", 12, null], ["e1", 12, "a1"], ["e2", 12, "a1"]]);
});

const shop = index(data);

test("the shop fills twelve slots and no more than four active items", () => {
  const plain = data.items.filter(i => !isActive(i) && !i.from && souls(i)), active = data.items.filter(i => isActive(i) && !i.from && souls(i));
  let items = [];
  for (const i of active.slice(0, ACTIVES)) items = offer(shop, items, i.cls).items;
  assert.equal(items.length, ACTIVES);
  assert.equal(offer(shop, items, active[ACTIVES].cls).why, "actives");
  for (const i of plain.slice(0, SLOTS - ACTIVES)) { const o = offer(shop, items, i.cls); assert.equal(o.why, ""); assert.equal(o.price, i.cost); items = o.items; }
  assert.equal(items.length, SLOTS);
  assert.equal(offer(shop, items, plain[SLOTS].cls).why, "slots");
  assert.equal(offer(shop, items, items[3]).why, "owned");
});

test("an upgrade takes its component's slot and costs the difference", () => {
  const item = data.items.find(i => i.from && souls(i) && !isActive(i)), [part] = item.from, before = data.items.find(i => i.cls !== part && !i.from && i.cls !== item.cls).cls;
  const o = offer(shop, [part, before], item.cls);
  assert.deepEqual([o.why, o.used, o.items, o.price], ["", [part], [item.cls, before], item.cost - shop.items.get(part).cost]);
  assert.equal(offer(shop, o.items, part).why, "component", "what was used up cannot be bought again");
  const full = [part, ...data.items.filter(i => !i.from && i.cls !== part && !isActive(i) && !components(shop, item.cls).has(i.cls)).slice(0, SLOTS - 1).map(i => i.cls)];
  assert.equal(offer(shop, full, item.cls).why, "", "a full build still takes an upgrade");
});

test("investments follow the game's steps", () => {
  assert.deepEqual(invested(data, "weapon", 0), { bonus: 0, next: data.investment.weapon[0], share: 0 });
  for (const slot of ["weapon", "vitality", "spirit"]) for (const souls of [0, 799, 800, 5000, 99999]) assert.equal(invested(data, slot, souls).bonus, investment(data, slot, souls));
  const [[first], [second]] = data.investment.spirit, top = invested(data, "spirit", 99999);
  assert.deepEqual([invested(data, "spirit", (first + second) / 2).share, top.next, top.share], [0.5, null, 1]);
  assert.equal(pointsSpent([0, 1, 2, 3]), 1 + 3 + 8);
});

// A build as deadlock-api gives it: groups of [item, imbued ability's place, sell priority].
const ix = index(data), kit = ix.heroes.get("hero_haze").abilities.map(c => ix.abilities[c].id);
const stored = (groups, order = []) => ({ hero_build_id: 7, name: " A build ", details: {
  mod_categories: groups.map(([name, optional, ...mods]) => ({ name, optional, mods: mods.map(([cls, slot, sell]) => ({ ability_id: typeof cls === "number" ? cls : item(cls).id, imbue_target_ability_id: kit[slot] ?? null, sell_priority: sell ?? null })) })),
  ability_order: { currency_changes: order.map(([slot, type, delta]) => ({ ability_id: kit[slot], currency_type: type, delta })) },
} });
const names = list => list.map(c => c.replace("upgrade_", ""));
const cheap = data.items.filter(i => i.cost === 800 && i.act === "passive" && !i.from?.length && !i.imbue).map(i => i.cls.slice(8)), dear = data.items.filter(i => i.cost === 6400 && i.act === "passive" && !i.from?.length && !i.imbue).map(i => i.cls.slice(8));

test("a published build is read by the game's numbers", () => {
  assert.ok(kit.every(Number.isInteger) && Object.values(data.abilities).every(a => a.id));
  const imbued = data.items.find(i => i.imbue).cls.slice(8);
  const b = published(ix, "hero_haze", stored([["Early", null, [cheap[0]], [12345]], ["Gone", true, [12345]], ["Late", true, [imbued, 2]]], [[1, 2, -1], [1, 1, -1], [0, 1, -1]]));
  assert.equal(b.name, "A build"); assert.equal(b.lost, 2); assert.deepEqual(b.points, [1, 0]);
  assert.deepEqual(b.groups.map(g => [g.name, g.optional, g.items.map(m => m.slot)]), [["Early", false, [null]], ["Late", true, [2]]]);
  assert.equal(published(ix, "hero_haze", stored([["Gone", null, [12345]]])), null);
});

test("a published build is worn as a player ends up with it", () => {
  const wear = (...groups) => outfit(ix, published(ix, "hero_haze", stored(groups)));
  assert.deepEqual(names(wear(["A", false, [cheap[0]]], ["B", true, [cheap[1]]]).items), [cheap[0]], "what is optional stays out");
  assert.deepEqual(names(wear(["B", true, [cheap[1]]]).items), [cheap[1]], "unless there is nothing else");
  // Thirteen cheap ones do not fit; a dear one takes the place of the first, or of the marked one.
  const full = cheap.slice(0, 12).map(c => [c]), marked = full.map(([c], n) => [c, null, n === 5 ? 90 : n === 3 ? 10 : 0]);
  assert.deepEqual(names(wear(["A", false, ...full, [cheap[12]]]).left), [cheap[12]]);
  assert.deepEqual(names(wear(["A", false, ...full, [dear[0]]]).left), [cheap[0]]);
  assert.deepEqual(names(wear(["A", false, ...marked, [dear[0]], [dear[1]]]).left), [cheap[5], cheap[3]]);
  // A component goes into its upgrade and does not come back.
  const whole = data.items.find(i => i.from?.length && i.cost < 9999), part = whole.from[0].slice(8), both = wear(["A", false, [part], [whole.cls.slice(8)], [part]]);
  assert.deepEqual([both.items, both.left], [[whole.cls], []]);
  const acts = data.items.filter(i => isActive(i) && !i.from?.length && i.cost < 9999).sort((a, b) => b.cost - a.cost).slice(0, 6).map(i => [i.cls.slice(8)]), held = wear(["A", false, ...acts]);
  assert.equal(held.items.length, ACTIVES); assert.equal(held.left.length, 2);
});

test("a build's level pays for its items, and its points go in its order", () => {
  assert.equal(earned(data.levels, 0), 1); assert.equal(earned(data.levels, data.levels[9][0]), 10); assert.equal(earned(data.levels, 1e6), data.levels.length);
  assert.deepEqual(upgraded([1, 0, 1, 1], 4), [1, 2, 0, 0]); // the next one costs five, so nothing after it is bought
  assert.deepEqual(upgraded([0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3, 0, 0, 1], 99), [3, 3, 3, 3]);
});

test("the most played builds come first, and one that is gone is skipped", async () => {
  const asked = [], ask = async url => { asked.push(url); const id = +new URL(url).searchParams.get("build_id"); return { ok: id !== 3, status: 500, json: async () => id ? id === 2 ? [] : [{ hero_build: { ...stored([["A", null, [cheap[0]]]]), hero_build_id: id } }] : [1, 2, 3, 4].map(n => ({ hero_build_id: n, matches: n * 100, wins: n * 50 })) }; };
  const list = await popular(ix, "hero_haze", Date.UTC(2027, 0, 1, 12, 34), ask);
  assert.deepEqual(list.map(b => [b.id, b.matches, b.wins]), [[4, 400, 200], [1, 100, 50]]);
  assert.equal(new URL(asked[0]).searchParams.get("min_unix_timestamp"), String(Date.UTC(2026, 11, 2, 12) / 1000));
  await assert.rejects(popular(ix, "hero_haze", Date.now(), async () => ({ ok: false, status: 503 })), /503/);
});

test("the cards have something to say, and name only what is there", () => {
  const values = (owner, names) => { for (const n of names) if (Array.isArray(n)) assert.ok(n[0] && n[1], owner); };
  for (const i of data.items) for (const [kind, en, tr, , boxes = []] of i.text) { assert.ok(["innate", "passive", "active"].includes(kind), i.cls); assert.equal(!en, !tr, i.cls); values(i.cls, boxes); }
  for (const h of data.heroes) for (const c of h.abilities) {
    const a = data.abilities[c];
    assert.ok(a.text.length, c);
    for (const [, , bold, blocks] of a.text) { assert.equal(bold.length, 2); for (const [, , boxes] of blocks) values(c, boxes); }
  }
});

test("an ability's upgrade changes its own numbers", () => {
  const build = { hero: "hero_haze", level: 20, tiers: [0, 0, 0, 0], items: [], imbue: {} };
  let tried = 0;
  for (const h of data.heroes) h.abilities.forEach((c, slot) => data.abilities[c].up.forEach((changes, n) => {
    for (const [name, v, how] of changes) { // one that grows with nothing else, and only once in this upgrade
      const p = data.abilities[c].props[name]; if (how || p?.l === undefined || p.s || !v || changes.filter(x => x[0] === name).length > 1) continue;
      const row = gradeDiff(data, { ...build, hero: h.cls }, slot, n, n + 1).find(r => r.name === name); tried++;
      assert.ok(Math.abs(row.to - row.from - v) < 1e-6, `${c}: ${name}`);
    }
  }));
  assert.ok(tried > 50);
  assert.deepEqual(gradeDiff(data, build, 0, 2, 2), []);
  assert.deepEqual(build.tiers, [0, 0, 0, 0]);
  const cls = data.items.find(i => i.slot === "weapon" && souls(i)).cls;
  assert.deepEqual(statChange(data, build, [], [cls]), statDiff(data, build, cls));
});

test("an item's card says what it does to each ability's damage", () => {
  const build = { hero: "hero_haze", level: 20, tiers: [0, 0, 0, 0], items: [], imbue: { upgrade_magic_tempo: 0 } };
  const rows = (from, to) => [...spellDamage(data, build, from, to)], unit = new Sim(data, { units: [{ id: "me", role: "me", ...build }] }).unit("me");
  const same = rows([], []), slot = unit.abilities.findIndex(a => a.cls === "ability_sleep_dagger"), dance = unit.abilities.findIndex(a => a.cls === "ability_bullet_flurry"), fixation = unit.abilities.findIndex(a => a.cls === "ability_stacking_damage");
  assert.deepEqual(same.map(r => r.slot), [0, 1, 2, 3]);
  for (const r of same) { assert.equal(r.from, r.to); assert.equal(r.steady, 0); }
  near(same[slot].from, unit.value(slot, "Damage"), 0.16); // one hit, but for what the target resists
  assert.ok(same[fixation].gun && same[fixation].from > 0, "a passive of the gun counts while shooting");
  const spirit = rows([], ["upgrade_boundless_spirit"]), tempo = rows([], ["upgrade_magic_tempo"])[slot];
  assert.ok(spirit[slot].to > spirit[slot].from * 1.1);
  assert.ok(tempo.cooldown[1] < tempo.cooldown[0] && tempo.steady > tempo.to / tempo.from - 1, "a shorter cooldown counts on top");
  const few = new Set(["upgrade_boundless_spirit", "upgrade_magic_tempo"]), ranked = [...spellRanking(data, build, slot, i => few.has(i.cls))];
  assert.equal(ranked.length, 2);
  for (const r of ranked) near(r.to, r.item.cls === "upgrade_magic_tempo" ? tempo.to : spirit[slot].to);
  assert.ok(same[dance].from > 0);
});

test("Bullet Dance shoots although the hero is busy dancing, and stops when stunned", () => {
  const run = stun => { const sim = fight({}, { x: 3, hero: "hero_atlas" }), me = sim.unit("me"), slot = me.abilities.findIndex(a => a.cls === "ability_bullet_flurry"); assert.equal(sim.cast(me, slot), ""); sim.runFor(0.5); if (stun) sim.effect(me, { src: "x", by: sim.unit("foe"), status: "stun", key: "stun", bad: true, dur: 9 }); sim.runFor(2.5); return sim.totals("me").damage; };
  assert.ok(run(false) > run(true) * 2 && run(true) > 0);
});

test("every picture of the page is drawn, and a button always has its name", () => {
  for (const name of LINE_ICONS) assert.match(iconButton("x", name, "Name"), /data-hint aria-label="Name".*<path[^>]* d="M[^"]+"/);
  for (const path of Object.values(ART)) assert.match(path, /^(icons|images)\/[\w/]+\.(svg|webp)$/);
  const used = [...read("app.mjs").matchAll(/\bline\("(\w+)"\)|iconButton\("\w+", "(\w+)"/g)].map(m => m[1] || m[2]);
  assert.ok(used.length > 8); for (const name of used) assert.ok(LINE_ICONS.includes(name), name);
  const corners = name => drawing(name)[0][1].replace(/[\d. ]+/g, n => n.trim().split(/ +/).length); assert.equal(corners("play"), corners("pause")); // else one cannot turn into the other
});

test("a build's worth grows with what serves the goal, and only with that", () => {
  const worth = (goal, items = [], more = {}) => power(data, { hero: "hero_inferno", level: 15, tiers: [1, 1, 1, 1], items: items.map(c => "upgrade_" + c), imbue: {}, ...more }, goal);
  const gun = ["rapid_rounds"], life = ["health"];
  for (const c of [...gun, ...life]) assert.ok(item(c), c);
  for (const goal of [...GOALS, "use1"]) { const n = worth(goal); assert.ok(Number.isFinite(n) && n > 0, `${goal} is ${n}`); assert.equal(worth(goal), n); }
  assert.ok(worth("gun", gun) > worth("gun") * 1.02 && worth("tough", life) > worth("tough") * 1.02);
  near(worth("gun", life), worth("gun"), 0.01);
  for (const goal of ["gun", "tough", "all"]) assert.ok(worth(goal, [], { level: 30 }) > worth(goal) * 1.1, goal);
  assert.ok(worth("tough", ["healbane"]) < worth("tough") * 1.35, "nobody dies, so what heals on a kill does not");
  const healer = ["vampire", "health_stealing_magic", "unstoppable", "colossus"].filter(c => item(c)); // somebody hard to kill still has a number
  assert.ok(Number.isFinite(worth("tough", healer, { level: 36 })) && worth("tough", healer) > worth("tough"));
});

const finish = run => { for (;;) { const r = run.next(); if (r.done) return r.value; } };
const ordering = (items, more = {}) => ({ hero: "hero_haze", tiers: [2, 1, 2, 1], items: items.map(c => "upgrade_" + c), imbue: {}, ...more });

test("souls on the way set the level and the upgrades, as in a match", () => {
  const levels = data.levels.length;
  assert.equal(levelAt(data, 0), 1); assert.equal(levelAt(data, 1e9), levels);
  data.levels.forEach(([n], i) => { if (i) { assert.equal(levelAt(data, n), i + 1); assert.equal(levelAt(data, n - 1), i); } });
  for (let level = 1; level <= levels; level++) {
    const tiers = tiersAt(data, level, [3, 2, 3, 1], 2);
    assert.ok(pointsSpent(tiers) <= data.levels[level - 1][2] && tiers.every((n, i) => n <= [3, 2, 3, 1][i]));
    assert.ok(tiers[2] === 3 || [0, 1, 3].every(i => tiers[i] === 0) || pointsSpent([0, 0, tiers[2] + 1, 0]) > data.levels[level - 1][2], "the goal's ability comes first");
  }
  assert.deepEqual(tiersAt(data, levels, [3, 2, 3, 1], "all"), pointsSpent([3, 2, 3, 1]) <= data.levels.at(-1)[2] ? [3, 2, 3, 1] : tiersAt(data, levels, [3, 2, 3, 1], "all"));
});

test("the buying order is one the shop sells, and no other order is stronger on the way", () => {
  const big = data.items.find(i => i.tier === 4 && i.from?.length === 1 && ix.items.get(i.from[0]).from?.length), plain = data.items.filter(i => i.cost < 9999 && !i.from?.length && !data.items.some(o => o.from?.includes(i.cls))).slice(0, 3);
  assert.ok(big && plain.length === 3);
  const build = ordering([]); build.items = [big.cls, ...plain.map(i => i.cls)];
  // A made-up worth, with items that help each other, for which every order can be tried.
  const points = new Map([[big.cls, 9], [big.from[0], 2], [ix.items.get(big.from[0]).from[0], 1.5], [plain[0].cls, 3], [plain[1].cls, 0], [plain[2].cls, 0.5]]);
  const worth = b => 10 * b.level + b.items.reduce((n, c) => n + points.get(c), 1) * (b.items.includes(plain[0].cls) && b.items.includes(plain[2].cls) ? 2 : 1) * 10;
  const score = list => { const steps = replay(ix, list); if (!steps) return -Infinity; return steps.reduce((n, s, i) => i ? n + s.price * Math.log((worth({ level: levelAt(data, steps[i - 1].souls), items: steps[i - 1].items }) + least) / (worth({ level: levelAt(data, steps[i - 1].souls), items: [] }) + least)) : 0, 0); };
  const all = [...points.keys()], end = build.items.reduce((n, c) => n + souls(ix.items.get(c)), 0), least = worth({ level: levelAt(data, end), items: build.items }) * 0.01;
  let most = -Infinity;
  (function walk(list) { if (build.items.every(c => list.includes(c))) most = Math.max(most, score(list)); for (const c of all) if (!list.includes(c)) { const next = [...list, c]; if (replay(ix, next)) walk(next); } })([]);
  const list = finish(bestOrder(data, build, "all", { worth })), steps = replay(ix, list);
  assert.ok(steps, "the shop sells it"); assert.deepEqual([...steps.at(-1).items].sort(), [...build.items].sort()); assert.equal(steps.at(-1).souls, end);
  assert.ok(score(list) >= most * 0.995, `${score(list)} of ${most}`);
  assert.equal(list.at(-1), plain[1].cls, "what does nothing comes last");
});

test("a real build gets an order that beats the way it is carried", () => {
  const build = ordering(["health", "colossus", "rapid_rounds", "chain_lightning"]), own = wanted(ix, build.items);
  assert.ok(!own.includes("upgrade_health"), "a part of another item is on the way to it");
  const list = finish(bestOrder(data, build, "gun")), best = finish(curve(data, build, "gun", list, { gains: true })), mine = finish(curve(data, build, "gun", own));
  const area = points => points.reduce((n, p, i) => i ? n + (p.souls - points[i - 1].souls) * points[i - 1].value : 0, 0);
  assert.ok(area(best) >= area(mine)); near(best.at(-1).value, mine.at(-1).value, 0.02);
  assert.equal(best.filter(p => p.was !== undefined).length, list.length);
  assert.equal(valueAt(best, 0), best[0]); assert.equal(valueAt(best, 1e9), best.at(-1));
  assert.deepEqual(finish(bestOrder(data, build, "gun")), list, "the same build gets the same order");
});

test("a build that the shop would not sell still gets an order", () => {
  const many = data.items.filter(i => isActive(i) && i.cost < 9999 && !i.from?.length).slice(0, ACTIVES + 1).map(i => i.cls), list = finish(bestOrder(data, { ...ordering([]), items: many }, "all", { worth: b => 1 + b.items.length }));
  assert.deepEqual([...list].sort(), [...many].sort());
  assert.equal(replay(ix, list), null); assert.equal(replay(ix, list, true).length, many.length);
  assert.equal(finish(curve(data, { ...ordering([]), items: many }, "all", list, { worth: b => b.items.length })).at(-1).value, many.length);
  assert.deepEqual(finish(bestOrder(data, ordering([]), "all", { worth: () => 1 })), []);
});

test("no text of the page is written twice", () => { // the later one would win without a word
  const keys = [...read("text.mjs").split("export const TEXT")[1].matchAll(/(?:^|[,{]) *(\w+): \[["']/gm)].map(m => m[1]);
  assert.ok(keys.length > 200); assert.deepEqual(keys.filter((k, i) => keys.indexOf(k) !== i), []);
});

// --- the best build ---
const seek = (budget, worth, start = []) => { const run = search(data, budget, { start }); let r = run.next(), n = 0; while (!r.done) { n += r.value.sets.length; r = run.next(r.value.sets.map(worth)); } return { ...r.value, played: n }; };

test("no table row wears a class that something else is styled by", () => { // the roster's cards once folded Compare's rows into one line
  const css = read("trainer.css"), rows = [...read("app.mjs").matchAll(/<tr class="([a-z]+)"/g)].map(m => m[1]);
  assert.ok(rows.length);
  for (const name of rows) assert.doesNotMatch(css, new RegExp(`(?<!tr)\\.${name}(?![\\w-])`), name);
});

test("the best build is the best of every set that a small budget buys", () => {
  const build = { hero: "hero_inferno", level: 5, tiers: [1, 1, 0, 0], items: [], imbue: {} }, known = new Map(), goal = "use0";
  const worth = s => { const k = [...s].sort().join(); if (!known.has(k)) known.set(k, power(data, dressed(data, build, goal, s), goal, [7])); return known.get(k); };
  const one = data.items.filter(i => i.cost <= 1600).map(i => i.cls), sets = [...one.map(c => [c]), ...one.flatMap((a, n) => one.slice(n + 1).map(b => [a, b]))].filter(s => allowed(ix, s, 1600));
  const found = seek(1600, worth);
  near(found.value, Math.max(...sets.map(worth)), 1e-9); assert.ok(found.value > found.base);
});

test("the best build goes by the shop's rules, whatever is worth most", () => {
  // Worth made up so that taking the single best items one by one goes wrong: pairs belong together.
  const order = data.items.map(i => i.cls), alone = new Map(data.items.map((i, n) => [i.cls, 1 + (n * 7919 % 13) / 40 + souls(i) / 20000])), at = new Map(order.map((c, n) => [c, n]));
  const worth = s => s.reduce((v, c) => v * alone.get(c) * (at.get(c) % 2 && s.includes(order[at.get(c) - 1]) ? 1.3 : 1), 100);
  for (const budget of [800, 4800, 12800, 48400]) {
    const { items, value, parts, played } = seek(budget, worth);
    assert.ok(items.length && played < 6000, `${played} sets`);
    assert.ok(items.length <= SLOTS && items.filter(c => isActive(ix.items.get(c))).length <= ACTIVES && items.reduce((n, c) => n + souls(ix.items.get(c)), 0) <= budget);
    assert.ok(!items.some(c => items.some(o => components(ix, c).has(o))), "no item next to its own part");
    near(value, worth(items)); assert.deepEqual(parts.map(p => p.cls), items);
    for (const c of items) for (const o of order) if (!items.includes(o) && souls(ix.items.get(o))) { const s = [...items.filter(x => x !== c), o]; if (allowed(ix, s, budget)) assert.ok(worth(s) <= value * 1.005, `${o} instead of ${c} at ${budget}`); }
  }
});

test("what you wear is not traded for less, unless the souls do not pay for it", async () => {
  // The single fight of the search likes "liked" best, the longer measurement what is worn.
  const worn = "upgrade_rapid_rounds", liked = "upgrade_toxic_bullets", build = { hero: "hero_haze", level: 8, tiers: [1, 1, 1, 1], items: [worn], imbue: {} };
  const play = async (builds, seeds) => builds.map(b => b.items.includes(liked) ? seeds ? 3 : 1.5 : b.items.includes(worn) ? 2 : 1), cost = souls(ix.items.get(worn));
  const budget = Math.max(cost, souls(ix.items.get(liked))), same = await find(data, { ...build }, "gun", budget, play);
  assert.ok(same.fits); assert.deepEqual([same.now, same.then, same.build.items], [2, 2, [worn]]); assert.deepEqual(same.parts, [{ cls: worn, share: 0.5 }]);
  const poor = await find(data, build, "gun", cost - 400, play);
  assert.ok(!poor.fits && poor.then < poor.now); assert.ok(!poor.items.includes(worn));
});

test("a search starts from what you wear, and drops what adds nothing", async () => {
  const good = "upgrade_rapid_rounds", idle = "upgrade_toxic_bullets";
  assert.deepEqual(seek(4800, s => s.includes(good) ? 2 : 1, [idle]).items, [good]);
  assert.deepEqual(seek(4800, () => 0).items, []);
  const build = { hero: "hero_haze", level: 8, tiers: [1, 1, 1, 1], items: ["upgrade_magic_burst"], imbue: {} }, done = [];
  const found = await find(data, build, "use0", 1600, async (builds, seeds, part) => { part?.(0.5); part?.(1); return builds.map(b => power(data, b, "use0", seeds)); }, n => done.push(n));
  assert.ok(found.then >= found.now && found.now > 0); assert.ok(done.every((n, i) => n >= 0 && n < 1 && (!i || n >= done[i - 1])));
});

test("the last minute of an enemy: what hurt them, what weakened them and what that added", () => {
  const watch = (me, foe, seconds, more) => {
    const sim = fight(me, foe, more, { explain: true }), recent = new Recent(), all = [];
    while (sim.time < seconds - 1e-6) { sim.step(); recent.look(sim, TICK); for (const e of sim.events.splice(0)) { recent.event(e, sim); all.push(e); } }
    return { sim, recent, all, r: recent.of("foe", sim.time) };
  };
  const taken = (all, from = -1) => all.filter(e => e.type === "damage" && e.to === "foe" && Math.floor(e.t + 1e-6) > from).reduce((n, e) => n + e.amount, 0);
  const { all, r, sim, recent } = watch({ items: ["upgrade_toxic_bullets"], order: { shoot: true, headshots: 0.5 } }, { items: ["upgrade_regenerating_bullet_shield"] }, 20);
  near(r.damage, taken(all)); near(r.seconds, 20);
  assert.deepEqual(new Set(r.hits.map(h => h.src)), new Set(["gun", "upgrade_toxic_bullets"]));
  assert.ok(r.hits[0].n > 20 && r.hits[0].crits > 0);
  const toxic = r.bad.find(e => e.src === "upgrade_toxic_bullets");
  assert.ok(toxic.mods.healIn < 0 && toxic.time > 1 && toxic.time <= 20, "the healing cut and how long it lasted");
  const armor = r.good.find(e => e.src === "upgrade_regenerating_bullet_shield"), worn = sim.unit("foe").sources.bres.find(([s]) => s === "upgrade_regenerating_bullet_shield")[1], gun = r.hits.find(h => h.src === "gun").amount;
  near(armor.credit, -(gun / (1 - worn) - gun), 1e-4); // without it the same bullets do this much more
  const on = sim.unit("foe").effects.filter(e => !e.hidden && !e.held).map(e => e.src);
  for (const e of [...r.bad, ...r.good]) if (e.time) assert.equal(e.now, on.includes(e.src), `${e.src} is on them now`);
  assert.equal(recent.of("me", sim.time).damage, 0);

  const long = watch({ order: { shoot: true } }, {}, SPAN + 15); // older seconds are gone
  near(long.r.damage, taken(long.all, 15)); assert.equal(long.r.seconds, SPAN);
  assert.ok(taken(long.all) > long.r.damage && long.recent.seconds.length <= SPAN);
});

test("what an effect adds to a hit is the hit with it less the hit without it", () => {
  const put = {
    shred: { mods: { bshred: 0.15, sshred: 0.15, mshred: 0.1 } }, taken: { mods: { taken: 0.2 } }, cut: { mods: { takenCut: 0.25 }, good: true }, amp: { amp: 0.06, stacks: 3, max: 5 },
    armor: { mods: { bres: 0.3, sres: 0.2, mres: 0.4 }, good: true }, frail: { mods: { bulletTaken: 0.1 } },
  };
  const hit = (type, skip, pierce) => {
    const sim = fight({}, {}, {}, { explain: true }), me = sim.unit("me"), foe = sim.unit("foe");
    for (const [src, { good, ...e }] of Object.entries(put)) if (src !== skip) sim.effect(foe, { src, by: good ? foe : me, bad: !good, dur: 9, ...e });
    const amount = sim.damage(me, foe, 100, type, { pierce });
    return { amount, credit: Object.fromEntries(sim.events.findLast(e => e.type === "damage").credit || []) };
  };
  for (const type of ["bullet", "spirit", "melee"]) for (const pierce of [false, true]) {
    const whole = hit(type, null, pierce);
    for (const src of Object.keys(put)) near(whole.credit[src] || 0, whole.amount - hit(type, src, pierce).amount, 1e-6);
  }
});

const verdicts = async jobs => jobs.map(j => power(data, j, "counter", [7])), up = list => list.map(c => "upgrade_" + c);
const shooter = { hero: "hero_haze", level: 25, tiers: [1, 2, 3, 2], items: up(["rapid_rounds", "fervor", "vampire", "ricochet"]), imbue: {} };
const caster = { hero: "hero_gigawatt", level: 25, tiers: [3, 3, 1, 2], items: up(["improved_spirit", "magic_burst", "boundless_spirit"]), imbue: {} };

test("a build's counters are the items that take from what it does", async () => {
  const gun = await counters(data, shooter, verdicts), spell = await counters(data, caster, verdicts), at = (list, c) => list.find(r => r.cls === "upgrade_" + c);
  assert.ok(gun.length > 10 && spell.length > 10);
  assert.ok(gun.slice(0, 5).some(r => r.cls === "upgrade_metal_skin"), "nobody stops bullets like Metal Skin");
  assert.ok(at(gun, "metal_skin").damage < -0.3 && (at(spell, "metal_skin")?.damage ?? 0) > -0.3, "and it does little against spirit");
  assert.ok(at(gun, "return_fire").taken > 0.2, "bullets that come back are what the shooter brings upon themselves");
  assert.ok(at(gun, "healbane").heal < -0.1, "less healing");
  for (const r of gun) assert.ok(r.loss < 1 && [r.loss, r.damage, r.heal, r.taken].every(Number.isFinite), r.cls);
  for (let n = 1; n < gun.length; n++) assert.ok(gun[n - 1].loss >= gun[n].loss);
  const plainGuns = ["rapid_rounds", "high_velocity_mag", "close_range"].filter(c => item(c)); // stronger, but no answer to anybody
  for (const c of plainGuns) assert.ok((at(gun, c)?.loss ?? 0) < 0.05, c);
});

test("enemies buy counters by the shop's rules, and leave you with less", async () => {
  const list = (await counters(data, shooter, verdicts)).map(r => r.cls), units = [person("me", "me", shooter.hero, { ...shooter, order: { shoot: true, use: true, cast: [true, true, true, true] } }), ...field(sceneOf("team"), 25)];
  const was = JSON.stringify(units), got = await arm(data, units, list, 1, verdicts);
  assert.equal(JSON.stringify(units), was, "the scene itself is left alone");
  assert.deepEqual(Object.keys(got.bought), ["e1", "e2", "e3"]);
  assert.ok(got.loss > 0.15 && got.now.damage < got.was.damage);
  for (const u of got.units) {
    const before = units.find(x => x.id === u.id).items;
    assert.ok((got.bought[u.id] || []).every(c => u.items.includes(c) && list.includes(c)) && u.items.length <= before.length + 1);
  }
});

test("debuff resist shortens a burn, but not a burning floor or a beam", () => {
  const lasts = more => { const sim = fight({}, { items: up(["weighted_shots"]) }), e = sim.effect(sim.unit("foe"), { src: "x", by: sim.unit("me"), bad: true, key: "dot", dur: 4, dot: { dps: 10 }, ...more }); return e.until - sim.time; };
  assert.ok(lasts({}) < 3.5); near(lasts({ field: true }), 4); near(lasts({ channel: true }), 4);
});
