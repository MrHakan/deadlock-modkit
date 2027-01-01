// The buying order: which items of a build to buy first, parts that build into others included, so
// that the hero is as strong as possible on the way there. Souls are counted as the game does: what
// you have spent is what you have earned, and it sets your level and your ability points too.

import { index } from "./engine.mjs";
import { power } from "./goals.mjs";
import { GRADES, components, offer, souls } from "./shop.mjs";

export const levelAt = (data, n) => Math.max(1, data.levels.filter(([at]) => n >= at).length);

// tiersAt are the upgrades that a level's ability points pay for, of those the build has: the goal's
// ability first, then the cheapest ones.
export function tiersAt(data, level, tiers, goal) {
  let left = data.levels[level - 1][2];
  const out = [0, 0, 0, 0], own = String(goal).match(/[0-3]$/)?.[0];
  const list = tiers.flatMap((n, slot) => GRADES.slice(0, n).map((cost, k) => ({ slot, k, cost }))).sort((a, b) => (b.slot == own) - (a.slot == own) || a.cost - b.cost || a.slot - b.slot);
  for (const { slot, k, cost } of list) if (out[slot] === k && cost <= left) { out[slot]++; left -= cost; }
  return out;
}

// replay buys items one after another: [{cls, price, souls: spent when it is bought, used, items}],
// or null where the shop would refuse one. A build from a link can hold more than the slots allow:
// loose buys those items all the same.
export function replay(ix, list, loose = false) {
  let items = [], spent = 0;
  const out = [];
  for (const cls of list) {
    const o = offer(ix, items, cls); if (o.why && !(loose && /slots|actives/.test(o.why))) return null;
    items = o.items; spent += o.price; out.push({ cls, price: o.price, souls: spent, used: o.used, items });
  }
  return out;
}

// wanted are the items of a build that can be ordered: those with a price that go into no other one.
export function wanted(ix, items) {
  const all = items.filter(c => souls(ix.items.get(c)));
  return all.filter(c => !all.some(o => components(ix, o).has(c)));
}

// at is what a hero is with some of the build's items: the level and the upgrades their souls come
// with. A part that imbues goes on the ability that the finished item is on.
function at(data, ix, build, goal, items, spent) {
  const level = levelAt(data, spent), imbue = { ...build.imbue };
  for (const c of build.items) for (const part of components(ix, c)) imbue[part] ??= build.imbue[c] ?? 0;
  return { hero: build.hero, level, tiers: tiersAt(data, level, build.tiers, goal), items, imbue };
}

// bestOrder looks for the order with the most strength over all the souls on the way. Strength is
// how many times stronger the items make the hero than the same hero without any, on a logarithmic
// scale, so that doubling it early counts as much as doubling it late. It yields after each fight it
// plays and returns the items in order. worth can be given for a test.
export function* bestOrder(data, build, goal, { worth = (b, g) => power(data, b, g, [7]), most = 500 } = {}) {
  const ix = index(data), target = wanted(ix, build.items), parts = new Set(target.flatMap(c => [...components(ix, c)]));
  const cost = items => items.reduce((n, c) => n + souls(ix.items.get(c)), 0), bare = new Map(), known = new Map();
  let played = 0;
  const end = cost(target), least = worth(at(data, ix, build, goal, target, end), goal) * 0.01 || 1;
  function* value(items) {
    const key = [...items].sort().join(); if (!items.length) return 0;
    if (!known.has(key)) {
      const b = at(data, ix, build, goal, items, cost(items));
      if (!bare.has(b.level)) bare.set(b.level, worth({ ...b, items: [] }, goal));
      known.set(key, Math.log((worth(b, goal) + least) / (bare.get(b.level) + least))); played++; yield played;
    }
    return known.get(key);
  }
  // total is the strength of an order, added up over the souls spent until each next item.
  function* total(list) {
    const steps = replay(ix, list); if (!steps) return -Infinity;
    let sum = 0;
    for (let i = 1; i < steps.length; i++) sum += steps[i].price * (yield* value(steps[i - 1].items));
    return sum;
  }
  // First, always what gains the most for its price, an item together with its missing parts.
  let list = [], items = [];
  const left = () => target.filter(c => !items.includes(c));
  while (left().length) {
    let best = null;
    const now = yield* value(items), open = [...parts].filter(c => left().some(t => components(ix, t).has(c)));
    for (const c of [...left(), ...open]) {
      const o = offer(ix, items, c); if (o.why) continue;
      const gain = ((yield* value(o.items)) - now) / Math.max(1, o.price);
      if (!best || gain > best.gain + 1e-9 || (Math.abs(gain - best.gain) <= 1e-9 && o.price < best.price)) best = { c, gain, price: o.price, items: o.items };
    }
    if (!best) return [...list, ...left()]; // more than fits, from a link: in the order it is carried
    list.push(best.c); items = best.items;
  }
  // Then move, drop and add single purchases as long as that helps.
  let score = yield* total(list);
  for (let again = true; again && played < most;) {
    again = false;
    const tries = function* () {
      for (const far of [1, 2, 3, 5, 8]) for (let i = 0; i < list.length; i++) for (const j of [i - far, i + far]) if (j >= 0 && j < list.length) { const l = [...list], [c] = l.splice(i, 1); l.splice(j, 0, c); yield l; }
      for (const c of parts) if (list.includes(c)) yield list.filter(x => x !== c); else for (let i = 0; i < list.length; i++) yield [...list.slice(0, i), c, ...list.slice(i)];
    };
    for (const l of tries()) {
      if (played >= most) break;
      const s = yield* total(l); if (s > score + 1e-6) { score = s; list = l; again = true; break; }
    }
  }
  // A part that adds nothing by itself is no purchase of its own: the price is the same without it.
  for (const c of [...list]) if (parts.has(c)) { const l = list.filter(x => x !== c); if ((yield* total(l)) >= score - Math.abs(score) * 1e-3) { list = l; score = yield* total(l); } }
  return list;
}

// curve is the strength at every soul on the way through an order: [{souls, level, value, step}], a
// point where anything changes, step being how many items have been bought. With gains, a point where
// one is bought also has was, the strength without it. It yields as it goes.
export function* curve(data, build, goal, list, { gains = false, worth = (b, g) => power(data, b, g, [7, 21]) } = {}) {
  const ix = index(data), steps = replay(ix, list, true) || [], end = steps.at(-1)?.souls || 0, out = [];
  const marks = [...new Set([0, ...steps.map(s => s.souls), ...data.levels.map(([n]) => n).filter(n => n < end)])].sort((a, b) => a - b);
  for (const n of marks) {
    const step = steps.filter(s => s.souls <= n).length, b = at(data, ix, build, goal, step ? steps[step - 1].items : [], n);
    out.push({ souls: n, level: b.level, value: worth(b, goal), step, ...(gains && steps[step - 1]?.souls === n && { was: worth({ ...b, items: steps[step - 2]?.items || [] }, goal) }) }); yield out.length / marks.length;
  }
  return out;
}
export const valueAt = (points, n) => points.findLast(p => p.souls <= n) || points[0];
