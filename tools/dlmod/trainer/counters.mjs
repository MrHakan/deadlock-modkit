// Which items take the most away from a build, and a team of enemies who buy them.
//
// What an item does to you is measured in a fight of its own, with it and without it. Only what it
// takes from your build counts: the damage you deal, what you heal back, and how much of a steady
// stream of damage gets through to you. What the enemies' own guns and items hurt you is given back
// at once, or the strongest item in the shop would be the best counter to everybody. Damage that
// answers yours, such as Return Fire's, is what you bring upon yourself, so that stays.

import { Sim, imbueSlot, index, itemRules } from "./engine.mjs";
import { plain } from "./probe.mjs";
import { offer, souls } from "./shop.mjs";

export const COUNTER_SECONDS = 20;
const ROUND = 20 * COUNTER_SECONDS, DOOM = 12; // the stream alone would kill you in this many seconds
export const WORTH = 0.03; // an item that takes less than this share of a build is no counter to it
const SHORTLIST = 10, TINY = 0.005;

const all = { shoot: true, headshots: 0.25, use: true, cast: [true, true, true, true] };
// bench is the fight a single item is tried in: you with everything you have, and an enemy without
// armor who does what sets items off, but has no abilities that would stop you.
export const bench = (data, build, items = []) => ({ drill: true, units: [
  { id: "me", role: "me", ...build, x: 0, order: all },
  { id: "e1", role: "enemy", hero: plain(data), level: build.level, items, x: 6, order: { shoot: true, use: true } }] });

// against plays a fight and says what your build does in it: damage and healing a second, what share
// of the stream gets through to you, and how much damage it would take to bring you down.
export function against(data, { units, drill = false }, seeds = [7, 21]) {
  const sum = { damage: 0, heal: 0, through: 0, tough: 0 };
  for (const seed of seeds) {
    const sim = new Sim(data, { immortal: true, units }, { quiet: true, seed }), me = sim.unit("me"), foes = sim.units.filter(u => u.team !== me.team), friends = sim.units.filter(u => u.team === me.team && u !== me);
    const pool = me.S.hp, answers = new Map(foes.map(u => [u.id, new Set(u.items.filter(i => itemRules(i)?.hurt).map(i => i.cls))]));
    let damage = 0, sent = 0, came = 0, soaked = 0;
    for (let n = 0; n < ROUND; n++) {
      const from = foes[n % foes.length];
      if (drill && n % 20 === 10) sim.damage(from, me, pool / 40, "spirit", { src: "drill", ability: 0, cast: { hits: new Set() } });
      if (n % 5 === 0) for (const type of ["bullet", "spirit"]) { const hit = pool / DOOM / 8; sent += hit; sim.damage(from, me, hit, type, { src: "stream" }); }
      sim.step();
      for (const e of sim.events.splice(0)) if (e.type === "damage") {
        if (e.from === "me" && e.to !== "me") damage += e.amount - e.absorbed;
        else if (e.to === "me" && e.from !== "me") {
          if (e.src === "stream" || answers.get(e.from)?.has(e.src)) { came += e.amount; soaked += e.absorbed; } else if (me.alive) me.hp = Math.min(me.S.hp, me.hp + e.amount - e.absorbed);
        }
      }
      if (!me.alive) { me.alive = true; me.hp = 0; } // a hit too big to be given back in time
      if (me.hp < me.S.hp / 4) me.hp = me.S.hp * 0.75;
      for (const u of foes) if (u.hp < u.S.hp / 5) u.hp = u.S.hp;
      for (const u of friends) { u.alive = true; if (u.hp < u.S.hp / 4) u.hp = u.S.hp * 0.75; }
    }
    const heal = sim.totals("me").heal, through = Math.max(0.01, came / sent);
    sum.damage += damage / COUNTER_SECONDS; sum.heal += heal / COUNTER_SECONDS; sum.through += through; sum.tough += (pool + heal + soaked) / through;
  }
  for (const k in sum) sum[k] /= seeds.length;
  return sum;
}

// toll is what a build lost between two fights: its damage and healing and the damage it takes, each
// as a share of what it was, and loss, damage and toughness in one number from 0 to 1.
export function toll(was, now) {
  const share = k => was[k] > 0 ? now[k] / was[k] - 1 : 0;
  return { damage: share("damage"), heal: share("heal"), taken: share("through"), loss: 1 - Math.sqrt(Math.max(0, 1 + share("damage")) * Math.max(0, 1 + share("tough"))) };
}

// bite is how much of one of these an item takes: of everything together, of the damage you deal, of
// your healing, or of what protects you.
export const FOCUS = ["loss", "damage", "heal", "taken"];
export const bite = (row, k) => k === "damage" || k === "heal" ? -row[k] : row[k];

// counters tries every item of the shop on an enemy, and lists those that take something from the
// build, the one that takes the most first. play has fights played and gives back what against says of each.
export async function counters(data, build, play, progress = () => {}) {
  const list = data.items.filter(i => souls(i)), [base, ...got] = await play([bench(data, build), ...list.map(i => bench(data, build, [i.cls]))], undefined, progress);
  // Healing counts only where the build has some: everybody has a little regeneration.
  const heals = base.heal * COUNTER_SECONDS > new Sim(data, { units: [{ id: "me", role: "me", ...build }] }).unit("me").S.hp * 0.1;
  return list.map((i, n) => ({ cls: i.cls, ...toll(base, got[n]) })).map(r => heals ? r : { ...r, heal: 0 }).filter(r => Math.max(...FOCUS.map(k => bite(r, k))) >= WORTH).sort((a, b) => b.loss - a.loss);
}

// arm has the enemies of a scene buy counters, one each in turn, up to so many each: always the one
// that takes the most from you as the fight stands by then, so a second enemy does not buy what the
// first one already does to you. units are everybody in the scene, and come back with what they bought.
export async function arm(data, units, list, each, play, progress = () => {}) {
  const ix = index(data), enemies = units.filter(u => u.role === "enemy").map(u => u.id), bought = Object.fromEntries(enemies.map(id => [id, []])), rounds = enemies.length * each;
  let now = units, [value] = await play([{ units }]), done = 0;
  const first = value;
  for (let round = 0; round < each; round++) for (const id of enemies) {
    const u = now.find(x => x.id === id), tries = list.filter(c => !offer(ix, u.items, c).why).slice(0, SHORTLIST).map(c => {
      const { items } = offer(ix, u.items, c), i = ix.items.get(c);
      return [c, now.map(x => x === u ? { ...u, items, imbue: i.imbue ? { ...u.imbue, [c]: imbueSlot(data, i, u.hero) } : u.imbue } : x)];
    });
    const got = await play(tries.map(([, units]) => ({ units })), undefined, share => progress((done + share) / rounds)), losses = got.map(g => toll(value, g).loss), n = losses.indexOf(Math.max(...losses));
    progress(++done / rounds);
    if (n < 0 || losses[n] < TINY) continue;
    bought[id].push(tries[n][0]); now = tries[n][1]; value = got[n];
  }
  return { units: now, bought, was: first, now: value, ...toll(first, value) };
}
