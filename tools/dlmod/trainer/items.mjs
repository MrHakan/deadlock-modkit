// What every item does beyond its plain stats, written against the values in data.json: a balance
// change needs no edit here, a new or reworked item does. Keys are the item's class name without
// "upgrade_". An item that is missing here still gives its stats, and the page says so.
//
// Each rule gets a context c (engine.mjs, Sim.context): c.p(name) is a value, c.me the owner, and
// c.buff, c.debuff, c.damage, c.heal, c.barrier, c.dot, c.status do things.
//
//   always   values that count all the time although the tooltip lists them under an effect
//   while    stat changes that depend on the moment        aura     stat changes on units around
//   bullet   before a shot leaves     hit, headshot  after a bullet hit     swing, melee  melee
//   dealt    after dealing damage     hurt   after taking it     guard  before it lands
//   cast     an ability was used      ability  stats that one ability sees      active  the key
//   missing  a part the trainer does not play, as [English, Turkish]
//   guess    a rule that is an estimate, as [English, Turkish]

const spirit = c => c.type === "spirit" && !c.o.quiet;
const once = (c, name, dur, o) => { if (spirit(c)) c.debuff(c.to, name, c.p(dur), o); };
const deeper = c => ({ depth: c.depth || 0 });
const add = (c, amount, type = "spirit", o = {}) => c.damage(c.to, amount, { type, ...deeper(c), ...o });
const above = name => (c, ...names) => c.above(c.p(name)) ? c.mods(...names) : {};
const low = c => c.me.hp < c.me.S.hp * 0.6;
const teamLow = c => c.sim.alliesOf(c.me).some(o => o.hp < o.S.hp * 0.6);
const teamFight = c => c.sim.alliesOf(c.me).some(o => o.inCombat());
const inFight = c => c.me.inCombat();
const near = (c, name) => c.enemies(c.p(name));
const angle = (from, a, b) => {
  const d = Math.abs(Math.atan2(a.y - from.y, a.x - from.x) - Math.atan2(b.y - from.y, b.x - from.x));
  return Math.min(d, 2 * Math.PI - d) * 180 / Math.PI;
};
// window adds up damage over some seconds and says when it reached the limit.
function window_(store, key, t, amount, seconds, limit) {
  const row = (store[key] ||= []).filter(([at]) => t - at < seconds);
  row.push([t, amount]);
  store[key] = row;
  if (row.reduce((n, [, v]) => n + v, 0) < limit) return false;
  store[key] = [];
  return true;
}
const sooner = (c, a, seconds) => { const old = a.ready; a.ready = Math.max(c.t, a.ready - seconds); if (old > a.ready) c.show("cooldown", { to: c.me.id, slot: a.slot, seconds: old - a.ready }); };
const shorten = (c, u, share) => { for (const e of u.effects) if (e.bad) e.until = c.t + (e.until - c.t) * (1 - share); };
const imbuedCast = c => c.o.ability !== undefined && c.imbued(c.o.ability);
const firstOf = (c, to) => { const k = c.src + to.id; if (!c.o.cast || c.o.cast.hits.has(k)) return false; c.o.cast.hits.add(k); return true; };
const LOCKS = ["stun", "sleep", "immobilize", "silence", "curse", "petrify", "freeze", "lift", "fear"];

function shock(c) { // Tesla Bullets, Capacitor
  if (!c.chance(c.p("ProcChance")) || !c.ready("shock", c.p("ProcCooldown"))) return;
  const hit = [c.to];
  while (hit.length < c.p("ChainCount") + 1) {
    const next = c.sim.near(hit.at(-1), c.p("ChainRadius"), c.sim.enemiesOf(c.me)).find(u => !hit.includes(u));
    if (!next) break;
    hit.push(next);
  }
  hit.forEach((to, i) => c.after(i * c.p("ChainTickRate"), () => {
    c.show("beam", { at: hit[Math.max(0, i - 1)].id, to: to.id });
    c.damage(to, c.p(i ? "BonusPerChain" : "DamagePerChain"), deeper(c));
  }));
}
const wave = (c, end) => { const r = c.p(end); c.show("area", { at: c.me.id, radius: r }); return c.enemies(r); };
const charge = { // Quicksilver Reload, Mercurial Magnum
  cast(c) {
    if (!c.imbued(c.slot) || !c.charged("AbilityChargeUpTime")) return;
    c.mem.cast = c.cast;
    c.sim.refill(c.me, c.p("AmmoReloadPercent") / 100);
    c.buff(["BonusFireRate"], c.p("BuffDuration"), { key: "charge" });
    if (c.item.props.BulletsBonusMagicDamage) {
      c.buff(null, 60, { key: "bullets", untilReload: true, onHit: to => c.damage(to, c.p("BulletsBonusMagicDamage")) });
    }
  },
  dealt(c) { if (c.mem.cast && c.o.cast === c.mem.cast && firstOf(c, c.to)) add(c, c.p("Damage")); },
};
const headshotDebuff = (...names) => c => c.debuff(c.to, names, c.p("DebuffDuration"));
const shield = type => ({
  hurt(c) {
    if (c.type !== type || !c.isReady() || !window_(c.mem, "in", c.t, c.amount, c.p("DamageWindow"), c.p("DamageThreshold"))) return;
    c.ready();
    c.barrier(c.me, c.p("CombatBarrier"), c.p("BarrierDuration"));
    c.buff([type === "spirit" ? "TechResist" : "BulletResist"], c.p("BarrierDuration"));
  },
});
const blast = (...rest) => ({ active(c) { for (const to of wave(c, "EndRadius")) { c.damage(to, c.p("Damage")); for (const f of rest) f(c, to); } }, on: "aoe", reach: "EndRadius" });
const hex = (names, ...rest) => ({ on: "enemy", active(c) { c.debuff(c.to, names, c.p("AbilityDuration")); for (const f of rest) f(c); } });
const imbue = names => ({ ability(c, slot) { return c.imbued(slot) ? c.mods(...names) : null; } });

export const ITEMS = {
  // --- weapon ---
  close_range: { bullet(c) { if (c.far <= c.p("CloseRangeBonusDamageRange")) c.shot.wp += c.p("CloseRangeBonusWeaponPower") / 100; } },
  headshot_booster: { bullet(c) { if (c.shot.crit && c.ready()) { c.shot.flat += c.p("HeadShotBonusDamage"); c.show("proc", { to: c.to.id }); } } },
  medic_bullets: { hit(c) { if (c.ready()) c.heal(c.me, c.p("HealFromHero")); } },
  active_reload: {
    reload(c) {
      if (!c.ready()) return;
      c.me.reloadUntil = c.t + 0.4;
      c.buff(["BonusFireRate", "BulletLifestealPercent", "BonusMoveSpeed"], c.p("AbilityDuration"));
    },
    guess: ["The active reload is always hit perfectly.", "Aktif şarjör her seferinde tam zamanında yapılmış sayılır."],
  },
  fleetfoot_boots: { always: ["MoveWhileShootingSpeedPenaltyReductionPercent"], active(c) { c.buff(["ActiveBonusMoveSpeed", "SlowResistancePercent"], c.p("AbilityDuration")); }, wants: inFight },
  intensifying_clip: { while: c => ({ wp: c.me.shootingSince < 0 ? 0 : Math.min(1, (c.t - c.me.shootingSince) / c.p("ShootDurationForMax")) * c.p("BaseAttackDamagePercentAtMaxDuration") / 100 }) },
  kinetic_sash: { dashjump(c) { c.buff(["BonusFireRate", "BonusClipSize"], c.p("AbilityDuration"), { untilReload: true }); c.me.ammo += c.p("BonusClipSize"); } },
  long_range: { bullet(c) { if (c.far >= c.p("LongRangeBonusWeaponPowerMinRange")) c.shot.wp += c.p("LongRangeBonusWeaponPower") / 100; } },
  melee_charge: { swing(c) { if (c.heavy && c.ready()) c.swing.amount += c.S.baseHeavy * c.p("BonusHeavyMeleeDamage") / 100; } },
  crackshot: { hit(c) { if (c.ready()) add(c, c.p("ProcBonusMagicDamage")); } },
  pristine_emblem: { bullet(c) { if (c.to.hp > c.to.S.hp * c.p("EnemyLifeThreshold") / 100) c.shot.wp += c.p("BaseAttackDamagePercentBonus") / 100; } },
  rechargingbullets: {
    dealt(c) {
      if (c.type !== "bullet" || !c.isReady() || !window_(c.mem, "out", c.t, c.amount, c.p("DamageWindow"), c.p("DamageThreshold"))) return;
      c.ready();
      for (const a of c.me.abilities) if (a.max > 1) a.charges = Math.min(a.max, a.charges + 1);
      c.show("charge", { to: c.me.id, n: 1 });
    },
  },
  slowing_bullets: { hit(c) { c.buildup(c.to, () => c.debuff(c.to, ["SlowPercent", "GroundDashReductionPercent"], c.p("SlowDuration"))); } },
  tech_defense_shredders: { hit(c) { c.debuff(c.to, ["TechArmorDamageReduction"], c.p("DebuffDuration"), { leech: c.p("AbilityLifestealPercentHero") / 100 }); } },
  split_shot: {
    active(c) {
      c.buff(null, c.p("BonusShotsDuration"), {
        key: "multishot",
        onShot: (to, shot) => {
          const more = c.enemies(60).filter(u => u !== to && angle(c.me, to, u) <= c.p("SpreadAngleDegrees") / 2).slice(0, c.p("BulletSplitShot") - 1);
          for (const u of more) shot.extraTargets.push([u, 1]);
          if (more.length) c.buff({ wp: c.p("WeaponDamagePerStack") / 100 }, c.p("WeaponDamageBonusDuration"), { key: "stacks", max: c.p("MaxStacks") });
        },
      });
    },
    wants: inFight,
  },
  weapon_backstabber: {
    hit(c) {
      if (c.far > c.p("ProcRadius") || !c.ready()) return;
      c.dot(c.to, c.p("DPS"), c.p("DebuffDuration"), { mods: c.mods("BulletResistReduction") });
      c.buff(["BonusMoveSpeed"], c.p("AbilityDuration"));
    },
  },
  headshot_booster2: { headshot: headshotDebuff("BulletResistReduction") },
  thermal_detonator: {
    on: "enemy",
    active(c) {
      const born = c.t;
      c.sim.zone({
        x: c.to.x, y: c.to.y, radius: c.p("Radius"), dur: c.p("AbilityDuration"), every: c.p("TickRate"), src: c.src, by: c.me,
        tick: units => {
          const dps = Math.min(c.p("DPSMax"), c.p("DPS") + c.p("DPSIncrease") * (c.t - born));
          for (const u of units) { c.damage(u, dps * c.p("TickRate"), { dot: true }); c.debuff(u, ["BulletArmorReduction"], 1); }
        },
      });
    },
  },
  bulletshredimbue: {
    ability: (c, slot) => c.imbued(slot) ? c.mods("TechRangeMultiplier", "TechRadiusMultiplier") : null,
    dealt(c) { if (imbuedCast(c)) c.buff(["WeaponPowerPerStack"], c.p("AbilityDuration"), { key: c.to.id }); },
  },
  berserker: {
    hurt(c) {
      c.mem.taken = (c.mem.taken || 0) + c.amount;
      const stacks = Math.floor(c.mem.taken / c.p("DamageToStack"));
      if (!stacks) return;
      c.mem.taken -= stacks * c.p("DamageToStack");
      c.buff({ wp: c.p("WeaponPowerPerStack") / 100 }, c.p("DamageDuration"), { max: c.p("MaxStacks"), stacks });
    },
  },
  blood_tribute: {
    active(c) { c.mem.on = !c.mem.on; },
    while: c => c.mem.on ? c.mods("BonusFireRate", "StatusResistancePercent", "BonusMoveSpeed") : {},
    tick(c) {
      if (!c.mem.on) return;
      c.me.hp = Math.max(1, c.me.hp - c.p("HealthDrainedPerSecond") * c.dt);
      if (c.me.hp <= 1) c.mem.on = false;
    },
    toggled: c => !!c.mem.on, wants: c => !c.mem.on && inFight(c) && !low(c),
  },
  burst_fire: { hit(c) { if (c.ready()) c.buff(["ActivatedFireRate", "BonusMoveSpeed"], c.p("AbilityDuration")); } },
  non_player_bonus_sacrifice: {
    active(c) { c.buff(["BonusHealth", "BaseAttackDamagePercent", "BonusAbilityCharges", "TechRangeMultiplier"], c.p("AbilityDuration")); },
    guess: ["An NPC to consume is always at hand; the bonus Souls are not counted.", "Yutulacak bir NPC her zaman yakında sayılır; bonus Ruhlar hesaba katılmaz."],
  },
  reinforcing_casings: { hit(c) { if (!c.side) c.buff(["BulletResistPerStack"], c.p("BulletResistDuration"), { max: c.p("MaxArmorStacks") }); } },
  express_shot: { bullet(c) { if (c.ready()) { c.shot.wp += c.p("ProcBaseAttackDamagePercent") / 100; c.shot.repeat += 1; c.me.ammo -= c.p("ProcAmmoConsumed") - 1; c.show("proc", { to: c.to.id }); } } },
  headhunter: {
    bullet(c) {
      if (!c.shot.crit || !c.ready()) return;
      c.shot.flat += c.p("HeadShotBonusDamage");
      c.heal(c.me, c.S.hp * c.p("HealPercentPerHeadshot") / 100);
      c.buff(["BonusMoveSpeed"], c.p("MovementSpeedBonusDuration"));
    },
  },
  dps_aura: {
    aura: c => c.allies(c.p("Radius")).map(on => ({ on, mods: c.mods("BulletResist") })),
    active(c) { for (const to of c.allies(c.p("ActiveRadius"))) c.buff(["BonusFireRate", "ActiveBonusMoveSpeed"], c.p("AbilityDuration"), { to }); c.show("area", { at: c.me.id, radius: c.p("ActiveRadius"), good: true }); },
    wants: inFight,
  },
  hollow_point_rounds: {
    while: c => above("LifeThreshold")(c, "BaseAttackDamagePercent"),
    hit(c) { if (c.above(c.p("LifeThreshold"))) c.debuff(c.to, ["BulletArmorReduction"], c.p("DebuffDuration")); },
  },
  bullet_armor_reduction_aura: {
    aura(c) {
      const foes = c.enemies(c.p("Radius")), times = foes.length === 1 ? c.p("SingleTargetPlayerMultiplier") : 1;
      return foes.map(on => ({ on, bad: true, mods: { bshred: Math.abs(c.p("BulletArmorReduction")) / 100 * times, frSlow: c.p("FireRateSlow") / 100 * times } }));
    },
  },
  close_quarter_combat: {
    bullet(c) { if (c.far <= c.p("CloseRangeBonusDamageRange")) c.shot.wp += c.p("CloseRangeBonusWeaponPower") / 100; },
    hit(c) { if (c.far <= c.p("CloseRangeBonusDamageRange")) c.debuff(c.to, ["SlowPercent"], c.p("SlowDuration")); },
  },
  cloaking_device_active: {
    keepsStealth: true,
    active(c) {
      c.status(c.me, "stealth", c.p("AbilityDuration"), {
        spotted: c.p("SpottedRadius"), fade: c.p("InvisFadeToDuration"), reveal: c.p("RevealOnDamageDuration"), mods: { sprint: c.p("InvisMoveSpeedMod") },
        onBreak: () => c.buff(["AmbushBonusWeaponDamage", "AmbushBonusTechPower"], c.p("AmbushDuration"), { key: "ambush" }),
      });
    },
  },
  sharpshooter: { bullet(c) { if (c.far >= c.p("LongRangeBonusWeaponPowerMinRange")) c.shot.wp += c.p("LongRangeBonusWeaponPower") / 100; } },
  spellslinger_headshots: {
    hit(c) { c.debuff(c.to, ["TechArmorDamageReduction"], c.p("DebuffDuration"), { leech: c.p("AbilityLifestealPercentHero") / 100 }); },
    headshot(c) { if (c.ready("head" + c.to.id, c.p("ProcCooldown"))) c.debuff(c.to, ["MagicResistReduction"], c.p("DebuffDuration"), { key: "head", max: c.p("MaxStacks") }); },
  },
  chain_lightning: { hit: shock },
  toxic_bullets: {
    hit(c) { c.buildup(c.to, () => c.dot(c.to, c.p("DotHealthPercent"), c.p("DotDuration"), { dot: { max: true }, mods: c.mods("HealAmpReceivePenaltyPercent", "HealAmpRegenPenaltyPercent") })); },
  },
  weighted_shots: { hit(c) { c.buildup(c.to, () => c.debuff(c.to, ["SlowPercent", "GroundDashReductionPercent"], c.p("SlowDuration"))); } },
  aprounds: { bullet(c) { if (c.chance(c.p("ProcChance"))) c.shot.pierce = true; } },
  capacitor: {
    on: "enemy", hit: shock,
    active(c) {
      c.damage(c.to, c.p("Damage"));
      const dur = c.p("SlowDuration"), steps = 6;
      for (let i = 0; i < steps; i++) c.after(dur * i / steps, () => c.debuff(c.to, { slow: c.p("MaxSlowPercent") / 100 * (1 - i / steps) }, dur / steps + 0.1, { key: "slow" }));
      c.status(c.to, "nostamina", dur); c.status(c.to, "movesilence", dur);
    },
  },
  banshee_slugs: { headshot: headshotDebuff("BulletResistReduction", "MagicResistReduction", "HealAmpReceivePenaltyPercent", "HealAmpRegenPenaltyPercent") },
  crushing_fists: {
    swing(c) { if (c.heavy && c.ready()) c.swing.amount += c.S.baseHeavy * c.p("BonusHeavyMeleeDamage") / 100; },
    melee(c) {
      const times = c.heavy ? c.p("HeavyMeleeMultiplier") : 1, max = c.p("MaxStacks");
      c.sim.refill(c.me, c.p("LightMeleeAmmo") / 100 * times);
      const e = c.debuff(c.to, ["BulletResistReduction"], c.p("DebuffDuration"), { max, stacks: c.p("LightMeleeStacks") * times });
      if (e && e.stacks >= max && !e.stunned) { e.stunned = true; c.status(c.to, "stun", c.p("StunDuration")); }
    },
  },
  fervor: {
    tick(c) {
      if (c.above(c.p("LowHealthThreshold")) || !c.ready()) return;
      c.buff(["FervorMovespeed", "FervorFireRate", "FervorStatusResistancePercent"], c.p("AbilityDuration"));
      shorten(c, c.me, c.p("FervorStatusResistancePercent") / 100);
    },
  },
  glass_cannon: {
    kill(c) { c.mem.kills = Math.min(c.p("MaxStacks"), (c.mem.kills || 0) + 1); },
    while: c => ({ fr: (c.mem.kills || 0) * c.p("FireRatePerKill") / 100 }), counter: c => c.mem.kills || 0,
  },
  critshot: { bullet(c) { if (c.chance(c.p("ProcChance"))) { c.shot.extra += c.p("CritDamagePercent") / 100; c.show("proc", { to: c.to.id }); } } },
  ricochet: {
    bullet(c) { for (const u of c.enemies(c.p("RicochetRadius"), c.to).filter(u => u !== c.to).slice(0, c.p("RicochetTargets"))) c.shot.extraTargets.push([u, c.p("RicochetDamagePercent") / 100]); },
  },
  proc_silence: {
    hit(c) {
      c.debuff(c.to, ["TechDamageReduction"], c.p("DebuffDuration"));
      if ((c.mem[c.to.id] || 0) > c.t) return;
      c.buildup(c.to, () => { c.status(c.to, "silence", c.p("SilenceDuration")); c.mem[c.to.id] = c.t + c.p("SilenceDuration") + c.p("ImmunityDuration"); });
    },
  },
  enchanted_holsters: (() => {
    const stack = c => { if (inFight(c)) c.buff(["BonusFireRate", "ReloadSpeedMultipler"], c.p("BuffDuration"), { max: c.p("MaxStacks") }); };
    return { cast: stack, itemcast: stack };
  })(),
  tech_overflow: { hit(c) { c.buildup(c.me, () => c.buff(["BonusFireRate", "BonusSpirit", "BonusSpiritLifesteal"], c.p("AbilityDuration"))); } },
  eldritch_shot: {
    hit(c) {
      if (!c.ready()) return;
      c.debuff(c.to, ["OutgoingDamagePenaltyPercent", "HealAmpReceivePenaltyPercent", "HealAmpRegenPenaltyPercent", "MovementSpeedSlow", "GroundDashReductionPercent"], c.p("DebuffDuration"));
      add(c, c.to.hp * c.p("HealthPctDamage") / 100);
    },
  },
  infinite_rounds: { endless: true, bullet(c) { if (c.chance(c.p("ProcChance"))) c.shot.pierce = true; } },
  runed_gauntlets: {
    throughParry: true,
    melee(c) {
      if (!c.heavy || !c.ready()) return;
      const cut = left => Math.max(c.p("CooldownReductionOnHitMin"), left * c.p("CooldownReductionOnHitPct") / 100);
      for (const a of c.me.abilities) if (a.ready > c.t) sooner(c, a, cut(a.ready - c.t));
      for (const k in c.me.cds) if (k !== c.src && c.me.cds[k] > c.t) c.me.cds[k] -= cut(c.me.cds[k] - c.t);
    },
  },

  // --- vitality ---
  grit: { active(c) { c.barrier(c.me, c.p("CombatBarrier"), c.p("BarrierDuration")); }, wants: c => inFight(c) && low(c) },
  health_stimpak: {
    on: "ally", wants: c => low(c) && !inFight(c),
    active(c) { c.buff(["BonusSprintSpeed"], c.p("RegenDuration"), { to: c.to, breaks: true, hot: c.p("TotalHealthRegen") / c.p("RegenDuration") }); },
  },
  lifestrike_gauntlets: { melee(c) { if (c.ready("", c.p("AbilityCooldown") * (c.heavy ? 1 : c.p("LightMeleeCooldownMult")))) c.heal(c.me, c.p("LifestrikeHeal")); } },
  melee_rebuttal: {
    parried(c) {
      c.heal(c.me, c.amount * c.p("ParrySuccessHealPercentage") / 100);
      c.damage(c.from, c.amount, { type: "melee" });
      c.buff(["BonusDamagePercent"], c.p("BuffDuration"));
    },
  },
  regenerating_bullet_shield: { while: c => above("LifeThreshold")(c, "BaseAttackDamagePercent", "BonusFireRate") },
  debuff_reducer: { always: ["StatusResistancePercent"] },
  magic_shield: { while: c => above("LifeThreshold")(c, "TechPower", "CooldownReduction") },
  cardio_calibrator: { always: ["SlowResistancePercent"] },
  guardian_ward: {
    on: "ally", wants: teamFight,
    active(c) { c.barrier(c.to, c.p("GuardianWardCombatBarrier"), c.p("BuffDuration")); c.buff(["BonusMoveSpeed"], c.p("BuffDuration"), { to: c.to }); },
  },
  healbane: {
    dealt(c) { once(c, ["HealAmpReceivePenaltyPercent", "HealAmpRegenPenaltyPercent"], "AbilityDuration", { onKill: () => c.heal(c.me, c.p("HealOnKill")) }); },
  },
  healing_booster: { always: ["HealAmpCastPercent", "HealAmpRegenPercent"] },
  vex_barrier: { ccd(c) { if (LOCKS.includes(c.cc) && c.ready()) c.barrier(c.me, c.p("VexBarrierCombatBarrier"), c.p("AbilityDuration")); } },
  restorative_locket: {
    foecast(c) { if (Math.hypot(c.from.x - c.me.x, c.from.y - c.me.y) <= c.p("Radius")) c.mem.n = Math.min(c.p("MaxStacks"), (c.mem.n || 0) + 1); },
    active(c) {
      const n = c.mem.n || 0;
      c.mem.n = 0;
      c.heal(c.me, n * c.p("HealPerStack"));
      c.me.stamina = Math.min(c.S.stamina, c.me.stamina + c.p("MaxStaminaRestore") * n / c.p("MaxStacks"));
    },
    counter: c => c.mem.n || 0, wants: c => c.mem.n >= 5 && low(c),
  },
  return_fire: {
    active(c) { c.buff(null, c.p("AbilityDuration"), { key: "fire" }); }, wants: inFight,
    hurt(c) {
      const share = c.type === "bullet" ? c.p("BulletDamageReflectedPct") : c.type === "spirit" && c.o.ability !== undefined ? c.p("SpiritDamageReflectedPct") : 0;
      if (share && c.running("fire")) c.damage(c.from, c.amount * share / 100, { type: "bullet", ...deeper(c) });
    },
  },
  spirit_bubble: shield("spirit"),
  trophy_collector: {
    kill(c) { c.mem.n = Math.min(c.p("MaxStacks"), (c.mem.n || 0) + 1); }, counter: c => c.mem.n || 0,
    while: c => { const n = c.mem.n || 0; return { sprint: n * c.p("StackingBonusSprintSpeed"), range: n * c.p("StackingTechRangeMultiplier") / 100, radius: n * c.p("StackingTechRadiusMultiplier") / 100 }; },
    missing: ["Soul income is not simulated.", "Ruh geliri simüle edilmez."],
  },
  weapon_shielding: shield("bullet"),
  improved_bullet_armor: { while: c => c.above(c.p("HealthThreshold")) ? {} : { bres: c.p("BulletResistBelowThreshold") / 100 } },
  tech_purge: { while: c => c.above(c.p("HealthThreshold")) ? {} : { sres: c.p("TechResistBelowThreshold") / 100 } },
  counterspell: (() => {
    const caught = c => {
      if (c.mem.at !== c.t) { c.mem.at = c.t; if (c.mem.won !== c.mem.until) { c.mem.won = c.mem.until; c.ready(); c.heal(c.me, c.p("HealOnSuccess")); c.buff(["BonusMoveSpeed", "SpiritPower"], c.p("BuffDuration")); } }
    };
    return {
      parryup(c) { if (c.isReady()) c.mem.until = c.t + c.p("SpellParryDuration"); },
      guard(c) { if (c.t <= (c.mem.until || 0) && (c.hit.ability !== undefined || c.hit.item)) { c.hit.amount = 0; caught(c); } },
      ward(c) { if (c.t <= (c.mem.until || 0) && c.e.src !== "parry") { c.save.cancel = true; caught(c); } },
    };
  })(),
  reduce_debuff_duration: {
    active(c) { if (c.sim.purge(c.me)) { c.heal(c.me, c.p("HealOnActivate")); c.buff(["ActiveBonusMoveSpeed"], c.p("BuffDuration")); } },
    wants: c => c.me.effects.filter(e => e.bad).length >= 2,
  },
  chonky: {
    while: c => {
      const m = c.above(c.p("HealthThreshold")) ? c.mods("BonusMoveSpeed") : {};
      if (c.t - c.me.lastHurt > c.p("RestoreDelay")) m.regen = c.me.maxHp * c.p("HealLifePercentOutOfCombat") / 100 || 0;
      return m;
    },
  },
  fury_trance: {
    active(c) {
      const d = c.p("AbilityDuration");
      c.buff({ ...c.mods("TechResist", "ActiveBonusMoveSpeed", "MoveWhileShootingSpeedPenaltyReductionPercent"), fr: c.p("ActiveBonusFireRate") / 100 }, d);
      c.status(c.me, "silence", d); c.status(c.me, "nostamina", d);
    },
    wants: inFight,
  },
  health_nova: {
    active(c) { const r = c.p("AuraRadius"), d = c.p("RegenDuration"); c.show("area", { at: c.me.id, radius: r, good: true }); for (const to of c.allies(r)) c.buff(null, d, { to, hot: c.p("TotalHealthRegen") / d }); },
    wants: teamLow,
  },
  boxing_glove: {
    melee(c) {
      c.debuff(c.to, ["SlowPercent"], c.p("SlowDuration"));
      if (c.ready("", c.p("AbilityCooldown") * (c.heavy ? 1 : c.p("LightMeleeCooldownMult")))) c.heal(c.me, c.p("LifestealHeal") + c.amount * c.p("LifestealHealPercent") / 100);
    },
  },
  rocket_booster: {
    move: true,
    active(c) {
      c.barrier(c.me, c.p("CombatBarrier"), c.p("BarrierDuration"));
      c.status(c.me, "airborne", 2.2, { onEnd: () => { const r = c.p("SlamDownRadius"); c.show("area", { at: c.me.id, radius: r }); for (const to of c.enemies(r)) c.debuff(to, ["SlowPercent"], c.p("SlowDuration")); } });
    },
    guess: ["The flight takes 2.2 s and ends with a slam where you stood.", "Uçuş 2,2 sn sürer ve bulunduğun yere çakılarak biter."],
  },
  metal_skin: { active(c) { c.status(c.me, "bulletproof", c.p("AbilityDuration"), { mods: c.mods("ActiveMoveSpeedPenalty", "GroundDashReductionPercent") }); }, wants: inFight },
  rescue_beam: {
    on: "ally", wants: teamLow,
    active(c) {
      const d = c.p("AbilityChannelTime");
      for (const to of new Set([c.to, c.me])) c.buff(null, d, { to, channel: true, hot: to.S.hp * c.p("HealPercentAmount") / 100 / d });
      if (c.to !== c.me) { c.show("beam", { at: c.me.id, to: c.to.id, good: true }); c.sim.stepTo(c.to, c.me, 99, 2); }
    },
  },
  superior_stamina: { airMoves: 1, missing: ["The extra Air Jump or Air Dash counts only while you control the hero, and they go no further.", "İlave havada zıplama veya atılma yalnızca karakteri kontrol ederken sayılır, mesafeleri de artmaz."] },
  veil_walker: { missing: ["There is no cosmic veil in the arena; only the stats count.", "Arenada kozmik perde yok; yalnızca istatistikleri sayılır."] },
  warp_stone: { move: true, active(c) { if (c.to) c.sim.stepTo(c.me, c.to, c.p("AbilityCastRange"), 2); c.buff(["BulletResist"], c.p("CasterBuffDuration")); }, wants: inFight },
  cheat_death: {
    dying(c) {
      if (!c.ready()) return;
      c.save.cancel = true;
      c.sim.purge(c.me, { hard: false });
      c.status(c.me, "deathproof", c.p("DeathImmunityDuration"), { sticky: true, mods: c.mods("DeathImmunityDamageReduction", "HealAmpReceivePenaltyPercent", "HealAmpRegenPenaltyPercent") });
    },
  },
  colossus: {
    active(c) { c.buff(["BuffBulletResist", "BuffTechResist", "BonusMeleeDamagePercent"], c.p("AbilityDuration"), { grow: c.p("ModelScaleGrowth") }); },
    aura: c => c.running() ? c.enemies(c.p("Radius")).map(on => ({ on, bad: true, mods: c.mods("SlowPercent", "GroundDashReductionPercent") })) : [], wants: inFight,
  },
  divine_barrier: {
    on: "ally", wants: teamFight,
    active(c) { c.sim.purge(c.to, { hard: false }); c.barrier(c.to, c.p("CombatBarrier"), c.p("BuffDuration")); c.buff(["BonusMoveSpeed"], c.p("BuffDuration"), { to: c.to }); },
  },
  diviners_kevlar: { cast(c) { if (c.slot === 3 && c.ready()) { c.barrier(c.me, c.p("CombatBarrier"), c.p("BuffDuration")); c.buff(["TechPower"], c.p("BuffDuration")); } } },
  healbuff: { healed(c) { if (c.ready(c.to.id)) c.buff(["BonusFireRate", "BonusMoveSpeed"], c.p("BuffDuration"), { to: c.to }); } },
  auto_cleanse: {
    ccd(c) {
      if (!LOCKS.includes(c.cc) || !c.ready()) return;
      c.save.cancel = true;
      c.barrier(c.me, c.p("VexBarrierCombatBarrier"), c.p("AbilityDuration"));
      for (const a of c.me.abilities) if (a.ready > c.t) sooner(c, a, (a.ready - c.t) * c.p("CooldownReductionOnProc") / 100);
    },
  },
  infuser: { active(c) { c.buff(["BonusSpirit", "AbilityLifestealPercentHero"], c.p("AbilityDuration")); }, wants: inFight },
  inhibitor: { hit(c) { c.buildup(c.to, () => c.debuff(c.to, ["OutgoingDamagePenaltyPercent", "HealAmpReceivePenaltyPercent", "HealAmpRegenPenaltyPercent"], c.p("DebuffDuration"))); } },
  juggernaut: { hurt(c) { if (c.type === "bullet") c.debuff(c.from, ["FireRateSlow"], c.p("FireRateSlowDuration")); } },
  phantom_strike: {
    on: "enemy", move: true,
    active(c) {
      c.sim.stepTo(c.me, c.to, 99, 1.5);
      c.damage(c.to, c.p("ImpactDamage"));
      c.debuff(c.to, ["SlowPercent"], c.p("SlowDuration")); c.status(c.to, "disarm", c.p("SlowDuration"));
    },
  },
  deflecting_armor: {
    deflect(c) { c.evade.chance += (100 - c.evade.chance) * c.p("DeflectionPercent") / 100; c.evade.src = c.src; if (c.chance(c.p("BulletProcDeflectionPercent"))) c.evade.noProcs = true; },
  },
  siphon_bullets: {
    hit(c) {
      if (!c.ready(c.to.id, c.p("ProcCooldown"))) return;
      const hp = c.to.S.hp * c.p("HealthStealPctHero") / 100, d = c.p("StealDuration");
      c.debuff(c.to, { hp: -hp }, d, { max: 99 }); c.buff({ hp }, d, { key: c.to.id, max: 99 });
    },
  },
  spellbreaker: { guard(c) { if (c.hit.type === "spirit" && c.hit.amount >= c.p("DamageThreshold") && c.ready()) { c.hit.amount *= 1 - c.p("SpiritDamageReductionProc") / 100; c.show("proc", { to: c.me.id }); } } },
  unstoppable: { active(c) { c.status(c.me, "unstoppable", c.p("AbilityDuration")); }, wants: inFight },
  surging_power: {
    active(c) { c.buff({ ...c.mods("ActiveBonusLifesteal"), fr: c.p("ActiveBonusFireRate") / 100 }, c.p("AbilityDuration")); c.me.ammo += c.S.clip * c.p("ActiveReloadPercent") / 100; if (c.me.reloading) { c.me.reloading = false; c.me.reloadUntil = 0; } },
    wants: inFight,
  },
  absorbing_armor: {
    hurt(c) {
      if (c.type !== "spirit" || c.amount < c.p("DamageThreshold")) return;
      const waiting = c.me.abilities.filter(a => a.ready > c.t && a.charges < a.max);
      if (waiting.length && c.ready()) sooner(c, waiting[Math.floor(c.sim.random() * waiting.length)], c.p("CooldownReductionPerHit"));
    },
  },
  celestial_guidance: {
    active(c) {
      for (const to of c.allies(1e9)) {
        c.sim.purge(to);
        c.heal(to, Math.max(c.p("MinHeal"), to.S.hp * c.p("HealPercentAmount") / 100));
        c.buff(["StaminaCooldownReduction", "BuffMoveSpeedBonus"], c.p("BuffDuration"), { to });
      }
    },
    wants: teamLow,
  },
  cloak_of_opportunity: {
    ccd(c) {
      if (!LOCKS.includes(c.cc) || ["silence", "curse"].includes(c.cc) || !c.ready()) return;
      c.save.cancel = true;
      c.status(c.me, "unstoppable", c.p("StatusImmuneDuration"));
      c.barrier(c.me, c.p("CombatBarrier"), c.p("BuffDuration"));
      c.buff(["BonusMoveSpeed"], c.p("BuffDuration"));
    },
  },
  electric_slippers: { missing: ["Sliding is not simulated; only the stats count.", "Kayma simüle edilmez; yalnızca istatistikleri sayılır."] },
  eternal_gift: { missing: ["Random permanent buffs and respawn time are not simulated.", "Rastgele kalıcı güçlendirmeler ve yeniden doğma süresi simüle edilmez."] },
  nullification_aura: {
    on: "aoe", reach: "EndRadius",
    active(c) { for (const to of wave(c, "EndRadius")) { c.damage(to, c.p("Damage")); c.sim.purge(to, { good: true }); c.status(to, "nostamina", c.p("AbilityDuration")); c.status(to, "noheal", c.p("AbilityDuration")); } },
  },
  icarus_wings: { while: c => c.me.has("airborne") ? { dmgOut: c.p("AirBonusDamageGiven") / 100 } : {} },
  shadow_strike: {
    stamina(c) { c.mem.primed = true; c.status(c.me, "stealth", c.p("AbilityDuration"), { fade: c.p("InvisFadeToDuration"), reveal: c.p("RevealOnDamageDuration"), spotted: 0 }); },
    melee(c) {
      if (!c.mem.primed) return;
      c.mem.primed = false;
      const v = c.p("ResistStealAmount") / 100, d = c.p("StealDuration");
      c.dot(c.to, c.p("DPS"), d, { mods: { bshred: v, sshred: v } });
      c.buff({ bres: v, sres: v }, d);
    },
  },

  // --- spirit ---
  extra_charge: chargedOnly("BonusSpiritForChargedAbilities"),
  rapid_recharge: chargedOnly("BonusSpiritForChargedAbilities", "CooldownReductionOnChargedAbilities"),
  goose_egg: { missing: ["Souls and the hatched buffs are not simulated.", "Ruhlar ve yumurtadan çıkan güçlendirmeler simüle edilmez."] },
  magic_burst: { dealt(c) { if (spirit(c) && c.o.ability !== undefined && !c.o.dot && c.amount > c.p("MinimumDamage") && c.charged("AbilityChargeUpTime")) add(c, c.p("Damage")); } },
  magic_shock: {
    dealt(c) { if (spirit(c) && c.o.ability !== undefined && !c.o.dot && c.amount > c.p("MinimumDamage") && c.charged("AbilityChargeUpTime")) add(c, c.p("Damage") + c.to.hp * c.p("CurrentHealthDamage") / 100, "spirit", { pierce: true }); },
  },
  magic_reach: imbue(["TechRangeMultiplier", "TechRadiusMultiplier"]),
  magic_tempo: imbue(["CooldownReduction"]),
  arcane_extension: imbue(["BonusAbilityDurationPercent"]),
  mystic_regeneration: { dealt(c) { if (spirit(c)) c.buff({ regen: c.p("Regeneration") }, c.p("RegenerationDuration"), { key: c.to.id }); } },
  withering_whip: hex(["FireRateSlow", "BulletArmorReduction"]),
  acolytes_glove: {
    melee(c) {
      if (!c.ready("", c.p("AbilityCooldown") * (c.heavy ? 1 : c.p("LightMeleeCooldownMult")))) return;
      add(c, c.p("SpiritDamage")); c.debuff(c.to, ["TechArmorDamageReduction"], c.p("AbilityDuration"));
    },
  },
  arcane_surge: {
    dashjump(c) { c.mem.until = c.t + c.p("AbilityDuration"); c.mem.slot = -1; c.buff(null, c.p("AbilityDuration"), { key: "surge" }); },
    ability: (c, slot) => c.t < (c.mem.until || 0) && (c.mem.slot < 0 || c.mem.slot === slot) ? c.mods("BonusAbilityDurationPercent", "SpiritPower", "TechRadiusMultiplierBuff", "TechRangeMultiplierBuff") : null,
    cast(c) { if (c.t < (c.mem.until || 0) && c.mem.slot < 0) { c.mem.slot = c.slot; c.mem.until = c.t + 2; for (const e of c.me.effects) if (e.src === c.src) e.until = c.t + 2; } },
  },
  bullet_resist_shredder: { dealt(c) { once(c, ["BulletArmorReduction"], "AbilityDuration"); } },
  cold_front: blast((c, to) => c.debuff(to, ["MovementSpeedSlow"], c.p("AbilityDuration"))),
  arctic_blast: blast((c, to) => c.status(to, "freeze", c.p("FreezeDuration")), (c, to) => c.after(c.p("FreezeDuration"), () => { c.debuff(to, ["SlowPercent"], c.p("SlowDuration")); c.status(to, "nostamina", c.p("SlowDuration")); })),
  magic_slow: { dealt(c) { once(c, ["MovementSpeedSlow", "GroundDashReductionPercent"], "AbilityDuration"); } },
  magic_vulnerability: { dealt(c) { once(c, ["TechArmorDamageReduction"], "AbilityDuration"); } },
  suppressor: { dealt(c) { once(c, ["FireRateSlow"], "AbilityDuration"); } },
  quick_silver: charge, ethereal_bullets: charge,
  containment: hex(["SlowPercent", "GroundDashReductionPercent"], c => c.status(c.to, "movesilence", c.p("AbilityDuration"))),
  spirit_sap: hex(["MagicResistReduction", "TechPowerReduction"]),
  rupture: {
    on: "enemy",
    active(c) { c.dot(c.to, c.p("DotHealthPercent"), c.p("AbilityDuration"), { dot: { pct: true, nonlethal: true, quiet: true }, mods: c.mods("HealAmpReceivePenaltyPercent", "HealAmpRegenPenaltyPercent") }); },
  },
  greater_withering_whip: hex(["BulletArmorReduction"], c => c.status(c.to, "disarm", c.p("AbilityDuration"))),
  tech_range: { always: ["TechRangeMultiplier", "TechRadiusMultiplier"] },
  target_stun: { on: "enemy", active(c) { c.debuff(c.to, null, c.p("StunDelay"), { key: "mark" }); c.after(c.p("StunDelay"), () => c.status(c.to, "stun", c.p("StunDuration") + (c.to.has("airborne") ? c.p("MaxBonusDuration") : 0))); } },
  resonant_healing: {
    dealt(c) { if (spirit(c)) c.buff({ regen: c.p("Regeneration") }, c.p("RegenerationDuration"), { key: c.to.id }); },
    cast(c) { if (inFight(c) && c.ready()) { c.heal(c.me, c.p("HealingPerCast")); c.buff(["BonusMoveSpeed"], c.p("AbilityDuration")); } },
  },
  targeted_silence: {
    on: "enemy",
    active(c) {
      const far = c.p("AbilityCastRange"); c.show("beam", { at: c.me.id, to: c.to.id });
      for (const u of c.enemies(far).filter(u => u === c.to || angle(c.me, c.to, u) < 10)) { c.damage(u, c.p("Damage")); c.status(u, "silence", c.p("AbilityDuration")); }
    },
  },
  spirit_snatch: {
    melee(c) {
      if (!c.ready()) return;
      const k = c.heavy ? 1 : 1 - c.p("LightMeleeReduction") / 100, d = c.p("AbilityDuration");
      const part = m => Object.fromEntries(Object.entries(m).map(([n, v]) => [n, v * k]));
      add(c, c.p("SpiritDamage") * k);
      c.debuff(c.to, part(c.mods("TechArmorDamageReduction", "TechPowerReduction")), d);
      c.buff(part(c.mods("TechArmorGain", "TechPowerGain")), d);
    },
  },
  cooldown_reduction: { always: ["CooldownReduction"] },
  imbued_duration_extender: { always: ["BonusAbilityDurationPercent"] },
  magic_storm: {
    ability: (c, slot) => c.imbued(slot) ? c.mods("ImbuedTechPower") : null,
    cast(c) { if (c.imbued(c.slot) && c.ready()) c.buff(["BonusMoveSpeed", "FireRateBonus", "MoveWhileShootingSpeedPenaltyReductionPercent"], c.p("MovementSpeedBonusDuration")); },
  },
  tech_damage_pulse: {
    tick(c) { const foes = near(c, "DamagePulseRadius").slice(0, 2); if (foes.length && c.ready()) for (const to of foes) c.damage(to, c.p("DamagePulseAmount")); },
  },
  glitch: {
    on: "enemy",
    active(c) { c.sim.purge(c.to, { good: true }); c.status(c.to, "curse", c.p("AbilityDuration")); c.buff(["OutgoingDamagePenaltyPercent"], c.p("AbilityDuration"), { bad: true }); },
  },
  ability_power_shard: {
    active(c) { const a = c.me.abilities[c.me.imbue[c.src] ?? 0]; sooner(c, a, Math.max(0, a.ready - c.t)); a.charges = Math.min(a.max, a.charges + 1); if (a.charges === a.max) a.ready = c.t; a.nextUse = c.t; },
    cooldown: c => c.p("AbilityCooldown") + c.me.cooldown(c.me.imbue[c.src] ?? 0) * c.p("ImbuedCooldownMultiplier") / 100,
    wants: c => c.me.abilities[c.me.imbue[c.src] ?? 0].charges < 1,
  },
  escalating_exposure: {
    dealt(c) {
      if (!spirit(c) || !c.ready(c.to.id, c.p("ProcCooldown"))) return;
      c.debuff(c.to, null, c.p("AbilityDuration"), { key: "amp", amp: c.p("MagicIncreasePerStack") / 100, ampType: "spirit", max: c.p("MaxStacks") });
      c.debuff(c.to, ["TechArmorDamageReduction"], c.p("AbilityDuration"));
    },
  },
  self_bubble: {
    active(c) { c.status(c.me, "void", c.p("AbilityDuration"), { onEnd: () => c.buff(["TechResist", "BonusSpirit", "BonusMoveSpeed"], c.p("BuffDuration")) }); }, wants: c => inFight(c) && low(c),
  },
  focus_lens: {
    on: "enemy",
    active(c) {
      const tally = { sum: 0 }, to = c.to;
      c.status(to, "silence", c.p("AbilityDuration"), { tally, onEnd: () => c.damage(to, tally.sum * c.p("PercentDamage") / 100) });
      c.debuff(to, ["MagicResistReduction", "TechPowerReduction"], c.p("ResistReductionDuration"));
    },
  },
  ultimate_burst: {
    dealt(c) {
      if (!spirit(c)) return;
      if (c.o.ability !== 3 || !firstOf(c, c.to)) { c.debuff(c.to, ["MovementSpeedSlow", "GroundDashReductionPercent"], c.p("AbilityDuration")); return; }
      const to = c.to;
      c.debuff(to, ["SlowPercent"], c.p("DelayBeforeStun"), { key: "mark" });
      c.after(c.p("DelayBeforeStun"), () => { c.show("strike", { to: to.id }); c.status(to, "stun", c.p("StunDuration")); c.damage(to, c.p("Damage")); });
    },
  },
  magic_carpet: {
    move: true,
    active(c) { c.after(c.p("SummonDuration"), () => c.buff({ ...c.mods("FlyMoveSpeed"), slowRes: 1 }, c.p("AbilityDuration"), { key: "carpet", endsOnAction: true })); },
    guess: ["Any attack or ability dismisses the carpet.", "Herhangi bir saldırı ya da yetenek halıyı kaldırır."], wants: () => false,
  },
  mystic_reverb: {
    ability: (c, slot) => c.imbued(slot) ? { slife: c.p("ImbueAbilityLifesteal") / 100 } : null,
    dealt(c) {
      if (!spirit(c) || !imbuedCast(c) || c.amount < c.p("MinimumDamage") || !c.ready()) return;
      const to = c.to, amount = c.amount * c.p("TechDamagePercent") / 100;
      c.debuff(to, ["MovementSpeedSlow"], c.p("DelayDuration"));
      c.after(c.p("DelayDuration"), () => { const r = c.p("Radius"); c.show("area", { at: to.id, radius: r }); for (const u of c.enemies(r, to)) c.damage(u, amount); });
    },
  },
  ability_refresher: { active(c) { for (const a of c.me.abilities) { sooner(c, a, Math.max(0, a.ready - c.t)); a.charges = a.max; a.ready = c.t; a.nextUse = c.t; } }, wants: c => c.me.abilities.filter(a => a.charges < 1).length >= 3 },
  discord: {
    on: "ally", wants: teamFight,
    active(c) {
      const to = c.to, d = c.p("AbilityDuration"), r = c.p("AuraRadius");
      shorten(c, to, c.p("StatusResistancePercent") / 100);
      c.buff(["TechResist", "StatusResistancePercent"], d, { to });
      c.sim.zone({ on: to, radius: r, dur: d, every: 0.5, src: c.src, by: c.me, tick: units => { for (const u of units) c.damage(u, u.S.hp * c.p("MaxHealthPercentAsDPS") / 100 * 0.5, { dot: true }); } });
    },
  },
  spirit_burn: {
    dealt(c) {
      if (!spirit(c) || (c.mem["cd" + c.to.id] || 0) > c.t || !window_(c.mem, c.to.id, c.t, c.amount, c.p("DamageThresholdDuration"), c.p("DamageThreshold"))) return;
      c.mem["cd" + c.to.id] = c.t + c.p("ImmunityDuration");
      const r = c.p("ExplosionRadius"); c.show("area", { at: c.to.id, radius: r });
      for (const u of c.enemies(r, c.to)) c.damage(u, c.p("ExplosionDamage"), deeper(c));
      c.dot(c.to, c.p("DPS"), c.p("DebuffDuration"), { mods: c.mods("HealAmpReceivePenaltyPercent", "HealAmpRegenPenaltyPercent") });
    },
  },
  transcendent_cooldown: { always: ["CooldownReduction", "ItemCooldownReduction"] },
  aoe_root: {
    on: "enemy",
    active(c) {
      const r = c.p("CaptureRadius"), d = c.p("AbilityDuration"); c.show("area", { at: c.to.id, radius: r });
      for (const u of c.enemies(r, c.to)) { if (u !== c.to) c.sim.stepTo(u, c.to, r, 1); c.debuff(u, ["SlowPercent", "GroundDashReductionPercent"], d); c.status(u, "movesilence", d); }
    },
  },
  shivas_bracelet: {
    ability: (c, slot) => c.imbued(slot) ? c.mods("ImbuedCooldownReduction", "ImbuedTechPower") : null,
    dealt(c) { if (imbuedCast(c) && c.ready(c.to.id)) { c.status(c.to, "freeze", c.p("FreezeDuration")); add(c, c.p("Damage")); } },
  },
  patrons_blessing: {
    always: ["TechPower", "TechRangeMultiplier", "TechRadiusMultiplier", "CooldownReduction"],
    aura(c) {
      const k = c.p("AllyPercentage") / 100, m = c.mods("TechPower", "TechRangeMultiplier", "CooldownReduction");
      for (const n in m) m[n] *= k;
      return c.allies(c.p("Radius")).filter(u => u !== c.me).map(on => ({ on, mods: m }));
    },
    dealt(c) {
      if (!c.isReady() || !window_(c.mem, c.to.id, c.t, c.amount, c.p("DamageThresholdDuration"), c.p("DamageThreshold"))) return;
      c.ready();
      const r = c.p("HealRadius"); c.show("area", { at: c.me.id, radius: r, good: true });
      for (const u of c.allies(r)) c.heal(u, c.p("HealAmount"));
    },
  },
  mystical_piano: {
    on: "enemy",
    active(c) {
      const at = { x: c.to.x, y: c.to.y }, r = c.p("Radius");
      c.show("zone", { x: at.x, y: at.y, radius: r, dur: c.p("StunDelay") });
      c.after(c.p("StunDelay"), () => {
        for (const u of c.enemies(r, at)) {
          u.stamina = 0; c.status(u, "stun", c.p("StunDuration"));
          c.after(c.p("StunDuration"), () => c.debuff(u, { slow: 0.7 }, c.p("DazeDuration"), { key: "daze" }));
        }
      });
    },
    guess: ["The daze slows by 70%.", "Sersemleme %70 yavaşlatma sayılır."],
  },
  omnicharge_pendant: {
    ...chargedOnly("BonusSpiritForChargedAbilities", "CooldownReductionOnChargedAbilities"),
    charges: (c, slot, charged) => c.imbued(slot) ? c.p(charged ? "BonusAbilityCharges" : "BonusAbilityChargesNonCharge") : 0,
  },
  prism_blast: {
    active(c) {
      const d = c.p("AbilityDuration"), r = c.p("BeamLength"); c.status(c.me, "void", d);
      c.sim.zone({ on: c.me, radius: r, dur: d, every: 0.5, src: c.src, by: c.me, tick: units => { for (const u of units) c.damage(u, c.p("DPS") * 0.5 * 0.25, { dot: true }); } });
    },
    guess: ["The rotating lasers touch each enemy a quarter of the time.", "Dönen lazerler her düşmana sürenin dörtte birinde değiyor sayılır."], wants: c => inFight(c) && low(c),
  },
  shrink_ray: { on: "ally", active(c) { c.buff(["BonusMoveSpeed", "BonusFireRate"], c.p("ShrinkDuration"), { to: c.to, grow: c.p("ModelScaleGrowth") }); } },
  unstable_concoction: {
    active(c) {
      const d = c.p("AbilityDuration"), me = c.me; c.status(me, "unstoppable", d);
      c.buff(["TechPower", "BonusMoveSpeed", "BonusHealth", "BaseAttackDamagePercent"], d);
      c.after(d - 0.05, () => {
        if (!me.alive) return;
        const r = c.p("Radius"), hurt = me.S.hp * c.p("MaxHPDamage") / 100; c.show("area", { at: me.id, radius: r });
        for (const u of c.enemies(r)) { c.damage(u, hurt); c.status(u, "stun", c.p("StunDuration")); }
        c.sim.die(me, me, { src: c.src });
      });
    },
    wants: () => false,
  },
};

function chargedOnly(...names) {
  return { notOwned: names, ability: (c, slot, a) => a.max > 1 ? c.mods(...names) : null };
}
