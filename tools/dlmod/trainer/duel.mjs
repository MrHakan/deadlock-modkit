// Two builds in the same fights: which of them does better where, and who wins when they meet.
// Everything else stays the same for both: the scene, the other units, the aim and the orders.

import { Sim } from "./engine.mjs";
import { FACE, SCENARIOS, field } from "./scenarios.mjs";
import { person } from "./share.mjs";

export const DUEL_SECONDS = 30;
const SEEDS = [7, 21, 42], MEET_SECONDS = 60, MEET_SEEDS = [7, 21, 42, 63, 84];
// Left out are the scenes that show off one kind of item and measure no build.
export const BOUTS = SCENARIOS.filter(s => !["support", "stealth"].includes(s.id));

// everything is what a build is told to do in a duel: all it can, or its items would count for nothing.
export const everything = (aim = {}) => ({ shoot: true, cast: [true, true, true, true], use: true, ...("headshots" in aim && { headshots: aim.headshots, accuracy: aim.accuracy }) });
const fighter = (id, role, { hero, level, tiers, items, imbue }, aim, x = 0) => person(id, role, hero, structuredClone({ level, tiers, items, imbue, x, order: everything(aim) }));
// opponent is a build as the enemy in front of you.
export const opponent = (build, aim) => fighter("e1", "enemy", build, aim, 8);

// play runs one fight to its end: everybody on the other side dead, yours dead, or time up.
function play(data, setup, seconds, seed) {
  const sim = new Sim(data, setup, { quiet: true, seed }), me = sim.unit("me"), foes = sim.units.filter(u => u.team !== me.team);
  let won = false;
  while (sim.time < seconds - 1e-6 && me.alive && !won) { sim.step(); won = !setup.immortal && foes.every(u => !u.alive); }
  return { won: won && me.alive, died: !me.alive, draw: won && !me.alive, time: sim.time, damage: sim.totals("me").damage, healed: foes.reduce((n, u) => n + sim.totals(u.id).heal, 0) };
}
const mean = (list, k) => list.length ? list.reduce((n, r) => n + r[k], 0) / list.length : 0;
// outcome sums up the runs of one build in one scene. Where enemies heal themselves, what they
// healed back does not count as damage.
function outcome(scene, runs, seconds) {
  const won = runs.filter(r => r.won), died = runs.filter(r => r.died), net = scene.id === "antiheal";
  return { n: runs.length, won: won.length, died: died.length, wonAt: mean(won, "time"), diedAt: mean(died, "time"), dps: Math.max(0, mean(runs, "damage") - (net ? mean(runs, "healed") : 0)) / seconds };
}
// better is 1 when b did better than a, -1 when a did, and 0 when they are as good as each other:
// more fights won, then fewer deaths, then the faster win, then more damage until the end.
export function better(a, b, immortal = false) {
  const more = (x, y, slack) => Math.abs(y - x) <= slack * Math.max(Math.abs(x), Math.abs(y)) ? 0 : Math.sign(y - x);
  if (immortal) return more(a.dps, b.dps, 0.02);
  return Math.sign(b.won - a.won) || Math.sign(a.died - b.died) || (b.won === b.n ? more(b.wonAt, a.wonAt, 0.03) : more(a.dps, b.dps, 0.02));
}

// bouts plays two builds through every scene and then against each other. It yields null after
// each single fight, so that a page can breathe, and a row when one is decided.
export function* bouts(data, a, b, aim = {}) {
  let wins = [0, 0], draws = 0;
  for (const seed of MEET_SEEDS) for (const seat of [0, 1]) { // each has the first move as often as the other
    const pair = seat ? [b, a] : [a, b], r = play(data, { units: [fighter("me", "me", pair[0], aim), opponent(pair[1], aim)] }, MEET_SECONDS, seed);
    if (r.won) wins[seat]++; else if (r.died && !r.draw) wins[1 - seat]++; else draws++;
    yield null;
  }
  yield { id: FACE, wins, draws, n: MEET_SEEDS.length * 2, better: Math.sign(wins[1] - wins[0]) };
  for (const scene of BOUTS) {
    const runs = [[], []];
    for (const seed of SEEDS) for (const side of [0, 1]) { // the other units are of your level in both
      runs[side].push(play(data, { immortal: scene.immortal, units: [fighter("me", "me", [a, b][side], aim), ...field(scene, b.level)] }, DUEL_SECONDS, seed));
      yield null;
    }
    const [x, y] = runs.map(r => outcome(scene, r, DUEL_SECONDS));
    yield { id: scene.id, immortal: !!scene.immortal, a: x, b: y, better: better(x, y, scene.immortal) };
  }
}
