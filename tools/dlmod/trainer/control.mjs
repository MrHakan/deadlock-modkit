// Controlling your hero as in the game: the mouse aims and shoots, the camera stands behind the
// shoulder, and the keys are the game's own. The page (app.mjs) says what an action does; this
// keeps the mouse, the crosshair and the numbers that belong to it.

import { num } from "./text.mjs";

const TURN = 0.05 * Math.PI / 180; // radians for each pixel the mouse moves, at a sensitivity of 1
const UP = 1.45, LEAP = 250; // how far up or down you can look, and pixels at once that are the browser's mistake
const AGAIN = 1300; // ms: a browser does not hand over the mouse right after Esc took it back

export class Control {
  // o: stage is what takes the mouse, panel the dialog shown while it is free, settings the state
  // with fov and sens, busy whether another dialog is open, and act, left, rested and failed are called back.
  constructor(o) {
    Object.assign(this, { o, on: false, live: false, trigger: false, pulled: false, look: null });
    document.addEventListener("pointerlockchange", () => this.changed()); document.addEventListener("pointerlockerror", () => this.refused());
    document.addEventListener("mousemove", e => this.turn(e.movementX, e.movementY));
    document.addEventListener("mousedown", e => { if (!this.live) return; e.preventDefault(); if (e.button === 0) this.trigger = this.pulled = true; if (e.button === 2) this.sights(true); });
    document.addEventListener("mouseup", e => { if (e.button === 0) this.trigger = false; if (e.button === 2) this.sights(false); });
    document.addEventListener("contextmenu", e => { if (this.live) e.preventDefault(); }, true);
    o.panel.addEventListener("cancel", e => { e.preventDefault(); this.leave(); });
  }
  static possible() { return matchMedia("(pointer: fine)").matches && innerWidth > 820 && !!document.body.requestPointerLock; }
  enter(yaw, pitch) {
    if (this.on) return;
    this.on = true; this.look = { yaw, pitch, fov: this.o.settings().fov, sights: 0 };
    document.body.classList.add("control"); this.take();
  }
  leave() {
    if (!this.on) return;
    this.on = this.live = this.trigger = this.pulled = false; this.look = null; clearTimeout(this.later);
    document.body.classList.remove("control"); this.o.panel.close(); document.exitPointerLock?.(); this.o.left();
  }
  // take asks the browser for the mouse, rest gives it back and shows the settings.
  take(again = false) { this.again = again; Promise.resolve(this.o.stage.requestPointerLock()).catch(() => {}); }
  rest() { if (this.live) document.exitPointerLock(); else this.changed(); }
  changed() {
    this.live = this.on && document.pointerLockElement === this.o.stage; this.trigger = this.pulled = false;
    if (this.live) { clearTimeout(this.later); this.o.panel.close(); this.o.rested(false); return; }
    if (!this.on) return;
    this.sights(false); this.o.rested(true);
    if (!this.o.busy() && !this.o.panel.open) this.o.panel.showModal();
  }
  refused() {
    if (!this.on || this.live) return;
    clearTimeout(this.later);
    if (!this.again) this.later = setTimeout(() => { if (this.on && !this.live) this.take(true); }, AGAIN); else { this.changed(); this.o.failed(); }
  }
  turn(x, y) {
    if (!this.live || Math.abs(x) > LEAP || Math.abs(y) > LEAP) return;
    const d = this.look, k = TURN * this.o.settings().sens * (d.sights ? Math.min(1, 1.5 * d.sights / d.fov) : 1);
    d.yaw = Math.atan2(Math.sin(d.yaw - x * k), Math.cos(d.yaw - x * k)); d.pitch = Math.max(-UP, Math.min(UP, d.pitch - y * k));
  }
  sights(on) { if (this.look) this.look.sights = on ? Math.min(this.o.zoom(), this.look.fov) : 0; }
  // firing is asked for once a step: a click shorter than that still counts.
  firing() { const on = this.trigger || this.pulled; this.pulled = false; return on; }
  // key does what a key does in the game, and says whether it was one of its keys.
  key(e) {
    const k = e.key.toLowerCase(), digit = /^Digit([1-4])$/.exec(e.code)?.[1];
    if (!/^f\d+$/.test(k)) e.preventDefault(); // Tab, Space and the quick search stay out of it
    if (e.repeat) return;
    const does = digit ? ["cast", digit - 1] : { " ": ["jump"], shift: ["surge"], q: ["lightm"], e: ["heavym"], f: ["parry"], r: ["reload"], b: ["shop"], h: ["roster"], m: ["mute"], p: ["rest"], t: ["leave"] }[k] || ("zxcv".includes(k) && k.length === 1 ? ["use", k] : null);
    if (does?.[0] === "rest" || does?.[0] === "leave") this[does[0]](); else if (does) this.o.act(...does);
  }
}

// mark flashes the crosshair of an arena when a bullet of yours hits.
export function mark(el, crit) {
  const m = el.querySelector(".aim .mark"); m.classList.toggle("crit", !!crit);
  m.animate([{ opacity: 1, transform: "scale(1.25)" }, { opacity: 1, transform: "scale(1)", offset: 0.5 }, { opacity: 0, transform: "scale(1)" }], { duration: crit ? 220 : 150 });
}
export const CROSSHAIR = `<div class="aim" aria-hidden="true"><i></i><i></i><i></i><i></i><b></b><svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" pathLength="1"/></svg><svg class="mark" viewBox="0 0 28 28"><path d="M2 2l7 7M26 2l-7 7M2 26l7-7M26 26l-7-7"/></svg></div>`;
const text = (el, s) => { if (el.textContent !== s) el.textContent = s; };
// gauge keeps an arena's crosshair up to date: round it fills how far the reload has got.
export function gauge(el, u, time) {
  const a = el.querySelector(".aim"), left = u.reloading ? Math.max(0, u.reloadUntil - time) / u.S.reload : 0;
  a.classList.toggle("reloading", !!u.reloading); a.querySelector("circle").style.strokeDashoffset = left;
}
// vitals are your health, stamina and what is left in the magazine, over the abilities.
export function vitals(el, u, words) {
  if (!el.firstChild) el.innerHTML = `<div class="life"><div class="pep"></div><div class="hp"><i></i><b></b></div><span></span></div><div class="rounds"><b></b><span></span></div>`;
  const pep = el.querySelector(".pep"), most = Math.round(u.S.stamina), whole = u.S.hp + u.barrier(), ammo = Math.max(0, Math.floor(u.ammo + 1e-6));
  if (pep.childElementCount !== most) pep.innerHTML = "<i></i>".repeat(most);
  [...pep.children].forEach((p, i) => p.style.setProperty("--has", Math.max(0, Math.min(1, u.stamina - i))));
  el.querySelector(".hp i").style.width = u.hp / whole * 100 + "%"; el.querySelector(".hp b").style.width = u.barrier() / whole * 100 + "%";
  text(el.querySelector(".life span"), `${num(Math.ceil(u.hp + u.barrier()), 0)} / ${num(u.S.hp, 0)}`);
  const r = el.querySelector(".rounds"); r.classList.toggle("low", !u.reloading && ammo <= u.S.clip * 0.25);
  text(r.firstChild, u.reloading ? words.reloading : String(ammo)); text(r.lastChild, u.reloading ? "" : "/ " + u.S.clip);
}
