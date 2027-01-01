// Builds that players publish in the game, and how often they are played: deadlock-api keeps both,
// and the page asks it when you open the list. A build there is the game's own: groups of items,
// some of them optional, in the order to buy them, and the order to spend ability points in.

import { ACTIVES, GRADES, SLOTS, isActive, offer, souls } from "./shop.mjs";

export const API = "https://api.deadlock-api.com/v1/", DAYS = 30, MOST = 6;

// popular asks for a hero's most played builds: [{ id, name, matches, wins, updated, groups, points }].
// The time is rounded to the hour, so that everybody who looks asks the same, which the server keeps.
export async function popular(ix, hero, now = Date.now(), ask = fetch) {
  const get = async path => { const r = await ask(API + path, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`deadlock-api answered ${r.status}`); return r.json(); };
  const id = ix.heroes.get(hero).id, since = (Math.floor(now / 36e5) - DAYS * 24) * 3600;
  const played = (await get(`analytics/hero-build-stats?hero_ids=${id}&min_unix_timestamp=${since}`)).sort((a, b) => b.matches - a.matches).slice(0, MOST);
  const found = await Promise.allSettled(played.map(p => get(`builds?hero_id=${id}&build_id=${p.hero_build_id}&only_latest=true`)));
  if (played.length && found.every(f => f.status === "rejected")) throw found[0].reason;
  return played.flatMap((p, n) => { const build = found[n].value?.[0]?.hero_build, b = build && published(ix, hero, build); return b ? [{ ...b, matches: p.matches, wins: p.wins }] : []; });
}

// published reads a build as the game stores it. lost counts the items that the shop no longer has.
// null: nothing in it can be worn.
export function published(ix, hero, build) {
  const items = new Map([...ix.items.values()].map(i => [i.id, i])), kit = ix.heroes.get(hero).abilities.map(c => ix.abilities[c].id);
  let lost = 0;
  const groups = (build.details?.mod_categories || []).map(g => ({ name: g.name || "", optional: !!g.optional, items: (g.mods || []).flatMap(m => {
    const item = items.get(m.ability_id); if (!item) { lost++; return []; }
    const slot = kit.indexOf(m.imbue_target_ability_id);
    return [{ cls: item.cls, slot: item.imbue && slot >= 0 ? slot : null, sell: m.sell_priority || 0 }];
  }) })).filter(g => g.items.length);
  if (!groups.length) return null;
  // Each entry is one click in the game: currency 2 unlocks an ability, 1 buys its next upgrade.
  const points = (build.details.ability_order?.currency_changes || []).filter(c => c.currency_type === 1 && c.delta < 0).map(c => kit.indexOf(c.ability_id)).filter(n => n >= 0);
  return { id: build.hero_build_id, name: build.name.trim(), updated: build.last_updated_timestamp || 0, groups, points, lost };
}

// outfit buys a build as a player would: what is not optional, in its order. When the slots are
// full, room is made the way the game's quick buy does it: what the author marked with the highest
// sell priority goes first. Without a mark it is the cheapest, and only for something dearer.
// It gives { items, imbue, left }, with left the items that are not worn in the end.
export function outfit(ix, build) {
  const must = build.groups.filter(g => !g.optional), list = (must.length ? must : build.groups).flatMap(g => g.items), first = new Map();
  for (const m of list) { const was = first.get(m.cls); first.set(m.cls, was ? { ...was, slot: was.slot ?? m.slot, sell: Math.max(was.sell, m.sell) } : m); }
  const cost = c => souls(ix.items.get(c)), left = [];
  let items = [];
  for (const { cls } of first.values()) {
    let o = offer(ix, items, cls);
    if (o.why === "slots" || o.why === "actives") {
      const out = items.filter(c => (first.get(c).sell || cost(c) < cost(cls)) && (o.why === "slots" || isActive(ix.items.get(c)))).sort((a, b) => first.get(b).sell - first.get(a).sell || cost(a) - cost(b))[0];
      if (!out) { left.push(cls); continue; }
      const room = offer(ix, items.filter(c => c !== out), cls); if (room.why) { left.push(cls); continue; }
      left.push(out); o = room;
    }
    if (!o.why) items = o.items;
  }
  const imbue = {}; for (const c of items) if (first.get(c).slot !== null) imbue[c] = first.get(c).slot;
  return { items, imbue, left };
}

// earned is the lowest level whose souls pay for the items.
export const earned = (levels, price) => { const n = levels.findIndex(([souls]) => souls >= price); return n < 0 ? levels.length : n + 1; };

// upgraded spends a level's ability points in the build's order. Published orders can go on after
// everything is bought; that part buys nothing.
export function upgraded(order, points) {
  const tiers = [0, 0, 0, 0];
  for (const n of order) { const price = GRADES[tiers[n]]; if (!price) continue; if (price > points) break; points -= price; tiers[n]++; }
  return tiers;
}
