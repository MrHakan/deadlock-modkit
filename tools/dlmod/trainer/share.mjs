// A build as a link: the scene, everybody in it with their items and orders, and the item on show,
// written after the # of the address, so no server ever sees or stores it.
//
//   b=1/<scene>.<flags>.<item>.<side of the card>.<whose eyes>/<unit>/<unit>...
//   unit: id.hero.level.tiers.items.orders.health.headshots.accuracy.x.y.target
//
// The unit r1 is no one on the field but the build yours is in a duel with (duel.mjs).
// Names are the game's own class names, not places in a list, so a link outlives game updates.
// Fields at their default are empty and empty ones at the end are left out. What the format means
// must not change: a change that old links cannot bear needs another number than 1.

export const person = (id, role, hero, more = {}) => ({ id, role, hero, level: 20, tiers: [1, 1, 1, 1], items: [], imbue: {}, x: 0, y: 0, hpPct: 1, ...more, order: { shoot: false, headshots: 0.1, accuracy: 1, melee: "", cast: [false, false, false, false], use: false, move: "hold", target: null, parry: false, dash: false, ...(more.order || {}) } });

export const FACE = "face"; // the scene in which the two builds of a duel fight each other
const FACES = ["me", "ally", "enemy", "sees"], MOST_UNITS = 24, FIELD = 100; // metres to each side
const bare = cls => cls.replace(/^(upgrade|hero)_/, "");
const join = fields => fields.join(".").replace(/\.+$/, "");
const hundredths = (v, usual) => { const n = Math.round(v * 100); return n === usual ? "" : n; };

function writeUnit(u) {
  const o = u.order, items = u.items.map(c => bare(c) + (u.imbue[c] !== undefined ? "-" + u.imbue[c] : ""));
  const orders = (o.shoot ? "s" : "") + o.cast.map((on, i) => on ? i + 1 : "").join("") + ({ light: "l", heavy: "h" }[o.melee] || "") + (o.use ? "u" : "") + (o.parry ? "p" : "") + (o.dash ? "d" : "") + ({ approach: "a", retreat: "r" }[o.move] || "");
  return join([u.id, bare(u.hero), u.level, u.tiers.join(""), items.join(","), orders, hundredths(u.hpPct, 100), hundredths(o.headshots, 10), hundredths(o.accuracy, 100), hundredths(u.x, 0), hundredths(u.y, 0), o.target || ""]);
}
export function writeLink(state) {
  const flags = (state.auto ? "a" : "") + (state.immortal ? "i" : "") + (state.item && state.trying === state.item ? "t" : "") + (state.imbueSlot || "");
  const rival = state.rival ? [person("r1", "rival", state.rival.hero, state.rival)] : [], [me, ...others] = state.units;
  return "b=1/" + [join([state.scenario, flags, state.item ? bare(state.item) : "", state.face, state.pov || ""]), ...[me, ...rival, ...others].map(writeUnit)].join("/");
}

// readLink gives back the part of the page's state that a link holds, and how many of its items
// the game no longer has. null: this is no build. Links come from anybody, so nothing is taken
// over that the page could not have written itself.
export function readLink(text, { ix, levels, scenes }) {
  let parts;
  try { parts = decodeURIComponent(text.replace(/^#/, "")).split("/"); } catch { return null; }
  if (parts.shift() !== "b=1" || parts.length < 2) return null;
  const number = (s, usual, low, high) => { const n = s ? Number(s) : NaN; return Number.isFinite(n) ? Math.min(high, Math.max(low, n)) : usual; };
  const [scene, flags = "", shown = "", face, eyes] = parts.shift().split("."), units = [];
  let lost = 0;
  for (const part of parts.slice(0, MOST_UNITS)) {
    const [id, hero, level, tiers = "", items = "", orders = "", hp, head, hit, x, y, target] = part.split("."), role = { m: "me", a: "ally", e: "enemy", r: "rival" }[id[0]];
    if (!(units.length ? /^([ae]\d{1,3}|r1)$/ : /^me$/).test(id) || units.some(u => u.id === id) || !ix.heroes.has("hero_" + hero)) { if (!units.length) return null; continue; }
    const has = k => orders.includes(k), u = person(id, role, "hero_" + hero, {
      level: Math.round(number(level, 20, 1, levels)), tiers: [0, 1, 2, 3].map(i => /[0-3]/.test(tiers[i] || "") ? +tiers[i] : 1),
      hpPct: number(hp, 100, 5, 100) / 100, x: number(x, 0, -FIELD * 100, FIELD * 100) / 100, y: number(y, 0, -FIELD * 100, FIELD * 100) / 100,
      order: { shoot: has("s"), cast: ["1", "2", "3", "4"].map(has), melee: has("h") ? "heavy" : has("l") ? "light" : "", use: has("u"), parry: has("p"), dash: has("d"), move: has("a") ? "approach" : has("r") ? "retreat" : "hold", headshots: number(head, 10, 0, 100) / 100, accuracy: number(hit, 100, 0, 100) / 100, target: target || null },
    });
    for (const one of items ? items.split(",") : []) {
      const [name, slot] = one.split("-"), cls = "upgrade_" + name;
      if (!ix.items.has(cls)) { lost++; continue; }
      if (u.items.includes(cls)) continue;
      u.items.push(cls);
      if (ix.items.get(cls).imbue) u.imbue[cls] = /^[0-3]$/.test(slot) ? +slot : 0;
    }
    units.push(u);
  }
  if (!units.length) return null;
  const other = units.findIndex(u => u.role === "rival"), [r] = other < 0 ? [] : units.splice(other, 1);
  const rival = r ? { hero: r.hero, level: r.level, tiers: r.tiers, items: r.items, imbue: r.imbue } : null;
  const there = id => units.some(u => u.id === id) ? id : null;
  for (const u of units) u.order.target = there(u.order.target);
  const item = ix.items.has("upgrade_" + shown) ? "upgrade_" + shown : null;
  return { lost, state: {
    scenario: scenes.includes(scene) || (scene === FACE && rival) ? scene : scenes[0], auto: flags.includes("a"), immortal: flags.includes("i"), imbueSlot: +(flags.match(/[1-3]/)?.[0] || 0),
    item, trying: item && flags.includes("t") && units[0].items.includes(item) ? item : null, face: FACES.includes(face) ? face : "me", pov: there(eyes), selected: "me", units, rival,
  } };
}
