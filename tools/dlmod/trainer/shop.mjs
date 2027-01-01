// The shop's rules, as the game has them: twelve slots, four active items, and an item that is built
// from another takes that one's place and costs only the difference.

export const SLOTS = 12, ACTIVES = 4; // nine slots and the three from enemy Walkers; m_nActiveItemSlotCount

export const isActive = item => item.act !== "passive";
export const souls = item => item.cost < 9999 ? item.cost : 0; // Street Brawl's own items have no price

// components are the items one is built from, and what those are built from.
export function components(ix, cls, out = new Set()) {
  for (const c of ix.items.get(cls)?.from || []) if (!out.has(c)) { out.add(c); components(ix, c, out); }
  return out;
}
// usedIn is the carried item that one has gone into, if any.
export const usedIn = (ix, items, cls) => items.find(c => components(ix, c).has(cls));

// offer is what buying an item would do: { why, used, price, items }. why is empty when it can be
// bought, used are the components it takes, and items is what is carried afterwards.
export function offer(ix, items, cls) {
  const item = ix.items.get(cls), parts = components(ix, cls), used = items.filter(c => parts.has(c)), rest = items.filter(c => !parts.has(c));
  const why = items.includes(cls) ? "owned" : usedIn(ix, items, cls) ? "component" : rest.length >= SLOTS ? "slots"
    : isActive(item) && rest.filter(c => isActive(ix.items.get(c))).length >= ACTIVES ? "actives" : "";
  const after = why === "owned" ? items : used.length ? items.map(c => c === used[0] ? cls : c).filter(c => !used.includes(c)) : [...items, cls];
  return { why, used, price: Math.max(0, used.reduce((n, c) => n - souls(ix.items.get(c)), souls(item))), items: after };
}

// invested is a shop section's bonus for the souls spent there, and the step that comes next:
// {bonus, next: [souls, bonus] or null, share: how far it is from the last step to the next}.
export function invested(data, slot, souls) {
  const steps = data.investment[slot], n = steps.findLastIndex(([at]) => souls >= at), next = steps[n + 1] || null, from = n < 0 ? 0 : steps[n][0];
  return { bonus: n < 0 ? 0 : steps[n][1], next, share: next ? (souls - from) / (next[0] - from) : 1 };
}

// The ability points that each of an ability's three upgrades costs, and what a hero has spent on all four.
export const GRADES = [1, 2, 5];
export const pointsSpent = tiers => tiers.reduce((n, tier) => n + GRADES.slice(0, tier).reduce((a, b) => a + b, 0), 0);
