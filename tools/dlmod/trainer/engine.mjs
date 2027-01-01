// The item trainer's simulation: heroes with levels, abilities and items in a small arena, stepped
// 20 times a second. It draws nothing and touches no page, so the page can run it live, run it
// ahead to compare items, and the tests can run it in Node.
//
// Numbers come from data.json (tools/update_trainer_data.py). The rules are the ones the game's
// community documented; docs/trainer.md lists them and says which are assumptions.

import { ITEMS } from "./items.mjs";
import { ABILITIES } from "./abilities.mjs";

export const TICK = 0.05;
const LIGHT_MELEE = { every: 0.7, range: 3 }, HEAVY_MELEE = { every: 1.5, range: 6 };
const COMBAT_SECONDS = 5; // out of combat after this long without damage dealt or taken
const SWING = 0.5; // a swing by hand reaches whoever stands up to 60° off the way they look
const PARRY_SECONDS = 0.6, PARRY_COOLDOWN = 5, PARRY_STUN = 2.75;

// The game's name for what a value changes -> the simulation's.
const STAT = {
  HEALTH_MAX: "hp", HEALTH_MAX_PERCENT: "hpPct", BASE_HEALTH_PERCENT: "baseHpPct", HEALTH_REGEN_PER_SECOND: "regen",
  EXTERNAL_HEALTH_REGEN_PER_SECOND: "regen", OUT_OF_COMBAT_HEALTH_REGEN: "oocRegen",
  TECH_POWER: "sp", TECH_POWER_PERCENT: "spPct", WEAPON_DAMAGE_INCREASE: "wp", CLOSE_RANGE_WEAPON_DAMAGE_INCREASE: "wp",
  LONG_RANGE_BULLET_DAMAGE_INCREASE: "wp", WEAPON_DAMAGE_TO_NPC_INCREASE: "npcWp", FLAT_BULLET_DAMAGE_POST_SCALE: "flat",
  FIRE_RATE: "fr", FIRE_RATE_SLOW: "frSlow", AMMO_CLIP_SIZE: "clip", AMMO_CLIP_SIZE_PERCENT: "clipPct", RELOAD_SPEED: "reload",
  BONUS_BULLET_SPEED_PERCENT: "bulletSpeed", BONUS_ATTACK_RANGE_PERCENT: "falloff",
  BULLET_ARMOR_DAMAGE_RESIST: "bres", TECH_RESIST: "sres", MELEE_RESIST: "mres",
  BULLET_AND_MELEE_RESIST_REDUCTION: "bshred", TECH_RESIST_REDUCTION: "sshred", MELEE_RESIST_REDUCTION: "mshred",
  MELEE_DAMAGE_INCREASE: "melee", MELEE_TRAVEL_DISTANCE_PERCENTAGE: "meleeRange",
  TECH_RANGE_PERCENT: "range", TECH_RADIUS_PERCENT: "radius", BONUS_ABILITY_DURATION_PERCENTAGE: "dur",
  COOLDOWN_REDUCTION_PERCENTAGE: "cdr", ITEM_COOLDOWN_REDUCTION_PERCENTAGE: "icdr", ULTIMATE_COOLDOWN_REDUCTION_PERCENTAGE: "ultCdr",
  COOLDOWN_BETWEEN_CHARGE_REDUCTION_PERCENTAGE: "chargeCdr", BONUS_ABILITY_CHARGES: "charges",
  TECH_LIFESTEAL: "slife", BULLET_LIFESTEAL: "blife", HEAL_AMP_CAST_PERCENT: "healOut", HEAL_AMP_RECEIVE_PERCENT: "healIn",
  HEAL_AMP_REGEN_PERCENT: "regenIn", STATUS_RESISTANCE: "tenacity", MOVEMENT_SLOW_RESISTANCE: "slowRes",
  MOVEMENT_SPEED_SLOW_PERCENT: "slow", MOVEMENT_SPEED_MAX: "speed", MOVEMENT_SPEED_MAX_PERCENT: "speedPct", SPRINT_SPEED_BONUS: "sprint",
  STAMINA: "stamina", STAMINA_REGEN_PER_SECOND_PERCENTAGE: "staminaRegen", MOVEMENT_GROUND_DASH_REDUCTION_PERCENT: "dashSlow",
  MOVEMENT_SPEED_WHILE_SHOOTING_PENALTY_REDUCTION_PERCENT: "steady",
  ALL_DAMAGE_MULTIPLIER: "dmgOut", OUTGOING_DAMAGE_PERCENTAGE_CHANGE: "dmgOut", TECH_DAMAGE_MULTIPLIER: "spiritOut",
  ALL_DAMAGE_TAKEN_INCREASE: "taken", BULLET_DAMAGE_TAKEN_INCREASE: "bulletTaken", ALL_DAMAGE_TAKEN_REDUCTION: "takenCut",
  BULLET_EVASION: "evasion", PARRY_COOLDOWN_REDUCTION_FIXED: "parryCd", CRIT_DAMAGE_RECEIVED_SCALE: "critResist",
};
// Values counted in units, not in percent.
const FLAT = new Set(["hp", "regen", "oocRegen", "sp", "flat", "clip", "speed", "sprint", "stamina", "charges", "parryCd"]);
// Sources of these multiply what is left (two 20% are 36%); the rest add up.
const DIMINISHING = new Set(["bres", "sres", "mres", "bshred", "sshred", "mshred", "cdr", "icdr", "ultCdr", "chargeCdr", "tenacity", "slowRes",
  "frSlow", "slow", "healCut", "regenCut", "dmgCut", "spiritCut", "takenCut", "evasion", "dashSlow"]);
// Always a harm, so an item's own value of it is meant for the enemy.
const HARMS = new Set(["slow", "frSlow", "bshred", "sshred", "mshred", "dashSlow"]);
export const PERCENT_STATS = stat => !FLAT.has(stat);

// What each state stops, and whether Unstoppable keeps it off.
export const STATUS = {
  stun: { act: 1, shoot: 1, move: 1, cast: 1, item: 1, hard: 1 }, sleep: { act: 1, shoot: 1, move: 1, cast: 1, item: 1, hard: 1 },
  petrify: { act: 1, shoot: 1, move: 1, cast: 1, item: 1, hard: 1 }, freeze: { act: 1, shoot: 1, move: 1, cast: 1, item: 1, hard: 1 },
  fear: { act: 1, shoot: 1, cast: 1, item: 1, hard: 1 }, lift: { act: 1, shoot: 1, move: 1, cast: 1, item: 1, hard: 1 },
  silence: { cast: 1, hard: 1 }, curse: { cast: 1, item: 1, shoot: 1, hard: 1 }, disarm: { shoot: 1, hard: 1 },
  immobilize: { move: 1, hard: 1 }, movesilence: { hard: 0 }, nostamina: {}, noheal: {},
  unstoppable: { good: 1 }, invulnerable: { good: 1 }, untargetable: { good: 1 }, stealth: { good: 1 }, bulletproof: { good: 1 },
  deathproof: { good: 1 }, airborne: { good: 1 }, busy: { good: 1, shoot: 1, cast: 1 }, void: { good: 1, act: 1, shoot: 1, cast: 1, item: 1 },
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function random(seed) { // mulberry32: the same seed plays the same fight
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// index gives the data by class name, once per data object.
const indexes = new WeakMap();
export function index(data) {
  if (!indexes.has(data)) {
    indexes.set(data, {
      items: new Map(data.items.map(i => [i.cls, i])), heroes: new Map(data.heroes.map(h => [h.cls, h])), abilities: data.abilities,
    });
  }
  return indexes.get(data);
}

// scaled is a value as its owner has it now: S holds the owner's stats.
export function scaled(prop, S, bonus = 0, share = 0) {
  if (!prop) return 0;
  let v = prop.v + bonus;
  const s = prop.s;
  if (s) {
    const k = s[0] + share;
    if (k && s[1]) {
      const by = s[1] === "sp" ? S.sp : s[1] === "boons" ? S.boons : s[1] === "wp" ? (k > 10 ? S.wp : S.wp * 100)
        : s[1] === "melee" ? S.baseLight : s[1] === "heavy" ? S.baseHeavy : S.bullet;
      v += k * by;
    }
    for (const m of s[2]) {
      if (m === "dur") v *= 1 + S.dur; else if (m === "range") v *= 1 + S.range; else if (m === "radius") v *= 1 + S.radius;
    }
  }
  return v;
}

// modsOf turns typed properties into stat changes, in the simulation's units (percent as a fraction).
export function modsOf(item, names, S, times = 1) {
  const out = {};
  for (const name of names) {
    const prop = item.props[name];
    const stat = prop && STAT[prop.t];
    if (!stat) continue;
    let v = scaled(prop, S) * times;
    if (HARMS.has(stat)) v = Math.abs(v);
    out[stat] = (out[stat] || 0) + (FLAT.has(stat) ? v : v / 100);
  }
  return out;
}

const withTwins = (item, names) => { // the tooltip names one of each pair; the game changes both
  const out = [...names];
  for (const [a, b] of [["TechRangeMultiplier", "TechRadiusMultiplier"], ["TechRangeMultiplierBuff", "TechRadiusMultiplierBuff"],
    ["HealAmpCastPercent", "HealAmpRegenPercent"], ["HealAmpReceivePenaltyPercent", "HealAmpRegenPenaltyPercent"]]) {
    if (names.includes(a) && item.props[b] && !names.includes(b)) out.push(b);
  }
  return out;
};

// ownedMods are the stats an item gives just for being owned.
function ownedMods(item) {
  const def = ITEMS[item.cls.slice(8)] || {}, skip = new Set(def.notOwned || []);
  const names = Object.keys(item.props).filter(n => item.props[n].i && !skip.has(n) && !HARMS.has(STAT[item.props[n].t]));
  return withTwins(item, [...new Set([...names, ...(def.always || [])])]);
}

// imbuable says whether an item can be put into an ability: most need one that is used by hand, and
// some leave the ultimate out.
export function imbuable(data, item, hero, slot) {
  const cls = index(data).heroes.get(hero).abilities[slot];
  return !!item.imbue && !(item.imbue === "imbue_active_non_ult" && slot === 3) && (item.imbue === "imbue_modifier_value" || !ABILITIES[cls]?.passive);
}
// imbueSlot is the wanted slot, or the first one the item fits.
export const imbueSlot = (data, item, hero, want = 0) => imbuable(data, item, hero, want) ? want : Math.max(0, [0, 1, 2, 3].findIndex(s => imbuable(data, item, hero, s)));

export function investment(data, slot, souls) {
  let bonus = 0;
  for (const [at, v] of data.investment[slot]) if (souls >= at) bonus = v;
  return bonus;
}

export function levelOf(data, souls) {
  let level = 1;
  data.levels.forEach(([at], i) => { if (souls >= at) level = i + 1; });
  return level;
}

let nextUnit = 1;

class Unit {
  constructor(sim, setup) {
    const ix = sim.ix;
    this.sim = sim;
    this.id = setup.id || "u" + nextUnit++;
    this.role = setup.role || "enemy"; // me, ally or enemy
    this.team = this.role === "enemy" ? 1 : 0;
    this.hero = ix.heroes.get(setup.hero) || sim.data.heroes[0];
    this.level = clamp(setup.level || 1, 1, sim.data.levels.length);
    this.items = [...new Set(setup.items || [])].map(c => ix.items.get(c)).filter(Boolean);
    this.imbue = { ...(setup.imbue || {}) }; // item class -> ability slot
    for (const i of this.items) if (i.imbue) this.imbue[i.cls] = imbueSlot(sim.data, i, this.hero.cls, this.imbue[i.cls]);
    this.tiers = (setup.tiers || [0, 0, 0, 0]).slice(0, 4);
    this.x = setup.x || 0; this.y = setup.y || 0;
    this.home = [this.x, this.y];
    this.order = { shoot: false, headshots: 0, accuracy: 1, melee: "", cast: [false, false, false, false], use: false, move: "hold", target: null, ...(setup.order || {}) };
    this.abilities = this.hero.abilities.map((cls, slot) => ({ cls, slot, info: ix.abilities[cls], spec: ABILITIES[cls] || [], ready: 0, charges: 1, max: 1, nextUse: 0 }));
    this.effects = []; this.cds = {}; this.mem = {};
    this.barriers = []; this.alive = true; this.kills = 0; this.deaths = 0;
    this.lastHurt = -99; this.lastDealt = -99; this.busy = 0; this.parryUntil = -1; this.parryReady = 0;
    this.shootingSince = -1; this.nextShot = 0; this.burstLeft = 0; this.spin = 0; this.reloadUntil = 0; this.nextMelee = 0; this.nextUse = 0;
    this.taken = {}; this.healedBy = {};
    this.spent = { weapon: 0, vitality: 0, spirit: 0 };
    for (const i of this.items) if (i.cost < 9999) this.spent[i.slot] += i.cost; // Street Brawl's own items have no price
    this.owned = this.items.map(item => ({ item, def: ITEMS[item.cls.slice(8)] || {}, names: ownedMods(item) }));
    const gun = this.hero.gun, base = this.hero.stats;
    this.S = { boons: 0, sp: 0, wp: 0, dur: 0, range: 0, radius: 0, slife: 0, charges: 0, shotEvery: 1, hp: base.max_health, baseLight: base.light_melee_damage, baseHeavy: base.heavy_melee_damage, bullet: gun.damage };
    this.hp = this.S.hp * (setup.hpPct ?? 1);
    this.compute(); this.compute();
    this.hp = this.S.hp * (setup.hpPct ?? 1);
    this.ammo = this.S.clip;
    this.stamina = this.S.stamina;
    for (const a of this.abilities) { a.max = this.maxCharges(a); a.charges = a.max; }
  }

  // --- stats ---
  has(status) { return this.effects.some(e => e.status === status && !e.held); }
  stops(what) { return this.effects.some(e => e.status && !e.held && STATUS[e.status]?.[what]); }
  imbued(cls, slot) { return (this.imbue[cls] ?? 0) === slot; }

  // gap is the time from one shot, or one burst's last, to the next; spin is how far, from 0 to 1,
  // a gun that spins up has got.
  gap(spin) {
    const { cycle, spin: fast } = this.hero.gun, at = cycle + (fast ? (fast[0] - cycle) * spin : 0);
    return 1 / ((1 / at + this.S.moreShots) * this.S.haste);
  }
  compute() {
    const h = this.hero, d = this.sim.data, st = h.stats, pb = h.perBoon, boons = d.levels[this.level - 1][1];
    const sum = {}, left = {}, from = this.sources = this.sim.explain ? {} : null;
    const add = (stat, v, src) => {
      if (!v) return;
      if (stat === "healIn") { if (v < 0) { stat = "healCut"; v = -v; } }
      else if (stat === "regenIn") { if (v < 0) { stat = "regenCut"; v = -v; } }
      else if (stat === "dmgOut" && v < 0) { stat = "dmgCut"; v = -v; }
      else if (stat === "spiritOut" && v < 0) { stat = "spiritCut"; v = -v; }
      if (DIMINISHING.has(stat)) left[stat] = (left[stat] ?? 1) * (1 - Math.min(v, 1)); else sum[stat] = (sum[stat] || 0) + v;
      if (from) (from[stat] ||= []).push([src, v]);
    };
    const before = { ...this.S, boons };
    for (const o of this.owned) {
      if (!o.flat) { // the same all fight long, unless one of them grows with a stat
        const flat = Object.entries(modsOf(o.item, o.names, before));
        if (o.names.some(n => o.item.props[n].s?.[1])) o.now = flat; else o.flat = flat;
      }
      for (const [stat, v] of o.flat || o.now) add(stat, v, o.item.cls);
      if (o.def.while && this.alive) {
        const m = o.def.while(this.sim.context(this, o.item));
        for (const stat in m) add(stat, m[stat], o.item.cls);
      }
    }
    for (const e of this.effects) if (e.mods && !e.held) for (const stat in e.mods) add(stat, e.mods[stat] * (e.stacks || 1), e.src);
    for (const aura of this.sim.auras) if (aura.on === this) for (const stat in aura.mods) add(stat, aura.mods[stat], aura.src);
    const g = k => sum[k] || 0, cut = k => 1 - (left[k] ?? 1);
    const S = this.S = {};
    S.boons = boons;
    S.sp = Math.max(0, (boons * (pb.TECH_POWER || 0) + investment(d, "spirit", this.spent.spirit) + g("sp")) * (1 + g("spPct")));
    const grow = name => { const r = h.scaling[name]; return r ? r[0] * S.sp : 0; };
    S.wp = investment(d, "weapon", this.spent.weapon) / 100 + g("wp");
    S.bullet = h.gun.damage + boons * (pb.BASE_BULLET_DAMAGE_FROM_LEVEL || 0) + grow("EBulletDamage");
    S.flat = g("flat"); S.npcWp = g("npcWp");
    const vit = investment(d, "vitality", this.spent.vitality) / 100;
    S.hp = Math.max(1, ((st.max_health + boons * (pb.BASE_HEALTH_FROM_LEVEL || 0)) * (1 + vit + g("baseHpPct")) + g("hp")) * (1 + g("hpPct")));
    S.regen = (st.base_health_regen || 0) + g("regen") + grow("EBaseHealthRegen");
    S.oocRegen = g("oocRegen");
    // Fire rate: bonuses add up, slows multiply, never below -50%.
    S.fr = Math.max(-0.5, g("fr") + grow("EFireRate") / 100 - cut("frSlow"));
    // It shortens the time between shots. Of a burst it shortens only the pause after it, and a gun
    // that spins up counts with its full speed, as in the game's own numbers.
    const gun = h.gun, quick = gun.burst > 1 ? gun.burstCycle : 0;
    S.haste = S.fr >= 0 ? 1 + S.fr : 1 / (1 - S.fr); S.moreShots = grow("ERoundsPerSecond");
    S.shotEvery = gun.cycle / gun.burst + quick;
    S.rps = 1 / (this.gap(1) / gun.burst + quick);
    S.clip = Math.max(1, Math.round((gun.clip + grow("EClipSize")) * (1 + g("clipPct")) + g("clip")));
    S.reload = gun.reload * (gun.singleReload ? S.clip : 1) * Math.max(0.2, 1 + g("reload"));
    const boonMelee = pb.BASE_MELEE_DAMAGE_FROM_LEVEL || 0;
    S.baseLight = st.light_melee_damage + boons * boonMelee;
    S.baseHeavy = st.heavy_melee_damage + boons * boonMelee * st.heavy_melee_damage / st.light_melee_damage + grow("EHeavyMeleeDamage");
    // Weapon damage counts half for melee.
    S.light = S.baseLight * (1 + g("melee") + S.wp / 2); S.heavy = S.baseHeavy * (1 + g("melee") + S.wp / 2);
    S.meleeRange = 1 + g("meleeRange");
    const res = (k, start) => 1 - (1 - start) * (left[k] ?? 1);
    S.bres = res("bres", ((st.bullet_armor_damage_reduction || 0) + grow("EBulletArmorDamageReduction")) / 100) - cut("bshred");
    S.sres = res("sres", ((st.tech_armor_damage_reduction || 0) + grow("ETechArmorDamageReduction")) / 100) - cut("sshred");
    S.mres = cut("mres"); S.mshred = cut("mshred");
    S.bshred = cut("bshred"); S.sshred = cut("sshred");
    for (const k of ["cdr", "icdr", "ultCdr", "chargeCdr", "tenacity", "slowRes", "healCut", "regenCut", "dmgCut", "spiritCut", "takenCut", "evasion", "frSlow", "dashSlow"]) S[k] = cut(k);
    for (const k of ["range", "radius", "dur", "blife", "slife", "healOut", "healIn", "regenIn", "dmgOut", "spiritOut", "taken", "bulletTaken", "charges", "critResist", "bulletSpeed", "falloff", "staminaRegen", "parryCd", "steady"]) S[k] = g(k);
    S.stamina = Math.max(0, (st.stamina || 3) + g("stamina"));
    S.slow = cut("slow") * (1 - S.slowRes);
    S.sprint = (st.sprint_speed || 0) + g("sprint") + grow("ESprintSpeed");
    S.speed = Math.max(1, (st.max_move_speed || 6.5) + grow("EMaxMoveSpeed") + g("speed")) * (1 + g("speedPct")) * (1 - S.slow);
    S.dps = S.bullet * gun.bullets * (1 + S.wp) * S.rps;
    if (from) { // what the shop sections' souls and the level's boons add, next to the items
      const put = (stat, src, v) => { if (v) (from[stat] ||= []).unshift([src, v]); };
      put("wp", "investment", investment(d, "weapon", this.spent.weapon) / 100);
      put("hp", "investment", (st.max_health + boons * (pb.BASE_HEALTH_FROM_LEVEL || 0)) * vit); put("hp", "boons", boons * (pb.BASE_HEALTH_FROM_LEVEL || 0));
      put("sp", "investment", investment(d, "spirit", this.spent.spirit)); put("sp", "boons", boons * (pb.TECH_POWER || 0));
    }
    if (this.maxHp !== undefined && S.hp > this.maxHp && this.alive) this.hp += S.hp - this.maxHp; // new health comes filled
    this.maxHp = S.hp;
    if (this.hp > S.hp) this.hp = S.hp;
    return S;
  }

  // abilityStats are the stats one ability sees: imbues and charge bonuses are its own.
  abilityStats(slot) {
    const own = this.own ||= this.owned.filter(o => o.def.ability);
    if (!own.length && (slot !== 3 || !this.S.ultCdr)) return this.S;
    const S = Object.create(this.S), a = this.abilities[slot], left = { cdr: 1 - S.cdr };
    if (slot === 3) left.cdr *= 1 - S.ultCdr;
    for (const o of own) {
      const f = o.def.ability;
      const m = f && f(this.sim.context(this, o.item), slot, a);
      if (!m) continue;
      for (const k in m) { if (k === "cdr") left.cdr *= 1 - m.cdr; else S[k] = (S[k] || 0) + m[k]; }
    }
    S.cdr = 1 - left.cdr;
    return S;
  }
  // value is one of an ability's numbers with its bought tiers and the hero's stats.
  value(slot, name, S = this.abilityStats(slot)) {
    const a = this.abilities[slot], prop = a.info.props[name];
    if (!prop) return 0;
    let bonus = 0, share = 0;
    for (let t = 0; t < (this.tiers[slot] || 0); t++) for (const [n, v, how] of a.info.up[t] || []) if (n === name) { if (how) share += v; else bonus += v; }
    return scaled(prop, S, bonus, share);
  }
  baseCharges(slot) {
    const a = this.abilities[slot];
    let n = a.info.props.AbilityCharges?.v || 0;
    for (let t = 0; t < (this.tiers[slot] || 0); t++) for (const [name, v] of a.info.up[t] || []) if (name === "AbilityCharges") n += v;
    return n;
  }
  maxCharges(a) {
    let n = this.baseCharges(a.slot);
    if (n > 0) n += Math.round(this.S.charges);
    for (const o of this.owned) if (o.def.charges) n += o.def.charges(this.sim.context(this, o.item), a.slot, n > 0);
    return Math.max(1, n);
  }
  cooldown(slot, S = this.abilityStats(slot)) { return this.value(slot, "AbilityCooldown", S) * (1 - S.cdr); }
  barrier() { return this.barriers.reduce((n, b) => n + b.amount, 0); }
  inCombat() { return this.sim.time - Math.max(this.lastHurt, this.lastDealt) < COMBAT_SECONDS; }
}

export class Sim {
  constructor(data, setup, options = {}) {
    this.data = data; this.ix = index(data);
    this.time = 0; this.random = random(options.seed ?? 7);
    this.explain = !!options.explain;
    this.log = []; this.events = []; this.quiet = !!options.quiet;
    this.later = []; this.auras = []; this.zones = [];
    this.dealt = {}; // unit id -> { source: { bullet, spirit, melee, heal } }
    this.units = [];
    this.immortal = !!setup.immortal;
    for (const u of setup.units) this.units.push(new Unit(this, u));
    this.steps = 0;
    this.refreshAuras();
    for (const u of this.units) { u.compute(); u.hp = u.S.hp * (setup.units[this.units.indexOf(u)].hpPct ?? 1); }
  }

  unit(id) { return this.units.find(u => u.id === id); }
  enemiesOf(u) { return this.units.filter(o => o.team !== u.team && o.alive); }
  alliesOf(u) { return this.units.filter(o => o.team === u.team && o.alive); }
  near(u, radius, list) { return list.filter(o => distance(u, o) <= radius + 0.01).sort((a, b) => distance(u, a) - distance(u, b)); }
  // targetOf is whom a unit is up against: the one it was told, or the nearest. Who aims by hand has
  // an aim, set before every step (app.mjs): on is the unit under the crosshair, if any, crit whether
  // that is the head, near the one closest to the crosshair for what needs no exact aim, and yaw the
  // way they look.
  targetOf(u) {
    const chosen = u.order.target && this.unit(u.order.target);
    if (u.aim) { const o = u.aim.near && this.unit(u.aim.near); return o?.alive ? o : null; }
    if (chosen && chosen.alive && chosen.team !== u.team) return chosen;
    return this.near(u, 1e9, this.enemiesOf(u))[0] || null;
  }

  note(type, data) {
    const row = { t: this.time, type, ...data };
    this.events.push(row);
    if (this.events.length > 2000) this.events.splice(0, 1000);
    if (!this.quiet && type !== "shot" && !row.quiet) { this.log.push(row); if (this.log.length > 4000) this.log.splice(0, 1000); }
    return row;
  }
  after(seconds, run) { this.later.push({ at: this.time + seconds, run }); }

  count(u, src, kind, amount) {
    const row = (this.dealt[u.id] ||= {})[src] ||= { bullet: 0, melee: 0, spirit: 0, pure: 0, heal: 0 };
    row[kind] += amount;
  }

  // context is what an item's rules get: its values, its owner, and what they may do.
  context(me, item, extra) {
    const sim = this, cache = me.ctx ||= new Map();
    let c = cache.get(item.cls);
    if (!c) {
      c = {
        sim, me, item, src: item.cls,
        get S() { return me.S; }, get t() { return sim.time; }, get mem() { return me.mem[item.cls] ||= {}; },
        p: name => scaled(item.props[name], me.S),
        mods: (...names) => modsOf(item, withTwins(item, names), me.S),
        ready: (key = "", sec) => (me.cds[item.cls + key] || 0) <= sim.time && (sim.startCooldown(me, item.cls + key, sec ?? c.p("AbilityCooldown")), true),
        running: (key = "") => me.effects.some(e => e.id === item.cls + ":" + key + ":" + me.id),
        isReady: (key = "") => (me.cds[item.cls + key] || 0) <= sim.time,
        // charged is ready for items that charge up over time and are not touched by item cooldowns.
        charged: name => (me.cds[item.cls] || 0) <= sim.time && (me.cds[item.cls] = sim.time + c.p(name), true),
        buff: (names, dur, o = {}) => sim.effect(o.to || me, { src: item.cls, by: me, dur, mods: Array.isArray(names) ? c.mods(...names) : names, ...o }),
        debuff: (to, names, dur, o = {}) => sim.effect(to, { src: item.cls, by: me, dur, bad: true, mods: Array.isArray(names) ? c.mods(...names) : names, ...o }),
        status: (to, status, dur, o = {}) => sim.effect(to, { src: item.cls, by: me, dur, status, bad: !STATUS[status].good, key: status, ...o }),
        damage: (to, amount, o = {}) => sim.damage(me, to, amount, o.type || "spirit", { src: item.cls, item: true, ...o }),
        dot: (to, dps, dur, o = {}) => sim.effect(to, { src: item.cls, by: me, dur, bad: true, key: "dot", ...o, dot: { dps, type: "spirit", ...o.dot } }),
        heal: (to, amount, o = {}) => sim.heal(me, to, amount, { src: item.cls, ...o }),
        barrier: (to, amount, dur) => sim.addBarrier(to, amount, dur, item.cls, me),
        buildup: (to, run) => sim.buildup(me, to, item.cls, c.p("BuildUpPerShot"), c.p("BuildUpDuration") || 5, run),
        enemies: (radius, at = me) => sim.near(at, radius, sim.enemiesOf(me)), allies: (radius, at = me) => sim.near(at, radius, sim.alliesOf(me)),
        after: (sec, run) => sim.after(sec, run), show: (kind, o = {}) => sim.note(kind, { src: item.cls, from: me.id, ...o }),
        chance: percent => sim.random() * 100 < percent,
        above: percent => me.hp > me.S.hp * percent / 100, imbued: slot => me.imbued(item.cls, slot),
      };
      cache.set(item.cls, c);
    }
    return extra ? Object.assign(Object.create(c, { S: { get: () => me.S }, t: { get: () => sim.time } }), extra) : c;
  }

  // hook runs one kind of rule of all of a unit's items. When asked to explain, it also notes what
  // each item changed about the shot, swing or hit it was shown.
  hook(u, name, extra) {
    for (const o of u.owned) if (o.def[name]) {
      const subject = this.explain && (extra?.shot || extra?.swing || extra?.evade || (name === "guard" && extra.hit));
      const before = subject && { ...subject, extraTargets: subject.extraTargets?.length };
      o.def[name](this.context(u, o.item, extra));
      if (!before) continue;
      const change = {};
      for (const k in subject) { const v = k === "extraTargets" ? subject[k].length : subject[k]; if (typeof v !== "object" && v !== before[k]) change[k] = [before[k], v]; }
      if (Object.keys(change).length) this.note("change", { src: o.item.cls, from: u.id, to: extra.to?.id, what: name, change });
    }
  }

  startCooldown(u, key, seconds) { u.cds[key] = this.time + seconds * (1 - u.S.icdr); }

  // --- effects ---
  // effect puts a buff or debuff on a unit: stat changes, a state, damage over time, or all three.
  effect(to, e) {
    if (!to.alive) return null;
    const foe = e.by && e.by.team !== to.team;
    if (e.bad && foe && (to.has("invulnerable") || to.has("void"))) return null;
    let dur = e.dur;
    if (e.bad && foe && !e.field && !(e.channel && e.dot)) dur *= 1 - to.S.tenacity; // a beam or a burning floor is no debuff that wears off sooner
    const rule = e.status && STATUS[e.status], save = { cancel: false };
    if (e.bad && foe) for (const o of to.owned) if (o.def.ward) o.def.ward(this.context(to, o.item, { e, save }));
    if (save.cancel) { this.note("resist", { src: e.src, from: e.by.id, to: to.id, status: e.status }); return null; }
    if (rule && rule.hard && foe) {
      for (const o of to.owned) if (!save.cancel && o.def.ccd) o.def.ccd(this.context(to, o.item, { cc: e.status, from: e.by, save }));
      if (save.cancel) { this.note("resist", { src: e.src, from: e.by.id, to: to.id, status: e.status }); return null; }
    }
    const key = e.src + ":" + (e.key || "") + (e.shared ? "" : ":" + (e.by?.id || ""));
    const old = to.effects.find(x => x.id === key);
    if (old) {
      old.until = Math.max(old.until, this.time + dur); old.mods = e.mods; old.dot = e.dot ? { ...e.dot, next: old.dot?.next ?? this.time + 0.5 } : old.dot;
      const more = Math.min(e.max || 1, (old.stacks || 1) + (e.stacks || 1));
      if (more !== old.stacks) this.note("effect", { src: e.src, from: e.by?.id, to: to.id, bad: !!e.bad, status: e.status, stacks: more, dur });
      old.stacks = more;
      to.compute();
      return old;
    }
    const added = { ...e, id: key, born: this.time, until: this.time + dur, stacks: Math.min(e.max || 1, e.stacks || 1) };
    if (e.dot) added.dot = { ...e.dot, next: this.time + 0.5 };
    to.effects.push(added);
    this.note("effect", { src: e.src, from: e.by?.id, to: to.id, bad: !!e.bad, status: e.status, mods: e.mods, stacks: added.stacks, dur, dot: e.dot, hot: e.hot, amp: e.amp, leech: e.leech, grow: e.grow, spotted: e.spotted, dark: e.dark, bullets: !!e.onHit, untilReload: e.untilReload, quiet: e.hidden });
    if (e.hot && e.by) this.hook(e.by, "healed", { to });
    if (rule && rule.act && rule.hard) { // interrupts what the target was doing
      to.busy = Math.min(to.busy, this.time);
      this.interrupt(to);
    }
    to.compute();
    return added;
  }
  interrupt(u) {
    for (const o of this.units) for (const e of o.effects) if (e.channel && e.by === u) e.until = this.time;
    for (const z of this.zones) if (z.channel && z.by === u) z.until = this.time;
  }
  // purge takes debuffs (or, with good, buffs) off a unit.
  purge(u, { good = false, hard = true } = {}) {
    const goes = u.effects.filter(e => !!e.bad !== good && !e.sticky && !(e.ult && !e.bad) && !(e.bad && e.ult) && (hard || !["stun", "sleep"].includes(e.status)));
    if (goes.length) { u.effects = u.effects.filter(e => !goes.includes(e)); u.compute(); this.note("purge", { to: u.id, n: goes.length }); }
    return goes.length;
  }
  addBarrier(to, amount, dur, src, by) {
    if (!to.alive || amount <= 0) return;
    to.barriers = to.barriers.filter(b => b.src !== src);
    to.barriers.push({ src, amount, until: this.time + dur });
    this.note("barrier", { src, from: by.id, to: to.id, amount, dur });
  }
  // buildup fills a meter on the target with every shot and runs when it is full. A shot fills
  // T / (1 + T) / value of it, T being the gun's own time between shots (docs/trainer.md).
  buildup(me, to, src, value, decay, run) {
    const T = me.S.shotEvery, all = me.mem.buildup ||= {}, key = src + to.id;
    const row = all[key] ||= { v: 0, at: this.time };
    if (this.time - row.at > decay) row.v = 0;
    row.at = this.time;
    row.v += T / (1 + T) / value;
    if (row.v >= 0.9999) { row.v = 0; run(); }
  }

  // zone does something to every enemy inside a circle now and then: at a spot, or around a unit.
  zone(z) {
    const row = { born: this.time, until: this.time + z.dur, next: this.time + z.every, ...z };
    this.zones.push(row);
    this.note("zone", { src: z.src, from: z.by.id, on: z.on?.id, x: z.x, y: z.y, radius: z.radius, dur: z.dur });
    return row;
  }

  // --- damage and healing ---
  damage(from, to, amount, type, o = {}) {
    if (!to || !to.alive || !(amount > 0)) return 0;
    const hit = { amount, type, ...o };
    const depth = o.depth || 0;
    if (from !== to && (to.has("invulnerable") || to.has("void") || (type === "bullet" && to.has("bulletproof")))) {
      this.note("blocked", { src: o.src, from: from.id, to: to.id, kind: type });
      return 0;
    }
    const A = from.S, D = to.S;
    let mult = (1 + A.dmgOut) * (1 - A.dmgCut);
    if (type === "spirit") mult *= (1 + A.spiritOut) * (1 - A.spiritCut);
    mult *= (1 + D.taken) * (1 - D.takenCut);
    if (type === "bullet") mult *= 1 + D.bulletTaken;
    for (const e of to.effects) if (e.amp && e.by === from && !e.held && (!e.ampType || e.ampType === type)) mult *= 1 + e.amp * (e.stacks || 1);
    let resist = 0;
    if (type === "bullet") resist = hit.pierce ? Math.min(0, D.bres) : D.bres;
    else if (type === "melee") resist = 1 - (1 - D.bres) * (1 - D.mres) - D.mshred;
    else if (type === "spirit") resist = hit.pierce ? 0 : D.sres;
    hit.amount = amount * mult * (1 - Math.min(resist, 0.99));
    const credit = this.explain ? this.credit(from, to, type, hit.pierce) : [];
    if (from !== to && depth < 3) this.hook(to, "guard", { from, hit });
    if (from !== to && depth < 3) for (const a of to.abilities) if (a.spec.guard) a.spec.guard(this.kit(to, a.slot, from), { from, hit });
    let left = hit.amount;
    if (left <= 0) return 0;
    if (from !== to) { to.lastHurt = this.time; from.lastDealt = this.time; }
    let absorbed = 0;
    for (const b of to.barriers) { const n = Math.min(b.amount, left); b.amount -= n; left -= n; absorbed += n; }
    to.barriers = to.barriers.filter(b => b.amount > 0.01);
    const before = to.hp;
    to.hp -= left;
    if (o.nonlethal && to.hp < 1) to.hp = Math.min(before, 1);
    const kind = type;
    if (from !== to) { this.count(from, o.src || type, kind, hit.amount); to.taken[o.src || type] = (to.taken[o.src || type] || 0) + hit.amount; }
    this.note("damage", { src: o.src, from: from.id, to: to.id, amount: hit.amount, raw: amount, kind: type, crit: !!o.crit, absorbed, dot: !!o.dot, resist, ...(credit.length && { credit: credit.map(([src, share]) => [src, share * hit.amount]) }) });
    // Sleeping targets wake when hurt.
    for (const e of to.effects) if (e.status === "sleep" && this.time - e.born > 0.2 && !o.wakes) e.until = Math.min(e.until, this.time + 0.1);
    if (from !== to) for (const e of to.effects) {
      if (e.breaks) e.until = this.time;
      if (e.reveal) e.revealed = this.time + e.reveal;
      if (e.tally) e.tally.sum += hit.amount;
    }
    if (from !== to) {
      const steal = type === "bullet" ? A.blife : type === "spirit" ? A.slife + (o.lifesteal || 0) : 0;
      let extra = 0;
      if (type === "spirit") for (const e of to.effects) if (e.leech && from.team !== to.team && !e.held) extra += e.leech;
      if (steal + extra > 0) this.heal(from, from, hit.amount * (steal + extra), { src: type === "bullet" ? "bulletlifesteal" : "spiritlifesteal", passive: true });
      if (depth < 3) {
        this.hook(from, "dealt", { to, hit, amount: hit.amount, type, o, depth: depth + 1 });
        this.hook(to, "hurt", { from, to, hit, amount: hit.amount, type, o, depth: depth + 1 });
        for (const a of to.abilities) if (a.spec.hurt && to.tiers[a.slot] >= 0) a.spec.hurt(this.kit(to, a.slot, to), { from, amount: hit.amount, type });
      }
    }
    if (to.hp <= 0) this.die(from, to, o);
    return hit.amount;
  }

  // credit says what part of a hit is owed to each thing on its target: above 0 for what makes them
  // take more (the hit would have been that much smaller without it), below 0 for what protects them.
  credit(from, to, type, pierce) {
    const D = to.S, amps = to.effects.filter(e => e.amp && e.by === from && !e.held && (!e.ampType || e.ampType === type));
    const armor = type === "bullet" ? ["bres", "bshred"] : type === "melee" ? ["bres", "bshred", "mres", "mshred"] : type === "spirit" ? ["sres", "sshred"] : [];
    const stats = [...armor, "taken", "takenCut", ...(type === "bullet" ? ["bulletTaken"] : [])];
    const all = new Set(amps.map(e => e.src)); for (const k of stats) for (const [src] of to.sources[k] || []) all.add(src);
    if (!all.size) return [];
    const passes = without => { // the share of a hit that gets through
      const rows = k => (to.sources[k] || []).filter(([src]) => src !== without);
      const keep = list => list.reduce((n, [, v]) => n * (1 - Math.min(v, 1)), 1), sum = k => rows(k).reduce((n, [, v]) => n + v, 0);
      const left = (res, shred) => { const whole = keep(to.sources[res] || []); return (whole > 0 ? (1 - D[res] - D[shred]) / whole : 1) * keep(rows(res)) + 1 - keep(rows(shred)); };
      let gets = type === "bullet" ? left("bres", "bshred") : type === "melee" ? left("bres", "bshred") * keep(rows("mres")) + 1 - keep(rows("mshred")) : type === "spirit" ? left("sres", "sshred") : 1;
      if (pierce && type === "bullet") gets = Math.max(1, gets); else if (pierce && type === "spirit") gets = 1;
      gets = Math.max(0.01, gets) * (1 + sum("taken")) * keep(rows("takenCut")) * (type === "bullet" ? 1 + sum("bulletTaken") : 1);
      for (const e of amps) if (e.src !== without) gets *= 1 + e.amp * (e.stacks || 1);
      return gets;
    };
    const now = passes(null);
    return now > 0 ? [...all].map(src => [src, 1 - passes(src) / now]).filter(([, share]) => Math.abs(share) > 1e-6) : [];
  }

  die(from, to, o) {
    if (to.has("deathproof")) { to.hp = 1; return; }
    const save = { cancel: false };
    for (const own of to.owned) if (!save.cancel && own.def.dying) own.def.dying(this.context(to, own.item, { from, save }));
    if (save.cancel) { to.hp = Math.max(1, to.hp); return; }
    if (this.immortal && to.role === "enemy") { // a training dummy counts the kill and gets up
      to.deaths++; from.kills++;
      this.note("kill", { src: o.src, from: from.id, to: to.id });
      this.hook(from, "kill", { to });
      for (const e of to.effects) if (e.onKill) e.onKill(from);
      to.hp = to.S.hp;
      return;
    }
    to.alive = false; to.hp = 0; to.deaths++; from.kills++;
    this.note("kill", { src: o.src, from: from.id, to: to.id });
    this.hook(from, "kill", { to });
    for (const e of to.effects) if (e.onKill) e.onKill(from);
    to.effects = []; to.barriers = [];
  }

  heal(from, to, amount, o = {}) {
    if (!to.alive || !(amount > 0) || to.has("noheal")) return 0;
    const cut = o.regen ? to.S.regenCut : to.S.healCut, amp = o.regen ? to.S.regenIn : to.S.healIn;
    const total = amount * Math.max(0, 1 + amp - cut) * (o.passive || o.regen ? 1 : 1 + from.S.healOut);
    const done = Math.min(total, to.S.hp - to.hp);
    to.hp += Math.max(0, done);
    if (done > 0) this.count(from, o.src || "heal", "heal", done);
    if (!o.passive && !o.regen) {
      this.note("heal", { src: o.src, from: from.id, to: to.id, amount: done, wasted: total - done });
      if (!o.tick) this.hook(from, "healed", { to });
    } else if (done > 0.5 && o.passive) this.events.push({ t: this.time, type: "leech", src: o.src, from: from.id, to: to.id, amount: done });
    return done;
  }

  // --- the gun ---
  shoot(u, dt) {
    const aim = u.aim, target = aim ? aim.on && this.unit(aim.on) : this.targetOf(u), gun = u.hero.gun;
    if (u.reloading && this.time >= u.reloadUntil) { u.reloading = false; u.ammo = u.S.clip; this.note("reloaded", { from: u.id }); }
    if (gun.spin) u.spin = Math.min(1, Math.max(0, u.spin + (u.shootingSince >= 0 ? gun.spin[1] : -gun.spin[2]) * dt));
    // A burst once begun is fired to its end, and one that is cut short still has its pause.
    const pause = () => { if (u.burstLeft) { u.burstLeft = 0; u.nextShot += u.gap(0); } };
    if (!(u.order.shoot || u.burstLeft) || u.stops("shoot") || this.time < u.busy || !aim && (!target || target.has("untargetable") || this.hidden(target, u))) { pause(); u.shootingSince = -1; return; }
    if (this.time < u.reloadUntil) return;
    if (u.shootingSince < 0) { u.shootingSince = this.time; u.nextShot = Math.max(u.nextShot, this.time); }
    while (u.nextShot <= this.time + 1e-9) {
      const endless = u.owned.some(o => o.def.endless) || u.effects.some(e => e.endless);
      if (u.ammo < 1 && !endless) { pause(); this.reload(u); return; }
      this.shot(u, target);
      if (!endless) u.ammo -= 1;
      u.burstLeft = (u.burstLeft || gun.burst) - 1;
      u.nextShot += (gun.burst > 1 ? gun.burstCycle : 0) + (u.burstLeft ? 0 : u.gap(u.spin));
      if (aim && u.ammo < 1 && !endless) { pause(); this.reload(u); return; } // as the game does at once
      if (!aim && !target.alive || !(u.order.shoot || u.burstLeft)) return;
    }
  }
  reload(u) {
    if (u.reloading) return;
    u.reloading = true; u.shootingSince = -1; u.reloadUntil = this.time + u.S.reload;
    this.note("reload", { from: u.id, dur: u.S.reload });
    this.hook(u, "reload", {});
    for (const e of u.effects) if (e.untilReload) e.until = this.time;
  }
  refill(u, share) { u.ammo = Math.min(u.S.clip * 2, u.ammo + u.S.clip * share); if (u.reloading) { u.reloading = false; u.reloadUntil = 0; } }

  shot(u, target) {
    this.breakStealth(u);
    const gun = u.hero.gun, aim = u.aim, far = target ? distance(u, target) : 0;
    if (aim ? !target?.alive : this.random() >= u.order.accuracy) { this.note("shot", { from: u.id, to: target?.id, miss: true }); return; }
    const shot = { crit: aim ? aim.crit : this.random() < u.order.headshots, wp: 0, flat: 0, extra: 0, mult: 1, pierce: false, repeat: 1, extraTargets: [] };
    this.hook(u, "bullet", { to: target, far, shot });
    for (const e of u.effects) if (e.onShot) e.onShot(target, shot);
    for (const a of u.abilities) if (a.spec.bullet) a.spec.bullet(this.kit(u, a.slot, target), shot);
    this.note("shot", { from: u.id, to: target.id, crit: shot.crit });
    for (let n = 0; n < shot.repeat; n++) {
      this.bulletHit(u, target, shot, far, gun);
      for (const [other, share] of shot.extraTargets) this.bulletHit(u, other, { ...shot, crit: false, mult: shot.mult * share, flat: 0, extra: 0 }, distance(u, other), gun, true);
    }
  }
  falloff(u, far) {
    const [start, end, floor] = u.hero.gun.falloff, more = 1 + u.S.falloff;
    return far <= start * more ? 1 : far >= end * more ? floor : 1 - (1 - floor) * (far - start * more) / ((end - start) * more);
  }
  bulletHit(u, to, shot, far, gun, side = false) {
    if (!to.alive) return;
    const evade = { chance: to.S.evasion * 100, noProcs: false };
    this.hook(to, "deflect", { from: u, evade });
    if (evade.chance && this.random() * 100 < evade.chance) { this.note("blocked", { from: u.id, to: to.id, kind: "bullet", src: evade.src }); return; }
    const crit = shot.crit ? 1 + (gun.crit - 1) * Math.max(0, 1 + to.S.critResist) * (to.hero.stats.crit_damage_received_scale ?? 1) : 1;
    // [(base x multiplier) + flat] x falloff x resist x headshot
    const base = u.S.bullet * gun.bullets * (1 + u.S.wp + shot.wp);
    const amount = ((base + shot.flat + u.S.flat * gun.bullets) * crit + base * shot.extra) * shot.mult * this.falloff(u, far);
    const done = this.damage(u, to, amount, "bullet", { src: "gun", crit: shot.crit, pierce: shot.pierce });
    if (!done || evade.noProcs) return;
    const extra = { to, far, shot, crit: shot.crit, side };
    this.hook(u, "hit", extra);
    if (shot.crit) this.hook(u, "headshot", extra);
    for (const e of [...u.effects]) if (e.onHit) e.onHit(to, shot);
    for (const a of u.abilities) if (a.spec.hit) a.spec.hit(this.kit(u, a.slot, to), shot);
  }

  // --- melee, dash, parry ---
  melee(u, heavy, target = this.targetOf(u)) {
    const way = heavy ? HEAVY_MELEE : LIGHT_MELEE, reach = way.range * u.S.meleeRange;
    if (u.aim) target = this.near(u, reach, this.enemiesOf(u)).find(o => Math.cos(Math.atan2(o.x - u.x, o.y - u.y) - u.aim.yaw) > SWING); // whoever stands in front, or the air
    if (!target && !u.aim || u.stops("act") || this.time < u.nextMelee || this.time < u.busy) return "busy";
    if (target && distance(u, target) > reach) return "far";
    u.nextMelee = this.time + way.every; u.busy = Math.max(u.busy, this.time + (heavy ? 0.6 : 0.3));
    this.breakStealth(u);
    this.note("melee", { from: u.id, to: target?.id, heavy });
    if (!target) return "";
    this.after(heavy ? 0.45 : 0.15, () => {
      if (!u.alive || !target.alive || u.stops("act")) return;
      const pierces = u.owned.some(o => o.def.throughParry);
      if (heavy && target.parryUntil >= this.time && !pierces) {
        this.note("parry", { from: target.id, to: u.id });
        this.effect(u, { src: "parry", by: target, status: "stun", key: "stun", bad: true, dur: PARRY_STUN });
        this.hook(target, "parried", { from: u, amount: u.S.heavy });
        return;
      }
      const swing = { mult: 1, amount: heavy ? u.S.heavy : u.S.light };
      this.hook(u, "swing", { to: target, heavy, swing });
      const done = this.damage(u, target, swing.amount * swing.mult, "melee", { src: "melee", heavy });
      this.hook(u, "melee", { to: target, heavy, amount: done });
    });
    return "";
  }
  parry(u) {
    if (u.stops("act") || this.time < u.parryReady) return "cooldown";
    u.parryUntil = this.time + PARRY_SECONDS; u.parryReady = this.time + Math.max(0.5, PARRY_COOLDOWN - u.S.parryCd);
    this.note("parryup", { from: u.id });
    this.hook(u, "parryup", {});
    return "";
  }
  // tire takes the stamina for one dash or jump, and says why not if there is none.
  tire(u) {
    if (u.stops("move") || u.has("nostamina")) return "stopped";
    if (u.stamina < 1) return "stamina";
    u.stamina -= 1;
    this.hook(u, "stamina", {});
    return "";
  }
  dash(u, jump = true) {
    const why = this.tire(u); if (why) return why;
    this.note("dash", { from: u.id });
    if (jump) { this.effect(u, { src: "dashjump", by: u, status: "airborne", key: "airborne", dur: 0.9 }); this.hook(u, "dashjump", {}); }
    return "";
  }

  // --- stealth ---
  // hidden: a stealthed unit cannot be seen by the other team, except from close or after a hit.
  hidden(u, viewer) {
    const e = u.effects.find(x => x.status === "stealth");
    if (!e || u.team === viewer.team) return false;
    if (this.time - e.born < (e.fade || 0.5) || this.time < (e.revealed || 0)) return false;
    return distance(u, viewer) > (e.spotted || 0);
  }
  breakStealth(u) {
    for (const e of u.effects) if (e.endsOnAction) e.until = this.time;
    for (const e of u.effects) if (e.status === "stealth" && !e.ended) { e.until = this.time; e.ended = true; e.onBreak?.(); }
  }

  // --- abilities ---
  // kit is what an ability's rules get.
  kit(u, slot, target) {
    const sim = this, a = u.abilities[slot];
    let S = null;
    return { sim, me: u, slot, a, to: target, mem: u.mem[a.cls] ||= {}, tier: u.tiers[slot] || 0, v: name => typeof name === "number" ? name : u.value(slot, name, S ||= u.abilityStats(slot)) };
  }
  castable(u, slot, target) {
    const a = u.abilities[slot], S = u.abilityStats(slot);
    if (!u.alive || a.spec.passive) return "passive";
    if (u.stops("cast") || u.stops("act") || this.time < u.busy) return "stopped";
    if (a.charges < 1 || this.time < a.nextUse) return "cooldown";
    if (a.spec.on === "enemy") {
      if (!target) return "target";
      const range = a.spec.range === null ? 0 : u.value(slot, a.spec.range || "AbilityCastRange", S);
      if (range && distance(u, target) > range) return "far";
      if (target.has("untargetable") || this.hidden(target, u)) return "target";
    }
    if (a.spec.on === "aoe" && target && distance(u, target) > u.value(slot, a.spec.range, S)) return "far";
    return "";
  }
  cast(u, slot, target) {
    const a = u.abilities[slot];
    target ||= a.spec.on === "ally" ? this.alliesOf(u).find(o => o !== u) || u : this.targetOf(u);
    if (a.spec.on === "ally" && target.team !== u.team) target = u;
    const why = this.castable(u, slot, target);
    if (why) return why;
    if (!a.spec.quiet) this.breakStealth(u);
    const S = u.abilityStats(slot), wait = u.value(slot, "AbilityCastDelay", S) || 0.1;
    if (a.charges === a.max) a.ready = this.time + this.cooldown(u, slot);
    a.charges -= 1;
    a.nextUse = this.time + (a.max > 1 ? Math.max(0.3, u.value(slot, "AbilityCooldownBetweenCharge", S) * (1 - S.chargeCdr)) : this.cooldown(u, slot) > 0 ? 0 : 5);
    u.busy = Math.max(u.busy, this.time + wait);
    const cast = { slot, bonus: 0, hits: new Set(), id: ++this.steps };
    this.note("cast", { src: a.cls, from: u.id, to: target?.id, slot, ult: slot === 3 });
    this.hook(u, "cast", { slot, cast, to: target, ability: a });
    for (const foe of this.enemiesOf(u)) this.hook(foe, "foecast", { from: u, slot });
    this.after(wait, () => { if (u.alive && !u.stops("act")) this.run(u, slot, target, cast); });
    return "";
  }
  cooldown(u, slot) { return u.cooldown(slot); }

  // run carries out an ability's rules (abilities.mjs), one after the other.
  run(u, slot, target, cast) {
    const a = u.abilities[slot], k = this.kit(u, slot, target), v = k.v, src = a.cls, ult = slot === 3;
    let foes = target && target.team !== u.team ? [target] : [], friends = target && target.team === u.team ? [target] : [u];
    let wait = 0, channel = false;
    const drain = u.abilityStats(slot).slife - u.S.slife;
    const later = run => wait > 0 ? this.after(wait, () => { if (u.alive) run(); }) : run();
    const hurt = (to, amount, type, o = {}) => {
      const done = this.damage(u, to, amount, type, { src, ability: slot, cast, lifesteal: drain, ...o });
      if (done && k.a.spec.leech) this.heal(u, u, done * v(k.a.spec.leech) / 100, { src, tick: true });
      return done;
    };
    for (const [op, ...arg] of a.spec) {
      const n = arg.map(x => (typeof x === "string" && /^[A-Z]/.test(x) ? v(x) : x));
      if (op === "near") { const r = n[0]; foes = this.near(u, r, this.enemiesOf(u)); this.note("area", { src, from: u.id, at: u.id, radius: r }); }
      else if (op === "around") { const r = n[0]; foes = target ? this.near(target, r, this.enemiesOf(u)) : []; if (target) this.note("area", { src, from: u.id, at: target.id, radius: r }); }
      else if (op === "allies") friends = this.near(u, n[0], this.alliesOf(u));
      else if (op === "me") friends = [u];
      else if (op === "wait") wait += n[0];
      else if (op === "channel") { channel = true; if (n[0]) { u.busy = Math.max(u.busy, this.time + wait + n[0]); this.effect(u, { src, by: u, status: "busy", key: "channel", dur: n[0], channel: true }); } }
      else if (op === "hit" || op === "hitw" || op === "hitm") {
        const times = n[1] || 1, who = foes;
        if (n[0] > 0) later(() => { for (const f of who) for (let i = 0; i < times; i++) hurt(f, n[0], op === "hit" ? "spirit" : op === "hitw" ? "bullet" : "melee"); });
      } else if (op === "pct") { // a share of the target's health: "cur" or "max"
        const who = foes;
        if (n[0] > 0) later(() => { for (const f of who) hurt(f, (n[1] === "max" ? f.S.hp : n[1] === "missing" ? f.S.hp - f.hp : f.hp) * n[0] / 100, "spirit"); });
      } else if (op === "dot" || op === "dotpct" || op === "dotw" || op === "field" || op === "fieldpct") { // a field hurts whoever stands in it
        const who = foes, dur = n[1];
        if (n[0] > 0) later(() => { for (const f of who) this.effect(f, { src, by: u, bad: true, key: "dot", dur, channel, ult, field: op.startsWith("field"), dot: { dps: n[0], pct: op.endsWith("pct"), type: op === "dotw" ? "bullet" : "spirit", ability: slot, cast, leech: a.spec.leech ? v(a.spec.leech) : 0 } }); });
      } else if (op === "slow") {
        const who = foes;
        if (n[0] > 0) later(() => { for (const f of who) this.effect(f, { src, by: u, bad: true, key: "slow", dur: n[1], channel, ult, mods: { slow: Math.min(0.95, Math.abs(n[0]) / 100) } }); });
      } else if (op === "amp") { // the target takes more from the caster
        const who = foes;
        if (n[0] > 0) later(() => { for (const f of who) this.effect(f, { src, by: u, bad: true, key: "amp", dur: n[1], amp: n[0] / 100, max: n[2] || 1, stacks: n[3] || 1, mods: null }); });
      } else if (op === "debuff" || op === "buff") {
        const names = arg.slice(1).filter(x => k.v(x)), who = op === "buff" ? friends : foes, dur = n[0] < 0 ? 999 : n[0]; // a negative duration lasts
        const mods = {};
        for (const name of names) {
          const stat = STAT[a.info.props[name]?.t] || a.spec.as?.[name];
          if (!stat) continue;
          const x = HARMS.has(stat) ? Math.abs(v(name)) : v(name);
          mods[stat] = (mods[stat] || 0) + (FLAT.has(stat) ? x : x / 100);
        }
        if (dur > 0 && Object.keys(mods).length) later(() => { for (const f of who) this.effect(f, { src, by: u, bad: op === "debuff", key: op, dur, ult, channel, mods }); });
      } else if (op === "heal") { const who = friends; if (n[0] > 0) later(() => { for (const f of who) this.heal(u, f, n[0], { src }); }); }
      else if (op === "healpct") { const who = friends; if (n[0] > 0) later(() => { for (const f of who) this.heal(u, f, f.S.hp * n[0] / 100, { src }); }); }
      else if (op === "regen") { const who = friends; if (n[0] > 0) later(() => { for (const f of who) this.effect(f, { src, by: u, key: "regen", dur: n[1], channel, hot: n[0] }); }); }
      else if (op === "barrier") { const who = friends; if (n[0] > 0) later(() => { for (const f of who) this.addBarrier(f, n[0], n[1] || 10, src, u); }); }
      else if (op === "self") { if (n[1] > 0) later(() => this.effect(u, { src, by: u, status: n[0], key: n[0], dur: n[1], ult, spotted: n[2], channel: false })); }
      else if (op === "give") { const who = friends; if (n[1] > 0) later(() => { for (const f of who) this.effect(f, { src, by: u, status: n[0], key: n[0], dur: n[1], ult }); }); }
      else if (op === "bullets") { // spirit damage with each bullet for a while
        if (n[0] > 0) later(() => this.effect(u, { src, by: u, key: "bullets", dur: n[1], ult, onHit: to => this.damage(u, to, v(arg[0]), "spirit", { src, ability: slot, cast }) }));
      } else if (op === "ammo") { if (n[0] > 0) later(() => this.refill(u, 1)); }
      else if (op === "endless") { if (n[0] > 0) later(() => this.effect(u, { src, by: u, key: "endless", dur: n[1], endless: true })); }
      else if (op === "blink") later(() => { if (target && target !== u) this.stepTo(u, target, n[0] || 99, 2); });
      else if (op === "pull") later(() => { for (const f of foes) this.stepTo(f, u, 99, 2); });
      else if (op === "purge") { const who = friends; later(() => { for (const f of who) this.purge(f); }); }
      else if (op === "selfhurt") later(() => this.damage(u, u, u.hp * n[0] / 100, "spirit", { src, nonlethal: true }));
      else if (op === "run") later(() => arg[0](k, foes, friends, cast));
      else if (STATUS[op]) { const who = foes; if (n[0] > 0) later(() => { for (const f of who) this.effect(f, { src, by: u, bad: true, status: op, key: op, dur: n[0], ult }); }); }
      else throw new Error(`${a.cls}: unknown rule ${op}`);
    }
  }

  // --- active items ---
  usable(u, item, target) {
    const def = ITEMS[item.cls.slice(8)];
    if (!def?.active) return "passive";
    if (!u.alive || u.stops("item") || (def.move && u.has("movesilence"))) return "stopped";
    if ((u.cds[item.cls] || 0) > this.time) return "cooldown";
    const range = scaled(item.props.AbilityCastRange, u.S);
    if (def.on === "enemy") {
      if (!target || target.has("untargetable") || this.hidden(target, u)) return "target";
      if (range && distance(u, target) > range) return "far";
    }
    return "";
  }
  use(u, cls, target) {
    const item = u.items.find(i => i.cls === cls), def = item && ITEMS[cls.slice(8)];
    if (!item || !def?.active) return "passive";
    if (def.on === "ally") target = target && target.team === u.team ? target : u; else target = target && target.team !== u.team ? target : this.targetOf(u);
    const why = this.usable(u, item, target);
    if (why) return why;
    const c = this.context(u, item, { to: target });
    if (!def.keepsStealth) this.breakStealth(u);
    const cd = def.cooldown ? def.cooldown(c) : c.p("AbilityCooldown") * (def.on === "ally" && target !== u && item.props.CooldownReductionPctOnOthers ? 1 - c.p("CooldownReductionPctOnOthers") / 100 : 1);
    this.startCooldown(u, cls, cd);
    this.note("use", { src: cls, from: u.id, to: def.on === "self" || !def.on ? u.id : target?.id });
    this.hook(u, "itemcast", {});
    def.active(c);
    return "";
  }

  stepTo(u, to, most, gap) {
    const far = distance(u, to), go = clamp(far - gap, 0, most);
    if (far > 0.01) { u.x += (to.x - u.x) / far * go; u.y += (to.y - u.y) / far * go; }
    this.note("blink", { from: u.id });
  }

  // --- time ---
  refreshAuras() {
    this.auras = [];
    for (const u of this.units) if (u.alive) for (const o of u.owned) if (o.def.aura) {
      for (const a of o.def.aura(this.context(u, o.item))) this.auras.push({ ...a, src: o.item.cls, by: u });
    }
  }

  step(dt = TICK) {
    this.time += dt;
    const due = this.later.filter(l => l.at <= this.time + 1e-9);
    if (due.length) { this.later = this.later.filter(l => l.at > this.time + 1e-9); for (const l of due.sort((a, b) => a.at - b.at)) l.run(); }
    this.zones = this.zones.filter(z => z.until > this.time - 1e-9 && (!z.on || z.on.alive));
    for (const z of this.zones) if (this.time >= z.next - 1e-9) { z.next += z.every; z.tick(this.near(z.on || z, z.radius, z.good ? this.alliesOf(z.by) : this.enemiesOf(z.by))); }
    this.refreshAuras();
    for (const u of this.units) if (u.alive) this.tick(u, dt);
  }

  tick(u, dt) {
    // Effects end; damage and healing over time run twice a second.
    const free = u.has("unstoppable");
    for (const e of [...u.effects]) {
      if (e.status && e.bad && STATUS[e.status].hard) e.held = free;
      if (e.dot && this.time >= e.dot.next && u.alive) {
        e.dot.next += 0.5;
        const d = e.dot, dps = typeof d.dps === "function" ? d.dps(this.time - e.born) : d.dps;
        const amount = (d.pct ? u.hp * dps / 100 : d.max ? u.S.hp * dps / 100 : dps) * 0.5 * (e.stacks || 1);
        const done = this.damage(e.by, u, amount, d.type || "spirit", { src: e.src, dot: true, nonlethal: d.nonlethal, ability: d.ability, cast: d.cast, depth: d.quiet ? 3 : 0 });
        if (d.leech && done) this.heal(e.by, e.by, done * d.leech / 100, { src: e.src, tick: true });
      }
      if (e.hot && u.alive) this.heal(e.by, u, e.hot * dt * (1 + e.by.S.healOut), { src: e.src, regen: true });
      if (e.until <= this.time) { u.effects = u.effects.filter(x => x !== e); if (u.alive) e.onEnd?.(); if (!e.hidden) this.note("ended", { src: e.src, to: u.id, status: e.status }); }
    }
    if (!u.alive) return;
    u.barriers = u.barriers.filter(b => b.until > this.time);
    u.compute();
    this.hook(u, "tick", { dt });
    const regen = u.S.regen + (u.inCombat() ? 0 : u.S.oocRegen);
    if (regen > 0) this.heal(u, u, regen * dt, { src: "regen", regen: true });
    u.stamina = Math.min(u.S.stamina, u.stamina + (u.has("nostamina") ? 0 : (u.hero.stats.stamina_regen_per_second || 0.22) * (1 + u.S.staminaRegen) * dt));
    for (const a of u.abilities) {
      const most = u.maxCharges(a);
      if (most !== a.max) { a.charges = Math.max(0, a.charges + most - a.max); a.max = most; }
      if (a.charges < a.max && this.time >= a.ready) { a.charges += 1; if (a.charges < a.max) a.ready = this.time + this.cooldown(u, a.slot); }
      a.spec.tick?.(this.kit(u, a.slot, this.targetOf(u)), dt);
    }
    this.obey(u, dt);
  }

  // obey carries out what the scenario told the unit to keep doing.
  obey(u, dt) {
    const o = u.order, target = this.targetOf(u);
    if (!u.steering && !u.stops("move") && target && this.time >= u.busy) { // the keys come first (motion.mjs)
      const far = distance(u, target), close = o.melee ? 2 : 1.5;
      if ((o.move === "approach" || (o.melee && far > (o.melee === "heavy" ? HEAVY_MELEE : LIGHT_MELEE).range * u.S.meleeRange * 0.9)) && far > close) this.walk(u, target, u.S.speed * dt);
      else if (o.move === "retreat" && far < 60) this.walk(u, target, -u.S.speed * dt);
    }
    if (o.use && !u.stops("act")) for (const own of u.owned) if (own.def.active && !own.def.manual && this.time >= u.nextUse) {
      if (own.def.wants && !own.def.wants(this.context(u, own.item, { to: target }))) continue;
      const friend = own.def.on === "ally" && this.alliesOf(u).sort((a, b) => a.hp / a.S.hp - b.hp / b.S.hp)[0];
      if (!this.use(u, own.item.cls, friend || target)) u.nextUse = this.time + 0.3;
    }
    o.cast.forEach((on, slot) => { if (on && !this.castable(u, slot, u.abilities[slot].spec.on === "ally" ? u : target)) this.cast(u, slot); });
    if (o.dash && this.time >= (u.nextDash || 1) && !this.dash(u)) u.nextDash = this.time + 3;
    if (o.parry && this.time >= u.parryReady) this.parry(u);
    if (o.melee) this.melee(u, o.melee === "heavy", target);
    this.shoot(u, dt);
  }
  walk(u, to, by) {
    const far = distance(u, to) || 1;
    u.x += (to.x - u.x) / far * by; u.y += (to.y - u.y) / far * by;
  }

  runFor(seconds) { for (let n = Math.round(seconds / TICK); n > 0; n--) this.step(); return this; }

  // totals sums up one unit's fight.
  totals(id) {
    const out = { damage: 0, heal: 0, bullet: 0, spirit: 0, melee: 0, pure: 0 };
    for (const row of Object.values(this.dealt[id] || {})) {
      for (const k of ["bullet", "spirit", "melee", "pure"]) { out[k] += row[k]; out.damage += row[k]; }
      out.heal += row.heal;
    }
    out.taken = Object.values(this.unit(id).taken).reduce((a, b) => a + b, 0);
    return out;
  }
}

// itemState says how far the trainer plays an item: "full", "stats" (it has more than stats, but
// only those count) or "plain" (stats are all it has).
export function itemState(item) {
  const def = ITEMS[item.cls.slice(8)];
  if (def?.missing) return "part";
  if (def) return "full";
  return item.text.some(([kind, , , names]) => kind !== "innate" && names.length) || item.act !== "passive" ? "stats" : "plain";
}
export const itemRules = item => ITEMS[item.cls.slice(8)];
