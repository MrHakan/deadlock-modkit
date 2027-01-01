// The game's own animations on the page on the web. They belong to Valve, so the page does not bring
// them along: dlmod's page writes the clips of the game installed there into a file, and the page on
// the web reads that file and keeps it in this browser alone.

import { moves } from "./moves.mjs";

const KIND = "deadlock-modkit-animations", VERSION = 1, INCH = 0.0254;
export const FILE = "deadlock-animations.dlanim";

// --- writing ---
const decode = (b64, Kind) => new Kind(Uint8Array.from(atob(b64), c => c.charCodeAt(0)).buffer);
function encode(whole) { const b = new Uint8Array(whole.buffer); let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); }
// The game measures in inches, with z up and heroes facing x; the page in metres, with y up and heroes facing z.
function place(m, o) {
  const r = [1, 2, 0].map(k => [m[o + k * 4], m[o + k * 4 + 1], m[o + k * 4 + 2]]), l = [0, 1, 2].map(c => Math.hypot(r[0][c], r[1][c], r[2][c]) || 1); for (const row of r) for (let c = 0; c < 3; c++) row[c] /= l[c];
  const [[a, b, c], [d, e, f], [g, h, i]] = r, q = a + e + i > 0 ? [h - f, c - g, d - b, 1 + a + e + i] : a > e && a > i ? [1 + a - e - i, b + d, c + g, h - f] : e > i ? [b + d, 1 + e - a - i, f + h, c - g] : [c + g, f + h, 1 + i - a - e, d - b], n = Math.hypot(...q);
  return { q: q.map(x => x / n), p: [1, 2, 0].map(k => m[o + k * 4 + 3] * INCH) };
}
const times = (a, b) => [a[0] * b[3] + a[3] * b[0] + a[1] * b[2] - a[2] * b[1], a[1] * b[3] + a[3] * b[1] + a[2] * b[0] - a[0] * b[2], a[2] * b[3] + a[3] * b[2] + a[0] * b[1] - a[1] * b[0], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const back = q => [-q[0], -q[1], -q[2], q[3]];
const turned = (q, v) => times(times(q, [...v, 0]), back(q)).slice(0, 3);
const from = (up, x) => up ? { q: times(back(up.q), x.q), p: turned(back(up.q), x.p.map((v, c) => v - up.p[c])) } : x; // as seen from the bone it hangs on
const round = (x, k) => Math.round(x * k) / k + 0;

// fold turns what dlmod reads from the game into a hero of the file. Bones that stay where they are
// in a clip are left out of it, and so are those of cloth and of the face.
export function fold(sk, clips) {
  const first = Object.values(clips)[0], at = new Map(sk.names.map((n, i) => [n, i])), use = first.bones.map((b, k) => k).filter(k => first.parents[k] >= 0 && at.has(first.bones[k]) && !/cloth|(^|_)(lips?|lids?|brow|cheek|mouth|tongue|nose|squint|nostril)(_|$)/i.test(first.bones[k])), spot = new Map(use.map((k, i) => [k, i]));
  const above = k => { for (k = first.parents[k]; k >= 0; k = first.parents[k]) if (spot.has(k)) return spot.get(k); return -1; }, parents = use.map(above);
  const still = use.map(k => place(sk.world, at.get(first.bones[k]) * 12)), rest = still.map((x, i) => from(still[parents[i]], x));
  const out = { bones: use.map(k => first.bones[k]), parents, turns: rest.flatMap(x => x.q.map(v => round(v, 1e5))), spots: rest.flatMap(x => x.p.map(v => round(v, 1e4))), clips: {} };
  for (const [name, c] of Object.entries(clips)) {
    const m = decode(c.matrices, Float32Array), n = c.bones.length, where = new Map(c.bones.map((b, k) => [b, k])), mine = out.bones.map(b => where.get(b) ?? -1);
    const frames = Math.max(1, Math.min(c.frames, 40, Math.ceil(c.duration * 20) + 1)), poses = [];
    for (let f = 0; f < frames; f++) {
      const o = (frames < 2 ? 0 : Math.round(f * (c.frames - 1) / (frames - 1))) * n, world = mine.map((k, i) => k < 0 ? null : place(m, (o + k) * 12));
      poses.push(world.map((x, i) => x ? from(world[parents[i]], x) : rest[i]));
    }
    for (let f = 0; f < frames; f++) poses[f].forEach((x, i) => { const was = f ? poses[f - 1][i].q : rest[i].q; if (x.q.reduce((s, v, k) => s + v * was[k], 0) < 0) poses[f][i] = { q: x.q.map(v => -v), p: x.p }; });
    const moved = (k, far) => mine.map((_, i) => i).filter(i => poses.some(p => p[i][k].some((v, c) => Math.abs(v - rest[i][k][c]) > far))), squeeze = (k, list, scale) => {
      const wide = list.length * (k === "q" ? 4 : 3), whole = new Int16Array(wide * frames), was = new Int32Array(wide);
      poses.forEach((p, f) => list.forEach((i, x) => p[i][k].forEach((v, c) => { const j = x * (wide / list.length) + c, now = Math.round(v * scale); whole[f * wide + j] = now - was[j]; was[j] = now; }))); return encode(whole);
    };
    const t = moved("q", 0.0015), p = moved("p", 0.001);
    out.clips[name] = { time: round(c.duration, 1e4), frames, turned: t, turns: squeeze("q", t, 16000), moved: p, moves: squeeze("p", p, 4000) };
  }
  return out;
}

// write reads the clips of heroes from the game through dlmod and gives the file. told hears how far it is.
export async function write(api, build, heroes, hints, told) {
  const out = {}, missed = []; let n = 0;
  for (const cls of heroes) {
    told?.(n++, heroes.length, cls); const hero = cls.slice(5);
    try {
      const [{ skeleton }, list] = await Promise.all([api("stage/hero", { hero }), api("clips", { hero })]), m = moves(list.clips, hints(cls)), names = { rest: m.idle };
      if (!m.idle) throw new Error("no clip to stand in");
      for (const k of ["shoot", "light", "heavy", "parry", "reload", "stun", "sleep", "lift", "use"]) names[k] = m[k];
      m.run.forEach((c, i) => { if (!i || c !== m.run[0]) names["run" + (i || "")] = c; }); m.cast.forEach((c, i) => { if (c !== m.use) names["cast" + i] = c; }); // without one of its own the page knows what to play
      const read = {}, asked = new Map(); // a clip can show two things, and one that cannot be read does without
      for (const [k, clip] of Object.entries(names)) if (clip) { const r = await (asked.get(clip) || asked.set(clip, api("clip", { hero, clip, over: "", mask: "", ik: true, inUse: true, edit: null }).catch(() => null)).get(clip)); if (r?.frames) read[k] = r; }
      if (!read.rest) throw new Error(m.idle + " cannot be read");
      out[cls] = fold(skeleton, read);
    } catch (e) { missed.push([cls, e.message]); }
  }
  if (!Object.keys(out).length) throw new Error(missed[0]?.[1] || "no heroes");
  const text = JSON.stringify({ kind: KIND, version: VERSION, build, heroes: out });
  return { blob: await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).blob(), heroes: Object.keys(out).length, missed };
}

// --- reading ---
const whole = (x, below) => Number.isInteger(x) && x >= -1 && x < below;
// sound tells whether a hero of a file holds together, so that a broken file is refused and not played.
function sound(h) {
  const n = h?.bones?.length; if (!n || n > 2000 || h.parents?.length !== n || h.turns?.length !== n * 4 || h.spots?.length !== n * 3 || !h.clips?.rest || !h.bones.every(b => typeof b === "string") || !h.parents.every(p => whole(p, n)) || ![...h.turns, ...h.spots].every(Number.isFinite)) return false;
  for (let i = 0; i < n; i++) { let up = i, k = 0; while (up >= 0 && k++ <= n) up = h.parents[up]; if (up >= 0) return false; } // a ring of bones
  const long = (b64, want) => typeof b64 === "string" && Math.floor(b64.replace(/=+$/, "").length * 3 / 4) === want * 2;
  return Object.values(h.clips).every(c => c.time >= 0 && whole(c.frames, 500) && c.frames > 0 && [[c.turned, c.turns, 4], [c.moved, c.moves, 3]].every(([list, b64, k]) => Array.isArray(list) && list.every(i => whole(i, n) && i >= 0) && long(b64, list.length * k * c.frames)));
}
// read opens a file that write made, or says "not" for anything else and "newer" for a later kind.
export async function read(file) {
  let json; try { json = JSON.parse(await new Response(file.stream().pipeThrough(new DecompressionStream("gzip"))).text()); } catch { throw new Error("not"); }
  if (json?.kind !== KIND || typeof json.heroes !== "object" || !json.heroes) throw new Error("not"); if (json.version !== VERSION) throw new Error("newer");
  const heroes = Object.entries(json.heroes).filter(([cls, h]) => /^hero_\w+$/.test(cls) && sound(h)); if (!heroes.length) throw new Error("not");
  return { build: Number(json.build) || 0, heroes };
}

// --- keeping ---
// Every hero is a record of its own, so that the page reads only those it shows.
const done = r => new Promise((yes, no) => { r.onsuccess = () => yes(r.result); r.onerror = () => no(r.error); });
let base;
const open = () => base ||= (() => { const r = indexedDB.open("deadlock-trainer", 1); r.onupgradeneeded = () => r.result.createObjectStore("clips"); return done(r).catch(e => { base = null; throw e; }); })();
const shelf = async mode => (await open()).transaction("clips", mode).objectStore("clips");
const ended = s => new Promise((yes, no) => { s.transaction.oncomplete = yes; s.transaction.onabort = s.transaction.onerror = () => no(s.transaction.error); });
export async function keep({ build, heroes }) { const s = await shelf("readwrite"); s.clear(); for (const [cls, h] of heroes) s.put(h, cls); s.put({ build, heroes: heroes.length }, "about"); await ended(s); }
export const about = async () => await done((await shelf("readonly")).get("about")) || null;
export const hero = async cls => await done((await shelf("readonly")).get(cls)) || null;
export async function forget() { const s = await shelf("readwrite"); s.clear(); await ended(s); }
