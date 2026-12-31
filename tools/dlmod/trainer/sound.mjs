// What the fight sounds like: the game's own files. sounds.json (tools/update_trainer_sounds.py)
// says which file each gun, melee, ability and item plays and how loud. With the installed game
// dlmod sends the file the game would play, a sound mod's included; else it comes from the online
// copies that deadlock-api keeps.

const VOICES = 24, NEAR = 6; // sounds at once; metres within which nothing gets quieter
const GAP = { shot: 0.045, hit: 0.07, own: 0.3, heal: 0.6 }; // seconds before the same kind of sound again

// Mixer turns what happens in the fight into sound events; play(name, gain) makes them heard.
export class Mixer {
  constructor(book, play) { this.book = book; this.play = play; this.reset(); }
  reset() { this.last = new Map(); this.cast = new Map(); this.heavy = new Map(); }
  // ready is whether a kind of sound may be heard again, so that a crowd's hits stay apart.
  ready(key, now, gap) { if (now - (this.last.get(key) ?? -9) < gap) return false; this.last.set(key, now); return true; }
  // from is heard as loud as they are near you.
  far(sim, id) { const me = sim.unit("me"), u = sim.unit(id); return me && u ? 1 / (1 + Math.max(0, Math.hypot(u.x - me.x, u.y - me.y) - NEAR) / 10) * (id === "me" ? 1 : 0.7) : 0.7; }
  gun(sim, id) { return this.book.guns[sim.unit(id)?.hero.cls] || {}; }
  // names is every sound event the units on the field can need, the most needed first.
  names(units) {
    const out = [];
    for (const u of units) { const g = this.book.guns[u.hero] || {}; out.push(g.shot, g.light, g.heavy, g.lightHit, g.heavyHit, g.reload); }
    out.push(...Object.values(this.book.page));
    for (const u of units) for (const cls of [...u.abilities, ...u.items]) { const s = this.book.sources[cls]; if (s) out.push(s.cast, s.hit); }
    return [...new Set(out.filter(Boolean))];
  }

  event(e, sim) {
    const now = sim.time, page = this.book.page, own = this.book.sources[e.src], mine = e.from === "me" || e.to === "me";
    const say = (name, id, gain = 1) => name && this.play(name, gain * this.far(sim, id));
    if (e.type === "shot") {
      const g = this.gun(sim, e.from), key = "shot" + e.from;
      // A beam is heard as it starts, not at each of its shots.
      if (g.beam) { const on = now - (this.last.get(key) ?? -9) < 0.5, old = now - (this.last.get("beam" + e.from) ?? -9) > 2.5; this.last.set(key, now); if (!on || old) { this.last.set("beam" + e.from, now); say(g.shot, e.from, 0.7); } }
      else if (this.ready(key, now, GAP.shot)) say(g.shot, e.from, 0.7);
      if (e.from === "me" && !e.miss && this.ready("hit", now, GAP.hit)) say(e.crit ? page.crit : page.hit, "me", 0.6);
    } else if (e.type === "reload") say(this.gun(sim, e.from).reload, e.from, 0.8);
    else if (e.type === "melee") { this.heavy.set(e.from, e.heavy); say(this.gun(sim, e.from)[e.heavy ? "heavy" : "light"], e.from); }
    else if (e.type === "cast" || e.type === "use") { this.cast.set(e.src + e.from, now); say(own?.cast || own?.hit, e.from, e.ult ? 1.2 : 1); }
    else if (e.type === "damage" && !e.dot) {
      if (e.kind === "melee" && e.src === "melee") say(this.gun(sim, e.from)[this.heavy.get(e.from) ? "heavyHit" : "lightHit"], e.to);
      else this.worked(e, now, say, own);
    } else if (e.type === "kill") { if (e.from === "me") say(page.kill, "me"); }
    else if (e.type === "parry") say(page.parry, e.from); else if (e.type === "parryup") say(page.parryup, e.from); else if (e.type === "dash") say(page.dash, e.from, 0.8);
    else if (e.type === "barrier") { if (!this.worked(e, now, say, own) && mine && this.ready("barrier" + e.to, now, GAP.heal)) say(page.barrier, e.to, 0.8); }
    else if (e.type === "heal") { if (e.amount >= 40 && !this.worked(e, now, say, own) && mine && own && this.ready("heal" + e.to, now, GAP.heal)) say(page.heal, e.to, 0.6); }
    else if (e.type === "effect" && !e.quiet || e.type === "proc" || e.type === "strike") this.worked(e, now, say, own);
  }
  // worked is an item or ability doing its thing: its own sound, unless it was just heard being cast.
  worked(e, now, say, own) {
    if (!own) return false;
    const name = own.hit || (now - (this.cast.get(e.src + e.from) ?? -9) > 3 ? own.cast : "");
    if (name && this.ready(name + e.from, now, GAP.own)) say(name, e.to || e.from, 0.8);
    return true;
  }
}

// Sound plays them. Browsers keep a page silent until the first click or key.
export class Sound {
  constructor(book, { game, assets, volume }) {
    this.book = book; this.game = game; this.assets = assets; this.volume = volume; this.files = new Map(); this.voices = 0; this.failed = ""; this.played = 0;
    this.mixer = new Mixer(book, (name, gain) => this.play(name, gain));
    this.context = new AudioContext();
    this.master = this.context.createGain(); this.set(volume);
    const even = this.context.createDynamicsCompressor(); this.master.connect(even); even.connect(this.context.destination);
    const wake = () => { if (this.context.state === "suspended") this.context.resume(); };
    for (const k of ["pointerdown", "keydown", "click"]) addEventListener(k, wake, true);
  }
  set(volume) { this.volume = volume; this.master.gain.value = volume * volume; }
  get asleep() { return this.context.state !== "running"; }
  // prepare fetches what the units on the field may need, a few files at a time.
  prepare(units) {
    this.mixer.reset();
    this.queue = this.mixer.names(units).map(n => this.book.events[n][1][0]).filter(f => !this.files.has(f));
    if (this.volume) this.fetching ||= Promise.all(Array.from({ length: 4 }, async () => { while (this.queue.length) await this.load(this.queue.shift()); })).then(() => { this.fetching = null; });
  }
  load(file) {
    if (!this.files.has(file)) {
      const online = () => fetch(`${this.assets}sounds/${file}.mp3`), ok = r => { if (!r.ok) throw new Error(`${r.status} ${file}`); return r.arrayBuffer(); }, decode = b => this.context.decodeAudioData(b);
      const got = this.game ? fetch(this.game.api.url("sound", { path: `sounds/${file}.vsnd_c`, which: "inuse" })).then(ok).then(decode).catch(() => online().then(ok).then(decode)) : online().then(ok).then(decode);
      const entry = { buffer: null }; entry.wait = got.then(b => { entry.buffer = b; }, e => { this.failed = e.message; });
      this.files.set(file, entry);
    }
    return this.files.get(file).wait;
  }
  play(name, gain) {
    if (!this.volume || this.asleep || document.hidden) return;
    const [db, files] = this.book.events[name], file = files[Math.floor(Math.random() * files.length)], entry = this.files.get(file), at = performance.now();
    if (entry?.buffer) return this.sound(entry.buffer, db, gain);
    const other = files.map(f => this.files.get(f)?.buffer).find(Boolean), wait = this.load(file);
    if (other) this.sound(other, db, gain); else wait.then(() => { const b = this.files.get(file).buffer; if (b && performance.now() - at < 250) this.sound(b, db, gain); });
  }
  sound(buffer, db, gain) {
    if (this.voices >= VOICES) return;
    const s = this.context.createBufferSource(), g = this.context.createGain();
    s.buffer = buffer; g.gain.value = Math.min(2, gain * 10 ** (db / 20)); s.connect(g); g.connect(this.master);
    this.voices++; this.played++; s.onended = () => { this.voices--; g.disconnect(); }; s.start();
  }
}
