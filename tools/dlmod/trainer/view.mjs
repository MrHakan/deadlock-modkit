// The arena in 3D. The simulation's x and y are metres on the floor; here y is up, as in three.js.
// Heroes are the game's own models: read from the installed game through dlmod when it serves this
// page (with the player's mods and the game's clips), else the web copies of the shop's models,
// posed here. The effects are drawn schematically.

import { TICK } from "./engine.mjs";
import { moves } from "./moves.mjs";
import { EDGE } from "./motion.mjs";

let THREE, loader, cloneRigged, OrbitControls;
const TEAM = { me: 0xfff8ea, ally: 0x1f56b8, enemy: 0xb01e1a };
const KIND = { bullet: "#fff8ea", spirit: "#dcc4ff", melee: "#ffc98a", pure: "#ffffff", heal: "#a9f0a0" };

export async function load3D() {
  THREE = await import("three");
  ({ OrbitControls } = await import("three/addons/controls/OrbitControls.js"));
  const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
  const { MeshoptDecoder } = await import("three/addons/libs/meshopt_decoder.module.js");
  ({ clone: cloneRigged } = await import("three/addons/utils/SkeletonUtils.js"));
  loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
}

// --- models ---
const webModels = new Map();
function webModel(url) {
  if (!webModels.has(url)) webModels.set(url, loader.loadAsync(url).catch(e => { webModels.delete(url); throw e; }));
  return webModels.get(url);
}

const V = () => new THREE.Vector3(), Q = () => new THREE.Quaternion();

// WebModel is the shop's model with its one idle clip; arms and legs are posed over it.
class WebModel {
  constructor(gltf) {
    this.object = cloneRigged(gltf.scene);
    this.materials = [];
    const own = new Map();
    this.object.traverse(o => {
      if (!o.isMesh) return;
      o.frustumCulled = false;
      if (/outline|teeth/i.test(o.material.name)) { o.visible = o.material.name.includes("teeth"); return; }
      if (!own.has(o.material)) { const m = o.material.clone(); m.metalness = Math.min(m.metalness, 0.3); own.set(o.material, m); this.materials.push(m); }
      o.material = own.get(o.material);
    });
    this.mixer = new THREE.AnimationMixer(this.object);
    if (gltf.animations[0]) this.mixer.clipAction(gltf.animations[0]).play();
    this.mixer.update(0.05);
    this.bone = name => this.object.getObjectByName(name);
    this.arms = ["R", "L"].map(s => [this.bone("arm_upper_" + s), this.bone("arm_lower_" + s), this.bone("hand_" + s)]);
    this.legs = ["R", "L"].map(s => [this.bone("leg_upper_" + s), this.bone("leg_lower_" + s), this.bone("ankle_" + s) || this.bone("foot_" + s)]);
    this.back = [0, 1, 2].map(i => this.bone("spine_" + i)).filter(Boolean);
    this.tall = ["spine_0", "spine_1", "spine_2", "spine_3", "neck_0", "head"].map(this.bone).filter(Boolean);
    this.posed = [...this.arms.flat(), ...this.legs.flat(), ...this.tall].filter(Boolean).map(b => [b, b.quaternion.clone()]);
    this.w = { aim: 0, run: 0, cast: 0, swing: 0, air: 0 };
    this.phase = 0; this.hips = 0; this.tilt = V();
    this.mid = this.bone("pelvis")?.getWorldPosition(V()).setY(0) || V(); // some stand beside the middle of their model, and would circle it as they turn
    this.feet = [...this.legs.map(l => [l[2], 0.1]), ...["R", "L"].map(k => [this.bone("ball_" + k), 0.04])].filter(f => f[0]); // and how high each is over the sole
  }
  // lowest is how high the lower foot is over the floor they stand on.
  lowest() { const o = this.object.parent, y = o.getWorldPosition(V()).y, k = o.getWorldScale(V()).y; return Math.min(...this.feet.map(([f, over]) => (f.getWorldPosition(V()).y - y) / k - over)); }
  // turn points a bone at its child in a direction, as far as weight says.
  turn(bone, child, dir, weight) {
    if (!bone || !child || weight < 0.01) return;
    const a = bone.getWorldPosition(V()), b = child.getWorldPosition(V()).sub(a).normalize();
    const turn = Q().slerp(Q().setFromUnitVectors(b, dir), weight), parent = bone.parent.getWorldQuaternion(Q());
    bone.quaternion.copy(parent.clone().invert().multiply(turn.multiply(bone.getWorldQuaternion(Q()))));
    bone.updateWorldMatrix(false, true);
  }
  update(dt, s) {
    // The clip writes only the bones that it moves: the others would keep, and add up, the poses below.
    for (const [b, q] of this.posed) b.quaternion.copy(q);
    if (!s.frozen) this.mixer.update(dt);
    for (const [b, q] of this.posed) q.copy(b.quaternion);
    const w = this.w, ease = (k, to, speed = 10) => { w[k] += (to - w[k]) * Math.min(1, dt * speed); };
    ease("aim", s.shooting ? 1 : 0); ease("run", s.moving && !s.air ? 1 : 0); ease("air", s.air ? 1 : 0, 14); ease("cast", s.casting ? 1 : 0, 14); ease("swing", s.melee >= 0 ? 1 : 0, 18);
    // The hips turn to where the legs go while the chest stays on the target; further back than
    // sideways they run backwards. They lean into the run, and more when they speed up.
    if (s.moving) this.reverse = Math.abs(s.way) > (this.reverse ? 1.4 : 1.8);
    const way = s.moving ? s.way - (this.reverse ? Math.sign(s.way) * Math.PI : 0) : 0;
    this.hips += (way * 0.7 - this.hips) * Math.min(1, dt * 10); this.tilt.lerp(V().set(s.lean[0], 0, -s.lean[1]), Math.min(1, dt * 8));
    const o = this.object, steep = this.tilt.length();
    o.quaternion.setFromAxisAngle(V().set(0, 1, 0), -this.hips); if (steep > 1e-3) o.quaternion.premultiply(Q().setFromAxisAngle(this.tilt.clone().divideScalar(steep), steep));
    o.position.copy(this.mid).applyQuaternion(o.quaternion).negate(); o.position.y = w.run * (0.07 * Math.abs(Math.sin(this.phase)) - 0.05);
    o.updateWorldMatrix(true, true);
    const yaw = s.yaw, fwd = V().set(Math.sin(yaw), 0, Math.cos(yaw)), side = V().set(Math.cos(yaw), 0, -Math.sin(yaw)); // side is their left
    const mix = (f, l, u) => V().addScaledVector(fwd, f).addScaledVector(side, l).addScaledVector(V().set(0, 1, 0), u).normalize();
    if (Math.abs(this.hips) > 0.01) for (const b of this.back) {
      const up = V().set(0, 1, 0).applyQuaternion(b.parent.getWorldQuaternion(Q()).invert());
      b.quaternion.premultiply(Q().setFromAxisAngle(up, this.hips / this.back.length)); b.updateWorldMatrix(false, true);
    }
    // Some stand bent in the shop's pose: to run they straighten up.
    if (w.run + w.air > 0.01) this.tall.slice(1).forEach((b, i) => this.turn(this.tall[i], b, mix(0.18, 0, 1), Math.min(1, w.run + w.air) * 0.75));
    const [right, left] = this.arms;
    if (w.aim > 0.01) {
      this.turn(right[0], right[1], mix(1, -0.05, -0.35), w.aim); this.turn(right[1], right[2], mix(1, 0.08, 0.05), w.aim);
      this.turn(left[0], left[1], mix(1, -0.1, -0.45), w.aim * 0.8); this.turn(left[1], left[2], mix(1, -0.45, 0.05), w.aim * 0.8);
    }
    if (w.cast > 0.01) { this.turn(left[0], left[1], mix(1, 0.15, 0.5), w.cast); this.turn(left[1], left[2], mix(1, 0, 0.6), w.cast); }
    if (w.swing > 0.01) { const k = Math.max(0, s.melee), a = -1.2 + 3 * k; this.turn(right[0], right[1], mix(Math.sin(a) * 1.2 + 0.2, -Math.cos(a), 0.3 - 0.5 * k), w.swing); this.turn(right[1], right[2], mix(1, 0.6 * k, 0), w.swing * 0.8); }
    // a leg: how far the thigh swings forward along the way they go, and how far the knee bends.
    const along = this.hips / 0.7, f = [Math.cos(along), -Math.sin(along)], h = [Math.cos(this.hips), -Math.sin(this.hips)];
    const leg = ([hip, knee, foot], swing, bend, weight) => {
      const a = Math.sin(swing), c = Math.cos(swing), b = Math.sin(bend);
      this.turn(hip, knee, mix(f[0] * a, f[1] * a, -c), weight);
      this.turn(knee, foot, mix(f[0] * a * Math.cos(bend) - h[0] * b * c, f[1] * a * Math.cos(bend) - h[1] * b * c, -Math.cos(swing - bend)), weight);
    };
    if (w.run > 0.01) {
      const stride = Math.min(1, 0.35 + s.speed * 0.08), swing = 0.85 * stride; // longer and faster steps the faster they go
      if (!s.frozen) this.phase += dt * Math.PI * 2 * (0.75 + 0.11 * s.speed) * (this.reverse ? -1 : 1);
      this.legs.forEach((l, i) => { const p = this.phase + i * Math.PI; leg(l, 0.14 + swing * Math.sin(p), 0.2 + 1.55 * stride * Math.max(0, Math.cos(p + 0.3)), w.run); });
      // Who crouches in the pose has longer legs when they run, and who sits in it floats: both run on the floor.
      if (this.feet.length) { const low = this.lowest(); o.position.y -= w.run * (low < 0 ? low : Math.max(0, low - 0.26)); } // in the air for a moment at each step
      // Arms swing against the legs, unless they have something to do.
      const free = w.run * (1 - w.aim) * (1 - w.cast) * (1 - w.swing) * 0.7;
      this.arms.forEach((arm, i) => { const a = -Math.sin(this.phase + i * Math.PI) * 0.7 * stride, out = i ? 0.22 : -0.22; this.turn(arm[0], arm[1], mix(Math.sin(a), out, -Math.cos(a)), free); this.turn(arm[1], arm[2], mix(1, -out * 0.8, 0.15 + a * 0.8), free); });
    }
    if (w.air > 0.01) { leg(this.legs[0], 0.95, 1.5, w.air); leg(this.legs[1], -0.25, 0.9, w.air); }
  }
}

const decode = (b64, Kind) => new Kind(Uint8Array.from(atob(b64), c => c.charCodeAt(0)).buffer);
function mul(a, b) {
  const o = new Array(12);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) o[r * 4 + c] = a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c] + (c === 3 ? a[r * 4 + 3] : 0);
  return o;
}
function inverse(m) { // rotation and uniform scale
  const s2 = m[0] * m[0] + m[4] * m[4] + m[8] * m[8] || 1, q = [m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0].map(x => x / s2);
  for (let r = 0; r < 3; r++) q[r * 4 + 3] = -(q[r * 4] * m[3] + q[r * 4 + 1] * m[7] + q[r * 4 + 2] * m[11]);
  return q;
}

const FADE = 0.13; // seconds from one clip to the next
const LONGEST = 1.7; // of a clip of something done once
const ACTS = { cast: 3, light: 2, heavy: 2, parry: 2, use: 1, reload: 1 }; // which goes over which

// loadClip asks dlmod for a clip once; every frame of it is each bone's skinning matrix.
function loadClip(d, name) {
  if (!d.clips.has(name)) {
    const entry = { clip: null }; d.clips.set(name, entry);
    entry.wait = d.api("clip", { hero: d.id, clip: name, over: "", mask: "", ik: true, inUse: true, edit: null }).then(r => {
      const m = decode(r.matrices, Float32Array), n = d.sk.names.length, nb = r.bones.length, at = r.bones.map(b => d.at[b] ?? -1), frames = [];
      d.driven ||= new Set(at.filter((b, k) => b >= 0 && r.parents[k] >= 0));
      const many = Math.min(r.frames, 60); // a long idle does with every other frame
      for (let n0 = 0; n0 < many; n0++) {
        const f = many < 2 ? 0 : Math.round(n0 * (r.frames - 1) / (many - 1));
        const skin = new Array(n).fill(null), out = new Float32Array(n * 16);
        for (let k = 0; k < nb; k++) if (at[k] >= 0 && r.parents[k] >= 0) skin[at[k]] = mul(Array.from(m.subarray((f * nb + k) * 12, (f * nb + k + 1) * 12)), d.inv[at[k]]);
        for (let i = 0; i < n; i++) {
          if (!skin[i]) skin[i] = (d.sk.parents[i] >= 0 && skin[d.sk.parents[i]]) || [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
          const a = skin[i], o = i * 16;
          for (let c = 0; c < 4; c++) for (let row = 0; row < 3; row++) out[o + c * 4 + row] = a[row * 4 + c];
          out[o + 15] = 1;
        }
        frames.push(out);
      }
      if (frames.length) entry.clip = { frames, duration: Math.max(r.duration, 1e-3) };
    }).catch(e => { d.error ||= `${name}: ${e.message}`; });
  }
  return d.clips.get(name);
}
// upper tells the bones above the hips, which shoot and cast while the legs run. Most guns, and
// what else a hero holds, hang from the root and not from the hand.
export function upper(sk) {
  const spine = sk.names.findIndex(n => /(^|_)spine_?0?$/i.test(n)), hips = spine < 0 ? -1 : sk.parents[spine];
  const chain = i => { const out = []; for (; i >= 0; i = sk.parents[i]) out.push(i); return out; }, below = new Set(chain(hips));
  return { hips, bones: sk.names.map((name, i) => {
    if (hips < 0 || below.has(i)) return false;
    const up = chain(i);
    return up.includes(spine) || up.some(b => below.has(b)) && !up.some(b => b === hips || sk.names[b] === "pelvis" || !below.has(b) && /^(leg|foot|attach|\$)/i.test(sk.names[b]));
  }) };
}
// loose finds the bones no clip moves and that hang from none it does: the cloth of coats and
// skirts, which the game simulates. Here each goes along with the parts of the body nearest to it.
const LIMBS = [["pelvis", "spine_0"], ["spine_0", "spine_1"], ["spine_1", "spine_2"], ["spine_2", "spine_3"], ["spine_3", "neck_0"], ["neck_0", "head"], ["head", "head"], ...["L", "R"].flatMap(s => [["clavicle_" + s, "arm_upper_" + s], ["arm_upper_" + s, "arm_lower_" + s], ["arm_lower_" + s, "hand_" + s], ["leg_upper_" + s, "leg_lower_" + s], ["leg_lower_" + s, "ankle_" + s]])];
export function loose(sk, driven) {
  const at = new Map(sk.names.map((n, i) => [n, i])), spot = i => [3, 7, 11].map(k => sk.world[i * 12 + k]);
  const limbs = LIMBS.filter(([a, b]) => driven.has(at.get(a)) && at.has(b)).map(([a, b]) => [at.get(a), spot(at.get(a)), spot(at.get(b))]);
  const far = (p, a, b) => { const ab = b.map((v, k) => v - a[k]), n = ab.reduce((s, v) => s + v * v, 0), t = n ? Math.min(1, Math.max(0, ab.reduce((s, v, k) => s + v * (p[k] - a[k]), 0) / n)) : 0; return Math.hypot(...p.map((v, k) => v - a[k] - ab[k] * t)); };
  const out = [];
  if (limbs.length) for (let i = 0; i < sk.names.length; i++) {
    let up = i; while (up >= 0 && !driven.has(up)) up = sk.parents[up];
    if (up >= 0) continue;
    const near = limbs.map(([b, from, to]) => [b, 1 / (far(spot(i), from, to) ** 2 + 0.1)]).sort((x, y) => y[1] - x[1]).slice(0, 3), sum = near.reduce((s, x) => s + x[1], 0);
    out.push([i, near.map(([b, w]) => [b, w / sum])]);
  }
  return out;
}

// GameModel is the hero as the installed game has them, playing the game's clips. dlmod reads both
// (studio_tune.go, studio_clips.go).
class GameModel {
  static async read(api, id, hints) {
    const r = await api("stage/hero", { hero: id }), sk = r.skeleton, list = await api("clips", { hero: id }), found = moves(list.clips, hints);
    const d = { id, api, r, sk, moves: found, masked: list.suggest || {}, clips: new Map(), error: "", at: Object.fromEntries(sk.names.map((n, i) => [n, i])), inv: sk.names.map((_, i) => inverse(sk.world.slice(i * 12, i * 12 + 12))) };
    d.upper = upper(sk);
    // Without a clip to stand in, the hero would be the lifeless model: the online one is better.
    if (!found.idle) throw new Error(`no idle among the ${list.clips.length} clips in ${list.folder}`);
    if (await loadClip(d, found.idle).wait, !loadClip(d, found.idle).clip) throw new Error(d.error);
    d.loose = loose(sk, d.driven);
    // The first time, dlmod unpacks the hero's skin, which takes a while: the hero stands grey until then.
    d.textures = api("skin", { hero: id }).then(s => s.textures).catch(() => []);
    return d;
  }
  constructor(d) {
    this.d = d;
    const n = d.sk.names.length;
    this.pose = this.clip(d.moves.idle).frames[0];
    const skeleton = new THREE.Skeleton(Array.from({ length: n }, () => new THREE.Bone()), Array.from({ length: n }, () => new THREE.Matrix4()));
    const own = this;
    skeleton.update = function () { this.boneMatrices.set(own.pose); if (this.boneTexture) this.boneTexture.needsUpdate = true; };
    const body = new THREE.Group();
    body.rotation.x = -Math.PI / 2; body.scale.setScalar(0.0254); // the game: inches, z up, facing +x
    this.object = new THREE.Group(); this.object.rotation.y = -Math.PI / 2; this.object.add(body);
    this.materials = [];
    for (const p of d.r.parts) {
      const g = p.geometry ||= (() => {
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.BufferAttribute(decode(p.positions, Float32Array), 3)); g.setAttribute("uv", new THREE.BufferAttribute(decode(p.uvs, Float32Array), 2));
        g.setIndex(new THREE.BufferAttribute(decode(p.indices, Uint32Array), 1)); g.computeVertexNormals();
        g.setAttribute("skinIndex", new THREE.BufferAttribute(decode(p.bones, Uint16Array), 4)); g.setAttribute("skinWeight", new THREE.BufferAttribute(decode(p.weights, Float32Array), 4));
        return g;
      })();
      const m = new THREE.MeshStandardMaterial({ color: 0x8a8780, roughness: 0.8 });
      d.textures.then(list => {
        const pic = list.find(x => x.channel === "color" && x.materials.includes(p.material));
        if (!pic) return;
        m.map = pic.texture ||= new THREE.TextureLoader().load(d.api.url("skin/picture", { hero: d.id, file: pic.file, which: "yours", size: 1024 }));
        m.map.flipY = false; m.map.colorSpace = THREE.SRGBColorSpace; m.color.setHex(0xffffff); m.needsUpdate = true;
      });
      const mesh = new THREE.SkinnedMesh(g, m);
      // The bones' matrices are the skinning matrices alone. In three.js's usual "attached" mode they
      // would have to hold the scale, turn and place of the groups above as well; "detached" keeps those.
      mesh.bindMode = THREE.DetachedBindMode; mesh.bind(skeleton, new THREE.Matrix4()); mesh.frustumCulled = false;
      body.add(mesh); this.materials.push(m);
    }
    this.base = { name: d.moves.idle, t: 0 }; this.act = null; this.shootT = 0; this.key = ""; this.fade = 0;
    this.out = new Float32Array(n * 16); this.from = new Float32Array(n * 16); this.top = new Float32Array(n * 16);
    const m = d.moves; for (const name of [m.shoot, m.run[0], ...m.cast, m.light, m.heavy, m.reload, ...m.run, m.parry, m.use]) this.clip(name);
  }
  clip(name) { return name ? loadClip(this.d, name).clip : null; }
  // begin plays what is done once: a cast, a melee, a parry, an item or a reload, which takes dur.
  begin(kind, slot, dur) {
    const m = this.d.moves, name = kind === "cast" ? m.cast[slot] : m[kind];
    if (!name || (this.act && ACTS[this.act.kind] > ACTS[kind] && this.act.t < 0.5)) return;
    this.clip(name); this.act = { kind, name, t: 0, dur };
  }
  stop() { this.act = null; }
  shows(state) { return !!this.clip(this.d.moves[state]); }
  // sample writes the clip as it is at t into out, between its frames.
  sample(clip, t, loop, out) {
    const last = clip.frames.length - 1, x = loop ? (t % clip.duration) / clip.duration * last : Math.min(1, t / clip.duration) * last, f = Math.min(last, Math.floor(x)), k = x - f, a = clip.frames[f], b = clip.frames[Math.min(last, f + 1)];
    for (let i = 0; i < out.length; i++) out[i] = a[i] + (b[i] - a[i]) * k;
  }
  update(dt, s) {
    if (s.frozen || !dt) return;
    const m = this.d.moves, held = s.state && this.clip(m[s.state]) ? m[s.state] : "";
    let base = held || m.idle;
    if (!held && s.moving) { const way = m.run[((Math.round(s.way / (Math.PI / 4)) % 8) + 8) % 8]; base = this.clip(way) ? way : this.clip(m.run[0]) ? m.run[0] : base; }
    if (base !== this.base.name) this.base = { name: base, t: m.run.includes(base) && m.run.includes(this.base.name) ? this.base.t : 0 };
    this.base.t += dt * (m.run.includes(base) ? s.air ? 0.3 : Math.min(1.7, Math.max(0.6, s.pace)) : 1); // the steps keep up with the ground
    if (held) this.act = null;
    // Over it goes what they do: something done once, or shooting, held a moment after the last shot.
    let over = null, t = 0;
    if (this.act) {
      const a = this.act, c = this.clip(a.name), whole = a.dur || Math.min(c?.duration || 0.5, LONGEST), done = a.kind === "reload" && s.since < 0.1;
      a.t += dt;
      if (a.t > whole || done) this.act = null; else if (c) { over = c; t = a.dur ? a.t / a.dur * c.duration : a.t; }
    }
    const shoot = !held && !over && s.since < 0.9 && this.clip(m.shoot);
    if (shoot) { if (s.shot !== this.shot && this.shootT >= shoot.duration) this.shootT = 0; this.shot = s.shot; over = shoot; t = this.shootT; this.shootT += dt; } else this.shootT = 9;
    const overName = over && (this.act?.name || m.shoot), key = `${base}|${overName}`;
    if (key !== this.key || (this.act && this.act !== this.was)) { if (this.key) { this.from.set(this.pose); this.fade = FADE; } this.key = key; }
    this.was = this.act;
    const out = this.out, under = this.clip(base);
    if (!under) return;
    if (over && !s.moving && !this.d.masked[overName]) this.sample(over, t, false, out);
    else {
      this.sample(under, this.base.t, true, out);
      if (over) { // the legs stay with what is under; the upper body moves along with the hips
        const { bones, hips } = this.d.upper; this.sample(over, t, false, this.top);
        const p = [0, 1, 2].map(r => { const i = hips * 16, w = this.d.sk.world, h = hips * 12, x = w[h + 3], y = w[h + 7], z = w[h + 11], at = q => q[i + r] * x + q[i + 4 + r] * y + q[i + 8 + r] * z + q[i + 12 + r]; return at(out) - at(this.top); });
        for (let b = 0; b < bones.length; b++) if (bones[b]) { const i = b * 16; for (let c = 0; c < 12; c++) out[i + c] = this.top[i + c]; for (let r = 0; r < 3; r++) out[i + 12 + r] = this.top[i + 12 + r] + p[r]; }
      }
    }
    for (const [i, near] of this.d.loose) for (let c = 0; c < 16; c++) { let v = 0; for (const [b, w] of near) v += out[b * 16 + c] * w; out[i * 16 + c] = v; }
    if (this.fade > 0) { this.fade -= dt; const k = Math.max(0, this.fade / FADE); for (let i = 0; i < out.length; i++) out[i] += (this.from[i] - out[i]) * k; }
    this.pose = out; this.playing = overName || base;
  }
}

class Figure { // stands in until, or in case, no model loads
  constructor(color) {
    this.object = new THREE.Group();
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.7 });
    const add = (g, x, y, z) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); this.object.add(o); return o; };
    add(new THREE.CapsuleGeometry(0.34, 1, 6, 14), 0, 1, 0); add(new THREE.SphereGeometry(0.24, 16, 12), 0, 2, 0);
    this.gun = add(new THREE.BoxGeometry(0.09, 0.12, 0.7), -0.36, 1.35, 0.4);
    this.materials = [m];
  }
  update(dt, s) { this.gun.rotation.x = s.shooting ? 0 : 0.9; }
}

// --- the arena ---
const FOV = 36; // of the arena's camera
const FASTEST = 120; // m/s: most guns' bullets are five times as fast, and gone before you see them
const HEAD = 0.21, NEAR = 0.3; // metres round the middle of a head, and how far off the crosshair, in radians, abilities and items still find someone
let STREAK, BALL, CORE, HOT; // the bullets' shapes, made once three.js is here
// ray is how far along a line of sight it meets a capsule from a to b, or 1e9 if it does not.
export function ray(eye, way, a, b, radius) {
  const ab = b.clone().sub(a), from = eye.clone().sub(a), long = ab.lengthSq(), k = way.dot(ab), d = way.dot(from), e = ab.dot(from), gap = long - k * k;
  const s = long ? Math.min(1, Math.max(0, gap > 1e-9 ? (e - k * d) / gap : 0)) : 0, t = k * s - d; if (t <= 0) return 1e9;
  const off = from.addScaledVector(way, t).addScaledVector(ab, -s).length();
  return off > radius ? 1e9 : t - Math.sqrt(radius * radius - off * off);
}
export class View {
  constructor(el, options) {
    STREAK ||= new THREE.CylinderGeometry(1, 0.55, 1, 7); BALL ||= new THREE.IcosahedronGeometry(1, 1); CORE ||= new THREE.MeshBasicMaterial({ color: 0xfffdf4 }); HOT ||= new THREE.MeshBasicMaterial({ color: 0xffe08a });
    this.el = el; this.o = options; this.actors = new Map(); this.fx = []; this.zones = new Map(); this.icons = new Map(); this.sums = new Map(); this.pov = null; this.focus = null; this.clock = 0; this.pad = { left: 0, right: 0, bottom: 0 };
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true });
    r.setPixelRatio(Math.min(devicePixelRatio, 2)); r.outputColorSpace = THREE.SRGBColorSpace; r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
    el.prepend(r.domElement);
    const scene = this.scene = new THREE.Scene(); this.color = new THREE.Color(options.floor()); scene.background = this.color; scene.fog = new THREE.Fog(this.color, 45, 120); scene.fog.color = this.color;
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 400);
    this.sky = new THREE.HemisphereLight(0xffffff, 0x888888, 2.6); scene.add(this.sky);
    const sun = new THREE.DirectionalLight(0xfff1dc, 2.4); sun.position.set(-12, 22, 14); sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, far: 70 }); scene.add(sun, sun.target); this.sun = sun;
    // One seamless sheet of the item's color: floor and sky are the background, only shadows and range arcs show on it.
    const floor = new THREE.Mesh(new THREE.CircleGeometry(75, 72), new THREE.ShadowMaterial({ color: 0x1b1513, opacity: 0.3 }));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
    this.arcs = new THREE.Group(); this.arcs.rotation.x = -Math.PI / 2; this.arcs.position.y = 0.01; scene.add(this.arcs); // every 5 m from you
    for (let m = 5; m <= 40; m += 5) this.arcs.add(new THREE.Mesh(new THREE.RingGeometry(m - 0.025, m + 0.025, 128), new THREE.MeshBasicMaterial({ color: 0x1b1513, transparent: true, opacity: m % 10 ? 0.1 : 0.2, depthWrite: false })));
    // Marks that stay where they are, so that you see yourself move, and the line where the arena ends.
    const ink = opacity => new THREE.MeshBasicMaterial({ color: 0x1b1513, transparent: true, opacity, depthWrite: false }), spots = [];
    for (let x = -68; x <= 68; x += 4) for (let y = -68; y <= 68; y += 4) if (Math.hypot(x, y) < EDGE - 1) spots.push([x, y]);
    const marks = new THREE.InstancedMesh(new THREE.ShapeGeometry(new THREE.Shape([[-0.2, -0.02], [-0.02, -0.02], [-0.02, -0.2], [0.02, -0.2], [0.02, -0.02], [0.2, -0.02], [0.2, 0.02], [0.02, 0.02], [0.02, 0.2], [-0.02, 0.2], [-0.02, 0.02], [-0.2, 0.02]].map(p => new THREE.Vector2(...p)))), ink(0.3), spots.length);
    spots.forEach(([x, y], i) => marks.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, y, 0))); marks.frustumCulled = false;
    const ground = new THREE.Group(); ground.add(marks, new THREE.Mesh(new THREE.RingGeometry(EDGE, EDGE + 0.15, 180), ink(0.4))); ground.rotation.x = -Math.PI / 2; ground.position.y = 0.008; scene.add(ground);
    this.controls = new OrbitControls(this.camera, r.domElement);
    Object.assign(this.controls, { enableDamping: true, maxPolarAngle: 1.52, minDistance: 3, maxDistance: 70 }); this.controls.target.set(4, 1, 0);
    this.numbers = document.createElement("div"); this.numbers.className = "numbers"; el.append(this.numbers);
    const size = () => { const b = el.getBoundingClientRect(); if (!b.width || !b.height) return; r.setSize(b.width, b.height); this.camera.aspect = b.width / b.height; this.inset(this.pad); if (this.shot && !this.held) this.frame(...this.shot); };
    this.controls.addEventListener("start", () => { this.goal = null; this.held = true; options.grabbed?.(this); });
    new ResizeObserver(size).observe(el); size();
  }

  reset(units) {
    for (const f of this.fx.splice(0)) this.scene.remove(f.obj);
    for (const z of this.zones.values()) this.scene.remove(z.obj);
    this.zones.clear(); this.numbers.innerHTML = ""; this.sums.clear();
    const keep = new Set(units.map(u => u.id));
    for (const [id, a] of this.actors) { const u = units.find(u => u.id === id); if (!keep.has(id) || a.hero !== u.hero.cls || a.role !== u.role) { this.scene.remove(a.root); this.actors.delete(id); } }
    for (const u of units) {
      let a = this.actors.get(u.id);
      if (!a) this.actors.set(u.id, a = this.actor(u));
      a.model?.stop?.();
      Object.assign(a, { melee: null, cast: null, x: u.x, z: u.y, px: u.x, pz: u.y, v: [0, 0], push: [0, 0], off: [0, 0], leapt: -1, shot: -9, y: 0, fall: 0, scale: 1 });
    }
  }
  // inset says how much of the picture's edges lies under the page: the camera keeps clear of it. With a top, it looks at the middle of what is left; without, heads just stay under the buttons.
  inset(pad) {
    const moved = ["left", "right", "bottom", "top"].some(k => pad[k] !== this.pad[k]); this.pad = pad;
    const { clientWidth: w, clientHeight: h } = this.renderer.domElement;
    if (w && h) this.camera.setViewOffset(w, h, (pad.right - pad.left) / 2, (pad.bottom - (pad.top || 0)) / 2, w, h);
    if (moved && this.shot && !this.held) this.frame(...this.shot);
  }
  // frame steps back until all of them fit, with room for the names over them; id is who the card is about.
  frame(units, id) {
    this.shot = [units, id]; if (this.drive) return; this.held = false; this.middle = null; this.mine = false; this.chase = 0;
    const box = new THREE.Box3(), spots = units.flatMap(u => [V().set(u.x, 0, u.y), V().set(u.x, 3.1, u.y)]); for (const p of spots) box.expandByPoint(p);
    const el = this.renderer.domElement, w = el.clientWidth, h = el.clientHeight, one = units.length > 1 && units.find(u => u.id === id), target = box.getCenter(V());
    if (one) target.lerp(V().set(one.x, target.y, one.y), 0.15);
    const eye = this.camera.clone(), top = this.pad.top ?? (w > 820 ? 90 : 62);
    const fits = (away, d) => {
      eye.position.copy(target).addScaledVector(away, d); eye.lookAt(target); eye.updateMatrixWorld();
      return spots.every(p => { const q = p.clone().project(eye), x = (q.x + 1) / 2 * w, y = (1 - q.y) / 2 * h; return q.z < 1 && x > this.pad.left + 76 && x < w - this.pad.right - 76 && y > top && y < h - this.pad.bottom - 24; });
    };
    // Of a few sides to look from, the one that keeps them furthest apart.
    let best = null;
    for (const [x, z] of [[-0.45, 0.84], [-0.72, 0.62], [-0.15, 0.94], [-0.72, -0.62]]) {
      const away = V().set(x, 0.32, z).normalize(); let d = 8; while (d < 90 && !fits(away, d)) d *= 1.05;
      const at = units.map(u => V().set(u.x, 1, u.y).project(eye)); let apart = 9;
      at.forEach((p, i) => at.slice(i + 1).forEach(q => { apart = Math.min(apart, Math.hypot((p.x - q.x) * w / h, p.y - q.y)); }));
      if (!best || apart > best.apart * 1.25) best = { apart, at: V().copy(target).addScaledVector(away, d) };
    }
    this.goal = { target, at: best.at };
    if (!this.placed || matchMedia("(prefers-reduced-motion: reduce)").matches) { this.placed = true; this.controls.target.copy(target); this.camera.position.copy(this.goal.at); this.goal = null; }
  }

  actor(u) {
    const root = new THREE.Group(), lean = new THREE.Group(), color = TEAM[u.role]; root.add(lean); this.scene.add(root);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.74, 40), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85 })); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.03; root.add(ring);
    const shell = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 18), new THREE.MeshBasicMaterial({ color: 0xd8c08a, transparent: true, opacity: 0, depthWrite: false })); shell.scale.set(0.95, 1.4, 0.95); shell.position.y = 1.25; root.add(shell);
    const a = { root, lean, ring, shell, hero: u.hero.cls, role: u.role, yaw: 0 };
    const put = (model, from) => {
      if (this.actors.get(u.id) !== a && this.actors.has(u.id)) return;
      lean.clear(); lean.add(model.object); a.model = model; a.from = from;
      model.object.traverse(o => { if (o.isMesh) o.castShadow = true; });
      this.o.loaded?.();
    };
    put(new Figure(color), "figure");
    this.model(u.hero).then(([m, from]) => put(m, from)).catch(() => this.o.loaded?.());
    return a;
  }
  async model(hero) {
    const id = hero.cls.slice(5);
    if (this.o.game?.heroes.has(id)) {
      try { return [new GameModel(await (this.gameModels ||= new Map()).get(id) || await this.gameModels.set(id, GameModel.read(this.o.game.api, id, this.o.hints(hero.cls))).get(id)), "game"]; }
      catch (e) { this.gameModels.delete(id); (this.failed ||= new Map()).set(hero.cls, e.message); }
    }
    return [new WebModel(await webModel(this.o.assets + hero.model)), "web"];
  }

  // --- effects ---
  add(obj, dur, update) { this.scene.add(obj); this.fx.push({ obj, t: 0, dur, update }); update?.(0); return obj; }
  chest(id, up = 1.45) { const a = this.actors.get(id); return a ? V().set(a.root.position.x, a.root.position.y + up * a.scale, a.root.position.z) : V(); }
  // bullets fly from the gun to where the shot goes: one streak for each pellet, in the hero's color,
  // as fast as the gun's own but never too fast to see. One geometry serves them all.
  bullets(e, sim) {
    const a = this.actors.get(e.from), u = sim.unit(e.from), to = e.to && this.actors.get(e.to); if (!a || !u) return;
    const gun = u.hero.gun, by = e.from === "me" && u.aim, from = this.muzzle(a), end = by ? V().set(...u.aim.point) : to ? this.chest(e.to, e.crit ? 1.72 : 1.25) : null; if (!end) return;
    const way = end.clone().sub(from), far = way.length(); if (far < 0.3) return; way.divideScalar(far);
    if (e.miss && !by) { end.addScaledVector(way, 14).add(V().set(Math.random() - 0.5, Math.random() * 0.5, Math.random() - 0.5).multiplyScalar(2.4)); }
    const thick = Math.min(0.2, Math.max(0.035, (gun.radius || 0.08) * 0.45)) * (gun.bullets > 1 ? 0.6 : 1), fast = Math.min(FASTEST, gun.speed || FASTEST) * (1 + (u.S.bulletSpeed || 0)), n = Math.min(9, gun.bullets);
    const shine = this.glow(u.hero.color), side = V().crossVectors(way, V().set(0, 1, 0)).normalize(), up = V().crossVectors(side, way);
    for (let i = 0; i < n; i++) {
      const turn = i * 2.4, off = n > 1 ? 0.045 * Math.sqrt(i / n) * far : 0, goal = end.clone().addScaledVector(side, Math.cos(turn) * off).addScaledVector(up, Math.sin(turn) * off), span = from.distanceTo(goal), long = Math.min(span, Math.max(thick * 2, fast * 0.014));
      const m = new THREE.Group(), core = new THREE.Mesh(STREAK, e.crit ? HOT : CORE), halo = new THREE.Mesh(STREAK, shine); core.scale.set(thick, long, thick); halo.scale.set(thick * 2.3, long * 1.25, thick * 2.3); halo.renderOrder = 1; core.renderOrder = 2; m.add(halo, core);
      m.quaternion.setFromUnitVectors(V().set(0, 1, 0), goal.clone().sub(from).normalize());
      const dur = Math.max(0.03, span / fast); this.add(m, dur, k => m.position.copy(from).lerp(goal, Math.max(long / 2 / span, k)));
      if (!i) this.fx.at(-1).end = () => this.spark(goal, shine, e.miss ? 0.1 : e.crit ? 0.3 : 0.18);
    }
    this.spark(from, shine, 0.16);
  }
  spark(at, material, size) { const m = new THREE.Group(), core = new THREE.Mesh(BALL, CORE), halo = new THREE.Mesh(BALL, material); core.scale.setScalar(0.55); core.renderOrder = 2; halo.renderOrder = 1; m.add(halo, core); m.position.copy(at); this.add(m, 0.09, k => m.scale.setScalar(size * (1 - k * 0.7))); }
  glow(color) { const key = color.join(); this.glows ||= new Map(); if (!this.glows.has(key)) { const c = new THREE.Color().setRGB(...color.map(v => v / 255), THREE.SRGBColorSpace), hsl = c.getHSL({}); c.setHSL(hsl.h, Math.min(1, hsl.s * 1.6), Math.min(0.36, Math.max(0.24, hsl.l))); this.glows.set(key, new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.75, depthWrite: false })); } return this.glows.get(key); }
  // muzzle is where an actor's bullets leave the gun, or about there if their model cannot tell.
  muzzle(a) { const p = a.root.position, s = a.scale, [x, z] = [Math.sin(a.yaw), Math.cos(a.yaw)]; return a.model?.muzzle?.() || V().set(p.x + (x * 0.75 - z * 0.24) * s, p.y + 1.38 * s, p.z + (z * 0.75 + x * 0.24) * s); }
  headAt(a) { const p = a.root.position, x = Math.sin(a.yaw), z = Math.cos(a.yaw); return a.model?.headAt?.() || V().set(p.x + x * 0.05, p.y + 1.72 * a.scale, p.z + z * 0.05); }

  // --- controlling a hero ---
  // drive is set while you control your hero: yaw and pitch are where you look, fov is how wide, in
  // the game's own degrees, and sights how wide with the gun raised, or 0. The camera stands where
  // the game has it (citadel_camera_height, citadel_camera_offset and cam_idealdist, in metres).
  look() { const d = this.drive, c = Math.cos(d.pitch); return V().set(Math.sin(d.yaw) * c, Math.sin(d.pitch), Math.cos(d.yaw) * c); }
  shoulder(dt) {
    const a = this.actors.get("me"), d = this.drive, way = this.look(), p = a.root.position;
    this.wide = (this.wide || d.fov) + ((d.sights || d.fov) - (this.wide || d.fov)) * (1 - Math.exp(-dt * 18));
    const fov = 2 * Math.atan(Math.tan(this.wide * Math.PI / 360) * 0.75) * 180 / Math.PI; // the game counts it across a 4:3 screen
    if (Math.abs(fov - this.camera.fov) > 0.01) { this.camera.fov = fov; this.camera.updateProjectionMatrix(); }
    const at = V().set(p.x - Math.cos(d.yaw) * 0.635, p.y + 1.6 * a.scale, p.z + Math.sin(d.yaw) * 0.635);
    const back = way.y > 0 ? Math.min(3.81, (at.y - 0.25) / way.y) : 3.81; // never under the floor
    this.camera.position.copy(at).addScaledVector(way, -back); this.controls.target.copy(at); this.camera.lookAt(at.add(way)); this.camera.updateMatrixWorld();
    this.middle = null; this.light(p);
  }
  // letGo gives the camera back to the arena.
  letGo() { this.drive = null; this.wide = 0; this.camera.fov = FOV; this.camera.updateProjectionMatrix(); }
  // aim says what is under the crosshair: whom a shot would hit and whether in the head, where it
  // ends, and who is nearest to the crosshair.
  aim(sim) {
    const me = sim.unit("me"), way = this.look(), eye = this.camera.position, start = this.behind(me), out = { on: null, crit: false, near: null, yaw: this.drive.yaw };
    let best = way.y < -0.01 ? Math.min(90, -eye.y / way.y) : 90, close = NEAR;
    for (const u of sim.enemiesOf(me)) {
      const a = this.actors.get(u.id); if (!a || a.visible === false || u.has("void") || u.has("untargetable") || sim.hidden(u, me)) continue;
      const head = this.headAt(a), p = a.root.position, s = a.scale, body = ray(eye, way, V().set(p.x, p.y + 0.35 * s, p.z), V().set(p.x, Math.max(p.y + 0.5 * s, head.y - 0.45 * s), p.z), 0.4 * s), top = ray(eye, way, head, head, HEAD * s), hit = Math.min(body, top);
      if (hit > start && hit < best) { best = hit; out.on = u.id; out.crit = top < 1e9 && top <= body + 0.35; } // a head in front of the chest counts, as does one over it
      const to = V().set(p.x, p.y + 1.1 * s, p.z).sub(eye), off = to.angleTo(way); if (to.length() > start && off < close) { close = off; out.near = u.id; }
    }
    if (out.on) out.near = out.on;
    out.point = eye.clone().addScaledVector(way, best).toArray();
    return out;
  }
  behind(me) { const a = this.actors.get(me.id); return a ? this.camera.position.distanceTo(V().set(a.root.position.x, this.camera.position.y, a.root.position.z)) * 0.9 : 3; } // who stands behind you is not in the way
  line(from, to, color, dur, width = 0.03) {
    const len = from.distanceTo(to), m = new THREE.Mesh(new THREE.CylinderGeometry(width, width, len, 6, 1, true), new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false }));
    m.position.copy(from).lerp(to, 0.5); m.quaternion.setFromUnitVectors(V().set(0, 1, 0), to.clone().sub(from).normalize());
    this.add(m, dur, k => { m.material.opacity = 0.85 * (1 - k); });
  }
  ring(x, z, radius, color, dur = 0.7) {
    const m = new THREE.Mesh(new THREE.RingGeometry(0.93, 1, 72), new THREE.MeshBasicMaterial({ color, transparent: true, side: THREE.DoubleSide, depthWrite: false })), d = new THREE.Mesh(new THREE.CircleGeometry(1, 72), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.2, depthWrite: false }));
    const g = new THREE.Group(); g.add(m, d); g.rotation.x = -Math.PI / 2; g.position.set(x, 0.06, z);
    this.add(g, dur, k => { const s = radius * (0.15 + 0.85 * Math.min(1, k * 2.2)); g.scale.set(s, s, 1); m.material.opacity = 1 - k; d.material.opacity = 0.28 * (1 - k); });
  }
  icon(img, id, size = 0.62) { // an item's or ability's picture pops up over a unit
    if (!img) return;
    const key = id + img, now = this.clock;
    if ((this.icons.get(key) || 0) > now) return;
    this.icons.set(key, now + 1.2);
    const tex = (this.textures ||= new Map()).get(img) || this.textures.set(img, new THREE.TextureLoader().setCrossOrigin("anonymous").load(this.o.assets + img, x => { x.colorSpace = THREE.SRGBColorSpace; })).get(img);
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false })), side = Math.random() * 0.4;
    s.renderOrder = 5;
    this.add(s, 1.1, k => { const p = this.chest(id, 1.5 + k * 0.7); s.position.set(p.x, p.y, p.z).addScaledVector(V().setFromMatrixColumn(this.camera.matrixWorld, 0), 1 + side); s.scale.setScalar(size * Math.min(1, k * 8 + 0.3) * Math.min(1, this.camera.position.distanceTo(s.position) / 11)); s.material.opacity = k > 0.6 ? (1 - k) / 0.4 : 1; });
  }
  number(id, kind, amount, crit) {
    const key = id + kind, row = this.sums.get(key), now = this.clock;
    if (row && now - row.at < 0.6) { row.v += amount; if (crit) row.el.className = "crit"; row.el.textContent = (kind === "heal" ? "+" : "") + Math.round(row.v); return; }
    const el = document.createElement("span"); el.style.color = KIND[kind]; if (crit) el.className = "crit";
    el.textContent = (kind === "heal" ? "+" : "") + Math.round(amount); this.numbers.append(el);
    this.sums.set(key, { v: amount, at: now, el });
    const side = { bullet: -46, spirit: 46, melee: 0, pure: 0, heal: -70 }[kind];
    this.fx.push({ t: 0, dur: 1.15, update: k => { const p = this.project(this.chest(id, 1.7)); el.style.opacity = !p.on ? 0 : k > 0.6 ? (1 - k) / 0.4 : 1; el.style.transform = `translate(${p.x + side}px, ${p.y + 14 - k * 74}px) translate(-50%,-50%)`; }, end: () => el.remove() });
  }
  project(v) {
    const p = v.clone().project(this.camera), b = this.renderer.domElement;
    return { x: (p.x + 1) / 2 * b.clientWidth, y: (1 - p.y) / 2 * b.clientHeight, on: p.z < 1 && Math.abs(p.x) < 1.05 && Math.abs(p.y) < 1.1 };
  }
  shown(id) { return !this.pov || this.actors.get(id)?.visible !== false; }

  event(e, sim) {
    const from = e.from && this.actors.get(e.from), to = e.to && this.actors.get(e.to);
    const img = e.src && this.o.picture(e.src), kind = e.src && this.o.kind(e.src);
    if (e.type === "shot" && from) {
      from.shot = sim.time;
      if (this.shown(e.from) || e.to && this.shown(e.to)) this.bullets(e, sim);
    } else if (e.type === "melee" && from) { from.melee = { t: 0, dur: e.heavy ? 0.6 : 0.35 }; from.model.begin?.(e.heavy ? "heavy" : "light"); }
    else if (e.type === "cast" && from) {
      from.cast = { t: 0, slot: e.slot, dur: 0.55 }; from.model.begin?.("cast", e.slot); this.icon(img, e.from, e.ult ? 1 : 0.75);
      const color = new THREE.Color(...(this.o.color(e.src) || [255, 248, 234]).map(c => c / 255));
      this.ring(from.root.position.x, from.root.position.z, e.ult ? 2.6 : 1.4, color, 0.5);
      if (to && to !== from && this.shown(e.from)) { const m = new THREE.Mesh(new THREE.SphereGeometry(e.ult ? 0.3 : 0.17, 14, 10), new THREE.MeshBasicMaterial({ color, transparent: true })), a = this.chest(e.from, 1.5); this.add(m, 0.4, k => m.position.copy(a).lerp(this.chest(e.to), Math.min(1, k * 1.1))); }
    } else if (e.type === "reload") from?.model.begin?.("reload", 0, e.dur);
    else if (e.type === "use") { from?.model.begin?.("use"); this.icon(img, e.from, 0.95); if (to && to !== from) this.line(this.chest(e.from), this.chest(e.to), 0xfff8ea, 0.45, 0.04); }
    else if (e.type === "damage" && to && e.amount >= 0.5) {
      const eyes = this.pov || (this.actors.size > 3 && "me"), mine = !eyes || eyes === e.from || eyes === e.to; // in a crowd only your own numbers
      if (mine && this.shown(e.to)) this.number(e.to, e.kind, e.amount, e.crit);
      if (e.src === this.focus && !e.dot) this.icon(img, e.to);
    } else if (e.type === "heal" && to && e.amount >= 1) { if (this.actors.size < 4 || e.to === "me" || e.from === "me") this.number(e.to, "heal", e.amount); if (e.src === this.focus) this.icon(img, e.to); }
    else if (e.type === "effect" && to && !e.quiet && e.src === this.focus) this.icon(img, e.to);
    else if (e.type === "barrier" && to) { this.icon(e.src === this.focus && img, e.to); this.ring(to.root.position.x, to.root.position.z, 1.6, 0xd8c08a, 0.5); }
    else if ((e.type === "proc" || e.type === "strike") && to) { if (e.src === this.focus) this.icon(img, e.to); if (e.type === "strike") { const p = this.chest(e.to, 0); this.line(p.clone().setY(16), p, 0xbfd8ff, 0.4, 0.09); } }
    else if (e.type === "area") { const at = this.actors.get(e.at); if (at) this.ring(at.root.position.x, at.root.position.z, Math.min(e.radius, 60), e.good ? 0xe9ffe0 : 0x4a2391); }
    else if (e.type === "beam" && this.actors.get(e.at) && to) this.line(this.chest(e.at), this.chest(e.to), e.good ? 0xe9ffe0 : 0xffffff, 0.35, 0.05);
    else if (e.type === "dash" && from) this.ring(from.root.position.x, from.root.position.z, 1.1, 0xfff8ea, 0.35);
    else if (e.type === "parry" && from) this.ring(from.root.position.x, from.root.position.z, 2, 0xffffff, 0.45);
    else if (e.type === "parryup" && from) { from.model.begin?.("parry"); this.ring(from.root.position.x, from.root.position.z, 1, 0xffffff, 0.3); }
    else if (e.type === "zone") {
      const g = new THREE.Group(), color = 0x4a2391;
      const disc = new THREE.Mesh(new THREE.CircleGeometry(e.radius, 72), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.16, depthWrite: false })), edge = new THREE.Mesh(new THREE.RingGeometry(e.radius - 0.08, e.radius, 90), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, depthWrite: false }));
      g.add(disc, edge); g.rotation.x = -Math.PI / 2; g.position.set(e.x || 0, 0.05, e.y || 0); this.scene.add(g);
      this.zones.set(e, { obj: g, until: sim.time + e.dur, on: e.on });
    }
  }

  // draw shows the simulation as it stands; k is how far it is to the next step.
  draw(sim, dt, running, k = 1) {
    if (running) this.clock += dt;
    this.color.lerp((this.want ||= new THREE.Color()).set(this.o.floor()), 1 - Math.exp(-dt * 6)); this.sky.groundColor.copy(this.color);
    const viewer = this.pov && sim.unit(this.pov); if (sim.unit("me")?.steering) this.mine = true;
    for (const u of sim.units) {
      const a = this.actors.get(u.id);
      if (!a) continue;
      const smooth = 1 - Math.exp(-dt * 14), target = sim.targetOf(u);
      const by = Math.min(1, Math.max(0, k)), from = u.was || [u.x, u.y];
      // Between two steps they are on the way from one to the other. A leap too long for that, such as
      // a blink, is caught up with: off is how far behind they still are.
      const leap = Math.hypot(u.x - from[0], u.y - from[1]) > 1.25, x = leap ? u.x : from[0] + (u.x - from[0]) * by, z = leap ? u.y : from[1] + (u.y - from[1]) * by;
      if (leap && a.leapt !== sim.time) { a.leapt = sim.time; a.off = [a.x - x, a.z - z]; }
      a.off = a.off.map(v => v * (1 - smooth)); a.x = x + a.off[0]; a.z = z + a.off[1];
      if (running && dt > 1e-4) {
        const calm = 1 - Math.exp(-dt * 16), now = [(a.x - a.px) / dt, (a.z - a.pz) / dt], fast = Math.max(1, Math.hypot(...now) / 18);
        a.v = a.v.map((v, i) => { const to = v + (now[i] / fast - v) * calm; a.push[i] += ((to - v) / dt - a.push[i]) * calm; return to; }); a.px = a.x; a.pz = a.z;
      }
      const [vx, vz] = a.v, speed = Math.hypot(vx, vz);
      // Whom you move by hand looks where they run when they have nothing to do with the target.
      const drive = u === viewer && u.id === "me" && this.drive;
      const roams = u.steering && !u.order.shoot && u !== viewer && speed > 1 && sim.time - a.shot > 0.6 && !a.cast && !a.melee;
      const facing = !roams && target || (speed > 0.5 ? { x: u.x + vx, y: u.y + vz } : null);
      if (drive) { if (u.alive) a.yaw = drive.yaw; } else if (facing && u.alive) { const yaw = Math.atan2(facing.x - u.x, facing.y - u.y); a.yaw += Math.atan2(Math.sin(yaw - a.yaw), Math.cos(yaw - a.yaw)) * smooth; }
      const status = s => u.has(s), held = u.alive && ["sleep", "lift", "stun"].find(status), acted = held && a.model.shows?.(held), high = (from[2] || 0) + ((u.z || 0) - (from[2] || 0)) * by, jump = !held && u.effects.find(e => e.src === "dashjump" && !e.lands), up = jump || high > 0 ? 0 : status("airborne") ? 2.4 : status("lift") ? 1.6 : status("void") ? 0.7 : 0;
      if (high > 0) a.y = high; else if (jump) { const t = Math.min(1, Math.max(0, (sim.time - (1 - by) * TICK - jump.born) / (jump.until - jump.born))); a.y += (6.4 * t * (1 - t) - a.y) * Math.min(1, dt * 30); } // up 1.6 m and down again
      else a.y += (up - a.y) * Math.min(1, dt * (up ? 6 : 12)); a.fall += ((u.alive ? status("sleep") && !acted ? 0.8 : 0 : 1) - a.fall) * Math.min(1, dt * 6);
      let grow = 1; for (const e of u.effects) if (e.grow) grow *= e.grow;
      a.scale += (grow - a.scale) * Math.min(1, dt * 5);
      a.root.position.set(a.x, a.y, a.z); a.lean.scale.setScalar(a.scale); a.lean.rotation.set(0, a.yaw, 0);
      a.lean.rotateX(-a.fall * 1.45); if (status("stun") && !acted) a.lean.rotateZ(Math.sin(performance.now() / 160) * 0.09);
      if (running) for (const k of ["melee", "cast"]) if (a[k] && (a[k].t += dt) > a[k].dur) a[k] = null;
      const moving = speed > 0.6, lean = (v, p) => Math.max(-0.26, Math.min(0.26, v * 0.013 + p * 0.004));
      const side = vx * Math.cos(a.yaw) - vz * Math.sin(a.yaw), ahead = vx * Math.sin(a.yaw) + vz * Math.cos(a.yaw); // side is their left
      a.model.update(running ? dt : 0, { yaw: a.yaw, state: held, way: Math.atan2(-side, ahead), since: u.alive ? sim.time - a.shot : 9, shot: a.shot, moving: moving && !up, air: !!jump || up > 1 || high > 0.05, pitch: drive && u.alive ? drive.pitch : 0, ready: !!drive && u.alive, speed, pace: speed / (u.hero.stats.max_move_speed || 7), lean: [lean(ahead, a.push[0] * Math.sin(a.yaw) + a.push[1] * Math.cos(a.yaw)), lean(side, a.push[0] * Math.cos(a.yaw) - a.push[1] * Math.sin(a.yaw))], shooting: u.alive && sim.time - a.shot < 0.35, melee: a.melee ? a.melee.t / a.melee.dur : -1, casting: !!a.cast, slot: a.cast?.slot, frozen: status("freeze") || status("petrify") || !u.alive });
      // Who sees whom: through somebody's eyes a stealthed enemy is gone, or an outline up close.
      let alpha = u.alive ? 1 : 0.45, tint = null;
      const hidden = u.effects.find(e => e.status === "stealth");
      a.visible = true;
      if (hidden) {
        const foe = viewer && viewer.team !== u.team;
        if (foe && sim.hidden(u, viewer)) a.visible = false;
        alpha = foe ? 0.35 : 0.4; tint = foe ? 0xffffff : 0x9fd0ff;
      }
      if (status("void") || status("untargetable")) { alpha = Math.min(alpha, 0.55); tint = 0x7a5cff; }
      if (status("freeze")) tint = 0x8fd3ff; else if (status("petrify")) tint = 0x9a9a92; else if (status("bulletproof")) tint = 0xc9d4e4; else if (status("curse")) tint = 0xb14be0; else if (status("deathproof")) tint = 0xff5a4a; else if (status("unstoppable")) tint = 0xffc84a;
      const dark = viewer && viewer.effects.find(e => e.dark);
      if (dark && u !== viewer && Math.hypot(u.x - viewer.x, u.y - viewer.y) > dark.dark) a.visible = false;
      a.root.visible = a.visible;
      for (const m of a.model.materials) { m.userData.solid ??= !m.transparent; m.transparent = alpha < 1 || !m.userData.solid; m.opacity = alpha; if (m.emissive) { m.emissive.setHex(tint || 0); m.emissiveIntensity = tint ? 0.45 : 0; } }
      const barrier = u.barrier(); a.shell.material.opacity += ((barrier > 0 ? 0.2 : 0) - a.shell.material.opacity) * Math.min(1, dt * 8); a.shell.visible = a.shell.material.opacity > 0.01; a.shell.scale.set(0.95 * a.scale, 1.4 * a.scale, 0.95 * a.scale);
      a.ring.position.y = 0.03 - a.y;
    }
    for (const [key, z] of this.zones) {
      if (sim.time >= z.until) { this.scene.remove(z.obj); this.zones.delete(key); continue; }
      const a = z.on && this.actors.get(z.on); if (a) z.obj.position.set(a.root.position.x, 0.05, a.root.position.z);
    }
    if (running) for (const f of [...this.fx]) { f.t += dt; const k = Math.min(1, f.t / f.dur); f.update?.(k); if (k >= 1) { this.fx.splice(this.fx.indexOf(f), 1); if (f.obj) this.scene.remove(f.obj); f.end?.(); } }
    const dark = viewer?.effects.find(e => e.dark); this.scene.fog.near = dark ? 3 : 45; this.scene.fog.far = dark ? dark.dark + 4 : 120;
    if (viewer && this.drive) this.shoulder(dt); else if (viewer) {
      const a = this.actors.get(viewer.id), f = V().set(Math.sin(a.yaw), 0, Math.cos(a.yaw)), right = V().set(-f.z, 0, f.x);
      const want = V().copy(a.root.position).addScaledVector(f, -6.6).addScaledVector(right, 2.6).add(V().set(0, 3.3, 0));
      this.camera.position.lerp(want, 1 - Math.exp(-dt * 7)); this.controls.target.copy(a.root.position).addScaledVector(f, 7).add(V().set(0, 2.1, 0)); this.camera.lookAt(this.controls.target);
    } else { this.follow(dt); this.glide(dt); this.controls.update(); }
    this.controls.enabled = !viewer;
    this.renderer.render(this.scene, this.camera);
  }
  // match looks from where another arena's camera is, for two fights side by side.
  match(other) { this.goal = null; this.held = true; this.camera.position.copy(other.camera.position); this.controls.target.copy(other.controls.target); }
  glide(dt) { // to where frame wants the camera, unless a hand takes it first
    const g = this.goal; if (!g) return;
    const k = 1 - Math.exp(-dt * 6); this.controls.target.lerp(g.target, k); this.camera.position.lerp(g.at, k);
    if (this.camera.position.distanceTo(g.at) < 0.02) this.goal = null;
  }
  // follow keeps the fight in view as it moves, and you once you move by hand, without taking the camera out of anybody's hand.
  follow(dt) {
    const c = V(), mine = this.mine && this.actors.get("me");
    if (mine) c.copy(mine.root.position).setY(0); else { for (const a of this.actors.values()) c.add(a.root.position); c.divideScalar(this.actors.size || 1).setY(0); }
    const go = c.clone().sub(this.middle ||= c.clone()).multiplyScalar(1 - Math.exp(-dt * (this.chase = mine ? Math.min(9, (this.chase || 2) + dt * 7) : 3)));
    this.middle.add(go); this.camera.position.add(go); this.controls.target.add(go); if (this.goal) { this.goal.at.add(go); this.goal.target.add(go); }
    this.light(this.middle);
  }
  light(at) {
    const me = this.actors.get("me"); if (me) this.arcs.position.set(me.root.position.x, 0.01, me.root.position.z);
    this.sun.target.position.copy(at); this.sun.position.set(-12, 22, 14).add(at); // shadows reach 30 m
  }
  // ahead is the direction "forward" on the floor, for moving with the keys.
  ahead() { if (this.drive) return [Math.sin(this.drive.yaw), Math.cos(this.drive.yaw)]; const eyes = this.actors.get(this.pov); if (eyes) return [Math.sin(eyes.yaw), Math.cos(eyes.yaw)]; const d = V(); this.camera.getWorldDirection(d); const n = Math.hypot(d.x, d.z) || 1; return [d.x / n, d.z / n]; }
  // stuck is why a hero of the installed game does not move as in the game, if the clips could not be read.
  stuck() { return [...this.actors.values()].map(a => a.model?.d?.error || (a.from === "web" && this.failed?.get(a.hero))).find(Boolean) || ""; }
  sources() { return new Set([...this.actors.values()].map(a => a.from)); }
}

// Portrait is one hero up close, for the roster: the arena's models on a dark stage of their own.
const KEPT = 6; // heroes looked at last, whose models stay in memory
export class Portrait {
  constructor(view) {
    this.view = view; this.seen = []; this.turn = 0; this.lean = 0;
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); r.setPixelRatio(Math.min(devicePixelRatio, 2)); r.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene(); this.camera = new THREE.PerspectiveCamera(22, 1, 0.1, 50); this.stand = new THREE.Group(); this.scene.add(this.stand);
    this.scene.add(new THREE.HemisphereLight(0xfff1dc, 0x2a2430, 1.5));
    const light = (color, power, ...at) => { const l = new THREE.DirectionalLight(color, power); l.position.set(...at); this.scene.add(l); return l; };
    light(0xfff1dc, 2.6, 2, 3, 4); this.rim = light(0xffffff, 4, -3, 2.5, -3);
  }
  // show puts a hero on the stage, and says false when another was asked for meanwhile.
  async show(hero) {
    this.want = hero.cls;
    const [model] = await this.view.model(hero);
    if (this.want !== hero.cls) return false;
    if (this.model) this.stand.remove(this.model.object);
    this.model = model; this.stand.rotation.y = 0; this.stand.add(model.object); this.step(0.05); model.object.updateWorldMatrix(true, true);
    const bones = []; model.object.traverse(o => { if (o.isBone) bones.push(o); });
    const bone = name => bones.find(o => o.name === name) || bones.find(o => o.name.endsWith("_" + name)), at = name => bone(name)?.getWorldPosition(V());
    const left = at("arm_upper_L"), right = at("arm_upper_R"), chest = left && right ? Math.atan2(right.z - left.z, left.x - right.x) : 0;
    if (Math.abs(chest) > 2.4) { this.stand.rotation.y = Math.sign(chest) * 0.7 - chest; model.object.updateWorldMatrix(true, true); } // a few stand with their back to you
    const box = new THREE.Box3().setFromObject(model.object); this.head = bone("head"); this.look = null;
    this.over = this.head ? Math.max(0.38, Math.min(0.6, box.max.y - this.head.getWorldPosition(V()).y)) : 0; this.peak = box.max.y; // hats and horns
    this.rim.color.setRGB(...hero.color.map(c => c / 255));
    this.keep(hero); return true;
  }
  // keep lets go of the online models looked at longest ago, unless they stand in the arena.
  keep(hero) {
    this.seen = [hero, ...this.seen.filter(h => h !== hero)];
    for (const old of this.seen.splice(KEPT)) {
      const url = this.view.o.assets + old.model; if ([...this.view.actors.values()].some(a => a.hero === old.cls) || !webModels.has(url)) continue;
      webModels.get(url).then(g => g.scene.traverse(o => { if (!o.isMesh) return; o.geometry.dispose(); for (const v of Object.values(o.material)) if (v?.isTexture) v.dispose(); })).catch(() => {}); webModels.delete(url);
    }
  }
  step(dt) { this.model.update(dt, { yaw: 0, since: 9, shot: -9, melee: -1, way: 0, lean: [0, 0] }); }
  draw(dt) {
    const el = this.renderer.domElement, w = el.parentElement?.clientWidth, h = el.parentElement?.clientHeight; if (!this.model || !w || !h) return;
    if (this.w !== w || this.h !== h) { this.w = w; this.h = h; this.renderer.setSize(w, h); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }
    this.turn += (this.lean - this.turn) * (1 - Math.exp(-dt * 5));
    this.step(dt); this.model.object.updateWorldMatrix(true, true);
    // The camera follows the head, for some heroes come in with a leap.
    const tall = 1.75 + (this.over && (this.over - 0.38) * 1.2), far = tall / 2 / Math.tan(this.camera.fov * Math.PI / 360), head = this.head?.getWorldPosition(V()) || V().set(0, this.peak, 0);
    const want = V().set(head.x * 0.6, head.y + this.over + 0.05 - tall / 2, head.z * 0.7), at = this.look = this.look?.lerp(want, 1 - Math.exp(-dt * 10)) || want;
    this.camera.position.set(at.x + Math.sin(this.turn) * far, at.y + 0.05, at.z + Math.cos(this.turn) * far); this.camera.lookAt(at);
    this.renderer.render(this.scene, this.camera);
  }
}
