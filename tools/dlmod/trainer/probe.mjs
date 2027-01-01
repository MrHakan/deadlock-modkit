// Questions the page asks the simulation without showing it: what an item does to whom, what it
// changes about the hero's stats and abilities, and which item helps most in a scenario.

import { Sim, imbuable, index, itemRules, scaled } from "./engine.mjs";
import { offer } from "./shop.mjs";

const other = (hero, a, b) => hero === a ? b : a;

// facts plays a drill that gives an item every chance to do something: shooting, headshots,
// melee, abilities, dashes, a parry, being shot, stunned, hurt by spirit damage and nearly killed.
// It returns what the item was seen to do, by who it happened to.
export function facts(data, build, cls) {
  const items = [...new Set([...(build.items || []).filter(c => c !== cls), cls])];
  const foe = { level: build.level, tiers: [1, 1, 1, 1] };
  const sim = new Sim(data, {
    immortal: true,
    units: [
      { id: "me", role: "me", hero: build.hero, level: build.level, tiers: build.tiers, items, imbue: build.imbue, order: { shoot: true, headshots: 0.5, cast: [true, true, true, true], use: true } },
      { id: "ally", role: "ally", hero: other(build.hero, "hero_dynamo", "hero_kelvin"), level: build.level, x: -2, y: 3, hpPct: 0.5, order: {} },
      { id: "e1", role: "enemy", hero: other(build.hero, "hero_atlas", "hero_krill"), x: 5, y: 0, ...foe, order: { shoot: true } },
      { id: "e2", role: "enemy", hero: other(build.hero, "hero_inferno", "hero_wraith"), x: 6.5, y: 2, ...foe, order: { shoot: true } },
    ],
  }, { seed: 3, explain: true });
  const me = sim.unit("me"), ally = sim.unit("ally"), e1 = sim.unit("e1"), e2 = sim.unit("e2");
  const item = me.items.find(i => i.cls === cls), def = itemRules(item) || {}, slot = me.imbue[cls] ?? 0;
  const spell = n => () => { const cast = { hits: new Set() }; for (let i = 0; i < n; i++) sim.damage(me, e1, 250, "spirit", { src: "drill", ability: slot, cast }); };
  const script = {
    1: () => sim.dash(me), 2: () => { me.nextMelee = 0; me.busy = 0; sim.melee(me, true, e1); }, 4: () => { me.nextMelee = 0; me.busy = 0; sim.melee(me, false, e1); },
    3: () => sim.cast(e2, 0, me), 5: () => { sim.cast(e2, 1, me); sim.cast(e1, 0, me); }, 8: () => { sim.heal(me, me, 50, { src: "drill" }); sim.heal(me, ally, 50, { src: "drill" }); }, 10: spell(1), 12: spell(4), 14: () => sim.cast(e2, 0, me),
    6: () => { sim.parry(me); me.x = 0; me.y = 0; e1.x = 3; e1.nextMelee = 0; e1.busy = 0; sim.melee(e1, true, me); }, 9: () => { sim.dash(me); ally.hp = ally.S.hp * 0.3; },
    11: () => { me.hp = me.S.hp * 0.4; }, 13: () => sim.effect(me, { src: "drill", by: e1, status: "stun", key: "stun", bad: true, dur: 1 }),
    15: () => { me.hp = me.S.hp; sim.damage(e2, me, 420, "spirit", { src: "drill", ability: 0 }); }, 17: () => sim.effect(me, { src: "drill", by: e1, mods: { slow: 0.3 }, key: "slow", bad: true, dur: 4 }),
    18: () => sim.effect(me, { src: "drill", by: e1, status: "silence", key: "silence", bad: true, dur: 1 }), 19: () => { me.hp = me.S.hp * 0.9; }, 20: () => sim.damage(me, e2, 1e5, "pure", { src: "drill" }), 22: () => sim.dash(me),
    23: () => { me.nextMelee = 0; me.busy = 0; sim.melee(me, true, e1); }, 16: () => sim.damage(me, e1, 150, "spirit", { src: "drill", ability: 3, cast: { hits: new Set() } }), 24: () => { if (!def.active) { me.x = -22; me.y = 0; } }, 25: () => { me.order.shoot = false; sim.parry(me); sim.cast(e2, 0, me); sim.damage(e2, me, 60, "spirit", { src: "drill", ability: 0 }); },
    26: () => { me.order.shoot = true; }, 28: () => { sim.damage(e2, me, 1e5, "spirit", { src: "drill", ability: 0 }); },
  };
  const row = { me: new Map(), ally: new Map(), enemy: new Map() }, seen = { zones: [], uses: 0 };
  const put = (unit, key, make, grow) => {
    const side = row[unit.role === "me" ? "me" : unit.role], old = side.get(key);
    if (old) grow?.(old); else side.set(key, make());
  };
  let conditional = null;
  const abilityMods = [];
  for (let t = 0; t < 32; t += 0.05) {
    const whole = Math.abs(t - Math.round(t)) < 1e-6 && Math.round(t);
    if (whole && script[whole]) script[whole]();
    if (t < 28 && me.hp < me.S.hp * 0.3) me.hp = me.S.hp * (t > 11 && t < 14 ? 0.4 : 0.9); // the drill goes on
    const c = def.active && sim.context(me, item), wise = c && (!def.counter || def.counter(c) > 0) && (!def.wants || (t > 21 && t < 24) || def.wants(c));
    if (wise && !sim.usable(me, item, def.on === "ally" ? ally : e1)) sim.use(me, cls, def.on === "ally" ? (seen.uses % 2 ? me : ally) : e1) === "" && seen.uses++;
    sim.step();
    if (!me.alive) break;
    if (def.while) for (const [k, v] of Object.entries(def.while(sim.context(me, item)))) if (v) { conditional ||= {}; if (Math.abs(v) > Math.abs(conditional[k] || 0)) conditional[k] = v; }
    if (def.ability) for (let s = 0; s < 4; s++) abilityMods[s] ||= def.ability(sim.context(me, item), s, me.abilities[s]);
    for (const a of sim.auras) if (a.src === cls && a.by === me) put(a.on, "aura", () => ({ kind: "effect", aura: true, bad: !!a.bad, mods: a.mods }));
  }
  if (def.always) put(me, "always", () => ({ kind: "effect", always: true, mods: sim.context(me, item).mods(...def.always) }));
  if (def.ability) for (let s = 0; s < 4; s++) { const m = abilityMods[s]; if (m) put(me, "ability" + (item.imbue ? "" : Object.keys(m).join()), () => ({ kind: "ability", slot: s, imbued: !!item.imbue, mods: m })); }
  if (def.charges) for (let s = 0; s < 4; s++) { const n = def.charges(sim.context(me, item), s, me.baseCharges(s) > 0); if (n) put(me, "charges", () => ({ kind: "charges", count: n, slot: s })); }
  if (conditional) put(me, "while", () => ({ kind: "effect", conditional: true, mods: conditional }));
  for (const l of sim.log) {
    if (l.src !== cls) continue;
    const to = l.to && sim.unit(l.to), by = l.from && sim.unit(l.from);
    if (by && by !== me) continue;
    if (l.type === "effect" && to) {
      if (l.status || l.mods || l.dot || l.hot || l.amp || l.leech || l.bullets) {
        put(to, "effect" + (l.status || "") + Object.keys(l.mods || {}).join() + !!l.dot + !!l.hot + !!l.amp, () => ({ kind: "effect", bad: l.bad, status: l.status, mods: l.mods, dur: l.dur, stacks: l.stacks, dot: l.dot && { type: l.dot.type, dps: typeof l.dot.dps === "number" ? l.dot.dps : 0, max: l.dot.max, pct: l.dot.pct }, hot: l.hot, amp: l.amp, leech: l.leech, grow: l.grow, spotted: l.spotted, bullets: l.bullets }), old => { old.stacks = Math.max(old.stacks, l.stacks); });
      }
    } else if (l.type === "damage" && to && to !== me) put(to, "damage" + l.kind, () => ({ kind: "damage", type: l.kind, amount: l.amount, n: 1, dot: l.dot }), old => { old.amount += l.amount; old.n++; });
    else if (l.type === "heal" && to) put(to, "heal", () => ({ kind: "heal", amount: l.amount + l.wasted, n: 1 }), old => { old.amount += l.amount + l.wasted; old.n++; });
    else if (l.type === "barrier" && to) put(to, "barrier", () => ({ kind: "barrier", amount: l.amount, dur: l.dur }));
    else if (l.type === "zone" || l.type === "area") { if (!seen.zones.some(z => z.type === l.type)) seen.zones.push({ type: l.type, radius: l.radius, dur: l.dur }); }
    else if (l.type === "resist") put(me, "resist", () => ({ kind: "resist", status: l.status }));
    else if (l.type === "change") {
      const to = l.what === "guard" || l.what === "deflect" ? me : sim.unit(l.to) || me;
      for (const [k, [was, now]] of Object.entries(l.change)) {
        if (l.what === "guard") put(me, "guard", () => ({ kind: "guard", share: 1 - now / was }));
        else if (l.what === "deflect") { if (k === "chance") put(me, "deflect", () => ({ kind: "deflect", chance: now })); }
        else put(to, l.what + k, () => ({ kind: l.what === "swing" ? "swing" : "shot", key: k, value: k === "pierce" ? true : now - was, heavy: l.what === "swing" }));
      }
    } else if (l.type === "cooldown") put(me, "cooldown", () => ({ kind: "cooldown", amount: l.seconds, n: 1 }), old => { old.amount += l.seconds; old.n++; });
    else if (l.type === "charge") put(me, "charge", () => ({ kind: "charge" }));
    else if (l.type === "proc") seen.proc = true;
    else if (l.type === "beam") seen.beam = true;
  }
  const list = m => [...m.values()].map(f => f.n ? { ...f, amount: f.amount / f.n } : f);
  return { me: list(row.me), ally: list(row.ally), enemy: list(row.enemy), zones: seen.zones, beam: !!seen.beam, proc: !!seen.proc };
}

const still = (data, build, items) => new Sim(data, { units: [{ id: "me", role: "me", ...build, order: {}, x: 0, items }] }, { explain: true, quiet: true }).unit("me");
export const SHOWN = ["hp", "regen", "oocRegen", "sp", "wp", "fr", "clip", "reload", "bullet", "dps", "light", "heavy", "bres", "sres", "mres", "blife", "slife", "healOut", "healIn", "cdr", "icdr", "ultCdr", "range", "radius", "dur", "speed", "sprint", "stamina", "tenacity", "slowRes", "dmgOut", "falloff", "bulletSpeed", "charges"];

// statChange is a hero's numbers with one set of items and with another.
export function statChange(data, build, from, to) {
  const a = still(data, build, from).S, b = still(data, build, to).S;
  return SHOWN.filter(k => Math.abs((b[k] || 0) - (a[k] || 0)) > 1e-6).map(k => ({ stat: k, from: a[k] || 0, to: b[k] || 0 }));
}
// statDiff is a hero's numbers without and with an item.
export function statDiff(data, build, cls) {
  const rest = (build.items || []).filter(c => c !== cls);
  return statChange(data, build, rest, [...rest, cls]);
}

// abilityValues are the numbers of one ability as its owner has them now.
export function abilityValues(unit, slot) {
  const a = unit.abilities[slot], S = unit.abilityStats(slot), out = {};
  for (const name in a.info.props) if (a.info.props[name].l !== undefined || name === "AbilityCooldown") out[name] = name === "AbilityCooldown" ? unit.cooldown(slot, S) : unit.value(slot, name, S);
  out.charges = unit.maxCharges(a);
  return out;
}

// imbueDiff is an ability's numbers without and with an item, imbued to it where the item can be.
export function imbueDiff(data, build, cls, slot, from = (build.items || []).filter(c => c !== cls), to = [...from, cls]) {
  const a = abilityValues(still(data, build, from), slot), b = abilityValues(still(data, { ...build, imbue: { ...build.imbue, [cls]: slot } }, to), slot);
  return Object.keys(b).filter(k => Math.abs(b[k] - (a[k] || 0)) > 1e-6).map(k => ({ name: k, from: a[k] || 0, to: b[k] }));
}

// gradeDiff is an ability's numbers with one number of its upgrades bought and with another.
export function gradeDiff(data, build, slot, from, to) {
  const at = n => abilityValues(still(data, { ...build, tiers: build.tiers.map((x, i) => i === slot ? n : x) }, build.items || []), slot), a = at(from), b = at(to);
  return Object.keys(b).filter(k => Math.abs(b[k] - (a[k] || 0)) > 1e-6).map(k => ({ name: k, from: a[k] || 0, to: b[k] }));
}

// What an ability adds to a hero's damage: what one use does to a single enemy without armor,
// everything it sets off included, or, where it works through the gun, what it adds to GUN_SECONDS
// of shooting. Each is played with and without the ability, so whatever the items do by themselves
// drops out.
export const GUN_SECONDS = 10, SPELL_SECONDS = 15;
export function meter(data, build) {
  const foe = plain(data), kept = new Map();
  const play = (items, imbue, slot, gun, seed) => {
    const sim = new Sim(data, { immortal: true, units: [{ id: "me", role: "me", ...build, items, imbue, x: 0, order: { shoot: gun, headshots: 0.25, use: true } }, { id: "foe", role: "enemy", hero: foe, level: build.level, x: 3, order: {} }] }, { quiet: true, seed });
    const me = sim.unit("me"); for (const a of me.abilities) if (a.slot !== slot) a.spec = [];
    for (let n = (gun ? GUN_SECONDS : SPELL_SECONDS) * 20, todo = slot >= 0 && !me.abilities[slot].spec.passive; n > 0; n--) { if (todo && sim.time >= 1) todo = !!sim.cast(me, slot); sim.step(); }
    const own = new Set(me.items.filter(i => itemRules(i)?.active).map(i => i.cls)); // what an item does when used is its own, whenever that is
    return Object.entries(sim.dealt.me || {}).reduce((n, [src, r]) => own.has(src) ? n : n + r.bullet + r.spirit + r.melee + r.pure, 0);
  };
  const without = (items, imbue, gun, seed) => { const key = [items, gun, seed].join(); if (!kept.has(key)) kept.set(key, play(items, imbue, -1, gun, seed)); return kept.get(key); };
  return {
    adds(items, slot, gun, imbue = build.imbue, seeds = gun ? [7, 21, 42] : [7]) { const sum = seeds.reduce((n, s) => n + play(items, imbue, slot, gun, s) - without(items, imbue, gun, s), 0) / seeds.length; return sum < 0.5 ? 0 : sum; },
    wait(items, slot, imbue = build.imbue) { const u = still(data, { ...build, imbue }, items); return u.abilities[slot].spec.passive ? 0 : u.cooldown(slot); },
    seconds: gun => gun ? GUN_SECONDS : SPELL_SECONDS,
    viaGun(slot) { const { spec } = still(data, build, []).abilities[slot]; return !!spec.passive || spec.some?.(([op]) => op === "bullets") || false; },
  };
}
// steady is how much more damage an ability does over time, when it is used as soon as it is ready.
const steady = (from, to, [a, b]) => from > 0 ? to / from * (a > 0 && b > 0 ? a / b : 1) - 1 : to > 0 ? 1 : 0;

// spellDamage yields, ability by ability, its damage with one set of items and with another.
export function* spellDamage(data, build, from, to) {
  const m = meter(data, build);
  for (const slot of [0, 1, 2, 3]) {
    const both = gun => [m.adds(from, slot, gun), m.adds(to, slot, gun)];
    let gun = m.viaGun(slot), [a, b] = both(gun);
    if (!gun && !a && !b) [a, b] = both(gun = true);
    const cooldown = [m.wait(from, slot), m.wait(to, slot)];
    yield { slot, gun, from: a, to: b, cooldown, steady: steady(a, b, cooldown) };
  }
}
// spellRanking tries each item on one ability, bought as the shop would sell it, and yields what it
// did to the ability's damage. Items that imbue go on that ability where they can.
export function* spellRanking(data, build, slot, wanted) {
  const ix = index(data), m = meter(data, build), list = data.items.filter(i => !offer(ix, build.items, i.cls).why.match(/owned|component/) && wanted(i));
  let gun = m.viaGun(slot), from = m.adds(build.items, slot, gun);
  if (!gun && !from) from = m.adds(build.items, slot, gun = true);
  const was = m.wait(build.items, slot);
  for (const item of list) {
    const to = offer(ix, build.items, item.cls).items, on = item.imbue && imbuable(data, item, build.hero, slot) ? slot : 0, imbue = { ...build.imbue, [item.cls]: on };
    const now = m.adds(to, slot, gun, imbue), cooldown = [was, m.wait(to, slot, imbue)];
    yield { item, n: list.length, gun, from, to: now, amount: now - from, cooldown, steady: steady(from, now, cooldown) };
  }
}
// plain is the hero whose own resistances come closest to none.
const plains = new WeakMap();
export function plain(data) {
  const armor = cls => { const S = new Sim(data, { units: [{ id: "u", hero: cls, level: 20 }] }).unit("u").S; return Math.abs(S.bres) + Math.abs(S.sres) + Math.abs(S.mres); };
  return plains.get(data) ?? plains.set(data, data.heroes.map(h => [h.cls, armor(h.cls)]).reduce((a, b) => b[1] < a[1] ? b : a)[0]).get(data);
}

// score plays a scenario and adds up how it went for one unit.
export function score(data, setup, id, seconds, seeds = [7]) {
  const sum = { dps: 0, heal: 0, taken: 0, foes: 0, foeHeal: 0, kill: 0, death: 0 };
  for (const seed of seeds) {
    const sim = new Sim(data, setup, { quiet: true, seed }), me = sim.unit(id);
    let kill = seconds, death = seconds;
    for (let n = Math.round(seconds / 0.05); n > 0; n--) {
      sim.step();
      if (kill === seconds && me.kills) kill = sim.time;
      if (!me.alive) { death = sim.time; break; }
    }
    const t = sim.totals(id), lived = Math.min(seconds, sim.time);
    sum.dps += t.damage / lived; sum.heal += t.heal / lived; sum.taken += t.taken / lived; sum.kill += kill; sum.death += death;
    for (const u of sim.units) if (u.team !== me.team) { const o = sim.totals(u.id); sum.foes += o.damage / lived; sum.foeHeal += o.heal / lived; }
  }
  for (const k in sum) sum[k] /= seeds.length;
  return sum;
}

export const withItem = (setup, id, cls, imbue = 0) => ({ ...setup, units: setup.units.map(u => u.id !== id ? u : { ...u, items: [...(u.items || []).filter(c => c !== cls), cls], imbue: { ...u.imbue, [cls]: u.imbue?.[cls] ?? imbue } }) });
export const withoutItem = (setup, id, cls) => ({ ...setup, units: setup.units.map(u => u.id !== id ? u : { ...u, items: (u.items || []).filter(c => c !== cls) }) });

// ranking plays the scenario once for each item and yields how much each one changed.
export function* ranking(data, setup, id, seconds, wanted) {
  const have = new Set(setup.units.find(u => u.id === id).items || []);
  const list = data.items.filter(i => !have.has(i.cls) && wanted(i));
  const base = score(data, setup, id, seconds);
  for (const item of list) {
    let best = null;
    const hero = setup.units.find(u => u.id === id).hero;
    for (const slot of item.imbue ? [0, 1, 2, 3].filter(s => imbuable(data, item, hero, s)) : [0]) {
      const s = score(data, withItem(setup, id, item.cls, slot), id, seconds);
      if (!best || s.dps > best.dps) best = { ...s, slot };
    }
    yield { item, n: list.length, base, now: best, dps: best.dps - base.dps, heal: best.heal - base.heal, taken: base.taken - best.taken, death: best.death - base.death, kill: base.kill - best.kill };
  }
}
export { scaled };
