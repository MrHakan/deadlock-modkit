// Finds the best set of items for a goal within a budget of souls. There are far too many sets to
// play them all, so the search tries every item on the set it has, fills the budget with what
// promised most, plays that, and goes on from the best one until no exchange of items helps.
//
// It plays nothing itself: search yields lists of sets to be played and is given their worth, so
// that the page can spread them over several workers (best-worker.mjs) and the tests can count them.

import { imbuable, imbueSlot, index } from "./engine.mjs";
import { power } from "./goals.mjs";
import { ACTIVES, SLOTS, components, isActive, souls } from "./shop.mjs";

export const STEP = 400; // souls are counted in steps of this
const ROUNDS = 24, WIDE = 48; // how often the search goes on from a better set, and how many exchanges it plays each time
const SMALL = 0.002; // an item that adds less than this share of the whole is not worth recommending

// dressed is a build that wears a set: an item that imbues goes on the goal's ability where it can.
export function dressed(data, build, goal, items) {
  const ix = index(data), want = /\d$/.test(goal) ? +String(goal).slice(-1) : null, imbue = {};
  for (const c of items) { const i = ix.items.get(c); if (i.imbue) imbue[c] = want !== null && imbuable(data, i, build.hero, want) ? want : imbueSlot(data, i, build.hero, build.imbue?.[c] ?? 0); }
  return { hero: build.hero, level: build.level, tiers: build.tiers, items, imbue };
}

// allowed says whether a set can be carried and paid for.
export function allowed(ix, items, budget) {
  let cost = 0, actives = 0;
  for (const c of items) { const i = ix.items.get(c); cost += souls(i); if (isActive(i)) actives++; }
  return cost <= budget && items.length <= SLOTS && actives <= ACTIVES && !items.some(c => { const parts = components(ix, c); return items.some(o => parts.has(o)); });
}

// pack is the set with the largest sum of gains that fits: a knapsack over souls, slots and active
// items. An item and its own parts may both come out of it; the part is then left out.
function pack(ix, gains, budget) {
  const B = Math.floor(budget / STEP), at = (b, n, a) => (b * (SLOTS + 1) + n) * (ACTIVES + 1) + a, size = at(B, SLOTS, ACTIVES) + 1;
  const best = new Float64Array(size), list = gains.filter(([, g]) => g > 0), took = [];
  for (const [c, g] of list) {
    const i = ix.items.get(c), w = Math.ceil(souls(i) / STEP), act = isActive(i) ? 1 : 0, mark = new Uint8Array(size);
    for (let b = B; b >= w; b--) for (let n = SLOTS; n >= 1; n--) for (let a = ACTIVES; a >= act; a--) {
      const v = best[at(b - w, n - 1, a - act)] + g, k = at(b, n, a);
      if (v > best[k] + 1e-12) { best[k] = v; mark[k] = 1; }
    }
    took.push(mark);
  }
  const out = [];
  for (let k = list.length - 1, b = B, n = SLOTS, a = ACTIVES; k >= 0; k--) if (took[k][at(b, n, a)]) {
    const i = ix.items.get(list[k][0]); out.push(i.cls); b -= Math.ceil(souls(i) / STEP); n--; a -= isActive(i) ? 1 : 0;
  }
  return out.filter(c => !out.some(o => components(ix, o).has(c)));
}

// search yields lists of sets ({ sets, and how far it is before and after them }), takes back what each is worth, and returns
// { items, value, base, parts }: the best set, its worth, that of no items at all, and for each item
// the share of the worth that goes when it alone is left out, the most important one first.
export function* search(data, budget, { start = [] } = {}) {
  const ix = index(data), known = new Map(), key = s => [...s].sort().join();
  const pool = data.items.filter(i => souls(i) && souls(i) <= budget).map(i => i.cls);
  let round = 0;
  const worth = function* (sets) {
    const fresh = [...new Map(sets.filter(s => !known.has(key(s))).map(s => [key(s), s])).values()];
    if (fresh.length) { const got = yield { sets: fresh, done: 1 - 0.82 ** round, then: 1 - 0.82 ** (round + 1) }; fresh.forEach((s, n) => known.set(key(s), got[n])); }
    return sets.map(s => known.get(key(s)));
  };
  const [base] = yield* worth([[]]);
  let now = { items: [], value: base }, useful = pool;
  const better = function* (sets) { // moves to the best of them, if it beats the set there is
    const fit = sets.filter(s => allowed(ix, s, budget)), got = yield* worth(fit);
    const n = got.reduce((m, v, k) => v > got[m] ? k : m, 0);
    if (!fit.length || got[n] <= now.value * (1 + 1e-6) + 1e-9) return false;
    now = { items: fit[n], value: got[n] }; return true;
  };
  if (start.length) yield* better([start]);
  for (; round < ROUNDS; round++) {
    // What each item is worth next to the others: added to them, or missing from them.
    const { items, value } = now, have = new Set(items), log = v => Math.log(Math.max(v, 1e-9)), floor = log(value);
    const others = useful.filter(c => !have.has(c));
    const plus = yield* worth(others.map(c => [...items, c])), minus = yield* worth(items.map(c => items.filter(o => o !== c)));
    const gain = new Map([...others.map((c, n) => [c, value > 0 ? log(plus[n]) - floor : plus[n]]), ...items.map((c, n) => [c, floor - log(minus[n])])]);
    if (round === 1) useful = useful.filter(c => have.has(c) || gain.get(c) > SMALL / 2); // the rest has had two chances
    // Whole sets that the gains speak for, from bold to careful: the careful ones keep more of what is worn.
    const ideas = [0, 0.15, 0.4, 1].map(keep => pack(ix, [...gain].map(([c, g]) => [c, g * (have.has(c) ? 1 + keep : 1)]), budget));
    // And exchanges: one or two items out, one or two in.
    const cheap = [...items].sort((a, b) => gain.get(a) - gain.get(b)), rest = others.filter(c => gain.get(c) > 0).sort((a, b) => gain.get(b) - gain.get(a)).slice(0, 40), swaps = [];
    const outs = [[], ...cheap.map(c => [c]), ...cheap.flatMap((a, n) => cheap.slice(n + 1).map(b => [a, b]))], ins = [...rest.map(c => [c]), ...rest.flatMap((a, n) => rest.slice(n + 1, 20).map(b => [a, b]))];
    for (const o of outs) for (const i of ins) {
      const g = i.reduce((n, c) => n + gain.get(c), 0) - o.reduce((n, c) => n + gain.get(c), 0);
      swaps.push([g, o, i]);
    }
    swaps.sort((a, b) => b[0] - a[0]);
    const tries = [];
    for (const [, o, i] of swaps) { const s = [...items.filter(c => !o.includes(c)), ...i]; if (allowed(ix, s, budget)) tries.push(s); if (tries.length >= WIDE) break; }
    if (!(yield* better([...ideas, ...tries]))) break;
  }
  return { ...yield* lean(now, worth), base };
}

// lean takes the items out that add nothing, and weighs the others one by one.
function* lean(now, worth) {
  for (;;) {
    const { items, value } = now, minus = yield* worth(items.map(c => items.filter(o => o !== c)));
    const parts = items.map((c, n) => ({ cls: c, share: value > 0 ? 1 - minus[n] / value : 0 })).sort((a, b) => b.share - a.share), last = parts.at(-1);
    if (!last || last.share > SMALL) return { items: parts.map(p => p.cls), value, parts };
    now = { items: items.filter(c => c !== last.cls), value: minus[items.indexOf(last.cls)] };
  }
}

// find runs the search for a build and a goal. play is given builds and the seeds to play them
// with, and says what each is worth and, on the way, what share of them is done. The sets are searched with one short fight each; now, what the
// build is worth as it stands, and then, what the best one is, are measured as everywhere else.
// What the build wears already is never traded for less, as long as the budget pays for it (fits).
export async function find(data, build, goal, budget, play, progress = () => {}) {
  const ix = index(data), wears = items => dressed(data, build, goal, items), none = wears([]), fits = allowed(ix, build.items, budget);
  // An ability that does no damage cannot be made best at it: what items set off when it is used is theirs.
  if (/\d$/.test(goal) && !((await play([none], [7]))[0] > 0)) return { items: [], parts: [], value: 0, base: 0, build: none, now: 0, then: 0, fits };
  const run = search(data, budget, { start: build.items.filter(c => souls(ix.items.get(c))) });
  let r = run.next(), far = 0;
  while (!r.done) { const { sets, done, then } = r.value; r = run.next(await play(sets.map(wears), [7], share => progress(far = Math.max(far, done + (then - done) * share * 0.5)))); }
  const best = wears(r.value.items), [now, then] = await play([build, best]);
  if (!fits || then >= now) return { ...r.value, build: best, now, then, fits };
  // One short fight each can tell two close sets apart the wrong way round, and the best place of an item that imbues is not always the goal's own ability.
  const own = lean({ items: build.items, value: now }, function* (sets) { return sets.length ? yield sets : []; });
  let w = own.next();
  while (!w.done) w = own.next(await play(w.value.map(items => ({ ...build, items }))));
  return { ...w.value, base: r.value.base, build: { ...build, items: w.value.items }, now, then: w.value.value, fits };
}

// crew hires workers that play builds side by side: { play, stop }. Where the browser has none, the
// page plays them itself, a little at a time.
export function crew(data, goal) {
  let over = false, workers = [];
  const alone = async (builds, seeds, part) => {
    const out = [];
    for (let until = performance.now() + 30; out.length < builds.length && !over;) {
      out.push(power(data, builds[out.length], goal, seeds));
      if (performance.now() > until) { part?.(out.length / builds.length); await new Promise(go => setTimeout(go, 10)); until = performance.now() + 30; }
    }
    return over ? new Promise(() => {}) : out;
  };
  try {
    const n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)); // one is left for the arena
    for (let i = 0; i < n; i++) { const w = new Worker(new URL("best-worker.mjs", import.meta.url), { type: "module" }); w.postMessage({ data, goal }); workers.push(w); }
  } catch { workers = []; }
  const fire = () => { for (const w of workers) w.terminate(); workers = []; };
  const together = (builds, seeds, part) => new Promise((done, fail) => { // a few builds at a time for whoever is free
    const out = [], size = Math.max(1, Math.ceil(builds.length / workers.length / 4));
    let next = 0, back = 0;
    const give = w => {
      const at = next; if (at >= builds.length) return; next += size;
      w.onmessage = e => { e.data.forEach((v, i) => { out[at + i] = v; }); back += e.data.length; part?.(back / builds.length); if (back === builds.length) done(out); else give(w); };
      w.onerror = fail; w.postMessage({ builds: builds.slice(at, next), seeds });
    };
    for (const w of workers) give(w);
  });
  return {
    async play(builds, seeds, part) {
      if (workers.length) try { return await together(builds, seeds, part); } catch { if (!over) fire(); }
      return alone(builds, seeds, part);
    },
    stop() { over = true; fire(); },
  };
}
