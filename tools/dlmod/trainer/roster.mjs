// Finding a hero in the roster, as the game's own hero select does: type a name, or walk with the arrows.

const fold = s => s.replace(/ı/g, "i").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// called lists the heroes that what was typed may mean, in either language: a word that begins
// with it comes before one that only holds it.
export function called(heroes, typed) {
  const q = fold(typed); if (!q) return [];
  const names = heroes.map(h => h.name.map(n => " " + fold(n))), some = part => heroes.filter((_, i) => names[i].some(n => n.includes(part)));
  const begin = some(" " + q); return begin.length ? begin : some(q);
}

// beside is the card an arrow key leads to from the one at `at`: spots are the cards' corners, row by row.
export function beside(spots, at, key) {
  if (key === "ArrowLeft") return Math.max(0, at - 1);
  if (key === "ArrowRight") return Math.min(spots.length - 1, at + 1);
  const down = key === "ArrowDown", from = spots[at], rows = [...new Set(spots.map(s => s.y))].sort((a, b) => a - b), y = rows[rows.indexOf(from.y) + (down ? 1 : -1)];
  if (y === undefined) return at;
  return spots.reduce((best, s, i) => s.y === y && (best < 0 || Math.abs(s.x - from.x) < Math.abs(spots[best].x - from.x)) ? i : best, -1);
}
