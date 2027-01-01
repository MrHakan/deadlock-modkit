// How a hero you move by hand gets about: speed up and slow down, slower while shooting, sprint when
// nobody hurts you, jump, dash the way the keys say, and never through another hero. Speeds, sprint,
// acceleration and dash come from each hero's own values; what they do not say is below, from
// https://deadlock.wiki/Walking/Sprinting and https://deadlock.wiki/Dash_Speed.

const SHOOTING = 0.7; // of the move speed is left while shooting
const SPRINT_AFTER = 3; // seconds without being hurt
const SPRINT_AT_ONCE = 2.5, SPRINT_GROWS = 0.6; // m/s of it at once, and the rest by so much a second
// These five are estimates.
const BRAKES = 1.6; // stopping and turning round are quicker than speeding up
const IN_AIR = 0.35; // of the say that the keys have on the ground
const BODY = 0.5; // metres from a hero's middle to their side
const GRAVITY = 16, JUMP = Math.sqrt(2 * GRAVITY * 1.6); // m/s² down, and the m/s up that reach 1.6 m
const OVER = 1.8; // metres up from which a hero passes over another
export const EDGE = 70; // metres from the middle of the arena to where it ends

// pace is how fast the unit may run now, in m/s.
export function pace(sim, u) {
  if (u.shootingSince >= 0) { u.sprintFrom = -1; return u.S.speed * (1 - (1 - SHOOTING) * Math.max(0, 1 - u.S.steady)); }
  if (sim.time - u.lastHurt < SPRINT_AFTER) { u.sprintFrom = -1; return u.S.speed; }
  if (u.zoomed) { u.sprintFrom = -1; return u.S.speed; } // looking down the sights ends a sprint
  if (!(u.sprintFrom >= 0)) u.sprintFrom = sim.time;
  return u.S.speed + Math.min(u.S.sprint, SPRINT_AT_ONCE + SPRINT_GROWS * (sim.time - u.sprintFrom)) * (1 - u.S.slow);
}

// rush dashes the unit towards x, y; it says why not, if they cannot.
export function rush(sim, u, x, y, jump = true) {
  const why = sim.dash(u, jump), far = Math.hypot(x, y); if (why || !far) return why;
  const { ground_dash_distance_in_meters: metres = 10, ground_dash_duration: time = 0.68 } = u.hero.stats, v = metres * (1 - u.S.dashSlow) / time;
  u.rush = { vx: x / far * v, vy: y / far * v, left: time };
  return "";
}

// In the game Shift dashes along the ground, or once in the air, and Space jumps: once more in the
// air, and out of a dash further. surge and jump do that while you control a hero (app.mjs).
export function surge(sim, u, x, y) {
  const air = u.z > 0, far = Math.hypot(x, y); if (!far || u.rush || air && !spare(u, "dash")) return "";
  if (!air) return rush(sim, u, x, y, false);
  const why = sim.dash(u, false); if (why) return why;
  const { air_dash_distance_in_meters: metres = 8, air_dash_duration: time = 0.43 } = u.hero.stats, v = metres / time;
  spend(u, "dash"); u.vz = 0; u.rush = { vx: x / far * v, vy: y / far * v, left: time };
  return "";
}
export function jump(sim, u, x, y) {
  if (!u.alive || u.stops("move")) return "stopped";
  const v = u.v ||= [0, 0], far = Math.hypot(x, y), top = pace(sim, u), slow = () => { const now = Math.hypot(...v); if (now > top) { v[0] *= top / now; v[1] *= top / now; } };
  if (u.z > 0) {
    if (!spare(u, "jump")) return "";
    const why = sim.tire(u); if (why) return why;
    spend(u, "jump"); u.rush = null; slow();
    if (far) { v[0] = x / far * top; v[1] = y / far * top; }
  } else {
    const leap = u.rush && !sim.tire(u); // it keeps the speed of the dash, for one more stamina
    u.rush = null; if (!leap) slow();
    u.airborne = { jump: 1, dash: 1, any: u.owned.reduce((n, o) => n + (o.def.airMoves || 0), 0) }; u.z = 1e-3;
    sim.effect(u, { src: leap ? "dashjump" : "jump", by: u, status: "airborne", key: "jump", dur: 60, lands: true, hidden: !leap });
    if (leap) sim.hook(u, "dashjump", {});
  }
  u.vz = JUMP;
  return "";
}
function fall(u, dt) {
  if (!(u.z > 0)) return;
  if (u.rush) { u.vz = 0; return; }
  u.z += u.vz * dt - GRAVITY * dt * dt / 2; u.vz -= GRAVITY * dt;
  if (u.z > 0) return;
  u.z = u.vz = 0; u.effects = u.effects.filter(e => !e.lands); // down again
}

// spare says whether they may jump or dash in the air once more, and counts it.
function spare(u, move) { if (!u.airborne?.[move]) move = "any"; return u.airborne?.[move] > 0; }
function spend(u, move) { u.airborne[u.airborne[move] ? move : "any"]--; }

// steer moves the unit for one step, with the keys held towards x, y, or 0, 0 for none.
export function steer(sim, u, x, y, dt) {
  const v = u.v ||= [0, 0], far = Math.hypot(x, y);
  u.steering = far > 0 || !!u.rush || u.z > 0;
  fall(u, dt);
  if (!u.alive || u.stops("move")) { u.rush = null; v[0] = v[1] = 0; u.steering = false; return; }
  let share = 1; // of this step that is left after the dash
  if (u.rush) {
    const r = u.rush, t = Math.min(dt, r.left);
    v[0] = r.vx; v[1] = r.vy; u.x += v[0] * t; u.y += v[1] * t; r.left -= t; share = 1 - t / dt;
    if (r.left < 1e-9) u.rush = null;
  }
  if (share > 1e-9) {
    const top = pace(sim, u), tx = far ? x / far * top : 0, ty = far ? y / far * top : 0, dx = tx - v[0], dy = ty - v[1], off = Math.hypot(dx, dy);
    const most = (u.hero.stats.move_acceleration || 4) * u.S.speed * (v[0] * tx + v[1] * ty > 0 ? 1 : BRAKES) * (u.has("airborne") ? IN_AIR : 1) * dt * share, k = off > most ? most / off : 1;
    const ox = v[0], oy = v[1]; v[0] += dx * k; v[1] += dy * k;
    u.x += (ox + v[0]) / 2 * dt * share; u.y += (oy + v[1]) / 2 * dt * share;
  }
  // Heroes do not run through each other: they slide past.
  if ((v[0] || v[1]) && !(u.z > OVER)) for (const o of sim.units) {
    if (o === u || !o.alive || o.has("void") || u.has("void")) continue;
    const nx = u.x - o.x, ny = u.y - o.y, gap = Math.hypot(nx, ny);
    if (gap >= BODY * 2 || gap < 1e-6) continue;
    const into = Math.min(0, (v[0] * nx + v[1] * ny) / gap);
    u.x = o.x + nx / gap * BODY * 2; u.y = o.y + ny / gap * BODY * 2; v[0] -= into * nx / gap; v[1] -= into * ny / gap;
  }
  const out = Math.hypot(u.x, u.y); if (out > EDGE) { u.x *= EDGE / out; u.y *= EDGE / out; }
}
