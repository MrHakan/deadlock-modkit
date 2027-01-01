// The heroes of the page on the web: the shop's models, which come with one clip at most. They move
// by clips.json, clips free for everyone made for another skeleton (tools/update_trainer_clips.py), or
// by the game's own where the player loaded a file of them that dlmod wrote from their game (pack.mjs).

const own = {};
let THREE, cloneRigged, free = null, turnover = 0;
export const setup = (three, clone) => { THREE = three; cloneRigged = clone; };
export async function loadClips(url) { const r = await fetch(url); if (r.ok) useFree(await r.json()); }
// give has a hero move by the game's clips from now on, or by the free ones again when there are none.
export function give(cls, clips) { if (clips === own[cls]) return; if (clips) own[cls] = clips; else delete own[cls]; turnover++; }
export const packed = cls => !!own[cls];

// How each hero holds what they fight with:
//   one: in one hand, and the other helps; left: the same in the left hand; both: one in each;
//   two: long or heavy, the other hand where the gun has a place for it; bow: in the left, drawn with
//   the right; none: nothing to point; own: as in the shop's pose
//   free: the other hand does not help, for it carries something; float: they sit in the air as in
//   the shop and only move their arms
const HOLD = {
  hero_atlas: "one free", hero_bebop: "one free", hero_fencer: "one free", hero_punkgoat: "one free", hero_familiar: "one free", hero_necro: "one free", hero_synth: "one free", hero_priest: "one free",
  hero_doorman: "one free", hero_magician: "one free", hero_nano: "one free", hero_artist: "one free", hero_nurse: "left free", hero_vampirebat: "left free", hero_bookworm: "none free",
  hero_baba: "none", hero_krill: "none", hero_ratking: "own", hero_chessmaster: "none free float", hero_orion: "bow", hero_haze: "both", hero_ghost: "left",
  hero_deadpack: "two", hero_tengu: "two", hero_kelvin: "two", hero_forge: "two", hero_frank: "two", hero_hornet: "two", hero_viscous: "two", hero_viper: "two", hero_warden: "two",
};

const V = () => new THREE.Vector3(), Q = () => new THREE.Quaternion();
const SIDES = ["L", "R"], FADE = 0.16; // seconds from one pose to the next
// The body's bones. The back, head and feet keep the hero's own build and only take over how far a free
// clip turns them; arms and legs point where the clip's do, however the model was built.
const TRUNK = ["pelvis", "spine_0", "spine_1", "spine_2", "spine_3", "neck_0", "head", "clavicle_L", "clavicle_R", "ankle_L", "ankle_R", "ball_L", "ball_R"];
const LIMBS = [["arm_upper_", "arm_lower_"], ["arm_lower_", "hand_"], ["leg_upper_", "leg_lower_"], ["leg_lower_", "ankle_"]];
const BODY = new Set([...TRUNK, ...SIDES.flatMap(s => [...LIMBS.map(l => l[0] + s), "hand_" + s])]);
const GUN = /^(weapon|gun|shotgun|Weapon)/;

// --- clips ---
const ints = b64 => new Int16Array(Uint8Array.from(atob(b64), c => c.charCodeAt(0)).buffer);
export function series(b64, width, scale) { // each frame is stored as its difference from the one before
  const d = ints(b64), out = new Float32Array(d.length), sum = new Int32Array(width || 1);
  for (let i = 0; i < d.length; i++) out[i] = (sum[i % width] += d[i]) / scale;
  return out;
}
export function useFree(json) {
  const n = json.bones.length; for (const c of Object.values(json.clips)) { c.q = series(c.turns, n * 4, 16000); c.p = series(c.hips, 4, 8000); }
  json.at = new Map(json.bones.map((b, i) => [b, i])); json.at.set("spine_3", json.at.get("spine_2")); free = json;
}

// --- looks ---
// The models' materials lack what glTF has no word for, but bring the game's own settings along.
function finish(m) {
  m.metalness = Math.min(m.metalness, 0.3);
  const game = m.userData.vmat, is = name => !!game?.IntParams?.[name], num = (name, or) => game?.FloatParams?.[name] ?? or, tint = name => new THREE.Color(...(game?.VectorParams?.[name] || [1, 1, 1]).slice(0, 3));
  const look = m.userData.look = { clear: 1, glow: new THREE.Color(0), power: 0 };
  if (!game) return m;
  const glows = is("F_SELF_ILLUM") ? Math.min(1, num("g_flSelfIllumScale1", 0)) : 0, whole = /\/default_mask/.test(game.TextureParams?.g_tSelfIllumMask || "");
  // Without a picture, a white or middle grey color stands for one the model lost.
  if (!m.map && m.color.r === m.color.g && m.color.g === m.color.b && m.color.r > 0.45) m.color.multiply(tint("g_vColorTint1"));
  if (is("F_ADDITIVE_BLEND")) { // light: it adds to what is behind it
    m.blending = THREE.AdditiveBlending; m.depthWrite = false; look.light = true;
    m.color.copy(glows ? tint("g_vSelfIllumTint1") : m.color); look.clear = num("g_flOpacityScale1", 1) * (m.map ? 0.8 : 0.35);
  } else if (is("F_GLASS")) { // clear glass, or colored like goo
    const c = m.color.getHSL({}); m.depthWrite = false; m.roughness = 0.08; m.metalness = 0;
    look.clear = c.s > 0.3 ? 0.82 : 0.16;
  } else if (is("F_TRANSLUCENT")) { look.clear = num("g_flOpacityScale1", 1); m.depthWrite = false; if (!m.map && look.clear > 0.95) look.clear = 0.5; }
  // Where the glowing parts are is in a picture the models do not have, unless all of it glows.
  if (glows && whole && !look.light) { look.glow.copy(tint("g_vSelfIllumTint1")); if (num("g_flSelfIllumAlbedoFactor1", 0) > 0.5 && !m.vertexColors && !m.map) look.glow.multiply(m.color); look.power = glows * (m.map || m.vertexColors ? 0.25 : 0.9); }
  if (is("F_UNLIT")) { m.roughness = 1; m.metalness = 0; }
  return m;
}
// shade shows a material as the hero is right now: fading, or tinted by an effect.
export function shade(m, alpha, tint) {
  const look = m.userData.look;
  m.userData.solid ??= !m.transparent && !(look?.clear < 1);
  const clear = alpha < 1 || !m.userData.solid; if (clear !== m.transparent) { m.transparent = clear; m.needsUpdate = true; } // or three.js goes on drawing it solid
  m.opacity = alpha * (look?.clear ?? 1);
  if (!m.emissive) return;
  if (tint && !look?.light) { m.emissive.setHex(tint); m.emissiveIntensity = 0.45; } else if (look) { m.emissive.copy(look.glow); m.emissiveIntensity = look.power; } else m.emissiveIntensity = 0;
}
// stars is the small galaxy in Dynamo's head.
let sky;
function stars(size) {
  if (!sky) {
    const c = document.createElement("canvas"), g = c.getContext("2d"); c.width = c.height = 128;
    const fog = (x, y, r, color) => { const f = g.createRadialGradient(x, y, 0, x, y, r); f.addColorStop(0, color); f.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = f; g.fillRect(0, 0, 128, 128); };
    g.globalCompositeOperation = "lighter"; fog(64, 66, 50, "rgba(150,70,20,.75)"); fog(72, 58, 26, "rgba(255,170,80,.8)"); fog(70, 60, 9, "rgba(255,240,210,1)");
    for (let i = 0; i < 46; i++) { const a = i * 2.4, r = 5 + i * 1.05; fog(64 + r * Math.cos(a), 64 + r * Math.sin(a), 1.5 + (i * 7 % 5) * 0.55, "rgba(255,235,200,.95)"); }
    sky = new THREE.CanvasTexture(c); sky.colorSpace = THREE.SRGBColorSpace;
  }
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: sky, blending: THREE.AdditiveBlending, depthWrite: false })); s.scale.setScalar(size);
  return s;
}

// --- bones ---
// Poses are kept in arrays, for all bones: a quaternion and a place each, from the bone it hangs on.
const q1 = new Float64Array(4);
function times(a, i, b, j, out, k) { // out = a * b
  const ax = a[i], ay = a[i + 1], az = a[i + 2], aw = a[i + 3], bx = b[j], by = b[j + 1], bz = b[j + 2], bw = b[j + 3];
  out[k] = ax * bw + aw * bx + ay * bz - az * by; out[k + 1] = ay * bw + aw * by + az * bx - ax * bz; out[k + 2] = az * bw + aw * bz + ax * by - ay * bx; out[k + 3] = aw * bw - ax * bx - ay * by - az * bz;
}
function turned(q, i, v, j, out, k) { // out = v turned by q
  const x = q[i], y = q[i + 1], z = q[i + 2], w = q[i + 3], vx = v[j], vy = v[j + 1], vz = v[j + 2];
  const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
  out[k] = vx + w * tx + y * tz - z * ty; out[k + 1] = vy + w * ty + z * tx - x * tz; out[k + 2] = vz + w * tz + x * ty - y * tx;
}
const back = (q, i) => { q1[0] = -q[i]; q1[1] = -q[i + 1]; q1[2] = -q[i + 2]; q1[3] = q[i + 3]; return q1; };
function mixed(a, b, k, out, n) { // the shorter way from a to b, for n quaternions
  for (let i = 0; i < n * 4; i += 4) {
    const s = a[i] * b[i] + a[i + 1] * b[i + 1] + a[i + 2] * b[i + 2] + a[i + 3] * b[i + 3] < 0 ? -1 : 1; let l = 0;
    for (let c = i; c < i + 4; c++) { out[c] = a[c] + (b[c] * s - a[c]) * k; l += out[c] * out[c]; }
    l = Math.sqrt(l) || 1; for (let c = i; c < i + 4; c++) out[c] /= l;
  }
}
class Pose {
  constructor(n) { this.q = new Float32Array(n * 4); this.p = new Float32Array(n * 3); }
  copy(o) { this.q.set(o.q); this.p.set(o.p); return this; }
  clone() { const o = new Pose(this.p.length / 3); return o.copy(this); }
}

// Rig is what the models of one hero share: their bones, how they hold things, and the clips
// fitted to them.
class Rig {
  constructor(gltf, cls) {
    const scene = gltf.scene, nodes = []; scene.updateMatrixWorld(true);
    const [hold, ...also] = (HOLD[cls] || "one").split(" "); this.cls = cls; this.hold = hold; this.floats = also.includes("float"); this.fitted = new Map(); this.mirror = hold === "left" || hold === "bow";
    const root = scene.getObjectByName("pelvis"); let top = root; while (top.parent && top.parent !== scene && top.parent.parent) top = top.parent;
    top.traverse(o => { if (!o.isMesh) nodes.push(o); });
    this.names = nodes.map(o => o.name); this.at = new Map(this.names.map((n, i) => [n, i])); this.n = nodes.length;
    this.hangs = nodes.map(o => nodes.indexOf(o.parent)); // in the model
    const has = b => this.at.has(b), is = b => this.at.get(b) ?? -1; this.is = is;
    const over = i => { const up = []; for (; i >= 0; i = this.hangs[i]) up.push(i); return up; }, hips = is("pelvis"), chest = is("spine_0"), lines = nodes.map((_, i) => over(i));
    const hand = this.gun = is(this.mirror ? "hand_L" : "hand_R"), read = () => { const p = new Pose(this.n); nodes.forEach((o, i) => { o.quaternion.toArray(p.q, i * 4); o.position.toArray(p.p, i * 3); }); return p; };
    this.rest = read(); this.shop = this.rest;
    if (gltf.animations[0]) { const m = new THREE.AnimationMixer(scene); m.clipAction(gltf.animations[0]).play(); m.update(0.05); this.shop = read(); scene.updateMatrixWorld(true); m.stopAllAction(); m.uncacheRoot(scene); }
    // Cloth hangs from nothing, for the game simulates it, and guns and what else they carry hang from the floor: each goes along with the hand or the part of the body that it is at in the shop's pose.
    this.cloth = []; this.props = []; this.parents = [...this.hangs]; const world = this.world(this.shop, this.hangs);
    const spots = ["hand_R", "hand_L", "spine_2", "pelvis"].filter(has).map(is);
    nodes.forEach((_, i) => {
      if (lines[i].includes(hips) || lines[i].some(b => this.props.includes(b)) || i === 0 || /^(root_motion|attachWorld)$/.test(this.names[i]) || lines[hips].includes(i)) return;
      if (/^\$cloth/.test(this.names[i])) { if (!/^\$cloth/.test(this.names[this.hangs[i]])) this.cloth.push(i); return; }
      if (/IK_?TARGET|OFFSET|AimIntent|foot_|hand_[LR]_IK|_target/i.test(this.names[i])) return;
      const parts = nodes.map((_, k) => k).filter(k => lines[k].includes(i)), far = (a, b) => Math.hypot(...[0, 1, 2].map(c => world.p[a * 3 + c] - world.p[b * 3 + c]));
      this.parents[i] = GUN.test(this.names[i]) && hand >= 0 && hold !== "none" ? hand : spots.map(b => [b, Math.min(...parts.map(k => far(k, b))) + (b === is("pelvis") || b === is("spine_2") ? 0.12 : 0)]).sort((x, y) => x[1] - y[1])[0][0];
      this.props.push(i);
    });
    this.order = []; const done = new Set([-1]); while (this.order.length < this.n) for (let i = 0; i < this.n; i++) if (!done.has(i) && done.has(this.parents[i])) { done.add(i); this.order.push(i); }
    this.upper = nodes.map((_, i) => this.under(i, chest));
    const other = also.includes("free") ? is(this.mirror ? "clavicle_R" : "clavicle_L") : -1; this.free = nodes.map((_, i) => other >= 0 && this.under(i, other)); // the arm that does not help
    if (hold !== "none") this.measure(scene, world);
    nodes.forEach((o, i) => { o.quaternion.fromArray(this.rest.q, i * 4); o.position.fromArray(this.rest.p, i * 3); });
    this.was = this.world(this.rest, this.hangs); // the model as it was built
    for (const pose of [this.rest, this.shop]) this.rehang(pose);
    this.still = this.world(this.rest); this.tall = this.still.p[hips * 3 + 1];
    const soles = ["ball_L", "ball_R", "ankle_L", "ankle_R"].filter(has).map(is); this.soles = soles.map(i => [i, this.still.p[i * 3 + 1]]);
    this.sew();
    // What is in the hands stays as the shop shows it; the rest starts from how the model was built.
    const held = this.names.map((name, i) => /(^|_)(finger|thumb|weapon|object|scarf|lasso)/.test(name) || this.props.some(p => this.under(i, p)) || SIDES.some(s => i !== is("hand_" + s) && this.under(i, is("hand_" + s))));
    this.base = this.rest.clone(); held.forEach((h, i) => { if (h) for (const k of ["q", "p"]) { const w = k === "q" ? 4 : 3; for (let c = 0; c < w; c++) this.base[k][i * w + c] = this.shop[k][i * w + c]; } });
    const rider = is("rider_pelvis"), seat = ["riderArm_L_IKTARGET", "riderArm_R_IKTARGET", "riderLeg_L_IKTARGET", "riderLeg_R_IKTARGET"].map(is); // Krill, built standing in front, rides on Mo's back
    if (rider >= 0 && !seat.includes(-1)) { const p = [0, 1, 2].map(c => seat.reduce((s, i) => s + this.still.p[i * 3 + c] / 4, 0)); p[2] -= 0.12; this.local(this.still, rider, this.parents, this.still.q.slice(rider * 4, rider * 4 + 4), p, this.base); }
    this.grip = hold === "two" ? ["weaponHand_L", "weaponHand_L_IKTARGET", "weapon_bone_ik_target", "weapon_ik_target"].map(is).find(i => i >= 0 && this.under(i, hand)) ?? -1 : hold === "bow" ? is("bow_string") : -1;
    this.square();
  }
  // measure finds which way what they hold points, and where it ends, as the hand sees it: along its
  // longest side, away from the hand. The bones for it are not where the gun is in every model.
  measure(scene, world) {
    const hand = this.gun; if (hand < 0) return;
    const mine = new Set(this.names.map((_, i) => i).filter(i => { for (let b = i; b >= 0 && b !== hand; b = this.parents[b]) if (GUN.test(this.names[b]) && this.under(b, hand)) return true; return false; })), dots = [], v = V();
    scene.traverse(o => {
      if (!o.isSkinnedMesh || /outline/i.test(o.material.name)) return; const { position, skinIndex, skinWeight } = o.geometry.attributes, bones = o.skeleton.bones.map(b => mine.has(this.at.get(b.name))); if (!bones.includes(true)) return;
      o.skeleton.update(); const step = Math.max(1, Math.floor(position.count / 4000));
      for (let i = 0; i < position.count; i += step) if (bones[skinIndex.getX(i)] && skinWeight.getX(i) > 0.5) { o.getVertexPosition(i, v).applyMatrix4(o.matrixWorld); dots.push([v.x, v.y, v.z]); }
    });
    if (dots.length < 20) return;
    const mid = [0, 1, 2].map(c => dots.reduce((s, d) => s + d[c], 0) / dots.length); let way = [0.3, 0.5, 0.8];
    for (let k = 0; k < 24; k++) { const n = [0, 0, 0]; for (const d of dots) { const x = (d[0] - mid[0]) * way[0] + (d[1] - mid[1]) * way[1] + (d[2] - mid[2]) * way[2]; for (let c = 0; c < 3; c++) n[c] += (d[c] - mid[c]) * x; } const l = Math.hypot(...n) || 1; way = n.map(x => x / l); }
    const at = [0, 1, 2].map(c => world.p[hand * 3 + c]), along = d => d.reduce((s, x, c) => s + (x - at[c]) * way[c], 0), far = dots.map(along), low = Math.min(...far), high = Math.max(...far); if (-low > high) way = way.map(x => -x);
    const end = Math.max(high, -low), tip = dots.filter(d => along(d) > end - 0.06), to = [0, 1, 2].map(c => tip.reduce((s, d) => s + d[c], 0) / tip.length - at[c]), on = this.order.find(i => mine.has(i)), turn = back(world.q, on * 4).slice();
    for (let c = 0; c < 3; c++) to[c] += at[c] - world.p[on * 3 + c];
    this.barrel = { on, way: [0, 0, 0], end: [0, 0, 0] }; turned(turn, 0, way, 0, this.barrel.way, 0); turned(turn, 0, to, 0, this.barrel.end, 0);
  }
  // square finds the turn from how each arm and leg of the model was built to the T pose that the free
  // clips start from.
  square() {
    this.turn = new Map(); if (!free) return; const s = this.still, at = (p, i) => V().fromArray(p, i * 3), lib = b => at(free.still.spots, free.at.get(b));
    for (const side of SIDES) {
      for (const [a, b] of LIMBS) {
        const i = this.is(a + side), k = this.is(b + side); if (i < 0 || k < 0) continue;
        const up = this.turn.get(a === "arm_lower_" ? "arm_upper_" + side : a === "leg_lower_" ? "leg_upper_" + side : "") || Q(), has = at(s.p, k).sub(at(s.p, i)).normalize(), to = lib(b + side).sub(lib(a + side)).normalize();
        if (a[0] === "l") { to.x = has.x * 0.8; to.normalize(); } // legs stand as far apart as theirs do
        this.turn.set(a + side, Q().setFromUnitVectors(has.applyQuaternion(up), to).multiply(up));
      }
      const i = this.is("hand_" + side); if (i < 0) continue;
      const finger = k => this.names.findIndex((n, j) => n.startsWith("finger_" + k) && n.endsWith("_" + side) && this.under(j, i)), mid = finger("middle") >= 0 ? finger("middle") : finger("index"), a = finger("index"), b = finger("pinky") >= 0 ? finger("pinky") : finger("ring");
      const up = this.turn.get("arm_lower_" + side) || Q(); if (mid < 0) { this.turn.set("hand_" + side, up); continue; }
      const frame = (x, z) => { const y = z.clone().cross(x).normalize(), w = x.clone().cross(y).normalize(); return Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, w)); };
      const along = at(s.p, mid).sub(at(s.p, i)).normalize(), out = V().set(side === "L" ? 1 : -1, 0, 0);
      if (a < 0 || b < 0 || a === b) this.turn.set("hand_" + side, Q().setFromUnitVectors(along.applyQuaternion(up), out).multiply(up));
      else this.turn.set("hand_" + side, frame(out, V().set(0, 0, 1)).multiply(frame(along, at(s.p, a).sub(at(s.p, b)).normalize()).invert()));
    }
  }
  under(i, top) { for (; i >= 0; i = this.parents[i]) if (i === top) return true; return false; }
  // world is where every bone is, from the floor under the hero.
  world(pose, parents = this.parents, out = new Pose(this.n)) {
    const seen = this.order || this.names.map((_, i) => i);
    for (const i of seen) {
      const h = parents[i];
      if (h < 0) { for (let c = 0; c < 4; c++) out.q[i * 4 + c] = pose.q[i * 4 + c]; for (let c = 0; c < 3; c++) out.p[i * 3 + c] = pose.p[i * 3 + c]; continue; }
      times(out.q, h * 4, pose.q, i * 4, out.q, i * 4); turned(out.q, h * 4, pose.p, i * 3, out.p, i * 3); for (let c = 0; c < 3; c++) out.p[i * 3 + c] += out.p[h * 3 + c];
    }
    return out;
  }
  // local writes into a pose the turn, and with p the place, that puts bone i at a place in the world.
  local(world, i, parents, q, p, out) {
    const h = parents[i]; if (h < 0) { out.q.set(q, i * 4); if (p) out.p.set(p, i * 3); return; }
    times(back(world.q, h * 4), 0, q, 0, out.q, i * 4);
    if (p) turned(back(world.q, h * 4), 0, [0, 1, 2].map(c => p[c] - world.p[h * 3 + c]), 0, out.p, i * 3);
  }
  rehang(pose) { const w = this.world(pose, this.hangs); for (const i of this.props) this.local(w, i, this.parents, w.q.slice(i * 4, i * 4 + 4), w.p.slice(i * 3, i * 3 + 3), pose); }
  // sew finds the parts of the body that each piece of cloth is nearest to.
  sew() {
    const p = this.still.p, spot = i => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]], pairs = [["pelvis", "spine_0"], ["spine_0", "spine_1"], ["spine_1", "spine_2"], ["spine_2", "neck_0"], ["neck_0", "head"], ...SIDES.flatMap(s => [["clavicle_" + s, "arm_upper_" + s], ["arm_upper_" + s, "arm_lower_" + s], ["arm_lower_" + s, "hand_" + s], ["leg_upper_" + s, "leg_lower_" + s], ["leg_lower_" + s, "ankle_" + s]])];
    const limbs = pairs.map(l => l.map(this.is)).filter(l => l[0] >= 0 && l[1] >= 0).map(([a, b]) => [a, spot(a), spot(b)]);
    const far = (x, a, b) => { const ab = b.map((v, k) => v - a[k]), n = ab.reduce((s, v) => s + v * v, 0), t = n ? Math.min(1, Math.max(0, ab.reduce((s, v, k) => s + v * (x[k] - a[k]), 0) / n)) : 0; return Math.hypot(...x.map((v, k) => v - a[k] - ab[k] * t)); };
    this.cloth = this.cloth.map(i => { const near = limbs.map(([b, from, to]) => [b, 1 / (far(spot(i), from, to) ** 2 + 0.002)]).sort((x, y) => y[1] - x[1]).slice(0, 3), sum = near.reduce((s, x) => s + x[1], 0); return [i, near.map(([b, w]) => [b, w / sum])]; });
  }

  // clip gives a clip fitted to this hero's bones: the pose at every frame of it.
  clip(name) {
    if (this.since !== turnover) { this.since = turnover; this.fitted.clear(); }
    if (!this.fitted.has(name)) this.fitted.set(name, !packed(this.cls) ? this.borrow(name) : this.game(own[this.cls], name) || (/^(jog|cast|run\d)/.test(name) ? null : this.borrow(name)));
    return this.fitted.get(name);
  }
  // game fits a clip of the player's own game: made for these very bones, so each goes where it does there.
  game(set, name) {
    const clip = (name === "ready" && set.clips.shoot) || set.clips[name]; if (!clip) return null; const n = set.bones.length;
    clip.q ||= series(clip.turns, clip.turned.length * 4, 16000); clip.p ||= series(clip.moves, clip.moved.length * 3, 4000);
    set.to ||= set.bones.map(this.is);
    if (!set.order) { set.order = []; const go = i => { if (i >= 0 && !set.order.includes(i)) { go(set.parents[i]); set.order.push(i); } }; for (let i = 0; i < n; i++) go(i); }
    const walk = p => { const out = new Pose(n); for (const i of set.order) { const h = set.parents[i]; if (h < 0) { for (let c = 0; c < 4; c++) out.q[i * 4 + c] = p.q[i * 4 + c]; for (let c = 0; c < 3; c++) out.p[i * 3 + c] = p.p[i * 3 + c]; continue; } times(out.q, h * 4, p.q, i * 4, out.q, i * 4); turned(out.q, h * 4, p.p, i * 3, out.p, i * 3); for (let c = 0; c < 3; c++) out.p[i * 3 + c] += out.p[h * 3 + c]; } return out; };
    const rest = new Pose(n); rest.q.set(set.turns); rest.p.set(set.spots); set.still ||= walk(rest);
    const poses = Array.from({ length: clip.frames }, (_, k) => {
      const src = rest.clone(), w = clip.turned.length * 4, l = clip.moved.length * 3, pose = this.rest.clone(), all = new Pose(this.n), now = new Map(), free = new Set(clip.moved), d = new Float32Array(4), q = new Float32Array(4), p = new Float32Array(3);
      clip.turned.forEach((b, x) => src.q.set(clip.q.subarray(k * w + x * 4, k * w + x * 4 + 4), b * 4)); clip.moved.forEach((b, x) => src.p.set(clip.p.subarray(k * l + x * 3, k * l + x * 3 + 3), b * 3));
      const world = walk(src); set.to.forEach((i, b) => { if (i >= 0) now.set(i, b); });
      for (const i of this.order) {
        const b = now.get(i), h = this.parents[i];
        if (b !== undefined) {
          times(world.q, b * 4, back(set.still.q, b * 4), 0, d, 0); times(d, 0, this.was.q, i * 4, q, 0);
          if (h < 0 || h !== this.hangs[i]) { turned(d, 0, [0, 1, 2].map(c => this.was.p[i * 3 + c] - set.still.p[b * 3 + c]), 0, p, 0); for (let c = 0; c < 3; c++) p[c] += world.p[b * 3 + c]; this.local(all, i, this.parents, q, p, pose); } else {
            this.local(all, i, this.parents, q, null, pose);
            // It moves from its place in this model as far as it does from its place in the game's.
            if (free.has(b) && set.parents[b] >= 0) { turned(set.still.q, set.parents[b] * 4, [0, 1, 2].map(c => src.p[b * 3 + c] - rest.p[b * 3 + c]), 0, p, 0); turned(back(this.was.q, h * 4), 0, p, 0, p, 0); for (let c = 0; c < 3; c++) pose.p[i * 3 + c] += p[c]; }
          }
        }
        if (h < 0) { for (let c = 0; c < 4; c++) all.q[i * 4 + c] = pose.q[i * 4 + c]; for (let c = 0; c < 3; c++) all.p[i * 3 + c] = pose.p[i * 3 + c]; } else { times(all.q, h * 4, pose.q, i * 4, all.q, i * 4); turned(all.q, h * 4, pose.p, i * 3, all.p, i * 3); for (let c = 0; c < 3; c++) all.p[i * 3 + c] += all.p[h * 3 + c]; }
      }
      return pose;
    });
    return { time: clip.time, poses };
  }
  // borrow fits a free clip: the same turns, and steps as long as these legs are.
  borrow(name) {
    if (!free) return null;
    const still = this.floats && !/^(light|heavy|slash|strike|parry|use|reload|cast|ready)$/.test(name); if (still || (this.hold === "own" && name === "ready")) return free.clips[name] ? this.pose(this.shop) : null;
    const clip = free.clips[name], calm = free.clips.rest; if (!clip) return null;
    const n = free.bones.length, scale = this.tall / free.still.spots[free.at.get("pelvis") * 3 + 1], swap = b => b.replace(/_[LR]$/, s => s === "_L" ? "_R" : "_L"), hips = this.is("pelvis") * 3, tmp = new Float64Array(4);
    const order = this.order.filter(i => BODY.has(this.names[i]) && free.at.has(this.names[i]) && !(this.floats && (!/^(arm|hand)/.test(this.names[i]) || name === "ready" && this.free[i])));
    const poses = Array.from({ length: clip.frames }, (_, k) => {
      const pose = (this.floats ? this.shop : this.base).clone(), mine = new Map(), mid = Math.floor(k / clip.frames * calm.frames), aiming = clip.q.subarray(k * n * 4, (k + 1) * n * 4), resting = calm.q.subarray(mid * n * 4, (mid + 1) * n * 4), p = clip.p.subarray(k * 4, k * 4 + 4);
      const up = i => { if (i < 0) return [0, 0, 0, 1]; if (mine.has(i)) return mine.get(i); const out = new Float32Array(4); times(up(this.parents[i]), 0, pose.q, i * 4, out, 0); mine.set(i, out); return out; };
      for (const i of order) {
        const b = this.names[i], q = name === "ready" && (this.free[i] || this.hold === "none" && !/_R$/.test(b) || this.hold === "none" && !this.free.includes(true)) ? resting : aiming, mirror = this.mirror || (this.hold === "both" && /^(clavicle|arm|hand).*_L$/.test(b)), x = free.at.get(mirror ? swap(b) : b) * 4, s = mirror ? -1 : 1, out = new Float32Array(4);
        times([q[x], q[x + 1] * s, q[x + 2] * s, q[x + 3]], 0, this.turn.get(b)?.toArray() || [0, 0, 0, 1], 0, tmp, 0); times(tmp, 0, this.still.q, i * 4, out, 0);
        times(back(up(this.parents[i]), 0), 0, out, 0, pose.q, i * 4); mine.set(i, out);
      }
      if (this.floats) return pose;
      const root = this.parents[hips / 3], d = [p[0] * (this.mirror ? -1 : 1) * scale, p[1] * scale, p[2] * scale], spot = [0, 1, 2].map(c => this.still.p[hips + c] + d[c]); if (root >= 0) this.local(this.still, hips / 3, this.parents, up(hips / 3), spot, pose); else pose.p.set(spot, hips);
      this.lower(pose, p[3] * scale);
      return pose;
    });
    if (name === "ready" || name === "aim") poses.forEach(p => this.point(p));
    return { time: clip.time, poses };
  }
  // lower moves the hips so that the lower foot is this high over the floor.
  lower(pose, high) {
    if (!this.soles.length) return; const now = this.world(pose), h = this.is("pelvis"), low = Math.min(...this.soles.map(([i, y]) => now.p[i * 3 + 1] - y)), q = now.q.slice(h * 4, h * 4 + 4), p = [0, 1, 2].map(c => now.p[h * 3 + c]); p[1] += high - low;
    this.local(now, h, this.parents, q, p, pose);
  }
  // pose makes a clip of one pose: standing on the floor, turned so that the gun points ahead.
  pose(shop) {
    const pose = shop.clone(), h = this.is("pelvis"), world = this.world(pose), way = this.aims(world), yaw = way ? -Math.atan2(way[0], way[2]) : 0, out = new Float32Array(4);
    times([0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)], 0, world.q, h * 4, out, 0); this.local(world, h, this.parents, out, [this.still.p[h * 3], world.p[h * 3 + 1], this.still.p[h * 3 + 2]], pose);
    if (!this.floats) this.lower(pose, 0); return { time: 0, poses: [pose] };
  }
  aims(world) { if (!this.barrel) return null; const out = [0, 0, 0]; turned(world.q, this.barrel.on * 4, this.barrel.way, 0, out, 0); return out; }
  // point turns the hand so that what it holds points straight ahead.
  point(pose) {
    const i = this.gun, world = this.world(pose), way = this.aims(world); if (!way) return;
    const by = Q().setFromUnitVectors(V().set(...way), V().set(0, 0, 1)), turn = (k, q) => this.local(world, k, this.parents, q.multiply(Q().fromArray(world.q, k * 4)).toArray(), null, pose);
    turn(i, by.clone()); if (this.hold === "both") turn(this.is("hand_L"), Q().set(by.x, -by.y, -by.z, by.w)); // the other one is its mirror image
  }
}

// --- a hero ---
const ACTS = { cast: 3, light: 2, heavy: 2, parry: 2, dash: 2, use: 1, reload: 1 }; // which goes over which
const LONG = { cast: 1.1, light: 0.67, heavy: 0.75, parry: 1.1, dash: 0.7, use: 0.7, reload: 2.5 };
const ARMS = new Set(["reload", "use"]); // done with the arms alone
const BLADE = new Set(["hero_fencer", "hero_yamato"]), SWING = { light: "slash", heavy: "strike" }; // who fights with a sword

export class WebModel {
  constructor(gltf, cls) {
    this.object = cloneRigged(gltf.scene); this.materials = []; const own = new Map(), rig = this.rig = gltf.rig ||= new Rig(gltf, cls);
    this.object.traverse(o => {
      if (!o.isMesh) return;
      o.frustumCulled = false; const m = o.material, name = m.name;
      if (/outline/i.test(name)) { o.visible = false; return; }
      if (!own.has(m)) { own.set(m, finish(m.clone())); this.materials.push(own.get(m)); }
      o.material = own.get(m); shade(o.material, 1, null);
      if (o.material.userData.look.clear < 1 || o.material.userData.look.light) o.castShadow = false, o.userData.clear = true;
    });
    const nodes = new Map(); this.object.traverse(o => { if (!o.isMesh && !nodes.has(o.name)) nodes.set(o.name, o); }); this.nodes = rig.names.map(n => nodes.get(n));
    this.pose = rig.base.clone(); this.from = rig.base.clone(); this.under = rig.base.clone(); this.over = rig.base.clone(); this.all = new Pose(rig.n); this.out = new Pose(rig.n);
    this.key = ""; this.fade = 0; this.t = {}; this.act = null; this.hips = 0; this.tilt = V(); this.armed = 9; this.lift = 0;
    // The shop's own clip, for the roster.
    this.mixer = new THREE.AnimationMixer(this.object); this.shows = this.shows.bind(this); this.clip0 = gltf.animations[0];
    this.head = gltf.head ||= this.middle(gltf);
    if (this.materials.some(m => /_void$/.test(m.name))) { const s = stars(0.3); s.position.copy(this.head.at); this.nodes[rig.is("head")].add(s); this.materials.push(s.material); }
  }
  // middle finds the middle of the head, seen from its bone.
  middle(gltf) {
    const box = new THREE.Box3(), h = this.rig.is("head"), v = V(), skull = this.rig.names[h];
    gltf.scene.traverse(o => {
      if (!o.isSkinnedMesh) return; const k = o.skeleton.bones.findIndex(b => b.name === skull); if (k < 0) return;
      const { position, skinIndex, skinWeight } = o.geometry.attributes, to = o.skeleton.boneInverses[k].clone().multiply(o.bindMatrix);
      for (let i = 0; i < position.count; i += 3) if (skinIndex.getX(i) === k && skinWeight.getX(i) > 0.6) box.expandByPoint(v.fromBufferAttribute(position, i).applyMatrix4(to));
    });
    return { at: box.isEmpty() ? V() : box.getCenter(V()) };
  }
  headAt() { const o = this.nodes[this.rig.is("head")]; if (!o) return null; o.updateWorldMatrix(true, false); return this.head.at.clone().applyMatrix4(o.matrixWorld); }
  muzzle() { const b = this.rig.barrel, o = this.nodes[b ? b.on : this.rig.gun]; if (!o) return null; o.updateWorldMatrix(true, false); return V().set(...(b?.end || [0, 0, 0])).applyMatrix4(o.matrixWorld); }

  begin(kind, slot, dur) {
    const name = kind === "cast" && this.rig.clip("cast" + slot) ? "cast" + slot : kind === "cast" && packed(this.rig.cls) ? "use" : BLADE.has(this.rig.cls) && !packed(this.rig.cls) && SWING[kind] || kind;
    if (!ACTS[kind] || !this.rig.clip(name) || (this.act && ACTS[this.act.kind] > ACTS[kind] && this.act.t < 0.5)) return;
    const long = this.rig.clip(name).time || 0.4;
    this.act = { kind, name, t: 0, long: dur || Math.min(long, LONG[kind]), pace: dur ? long / dur : 1 };
  }
  stop() { this.act = null; this.armed = 9; }
  shows(state) { return !!this.rig.clip(state); }

  // read writes a clip as it is at t into a pose, between its frames.
  read(clip, t, loop, out) {
    const last = clip.poses.length - 1, x = !last ? 0 : loop ? (((t % clip.time) + clip.time) % clip.time) / clip.time * last : Math.min(1, Math.max(0, t / clip.time)) * last, f = Math.min(last, Math.floor(x)), a = clip.poses[f], b = clip.poses[Math.min(last, f + 1)], k = x - f;
    if (a === b || k < 1e-3) { out.copy(a); return; }
    mixed(a.q, b.q, k, out.q, this.rig.n); for (let i = 0; i < out.p.length; i++) out.p[i] = a.p[i] + (b.p[i] - a.p[i]) * k;
  }
  update(dt, s) {
    if (s.stage || !this.rig.clip("rest")) { // in the roster, or without clips: as the shop shows them
      if (this.clip0 && !this.shop) { this.shop = this.mixer.clipAction(this.clip0); this.shop.play(); }
      if (!s.frozen) this.mixer.update(dt || 0);
      return;
    }
    if (s.frozen || (!dt && this.key)) return;
    const rig = this.rig, held = s.state && rig.clip(s.state) ? s.state : "";
    this.armed = s.shooting || s.ready ? 0 : this.armed + dt;
    const armed = this.armed < 1.6, moving = s.moving && !s.air;
    if (held) this.act = null;
    if (this.act) { this.act.t += dt; if (this.act.t > this.act.long || (this.act.kind === "reload" && s.shooting)) this.act = null; }
    const act = this.act, whole = act && (act.kind === "dash" || !ARMS.has(act.kind) && !moving && !s.air); // with the whole body, unless the legs are busy
    // The hips turn to where the legs go while the chest stays on the target; further back than sideways they run backwards.
    // The game has a run for each of eight ways, and with its clips the hips stay as they are.
    const ways = ((Math.round(s.way / (Math.PI / 4)) % 8) + 8) % 8, stride = packed(rig.cls) && ways && rig.clip("run" + ways) ? "run" + ways : "run", rolls = act?.kind === "dash";
    if (moving) this.reverse = !rolls && Math.abs(s.way) > (this.reverse ? 1.4 : 1.8);
    const way = moving && (rolls || stride === "run") ? s.way - (this.reverse ? Math.sign(s.way) * Math.PI : 0) : 0; this.hips += (way * (rolls ? 1 : 0.8) - this.hips) * Math.min(1, dt * 10);
    const low = held || (whole ? act.name : s.air ? "air" : moving ? (armed || !rig.clip("jog") ? stride : "jog") : armed ? "ready" : "rest"), top = held || whole ? "" : act ? act.name : armed ? "ready" : rig.hold === "own" ? "ready" : "";
    const key = low + "|" + top; if (key !== this.key) { if (this.key) { this.from.copy(this.pose); this.fade = FADE; } if (!/^(run\d?|jog)$/.test(low) || !/^(run|jog)/.test(this.key)) this.t[low] = 0; if (top && !this.key.endsWith("|" + top)) this.t[top] ??= 0; this.key = key; }
    const base = rig.clip(low) || rig.clip("rest"), pace = /^(run\d?|jog)$/.test(low) ? Math.min(1.6, Math.max(0.55, s.pace || 1)) * (this.reverse ? -1 : 1) : 1;
    this.t[low] = (this.t[low] || 0) + dt * pace;
    const recoil = packed(rig.cls) && own[rig.cls].clips.shoot, when = (name, looped) => act?.name === name ? act.t * act.pace : name === "ready" && recoil ? s.since : looped, loops = name => act?.name !== name && !(name === "ready" && recoil);
    this.read(base, when(low, this.t[low]), loops(low), this.under);
    const pose = this.under, hips = rig.is("pelvis"), chest = rig.is("spine_0"), turn = [0, Math.sin(-this.hips / 2), 0, Math.cos(-this.hips / 2)], tmp = new Float32Array(4);
    if (top) {
      if (top !== low) this.t[top] = (this.t[top] || 0) + dt;
      this.read(rig.clip(top), when(top, this.t[top]), loops(top), this.over);
      // The upper body faces where it does in its own clip, whatever the hips do, and sways with them a little.
      const o = this.over, want = new Float32Array(4), sway = new Float32Array(4); times(o.q, hips * 4, o.q, chest * 4, want, 0); times(pose.q, hips * 4, pose.q, chest * 4, sway, 0);
      mixed(want, sway, armed || act ? 0.12 : 0.25, want, 1);
      for (let i = 0; i < rig.n; i++) if (rig.upper[i] && !(top === "ready" && rig.free[i] && !packed(rig.cls))) { for (let c = 0; c < 4; c++) pose.q[i * 4 + c] = o.q[i * 4 + c]; for (let c = 0; c < 3; c++) pose.p[i * 3 + c] = o.p[i * 3 + c]; }
      times(turn, 0, pose.q, hips * 4, tmp, 0); pose.q.set(tmp, hips * 4); times(back(pose.q, hips * 4), 0, want, 0, pose.q, chest * 4);
    } else if (Math.abs(this.hips) > 0.01) { times(turn, 0, pose.q, hips * 4, tmp, 0); pose.q.set(tmp, hips * 4); }
    if (this.fade > 0) { this.fade -= dt; const x = Math.max(0, this.fade / FADE), k = 1 - x * x * (3 - 2 * x); mixed(this.from.q, pose.q, k, this.pose.q, rig.n); for (let i = 0; i < pose.p.length; i++) this.pose.p[i] = this.from.p[i] + (pose.p[i] - this.from.p[i]) * k; } else this.pose.copy(pose);
    // Leaning into the run, and the kick of the last shot.
    this.tilt.lerp(V().set(s.lean[0], 0, -s.lean[1]), Math.min(1, dt * 8)); const steep = this.tilt.length();
    if (steep > 1e-3) this.object.quaternion.setFromAxisAngle(this.tilt.clone().divideScalar(steep), steep * 0.6); else this.object.quaternion.identity();
    this.lift += ((armed && !act && !held ? s.pitch || 0 : 0) - this.lift) * Math.min(1, dt * 18);
    this.show(this.lift + (s.shooting && !act && !packed(rig.cls) ? Math.max(0, 0.05 - s.since * 0.5) : 0), !!top && this.key.endsWith("ready") || low === "ready");
  }
  // show puts the pose on the model, with the gun raised by pitch and the other hand on it.
  show(pitch, aiming) {
    const rig = this.rig, out = this.out.copy(this.pose), all = this.all; rig.world(out, rig.parents, all);
    const about = (i, x) => { if (i < 0) return; const q = [Math.sin(-x / 2), 0, 0, Math.cos(-x / 2)], t = new Float32Array(4); times(q, 0, all.q, i * 4, t, 0); rig.local(all, i, rig.parents, t, null, out); rig.world(out, rig.parents, all); };
    if (Math.abs(pitch) > 0.002) { about(rig.is("spine_1") >= 0 ? rig.is("spine_1") : rig.is("spine_0"), pitch / 2); for (const s of SIDES) about(rig.is("arm_upper_" + s), pitch / 2); }
    if (aiming && rig.grip >= 0) this.reach(rig.hold === "bow" ? "R" : "L", rig.grip, out, all);
    for (const [i, near] of rig.cloth) {
      const p = [0, 0, 0], q = [0, 0, 0, 0], t = new Float32Array(4), d = new Float32Array(3), still = rig.still;
      for (const [b, w] of near) {
        times(all.q, b * 4, back(still.q, b * 4), 0, t, 0); turned(t, 0, [0, 1, 2].map(c => still.p[i * 3 + c] - still.p[b * 3 + c]), 0, d, 0); for (let c = 0; c < 3; c++) p[c] += (d[c] + all.p[b * 3 + c]) * w;
        const r = new Float32Array(4); times(t, 0, still.q, i * 4, r, 0); const sign = q[0] * r[0] + q[1] * r[1] + q[2] * r[2] + q[3] * r[3] < 0 ? -w : w; for (let c = 0; c < 4; c++) q[c] += r[c] * sign;
      }
      const l = Math.hypot(...q) || 1; rig.local(all, i, rig.hangs, q.map(v => v / l), p, out);
    }
    for (const i of rig.props) rig.local(all, i, rig.hangs, all.q.slice(i * 4, i * 4 + 4), all.p.slice(i * 3, i * 3 + 3), out);
    this.nodes.forEach((o, i) => { if (o) { o.quaternion.fromArray(out.q, i * 4); o.position.fromArray(out.p, i * 3); } });
  }
  // reach bends the arm so that its hand is at a bone of the gun.
  reach(side, to, out, all) {
    const rig = this.rig, [a, b, c] = ["arm_upper_", "arm_lower_", "hand_"].map(x => rig.is(x + side)), at = i => V().fromArray(all.p, i * 3); if (a < 0) return;
    const A = at(a), B = at(b), C = at(c), T = at(to), l1 = A.distanceTo(B), l2 = B.distanceTo(C), d = Math.min(A.distanceTo(T), (l1 + l2) * 0.999); if (C.distanceTo(T) < 0.01 || A.distanceTo(T) > (l1 + l2) * 1.25) return;
    const dir = T.clone().sub(A).normalize(), bend = B.clone().sub(A).addScaledVector(dir, -B.clone().sub(A).dot(dir)).normalize(), x = (l1 * l1 - l2 * l2 + d * d) / (2 * d), y = Math.sqrt(Math.max(0, l1 * l1 - x * x));
    const elbow = A.clone().addScaledVector(dir, x).addScaledVector(bend, y), hand = A.clone().addScaledVector(dir, d), was = Q().fromArray(all.q, c * 4);
    const aim = (i, from, now, then) => { const by = Q().setFromUnitVectors(now.sub(from).normalize(), then.sub(from).normalize()).multiply(Q().fromArray(all.q, i * 4)); rig.local(all, i, rig.parents, by.toArray(), null, out); rig.world(out, rig.parents, all); };
    aim(a, A.clone(), B.clone(), elbow.clone()); aim(b, at(b), at(c), hand.clone()); rig.local(all, c, rig.parents, was.toArray(), null, out); rig.world(out, rig.parents, all);
  }
}
