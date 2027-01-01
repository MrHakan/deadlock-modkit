// Ready-made situations. Each gives the other units; yours keeps its hero, level and items.
// Positions are in metres with you at 0, 0.

import { FACE, person } from "./share.mjs";

const enemy = (hero, x, y, order = {}, more = {}) => ({ role: "enemy", hero, x, y, items: [], tiers: [1, 1, 1, 1], order, ...more });
const ally = (hero, x, y, order = {}, more = {}) => ({ role: "ally", hero, x, y, items: [], tiers: [1, 1, 1, 1], order, ...more });
const all = [true, true, true, true];
const up = n => "upgrade_" + n;

export const SCENARIOS = [
  { id: "dummy", name: ["Target practice", "Hedef talimi"], about: ["One enemy who stands still and does nothing. The place to read an item's raw effect.", "Kıpırdamayan, saldırmayan tek düşman. Bir eşyanın yalın etkisini görmek için."],
    immortal: true, order: { shoot: true }, units: [enemy("hero_atlas", 8, 0)] },
  { id: "group", name: ["Three in a group", "Üç kişilik grup"], about: ["Three still enemies side by side, for [ricochet], [chain_lightning] and area abilities.", "Yan yana duran üç düşman; [ricochet], [chain_lightning] ve alan yetenekleri için."],
    immortal: true, order: { shoot: true }, units: [enemy("hero_atlas", 9, 0), enemy("hero_inferno", 11, 3.5), enemy("hero_gigawatt", 11, -3.5)] },
  { id: "duel", name: ["Close duel", "Yakın düello"], about: ["An enemy at close range shoots back and uses everything they have.", "Yakın mesafede ateş eden ve elindeki her şeyi kullanan bir düşman."],
    order: { shoot: true }, units: [enemy("hero_wraith", 7, 0, { shoot: true, headshots: 0.15, cast: [true, false, true, false], use: true })] },
  { id: "range", name: ["Long-range duel", "Uzak mesafe düellosu"], about: ["A sniper 30 m away. Bullet falloff and range items matter here.", "30 m uzakta bir keskin nişancı. Mermi düşüşü ve menzil eşyaları burada önemli."],
    order: { shoot: true }, units: [enemy("hero_hornet", 30, 0, { shoot: true, headshots: 0.3, cast: [false, false, true, true] })] },
  { id: "gun", name: ["Gun carry on you", "Silahçı üstünde"], about: ["A [haze] with weapon items. For [improved_bullet_armor], [metal_skin], [juggernaut] and other answers.", "Silah eşyaları almış bir [haze]. [improved_bullet_armor], [metal_skin], [juggernaut] gibi cevaplar için."],
    order: { shoot: true }, units: [enemy("hero_haze", 9, 0, { shoot: true, headshots: 0.3, cast: [false, false, false, true] }, { items: [up("rapid_rounds"), up("fervor"), up("vampire")], tiers: [1, 1, 3, 2] })] },
  { id: "burst", name: ["Spirit burst on you", "Büyü patlaması"], about: ["Enemies who open with abilities and ultimates. For [tech_purge], [spellbreaker] and barriers.", "Yetenek ve ultiyle açan düşmanlar. [tech_purge], [spellbreaker] ve bariyerler için."],
    order: { shoot: true }, units: [enemy("hero_gigawatt", 9, 1, { cast: all }, { items: [up("improved_spirit"), up("magic_burst"), up("magic_vulnerability")], tiers: [3, 3, 1, 1] }), enemy("hero_inferno", 7, -2, { shoot: true, cast: all }, { tiers: [2, 1, 3, 1] })] },
  { id: "control", name: ["Crowd control", "Kitle kontrolü"], about: ["Sleep, stuns and silences, one after another. For [unstoppable], [reduce_debuff_duration], [auto_cleanse] and [debuff_reducer].", "Art arda uyku, sersemletme ve susturma. [unstoppable], [reduce_debuff_duration], [auto_cleanse] ve [debuff_reducer] için."],
    order: { shoot: true }, units: [enemy("hero_haze", 9, 2, { cast: [true, false, false, false] }), enemy("hero_gigawatt", 8, -2, { shoot: true, cast: [false, true, false, false] }), enemy("hero_astro", 11, 0, { cast: [false, false, false, true], use: true }, { items: [up("targeted_silence"), up("target_stun")] })] },
  { id: "melee", name: ["Melee brawler", "Yakın dövüşçü"], about: ["[atlas] running at you with heavy melee. For [melee_rebuttal], parries and slows.", "Ağır yakın dövüşle üstüne gelen [atlas]. [melee_rebuttal], savuşturma ve yavaşlatmalar için."],
    order: { shoot: true }, units: [enemy("hero_atlas", 10, 0, { melee: "heavy", cast: [true, false, false, false] }, { items: [up("melee_charge"), up("lifestrike_gauntlets")] })] },
  { id: "antiheal", name: ["Against healing", "İyileşen düşman"], about: ["An enemy who heals back what you deal. For [healbane], [toxic_bullets], [inhibitor] and [rupture].", "Verdiğin hasarı geri iyileştiren bir düşman. [healbane], [toxic_bullets], [inhibitor] ve [rupture] için."],
    immortal: true, order: { shoot: true }, units: [enemy("hero_atlas", 7, 0, { shoot: true, cast: [true, false, false, false], use: true }, { items: [up("vampire"), up("health_stealing_magic"), up("surging_power")], tiers: [3, 0, 3, 0] })] },
  { id: "support", name: ["Save a teammate", "Takım arkadaşını kurtar"], about: ["A hurt teammate under fire. For [rescue_beam], [divine_barrier], [health_nova] and [guardian_ward].", "Ateş altında, sağlığı azalmış bir takım arkadaşı. [rescue_beam], [divine_barrier], [health_nova] ve [guardian_ward] için."],
    order: { use: true }, units: [ally("hero_hornet", 6, 3, { shoot: true }, { hpPct: 0.45 }), enemy("hero_wraith", 17, 2, { shoot: true, accuracy: 0.5, target: "ally" }), enemy("hero_inferno", 16, -2, { shoot: true, accuracy: 0.4, target: "ally" })] },
  { id: "team", name: ["Team fight, 3 v 3", "Takım savaşı, 3'e 3"], about: ["Everybody shoots, casts and uses items.", "Herkes ateş eder, yetenek ve eşya kullanır."],
    order: { shoot: true, cast: all, use: true }, units: [ally("hero_dynamo", -2, 4, { shoot: true, cast: [true, false, true, true] }), ally("hero_atlas", 3, -3, { shoot: true, cast: all }), enemy("hero_gigawatt", 14, 0, { shoot: true, cast: all }), enemy("hero_inferno", 12, 4, { shoot: true, cast: all }), enemy("hero_wraith", 13, -4, { shoot: true, cast: all, use: true }, { items: [up("bullet_armor_reduction_aura")] })] },
  { id: "stealth", name: ["Out of sight", "Görünmezlik"], about: ["An enemy walks up to you, and you look through their eyes. Use [cloaking_device_active] or [ability_smoke_bomb].", "Bir düşman sana doğru yürüyor ve onun gözünden bakıyorsun. [cloaking_device_active] ya da [ability_smoke_bomb] kullan."],
    immortal: true, view: "enemy", order: {}, units: [enemy("hero_wraith", 42, 0, { move: "approach" })] },
];

// The scene of a duel in which the two builds fight each other (duel.mjs); it has no units of its own.
export { FACE };
const MEET = { id: FACE, name: ["Against each other", "Birbirine karşı"], order: {}, units: [] };
export const sceneOf = id => SCENARIOS.find(s => s.id === id) || (id === FACE ? MEET : SCENARIOS[0]);

// field gives a scene's other units, ready to stand in a fight.
export function field(scene, level) {
  const count = { ally: 0, enemy: 0 };
  const units = scene.units.map(u => person((u.role === "ally" ? "a" : "e") + ++count[u.role], u.role, u.hero, { ...structuredClone(u), level }));
  for (const u of units) if (u.order.target === "ally") u.order.target = units.find(o => o.role === "ally")?.id || null;
  return units;
}
