// One of the page's helpers in the search for the best build: it is told the data and the goal
// once, and then works out what builds are worth, away from the page, so that the arena runs on.

import { power } from "./goals.mjs";

let data, goal;
onmessage = ({ data: m }) => {
  if (m.data) ({ data, goal } = m);
  else postMessage(m.builds.map(b => power(data, b, goal, m.seeds)));
};
