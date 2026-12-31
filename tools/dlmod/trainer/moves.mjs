// Which of the game's animation clips a hero of the installed game plays for what they do. The
// clips' names differ from hero to hero and change with the game, so they are looked up in the
// list of the hero's own clips, the most telling name first.

const WAYS = ["n", "ne", "e", "se", "s", "sw", "w", "nw"]; // clockwise from ahead
const NAMES = {
  idle: ["weapon_stand_idle", "primary_stand_idle", "weapon_idle", "combat_stand_idle", "stand_idle", "out_of_combat_stand_idle", "outofcombat_stand_idle", "out_of_combat_idle", "idle"],
  shoot: ["shoot_idle", "shoot_idle_r", "shoot_idle_right", "shoot_alt_idle", "shoot_brush_right", "idle_shoot", "primary_hip_fire", "weapon_shoot", "shoot_stand_idle", "shoot"],
  light: ["melee_quick_1", "melee_combo_hit_one_start", "melee_01", "melee_hit"],
  heavy: ["melee_hit", "melee_dash", "melee_quick_2", "melee_quick_1"],
  parry: ["parry", "parry_to_idle", "parry_start"],
  reload: ["reload_idle", "reload_stand_idle", "primary_stand_reload", "reload_idle_quick", "reload_quick_idle", "reload_idle_round", "reload"],
  stun: ["knockdown_medium_loop", "stun_medium_loop", "knockdown_large_loop"],
  sleep: ["sleep_idle", "self_sleep", "landing_impact_sleep"],
  lift: ["lift_loop", "lift", "knockdown_in_air_loop", "knockdown_inair_loop"],
  use: ["item_throw", "throw", "generic_cast_start", "ability_generic_cast", "cast_start"],
};
const RUNS = ["weapon_run_", "primary_run_", "run_", "out_of_combat_run_", "outofcombat_run_"];

// Words of an ability's names that say nothing about which one it is.
const DULL = new Set(("ability citadel cast casting casted completed complete channel channeling start the of a and to in set new passive "
  + "modifier projectile generic state hero complete").split(" "));
const words = s => s.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2 && !DULL.has(w));
// Endings of clips that show only a part of an ability, or it done another way.
const PARTS = [[/(^|_)(aim|add|additive|haspath|bodygroup|vis|null|bindpose|ui)(_|$)|bodygroup/, 6], [/_(crouch|in_?air|crossbow|up|down|left|right|back|backward|[nesw]|[ns][ew]|center)(_|$)/, 3], [/(^|_)(idle|run|running|end|exit|outro|loop|close|recover|impact|jump|\w*complete)(_|$)/, 2.5], [/_(start|intro|precast)(_|$)/, 0.5]];

// Clips of what every hero does, never of one ability.
const COMMON = /^(parry|knockdown|turn|landing|land|melee|flinch|death|rope|zipline|mantle|dash|ui|stun|slide|reload)(_|$)/;

// own drops the hero's name that some heroes' clips begin with, such as vampirebat_.
function own(clips) {
  const first = clips.map(c => c.split("_")[0]).sort((a, b) => a.localeCompare(b)), mid = first[first.length >> 1];
  const lead = mid && first.filter(f => f === mid).length > first.length * 0.6 ? mid + "_" : "";
  return new Map(clips.map(c => [lead && c.startsWith(lead) ? c.slice(lead.length) : c, c]));
}

// moves gives the hero's clips by what they show: idle, shoot, light, ..., run by the eight ways
// from ahead clockwise, and cast by slot. hints are the names of each ability; "" is no clip.
export function moves(clips, hints) {
  const have = own(clips), first = list => have.get(list.find(n => have.has(n))) || "", out = {};
  for (const [k, list] of Object.entries(NAMES)) out[k] = first(list);
  const lead = RUNS.find(l => have.has(l + "n"));
  out.run = WAYS.map(w => (lead && (have.get(lead + w) || have.get(lead + "n"))) || "");
  const taken = new Set([...Object.values(NAMES).flat(), ...WAYS.flatMap(w => RUNS.map(l => l + w))]);
  // A word most of the abilities share is the hero's name.
  const spoken = hints.map(names => new Set(names.flatMap(words))), rare = w => spoken.filter(s => s.has(w)).length < 3;
  out.cast = hints.map((names, slot) => {
    const said = [...spoken[slot]].filter(rare), whole = new Set(names.map(n => words(n).join("")));
    let best = "", most = 1;
    for (const [name, clip] of have) {
      if (taken.has(name) || COMMON.test(name)) continue;
      const flat = name.replace(/_/g, "");
      let s = 0;
      for (const w of said) if (flat.includes(w)) s += w.length;
      for (const w of whole) if (w.length > 4 && flat.includes(w)) s += 3;
      if (!s) continue;
      for (const [part, less] of PARTS) if (part.test(name)) s -= less;
      s -= name.length / 100;
      if (s > most) { most = s; best = clip; }
    }
    return best || out.use;
  });
  return out;
}
