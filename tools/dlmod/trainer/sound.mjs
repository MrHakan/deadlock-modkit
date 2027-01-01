// What the fight sounds like: the game's own files. sounds.json (tools/update_trainer_sounds.py)
// says which file each gun, melee, ability and item plays and how loud, and what each hero can say. With the installed game
// dlmod sends the file the game would play, a sound mod's included; else it comes from the online
// copies that deadlock-api keeps.

const VOICES = 24, LASTING = 12, NEAR = 6; // sounds at once, those that go on among them; metres within which nothing gets quieter
const GAP = { shot: 0.045, hit: 0.07, own: 0.3, heal: 0.6 }; // seconds before the same kind of sound again
const SHOT = 0.5, SPEECH = 1.6; // the game's mix has guns well below abilities, and voices above both
const GRUNT = 1, LINE = 2, SHOUT = 3, DEATH = 4; // what a hero says gives way to what matters more; a greeting (1.5) to any line

// Mixer turns what happens in the fight into sound events; play(name, gain) makes them heard, and
// speak(hero, lines, unit, rank, gain, delay) lets a hero say the first of these lines they have.
export class Mixer {
  constructor(book, play, speak = () => {}) { this.book = book; this.play = play; this.speak = speak; this.reset(); }
  reset() { this.last = new Map(); this.cast = new Map(); this.heavy = new Map(); this.pain = new Map(); this.streak = new Map(); }
  // ready is whether a kind of sound may be heard again, so that a crowd's hits stay apart.
  ready(key, now, gap) { if (now - (this.last.get(key) ?? -9) < gap) return false; this.last.set(key, now); return true; }
  // from is heard as loud as they are near you.
  far(sim, id) { const me = sim.unit("me"), u = sim.unit(id); return me && u ? 1 / (1 + Math.max(0, Math.hypot(u.x - me.x, u.y - me.y) - NEAR) / 10) * (id === "me" ? 1 : 0.7) : 0.7; }
  gun(sim, id) { return this.book.guns[sim.unit(id)?.hero.cls] || {}; }
  // names is every sound event the units on the field can need, the most needed first.
  names(units) {
    const out = [];
    for (const u of units) { const g = this.book.guns[u.hero] || {}; out.push(g.shot, g.light, g.heavy, g.lightHit, g.heavyHit, g.reload, g.loop, g.stop); }
    out.push(...Object.values(this.book.page));
    for (const u of units) for (const cls of [...u.abilities, ...u.items]) { const s = this.book.sources[cls]; if (s) out.push(s.cast, s.hit, ...Object.values(s.lasts || {})); }
    return [...new Set(out.filter(Boolean))];
  }
  // lines is what the units on the field are likely to say, as [hero, line], yours first.
  lines(units) {
    const out = [], foes = units.slice(1).map(u => "kill_" + u.hero.slice(5));
    units.forEach((u, i) => {
      const own = [1, 2, 3, 4].map(n => "use_power" + n), used = u.items.map(c => this.book.sources[c]?.line).filter(Boolean);
      for (const line of [...own, ...used, "pain_small", "pain_big", "pain_death", ...i ? ["kill_" + units[0].hero.slice(5)] : ["effort_melee_small", "effort_melee_big", "effort_dash", "kill_anyhero", ...foes]]) if (this.book.voices[u.hero]?.[line]) out.push([u.hero, line]);
    });
    return out;
  }

  // lasting is everything that is heard for as long as it goes on: what a beam, a buff, a debuff or a
  // zone sounds like, by who or what it is heard on. An ability that the fight plays another way than
  // the game does takes the nearest sound it has.
  lasting(sim) {
    const out = new Map(), add = (name, id, gain, end) => { if (name && !out.has(name + id)) out.set(name + id, { name, gain: gain * this.far(sim, id), end }); };
    for (const u of sim.units) if (u.alive) {
      const g = this.gun(sim, u.id); if (u.shootingSince >= 0) add(g.loop, u.id, SHOT, g.stop);
      for (const e of u.effects) {
        const s = this.book.sources[e.src]?.lasts; if (!s || e.hidden || e.until - sim.time > 60) continue; // what stays for good is silent
        const by = e.by?.id || u.id;
        if (e.channel && s.channel) add(s.channel, by, 0.6, s.end);
        if (!e.bad) { if (e.key !== "channel" || !s.channel) add(s.buff || s.zone, u.id, 0.6); } else if (s.debuff) add(s.debuff, u.id, 0.5); else if (s.zone) add(s.zone, by, 0.6); else if (s.end) add(s.channel, by, 0.6, s.end);
      }
      for (const b of u.barriers) add(this.book.sources[b.src]?.lasts?.buff, u.id, 0.5);
    }
    for (const z of sim.zones) { const s = this.book.sources[z.src]?.lasts; if (s) add(s.zone || s.channel || s.buff, (z.on || z.by).id, 0.7, s.zone ? "" : s.end); }
    return out;
  }

  // talk lets a hero say something, unless they said the like just before.
  talk(sim, id, lines, rank, gap, { delay = 0, kind = lines[0] } = {}) {
    const u = sim.unit(id); if (u && this.ready("talk" + kind + id, sim.time, gap)) this.speak(u.hero.cls, lines.filter(Boolean), id, rank, this.far(sim, id), delay);
  }
  // said is what the heroes say to what happens.
  said(e, sim) {
    const mine = e.from === "me", u = sim.unit(e.type === "damage" ? e.to : e.from); if (!u) return;
    if (e.type === "cast") this.talk(sim, e.from, [u.hp < u.S.hp * 0.3 && "desperation_power" + (e.slot + 1), "use_power" + (e.slot + 1)], e.ult ? SHOUT : LINE, mine ? 5 : 10, { kind: mine ? "cast" + e.slot : "cast" });
    else if (e.type === "use") { const line = this.book.sources[e.src]?.line; if (line) this.talk(sim, e.from, [line], LINE, 8); }
    else if (e.type === "melee") this.talk(sim, e.from, [e.heavy ? "effort_melee_big" : "effort_melee_small"], GRUNT, 0.3);
    else if (e.type === "dash") this.talk(sim, e.from, ["effort_dash"], GRUNT, 1);
    else if (e.type === "parry") this.talk(sim, e.from, ["parry"], LINE, 4);
    else if (e.type === "damage" && u.alive) { // small hits add up to a groan
      const share = e.amount / u.S.hp, sum = (this.pain.get(u.id) || 0) + share, big = share >= 0.12;
      this.pain.set(u.id, big || sum >= 0.1 ? 0 : sum);
      if (u.id === "me" && u.hp < u.S.hp * 0.25) this.talk(sim, u.id, ["pain_low_health_warning", "pain_big"], LINE, 20, { kind: "low" });
      if (big || sum >= 0.1) this.talk(sim, u.id, [big ? "pain_big" : "pain_small"], GRUNT, u.id === "me" ? 2.5 : 4, { kind: "pain" });
    } else if (e.type === "kill") {
      this.talk(sim, e.to, ["pain_death"], DEATH, 1); this.streak.delete(e.to);
      if (e.from === e.to) return;
      const n = (this.streak.get(e.from) || 0) + 1, row = { 3: "killstreak_start", 6: "killstreak_mid", 9: "killstreak_high" }[n], foe = sim.unit(e.to).hero.cls.slice(5); this.streak.set(e.from, n);
      if (row) this.talk(sim, e.from, [row, "kill_anyhero"], SHOUT, 0, { delay: 0.5 });
      else this.talk(sim, e.from, [e.src === "melee" ? "melee_kill" : n % 2 ? "kill_" + foe : "kill_anyhero", "kill_anyhero"], SHOUT, 6, { delay: 0.5, kind: "kill" });
    }
  }

  event(e, sim) {
    this.said(e, sim);
    const now = sim.time, page = this.book.page, own = this.book.sources[e.src], mine = e.from === "me" || e.to === "me";
    const say = (name, id, gain = 1) => name && this.play(name, gain * this.far(sim, id));
    if (e.type === "shot") {
      const g = this.gun(sim, e.from), key = "shot" + e.from;
      // A beam is heard as it starts, not at each of its shots; lasting has the rest of it.
      if (g.beam) { const on = now - (this.last.get(key) ?? -9) < 0.5; this.last.set(key, now); if (!on) say(g.shot, e.from, SHOT); }
      else if (this.ready(key, now, GAP.shot)) say(g.shot, e.from, SHOT);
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

// seamless is a sound that can go round without a click or a gap: its end fades into its beginning.
export function seamless(context, buffer) {
  const over = Math.min(Math.floor(buffer.sampleRate * 0.15), buffer.length >> 2), n = buffer.length - over, out = context.createBuffer(buffer.numberOfChannels, n, buffer.sampleRate);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const from = buffer.getChannelData(c), to = out.getChannelData(c); to.set(from.subarray(0, n));
    for (let i = 0; i < over; i++) { const k = i / over * Math.PI / 2; to[i] = from[i] * Math.sin(k) + from[n + i] * Math.cos(k); }
  }
  return out;
}
const ROUND = /(^|[_/])(lp|loop)/; // files named so are made to go round; others are heard once

// Sound plays them. Browsers keep a page silent until the first click or key.
export class Sound {
  constructor(book, { game, assets, volume, talks = true }) {
    this.book = book; this.game = game; this.assets = assets; this.volume = volume; this.talks = talks; this.files = new Map(); this.voices = 0; this.failed = ""; this.played = 0;
    this.going = new Map(); this.mouths = new Map(); this.upNext = new Map(); // what lasts, who is speaking, and the file of each line that is heard next
    this.mixer = new Mixer(book, (name, gain) => this.play(name, gain), (...said) => this.speak(...said));
    this.context = new AudioContext();
    this.master = this.context.createGain(); this.set(volume);
    const even = this.context.createDynamicsCompressor(); this.master.connect(even); even.connect(this.context.destination);
    this.woken = false; // whether the press that is going on woke the sound, which is awake before the click it ends in
    const wake = e => { if (e.type !== "click") this.woken = this.asleep; if (this.context.state === "suspended") this.context.resume(); };
    for (const k of ["pointerdown", "keydown", "click"]) addEventListener(k, wake, true);
    document.addEventListener("visibilitychange", () => { if (document.hidden) { this.hush(); for (const m of this.mouths.values()) this.fade(m); } });
  }
  set(volume) { this.volume = volume; this.master.gain.value = volume * volume; }
  get asleep() { return this.context.state !== "running"; }
  get off() { return !this.volume || this.asleep || document.hidden; }
  // prepare fetches what the units on the field may need, a few files at a time, and forgets the
  // voices of heroes who left.
  prepare(units) {
    this.mixer.reset(); this.hush();
    const here = new Set(units.map(u => u.hero.slice(5))); for (const f of this.files.keys()) if (f.startsWith("vo/") && !here.has(f.split("/")[1])) this.files.delete(f);
    this.queue = [...this.mixer.names(units).map(n => this.book.events[n][1][0]), ...this.talks ? this.mixer.lines(units).map(([hero, line]) => this.next(hero, line)) : []].filter(f => !this.files.has(f));
    if (this.volume) this.fetching ||= Promise.all(Array.from({ length: 6 }, async () => { while (this.queue.length) await this.load(this.queue.shift()); })).then(() => { this.fetching = null; });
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
    if (this.off) return;
    const [db, files, pitch] = this.book.events[name], file = files[Math.floor(Math.random() * files.length)], entry = this.files.get(file), at = performance.now();
    if (entry?.buffer) return this.sound(entry.buffer, db, gain, pitch);
    const other = files.map(f => this.files.get(f)?.buffer).find(Boolean), wait = this.load(file);
    if (other) this.sound(other, db, gain, pitch); else wait.then(() => { const b = this.files.get(file)?.buffer; if (b && performance.now() - at < 250) this.sound(b, db, gain, pitch); });
  }
  sound(buffer, db, gain, pitch = 1) { if (this.voices < VOICES) this.start(buffer, Math.min(2, gain * 10 ** (db / 20)), pitch); }
  start(buffer, level, pitch = 1, { loop = false, delay = 0, rise = 0 } = {}) {
    const s = this.context.createBufferSource(), g = this.context.createGain(), at = this.context.currentTime + delay;
    s.buffer = buffer; s.loop = loop; s.playbackRate.value = pitch; s.connect(g); g.connect(this.master);
    if (rise) { g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(level, at + rise); } else g.gain.value = level;
    this.voices++; this.played++; s.onended = () => { this.voices--; g.disconnect(); }; s.start(at);
    return { s, g, level };
  }
  fade({ s, g }, seconds = 0.15) {
    const now = this.context.currentTime; g.gain.cancelScheduledValues(now); g.gain.setTargetAtTime(0, now, seconds / 3); s.stop(now + seconds);
  }

  // sustain keeps going what lasts (Mixer.lasting): it starts what is new and ends what is over.
  sustain(wanted) {
    if (this.off) return this.hush();
    for (const [key, v] of this.going) if (!wanted.has(key)) { this.going.delete(key); this.fade(v); if (v.end) this.play(v.end, v.gain); }
    for (const [key, { name, gain, end }] of wanted) {
      const v = this.going.get(key), [db, files, pitch] = this.book.events[name], level = Math.min(2, gain * 10 ** (db / 20));
      if (v) { v.gain = gain; if (Math.abs(v.level - level) > 0.02) { v.level = level; v.g.gain.setTargetAtTime(level, this.context.currentTime, 0.1); } continue; }
      if (this.going.size >= LASTING) break;
      const file = files.find(f => this.files.get(f)?.buffer); if (!file) { this.load(files[0]); continue; } // heard once it is here
      const entry = this.files.get(file), loop = ROUND.test(file);
      this.going.set(key, { ...this.start(loop ? entry.round ||= seamless(this.context, entry.buffer) : entry.buffer, level, pitch, { loop, rise: 0.1 }), gain, end });
    }
  }
  hush() { for (const v of this.going.values()) this.fade(v); this.going.clear(); }

  // next is the file of a line that will be heard, chosen ahead so that it is here in time.
  next(hero, line, again = false) {
    const key = hero + line, said = this.book.voices[hero][line], id = hero.slice(5), n = Array.isArray(said) ? said.length : said, old = this.upNext.get(key);
    if (old && !again) return old.file;
    let at = Math.floor(Math.random() * n); if (old && at === old.at) at = (at + 1) % n;
    const file = `vo/${id}/` + (Array.isArray(said) ? said[at] : `${/^(pain|effort)_/.test(line) ? "emote/" : ""}${id}_${line}_${String(at + 1).padStart(2, "0")}`);
    this.upNext.set(key, { at, file });
    return file;
  }
  // speak lets a hero say the first of the lines they have, unless they are saying something that
  // matters as much. Of the others one at a time has something to say.
  speak(hero, lines, who, rank, gain = 1, delay = 0) {
    const line = lines.find(l => this.book.voices[hero]?.[l]); if (!line || this.off || !this.talks) return;
    const file = this.next(hero, line), asked = performance.now(), busy = () => {
      const now = this.context.currentTime, on = m => m && m.until > now;
      return on(this.mouths.get(who)) && this.mouths.get(who).rank >= rank || rank === LINE && who !== "me" && [...this.mouths].some(([k, m]) => k !== "me" && k !== who && m.rank > GRUNT && on(m));
    };
    const go = () => {
      const buffer = this.files.get(file)?.buffer; if (!buffer || this.off || !this.talks || busy() || performance.now() - asked > 1500) return;
      const old = this.mouths.get(who); if (old && old.until > this.context.currentTime) this.fade(old, 0.08);
      this.mouths.set(who, { ...this.start(buffer, SPEECH * gain * (rank === GRUNT ? 0.7 : 1), 1, { delay }), rank, until: this.context.currentTime + delay + buffer.duration });
      this.load(this.next(hero, line, true));
    };
    if (busy()) return;
    if (this.files.get(file)?.buffer) go(); else this.load(file).then(go);
  }
}
