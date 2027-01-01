// What a build is worth: one number for how well a set of items serves a goal, higher is better.
// The buying order and everything else that weighs whole builds against each other asks here, so
// that they agree.

import { Sim } from "./engine.mjs";
import { against } from "./counters.mjs";
import { meter, plain } from "./probe.mjs";

// "all" is damage and toughness together, "gun" and "tough" one of them, and 0 to 3 an ability.
export const GOALS = ["all", "gun", 0, 1, 2, 3, "tough"];
export const SECONDS = 20; // how long the fights are in which damage is measured

// standing keeps the enemy from dying, which is no part of a goal: items that grow with each kill,
// or heal from it, would count as if somebody fell every few seconds.
const standing = foe => { if (foe.hp < foe.S.hp / 5) foe.hp = foe.S.hp; };

// damage is the damage per second to one enemy without armor: with the gun alone, or with every
// ability as well, used as soon as it is ready.
export function damage(data, build, all = false, seeds = [7, 21]) {
  let sum = 0;
  for (const seed of seeds) {
    const sim = new Sim(data, { immortal: true, units: [{ id: "me", role: "me", ...build, x: 0, order: { shoot: true, headshots: 0.25, use: true, cast: Array(4).fill(all) } }, { id: "foe", role: "enemy", hero: plain(data), level: build.level, x: 6, order: {} }] }, { quiet: true, seed });
    for (let n = SECONDS * 20, foe = sim.unit("foe"); n > 0; n--) { standing(foe); sim.step(); }
    sum += sim.totals("me").damage / SECONDS;
  }
  return sum / seeds.length;
}

// toughness is how much damage it takes to kill a hero who shoots back: half bullet, half spirit,
// before armor, and more of it every second, so that nobody lifesteals for ever.
export function toughness(data, build, seeds = [7]) {
  let sum = 0;
  for (const seed of seeds) {
    const sim = new Sim(data, { immortal: true, units: [{ id: "me", role: "me", ...build, x: 0, order: { shoot: true, headshots: 0.25, use: true } }, { id: "foe", role: "enemy", hero: plain(data), level: build.level, x: 6, order: {} }] }, { quiet: true, seed });
    const me = sim.unit("me"), foe = sim.unit("foe");
    for (let n = 0; me.alive && n < 2400; n++) {
      if (n % 5 === 0) for (const type of ["bullet", "spirit"]) if (me.alive) {
        const hit = (25 + n / 4) / 2, left = me.hp + me.barrier(), dealt = sim.damage(foe, me, hit, type, { src: "gun" });
        sum += me.alive ? hit : hit * Math.min(1, left / dealt); // of the last hit, what it took
      }
      standing(foe); sim.step();
    }
  }
  return sum / seeds.length;
}

// ability is the damage of one use of an ability, and rate its damage per second when it is used as
// soon as it is ready. One that works through the gun counts with what it adds to the shooting.
function measured(data, build, slot, seeds) {
  const m = meter(data, build);
  let gun = m.viaGun(slot), n = m.adds(build.items, slot, gun, build.imbue, seeds);
  if (!gun && !n) n = m.adds(build.items, slot, gun = true, build.imbue, seeds);
  return { m, gun, n };
}
export const ability = (data, build, slot, seeds) => measured(data, build, slot, seeds).n;
export function rate(data, build, slot, seeds) {
  const { m, gun, n } = measured(data, build, slot, seeds);
  return n / Math.max(1, m.wait(build.items, slot) || m.seconds(gun));
}

// power is the number for a goal. build: { hero, level, tiers, items, imbue }. Each seed is a run.
// "use0" to "use3" is the damage of a single use of an ability. "counter" takes a whole fight in place
// of a build, and says what yours still does in it (counters.mjs).
export function power(data, build, goal, seeds) {
  if (goal === "counter") return against(data, build, seeds);
  if (goal === "gun") return damage(data, build, false, seeds);
  if (goal === "tough") return toughness(data, build, seeds);
  if (goal === "all") return Math.sqrt(damage(data, build, true, seeds) * toughness(data, build, seeds));
  return String(goal).startsWith("use") ? ability(data, build, +goal[3], seeds) : rate(data, build, +goal, seeds);
}
