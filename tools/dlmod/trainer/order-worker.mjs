// Works out a buying order beside the page, so that the arena keeps moving: the best order first,
// then the strength along it, and then along the order the build is carried in.

import { index } from "./engine.mjs";
import { bestOrder, curve, wanted } from "./order.mjs";

onmessage = ({ data: { data, build, goal } }) => {
  let said = 0;
  const own = wanted(index(data), build.items);
  const play = (run, share) => { for (;;) { const r = run.next(); if (r.done) return r.value; const now = performance.now(); if (now - said > 200) { said = now; postMessage({ share: share(r.value) }); } } };
  const order = play(bestOrder(data, build, goal), n => 0.7 * (1 - Math.exp(-n / (own.length * 10)))); // how long it will look is not known
  const best = play(curve(data, build, goal, order, { gains: true }), n => 0.7 + n * 0.2);
  postMessage({ order, best, own: play(curve(data, build, goal, own), n => 0.9 + n * 0.1) });
};
