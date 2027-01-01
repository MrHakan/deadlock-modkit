// What every hero ability does in the trainer, as short lists of steps over the values in
// data.json. The numbers, the bought tiers and the scaling all come from the data; a step whose
// value is 0 (a tier not bought yet) does nothing. engine.mjs (Sim.run) carries the steps out.
//
// Capitalised words are the ability's own values. The steps:
//   near R / around R   the targets from here on: enemies around the caster / around the target
//   allies R / me       who the good things go to: allies in range / the caster
//   wait S, channel S   what follows comes later / the caster stands still for it
//   hit, hitw, hitm D [times]    spirit, weapon, melee damage       pct P cur|max|missing
//   dot, dotw D S, dotpct P S    damage a second for S seconds; dotpct in % of current health
//   field D S, fieldpct P S      the same from a burning floor, an aura or a turret: it is no debuff, so debuff resist does not shorten it
//   stun, silence, sleep, immobilize, disarm, curse, petrify, lift, fear, movesilence, nostamina S
//   slow P S, amp P S [max], debuff S values…, buff S values…
//   heal H, healpct P, regen H S, barrier B S, self STATE S, give STATE S, bullets D S, ammo, endless
//   blink [R], pull, purge, selfhurt P, run function
//
// Options: on = who it is used on (enemy, ally, aoe with its range, or nobody), range = the value
// that limits it, leech = healing in % of the damage, passive = cannot be used, missing = not
// played, and the hooks hit, bullet, hurt, guard, tick.

const use = (options, ...steps) => Object.assign(steps, options);
const enemy = (...steps) => use({ on: "enemy" }, ...steps);
const ally = (...steps) => use({ on: "ally" }, ...steps);
const aoe = (range, ...steps) => use({ on: "aoe", range }, ["near", range], ...steps);
const self = (...steps) => use({}, ...steps);
const passive = hooks => use({ passive: true, ...hooks });
const MISSING = use({ passive: true, missing: true });

const pay = (k, to, amount, o = {}) => k.sim.damage(k.me, to, amount, o.type || "spirit", { src: k.a.cls, ability: k.slot, ...o });
// always keeps an ability's passive stats up.
const always = (...names) => k => {
  const mods = {};
  for (const [name, stat, flat] of names) { const v = k.v(name); if (v) mods[stat] = flat ? v : v / 100; }
  if (Object.keys(mods).length) k.sim.effect(k.me, { src: k.a.cls, by: k.me, key: "passive", dur: 0.5, hidden: true, mods });
};
const every = (k, key, seconds) => (k.mem[key] || 0) <= k.sim.time && (k.mem[key] = k.sim.time + seconds, true);

export const ABILITIES = {
  // Abrams
  citadel_ability_bull_heal: use({ on: "aoe", range: "Radius", leech: "HealingFactor" }, ["near", "Radius"], ["field", "DPS", "AbilityDuration"]),
  citadel_ability_bull_charge: enemy(["blink"], ["wait", 0.4], ["hit", "Damage"], ["stun", "StunDuration"], ["slow", "SlowPercent", "SlowDuration"], ["buff", "WeaponPowerIncreaseDuration", "WeaponDamageBonus"]),
  citadel_ability_passive_beefy: passive({
    tick: always(["BonusMaxHealth", "hp", 1], ["BonusHealthRegen", "regen", 1], ["StatusResistancePercent", "tenacity"]),
    hurt(k, { amount }) {
      const dur = k.v("RegenIncomingDamageDuration"), old = k.me.effects.find(e => e.src === k.a.cls && e.hot);
      const left = old ? old.hot * Math.max(0, old.until - k.sim.time) : 0, hot = (left + amount * k.v("RegenIncomingDamagePercent") / 100) / dur;
      if (old) { old.hot = hot; old.until = k.sim.time + dur; } else k.sim.effect(k.me, { src: k.a.cls, by: k.me, key: "regen", dur, hot });
    },
  }),
  citadel_ability_bull_leap: enemy(["self", "airborne", 1.2], ["wait", 1.2], ["blink"], ["around", "ImpactRadius"], ["hit", "Damage"], ["stun", "StunDuration"]),
  // Apollo
  ability_fencer_throwblade: aoe("SigilRadius", ["wait", 0.4], ["hit", "Damage"], ["slow", "SlowPercent", "SlowDuration"], ["buff", "BuffDuration", "BonusFireRate"]),
  ability_fencer_riposte: aoe("AbilityCastRange", ["self", "invulnerable", "ParryWindow"], ["wait", "ParryWindow"], ["blink"], ["around", "SlashRadius"], ["hit", "Damage"], ["slow", "SlowPercent", "SlowDuration"]),
  ability_fencer_lunge: enemy(["blink", "AttackDashRange"], ["hit", "PerfectDamage"], ["wait", 0.8], ["hit", "PerfectDamage"], ["wait", 0.8], ["hit", "PerfectDamage"], ["heal", "HealFixedHealth"]),
  ability_fencer_ultimate: use({ on: "enemy", range: "DashRange" }, ["blink"], ["hit", "ImpactDamage"], ["stun", "DebuffDuration"], ["noheal", "DebuffDuration"], ["wait", "DebuffDuration"], ["hit", "DelayedDamage"]),
  // Baba
  ability_baba_bubbling_brew: enemy(["hit", "Damage"], ["buff", "DebuffDuration", "TechPowerGain"], ["bullets", "MagicDamagePerBullet", "DebuffDuration"]),
  ability_baba_bench_run: self(["buff", "AbilityDuration", "StatusResistancePercent", "MeleeResist", "BonusMoveSpeed"]),
  ability_baba_hexing_brew: enemy(["around", "Radius"], ["silence", "SilenceDuration"], ["dot", "DamagePerSecond", "BurnDuration"], ["debuff", "BurnDuration", "SpiritResistReduction"], ["allies", "Radius"], ["barrier", "CombatBarrier", "BarrierDuration"]),
  ability_baba_ultimate_2: enemy(["slow", "MaxSlow", 4], ["channel", 4], ["wait", 5.2], ["hit", "BarrageMaxDamage"]),
  // Bebop
  citadel_ability_uppercut: use({ on: "enemy", range: "MeleeAttackLength" }, ["hitm", "UppercutDamage"], ["lift", "TossDuration"], ["wait", 1.2], ["around", "OnLandDamageRadius"], ["hit", "LandingDamage"], ["debuff", "ExplodeDebuffDuration", "BonusFireRate"]),
  citadel_ability_sticky_bomb: enemy(["wait", "AbilityDuration"], ["around", "Radius"], ["hit", "Damage"]),
  citadel_ability_hook: enemy(["wait", 0.5], ["pull"], ["slow", "SlowPercent", "RestrictionDuration"], ["amp", "BulletAmp", "BulletAmpDuration"]),
  citadel_ability_bebop_laser_beam: enemy(["channel", "AbilityChannelTime"], ["dot", "DPS", "AbilityChannelTime"], ["slow", "SlowPercent", "AbilityChannelTime"]),
  // Billy
  ability_punkgoat_ult: aoe("WaveEndRadius", ["wait", "ExplodeDelay"], ["hitm", "MeleeDamage"], ["hit", "Damage"], ["lift", "TossDuration"]),
  ability_punkgoat_goatflip: enemy(["blink"], ["wait", 0.3], ["hit", "Damage"], ["lift", 0.6]),
  ability_punkgoat_blasted: use({}, ["self", "airborne", 0.1], ["run", (k, foes, friends) => { for (const f of friends) k.sim.heal(k.me, f, 0.01, { src: k.a.cls }); k.me.ammo = k.me.S.clip; }], ["debuff", "BulletDamageAmpDuration", "BulletDamageAmp"]),
  ability_punkgoat_tether: aoe("AbilityCastRange", ["movesilence", "AbilityDuration"], ["dot", "DPS", "AbilityDuration"], ["buff", "AbilityDuration", "BulletResist", "TechResist"], ["wait", "AbilityDuration"], ["pull"], ["hit", "Damage"], ["stun", "PullDuration"]),
  // Calico
  ability_nano_clustergrenade: enemy(["wait", "Lifetime"], ["hit", "Damage"], ["run", (k, foes) => { for (const f of foes) pay(k, f, k.v("Damage") * k.v("MultiHitPenaltyPercentage") / 100); }], ["debuff", "MeleeResistReductionDuration", "MeleeResistReduction"]),
  ability_nano_dash: enemy(["blink"], ["wait", 0.2], ["around", "SlashRadius"], ["hitm", "ImpactDamage"], ["heal", "HealAmount"]),
  ability_nano_catform: self(["buff", "BuffDuration", "HealthRegen"], ["run", k => k.sim.effect(k.me, { src: k.a.cls, by: k.me, key: "speed", dur: k.v("BuffDuration"), mods: { speedPct: k.v("MinBonusMoveSpeedPercent") / 100 } })], ["self", "busy", 1]),
  ability_nano_shadow_pulse: aoe("Radius", ["hit", "Damage"], ["self", "untargetable", 1.5], ["heal", "HealAmount"], ["wait", 1.5], ["hit", "Damage"]),
  // Celeste
  ability_unicorn_radiantblast: enemy(["hit", "FlareDamage"], ["bullets", "Damage", "AbilityDuration"], ["run", (k, foes) => { for (const f of foes) k.sim.effect(f, { src: k.a.cls, by: k.me, bad: true, key: "leech", dur: k.v("AbilityDuration"), leech: k.v("AbilityLifestealPercentHero") / 100 }); }]),
  ability_unicorn_prismaticguard: self(["barrier", "CombatBarrier", "BuffDuration"], ["wait", "BuffDuration"], ["near", "ExplodeRadius"], ["silence", "DebuffDuration"], ["run", (k, foes) => { for (const f of foes) pay(k, f, k.v("CombatBarrier") * k.v("BarrierDamagePercentage") / 100); }]),
  ability_unicorn_luminousstrike: enemy(["wait", "PreExplosionDuration"], ["around", "ExplosionRadius"], ["hit", "ImpactDamage"], ["amp", "MagicIncreasePerStack", "BuffDuration", "BuffMaxStacks"]),
  ability_unicorn_dazzlingorb: enemy(["hit", "Damage"], ["slow", "SlowPercent", "SlowDuration"], ["wait", 1], ["hit", "Damage"], ["wait", 1], ["hit", "Damage"]),
  // Deadman Danny
  ability_deadpack_chargeblast: enemy(["wait", 0.6], ["around", "ExplosionRadius"], ["hit", "Damage", 3]),
  ability_deadpack_rocketeer: enemy(["self", "airborne", 2], ["wait", 2], ["blink"], ["around", "Radius"], ["hit", "ExplosionDamage"], ["hitw", "ExplosionBulletDamage"], ["me"], ["heal", "HealOnHit"], ["selfhurt", "MaxHealthSelfDamagePercent"]),
  ability_deadpack_flamethrower: enemy(["channel", "AbilityDuration"], ["dotw", "DPS", "AbilityDuration"], ["debuff", "DebuffDuration", "BulletResistReduction"], ["buff", "BuffDuration", "BonusFireRate"], ["wait", "AbilityDuration"], ["hit", "ScorchDamage"]),
  ability_deadpack_ultimate: enemy(["blink"], ["lift", 1.5], ["self", "airborne", 1.5], ["wait", 1.5], ["hit", "Damage"], ["run", (k, foes) => { for (const f of foes) { pay(k, f, k.v("DamagePerMeter") * 15); if (f.hp < f.S.hp * k.v("LowHealthEnemyThresholdPct") / 100) pay(k, f, k.v("Damage") * k.v("BonusDamagePercent") / 100); } }], ["stun", "StunDuration"]),
  // Drifter
  drifter_blood_blast: enemy(["hitm", "Damage"], ["run", (k, foes) => { for (const f of foes) if (Math.hypot(f.x - k.me.x, f.y - k.me.y) <= k.v("RangeForBonusDamage")) pay(k, f, k.v("BonusDamage")); }]),
  drifter_shadow_mark: enemy(["dotpct", "DotHealthPercent", "AbilityDuration"], ["debuff", "AbilityDuration", "BulletResistReduction", "HealAmpReceivePenaltyPercent", "HealAmpRegenPenaltyPercent"]),
  ability_drifter_hunger: passive({
    tick(k) {
      if (!k.to) return;
      const alone = k.sim.near(k.to, k.v("IsolationRange"), k.sim.enemiesOf(k.me)).length === 1;
      if (alone) k.sim.effect(k.me, { src: k.a.cls, by: k.me, key: "alone", dur: 0.3, hidden: true, mods: { dmgOut: k.v("AmpDamagePercent") / 100 } });
    },
  }),
  drifter_darkness: aoe("AbilityCastRange", ["run", (k, foes) => { for (const f of foes) k.sim.effect(f, { src: k.a.cls, by: k.me, bad: true, key: "dark", dur: k.v("AbilityDuration"), dark: k.v("SmallVisionDistance"), ult: true }); }], ["buff", "AbilityDuration", "BonusSprintSpeed"]),
  // Dynamo
  citadel_ability_stomp: aoe("StompRange", ["hit", "Damage"], ["lift", 0.8], ["slow", "SlowPercent", "SlowDuration"], ["debuff", "SlowDuration", "BulletResistReduction"]),
  citadel_ability_void_sphere: self(["self", "void", "AbilityDuration"], ["blink", "AbilityCastRange"], ["run", k => { k.me.stamina = k.me.S.stamina; }]),
  citadel_ability_nikuman: self(["allies", "ShareWithFriendsRadius"], ["regen", "HealingPerSecond", "AbilityChannelTime"], ["channel", "AbilityChannelTime"]),
  citadel_ability_self_vacuum: aoe("VacuumRadius", ["channel", "AbilityChannelTime"], ["pull"], ["stun", "AbilityChannelTime"], ["dot", "DPS", "AbilityChannelTime"], ["dotpct", "DPSPercentHealth", "AbilityChannelTime"]),
  // Graves
  ability_necro_hauntingskull: enemy(["wait", 1.25], ["hit", "Damage"], ["wait", 1.5], ["hit", "Damage"], ["wait", 1.5], ["hit", "Damage"], ["wait", 1.5], ["hit", "Damage"]),
  ability_necro_zombiewall: enemy(["hit", "Damage"], ["immobilize", "ImmobilizeDuration"], ["slow", "SlowPercent", "DebuffDuration"]),
  ability_necro_fear: passive({
    hit(k) {
      const share = k.me.shootingSince < 0 ? 0.2 : Math.min(1, 0.1 + (k.sim.time - k.me.shootingSince) / k.v("ShootDurationForMax")), dur = k.v("AbilityDuration");
      const wp = k.v("MaxStolenAttackDamage") / 100 * share;
      k.sim.effect(k.to, { src: k.a.cls, by: k.me, bad: true, key: "steal", dur, mods: { wp: -wp, sshred: k.v("MaxStolenSpiritResist") / 100 * share } });
      k.sim.effect(k.me, { src: k.a.cls, by: k.me, key: k.to.id, dur, mods: { wp, sres: k.v("MaxStolenSpiritResist") / 100 * share } });
    },
  }),
  ability_necro_gravestone: enemy(["around", "AuraRadius"], ["hit", "Damage"], ["slow", "SlowPercent", "SlowDuration"], ["wait", 2], ["hit", "SummonMeleeDamage", 2], ["wait", 4], ["hit", "SummonMeleeDamage", 2], ["wait", 4], ["hit", "SummonMeleeDamage", 2]),
  // Grey Talon
  ability_charged_shot: enemy(["wait", 0.5], ["hit", "Damage"]),
  ability_power_jump: self(["self", "airborne", "AbilityDuration"], ["buff", "AbilityDuration", "WeaponDamageBonus", "BulletLifestealPercent", "TechLifestealPercent", "EvasionPercent"]),
  ability_immobilize_trap: enemy(["wait", 1], ["around", "Radius"], ["hit", "Damage"], ["curse", "TetherDuration"], ["slow", "SlowPercent", "TetherDuration"], ["debuff", "DebuffDuration", "BulletArmorReduction"]),
  ability_guided_arrow: enemy(["wait", 1.5], ["around", "ExplosionRadius"], ["hit", "Damage"], ["stun", "StunDuration"]),
  // Haze
  ability_sleep_dagger: use({ on: "enemy", quiet: true }, ["hit", "Damage"], ["sleep", "SleepDuration"], ["debuff", "BulletResistReductionDuration", "BulletResistReduction"], ["wait", "SleepDuration"], ["slow", "SlowPercent", "DebuffDuration"]),
  ability_smoke_bomb: self(["self", "stealth", "AbilityDuration", "SpottedRadius"], ["wait", "AbilityDuration"], ["buff", "PostInvisBuffDuration", "BulletLifesteal"]),
  ability_stacking_damage: passive({
    bullet(k, shot) {
      const row = k.mem[k.to.id] ||= { n: 0, until: 0 };
      if (row.until < k.sim.time) row.n = 0;
      shot.flat += row.n * k.v("DamageBonusFixedPerStack");
    },
    hit(k, shot) {
      const row = k.mem[k.to.id] ||= { n: 0, until: 0 }, need = k.v("ProcDamageStackCount");
      row.n = Math.min(k.v("MaxStacks"), row.n + (shot.crit ? k.v("HeadshotStacks") : 1)); row.until = k.sim.time + k.v("AbilityDuration");
      row.hits = (row.hits || 0) + 1;
      if (need && row.hits >= need) { row.hits = 0; pay(k, k.to, k.v("ProcDamage")); }
    },
  }),
  ability_bullet_flurry: aoe("Radius", ["buff", "AbilityDuration", "BonusFireRate", "WeaponDamageBonus", "EvasionPercent"], ["endless", 1, "AbilityDuration"], ["run", k => { // shots at the gun's own pace, which the dance itself quickens; only being stopped by others ends them
    const end = k.sim.time + k.v("AbilityDuration"); let at = k.sim.time;
    const shoot = () => {
      const me = k.me, near = k.sim.near(me, k.v("Radius"), k.sim.enemiesOf(me));
      if (near.length && me.alive && !me.stops("act") && !me.has("disarm") && !me.has("curse")) k.sim.shot(me, near[Math.floor(k.sim.random() * near.length)]);
      at += 1 / me.S.rps; if (at < end) k.sim.after(at - k.sim.time, shoot);
    };
    k.sim.after(0, shoot);
  }], ["self", "busy", "AbilityDuration"]),
  // Holliday
  ability_explosive_barrel: enemy(["wait", 0.6], ["around", "Radius"], ["hit", "ImpactDamage"], ["dot", "DPS", "BurnDuration"], ["lift", 0.4]),
  ability_bounce_pad: enemy(["self", "airborne", 1.5], ["wait", 1.5], ["blink", 15], ["near", "Radius"], ["hit", "StompDamage"], ["stun", "StompStunDuration"]),
  ability_crackshot: passive({
    hit(k, shot) {
      if (!shot.crit || !every(k, "cd", k.v("AbilityCooldown") * (1 - k.me.S.cdr))) return;
      pay(k, k.to, k.v("Damage"));
      k.sim.effect(k.to, { src: k.a.cls, by: k.me, bad: true, key: "slow", dur: k.v("DebuffDuration"), mods: { slow: k.v("FadingSlowPercent") / 100 } });
    },
  }),
  ability_gravity_lasso: enemy(["hit", "Damage"], ["pull"], ["stun", "AbilityDuration"]),
  // Infernus
  ability_incendiary_projectile: enemy(["hit", "Damage"], ["slow", "SlowPercent", "SlowDuration"], ["amp", "IncomingDamagePercentFromCaster", "DebuffDuration"], ["debuff", "DebuffDuration", "HealAmpReceivePenaltyPercent", "HealAmpRegenPenaltyPercent"]),
  ability_flame_dash: aoe("FlameAuraRadius", ["field", "DPS", "AbilityDuration"], ["buff", "AbilityDuration", "SlowResistance"]),
  ability_afterburn: passive({
    hit(k, shot) {
      const burning = k.to.effects.find(e => e.src === k.a.cls && e.by === k.me), row = k.mem[k.to.id] ||= { v: 0, at: 0 };
      if (k.sim.time - row.at > k.v("BuildUpDuration")) row.v = 0;
      row.at = k.sim.time;
      row.v += shot.crit ? k.v("CritBuildup") : k.v("BuildUpBulletPercentPerHit");
      if (!burning && row.v < 100) return;
      row.v = 0;
      k.sim.effect(k.to, { src: k.a.cls, by: k.me, bad: true, key: "dot", dur: k.v("BurnDuration"), dot: { dps: k.v("DPS"), type: "spirit", ability: k.slot }, mods: k.v("OutgoingTechDamagePercent") ? { spiritOut: k.v("OutgoingTechDamagePercent") / 100 } : null });
    },
  }),
  ability_fire_bomb: use({ on: "aoe", range: "Radius" }, ["wait", "ExplodeDelay"], ["run", k => {
    const r = k.v("Radius"); k.sim.note("area", { src: k.a.cls, from: k.me.id, at: k.me.id, radius: r });
    for (const f of k.sim.near(k.me, r, k.sim.enemiesOf(k.me))) { pay(k, f, k.v("Damage")); k.sim.effect(f, { src: k.a.cls, by: k.me, bad: true, status: "stun", key: "stun", dur: k.v("StunDuration"), ult: true }); }
  }]),
  // Ivy
  citadel_ability_tengu_urn: enemy(["around", "Radius"], ["field", "DPS", "AbilityDuration"], ["slow", "SlowPercent", "AbilityDuration"], ["wait", "TimeToEntangle"], ["immobilize", "EntangleDuration"]),
  citadel_ability_tangotether: ally(["buff", "AbilityDuration", "BonusFireRate", "BulletLifestealPercent"], ["me"], ["buff", "AbilityDuration", "BonusFireRate", "BulletLifestealPercent"]),
  citadel_ability_tengu_stone_form: self(["self", "void", "AbilityDuration"], ["run", k => k.sim.effect(k.me, { src: k.a.cls, by: k.me, key: "regen", dur: k.v("AbilityDuration"), hot: k.me.S.hp * k.v("MaxHealthRegen") / 100 })], ["wait", 0.8], ["near", "Radius"], ["hit", "Damage"], ["stun", "StunDuration"]),
  citadel_ability_tengu_airlift: enemy(["self", "airborne", 2], ["wait", 2], ["blink"], ["around", "OnLandDamageRadius"], ["hit", "ExplodeDamage"], ["silence", "SilenceDuration"], ["slow", "SlowPercent", "DebuffDuration"]),
  // Kelvin
  ability_ice_grenade: enemy(["wait", 0.5], ["around", "Radius"], ["hit", "Damage"], ["slow", "SlowPercent", "SlowDuration"], ["allies", "Radius"], ["heal", "HealAmount"]),
  ability_icepath: self(["buff", "AbilityDuration", "SlowResistancePercent", "BonusSpirit", "MoveSpeedBonus"]),
  ability_icebeam: enemy(["channel", "AbilityDuration"], ["dot", "DPS", "AbilityDuration"], ["debuff", "AbilityDuration", "MaxSlowPercent", "MaxFireRateSlowPercent", "MaxGroundDashReductionPercent"]),
  ability_ice_dome: ally(["allies", "Radius"], ["regen", "BonusHealthRegen", "AbilityDuration"], ["near", "Radius"], ["slow", "SlowPercent", "AbilityDuration"], ["debuff", "AbilityDuration", "FireRateSlow"], ["run", k => { if (k.v("PurgeOnCast")) k.sim.purge(k.me); }]),
  // Lady Geist
  ability_blood_bomb: enemy(["run", k => k.sim.damage(k.me, k.me, k.v("Damage") * k.v("SelfDamagePct") / 100, "spirit", { src: k.a.cls, nonlethal: true })], ["wait", "ArmingDuration"], ["around", "Radius"], ["hit", "Damage"], ["fieldpct", "BloodSpillDPSPercent", "BloodSpillDuration"]),
  ability_life_drain: use({ on: "enemy", leech: "LifeDrainHealthMult" }, ["dot", "LifeDrainPerSecond", "AbilityDuration"]),
  ability_blood_shards: enemy(["run", k => k.sim.damage(k.me, k.me, k.me.hp * k.v("SelfDamagePct") / 100, "spirit", { src: k.a.cls, nonlethal: true })], ["hit", "HealthToDamage"], ["amp", "VulnerabilityPerStack", "DebuffDuration", "MaxStacks"], ["slow", 12, "SlowDuration"]),
  ability_health_swap: enemy(["run", (k, foes) => {
    const [to] = foes, me = k.me; if (!to) return;
    const mine = me.hp / me.S.hp, theirs = to.hp / to.S.hp;
    if (theirs <= mine) return;
    const lose = to.hp - to.S.hp * Math.max(mine, k.v("EnemyMinHealthPct") / 100);
    if (lose > 0) k.sim.damage(me, to, lose, "pure", { src: k.a.cls, ability: k.slot, ult: true });
    k.sim.heal(me, me, me.S.hp * Math.max(theirs, k.v("MinHealthTakenPct") / 100) - me.hp, { src: k.a.cls });
  }], ["slow", "EnemySlowPct", 1], ["silence", "SilenceDuration"], ["buff", "SelfBuffDuration", "TechResist", "BonusFireRate", "BonusSpirit"]),
  // Lash
  citadel_ability_lash_down_strike: aoe("Radius", ["run", (k, foes) => { const high = k.me.has("airborne") ? 8 : 0; for (const f of foes) pay(k, f, k.v("StompDamage") + high * k.v("StompDamagePerMeterPrimary")); }], ["slow", "EnemySlowPct", "SlowDuration"]),
  citadel_ability_lash: self(["self", "airborne", 1], ["blink", "AbilityCastRange"], ["buff", "WeaponDamageBonusDuration", "WeaponDamageBonus"]),
  ability_lash_flog: use({ on: "enemy", leech: "HealPctVsHeroes" }, ["hit", "Damage"], ["slow", "EnemySlowPct", "EnemySlowDuration"], ["debuff", "EnemySlowDuration", "FireRateSlow"]),
  citadel_ability_lash_ultimate: aoe("AbilityCastRange", ["self", "airborne", 2.3], ["wait", 0.7], ["lift", 1.6], ["wait", 1.6], ["hit", "ImpactDamage"], ["slow", "SlowPercent", "SlowDuration"], ["stun", "StunDuration"]),
  // McGinnis
  citadel_ability_shieldedsentry: enemy(["field", "TurretDPS", 8]),
  citadel_ability_mobile_resupply: self(["allies", "HealRadius"], ["regen", "ExternalBonusHealthRegen", "AbilityDuration"], ["buff", "AbilityDuration", "SpiritResist"], ["run", (k, foes, friends) => { const p = k.v("MaxHealthRegenPct"); if (p) for (const f of friends) k.sim.effect(f, { src: k.a.cls, by: k.me, key: "pct", dur: k.v("AbilityDuration"), hot: f.S.hp * p / 100 }); }]),
  citadel_ability_fissure_wall: enemy(["wait", 0.8], ["around", "WallImpactRange"], ["hit", "Damage"], ["slow", "SlowPercent", "SlowDuration"]),
  citadel_ability_rocket_barrage: enemy(["channel", 0.1], ["run", k => {
    const to = k.to, n = k.v("GrenadesPerSecond") * k.v("AbilityDuration");
    for (let i = 0; i < n; i++) k.sim.after(0.5 + i / k.v("GrenadesPerSecond"), () => { if (to?.alive) for (const f of k.sim.near(to, k.v("ExplosionRadius"), k.sim.enemiesOf(k.me))) pay(k, f, k.v("DamagePerRocket"), { dot: true }); });
  }], ["debuff", "AbilityDuration", "MoveSlowPercent", "EnemyDashSlowPercent"]),
  // Mina
  ability_vampirebat_steallife: enemy(["hit", "Damage"], ["pct", "MissingHealthDamagePercentage", "missing"]),
  ability_vampirebat_batblink: self(["self", "void", "AbilityDuration"], ["blink", "AbilityCastRange"], ["buff", "BuffDuration", "BonusBullets", "BonusFireRate"]),
  ability_vampirebat_lovebites: passive({
    hit(k, shot) {
      pay(k, k.to, k.v("MagicDamagePerBullet"), { dot: true });
      const row = k.mem[k.to.id] ||= { v: 0, ready: 0 };
      if (row.ready > k.sim.time) return;
      row.v += k.v("BuildUpPerShot") * k.me.S.shotEvery * (shot.crit ? k.v("BuildUpHeadshotBonus") : 1);
      if (row.v < 100) return;
      row.v = 0; row.ready = k.sim.time + k.v("PerTargetCooldown");
      pay(k, k.to, k.v("BonusDamage"));
      k.sim.effect(k.to, { src: k.a.cls, by: k.me, bad: true, key: "slow", dur: k.v("SlowDuration"), mods: { slow: k.v("SlowPercent") / 100 } });
    },
  }),
  ability_vampirebat_batswarm: enemy(["silence", "DebuffDuration"], ["run", k => {
    const to = k.to, n = k.v("BatCount"), step = 0.25, bats = k.v("BatPerSecond") * step;
    for (let i = 0; i * bats < n; i++) k.sim.after(0.4 + i * step, () => { if (to?.alive) { pay(k, to, k.v("Damage") * bats, { dot: true }); k.sim.effect(to, { src: k.a.cls, by: k.me, bad: true, status: "silence", key: "silence", dur: k.v("DebuffDuration"), ult: true }); } });
  }]),
  // Mirage
  mirage_fire_beetles: use({ on: "enemy", leech: 100 }, ["dot", "DPS", "StealDuration"], ["debuff", "StealDuration", "OutgoingDamagePenaltyPercent"]),
  mirage_tornado: enemy(["blink", "AbilityCastRange"], ["wait", 0.3], ["around", "Radius"], ["hit", "Damage"], ["lift", "EnemyLiftDuration"], ["slow", "SlowPercent", "SlowDuration"], ["buff", "WhirlwindDuration", "WhirlwindEvasionChance"]),
  mirage_sand_phantom: use({
    hit(k) {
      const rows = k.mem.marks ||= new Map(), row = rows.get(k.to) || { n: 0 };
      if (every(k, "cd" + k.to.id, k.v("ProcCooldown"))) { row.n = Math.min(k.v("MaxStacks"), row.n + 1); row.until = k.sim.time + k.v("VictimStackDuration"); rows.set(k.to, row); k.sim.effect(k.to, { src: k.a.cls, by: k.me, bad: true, key: "mark", dur: k.v("VictimStackDuration"), max: k.v("MaxStacks") }); }
    },
    tick(k) { for (const [to, row] of k.mem.marks || []) if (row.until <= k.sim.time) { k.mem.marks.delete(to); djinn(k, to, row.n); } },
  }, ["run", k => { for (const [to, row] of k.mem.marks || []) djinn(k, to, row.n); k.mem.marks?.clear(); }]),
  mirage_teleport: self(["channel", 2], ["wait", 2], ["blink"], ["barrier", "CombatBarrier", 10], ["buff", 8, "BonusFireRate", "BonusMoveSpeed"]),
  // Mo & Krill
  ability_intimidate: aoe("Radius", ["hit", "Damage"], ["run", (k, foes) => { for (const f of foes) k.sim.heal(k.me, k.me, k.v("Damage") * k.v("DamageHealMult") * (1 - f.S.sres), { src: k.a.cls }); }]),
  ability_burrow: enemy(["buff", 1.5, "TechResist", "BulletResist", "BonusMoveSpeed"], ["self", "busy", 1.5], ["wait", 1.5], ["blink"], ["around", "Radius"], ["lift", 0.4], ["field", "DPS", "SpinDuration"], ["slow", "SpinSlowPercent", "SpinDuration"]),
  ability_throw_sand: enemy(["hit", "Damage"], ["disarm", "AbilityDuration"], ["slow", "SlowPercent", "AbilityDuration"]),
  ability_ult_combo: enemy(["blink"], ["channel", "AbilityChannelTime"], ["stun", "AbilityChannelTime"], ["dot", "DPS", "AbilityChannelTime"], ["buff", "AbilityChannelTime", "BulletResist"]),
  // Nurse Harrow
  ability_nurse_leech_therapy: use({ on: "enemy", leech: 100 }, ["around", "Radius"], ["dot", "DPS", "AbilityDuration"]),
  ability_nurse_adrenaline_rush: ally(["buff", "AbilityDuration", "HealingEffectivenessPercent", "HealAmpRegenPercent"], ["run", (k, foes, friends) => { for (const f of friends) k.sim.effect(f, { src: k.a.cls, by: k.me, key: "rush", dur: k.v("AbilityDuration"), mods: { fr: k.v("RushTimeScaleBonusPercent") / 100, speedPct: k.v("RushTimeScaleBonusPercent") / 100 } }); }]),
  ability_nurse_healing_needles: ally(["wait", 1.3], ["regen", "HealRegen", 5]),
  ability_nurse_fear: enemy(["channel", "AbilityChannelTime"], ["dot", "DPS", "AbilityChannelTime"], ["slow", "SlowPercent", "AbilityChannelTime"], ["debuff", "AbilityChannelTime", "FireRateSlow"], ["wait", "AbilityChannelTime"], ["fear", "DebuffDuration"]),
  // Paige
  ability_bookworm_dragonfire: enemy(["wait", "StartupDelay"], ["around", "Radius"], ["hit", "Damage"], ["field", "DPS", "GroundFlameDuration"]),
  ability_bookworm_knightbarrier: ally(["barrier", "CombatBarrier", "AbilityDuration"], ["buff", "AbilityDuration", "BaseAttackDamagePercent", "BonusFireRate"]),
  ability_bookworm_aoemagic: enemy(["around", "Radius"], ["slow", "SlowPercent", "DetonationDelay"], ["wait", "DetonationDelay"], ["hit", "Damage"], ["immobilize", "ImmobilizeDuration"], ["debuff", "DebuffDuration", "TechArmorDamageReduction"]),
  ability_bookworm_knightcharge: enemy(["wait", 0.7], ["hit", "Damage"], ["stun", "StunDuration"], ["allies", 1000], ["heal", "HealAmount"]),
  // Paradox
  citadel_ability_chrono_pulse_grenade: enemy(["wait", 0.5], ["around", "Radius"], ["run", (k, foes) => {
    const n = 4, step = k.v("AbilityDuration") / n;
    for (let i = 0; i < n; i++) k.sim.after(i * step, () => { for (const f of foes) { pay(k, f, k.v("PulseDamage")); k.sim.effect(f, { src: k.a.cls, by: k.me, bad: true, key: "amp", dur: k.v("DebuffDuration"), amp: k.v("DamageAmplificationPerStack") / 100, max: n }); } });
  }], ["slow", "SlowPercent", "AbilityDuration"]),
  citadel_ability_chrono_time_wall: enemy(["slow", "MovementSlowPct", "AuraEffectDuration"], ["run", (k, foes, friends) => { for (const f of friends) k.sim.effect(k.me, { src: k.a.cls, by: k.me, key: "wall", dur: k.v("AbilityDuration"), mods: { wp: k.v("FriendlyBulletDamageBonus") / 100 } }); }]),
  citadel_ability_chrono_kinetic_carbine: enemy(["wait", 1.2], ["hit", "MaxBonusBulletDamage"], ["stun", "MaxSlowDuration"]),
  citadel_ability_chrono_swap: enemy(["hit", "SwapDamage"], ["run", (k, foes) => { const [f] = foes; if (f) { [k.me.x, f.x] = [f.x, k.me.x]; [k.me.y, f.y] = [f.y, k.me.y]; } }], ["pct", "MaxHealthDamage", "max"], ["barrier", "CombatBarrier", "BarrierDuration"]),
  // Pocket
  synth_barrage: enemy(["around", "Radius"], ["hit", "DamagePerProjectile"], ["wait", 0.35], ["hit", "DamagePerProjectile"], ["wait", 0.35], ["hit", "DamagePerProjectile"], ["wait", 0.35], ["hit", "DamagePerProjectile"], ["slow", "MoveSlowPercent", "SlowDuration"], ["amp", "AmpPercentPerStack", "AmpDuration", 4, 4]),
  synth_plasma_flux: enemy(["around", "Radius"], ["wait", 0.5], ["hit", "Damage"], ["blink"], ["buff", "WeaponDamageBonusDuration", "WeaponDamageBonus"]),
  synth_pulse: self(["self", "void", "AbilityChannelTime"], ["wait", "AbilityChannelTime"], ["near", "Radius"], ["hit", "Damage"], ["debuff", "DebuffDuration", "FireRateSlow", "MoveSlowPercent"]),
  synth_affliction: aoe("Radius", ["run", (k, foes) => { for (const f of foes) k.sim.effect(f, { src: k.a.cls, by: k.me, bad: true, key: "dot", dur: k.v("DebuffDuration"), dot: { dps: k.v("DPS"), type: "spirit", nonlethal: true, quiet: true, ability: k.slot } }); }]),
  // Rat King
  ability_ratking_scrap_grenade: enemy(["wait", 0.6], ["around", "ShrapnelSphereRadius"], ["slow", "SlowPercent", "SlowDuration"], ["hitw", "DamagePerShrapnel"], ["wait", 0.4], ["hitw", "DamagePerShrapnel"], ["wait", 0.4], ["hitw", "DamagePerShrapnel"]),
  ability_ratking_ratnibble: enemy(["around", "Radius"], ["dot", "DamagePerBite", "AbilityDuration"], ["dot", "DamagePerBite", "AbilityDuration"], ["debuff", "DebuffDuration", "ArmorReductionPerBite"]),
  ability_ratking_ratarmor: self(["run", k => k.sim.addBarrier(k.me, k.me.S.hp * k.v("MaxHealthPct") / 100, k.v("AbilityDuration"), k.a.cls, k.me)]),
  ability_ratking_standard_bearer: self(["allies", "Radius"], ["buff", "AbilityDuration", "AllyDamageReduction", "BonusMoveSpeed"], ["near", "Radius"], ["hitw", "Damage"], ["debuff", 3, "SlowPercent", "DashSlowPercent"]),
  // Rem
  ability_familiar_ability02: enemy(["hit", "Damage"], ["debuff", "EffectDuration", "FadingSlowPercent", "FireRateSlow"], ["run", k => { for (const a of k.me.abilities) if (a !== k.a && a.ready > k.sim.time) a.ready = Math.max(k.sim.time, a.ready - k.v("CDReduceOnPillowHit")); }]),
  ability_familiar_attach: ally(["run", (k, foes, friends) => { for (const f of new Set([k.me, ...friends])) { k.sim.heal(k.me, f, (f.S.hp - f.hp) * k.v("MissingHealthBurstPct") / 100, { src: k.a.cls }); k.sim.effect(f, { src: k.a.cls, by: k.me, key: "regen", dur: k.v("AbilityDuration"), hot: k.v("HealingPerSecond") }); } }], ["buff", "AbilityDuration", "BonusSpiritPower"]),
  ability_familiar_helpinghands: ally(["buff", 15, "TechArmorGain"], ["regen", "InfestHeal", "PlayerInfestDuration"]),
  ability_familiar_ability01: aoe("AbilityCastRange", ["channel", "AbilityChannelTime"], ["debuff", "AbilityChannelTime", "MoveSpeedAndDashSlowPct"], ["movesilence", "AbilityChannelTime"], ["wait", "AbilityChannelTime"], ["sleep", "SleepDuration"], ["wait", "SleepDuration"], ["hit", "AwakeDamage"]),
  // Seven
  citadel_ability_lightning_ball: enemy(["wait", 0.5], ["around", "ShockRadius"], ["field", "DPS", 2.5], ["slow", "SlowPercent", 2.5]),
  citadel_ability_static_charge: enemy(["wait", "ShockDelay"], ["around", "ShockRadius"], ["hit", "Damage"], ["stun", "StunDuration"]),
  ability_power_surge: self(["buff", "AbilityDuration", "BonusMoveSpeed"], ["run", k => k.sim.effect(k.me, {
    src: k.a.cls, by: k.me, key: "surge", dur: k.v("AbilityDuration"),
    onHit: to => {
      if (!every(k, "chain", 0.2)) return;
      pay(k, to, k.v("DamagePerChain"));
      for (const f of k.sim.near(to, k.v("ChainRadius"), k.sim.enemiesOf(k.me)).filter(u => u !== to).slice(0, k.v("ChainCount"))) { k.sim.note("beam", { src: k.a.cls, at: to.id, to: f.id }); pay(k, f, k.v("BonusPerChain")); }
      if (k.v("TechResistDebuff")) k.sim.effect(to, { src: k.a.cls, by: k.me, bad: true, key: "shred", dur: k.v("DebuffDuration"), mods: { sshred: Math.abs(k.v("TechResistDebuff")) / 100 } });
    },
  })]),
  citadel_ability_storm_cloud: aoe("Radius", ["self", "airborne", "AbilityChannelTime"], ["channel", "AbilityChannelTime"], ["dot", "DPS", "AbilityChannelTime"], ["buff", "AbilityChannelTime", "BulletResistOnActive"]),
  // Shiv
  citadel_ability_shiv_dagger: enemy(["run", (k, foes) => { for (const f of foes) k.sim.effect(f, { src: k.a.cls, by: k.me, bad: true, key: "dot", dur: k.v("BleedDuration"), max: 10, dot: { dps: k.v("BleedDPSPerStack"), type: "spirit", ability: k.slot } }); }], ["slow", "MovementSlow", 1.5]),
  citadel_ability_shiv_dash: use({ on: "enemy", range: "DashRange" }, ["blink"], ["hit", "ImpactDamage"], ["run", (k, foes) => { for (const f of foes) k.sim.effect(f, { src: k.a.cls, by: k.me, bad: true, key: "shred", dur: k.v("DebuffDuration"), max: 10, mods: { sshred: Math.abs(k.v("TechArmorDamageReduction")) / 100 } }); }]),
  citadel_ability_shiv_defer_damage: use({
    guard(k, { hit }) { const part = hit.amount * k.v("DamagePctDeferred") / 100; k.mem.pool = (k.mem.pool || 0) + part; hit.amount -= part; },
    tick(k, dt) { const part = Math.min(k.mem.pool || 0, Math.max(k.mem.pool / k.v("DeferredDamageDuration"), 1) * dt); if (part > 0) { k.mem.pool -= part; k.me.hp = Math.max(1, k.me.hp - part); } },
  }, ["run", k => { k.mem.pool = (k.mem.pool || 0) * (1 - k.v("DeferClearPct") / 100); }]),
  citadel_ability_shiv_killing_blow: enemy(["blink"], ["run", (k, foes) => { for (const f of foes) { const kills = f.hp <= f.S.hp * k.v("EnemyHealthPercent") / 100; pay(k, f, kills ? f.hp + f.barrier() + 1 : k.v("Damage"), kills ? { type: "pure", execute: true } : {}); } }]),
  // Silver
  ability_werewolf_unloadgun: use({ on: "enemy", range: null }, ["ammo", 1], ["run", (k, foes) => { for (let i = 0; i < k.v("MaxShots"); i++) k.sim.after(i * 0.15, () => { for (const f of foes) pay(k, f, k.v("Damage") + f.hp * k.v("CurrentHealthDamagePercentage") / 100, { type: "bullet" }); }); }]),
  ability_werewolf_kickflip: enemy(["blink"], ["wait", 0.3], ["hitm", 30], ["hit", "BonusDamage"], ["stun", "SlowDuration"]),
  ability_werewolf_netshot: enemy(["hit", "Damage"], ["slow", "SlowPercent", "DebuffDuration"], ["movesilence", "DebuffDuration"], ["nostamina", "DebuffDuration"]),
  ability_werewolf_transformation: self(["buff", "AbilityDuration", "BonusHealth", "BonusMoveSpeed", "BonusFireRate", "TechResist", "BulletResist", "HeadshotResist"]),
  // Sinclair
  ability_magician_magicbolt: enemy(["wait", 0.6], ["around", "Radius"], ["hit", "MaxDamage"], ["debuff", "DebuffDuration", "FireRateSlow"]),
  ability_magician_cloneturret: self(["bullets", "Damage", "AbilityDuration"], ["buff", "AbilityDuration", "BonusFireRate"]),
  ability_magician_animalhexarea: enemy(["around", "Radius"], ["wait", "DetonationDelay"], ["curse", "HexDuration"], ["amp", "DamageAmpPercentage", "HexDuration"]),
  ability_magician_copyult: MISSING,
  // Solomon
  ability_chessmaster_throwbishop: enemy(["hit", "ImpactDamage"], ["debuff", "SlowDuration", "FadingSlowPercent"], ["wait", 0.5], ["around", "Radius"], ["dot", "DPS", 3]),
  ability_chessmaster_knightbuff: ally(["barrier", "CombatBarrier", "BuffDuration"], ["buff", "BuffDuration", "Stamina"]),
  ability_chessmaster_forkpiece: enemy(["wait", 0.4], ["hit", "Damage"], ["immobilize", "ImmobilizeDuration"], ["pct", "CurrentHealthPercent", "cur"], ["debuff", "DebuffDuration", "FireRateSlow"]),
  ability_chessmaster_queen: enemy(["hit", "Damage"], ["stun", "StunDuration"], ["dot", "DPS", 3], ["slow", "SlowPercent", "SlowDuration"]),
  // The Doorman
  ability_doorman_bomb: enemy(["hit", "ImpactDamage"], ["wait", 1], ["around", "Radius"], ["hit", "ExplosionDamage"], ["slow", "SlowPercent", "AbilityDuration"]),
  ability_doorman_doorway: self(["blink", "AbilityCastRange"], ["barrier", "CombatBarrier", "BarrierDuration"]),
  ability_doorman_luggage_cart: enemy(["hit", "CartDamage"], ["lift", 0.6], ["stun", "StunDuration"], ["hit", "WallImpactDamage"]),
  ability_doorman_hotel: enemy(["hit", "Damage"], ["stun", "AbilityDuration"], ["give", "none", 0], ["wait", "AbilityDuration"], ["hit", "LateCheckoutDamage"]),
  // Venator
  ability_priest_flashbang: enemy(["wait", 0.6], ["around", "Radius"], ["hitw", "Damage"], ["dotw", "DPS", "BurnDuration"], ["debuff", "BurnDuration", "HealAmpRegenPenaltyPercent", "HealAmpReceivePenaltyPercent"]),
  ability_priest_knockback: enemy(["hitw", "Damage"], ["run", (k, foes) => { for (const f of foes) k.sim.walk(f, k.me, -4); }]),
  ability_priest_beartrap: enemy(["wait", 0.8], ["hit", "Damage"], ["immobilize", "ImmobilizeDuration"], ["amp", "IncomingDamagePercentFromCaster", "RevealDuration"]),
  ability_priest_weaponswap: enemy(["wait", 0.6], ["hitw", "Damage"], ["wait", 1], ["hitw", "Damage"], ["wait", 1], ["hitw", "Damage"], ["run", (k, foes) => { for (const f of foes) { pay(k, f, k.v("BonusDamage"), { type: "pure" }); if (f.alive && f.hp <= f.S.hp * k.v("ExecuteThreshold") / 100) pay(k, f, f.hp + f.barrier() + 1, { type: "pure", execute: true }); } }]),
  // Victor
  ability_frank_shocktarget2: enemy(["hit", "Damage"], ["slow", "SlowPercent", "SlowDuration"], ["healpct", "MissingHealthPercentHeal"]),
  ability_frank_selfzap: self(["selfhurt", "CurrentHealthPercentDamage"], ["buff", "AbilityDuration", "StatusResistancePercent", "BonusMoveSpeed"], ["run", k => k.sim.effect(k.me, { src: k.a.cls, by: k.me, key: "regen", dur: k.v("AbilityDuration"), hot: k.v("TotalHealthRegen") / k.v("AbilityDuration") })]),
  ability_frank_painaura: aoe("Radius", ["run", (k, foes) => { const dur = k.v("AbilityDuration"), max = k.v("MaxDPS"); for (const f of foes) k.sim.effect(f, { src: k.a.cls, by: k.me, bad: true, key: "dot", dur, channel: true, dot: { dps: t => max * Math.min(1, 0.2 + t / dur), type: "spirit", ability: k.slot } }); k.sim.effect(k.me, { src: k.a.cls, by: k.me, key: "self", dur, dot: { dps: k.v("SelfDPS"), type: "spirit", nonlethal: true, quiet: true } }); }], ["debuff", "AbilityDuration", "SlowPercent", "EnemyDashSlowPercent", "IncomingDamagePercent"]),
  ability_frank_revive: MISSING,
  // Vindicta
  citadel_ability_hornet_chain: enemy(["around", "CaptureRadius"], ["hit", "Damage"], ["slow", "SlowPercent", "ChainDuration"], ["movesilence", "ChainDuration"]),
  citadel_ability_hornet_leap: self(["self", "airborne", "AbilityDuration"], ["bullets", "MagicDamagePerBullet", "AbilityDuration"], ["buff", "AbilityDuration", "BonusClipSizePercent"]),
  citadel_ability_hornet_sting: enemy(["hit", "ImpactDamage"], ["dotpct", "DotHealthPercent", "DebuffDuration"], ["debuff", "DebuffDuration", "BulletResistReduction", "TechArmorDamageReduction", "HealAmpReceivePenaltyPercent", "HealAmpRegenPenaltyPercent"]),
  citadel_ability_hornet_snipe: enemy(["wait", 1], ["run", (k, foes) => { for (const f of foes) { const weak = f.hp < f.S.hp * k.v("LowHealthEnemyThresholdPct") / 100; pay(k, f, k.v("Damage") + (weak ? k.v("LowHealthEnemyDamageBonus") : 0)); } }]),
  // Violet
  ability_artist_homingbrush: enemy(["hit", "Damage"], ["debuff", 3, "FireRateSlow"], ["wait", 0.5], ["hit", "Damage"], ["wait", 0.5], ["hit", "Damage"]),
  ability_artist_rollingprojectile: enemy(["wait", 0.5], ["hit", "MaxDamage"], ["slow", "FadingSlowPercent", "SlowDuration"]),
  ability_artist_tether: enemy(["dot", "DPS", "AbilityChannelTime"], ["wait", "AbilityChannelTime"], ["hit", "Damage"], ["stun", "StunDuration"]),
  ability_artist_bamboogrove: enemy(["around", "GroveRadius"], ["slow", "SlowPercent", "AbilityDuration"], ["allies", "GroveRadius"], ["buff", "AbilityDuration", "TechPower", "AbilityLifestealPercentHero"], ["wait", "AbilityDuration"], ["hit", "Damage"], ["silence", "SilenceDuration"]),
  // Viscous
  viscous_goo_grenade: enemy(["wait", 0.5], ["around", "Radius"], ["hit", "Damage"], ["slow", "SlowPercent", 3]),
  viscous_restorative_goo: ally(["give", "void", "AbilityDuration"], ["regen", "BonusHealthRegen", "AbilityDuration"], ["run", (k, foes, friends) => { if (k.v("PurgeDebuffs")) for (const f of friends) k.sim.purge(f); }]),
  viscous_telepunch: enemy(["wait", 0.3], ["around", "Radius"], ["hitm", "Damage"], ["lift", 0.6], ["debuff", "ImpactDuration", "SlowPercent"]),
  viscous_goo_bowling_ball: enemy(["buff", "AbilityDuration", "TechResist", "BulletResist"], ["self", "busy", 4], ["wait", 0.6], ["blink"], ["hit", "Damage"], ["stun", "StunDuration"], ["wait", 1.6], ["hit", "Damage"], ["stun", "StunDuration"], ["wait", 1.6], ["hit", "Damage"], ["stun", "StunDuration"]),
  // Vyper
  ability_viper_debuffdagger: enemy(["run", (k, foes) => {
    for (const f of foes) {
      const row = k.mem[f.id] ||= { n: 0, until: 0 };
      if (row.until < k.sim.time) row.n = 0;
      pay(k, f, k.v("Damage") + row.n * k.v("DamagePerStack"));
      k.sim.effect(f, { src: k.a.cls, by: k.me, bad: true, key: "slow", dur: k.v("SlowDuration"), mods: { slow: Math.min(0.95, (k.v("SlowPercent") + row.n * k.v("SlowPercentPerStack")) / 100) } });
      row.n = Math.min(k.v("MaxStacks"), row.n + 1); row.until = k.sim.time + k.v("StackDuration");
    }
  }]),
  ability_viper_venom: enemy(["debuff", "VenomDuration", "HealAmpReceivePenaltyPercent", "HealAmpRegenPenaltyPercent"], ["wait", "VenomDuration"], ["run", (k, foes) => { for (const f of foes) { const missing = 1 - f.hp / f.S.hp, full = 1 - k.v("VenomMaxDamageHealthPercentage") / 100; pay(k, f, k.v("VenomMaxDamage") * (0.5 + 0.5 * Math.min(1, missing / full))); } }]),
  ability_viper_snakedash: MISSING,
  ability_viper_petrifybola: enemy(["wait", 0.6], ["run", (k, foes) => { for (const f of foes) pay(k, f, k.v("PetrifyDamage")); }], ["petrify", "PetrifyDuration"], ["around", "Radius"], ["hit", "Damage"], ["slow", "SlowPercent", "SlowDuration"]),
  // Warden
  ability_warden_crowd_control: enemy(["wait", 0.4], ["around", "Radius"], ["hit", "Damage"], ["debuff", "DebuffDuration", "WeaponPowerDebuff", "FireRateSlow"], ["debuff", "SlowDuration", "MoveSpeedSlowPct"]),
  ability_warden_high_alert: self(["barrier", "CombatBarrier", "AbilityDuration"], ["buff", "AbilityDuration", "StatusResistancePercent"], ["run", k => k.sim.effect(k.me, { src: k.a.cls, by: k.me, key: "speed", dur: k.v("AbilityDuration"), mods: { speedPct: k.v("MoveSpeedBonusPct") / 100 } })]),
  ability_warden_lock_down: enemy(["wait", 2], ["hit", "Damage"], ["immobilize", "ImmobilizeDuration"]),
  ability_warden_riot_protocol: use({ leech: "HealthStealPctHero" }, ["buff", "AbilityDuration", "BulletResist", "TechResist"], ["near", "Radius"], ["field", "PulseDPS", "AbilityDuration"]),
  // Wraith
  citadel_ability_card_toss: enemy(["wait", 0.4], ["hit", "Damage"], ["run", (k, foes) => {
    const suit = Math.floor(k.sim.random() * 4), dur = k.v("DiamondResistShredDuration"), shred = Math.abs(k.v("DiamondResistShred")) / 100;
    for (const f of foes) {
      if (suit === 0) pay(k, f, k.v("Damage") * k.v("SpadeDamageBonus") / 100);
      if (suit === 1) k.sim.heal(k.me, k.me, k.v("HeartHeal"), { src: k.a.cls });
      if (suit === 2) k.sim.effect(f, { src: k.a.cls, by: k.me, bad: true, key: "club", dur: k.v("ClubSlowDuration"), mods: { slow: k.v("ClubSlowPercent") / 100 } });
      if (suit === 3) k.sim.effect(f, { src: k.a.cls, by: k.me, bad: true, key: "diamond", dur, max: 5, mods: { bshred: shred, sshred: shred } });
    }
  }]),
  citadel_ability_projectmind: self(["blink", "AbilityCastRange"], ["barrier", "CombatBarrier", "BarrierDuration"]),
  citadel_ability_wraith_rapidfire: self(["buff", "AbilityDuration", "BonusFireRate"], ["bullets", "MagicDamagePerBullet", "AbilityDuration"], ["endless", "UnlimitedAmmo", "AbilityDuration"]),
  citadel_ability_psychic_lift: enemy(["lift", "LiftDuration"], ["wait", "LiftDuration"], ["hit", "Damage"], ["slow", "SlowPercent", 2]),
  // Yamato
  citadel_ability_power_slash: use({ on: "enemy", range: "SlashLength" }, ["channel", 1.4], ["buff", 1.4, "BulletResist"], ["wait", 1.4], ["hit", "FullChargeDamage"], ["slow", "SlowPercent", "SlowDuration"]),
  citadel_ability_flying_strike: enemy(["blink"], ["wait", 0.3], ["run", (k, foes) => { for (const f of foes) pay(k, f, k.me.S.light, { type: "melee" }); }], ["slow", "SlowPercent", "SlowDuration"], ["buff", "BuffDuration", "SpiritBonus"]),
  citadel_ability_healing_slash: aoe("Radius", ["hit", "Damage"], ["debuff", "DebuffDuration", "FireRateSlow"], ["heal", "HealFixedHealth"], ["healpct", "HealMaxHealth"], ["buff", "BuffDuration", "BuffMeleeDamage"]),
  citadel_ability_infinity_slash: self(["purge"], ["self", "deathproof", "AbilityDuration"], ["buff", "AbilityDuration", "BulletResist", "TechResist", "BonusMoveSpeed", "WeaponDamageBonus"], ["run", k => k.sim.effect(k.me, { src: k.a.cls, by: k.me, key: "regen", dur: k.v("AbilityChannelTime"), hot: k.me.S.hp * k.v("MaxHealthRegen") / 100 / k.v("AbilityChannelTime") })]),
};

function djinn(k, to, n) { if (n > 0 && to.alive) pay(k, to, k.v("ProcDamageBase") * k.v("DMarkMultiplierPerStack") ** (n - 1)); }
