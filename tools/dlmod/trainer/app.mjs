// The Item Trainer's page: scenarios, builds, the item pages and the controls around the arena.
// engine.mjs plays the fight, view.mjs draws it, probe.mjs answers "what does this item do".

import { crew, find as findBest } from "./best.mjs";
import { DAYS, earned, outfit, popular, upgraded } from "./builds.mjs";
import { CROSSHAIR, Control, gauge, mark, vitals } from "./control.mjs";
import { FOCUS, WORTH, arm, bite, counters } from "./counters.mjs";
import { jump, rush, steer, surge } from "./motion.mjs";
import { bouts, everything, opponent, DUEL_SECONDS } from "./duel.mjs";
import { Sim, TICK, distance, imbuable, imbueSlot, index, itemRules, itemState, levelOf, scaled } from "./engine.mjs";
import { bundled, changed, past, span, withOld } from "./patches.mjs";
import { GUN_SECONDS, SHOWN, facts, gradeDiff, imbueDiff, ranking, score, spellDamage, spellRanking, statChange, statDiff, withItem, withoutItem } from "./probe.mjs";
import { GOALS } from "./goals.mjs";
import { replay, valueAt, wanted as ordered } from "./order.mjs";
import { beside, called } from "./roster.mjs";
import { FACE, SCENARIOS, field as others, sceneOf } from "./scenarios.mjs";
import { person, readLink, writeLink } from "./share.mjs";
import { ART, drawing, iconButton, line } from "./icons.mjs";
import { ACTIVES, GRADES, SLOTS, invested, isActive, offer, pointsSpent, souls, usedIn } from "./shop.mjs";
import { Sound } from "./sound.mjs";
import { STATES, STATS, language, num, pick, secs, setLanguage, statName, statValue, t } from "./text.mjs";
import { nameTips } from "./tips.mjs";
import * as pack from "./pack.mjs";
import { Recent } from "./recent.mjs";
import { Portrait, View, load3D } from "./view.mjs";

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const TOKEN = new URLSearchParams(location.search).get("t") || "";
const SAVED = "dlmod-trainer-2";
const PROJECT = "https://github.com/MrHakan/deadlock-modkit";
// Links go to the trainer on the web: the address dlmod serves it at opens on this computer alone.
const WEB = /^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname) ? "https://mrhakan.github.io/deadlock-modkit/" : location.origin + location.pathname;

const [data, book, notes] = await Promise.all(["data.json", "sounds.json", "history.json"].map(f => fetch(f).then(r => r.json())));
const ix = index(data);

// With a token, dlmod's studio serves this page and can read the installed game.
const api = async (name, body) => {
  const r = await fetch("/api/" + name, { method: "POST", headers: { "X-Studio": TOKEN, "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  const out = await r.json();
  if (!r.ok) throw new Error(out.error || r.statusText);
  return out;
};
api.url = (name, query) => `/api/${name}?${new URLSearchParams({ ...query, t: TOKEN })}`;
let game = null;
if (TOKEN) {
  try {
    const g = await api("trainer");
    game = { api, heroes: new Set(g.heroes), build: g.build, values: g.build && g.build !== data.clientVersion ? useValues(g.values, g.build) : 0 };
  } catch { game = null; }
}
// useValues puts the installed game's own numbers in place of the bundled ones, for a game of
// another build. Most numbers stay the same between builds: when they do not agree, the game's
// file is read wrong or has changed too much, and the bundled numbers are the better ones. When the
// game is the newer one, the bundled numbers become the items' older selves.
function useValues(values, build) {
  const change = [];
  let same = 0;
  for (const [cls, props] of Object.entries(values)) {
    const row = ix.items.get(cls) || ix.abilities[cls];
    if (row) for (const [name, v] of Object.entries(props)) if (row.props[name]) { if (Math.abs(row.props[name].v - v) < 1e-3) same++; else change.push([row.props[name], v, cls, name]); }
  }
  if (same < 500 || change.length > same / 4) return 0;
  const items = change.filter(([prop, , cls]) => ix.items.has(cls) && prop.l !== undefined);
  if (build > data.clientVersion && items.length) notes.patches.unshift(bundled(build, items.map(([prop, , cls, name]) => ({ cls, name, prop }))));
  for (const [prop, v] of change) prop.v = v;
  return change.length;
}

const before = past(data, notes, game?.values ? game.build : 0), pastOf = cls => before.get(cls) || [];

// --- state ---
// item is the one on show. trying says it is only being tried, from a list or a link: the next one
// replaces it. What the shop sells is yours until you sell it, and opening the shop settles a try.
// face is whose side of it the card tells; auto lets the item choose the scene that shows it best.
const fresh = () => ({ scenario: "dummy", auto: true, immortal: true, units: [person("me", "me", "hero_haze", { items: ["upgrade_toxic_bullets"] })], selected: "me", item: "upgrade_toxic_bullets", trying: null, face: "enemy", shelf: "weapon", imbueSlot: 0, lang: "", speed: 1, volume: 0.6, muted: false, itemsByHand: false, fov: 90, sens: 1, pov: null, seconds: 15, rival: null, sort: "dps", spell: -1, spellSort: "amount", most: 9999, goal: "all", focus: "loss", each: 2, once: false, budget: 0, log: "items" });
let state = fresh(), own = null, news = ""; // own is your build while a link's is on show; news is what the notice says
try {
  const old = JSON.parse(localStorage.getItem(SAVED));
  if (old?.units?.[0]?.role === "me" && old.units.every(u => ix.heroes.has(u.hero))) {
    state = { ...state, ...old };
    for (const u of state.units) u.items = u.items.filter(c => ix.items.has(c));
    if (!ix.heroes.has(state.rival?.hero)) state.rival = null; else state.rival.items = state.rival.items.filter(c => ix.items.has(c));
    if (!ix.items.has(state.item)) state.item = state.trying = null;
    own = state;
  }
} catch { /* nothing saved, or no storage */ }
const known = { ix, levels: data.levels.length, scenes: SCENARIOS.map(s => s.id) }, linked = readLink(location.hash, known);
if (linked) {
  state = { ...state, ...linked.state };
  if (own && writeLink(own) === writeLink(state)) own = null;
  news = linked.lost || own ? "linked" : "";
} else { own = null; if (location.hash.startsWith("#b=")) news = "badLink"; }
// save keeps your build for the next visit, a link's only if you have none of your own, and keeps
// the address a link to what is on the page.
const habits = () => { const { lang, speed, volume, muted, wordless, itemsByHand, fov, sens } = state; return { lang, speed, volume, muted, wordless, itemsByHand, fov, sens }; }; // yours, whatever build is on show
function save() {
  try { localStorage.setItem(SAVED, JSON.stringify(own ? { ...own, ...habits() } : state)); } catch { /* private window */ }
  try { history.replaceState(null, "", "#" + writeLink(state)); } catch { /* too many in a row for the browser */ }
}
addEventListener("hashchange", () => location.reload()); // another link, opened in the same tab
setLanguage(state.lang || (navigator.language || "").slice(0, 2));

// versus says which of the item's older selves fights next to today's (null: none); older is that fight.
let control = null, versus = null, older = null, pastView = null, lead = null;
let sim, recent = new Recent(), view = null, sound = null, running = true, left = 0, log = [], no3d = "", ranks = null, compared = null, job = 0, seen = new Map(), drawer = "";
const who = id => state.units.find(u => u.id === id);
const eyes = () => control?.on ? "me" : state.pov; // through whose eyes you look
const selected = () => who(state.selected) || state.units[0], mine = () => state.units[0];
const heroName = u => pick(ix.heroes.get(u.hero.cls || u.hero).name);
const unitName = id => { // names two of the same hero apart
  const u = who(id); if (!u) return "";
  const same = state.units.filter(o => o.hero === u.hero && o.role === u.role);
  const twin = u.role !== "me" && state.units.some(o => o.hero === u.hero && o.role !== u.role);
  return heroName(u) + (same.length > 1 ? " " + (same.indexOf(u) + 1) : "") + (twin ? ` (${t(u.role)})` : "");
};
const abilityOf = (u, slot) => ix.abilities[ix.heroes.get(u.hero).abilities[slot]];
const kindOf = cls => ix.items.has(cls) ? "item" : ix.abilities[cls] ? "ability" : "";
const image = cls => (ix.items.get(cls) || ix.abilities[cls])?.img || "";
const pic = (path, cls = "pic") => path ? `<img class="${cls}" src="${esc(data.assets + path)}" alt="" loading="lazy">` : "";
const OWN = { investment: "investment", boons: "boons", gun: "gun", melee: "melee", drill: "drill", regen: "regenSrc", bulletlifesteal: "bulletlifesteal", spiritlifesteal: "spiritlifesteal", dashjump: "dashjump", parry: "parry" };
const sourceName = cls => cls ? pick((ix.items.get(cls) || ix.abilities[cls])?.name) || (OWN[cls] ? t(OWN[cls]) : cls) : "";
const named = s => s.replace(/\[(\w+)\]/g, (_, c) => ix.heroes.has("hero_" + c) ? pick(ix.heroes.get("hero_" + c).name) : sourceName(ix.abilities[c] ? c : "upgrade_" + c)); // [class] in a text is the name
const price = u => u.items.reduce((n, c) => n + souls(ix.items.get(c)), 0);

// scenario puts the ready-made units on the field; yours keeps its build.
function scenario(id) {
  const s = sceneOf(id), me = mine(); armed = null;
  Object.assign(me, { x: 0, y: 0, hpPct: 1, order: person("", "me", me.hero, { order: { ...s.order, headshots: me.order.headshots, accuracy: me.order.accuracy } }).order });
  if (state.rival) Object.assign(me.order, everything());
  const units = s.id === FACE && state.rival ? [opponent(state.rival, me.order)] : others(s, me.level);
  Object.assign(state, { scenario: s.id, immortal: !!s.immortal, units: [me, ...units], selected: "me", pov: null });
  if (s.view === "enemy") look("sees");
}

function rebuild(aim) {
  for (const u of state.units) for (const c of u.items) if (ix.items.get(c).imbue) u.imbue[c] = imbueSlot(data, ix.items.get(c), u.hero, u.imbue[c] ?? 0);
  if (state.rival) { versus = null; const foe = state.scenario === FACE && who("e1"); if (foe) state.rival = structuredClone(buildOf(foe)); } // where they meet, the rival can be changed like any enemy
  save();
  sim = new Sim(data, state, { explain: true }); recent = new Recent();
  older = state.rival ? state.scenario === FACE ? null : { rival: true, data, sim: new Sim(data, rivalSide()) } : versus !== null && mine().items.includes(state.item) && pastOf(state.item)[versus] || null;
  if (older && !older.rival) { older = { ...older, data: withOld(data, older.item), seconds: span(state.seconds, older.item, ix.items.get(state.item)) }; older.sim = new Sim(older.data, state); } else if (!older) versus = null;
  document.body.classList.toggle("versus", !!older); document.body.classList.toggle("rivals", !!older?.rival); $("past").hidden = !older;
  if (control?.on) handsOn(); else itemHands();
  left = 0; log = []; ranks = null; compared = null; verdict = null; job++; unseek(); if (drawer === "compare") compare(); if (drawer === "order") workOut(); if (drawer === "counter") scout();
  sound?.prepare(cast());
  if (view) { view.pov = eyes(); view.focus = state.item; view.reset(sim.units); if (aim) view.frame(sim.units, faced()); view.inset(insets()); }
  if (older && view) {
    pastView ||= Object.assign(new View($("past"), { ...view.o, floor: () => shade("--past") }), { gameModels: view.gameModels ||= new Map() });
    Object.assign(pastView, { pov: eyes(), drive: view.drive, focus: state.item }); pastView.reset(older.sim.units); pastView.inset(pastInsets()); if (aim) pastView.frame(older.sim.units, faced());
  }
  renderAll();
  if (state.rival) judge(); else if (older) weigh();
}
const shade = name => getComputedStyle(document.body).getPropertyValue(name).trim();
const views = () => older && pastView ? [view, pastView] : view ? [view] : [];
const cast = () => state.units.map(u => ({ hero: u.hero, abilities: ix.heroes.get(u.hero).abilities, items: u.items }));
const change = run => { run(); if (selected() !== mine()) state.auto = false; rebuild(); }; // a changed enemy stays: no item picks another scene over it
function put(u, cls, slot = 0) { if (!u.items.includes(cls)) { u.items.push(cls); if (ix.items.get(cls).imbue) u.imbue[cls] ??= slot; } }
function take(u, cls) { u.items = u.items.filter(c => c !== cls); delete u.imbue[cls]; if (u === mine() && state.trying === cls) state.trying = null; }

// look turns the card, and the camera with it, to one side of the item.
const foe = () => who(sim?.targetOf(sim.unit("me"))?.id) || state.units.find(u => u.role === "enemy");
const faced = () => ({ me: mine(), ally: state.units.find(u => u.role === "ally"), enemy: foe() })[state.face]?.id;
function look(face) { state.face = face; state.pov = face === "sees" ? (state.units.find(u => u.role === "enemy")?.id ?? null) : null; }

// buy puts an item into a unit's next slot, or into the slot of the component it is built from. It
// returns why not, if it cannot be bought.
function buy(u, cls) {
  const o = offer(ix, u.items, cls); if (o.why) return o.why;
  const slot = o.used.map(c => u.imbue[c]).find(n => n !== undefined); // an upgrade stays in its component's ability
  for (const c of o.used) take(u, c);
  u.items = o.items; if (ix.items.get(cls).imbue) u.imbue[cls] = slot ?? (u === mine() ? state.imbueSlot : 0);
  return "";
}
// choose tries an item on, in place of the one tried before.
function choose(cls, old = null) {
  const me = mine();
  if (!me.items.includes(cls)) {
    const { why } = offer(ix, me.items.filter(c => c !== state.trying), cls);
    if (why === "slots" || why === "actives") return told(why);
    if (state.trying) take(me, state.trying); put(me, cls, state.imbueSlot); state.trying = cls;
  }
  show(cls, old);
}
// show puts an item you wear on show, in a scene that suits it.
function show(cls, old = null) {
  const me = mine();
  versus = old; scouted = "";
  state.item = cls; state.shelf = souls(ix.items.get(cls)) ? ix.items.get(cls).slot : "brawl"; state.selected = "me";
  if (state.rival) return rebuild(); // a duel stays in its scene
  if (!["details", "compare", "popular", "best", "order", "counter"].includes(drawer)) drawer = "";
  const f = factsOf(buildOf(me), cls), says = list => list.some(x => !x.always && sentence(x));
  look(itemRules(ix.items.get(cls))?.on === "ally" ? "ally" : says(f.enemy) ? "enemy" : says(f.ally) && !says(f.me) ? "ally" : "me");
  if (state.auto) suit(f);
  running = true; rebuild(true);
}
// wear puts a whole set of items on you, with the level and upgrades that come with it, if any. What
// you had on before is kept until unwear brings it back; sets tried one after another do not replace it.
let kept = null, worn = "";
const wearing = () => { const { level, tiers, items, imbue } = mine(); return { level, tiers: [...tiers], items: [...items], imbue: { ...imbue } }; };
function wear(items, imbue, more = {}) {
  if (!kept || JSON.stringify(wearing()) !== worn) kept = wearing();
  dress({ ...more, items: [...items], imbue: { ...imbue } });
  worn = JSON.stringify(wearing());
}
function unwear() { const was = kept; kept = null; if (was) dress(was); }
function dress(set) {
  Object.assign(mine(), set); state.trying = null;
  const item = set.items.includes(state.item) ? state.item : set.items.at(-1);
  if (item) show(item); else { state.item = null; rebuild(); }
}
// suit sets up the fight in which the item does its thing.
function suit(f, want) {
  const i = ix.items.get(state.item), def = itemRules(i) || {}, me = mine(), slot = i.imbue ? imbueSlot(data, i, me.hero, me.imbue[i.cls] ?? state.imbueSlot) : 0;
  const good = s => f.me.some(x => x.status === s);
  const id = want ? want : good("stealth") ? "stealth" : def.on === "ally" || (!def.aura && f.ally.some(x => x.kind === "heal" || x.kind === "barrier" || (x.kind === "effect" && !x.aura))) ? "support" : def.ccd || def.ward || good("unstoppable") ? "control"
    : def.parried ? "melee" : def.foecast ? "burst" : def.guard || def.deflect || good("bulletproof") || def.dying || def.hurt || (f.me.some(x => x.kind === "barrier") && def.active) ? "gun" : def.on === "aoe" || f.me.some(x => x.key === "extraTargets") || f.zones.length || f.beam ? "group" : "dummy";
  scenario(id);
  if (versus !== null) state.immortal = true; // a fight that goes on, for cooldowns to come round
  const o = me.order, spell = def.cast || def.ability || i.imbue || (def.dealt && !def.bullet && !def.hit);
  Object.assign(o, { shoot: id !== "stealth", use: !!def.active, parry: !!def.parried || !!def.parryup, dash: !!(def.dashjump || def.stamina) });
  if (def.headshot) o.headshots = 0.5;
  if (def.melee || def.swing || def.throughParry) o.melee = "heavy";
  if (spell) o.cast = i.imbue ? [0, 1, 2, 3].map(n => n === slot) : [true, true, true, versus !== null];
}

// --- small pieces of page ---
const option = (value, label, now) => `<option value="${esc(value)}"${String(value) === String(now) ? " selected" : ""}>${esc(label)}</option>`;
const field = (label, input, out = "") => `<div class="field"><label>${esc(label)}</label>${input}${out ? `<output>${out}</output>` : ""}</div>`;
const slider = (act, min, max, step, value, label) => `<input type="range" data-act="${act}" min="${min}" max="${max}" step="${step}" value="${value}" aria-label="${esc(label)}">`;
const tile = (act, attrs, inner, cls = "") => `<button class="tile ${cls}" data-act="${act}" ${attrs}>${inner}</button>`;

// --- the item card ---
const NO_SIGN = new Set(["slow", "bshred", "sshred", "mshred", "frSlow", "dashSlow", "takenCut"]);
const modText = mods => Object.entries(mods || {}).map(([k, v]) => `${esc(statName(k))} <b>${statValue(k, v, !NO_SIGN.has(k))}</b>`).join(", ");
const kindName = k => t(k + "Kind");
function sentence(f) {
  const parts = [];
  if (f.kind === "damage") return t("fDamage", `<b>${num(f.amount)}</b>`, kindName(f.type)) + " " + (f.dot ? t("fTick") : t("fHit"));
  if (f.kind === "heal") return t("fHeal", `<b>${num(f.amount)}</b>`);
  if (f.kind === "barrier") return t("fBarrier", `<b>${num(f.amount)}</b>`) + (f.dur ? ", " + t("per", secs(f.dur)) : "");
  if (f.kind === "resist") return t("fResist", f.status ? pick(STATES[f.status][0]) : t("tabItem"));
  if (f.kind === "ability") return modText(f.mods) + " " + t(f.imbued ? "fImbued" : "fAbility");
  if (f.kind === "charges") return t("fCharges", f.count);
  if (f.kind === "shot") return f.key === "pierce" ? t("fShotPierce") : f.key === "repeat" ? t("fShotRepeat") : f.key === "extraTargets" ? t("fShotTargets") : t({ wp: "fShotWp", extra: "fShotExtra" }[f.key] || "fShotFlat", `<b>${f.key === "flat" ? num(f.value) : num(f.value * 100, 1) + "%"}</b>`);
  if (f.kind === "swing") return t("fSwing", `<b>${f.key === "mult" ? num(f.value * 100, 1) + "%" : num(f.value)}</b>`);
  if (f.kind === "guard") return t("fGuard", `<b>${num(f.share * 100, 1)}%</b>`);
  if (f.kind === "deflect") return t("fDeflect", num(f.chance));
  if (f.kind === "cooldown") return t("fCooldown", secs(f.amount));
  if (f.kind === "charge") return t("fCharge");
  if (f.status && STATES[f.status]) { const [name, does] = STATES[f.status]; parts.push(`<b>${esc(pick(name))}</b>${pick(does) ? " (" + esc(pick(does)) + ")" : ""}`); }
  if (f.mods && Object.keys(f.mods).length) parts.push(modText(f.mods));
  if (f.dot) parts.push(f.dot.dps ? t(f.dot.max ? "fDotMax" : f.dot.pct ? "fDotCur" : "fDot", `<b>${num(f.dot.dps)}</b>`) : t("fDamage", "", kindName(f.dot.type || "spirit")).trim());
  if (f.hot) parts.push(t("fHot", `<b>${num(f.hot)}</b>`));
  if (f.amp) parts.push(t("fAmp", `<b>${num(f.amp * 100, 1)}%</b>`));
  if (f.leech) parts.push(t("fLeech", `<b>${num(f.leech * 100, 1)}%</b>`));
  if (f.grow) parts.push(t("fGrow", num(f.grow)));
  if (f.bullets) parts.push(t("fBullets"));
  if (!parts.length) return "";
  if (f.conditional) parts.push(t("conditional")); else if (f.aura) parts.push(t("aura")); else if (f.dur) parts.push(t("per", secs(f.dur)));
  if (f.stacks > 1) parts.push(t("upTo", f.stacks));
  return parts.join(", ");
}
function sees(f) { // what the other team gets to see of an item
  const out = [], on = f.enemy, mine = f.me, area = f.zones.find(z => z.radius);
  if (on.some(x => x.kind === "effect")) out.push(t("sIcon")); else if (on.some(x => x.kind === "damage")) out.push(t("sDamage"));
  const locks = [...new Set(on.filter(x => x.status && STATES[x.status]).map(x => `${pick(STATES[x.status][0])} (${pick(STATES[x.status][1])})`))];
  if (locks.length) out.push(t("sLocks", locks.join(", ")));
  if (area) out.push(t("sArea", num(area.radius, 1)));
  if (f.beam) out.push(t("sBeam"));
  if ([...mine, ...f.ally].some(x => x.kind === "barrier")) out.push(t("sBarrier"));
  if (mine.some(x => x.grow)) out.push(t("sGrow"));
  const stealth = mine.find(x => x.status === "stealth");
  if (stealth) out.push(stealth.spotted ? t("sStealth", num(stealth.spotted, 0)) : t("sStealthFull"));
  if (mine.some(x => x.status === "void" || x.status === "untargetable")) out.push(t("sVoid"));
  const states = [...new Set(mine.filter(x => ["unstoppable", "invulnerable", "bulletproof", "deathproof", "airborne"].includes(x.status)).map(x => { const [n, d] = STATES[x.status]; return pick(n) + (pick(d) ? ` (${pick(d)})` : ""); }))];
  if (states.length) out.push(t("sOther", states.join(", ")));
  return out.length ? out : [t("sNothing")];
}
const buildOf = u => ({ hero: u.hero, level: u.level, tiers: u.tiers, items: u.items, imbue: { ...u.imbue } });
function factsOf(build, cls) {
  const key = JSON.stringify([build, cls]);
  if (!seen.has(key)) { if (seen.size > 60) seen.clear(); seen.set(key, facts(data, build, cls)); }
  return seen.get(key);
}
const propValue = (prop, S) => { const l = data.labels[prop.l], v = scaled(prop, S); return (v > 0 && l[2] !== "-" ? esc(l[2]) : "") + num(v) + esc(l[3]); };
const propLine = (prop, S) => data.labels[prop.l] ? `<b>${propValue(prop, S)}</b><span>${esc(pick(data.labels[prop.l]))}</span>` : "";
const diffTable = (rows, name, show) => `<table><tbody>${rows.map(r => `<tr><td>${name(r)}</td><td class="dim">${show(r, r.from)}</td><td>${show(r, r.to)}</td></tr>`).join("")}</tbody></table>`;
const change1 = (name, from, to, worse = false) => `<li class="diff"><span>${name}</span><span class="from">${from}</span><b${worse ? ' class="bad"' : ""}>${to}</b></li>`;
const unitOf = (a, r) => r.name === "charges" ? "" : data.labels[a.props[r.name]?.l]?.[3] || "";
const nameOf = (a, r) => esc(r.name === "charges" ? statName("charges") : pick(data.labels[a.props[r.name]?.l]) || r.name);

function renderCard() {
  const u = mine(), i = state.item && ix.items.get(state.item);
  document.body.dataset.slot = i?.slot || "weapon";
  if (state.rival) { $("card").innerHTML = duelCard(); $("card").dataset.key = ""; return; }
  if (older) { $("card").innerHTML = versusCard(i); $("card").dataset.key = ""; return; }
  if (!i) { $("card").innerHTML = `<h1>${t("title")}</h1><p class="desc">${t("pickItem")}</p><div class="row"><button class="main" data-act="shop">${t("chooseItem")}</button></div>`; return; }
  const def = itemRules(i), build = buildOf(u), has = u.items.includes(i.cls), slot = i.imbue ? imbueSlot(data, i, u.hero, u.imbue[i.cls] ?? state.imbueSlot) : 0;
  if (i.imbue) build.imbue[i.cls] = slot;
  const f = factsOf(build, i.cls), diff = statDiff(data, build, i.cls), ability = i.imbue && abilityOf(u, slot), imb = i.imbue ? imbueDiff(data, build, i.cls, slot) : [];
  const lines = list => list.filter(x => !x.always).map(sentence).filter(Boolean).map(s => `<li>${s}</li>`);
  const sides = { me: [...lines(f.me), ...diff.map(r => change1(esc(statName(r.stat)), statValue(r.stat, r.from), statValue(r.stat, r.to)))], ally: lines(f.ally), enemy: lines(f.enemy), sees: sees(f).map(x => `<li>${esc(x)}</li>`) };
  const list = sides[state.face], MOST = 5, words = i.text.filter(x => x[0] !== "innate" && x[1]).map(([, en, tr]) => pick([en, tr])).join(" ");
  const key = i.cls + language(), picked = $("card").dataset.key !== key; $("card").dataset.key = key;
  $("card").innerHTML = `<h1${picked ? ' class="in"' : ""}>${esc(pick(i.name))}</h1>
    <p class="meta">${t(i.slot)}, ${i.cost < 9999 ? t("cost", num(i.cost, 0)) : t("brawl")}</p>
    ${pastOf(i.cls).length ? `<button class="link since" data-act="versus" data-n="0">${esc(t(pastOf(i.cls)[0].patch.date ? "versus" : "versusBuild", patchName(pastOf(i.cls)[0].patch)))}</button>` : ""}
    ${words ? `<p class="desc">${esc(words)}</p>` : ""}
    ${i.imbue ? `<div class="imbue"><p>${t("imbueOn")} <b>${esc(pick(ability.name))}</b></p><div class="row">${ix.heroes.get(u.hero).abilities.map((c, n) => tile("slot", `data-slot="${n}" data-hint aria-label="${esc(pick(ix.abilities[c].name))}" aria-pressed="${n === slot}"${imbuable(data, i, u.hero, n) ? "" : " disabled"}`, pic(ix.abilities[c].img, "") + (n === slot ? pic(i.img, "badge") : ""), n === slot ? "on" : "")).join("")}</div>
      ${imb.length ? `<ul>${imb.slice(0, 3).map(r => change1(nameOf(ability, r), num(r.from) + unitOf(ability, r), num(r.to) + unitOf(ability, r))).join("")}</ul>` : ""}</div>` : ""}
    <div class="sides" role="tablist">${["me", "ally", "enemy", "sees"].map(k => `<button role="tab" data-act="face" data-k="${k}" aria-selected="${k === state.face}" class="${sides[k].length ? "" : "empty"}">${t("side_" + k)}</button>`).join("")}</div>
    <ul class="says">${list.slice(0, MOST).join("") || `<li>${t(state.face === "enemy" ? "nothingEnemy" : "nothingAlly")}</li>`}${list.length > MOST ? `<li><button class="link" data-act="open" data-k="details">${t("moreLines", list.length - MOST)}</button></li>` : ""}</ul>
    <div class="row wrap"><button class="main" data-act="shop">${t("shop")}</button>${!has || state.trying === i.cls ? `<button data-act="keep">${t("keep")}</button>` : `<button data-act="sell" data-cls="${i.cls}">${t("sell")}</button>`}<button class="link" data-act="open" data-k="details">${t("details")}</button></div>
    ${def?.missing || itemState(i) === "stats" ? `<button class="link small" data-act="open" data-k="details">${t("statePart")}</button>` : ""}`;
}

// --- an item against its older self ---
function patchName({ build, date }) {
  if (!date) return t("aBuild", build);
  const day = new Date(date + "T12:00"), far = Date.now() - day > 300 * 864e5;
  return day.toLocaleDateString(language() === "tr" ? "tr-TR" : "en-US", { day: "numeric", month: "long", ...(far && { year: "numeric" }) });
}
const patchTitle = p => p.date ? t("changedOn", patchName(p)) : patchName(p);
function versusCard(i) {
  const list = pastOf(i.cls), value = (r, v) => { // as the tooltip writes it
    if (v === undefined) return t("noValue");
    const l = data.labels[r.l]; return l && r.part === "v" ? (v > 0 && l[2] !== "-" ? esc(l[2]) : "") + num(v) + esc(l[3]) : r.part === "cost" ? num(v, 0) : num(v, 3);
  };
  const rows = changed(older.item, i).map(r => change1(r.part === "cost" ? t("price") : esc(pick(data.labels[r.l])) + (r.part === "v" ? "" : ", " + t("per_" + r.part)), value(r, r.from), value(r, r.to)));
  const s = older.score, team = state.units.some(u => u.role === "ally"), share = k => Math.abs(s.b[k] - s.a[k]) / Math.max(1, Math.abs(s.a[k]));
  const differs = s && [...MEASURES, ["foeHeal", "mFoeHeal"]].filter(([k]) => (k !== "foes" || team) && share(k) > 0.001 && measure(k, s.a[k], older.seconds) !== measure(k, s.b[k], older.seconds)).sort(([a], [b]) => share(b) - share(a)).slice(0, 4); // the four that differ most
  return `<h1>${esc(pick(i.name))}</h1>
    ${list.length > 1 ? `<div class="whens">${list.map((o, n) => `<button data-act="versus" data-n="${n}" aria-pressed="${n === versus}">${esc(t("beforePatch", patchName(o.patch)))}</button>`).join("")}</div>` : `<p class="meta">${esc(patchTitle(older.patch))}</p>`}
    <div class="was"><h3>${t("whatChanged")}</h3><ul class="was">${rows.join("")}</ul>
    <h3>${t("sameSeconds", older.seconds)}</h3>${!s ? `<p>…</p>` : differs.length ? `<ul class="was">${differs.map(([k, name]) => change1(t(name), measure(k, s.a[k], older.seconds), measure(k, s.b[k], older.seconds))).join("")}</ul>` : `<p>${t(scouted ? "sameEverywhere" : "sameFight")}</p>`}</div>
    ${older.redone ? `<p>${t("redone")}</p>` : ""}<p>${t("restToday")}</p>
    <div class="row wrap"><button class="main" data-act="versus">${t("endVersus")}</button><button data-act="shop">${t("chooseItem")}</button></div>`;
}
// weigh plays both fights ahead, long enough for the item's cooldown to come round. When the scene
// shows no difference and the item may pick its scene, it looks for the one that shows it best.
let scouted = "";
function weigh() {
  const now = job, o = older, cls = state.item, key = cls + versus, seconds = o.seconds;
  const play = (setup, seeds) => ({ a: score(o.data, setup, "me", seconds, seeds), b: score(data, setup, "me", seconds, seeds) });
  const gap = s => Math.max(...Object.keys(s.a).map(k => Math.abs(s.b[k] - s.a[k]) / Math.max(1, Math.abs(s.a[k]), Math.abs(s.b[k]))));
  const show = s => { o.score = s; renderCard(); }, later = run => setTimeout(() => { if (now === job) run(); }, 20);
  later(() => {
    const here = play(state, [7, 21, 42]), f = factsOf(buildOf(mine()), cls);
    if (!state.auto || scouted === key || gap(here) >= 0.01) return show(here);
    scouted = key;
    let best = null;
    const look = ([s, ...rest]) => {
      if (!s) { if (!best) return show(here); suit(f, best.id); return rebuild(true); }
      const real = state; state = structuredClone(real); suit(f, s.id); const found = gap(play(state, [7])); state = real;
      if (found >= 0.01 && found > (best?.found || 0)) best = { id: s.id, found };
      later(() => look(rest));
    };
    look(SCENARIOS);
  });
}
function updateEras() {
  if (!older) return;
  if (older.rival) return updateSides();
  const sums = [older.sim, sim].map(s => s.totals("me")), heals = sums.some(s => s.heal >= 1);
  [["past", "oldOne", t("beforePatch", patchName(older.patch))], ["arena", "newOne", t("today")]].forEach(([id, name, when], n) => {
    const html = `<b>${t(name)}</b><span>${esc(when)}</span><span>${t("eraDamage", num(sums[n].damage, 0))}${heals ? ", " + t("eraHeal", num(sums[n].heal, 0)) : ""}</span>`, el = $(id).querySelector(".era");
    if (el.dataset.html !== html) el.innerHTML = el.dataset.html = html;
  });
}

// --- your build against another one ---
// state.rival is the other build. It fights next to yours, in the same scene with the same orders,
// or as your enemy in the scene where the two meet. verdict is how the tests went so far.
let verdict = null;
const judged = new Map();
const rivalSide = () => ({ ...state, units: state.units.map(u => u === mine() ? { ...u, ...state.rival } : u) });
function rivalry(build) {
  state.trying = null; state.auto = false; state.rival = structuredClone({ hero: build.hero, level: build.level, tiers: build.tiers, items: build.items, imbue: build.imbue });
  if ([FACE, "support", "stealth"].includes(state.scenario)) scenario("dummy"); else Object.assign(mine().order, everything());
  look("enemy"); news = drawer = ""; state.selected = "me"; running = true; rebuild(true);
}
function endDuel() {
  state.rival = null; drawer = "";
  if (state.scenario === FACE) scenario("dummy"); else mine().order = person("", "me", mine().hero, { order: sceneOf(state.scenario).order }).order;
  rebuild(true);
}
// readRival starts a duel with the build of a link, whatever the chat wrote around it.
let badRival = "";
function readRival(text) {
  const found = text.match(/b(?:=|%3D)1\S+/i), link = found && readLink("#" + found[0], known);
  badRival = link ? "" : t("badLink"); if (!link) return renderDrawer();
  rivalry(link.state.units[0]); if (link.lost) { setText($("why"), t("lostItems", link.lost)); whyUntil = performance.now() + 4000; }
}
// judge plays the tests ahead, a fight at a time so that the arena keeps moving: first the scene
// that is on, then all of them.
function judge() {
  const now = job, me = mine(), aim = { headshots: me.order.headshots, accuracy: me.order.accuracy }, a = state.rival, b = structuredClone(buildOf(me)), key = JSON.stringify([a, b, aim]), kept = judged.get(key);
  const mineNow = structuredClone(state), rivalNow = structuredClone(rivalSide()), seeds = [7, 21, 42], sums = [{}, {}];
  const v = verdict = { rows: kept || [], done: !!kept, here: null }, run = kept ? null : bouts(data, a, b, aim);
  const draw = () => { renderCard(); if (drawer === "duel" && $("bouts")) $("bouts").innerHTML = boutRows(); };
  let n = older ? 0 : 6;
  const step = () => { // false once there is nothing left to play
    if (n < 6) {
      const s = score(data, n % 2 ? mineNow : rivalNow, "me", DUEL_SECONDS, [seeds[n >> 1]]), sum = sums[n++ % 2];
      for (const k in s) sum[k] = (sum[k] || 0) + s[k] / seeds.length;
      if (n === 6) { v.here = { a: sums[0], b: sums[1] }; draw(); }
      return true;
    }
    const r = run?.next();
    if (r?.value) { v.rows.push(r.value); if (drawer === "duel") draw(); }
    if (r && !r.done) return true;
    if (r) { v.done = true; if (judged.size > 60) judged.clear(); judged.set(key, v.rows); }
    draw();
  };
  const next = () => {
    const until = performance.now() + 12;
    while (now === job) { if (!step()) return; if (performance.now() > until) return setTimeout(next); }
  };
  setTimeout(next, 20);
}
const duo = (name, yours, theirs, lead = 0) => `<li class="diff"><span>${name}</span><span${lead > 0 ? ' class="lead"' : ""}>${yours}</span><span${lead < 0 ? ' class="lead"' : ""}>${theirs}</span></li>`;
function duelCard() {
  const v = verdict, me = mine(), r = state.rival, count = n => (v?.rows || []).filter(x => x.better === n).length, [won, lost] = [count(1), count(-1)], s = v?.here;
  const team = state.units.some(u => u.role === "ally"), gap = k => Math.abs(s.b[k] - s.a[k]) / Math.max(1, Math.abs(s.a[k]), Math.abs(s.b[k])), show = (k, x) => measure(k, x, DUEL_SECONDS);
  const rows = s && [...MEASURES, ["foeHeal", "mFoeHeal", -1]].filter(([k]) => (k !== "foes" || team) && gap(k) > 0.01 && show(k, s.a[k]) !== show(k, s.b[k])).sort(([a], [b]) => gap(b) - gap(a)).slice(0, 4);
  return `<h1>${t(!v?.done ? "duelWait" : won > lost ? "duelMine" : lost > won ? "duelRival" : "duelEven")}</h1>
    <p class="meta">${v?.done ? t("duelTally", v.rows.length, won, lost, count(0)) : "&nbsp;"}</p>
    <ul class="duo"><li class="diff head"><span></span><span>${t("yours")}</span><span>${t("rival")}</span></li>${me.hero !== r.hero ? duo(t("hero"), esc(heroName(me)), esc(heroName(r))) : ""}${duo(t("soulsWord"), num(price(me), 0), num(price(r), 0))}${me.level !== r.level ? duo(t("level"), me.level, r.level) : ""}</ul>
    ${older ? `<h3>${esc(t("inFight", pick(sceneOf(state.scenario).name), DUEL_SECONDS))}</h3>${!rows ? `<p>…</p>` : rows.length ? `<ul class="duo">${rows.map(([k, name, way]) => duo(t(name), show(k, s.b[k]), show(k, s.a[k]), (s.b[k] - s.a[k]) * way)).join("")}</ul>` : `<p>${t("duelSame")}</p>`}` : ""}
    <div class="row wrap"><button class="main" data-act="open" data-k="duel">${t("duelScenes")}</button><button data-act="endduel">${t("duelEnd")}</button></div>
    ${me.level !== r.level ? `<button class="link since" data-act="samelevel">${esc(t("duelLevel", me.level))}</button>` : ""}`;
}
// boutRows are the tests, each with how it went for both.
function boutRows() {
  const says = (r, x, seat) => r.wins ? t("bWins", r.wins[seat], r.n) : x.won * 2 > x.n ? t("bWon", num(x.wonAt, 1)) : x.died * 2 > x.n ? t("bDied", num(x.diedAt, 1)) : t("bStood", num(x.dps, 0));
  return (verdict?.rows || []).map(r => `<button data-act="scene" data-id="${r.id}" aria-pressed="${r.id === state.scenario}"><b>${esc(pick(sceneOf(r.id).name))}</b><span${r.better > 0 ? ' class="lead"' : ""}>${says(r, r.b, 1)}</span><span${r.better < 0 ? ' class="lead"' : ""}>${says(r, r.a, 0)}</span></button>`).join("") + (verdict?.done ? "" : `<p class="dim">…</p>`);
}
function duelBody() {
  const paste = `<input type="text" id="rival" data-act="rival" autocomplete="off" spellcheck="false" placeholder="${t("duelPaste")}" aria-label="${t("duelPaste")}">${badRival ? `<p class="bad" role="status">${badRival}</p>` : ""}`;
  return state.rival ? `<div class="bouts head"><span></span><span>${t("yours")}</span><span>${t("rival")}</span></div><div class="bouts" id="bouts">${boutRows()}</div><p class="dim">${t("duelRule", DUEL_SECONDS)}</p><h3>${t("duelOther")}</h3>${paste}<button data-act="endduel">${t("duelEnd")}</button>` : `<p>${t("duelHow")}</p>${paste}`;
}
// updateSides says under which arena is whose, with what the rival carries.
function updateSides() {
  const r = state.rival, side = (id, name, hero, level, more = "") => {
    const el = $(id).querySelector(".era"), html = `<b>${t(name)}</b><span>${esc(hero)}, ${t("level").toLocaleLowerCase(language())} ${level}</span><span class="sum"></span>${more}`;
    if (el.dataset.html !== html) el.innerHTML = el.dataset.html = html;
    const sum = (id === "past" ? older.sim : sim).totals("me"); setText(el.querySelector(".sum"), t("eraDamage", num(sum.damage, 0)) + (sum.heal >= 1 ? ", " + t("eraHeal", num(sum.heal, 0)) : ""));
  };
  side("arena", "yours", heroName(mine()), mine().level);
  side("past", "rival", heroName(r), r.level, `<div class="pack">${r.items.map(c => `<span class="tile ${ix.items.get(c).slot}" data-tip data-cls="${c}" role="img" tabindex="0" aria-label="${esc(sourceName(c))}">${pic(image(c), "")}</span>`).join("")}</div>`);
}

// --- the bar: you and your abilities, with what you have bought of them ---
// The name of an ability's upgrade: the game's own words, or the numbers it changes.
function gradeText(a, n) {
  const said = pick(a.tiers[n - 1]); if (said) return said.replace(/(\d)\.0(?!\d)/g, "$1");
  return (a.up[n - 1] || []).map(([name, v, how]) => {
    const l = name === "AbilityCharges" ? ["Charges", statName("charges"), "", ""] : data.labels[a.props[name]?.l];
    return l ? `${v > 0 ? "+" : "−"}${how ? "×" : ""}${num(Math.abs(v))}${how ? "" : l[3]} ${pick(l)}` : "";
  }).filter(Boolean).join(", ");
}
function renderBar() {
  const u = mine(), h = ix.heroes.get(u.hero), points = data.levels[u.level - 1][2], rest = points - pointsSpent(u.tiers), on = document.activeElement?.closest?.("#bar [id]")?.id;
  $("bar").innerHTML = `<div class="skill"><button class="swap" data-act="roster" id="swap" data-hint data-key="H" aria-label="${t("changeHero")}">${line("swap")}</button>${tile("unit", `data-id="me" data-hint aria-label="${esc(heroName(u) + ", " + t("level") + " " + u.level)}"`, pic(h.icon, "") + `<span class="n">${u.level}</span>`, "face")}</div>
    <div class="group">${h.abilities.map((c, i) => {
      const a = ix.abilities[c], im = u.items.find(x => ix.items.get(x).imbue && (u.imbue[x] ?? 0) === i);
      return `<div class="skill"><div class="grades" aria-hidden="true">${[3, 2, 1].map(n => `<i${u.tiers[i] >= n ? ' class="has"' : ""}>${u.tiers[i] >= n ? "" : GRADES[n - 1]}</i>`).join("")}</div>${tile("raise", `data-slot="${i}" id="ab${i}" data-tip aria-label="${esc(pick(a.name))}, ${t("gradeOf", u.tiers[i])}"`, `${pic(a.img, "")}<kbd>${i + 1}</kbd>${im ? pic(image(im), "badge") : ""}<span class="n"></span><span class="cd"></span>`)}</div>`;
    }).join("")}</div><div class="points${rest < 0 ? " over" : ""}" role="img" data-hint aria-label="${esc(t("pointsOf", points - rest, points, u.level))}">${pic(ART.point, "")}${rest}</div>${Control.possible() ? `<button class="take" data-act="control" id="take" data-hint data-key="T" aria-label="${t("control")}">${line("aim")}<span>${t("control")}</span><kbd>T</kbd></button>` : ""}`;
  if (on) $(on)?.focus({ preventScroll: true });
  renderHud();
}
// grade buys one more upgrade of an ability, or gives the last one back.
function grade(slot, by, u = mine()) {
  const n = Math.max(0, Math.min(GRADES.length, u.tiers[slot] + by)); if (n === u.tiers[slot]) return told(by > 0 ? "top" : "bottom");
  const touch = tip.classList.contains("touch") && tipOf; u.tiers[slot] = n; if (u !== mine()) state.auto = false; rebuild();
  if (by > 0) sound?.speak(u.hero, ["upgrade_power" + (slot + 1)], u.id, 2);
  if (touch) showTip($("ab" + slot), true);
}

// --- at the bottom left, as in the game: what is invested in each shop section, and what you carry ---
const BONUS = { weapon: "wp", vitality: "baseHpPct", spirit: "sp" };
function renderHud() {
  const u = mine(), spent = sim.unit("me").spent, gain = (k, v) => "+" + num(v) + (k === "spirit" ? "" : "%");
  let n = -1;
  $("hud").innerHTML = `<div class="invest">${["weapon", "spirit", "vitality"].map(k => {
    const { bonus, next, share } = invested(data, k, spent[k]), says = t("invested", t(k), num(spent[k], 0), gain(k, bonus), statName(BONUS[k])) + (next ? " " + t("nextStep", num(next[0], 0), gain(k, next[1])) : "");
    return `<div class="${k}${bonus ? "" : " none"}" role="img" data-hint aria-label="${esc(says)}"><em style="--art:url(${esc(data.assets + ART[k])})"></em><b>${gain(k, bonus)}</b><span>${num(spent[k], 0)}</span><i style="--share:${share}"></i></div>`;
  }).join("")}</div>
    <div class="carried">${Array.from({ length: Math.max(SLOTS, u.items.length) }, (_, at) => {
    const c = u.items[at]; if (!c) return at === u.items.length ? tile("shop", `data-hint data-key="B" aria-label="${t("addItem")}"`, "+", "plus") : `<span class="tile free" data-act="shop"></span>`;
    const i = ix.items.get(c), a = i.imbue && abilityOf(u, u.imbue[c] ?? 0), key = itemRules(i)?.active && ++n < 4 ? "ZXCV"[n] : "";
    return tile("item", `data-cls="${c}" data-tip aria-label="${esc(pick(i.name))}"${key ? ` data-key="${key.toLowerCase()}"` : ""}${itemRules(i)?.active ? " data-active" : ""}`, `${pic(i.img, "")}<em>${["", "I", "II", "III", "IV"][i.tier] || ""}</em>${key ? `<kbd>${key}</kbd>` : ""}${a ? pic(a.img, "badge") : ""}<span class="cd"></span>`, `${i.slot}${c === state.item ? " on" : ""}${c === state.trying ? " try" : ""}`);
  }).join("")}</div>${n < 0 ? "" : `<button class="self" data-act="autoitems" role="switch" aria-checked="${itemsAlone()}" data-hint="${t("selfItemsAbout")}"><i></i>${t("selfItems")}</button>`}`;
}
const setText = (el, s) => { if (el && el.textContent !== s) el.textContent = s; };
const wait = s => s > 0.05 ? num(s, s < 10 ? 1 : 0) : "";
function updateBar() {
  const u = sim.unit("me");
  u.abilities.forEach((a, i) => { const el = $("ab" + i); if (!el) return; setText(el.querySelector(".cd"), a.spec.passive ? "" : wait((a.charges < 1 ? a.ready : a.nextUse) - sim.time)); setText(el.querySelector(".n"), a.max > 1 ? String(a.charges) : ""); el.classList.toggle("locked", u.stops("cast") && !u.has("busy")); });
  document.querySelectorAll("#hud [data-active]").forEach(el => { setText(el.querySelector(".cd"), wait((u.cds[el.dataset.cls] || 0) - sim.time)); el.classList.toggle("locked", u.stops("item")); });
}
function renderTools() {
  const box = $("tools"), name = pick(sceneOf(state.scenario).name), made = language() + !!sound;
  if (box.dataset.made !== made) { // from then on the buttons stay, so that what a press changes is seen moving
    box.dataset.made = made;
    box.innerHTML = `<button data-act="open" data-k="scene" class="icon" data-hint="${t("scenario")}">${line("scene")}<b></b></button>${iconButton("play", "pause", t("pause"), 'id="play" data-key="P"')}${iconButton("restart", "restart", t("restart"), 'id="restart"')}${sound ? iconButton("mute", "sound", t("sound"), 'id="mute" data-key="M"', '<i class="dot"></i>') : ""}${iconButton("share", "share", t("share"), `id="share" data-hint="${t("shareAbout")}"`)}${iconButton("open", "build", t("buildMenu"), 'data-k="builds"')}${iconButton("open", "more", t("more"), 'data-k="more"')}<a class="icon star" href="${PROJECT}" target="_blank" rel="noopener" data-hint aria-label="${t("starRepo")}">${line("star")}</a>`;
  }
  for (const el of box.querySelectorAll("[data-k]")) el.setAttribute("aria-expanded", drawer === el.dataset.k);
  const scene = box.firstElementChild; scene.setAttribute("aria-label", t("scenario") + ": " + name); setText(scene.lastElementChild, name);
  if (sound) { const asleep = sound.asleep && !state.muted, el = $("mute"); el.setAttribute("aria-pressed", !state.muted); el.setAttribute("aria-label", t(asleep ? "wakeSound" : "sound")); el.classList.toggle("asleep", asleep); }
  document.documentElement.lang = language(); document.title = "Deadlock Modkit: " + t("title");
  renderPlay();
}
const renderPlay = () => { const el = $("play"), now = running ? "pause" : "play"; el.querySelector("path").setAttribute("d", drawing(now)[0][1]); el.setAttribute("aria-label", t(now)); };
// flick plays what trainer.css moves under this class, from the start at each press.
const flicks = new Map();
function flick(el, name, ms) { clearTimeout(flicks.get(name)); el.classList.remove(name); void el.offsetWidth; el.classList.add(name); flicks.set(name, setTimeout(() => el.classList.remove(name), ms)); }

// --- the program's version, and a newer one ---
let about = null;
function renderNews() {
  const el = $("news");
  el.hidden = !news; if (!news) return;
  if (news === "link") { // the browser did not let the page copy it
    el.innerHTML = `<input readonly value="${esc(WEB + "#" + writeLink(state))}" aria-label="${t("share")}">${iconButton("later", "close", t("close"))}`;
    return;
  }
  const words = { out: t("newVersion", about?.latest), busy: t("updating"), done: t("updated", about?.latest), linked: t("fromLink") + (linked?.lost ? " " + t("lostItems", linked.lost) : ""), badLink: t("badLink") }[news] ?? news;
  el.innerHTML = `<span class="grow">${esc(words)}</span>${news === "out" ? `<button data-act="update">${t("update")}</button>` : ""}${news === "linked" && own && !state.rival ? `<button data-act="duel">${t("duelGo")}</button>` : ""}${news === "linked" && own ? `<button data-act="mine">${t("backToMine")}</button>` : ""}${news === "busy" ? "" : iconButton("later", "close", t("close"))}`;
}
if (TOKEN) api("about").then(a => { about = a; if (a.latest && !news) news = "out"; renderNews(); renderDrawer(); }).catch(() => {});

// --- the drawer: one thing at a time, over the right side ---
const drawers = {
  scene: { title: () => t("scenario"), body() {
    const faces = us => us.map(u => `<img class="${u.role}" src="${esc(data.assets + ix.heroes.get(u.hero).icon)}" alt="" loading="lazy">`).join("");
    return `${state.rival ? "" : `<label class="check"><input type="checkbox" data-act="auto"${state.auto ? " checked" : ""}> ${t("autoScene")}</label>`}
      <div class="scenes">${SCENARIOS.map(s => `<button data-act="scene" data-id="${s.id}" aria-pressed="${s.id === state.scenario}"><span class="faces">${faces(s.units)}</span><b>${esc(pick(s.name))}</b>${s.id === state.scenario ? `<span class="about">${esc(named(pick(s.about)))}</span>` : ""}</button>`).join("")}</div>
      <h3>${t("onField")}</h3>
      <div class="cast">${state.units.map(x => tile("unit", `data-id="${x.id}" data-hint aria-label="${esc(unitName(x.id))}"`, pic(ix.heroes.get(x.hero).icon, ""), "face " + x.role)).join("")}</div>
      <div class="row wrap"><button data-act="add" data-role="enemy">${t("addEnemy")}</button><button data-act="add" data-role="ally">${t("addAlly")}</button></div>
      <label class="check"><input type="checkbox" data-act="immortal"${state.immortal ? " checked" : ""}> ${t("immortal")}</label>`;
  } },
  unit: { title: () => unitName(state.selected), body: unitBody },
  details: { title: () => t("details"), body: detailsBody },
  duel: { title: () => t("duel"), back: "builds", body: duelBody },
  more: { title: () => t("more"), body() {
    return `<nav class="menu"><button data-act="open" data-k="compare">${line("compare")}<b>${t("tabCompare")}</b><span>${t("compareAbout")}</span></button><button data-act="open" data-k="stats">${line("stats")}<b>${t("tabStats")}</b><span>${t("statsAbout")}</span></button><button data-act="open" data-k="log">${line("log")}<b>${t("tabLog")}</b><span>${t("logAbout")}</span></button><button data-act="open" data-k="anims">${line("anims")}<b>${t("anims")}</b><span>${t("animsAbout")}</span></button>${game ? `<a href="/?t=${encodeURIComponent(TOKEN)}">${line("studio")}<b>${t("studio")}</b></a>` : ""}<a class="star" href="${PROJECT}" target="_blank" rel="noopener">${line("star")}<b>${t("starRepo")}</b></a></nav>
      ${field(t("speed"), `<div class="pips">${[0.25, 0.5, 1, 2].map(v => `<button data-act="speed" data-v="${v}" aria-pressed="${v === state.speed}">${num(v)}×</button>`).join("")}</div>`)}
      ${sound ? field(t("sound"), slider("volume", 0, 1, 0.05, state.muted ? 0 : state.volume, t("sound")), Math.round((state.muted ? 0 : state.volume) * 100) + "%") + `<label class="check"><input type="checkbox" data-act="talks"${state.wordless ? "" : " checked"}> ${t("talks")}</label>` : ""}
      ${field(t("lang"), `<div class="pips">${[["tr", "Türkçe"], ["en", "English"]].map(([k, n]) => `<button data-act="lang" data-v="${k}" lang="${k}" aria-pressed="${k === language()}">${n}</button>`).join("")}</div>`)}
      <h3>${t("keysTitle")}</h3><dl class="keys">${[[t("space"), "holdFire"], ["R", "autoFire"], ["1–4", "abilities"], ["Z X C V", "keyItems"], ["B", "shop"], ["H", "changeHero"], ["Q", "lightM"], ["E", "heavyM"], ["F", "parry"], ["Shift", "dash"], ["W A S D", "move"], ...(Control.possible() ? [["T", "control"]] : []), ["P", "pause"], ["M", "mute"]].map(([k, n]) => `<dt><kbd>${k}</kbd></dt><dd>${t(n)}</dd>`).join("")}</dl>
      <p class="dim">${esc(sourceNote())} ${t("schematic")}</p>
      <button data-act="reset">${t("reset")}</button>
      <p class="app"><img src="icon.svg" width="28" height="28" alt=""> ${TOKEN ? "Deadlock Modkit " + esc(about?.version ?? "") : `<span><a href="${PROJECT}">Deadlock Modkit</a> <span class="dim">${t("getApp")}</span></span>`}</p>`;
  } },
  builds: { title: () => t("buildMenu"), body: () => `<nav class="menu">${[["popular", "popular", "popularAbout"], ["best", "best", "bestAbout"], ["order", "tabOrder", "orderAbout"], ["counter", "counter", "counterAbout"], ["duel", "duel", "duelAbout"]].map(([k, name, about]) => `<button data-act="open" data-k="${k}">${line(k)}<b>${t(name)}</b><span>${t(about)}</span></button>`).join("")}</nav>` },
  popular: { title: () => t("popular"), back: "builds", body: popularBody }, best: { title: () => t("best"), back: "builds", body: bestBody }, order: { title: () => t("tabOrder"), back: "builds", body: orderBody }, counter: { title: () => t("counter"), back: "builds", body: counterBody },
  compare: { title: () => t("tabCompare"), back: "more", body: compareBody }, stats: { title: () => t("statsOf", unitName(state.selected)), back: "more", body: statsBody }, log: { title: () => t("tabLog"), back: "more", body: logBody }, anims: { title: () => t("anims"), back: "more", body: animsBody },
};
// --- the game's own animations: saved to a file where the game is, and brought along to the web ---
let clips = null, packing = ""; // what is kept in this browser, and what there is to say about the file
const hintsOf = cls => ix.heroes.get(cls).abilities.map(c => [c, ix.abilities[c].name[0], ...(book.sources[c]?.acts || [])]);
function animsBody() { return `<p>${game ? t("animsGame") : clips ? t("animsOn", clips.heroes, clips.build || "?") : t("animsFree")}</p>
  ${game ? `<button data-act="saveanims"${packing && packing.busy ? " disabled" : ""}>${t("animsSave")}</button>` : `${clips ? "" : `<h3>${t("animsHow")}</h3><ol><li>${t("anims1")}</li><li>${t("anims2")}</li><li>${t("anims3")}</li></ol>`}
  <label class="file"><input type="file" data-act="anims" accept=".dlanim">${t("animsPick")}</label>${clips ? `<button data-act="dropanims">${t("animsOff")}</button>` : ""}`}
  ${packing ? `<p role="status"${packing.bad ? ' class="bad"' : ""}>${esc(packing.say)}</p>` : ""}<p class="dim">${t(game ? "animsOwn" : "animsStay")}</p>`; }
function sayAnims(say, more) { packing = say && { say, ...more }; if (drawer === "anims") renderDrawer(); }
async function saveAnims() {
  try {
    const list = data.heroes.filter(h => game.heroes.has(h.cls.slice(5))), name = cls => pick(ix.heroes.get(cls).name);
    const { blob, heroes, missed } = await pack.write(api, game.build, list.map(h => h.cls), hintsOf, (n, all, cls) => sayAnims(t("animsBusy", n + 1, all, name(cls)), { busy: true }));
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = pack.FILE; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    sayAnims(t("animsSaved", heroes, pack.FILE, num(blob.size / 1e6, 1)) + (missed.length ? " " + t("animsMissed", missed.map(m => name(m[0])).join(", ")) : ""));
  } catch (e) { sayAnims(t("animsFailed", e.message), { bad: true }); }
}
async function loadAnims(file) {
  sayAnims(t("animsReading"));
  try { const found = await pack.read(file); try { await pack.keep(found); } catch (e) { throw new Error(t("animsFull", e?.message || e)); } clips = await pack.about(); await view?.recast(); sayAnims(""); } catch (e) { sayAnims({ not: t("animsNot"), newer: t("animsNewer") }[e.message] || e.message, { bad: true }); }
}
if (!game) pack.about().then(a => { clips = a; if (a) renderDrawer(); }).catch(() => {}); // some browsers keep nothing in a private window
const sourceNote = () => { const from = view && view.sources(); return [no3d || (from?.has("figure") ? "" : t(from?.has("game") ? "modelsGame" : from?.has("pack") ? "modelsPack" : "modelsWeb")), view?.stuck() && t("noClips", view.stuck()), game && game.values ? t("valuesGame", game.build, game.values) : t("valuesData", data.clientVersion)].filter(Boolean).join(". ") + "."; };
function renderDrawer() {
  const el = $("drawer"), d = drawers[drawer], on = !!d;
  if (el.classList.toggle("open", on), el.inert = !on, view?.inset(insets()), older && pastView?.inset(pastInsets()), !on) return;
  const at = el.scrollTop, key = drawer + (drawer === "unit" ? state.selected + lately : ""), same = el.dataset.key === key;
  el.innerHTML = `<header>${d.back ? iconButton("open", "back", t("back"), `data-k="${d.back}"`) : ""}<h2>${esc(d.title())}</h2>${iconButton("close", "close", t("close"), 'data-key="Esc"')}</header>${d.body()}`;
  el.dataset.key = key; el.scrollTop = same ? at : 0;
  if (drawer === "order") readOrder();
}
// With two arenas the page itself makes room for the drawer, and the card lies on the past one, or on yours in a duel.
const under = () => ({ top: Math.min(290, innerHeight * 0.42) }); // the names of a duel stand over its arenas, with the rival's items
const insets = () => control?.on ? { left: 0, right: 0, bottom: 0, top: 0 } : innerWidth <= 820 ? { left: 0, right: 0, bottom: 0 } : older && !older.rival ? { left: 0, right: 0, bottom: 130 } : { left: 400, right: drawer && !older ? 400 : 0, bottom: 130, ...(older && under()) };
const pastInsets = () => control?.on || innerWidth <= 820 ? insets() : { left: older?.rival ? 0 : 400, right: 0, bottom: 130, ...(older?.rival && under()) };

const opened = new Set(["does"]); // the sections of a character that stand open
const part = (k, title, inner) => `<details data-k="${k}"${opened.has(k) ? " open" : ""}><summary>${title}</summary>${inner}</details>`;
// A character has two pages: what happened to them in the last minute, which a click on an enemy in the
// arena opens, and their setup.
let lately = false;
function unitBody() {
  return `<div class="pips">${[["lately", "lastMinute"], ["setup", "setup"]].map(([k, name]) => `<button data-act="page" data-k="${k}" aria-pressed="${(k === "lately") === lately}">${t(name)}</button>`).join("")}</div>${lately ? `<div id="lately">${latelyBody()}</div>` : setupBody()}`;
}
const HITS = { gun: ART.shoot, melee: ART.heavy };
function latelyBody() {
  const u = selected(), r = recent.of(u.id, sim.time), crowd = state.units.length > 2, span = Math.max(1, Math.round(r.seconds));
  const names = ids => ids.map(id => id === u.id ? t("themselves") : unitName(id)).filter(Boolean).join(", "), says = list => list.filter(Boolean).join(", ");
  const row = (src, title, note, side = "", bar = "", cls = "") => `<li class="${cls}"><span class="pic">${pic(HITS[src] || image(src), "")}</span><span class="grow"><b>${esc(title)}</b>${note ? `<small>${note}</small>` : ""}</span>${side}${bar}</li>`;
  const hit = h => row(h.src, sourceName(h.src), says([(crowd || h.from === u.id) && esc(names([h.from])), kindName(h.kind), t("times", num(h.n, 0)), h.crits && t("ofHead", num(h.crits, 0))]), `<strong>${num(h.amount, 0)}</strong>`, `<i style="--share:${h.amount / r.hits[0].amount}"></i>`, h.kind);
  const effect = e => {
    const what = says([...[...e.states].map(s => `<b>${esc(pick(STATES[s][0]))}</b>`), modText(e.mods), ...Object.entries(e.amp).map(([k, v]) => modText({ [k === "spirit" ? "spiritTaken" : k === "bullet" ? "bulletTaken" : "taken"]: v })), e.dot && t("overTime"), e.bullets && t("onBullets"), e.hot && t("fHot", `<b>${num(e.hot)}</b>`), e.leech && t("fLeechAny", `<b>${num(e.leech * 100, 1)}%</b>`)]);
    const did = says([Math.abs(e.credit) >= 1 && t(e.credit > 0 ? "moreDamage" : "lessDamage", num(Math.abs(e.credit), 0)), e.heal >= 1 && t("didHeal", num(e.heal, 0)), e.barrier >= 1 && t("fBarrier", num(e.barrier, 0))]);
    const by = [...e.by].filter(id => id !== u.id), when = e.time ? `<span class="when${e.now ? " now" : ""}">${secs(Math.max(0.1, Math.round(e.time * 10) / 10))}</span>` : "";
    return row(e.src, sourceName(e.src) + (e.stacks > 1 ? ` ×${num(e.stacks, 0)}` : ""), [what, did && `<em>${did}</em>`, crowd && by.length && esc(names(by))].filter(Boolean).join("<br>"), when);
  };
  const list = (title, rows, show, none) => `<section class="lately"><h3>${t(title)}</h3>${rows.length ? `<ul>${rows.map(show).join("")}</ul>` : `<p class="dim">${t(none)}</p>`}</section>`;
  return `<p class="toll"><b>${num(r.damage, 0)}</b><span>${t("tookIn", span)}<br><span class="dim">${says([t("aSecond", num(r.damage / span, 0)), r.absorbed >= 1 && t("onBarrier", num(r.absorbed, 0)), r.kills && t("fell", r.kills)])}</span></span></p>
    ${list("whatHurt", r.hits, hit, "noHits")}${list("whatWeakened", r.bad, effect, "noneWeakened")}${list("whatHelped", r.good, effect, "noneHelped")}
    ${[...r.bad, ...r.good].some(e => Math.abs(e.credit) >= 1) ? `<p class="dim">${t("creditNote")}</p>` : ""}`;
}
function setupBody() {
  const u = selected(), me = mine(), h = ix.heroes.get(u.hero), row = data.levels[u.level - 1], o = u.order, foes = state.units.filter(x => (x.role === "enemy") !== (u.role === "enemy"));
  return `<button class="who ${u.role}" data-act="roster" data-for="${u.id}">${pic(h.icon, "")}<span class="grow"><span class="dim">${t(u.role)}</span><b>${esc(heroName(u))}</b><span>${line("swap")}${t("changeHero")}</span></span></button>
    ${field(t("level"), slider("level", 1, data.levels.length, 1, u.level, t("level")), u.level)}
    ${u !== me ? field(t("distance"), slider("distance", 1.5, 60, 0.5, distance(u, me), t("distance")), num(distance(u, me), 1) + " m") : ""}
    ${part("does", t(u === me ? "ordersMe" : "orders"), deeds(u, h))}
    ${part("items", `${t("items")} <span class="dim">${u.items.length ? t("cost", num(price(u), 0)) : t("none")}</span>`, `<div class="carry">${u.items.map(c => tile("sell", `data-cls="${c}" data-tip aria-label="${esc(t("sell") + ": " + pick(ix.items.get(c).name))}"`, pic(image(c), "") + `<span class="x">×</span>`, ix.items.get(c).slot)).join("")}${tile("shop", `data-for="${u.id}" data-hint aria-label="${t("addItem")}"`, "+", "plus")}</div>
      ${u.items.filter(c => ix.items.get(c).imbue).map(c => field(pick(ix.items.get(c).name), `<select data-act="imbue" data-cls="${c}" aria-label="${t("imbueOn")}">${h.abilities.map((a, i) => !imbuable(data, ix.items.get(c), u.hero, i) ? "" : option(i, pick(ix.abilities[a].name), u.imbue[c] ?? 0)).join("")}</select>`)).join("")}
      <div class="row wrap">${u.items.length ? `<button data-act="clear">${t("clearItems")}</button>` : ""}${state.units.length > 1 ? `<select data-act="copy" aria-label="${t("copyFrom")}">${option("", t("copyFrom"), "")}${state.units.filter(x => x !== u).map(x => option(x.id, unitName(x.id), "")).join("")}</select>` : ""}</div>`)}
    ${part("tiers", t("tier"), `${h.abilities.map((c, i) => `<div class="does"><span data-tip data-slot="${i}">${pic(ix.abilities[c].img)}</span><span class="grow">${esc(pick(ix.abilities[c].name))}</span><div class="pips">${[0, 1, 2, 3].map(n => `<button data-act="tier" data-slot="${i}" data-n="${n}" aria-pressed="${u.tiers[i] === n}" ${n ? `data-hint="${esc(gradeText(ix.abilities[c], n))}"` : ""}>${n}</button>`).join("")}</div></div>`).join("")}<p class="dim">${t("levelInfo", num(row[0], 0), row[1], row[2])}</p>`)}
    ${part("fine", t("fine"), `${field(t("startHealth"), slider("hpPct", 0.05, 1, 0.05, u.hpPct, t("startHealth")), Math.round(u.hpPct * 100) + "%")}
      ${field(t("headshots"), slider("headshots", 0, 1, 0.05, o.headshots, t("headshots")), Math.round(o.headshots * 100) + "%")}
      ${field(t("accuracy"), slider("accuracy", 0, 1, 0.05, o.accuracy, t("accuracy")), Math.round(o.accuracy * 100) + "%")}
      ${field(t("move"), `<select data-act="move" aria-label="${t("move")}">${["hold", "approach", "retreat"].map(v => option(v, t(v), o.move)).join("")}</select>`)}
      ${field(t("target"), `<select data-act="target" aria-label="${t("target")}">${option("", t("nearest"), o.target || "")}${foes.map(x => option(x.id, unitName(x.id), o.target || "")).join("")}</select>`)}`)}
    <div class="row">${iconButton("pov", "eye", t("eyes"), `data-id="${u.id}" aria-pressed="${state.pov === u.id}"`)}${iconButton("open", "stats", t("tabStats"), 'data-k="stats"')}${u !== me ? iconButton("remove", "remove", t("remove")) : ""}</div>`;
}
// deeds are the things a character can do, one picture each. A picture does it once or keeps doing
// it, as the switch above them says; a lit one is being kept up, and a click on it ends that. The gun
// is only ever kept up. A character who still keeps something up is not on Once, whatever was chosen
// for another one: every restart of the fight would have them do it again.
let once = false;
const atRest = u => ({ cast: [false, false, false, false], melee: "", parry: false, dash: false, ...(u !== mine() && { use: false }) }); // your own items have a switch of their own
const keepsUp = u => Object.keys(atRest(u)).filter(k => k === "cast" ? u.order.cast.some(Boolean) : u.order[k]);
const onOnce = u => once && !keepsUp(u).length;
function deeds(u, h) {
  const o = u.order, me = u === mine(), one = onOnce(u), use = u.items.find(c => itemRules(ix.items.get(c))?.active);
  const deed = (k, name, img, key, on, more = "data-hint") => tile("deed", `data-k="${k}" ${more} aria-label="${esc(name)}" aria-pressed="${!!on}"${me && key ? ` data-key="${key}"` : ""}`, `${pic(img, "")}${me && key ? `<kbd>${key}</kbd>` : ""}`);
  return `<div class="pips">${[[1, "once"], [0, "always"]].map(([v, k]) => `<button data-act="often" data-v="${v}" aria-pressed="${!!v === one}">${t(k)}</button>`).join("")}</div>
    <div class="deeds">${deed("shoot", t("shoot"), ART.shoot, t("space"), o.shoot && !(me && byHand))}${h.abilities.map((c, i) => deed("cast" + i, pick(ix.abilities[c].name), ix.abilities[c].img, i + 1, o.cast[i], `data-tip data-slot="${i}"`)).join("")}${deed("light", t("lightM"), ART.light, "Q", o.melee === "light")}${deed("heavy", t("heavyM"), ART.heavy, "E", o.melee === "heavy")}${deed("parry", t("parry"), ART.parry, "F", o.parry)}${deed("dash", t("dash"), ART.dash, "Shift", o.dash)}${use ? deed("use", t("autoItems"), image(use), "", me ? itemsAlone() : o.use) : ""}</div>`;
}

function detailsBody() {
  const i = state.item && ix.items.get(state.item); if (!i) return "";
  const u = mine(), def = itemRules(i), build = buildOf(u), diff = statDiff(data, build, i.cls), S = sim.unit("me").S, f = factsOf(build, i.cls);
  const into = data.items.filter(x => x.from?.includes(i.cls)), link = c => `<button data-act="item" data-cls="${c}" data-tip class="withpic">${pic(image(c))}${esc(sourceName(c))}</button>`;
  return `<div class="tip ${i.slot}">${pic(i.img, "")}<div><h3>${esc(pick(i.name))}</h3>${language() === "tr" && i.name[0] !== i.name[1] ? `<span class="dim">${esc(i.name[0])}</span>` : ""}</div></div>
    ${def?.missing ? `<p class="warn"><b>${t("statePart")}.</b> ${esc(pick(def.missing))}</p>` : itemState(i) === "stats" ? `<p class="warn">${t("stateStats")}</p>` : ""}${def?.guess ? `<p class="warn"><b>${t("guess")}.</b> ${esc(pick(def.guess))}</p>` : ""}
    ${i.text.map(([kind, en, tr, props]) => `<section>${kind !== "innate" ? `<h3>${t(kind)}</h3>` : ""}${en ? `<p>${esc(pick([en, tr]))}</p>` : ""}<div class="props">${props.map(n => i.props[n] ? propLine(i.props[n], S) : "").join("")}</div></section>`).join("")}
    ${def?.charges && !f.me.some(x => x.kind === "charges") ? `<p class="dim">${esc(t("chargedOnly", heroName(u)))}</p>` : ""}
    ${i.imbue ? `<p class="dim">${t("imbueLook")}</p>` : ""}
    ${diff.length ? `<section><h3>${esc(t("changesYou", heroName(u), u.level))}</h3>${diffTable(diff, r => esc(statName(r.stat)), (r, v) => statValue(r.stat, v))}<p class="dim">${t("withInvestment")}</p></section>` : ""}
    ${i.from?.length ? `<section><h3>${t("builds")}</h3><div class="row wrap">${i.from.map(link).join("")}</div></section>` : ""}${into.length ? `<section><h3>${t("buildsInto")}</h3><div class="row wrap">${into.map(x => link(x.cls)).join("")}</div></section>` : ""}`;
}

// --- what players use ---
const played = new Map(); // hero -> { list } once deadlock-api answered, { failed } when it did not
function popularBody() {
  const u = mine(), got = played.get(u.hero);
  if (!got) {
    const mark = {}; played.set(u.hero, mark);
    popular(ix, u.hero).then(list => { mark.list = list; }, e => { console.warn(e); mark.failed = true; }).then(() => { if (drawer === "popular") renderDrawer(); });
  }
  if (got?.failed) return `<p>${t("popularFail")}</p><button data-act="repopular">${t("retry")}</button>`;
  if (!got?.list) return `<p class="dim">…</p>`;
  if (!got.list.length) return `<p>${t("popularNone")}</p>`;
  const back = kept ? `<button data-act="unwear">${t("undoWear")}</button>` : "";
  let any = false;
  return `<p>${esc(t("popularOf", heroName(u), DAYS))}</p><div class="pubs">${got.list.map((b, n) => {
    const { items, left } = b.set ||= outfit(ix, b), on = !any && items.length === u.items.length && items.every(c => u.items.includes(c)); any ||= on;
    return `<button data-act="wear" data-n="${n}" aria-pressed="${on}"><b>${esc(b.name)}</b><span>${t("playedWon", num(b.matches, 0), num(b.wins / b.matches * 100, 0))}</span><span class="set">${items.map(c => pic(image(c), ix.items.get(c).slot)).join("")}</span></button>${on ? `<div class="plan"><p>${t(left.length ? "woreMost" : "woreAll", items.length, u.level, left.length)}</p>${back}${part("plan", t("wholeList"), b.groups.map(g => `<section><h3>${esc(g.optional ? t("optional", groupName(g)) : groupName(g))}</h3><div class="carry">${g.items.map(m => tile("item", `data-cls="${m.cls}" data-tip aria-label="${esc(sourceName(m.cls))}"`, pic(image(m.cls), ""), ix.items.get(m.cls).slot + (u.items.includes(m.cls) ? "" : " spare"))).join("")}</div></section>`).join(""))}</div>` : ""}`;
  }).join("")}</div>${any ? "" : back}<p class="dim">${t("popularNote")}</p>`;
}
// Groups have their author's own names, or one of the game's, which builds hold by its key.
const groupName = g => { const k = g.name.match(/^#Citadel_HeroBuilds_(Early|Mid|Late|Lane)(Game)?$/)?.[1]; return k ? t("grp" + k) : g.name.startsWith("#") || !g.name.trim() ? t("items") : g.name; };

// --- comparing ---
const MEASURES = [["dps", "mDps", 1], ["heal", "mHeal", 1], ["taken", "mTaken", -1], ["foes", "mFoes", -1], ["kill", "mKill", -1], ["death", "mDeath", 1]];
const measure = (k, v, s = state.seconds) => (k === "kill" || k === "death") ? (v >= s - 0.01 ? k === "kill" ? t("never", s) : secs(s) + "+" : secs(v)) : num(v, older ? undefined : 0);
function compareBody() {
  const i = state.item && ix.items.get(state.item), sorts = { dps: "mDps", heal: "mHeal", taken: "mTaken", death: "mDeath", kill: "mKill" }, spell = state.spell;
  return `${i ? `<p>${esc(t("compareInfo", pick(i.name), state.seconds))}</p>${compared ? `<table><thead><tr><th></th><th>${t("without")}</th><th>${t("with")}</th></tr></thead><tbody>${MEASURES.map(([k, name, way]) => { const a = compared.a[k], b = compared.b[k], d = (b - a) * way; return `<tr><td>${t(name)}</td><td class="dim">${measure(k, a)}</td><td class="${Math.abs(b - a) < Math.max(0.5, Math.abs(a) * 0.005) ? "" : d > 0 ? "ok" : "bad"}">${measure(k, b)}</td></tr>`; }).join("")}</tbody></table>${compared.spells ? spellTable(compared.spells) : ""}` : `<p class="dim">…</p>`}` : ""}
    ${field(t("seconds"), slider("seconds", 5, 40, 5, state.seconds, t("seconds")), state.seconds)}
    <section><h3>${t("rank")}</h3>${spellPicker()}<p class="dim">${spell < 0 ? t("rankAbout") : esc(t("rankSpell", pick(abilityOf(mine(), spell).name)))}</p>${field(t("sortBy"), `<select data-act="sort" aria-label="${t("sortBy")}">${Object.entries(spell < 0 ? sorts : { amount: "sortUse", steady: "sortSteady" }).map(([k, n]) => option(k, t(n), spell < 0 ? state.sort : state.spellSort)).join("")}</select>`)}
    ${field(t("maxCost"), `<select data-act="most" aria-label="${t("maxCost")}">${[800, 1600, 3200, 6400, 9999].map(v => option(v, v === 9999 ? t("anyCost") : t("cost", num(v, 0)), state.most)).join("")}</select>`)}
    <button class="main" data-act="rank">${ranks && !ranks.done ? t("stop") : t("rankGo")}</button></section><div id="ranks">${rankTable()}</div>`;
}
// spellPicker chooses what the items are tried on: the whole fight, or one of your abilities.
const spellPicker = () => `<div class="deeds">${tile("spell", `data-v="-1" data-hint aria-label="${t("wholeFight")}" aria-pressed="${state.spell < 0}"`, line("compare"))}${ix.heroes.get(mine().hero).abilities.map((c, i) => tile("spell", `data-v="${i}" data-hint aria-label="${esc(pick(ix.abilities[c].name))}" aria-pressed="${state.spell === i}"`, pic(ix.abilities[c].img, ""))).join("")}</div>`;
const spellTable = rows => rows.some(r => r.from || r.to) ? `<table><thead><tr><th>${t("spellDamage")}</th><th>${t("without")}</th><th>${t("with")}</th></tr></thead><tbody>${rows.filter(r => r.from || r.to).map(r => `<tr><td>${pic(abilityOf(mine(), r.slot).img, "")}${spellName(mine(), r)}${sooner(r)}</td><td class="dim">${num(r.from, 0)}</td><td class="${!moved(r.from, r.to) ? "" : r.to > r.from ? "ok" : "bad"}">${num(r.to, 0)}</td></tr>`).join("")}</tbody></table>` : "";
function rankTable() {
  if (!ranks) return "";
  const spell = state.spell >= 0, k = spell ? state.spellSort : state.sort, unit = v => (v > 0 ? "+" : "") + (k === "death" || k === "kill" ? secs(v) : num(v, spell ? 0 : 1));
  const rows = [...ranks.rows].sort((a, b) => b[k] - a[k]).slice(0, 40);
  return `${ranks.done ? "" : `<p class="dim">${t("ranking", ranks.rows.length, ranks.n || "…")}</p>`}<table><tbody>${rows.map(r => `<tr class="ranked" data-act="item" data-cls="${r.item.cls}" data-tip><td>${pic(r.item.img, "")}${esc(pick(r.item.name))}${r.item.imbue && !spell ? ` <span class="dim">→ ${r.now.slot + 1}</span>` : ""}</td><td class="dim">${r.item.cost < 9999 ? num(r.item.cost, 0) : ""}</td><td class="${r[k] > (k === "steady" ? 0.005 : 0.5) ? "ok" : r[k] < (k === "steady" ? -0.005 : -0.5) ? "bad" : "dim"}">${k === "steady" ? share(r[k]) || "0" : unit(r[k])}${k === "amount" && moved(r.from, r.to) ? percent(r.from, r.to) : ""}</td></tr>`).join("")}</tbody></table>`;
}
function compare() { // the numbers come a moment after the drawer
  if (!state.item || compared) return;
  const now = job, setup = structuredClone(state), cls = state.item, seeds = [7, 21, 42];
  setTimeout(() => {
    if (now !== job || drawer !== "compare" || compared) return;
    compared = { a: score(data, withoutItem(setup, "me", cls), "me", state.seconds, seeds), b: score(data, withItem(setup, "me", cls, state.imbueSlot), "me", state.seconds, seeds) };
    renderDrawer();
    const was = compared, u = setup.units[0], items = s => s.units[0].items, to = withItem(setup, "me", cls, state.imbueSlot), run = spellDamage(data, { ...buildOf(u), imbue: to.units[0].imbue }, items(withoutItem(setup, "me", cls)), items(to)), rows = [];
    const next = () => { if (compared !== was) return; const r = run.next(); if (!r.done) { rows.push(r.value); return setTimeout(next); } was.spells = rows; if (drawer === "compare") renderDrawer(); };
    setTimeout(next);
  }, 30);
}
function rank() {
  if (ranks && !ranks.done) { ranks.done = true; job++; compare(); renderDrawer(); return; }
  const go = ++job, wanted = i => state.most === 9999 ? i.cost < 9999 : i.cost <= state.most, run = state.spell < 0 ? ranking(data, structuredClone(state), "me", state.seconds, wanted) : spellRanking(data, structuredClone(buildOf(mine())), state.spell, wanted);
  ranks = { rows: [], n: 0, done: false }; compare(); renderDrawer();
  const more = () => {
    if (go !== job) return;
    const until = performance.now() + 40;
    while (performance.now() < until) { const r = run.next(); if (r.done) { ranks.done = true; break; } ranks.rows.push(r.value); ranks.n = r.value.n; }
    if (ranks.done) renderDrawer(); else { if (drawer === "compare" && $("ranks")) $("ranks").innerHTML = rankTable(); setTimeout(more, 10); }
  };
  more();
}

// --- the best build for your souls and a goal ---
// sought is the last search: { key: what it was for, hands: who plays for it, done, found or failed }.
let sought = null;
const purse = () => state.budget || Math.max(800, Math.ceil(data.levels[mine().level - 1][0] / 400) * 400), aimedAt = () => state.once && state.goal in [0, 1, 2, 3] ? "use" + state.goal : state.goal;
const seeker = () => ({ hero: mine().hero, level: state.budget ? levelOf(data, state.budget) : mine().level, tiers: [...mine().tiers] }), seekKey = () => JSON.stringify([seeker(), aimedAt(), purse()]);
const seeking = () => sought && !sought.found && !sought.failed;
function unseek(always = false) { if (seeking() && (always || sought.key !== seekKey())) { sought.hands.stop(); sought = null; } }
function seek() {
  unseek();
  if (seeking()) { unseek(true); return renderDrawer(); }
  const u = mine(), goal = aimedAt(), me = sought = { key: seekKey(), hands: crew(data, goal), done: 0 }, over = more => { me.hands.stop(); Object.assign(me, more); if (sought === me && drawer === "best") renderDrawer(); };
  renderDrawer();
  findBest(data, { ...seeker(), items: [...u.items], imbue: { ...u.imbue } }, goal, purse(), me.hands.play, done => { me.done = done; const bar = sought === me && drawer === "best" && $("drawer").querySelector(".busy i"); if (bar) bar.style.width = done * 100 + "%"; })
    .then(found => over({ found }), e => { console.warn(e); over({ failed: true }); });
}
function bestBody() {
  const u = mine(), g = state.goal, spell = typeof g === "number", at = sought?.key === seekKey() ? sought : null, busy = at && seeking();
  return `<button class="who me" data-act="roster">${pic(ix.heroes.get(u.hero).icon, "")}<span class="grow"><b>${esc(heroName(u))}</b><span>${line("swap")}${t("changeHero")}</span></span></button>
    <div>${field(t("budget"), slider("budget", 800, 76800, 400, purse(), t("budget")), num(purse(), 0))}<p class="dim">${t("budgetLevel", seeker().level)}</p></div>
    <section><h3>${t("bestFor")}</h3>${goalPicker("goal", t("bestFor"))}<b>${esc(goalName(g))}</b>${spell ? `<div class="pips">${[[0, "goalSteady"], [1, "goalOnce"]].map(([v, k]) => `<button data-act="once" data-v="${v}" aria-pressed="${!!v === state.once}">${t(k)}</button>`).join("")}</div>` : ""}
      <button class="main" data-act="seek">${t(busy ? "stop" : "bestGo")}</button>${busy ? `<div class="busy"><i style="width:${at.done * 100}%"></i></div>` : ""}</section>
    ${at?.failed ? `<p class="warn">${t("bestFail")}</p>` : at?.found ? foundBody(at.found) : ""}<p class="dim">${t("bestHow")}</p>`;
}
function foundBody({ parts, build, now, then, fits }) {
  const u = mine(), g = state.goal; if (!parts.length) return `<p>${esc(t(typeof g === "number" ? "bestNoDamage" : "bestNone", goalName(g)))}</p>`;
  const cost = price(build), same = build.level === u.level && build.items.length === u.items.length && build.items.every(c => u.items.includes(c) && u.imbue[c] === build.imbue[c]), number = v => num(v, v < 100 ? 1 : 0);
  const unit = g === "all" ? t("unitBest") : g === "gun" ? t("unitGun") : g === "tough" ? t("unitTough") : t(state.once ? "unitOnce" : "unitSpell", goalName(g));
  return `<section><ul class="found">${change1(esc(unit), g === "all" ? "" : number(now), g === "all" ? num(then / now, 1) + "×" : number(then) + (moved(now, then) ? percent(now, then) : ""), then < now && (g === "all" || moved(now, then)))}</ul>${then < now && !fits ? `<p>${t("bestOver")}</p>` : ""}
    ${same ? `<p>${t("bestSame")}</p>` : ""}<div class="row wrap">${same ? `<button data-act="open" data-k="order">${t("tabOrder")}</button>` : `<button class="main" data-act="wearbest">${t("bestWear")}</button>`}${kept ? `<button data-act="unwear">${t("undoWear")}</button>` : ""}</div>
    <table class="parts"><thead><tr><th>${t("bestTotal", num(cost, 0))}</th><th>${t("bestPart")}</th></tr></thead><tbody>${parts.map(p => `<tr class="${ix.items.get(p.cls).slot}" data-tip data-cls="${p.cls}"><td>${pic(image(p.cls), "")}${esc(sourceName(p.cls))}</td><td>${share(-p.share)}</td></tr>`).join("")}</tbody></table>
    ${purse() - cost >= 800 && parts.length < SLOTS ? `<p class="dim">${t("bestLeft")}</p>` : ""}</section>`;
}

// --- the buying order: your items in the order that makes you strong the soonest ---
// plan is what is known of it, for the build and the goal in key; the worker plays the fights.
let plan = null, planner = null, cursor = null;
const plans = new Map();
function workOut() {
  const { hero, tiers, items, imbue } = mine(), build = { hero, tiers, items, imbue }, key = JSON.stringify([build, state.goal]);
  if (plan?.key === key) return;
  planner?.terminate(); planner = null; cursor = null; plan = plans.get(key) || { key, goal: state.goal, share: 0 };
  if (plan.best || ordered(ix, items).length < 2) return;
  const now = plan, done = more => { Object.assign(now, more); if (now.best) { plans.set(key, now); planner.terminate(); planner = null; } if (plan === now && drawer === "order") renderDrawer(); };
  planner = new Worker(new URL("order-worker.mjs", import.meta.url), { type: "module" });
  planner.onmessage = e => { if (e.data.best) return done(e.data); now.share = e.data.share; const bar = $("drawer").querySelector(".busy i"); if (plan === now && bar) bar.style.width = now.share * 100 + "%"; };
  planner.onerror = e => { console.warn(e); done({ failed: true }); };
  planner.postMessage({ data, build: structuredClone(build), goal: state.goal });
}
const goalName = g => g === "all" ? t("goalAll") : g === "gun" ? t("goalGun") : g === "tough" ? t("goalTough") : pick(abilityOf(mine(), g).name);
const goalPicker = (act, label) => `<div class="deeds goals" role="group" aria-label="${label}">${GOALS.map(g => tile(act, `data-v="${g}" data-hint aria-label="${esc(goalName(g))}" aria-pressed="${state.goal === g}"`, g === "all" ? line("compare") : pic(g === "gun" ? ART.shoot : g === "tough" ? ART.vitality : abilityOf(mine(), g).img, ""))).join("")}</div>`;
function orderBody() {
  const g = state.goal, head = `<p>${t("orderFor")}</p>${goalPicker("goal", t("orderFor"))}`;
  if (ordered(ix, mine().items).length < 2) return `${head}<p class="dim">${t("orderFew")}</p><button class="main" data-act="shop">${t("shop")}</button>`;
  if (plan?.failed) return `${head}<p class="warn">${t("orderFail")}</p>`;
  if (!plan?.best) return `${head}<p class="dim" role="status">${t("orderBusy")}</p><div class="busy"><i style="width:${(plan?.share || 0) * 100}%"></i></div>`;
  if (!plan.best.at(-1).value) return `${head}<p class="dim">${esc(t("orderNone", goalName(g)))}</p>`;
  const steps = replay(ix, plan.order, true), bought = new Map(plan.best.filter(p => p.was !== undefined).map(p => [p.souls, p]));
  return `${head}<p class="dim">${esc(g === "all" ? t("unitAll") : g === "gun" ? t("unitGun") : g === "tough" ? t("unitTough") : t("unitSpell", goalName(g)))}</p>
    <div class="read" id="read"></div>${orderChart()}
    <ol class="steps">${steps.map((s, n) => { const p = bought.get(s.souls), i = ix.items.get(s.cls), up = p.value > p.was * 1.005; return `<li class="${i.slot}" data-n="${n + 1}" data-cls="${s.cls}" data-tip><span class="pic">${pic(i.img, "")}${s.used.length ? pic(image(s.used[0]), "badge") : ""}</span><span class="grow"><b>${esc(pick(i.name))}</b><span class="dim">${t("orderStep", num(s.price, 0), num(s.souls, 0))}</span></span><span class="${up ? "ok" : "dim"}">${up ? p.was > 0 ? percent(p.was, p.value) : "+" + num(p.value) : t("noGain")}</span></li>`; }).join("")}</ol><p class="dim">${t("orderNote")}</p>`;
}
// The chart: strength over souls, a step line for the best order and a grey one for yours. Pointing
// at it, or the arrow keys, move a cursor that the line above it and the list below it follow.
const PLOT = { w: 352, h: 190, l: 38, r: 8, t: 10, b: 24 };
const strength = v => state.goal === "all" ? num(v / plan.best[0].value, 1) + "×" : num(v, v < 10 ? 1 : 0);
const clean = most => { const e = 10 ** Math.floor(Math.log10(most)); return [1, 2, 5, 10].map(k => k * e).find(k => most / k <= 4.5) / (most / e < 2 ? 2 : 1); }; // a round step for three or four ticks
function orderPlot() {
  const { best, own } = plan, unit = state.goal === "all" ? best[0].value : 1, end = best.at(-1).souls, top = Math.max(...[...best, ...own].map(p => p.value));
  return { unit, end, top, x: n => PLOT.l + n / end * (PLOT.w - PLOT.l - PLOT.r), y: v => PLOT.h - PLOT.b - v / top * (PLOT.h - PLOT.t - PLOT.b) };
}
function orderChart() {
  const { unit, end, top, x, y } = orderPlot(), ticks = (most, step) => Array.from({ length: Math.floor(most / step + 1e-9) }, (_, n) => (n + 1) * step);
  const path = points => points.map((p, n) => n ? `H${x(p.souls).toFixed(1)}V${y(p.value).toFixed(1)}` : `M${x(0)} ${y(p.value).toFixed(1)}`).join("");
  return `<svg class="plot" id="plot" viewBox="0 0 ${PLOT.w} ${PLOT.h}" tabindex="0" role="slider" aria-label="${t("tabOrder")}" aria-valuemin="0" aria-valuemax="${end}">
    ${ticks(top / unit, clean(top / unit)).map(v => `<path class="grid" d="M${PLOT.l} ${y(v * unit)}H${PLOT.w - PLOT.r}"/><text x="${PLOT.l - 6}" y="${y(v * unit) + 4}" text-anchor="end">${num(v, v < 10 && v % 1 ? 1 : 0)}${state.goal === "all" ? "×" : ""}</text>`).join("")}<path class="grid" d="M${PLOT.l} ${y(0)}H${PLOT.w - PLOT.r}"/>
    ${ticks(end, clean(end)).map(n => `<text x="${x(n)}" y="${PLOT.h - 6}" text-anchor="${x(n) > PLOT.w - 30 ? "end" : "middle"}">${num(n, 0)}</text>`).join("")}
    <path class="own" d="${path(plan.own)}"/><path class="best" d="${path(plan.best)}"/><path class="cross"/><circle class="own" r="4"/><circle class="best" r="5"/></svg>`;
}
// readOrder puts the cursor at a number of souls: at first where the two orders differ the most.
function readOrder(n = cursor) {
  const svg = $("plot"); if (!svg || !plan?.best) return;
  const { best, own } = plan, { end, x, y } = orderPlot(), gap = p => p.value / (valueAt(own, p.souls).value || 1);
  cursor = n = Math.max(0, Math.min(end, n ?? best.slice(1, -1).reduce((a, p) => gap(p) > gap(a) ? p : a, best[1]).souls));
  const a = valueAt(best, n), b = valueAt(own, n);
  svg.querySelector(".cross").setAttribute("d", `M${x(n)} ${PLOT.t}V${PLOT.h - PLOT.b}`);
  for (const [k, p] of [["best", a], ["own", b]]) { const dot = svg.querySelector("circle." + k); dot.setAttribute("cx", x(n)); dot.setAttribute("cy", y(p.value)); }
  const says = `${t("atSouls", num(n, 0))}, ${t("atLevel", a.level)}`;
  svg.setAttribute("aria-valuenow", n); svg.setAttribute("aria-valuetext", `${says}. ${t("orderBest")}: ${strength(a.value)}. ${t("orderOwn")}: ${strength(b.value)}`);
  $("read").innerHTML = `<p>${says}</p><div class="best"><b>${strength(a.value)}</b><span>${t("orderBest")}</span></div><div class="own"><b>${strength(b.value)}</b><span>${t("orderOwn")}</span></div>`;
  for (const li of $("drawer").querySelectorAll(".steps li")) { li.classList.toggle("has", +li.dataset.n <= a.step); li.classList.toggle("at", +li.dataset.n === a.step); }
}
const pointed = e => { const r = $("plot").getBoundingClientRect(), { end } = orderPlot(); return Math.round(((e.clientX - r.left) / r.width * PLOT.w - PLOT.l) / (PLOT.w - PLOT.l - PLOT.r) * end / 100) * 100; };
for (const k of ["pointermove", "pointerdown"]) $("drawer").addEventListener(k, e => { if (e.target.closest("#plot")) readOrder(pointed(e)); });
$("drawer").addEventListener("pointerover", e => { const li = !byTouch(e) && e.target.closest(".steps li"); if (li && plan?.best) readOrder(replay(ix, plan.order, true)[li.dataset.n - 1].souls); });
$("drawer").addEventListener("keydown", e => {
  const way = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (!way || e.target.id !== "plot") return;
  e.preventDefault(); const at = plan.best.map(p => p.souls); readOrder(way > 0 ? at.find(n => n > cursor) : at.findLast(n => n < cursor));
});

// --- what counters your build, and enemies who buy it ---
// spied is the last look at the whole shop: { key: the build it was for, hands: who plays for it, done,
// rows or failed }. armed is what the enemies bought: { key, before: what they wore, and arm's answer }.
let spied = null, armed = null, shopping = null, team = false;
const counterKey = () => JSON.stringify(buildOf(mine())), armKey = () => JSON.stringify(state.units.map(u => [u.id, buildOf(u)]));
const bar = (me, now) => done => { me.done = done; const i = me === now() && drawer === "counter" && $("drawer").querySelector(".busy i"); if (i) i.style.width = done * 100 + "%"; };
function scout() {
  const key = counterKey(); if (spied?.key === key && !spied.failed) return spied;
  spied?.hands.stop();
  const me = spied = { key, hands: crew(data, "counter"), done: 0 }, over = more => { me.hands.stop(); Object.assign(me, more); if (spied === me && drawer === "counter") renderDrawer(); };
  me.ready = counters(data, JSON.parse(key), me.hands.play, bar(me, () => !team && spied)).then(rows => over({ rows }), e => { console.warn(e); over({ failed: true }); });
  return me;
}
// readyUp has you use all you have, as you do where counters are measured, and an enemy what they carry.
// An item that works through their gun or abilities needs them to use those, too.
function readyUp(enemies) {
  state.auto = false; Object.assign(mine().order, everything());
  for (const u of enemies) { u.order.use = true; if (u.items.some(c => ["hit", "headshot", "bullet", "dealt", "cast"].some(k => itemRules(ix.items.get(c))?.[k]))) Object.assign(u.order, { shoot: true, cast: [true, true, true, true] }); }
}
// giveCounter puts an item of the list on the enemy in front of you, or takes it off them again.
function giveCounter(cls) {
  if (!foe()) scenario("dummy");
  const u = foe(); if (u.items.includes(cls)) take(u, cls); else { const why = buy(u, cls); if (why) return told(why); }
  armed = null; readyUp([u]); running = true; hideTip(); clicked = cls; rebuild(true);
}
function undress() { for (const [id, was] of Object.entries(armed.before)) if (who(id)) Object.assign(who(id), structuredClone(was)); armed = null; }
function stopShopping() { shopping?.hands.stop(); shopping = null; }
async function armTeam() {
  if (shopping) { stopShopping(); return renderDrawer(); }
  if (armed) undress();
  const enemies = () => state.units.filter(u => u.role === "enemy");
  if (!enemies().some(u => u.order.shoot || u.order.cast.some(Boolean))) scenario("team"); // nobody fights there
  readyUp(enemies()); running = true; rebuild(true);
  const me = shopping = { hands: crew(data, "counter"), done: 0, key: armKey() }, known = scout(), before = Object.fromEntries(enemies().map(u => [u.id, structuredClone({ items: u.items, imbue: u.imbue })]));
  renderDrawer(); await known.ready; if (shopping !== me) return;
  try {
    if (known.failed) throw new Error("no list");
    const got = await arm(data, structuredClone(state.units), known.rows.filter(r => r.loss >= WORTH).map(r => r.cls), state.each, me.hands.play, bar(me, () => team && shopping));
    if (shopping !== me) return; stopShopping();
    if (me.key !== armKey()) return renderDrawer(); // somebody changed while they were shopping
    for (const u of got.units) if (before[u.id]) Object.assign(who(u.id), { items: u.items, imbue: u.imbue });
    readyUp(enemies()); armed = { ...got, before }; rebuild(true); armed.key = armKey(); renderDrawer();
  } catch (e) { if (shopping !== me) return; console.warn(e); stopShopping(); armed = null; armFailed = true; renderDrawer(); }
}
let armFailed = false;
const signed = v => { const n = num(Math.abs(v) * 100, 0); return (v > 0 ? "+" : "−") + (language() === "tr" ? "%" + n : n + "%"); };
function counterBody() {
  return `<div class="pips">${[[0, "counterList"], [1, "counterTeam"]].map(([v, k]) => `<button data-act="counterpage" data-v="${v}" aria-pressed="${!!v === team}">${t(k)}</button>`).join("")}</div>${team ? teamBody() : counterList()}`;
}
const working = (me, say) => `<p role="status">${t(say)}</p><div class="busy"><i style="width:${me.done * 100}%"></i></div>`;
function counterList() {
  const at = spied, k = state.focus, front = foe();
  if (at?.failed) return `<p class="warn">${t("counterFail")}</p>`;
  if (!at?.rows) return working(at || { done: 0 }, "counterBusy");
  const rows = at.rows.filter(r => bite(r, k) >= WORTH).sort((a, b) => bite(b, k) - bite(a, k)).slice(0, 12), most = rows.length && bite(rows[0], k);
  const says = r => ["damage", "heal", "taken"].filter(x => bite(r, x) >= WORTH).map(x => t("lose_" + x, `<b>${signed(r[x])}</b>`)).join(", ");
  return `<section><h3>${t("counterFocus")}</h3><div class="pips">${FOCUS.map(f => `<button data-act="focus" data-v="${f}" aria-pressed="${f === k}">${t("cut_" + f)}</button>`).join("")}</div></section>
    ${rows.length ? `<p>${t("counterClick")}</p><div class="takes">${rows.map(r => `<button data-act="counter" data-cls="${r.cls}" data-by="${front?.id || ""}" data-tip class="${ix.items.get(r.cls).slot}" aria-pressed="${!!front?.items.includes(r.cls)}">${pic(image(r.cls), "")}<span><b>${esc(sourceName(r.cls))}</b><small>${says(r)}</small></span><span class="dim">${num(ix.items.get(r.cls).cost, 0)}</span><i style="--share:${bite(r, k) / most}"></i></button>`).join("")}</div>` : `<p>${t("counterNone")}</p>`}<p class="dim">${t("counterNote")}</p>`;
}
function teamBody() {
  const a = armed, fresh = a && a.key === armKey(), cost = a && Object.values(a.bought).flat().reduce((n, c) => n + souls(ix.items.get(c)), 0);
  const row = (name, k, from, to) => Math.abs(a[k]) < 0.02 ? "" : change1(t(name), from, `${to}${from ? ` <small>${signed(a[k])}</small>` : ""}`, k === "taken" ? a[k] > 0 : a[k] < 0);
  return `<p>${t("armHow")}</p>${field(t("armEach"), `<div class="pips">${[1, 2, 3, 4].map(n => `<button data-act="each" data-v="${n}" aria-pressed="${n === state.each}">${n}</button>`).join("")}</div>`)}
    <div class="row wrap"><button class="main" data-act="arm">${t(shopping ? "stop" : a ? "armAgain" : "armGo")}</button>${a && !shopping ? `<button data-act="disarm">${t("armUndo")}</button>` : ""}</div>
    ${shopping ? working(shopping, spied?.rows ? "armWait" : "counterBusy") : armFailed ? `<p class="warn">${t("counterFail")}</p>` : ""}
    ${a && !shopping ? `${fresh ? `<ul class="found">${row("armDamage", "damage", num(a.was.damage, 0), num(a.now.damage, 0))}${row("armHeal", "heal", num(a.was.heal, 0), num(a.now.heal, 0))}${row("armTaken", "taken", "", signed(a.taken))}</ul>` : `<p>${t("armStale")}</p>`}
      <div class="armed">${Object.entries(a.bought).filter(([id]) => who(id)).map(([id, list]) => `<div>${tile("unit", `data-id="${id}" data-hint aria-label="${esc(unitName(id))}"`, pic(ix.heroes.get(who(id).hero).icon, ""), "face enemy")}${list.map(c => `<span class="tile ${ix.items.get(c).slot}" data-tip data-cls="${c}" data-by="${id}" role="img" tabindex="0" aria-label="${esc(sourceName(c))}">${pic(image(c), "")}</span>`).join("") || `<span class="dim">${t("armNothing")}</span>`}</div>`).join("")}</div><p class="dim">${t("armSpent", num(cost, 0))}</p>` : ""}`;
}

// --- stats and log ---
function statsBody() {
  const u = sim.unit(state.selected), src = u.sources || {}, twin = { healIn: "healCut", regenIn: "regenCut", dmgOut: "dmgCut", spiritOut: "spiritCut" }, tot = sim.totals(u.id), by = Object.entries(sim.dealt[u.id] || {}).map(([k, r]) => [k, r.bullet + r.spirit + r.melee + r.pure, r.heal]).sort((a, b) => b[1] + b[2] - a[1] - a[2]);
  const list = [...new Set([...SHOWN.flatMap(k => k === "fr" ? [k, "rps"] : [k]), "slow", "bshred", "sshred", "evasion"])].filter(k => u.S[k] !== undefined && (Math.abs(u.S[k]) > 1e-6 || ["hp", "sp", "wp"].includes(k)));
  return `<div class="block"><table><tbody>${list.map(k => { const rows = [...(src[k] || []), ...(src[twin[k]] || []).map(([s, v]) => [s, -v])]; return `<tr><td>${esc(statName(k))}</td><td>${statValue(k, u.S[k])}</td></tr>${rows.map(([s, v]) => `<tr class="src"><td>${pic(image(s), "")}${esc(sourceName(s))}</td><td>${statValue(k, v, true)}</td></tr>`).join("")}`; }).join("")}</tbody></table></div>
    <div class="block"><h3>${t("hudEffects")}</h3>${u.effects.filter(e => !e.hidden).map(e => `<div class="row"><span class="fx"><span class="${e.bad ? "bad" : ""}">${pic(image(e.src), "")}</span></span><span class="grow">${esc(sourceName(e.src))}${e.stacks > 1 ? ` ×${e.stacks}` : ""}${e.status ? " · " + esc(pick(STATES[e.status]?.[0])) : ""}${e.mods ? " · " + modText(e.mods) : ""}</span><span class="dim">${secs(Math.max(0, e.until - sim.time))}</span></div>`).join("") || `<p class="dim">${t("none")}</p>`}</div>
    <div class="block"><h3>${t("totals")}</h3><table><tbody><tr><td>${t("dealt")}</td><td>${num(tot.damage, 0)}</td></tr><tr><td>${t("healed")}</td><td>${num(tot.heal, 0)}</td></tr><tr><td>${t("takenTotal")}</td><td>${num(tot.taken, 0)}</td></tr></tbody></table>
    ${by.length ? `<table><thead><tr><th>${t("bySource")}</th><th>${t("dealt")}</th><th>${t("healed")}</th></tr></thead><tbody>${by.map(([k, d, h]) => `<tr><td>${pic(image(k), "")}${esc(sourceName(k))}</td><td>${d ? num(d, 0) : ""}</td><td>${h ? num(h, 0) : ""}</td></tr>`).join("")}</tbody></table>` : ""}</div>`;
}
function logLine(e) {
  const a = esc(unitName(e.from)), b = esc(unitName(e.to)), s = esc(sourceName(e.src)), via = s ? ` <span class="dim">(${s})</span>` : "";
  switch (e.type) {
    case "cast": case "use": return t("lCast", a, `<b>${s}</b>`);
    case "damage": return e.from === e.to ? "" : t("lDamage", a, b, `<b>${num(e.amount, 0)}</b> ${kindName(e.kind)}${e.crit ? ", " + t("headshot") : ""}`) + via;
    case "heal": return e.amount >= 1 ? t("lHeal", a, b, `<b class="ok">${num(e.amount, 0)}</b>`) + via : "";
    case "kill": return `<b>${t("lKill", a, b)}</b>` + via;
    case "effect": return t("lEffect", b, `<b class="${e.bad ? "bad" : "ok"}">${s}</b>${e.status ? " " + esc(pick(STATES[e.status]?.[0])) : ""}${e.stacks > 1 ? " ×" + e.stacks : ""}${e.dur ? " · " + secs(e.dur) : ""}`);
    case "barrier": return t("lBarrier", b || a, num(e.amount, 0)) + via;
    case "resist": return t("lResist", b, e.status ? esc(pick(STATES[e.status]?.[0])) : s);
    case "blocked": return t("lBlocked", b) + via;
    case "reload": return t("lReload", a);
    case "parry": return t("lParry", a, b);
  }
  return "";
}
function logBody() {
  const rows = [], sums = new Map(); // a second of the same hits is one line
  for (let n = log.length - 1; n >= 0 && rows.length < 120; n--) {
    let e = log[n];
    if (state.log === "items" && kindOf(e.src) !== "item") continue;
    if (e.type === "damage") {
      const key = [e.from, e.to, e.src, e.kind, Math.floor(e.t)].join(), sum = sums.get(key);
      if (sum) { sum.amount += e.amount; sum.n++; sum.crit ||= e.crit; continue; }
      sums.set(key, e = { ...e, n: 1 });
    }
    rows.push(e);
  }
  const lines = rows.map(e => [e, logLine(e)]).filter(([, line]) => line);
  return `<div class="row">${["all", "items"].map(k => `<button data-act="logkind" data-k="${k}" aria-pressed="${state.log === k}">${t(k === "all" ? "logAll" : "logItems")}</button>`).join("")}</div><div class="log">${lines.map(([e, line]) => `<div><time>${num(e.t, 1)}</time><span>${line}${e.n > 1 ? ` <span class="dim">×${e.n}</span>` : ""}</span></div>`).join("") || `<p class="dim">…</p>`}</div>`;
}

// --- the shop, laid out as the game's: a page for each section with its four tiers, and your slots ---
// wanted is an item that waits for a slot, said the line about what just happened.
let find = "", shopFor = "me", wanted = "", said = "";
const PAGES = ["weapon", "spirit", "vitality"], HOLDS = { 1: 10, 2: 18, 3: 21, 4: 12 }; // cards that a tier has room for
const shopper = () => who(shopFor) || mine();
const swappable = cls => !!wanted && (said !== "why_actives" || isActive(ix.items.get(cls)));
function shopBuy(cls) {
  const u = shopper(), host = usedIn(ix, u.items, cls), why = buy(u, cls);
  wanted = why === "slots" || why === "actives" ? cls : ""; said = why && why !== "owned" ? "why_" + why : "";
  if (why === "component") said = t("usedIn", sourceName(host));
  if (why && why !== "owned") renderShop(); else if (u === mine()) show(cls); else if (!why) { state.auto = false; rebuild(); }
}
function sellFrom(u, cls) {
  if (!u?.items.includes(cls)) return;
  take(u, cls); wanted = said = "";
  if (u !== mine()) state.auto = false; else if (state.item === cls) { const last = u.items.at(-1); if (last) return show(last); state.item = null; }
  rebuild();
}
function closeShop() { hideTip(); $("shop").close(); }
function goodCard(i, u, patch) {
  const o = offer(ix, u.items, i.cls), own = o.why === "owned", gone = o.why === "component", name = esc(pick(i.name));
  return `<button class="good ${i.slot} t${i.tier}${/[^\s-]{11}/.test(name) ? " long" : ""}${isActive(i) ? " act" : ""}${own ? " own" : ""}${gone ? " gone" : ""}${o.used.length ? " up" : ""}${i.cls === wanted ? " wanted" : ""}" data-act="good" data-cls="${i.cls}" data-tip${patch ? ` data-n="${pastOf(i.cls).findIndex(x => x.patch === patch)}"` : ""} aria-pressed="${own}" aria-label="${name}, ${own ? t("owned") : gone ? esc(t("usedIn", sourceName(usedIn(ix, u.items, i.cls)))) : t("cost", num(o.price, 0))}">${pic(i.img, "")}<span>${name}</span>${isActive(i) ? `<em>${t("active")}</em>` : ""}${own ? `<i>${t("sellHint")}</i>` : ""}</button>`;
}
function renderShop() {
  const u = shopper(), lower = s => (s || "").toLocaleLowerCase(language()), q = lower(find.trim()), box = $("shop"), on = document.activeElement?.closest?.("#shop [data-cls]");
  const shelves = [...PAGES, ...(data.items.some(i => !souls(i)) ? ["brawl"] : []), ...(u === mine() && before.size && !state.rival ? ["changed"] : [])], shelf = shelves.includes(state.shelf) ? state.shelf : "weapon";
  const byName = (a, b) => pick(a.name).localeCompare(pick(b.name)), cards = (l, patch) => `<div class="cards">${l.map(i => goodCard(i, u, patch)).join("")}</div>`;
  if (!box.querySelector("footer")) box.innerHTML = `<div class="tabs" role="tablist"></div><div class="page"></div><footer><div class="who"></div><div class="slots"></div><p class="said" role="status"></p><input type="search" id="find" placeholder="${t("search")}" aria-label="${t("search")}"><button data-act="closeshop">${t("close")}</button></footer>`;
  box.querySelector(".tabs").innerHTML = shelves.map(k => `<button role="tab" class="${k}" data-act="shelf" data-k="${k}" aria-selected="${!q && k === shelf}" data-hint aria-label="${t(k === "changed" ? "changedShelf" : k)}"></button>`).join("");
  const page = box.querySelector(".page"), first = i => i.name.some(n => lower(n).includes(q)) ? 0 : 1; // names before descriptions
  page.dataset.page = q ? "" : shelf;
  if (q) {
    const list = data.items.filter(i => [...i.name, ...i.text.flatMap(x => [x[1], x[2]])].some(s => lower(s).includes(q)));
    page.innerHTML = list.length ? cards(list.sort((a, b) => first(a) - first(b) || byName(a, b))) : `<p>${esc(t("notFound", find))}</p>`;
  } else if (shelf === "changed") page.innerHTML = `<p>${t("changedAbout")}</p>` + notes.patches.map(p => [p, data.items.filter(i => pastOf(i.cls).some(o => o.patch === p))]).filter(([, l]) => l.length).map(([p, l]) => `<h3>${esc(patchTitle(p))}</h3>${cards(l, p)}`).join("");
  else if (shelf === "brawl") page.innerHTML = PAGES.map(k => `<h3>${t(k)}</h3>${cards(data.items.filter(i => !souls(i) && i.slot === k).sort(byName))}`).join("");
  else page.innerHTML = [1, 2, 3, 4].map(n => {
    const list = data.items.filter(i => i.slot === shelf && i.tier === n && souls(i)).sort(byName);
    return list.length ? `<section class="tier tier${n}"${list.length > HOLDS[n] ? ` style="--k:${Math.sqrt(HOLDS[n] / list.length) * 0.94}"` : ""}><h3>${num(list[0].cost, 0)}</h3>${cards(list)}</section>` : "";
  }).join("");
  const h = ix.heroes.get(u.hero), purse = data.levels[u.level - 1][0], spent = price(u), actives = u.items.filter(c => isActive(ix.items.get(c))).length;
  box.querySelector("footer .who").innerHTML = `${pic(h.icon, "")}<span><b>${esc(unitName(u.id))}</b><span class="${spent > purse ? "over" : ""}">${t("spentOf", num(spent, 0), num(purse, 0), u.level)}</span></span>`;
  box.querySelector(".slots").innerHTML = Array.from({ length: Math.max(SLOTS, u.items.length) }, (_, n) => {
    const c = u.items[n], i = c && ix.items.get(c);
    return i ? `<button class="pocket ${i.slot}${swappable(c) ? " swap" : ""}${u === mine() && c === state.item ? " on" : ""}" data-act="pocket" data-cls="${c}" data-tip aria-label="${esc(pick(i.name))}">${pic(i.img, "")}</button>` : `<span class="pocket"></span>`;
  }).join("");
  box.querySelector(".said").textContent = said.startsWith("why_") ? t(said) + " " + t("swapHint", sourceName(wanted)) : said || t("shopHint", u.items.length, SLOTS, actives, ACTIVES);
  if (on) [...box.querySelectorAll(on.classList.contains("pocket") ? ".pocket[data-cls]" : ".good")].find(x => x.dataset.cls === on.dataset.cls)?.focus({ preventScroll: true });
  hovered();
}

// --- pointing at an item: the game's own card, and next to it what the item really does for you ---
const tip = document.createElement("div"); tip.id = "tip"; tip.popover = "manual";
let tipOf = null, tipWait = 0, tipJob = 0, mouse = null;
const effects = new Map(); // what was worked out, by build, scene and item
// rich is a tooltip's text with the phrases the game sets in bold, and its small print.
function rich(text, marks = []) {
  let out = "", at = 0;
  for (const m of marks) {
    const small = m[0] === "~", s = small ? m.slice(1) : m, k = text.indexOf(s, at); if (k < 0) continue;
    out += esc(text.slice(at, k)) + (small ? `<small>${esc(s)}</small>` : `<b>${esc(s)}</b>`); at = k + s.length;
  }
  return out + esc(text.slice(at));
}
const GROWS = { sp: "spirit", boons: "boon", wp: "weapon", bullet: "weapon", melee: "weapon", heavy: "weapon" };
function gameCard(i, u, from = sim) {
  const S = from.unit(u.id).S, o = offer(ix, u.items, i.cls), host = usedIn(ix, u.items, i.cls), tr = language() === "tr" ? 1 : 0, main = i.text.findIndex(x => x[0] !== "innate");
  const line = n => `<li><b>${propValue(i.props[n], S)}</b> ${esc(pick(data.labels[i.props[n].l]))}</li>`, shown = n => i.props[n] && data.labels[i.props[n].l];
  const box = n => { if (Array.isArray(n)) return `<div><b>${esc(pick(n))}</b></div>`; const p = i.props[n], s = p.s; return `<div><b>${propValue(p, S)}</b><span>${esc(pick(data.labels[p.l]))}</span>${s?.[0] && GROWS[s[1]] ? `<i class="${GROWS[s[1]]}">×${num(s[0])}</i>` : ""}</div>`; };
  const list = (key, l) => l.length ? `<div class="kin"><h5>${t(key)}</h5>${l.map(c => `<span${u.items.includes(c) ? ' class="has"' : ""}>${pic(image(c), "")}${esc(sourceName(c))}</span>`).join("")}</div>` : "";
  return `<article class="${i.slot}"><header><h3>${esc(pick(i.name))}</h3><p>${o.why === "owned" ? t("owned") : host ? esc(t("usedIn", sourceName(host))) : souls(i) ? `<i class="soul"></i>${num(o.price, 0)}${o.used.length ? ` <s>${num(i.cost, 0)}</s>` : ""}` : t("brawl")}</p></header>
    ${i.text.map(([kind, en, trText, props, boxes = [], bold = []], n) => {
      const heads = kind === "innate" ? [] : ["AbilityCooldown", "AbilityChargeUpTime"].filter(p => shown(p) && (props.includes(p) || (p === "AbilityCooldown" && n === main && !i.text.some(x => x[3].includes(p)))));
      const big = boxes.filter(b => Array.isArray(b) || shown(b)), rest = props.filter(p => shown(p) && !heads.includes(p) && !big.includes(p));
      return `<section class="${kind}">${kind === "innate" ? "" : `<h4>${t(kind)}<span>${heads.map(p => `<span class="${p === "AbilityCooldown" ? "cool" : "load"}">${propValue(i.props[p], S)}</span>`).join("")}</span></h4>`}${en ? `<p>${rich(tr ? trText : en, bold[tr])}</p>` : ""}
        ${big.length || rest.length ? `<div class="vals n${Math.min(big.length, 2)}">${big.length ? `<div class="big">${big.map(box).join("")}</div>` : ""}${rest.length ? `<ul>${rest.map(line).join("")}</ul>` : ""}</div>` : ""}</section>`;
    }).join("")}${list("builds", i.from || [])}${list("buildsInto", data.items.filter(x => x.from?.includes(i.cls)).map(x => x.cls))}</article>`;
}
// trial is the scene an item is weighed in: the one that choosing it would set up, or yours if you picked one.
function trial(u, cls) {
  const real = state, was = versus; state = structuredClone(real);
  try { if (u === real.units[0] && real.auto) { versus = null; state.item = cls; put(mine(), cls, real.imbueSlot); suit(factsOf(buildOf(mine()), cls)); } return state; } finally { state = real; versus = was; }
}
// weighItem works out what an item changes: your numbers at once, and then the same fight without and with it.
function weighItem(i, u, done) {
  const key = [writeLink(state), u.id, i.cls].join(), kept = effects.get(key); if (kept) return done(kept);
  const me = u === mine(), own = u.items.includes(i.cls), without = u.items.filter(c => c !== i.cls && (own || !me || c !== state.trying)), o = offer(ix, without, i.cls), from = without, to = own ? u.items : o.items;
  const slot = i.imbue ? imbueSlot(data, i, u.hero, u.imbue[i.cls] ?? o.used.map(c => u.imbue[c]).find(n => n !== undefined) ?? (me ? state.imbueSlot : 0)) : 0, build = { ...buildOf(u), items: to, imbue: { ...u.imbue, ...(i.imbue && { [i.cls]: slot }) } };
  const e = { own, slot, stats: statChange(data, build, from, to), facts: factsOf(build, i.cls), imbue: i.imbue ? imbueDiff(data, build, i.cls, slot, from, to) : [], spells: [], fight: null };
  done(e);
  const scene = trial(u, i.cls), job = tipJob, run = spellDamage(data, build, from, to), rows = [];
  const next = () => { // an ability at a time, and then the fight
    if (job !== tipJob) return;
    const r = run.next(); if (!r.done) { rows.push(r.value); return setTimeout(next); }
    e.spells = rows; done(e); fight(key, e, scene, u.id, [from, to].map(items => ({ items, imbue: build.imbue })), done);
  };
  setTimeout(next);
}
// fight plays a scene with a character in each of two states, and writes what that came to in e.
function fight(key, e, scene, id, states, done) {
  const job = tipJob, sides = states.map(more => ({ ...scene, units: scene.units.map(x => x.id === id ? { ...x, ...more } : x) })), seeds = [7, 21, 42], sums = [{}, {}];
  const play = n => { // one short run at a time, so that the arena keeps moving
    if (job !== tipJob) return;
    if (n === sides.length * seeds.length) { e.fight = { a: sums[0], b: sums[1], scene: scene.scenario, seconds: state.seconds }; if (effects.size > 200) effects.clear(); effects.set(key, e); return done(e); }
    const s = score(data, sides[n % 2], id, state.seconds, [seeds[n >> 1]]), sum = sums[n % 2];
    for (const k in s) sum[k] = (sum[k] || 0) + s[k] / seeds.length;
    setTimeout(play, 0, n + 1);
  };
  setTimeout(play, 0, 0);
}
// weighGrade works out what an ability's next upgrade changes, or the last one once all three are bought.
function weighGrade(u, slot, done) {
  const key = [writeLink(state), u.id, slot].join(), kept = effects.get(key); if (kept) return done(kept);
  const from = Math.min(u.tiers[slot], GRADES.length - 1), tiers = n => u.tiers.map((x, i) => i === slot ? n : x), e = { from, diff: gradeDiff(data, buildOf(u), slot, from, from + 1), fight: null };
  done(e);
  fight(key, e, state, u.id, [from, from + 1].map(n => ({ tiers: tiers(n), order: { ...u.order, cast: u.order.cast.map((on, i) => on || i === slot) } })), done);
}
const percent = (a, b) => a > 0 ? ` <small>${b > a ? "+" : "−"}%${num(Math.abs(b - a) / a * 100, 0)}</small>`.replace(/%([\d.,]+)/, language() === "tr" ? "%$1" : "$1%") : "";
// spellRows are the abilities whose damage an item changes, by one use or by how soon the next one comes.
const moved = (a, b) => Math.abs(b - a) > Math.max(0.5, a * 0.01), share = v => percent(1, 1 + v);
const spellName = (u, r) => esc(pick(abilityOf(u, r.slot).name)) + (r.gun ? ` <small>${t("gunTime", GUN_SECONDS)}</small>` : "");
const sooner = r => r.from > 0 && Math.abs(r.cooldown[1] - r.cooldown[0]) > 0.05 ? `<small>${t("steady", share(r.steady))}</small>` : "";
const spellRows = (u, rows) => rows.filter(r => moved(r.from, r.to) || sooner(r)).map(r => `<li class="diff"><span>${spellName(u, r)}</span><span class="from">${moved(r.from, r.to) ? num(r.from, 0) : ""}</span><b class="${!moved(r.from, r.to) ? "" : r.to > r.from ? "ok" : "bad"}">${num(r.to, 0)}${moved(r.from, r.to) ? percent(r.from, r.to) : ""}</b>${sooner(r)}</li>`).join("");
const gradeDiffs = (a, rows) => rows.map(r => change1(nameOf(a, r), num(r.from) + unitOf(a, r), num(r.to) + unitOf(a, r))).join("");
function fightPart(f) {
  const rows = f && [...MEASURES, ["foeHeal", "mFoeHeal", -1]].filter(([k]) => Math.abs(f.b[k] - f.a[k]) > Math.max(0.5, Math.abs(f.a[k]) * 0.01)).map(([k, name, way]) => `<li class="diff"><span>${t(name)}</span><span class="from">${measure(k, f.a[k], f.seconds)}</span><b class="${(f.b[k] - f.a[k]) * way > 0 ? "ok" : "bad"}">${measure(k, f.b[k], f.seconds)}${k === "kill" || k === "death" ? "" : percent(f.a[k], f.b[k])}</b></li>`).join("");
  return `<h5>${esc(t("inFight", pick(sceneOf(f?.scene || state.scenario).name), f?.seconds ?? state.seconds))}</h5>${!f ? `<p class="dim">${t("weighing")}</p>` : rows ? `<ul>${rows}</ul>` : `<p class="dim">${t("noFight")}</p>`}`;
}
function realCard(i, u, e) {
  const me = u === mine(), says = (list, n) => [...new Set(list.filter(x => !x.always).map(sentence).filter(Boolean))].slice(0, n).map(s => `<li>${s}</li>`).join("");
  const part = (title, rows) => rows ? `<h5>${title}</h5><ul>${rows}</ul>` : "", a = e.imbue.length && abilityOf(u, e.slot), flat = k => STATS[k]?.[2] !== "%";
  return `<aside><h4>${t("realEffect")}</h4><p class="dim">${esc(t(e.own ? "realOwn" : "realNew", unitName(u.id), u.level))}</p>
    ${part(t("yourNumbers"), e.stats.map(r => change1(esc(statName(r.stat)), statValue(r.stat, r.from), statValue(r.stat, r.to) + (flat(r.stat) ? percent(r.from, r.to) : ""))).join(""))}
    ${a ? part(esc(pick(a.name)), gradeDiffs(a, e.imbue.slice(0, 4))) : ""}
    ${part(t("spellDamage"), spellRows(u, e.spells))}
    ${me ? part(t("toEnemy"), says(e.facts.enemy, 3)) + part(t("toAlly"), says(e.facts.ally, 2)) + part(t("toYou"), says(e.facts.me, 3)) : ""}
    ${fightPart(e.fight)}
    ${itemRules(i)?.missing || itemState(i) === "stats" ? `<p class="dim">${t("statePart")}.</p>` : itemRules(i)?.guess ? `<p class="dim">${t("guess")}: ${esc(pick(itemRules(i).guess))}</p>` : ""}</aside>`;
}
// abilityCard is the game's card of an ability, with the values your build gives it, and its three upgrades.
function abilityCard(u, slot, bar, from = sim) {
  const a = abilityOf(u, slot), unit = from.unit(u.id), S = unit.abilityStats(slot), tr = language() === "tr" ? 1 : 0, tier = u.tiers[slot], label = n => a.props[n] && data.labels[a.props[n].l];
  const number = n => n === "AbilityCooldown" ? unit.cooldown(slot, S) : unit.value(slot, n, S), value = n => { const l = label(n), v = number(n); return (v > 0 && l[2] !== "-" ? esc(l[2]) : "") + num(v) + esc(l[3]); };
  const has = n => label(n) && Math.abs(number(n)) > 1e-6, charges = unit.maxCharges(unit.abilities[slot]), cool = has("AbilityCooldown");
  const box = b => { if (Array.isArray(b)) return `<div><b>${esc(b[tr])}</b>${has(b[2]) ? `<span>${value(b[2])}</span>` : ""}</div>`; const s = a.props[b].s; return `<div><b>${value(b)}</b><span>${esc(pick(label(b)))}</span>${s?.[0] && GROWS[s[1]] ? `<i class="${GROWS[s[1]]}">×${num(s[0])}</i>` : ""}</div>`; };
  const seen = new Set();
  const rows = a.text.filter(x => !x[5] || has(x[5])).map(([en, trText, bold, blocks, basics]) => {
    const parts = blocks.map(([h, hTr, boxes]) => { const list = boxes.filter(b => Array.isArray(b) || has(b)); list.forEach(b => seen.add(Array.isArray(b) ? b[2] : b)); return list.length ? `${h ? `<h5>${esc(tr ? hTr : h)}</h5>` : ""}<div class="vals"><div class="big">${list.map(box).join("")}</div></div>` : ""; }).join("");
    const rest = basics.filter(n => has(n) && !seen.has(n)).map(n => `<li><b>${value(n)}</b> ${esc(pick(label(n)))}</li>`).join("");
    return `<section>${en ? `<p>${rich(tr ? trText : en, bold[tr])}</p>` : ""}${parts}${rest ? `<div class="vals"><ul>${rest}</ul></div>` : ""}</section>`;
  }).join("");
  return `<article class="ability"><header>${pic(a.img, "")}<h3>${esc(pick(a.name))}</h3><p>${charges > 1 ? `<span>${charges}×</span>` : ""}${cool ? `<span class="cool">${value("AbilityCooldown")}</span>` : ""}</p></header>${rows}
    <div class="ups">${GRADES.map((cost, n) => `<div${tier > n ? ' class="has"' : ""}><em>${tier > n ? "✓" : pic(ART.point, "") + cost}</em><p>${esc(gradeText(a, n + 1))}</p></div>`).join("")}</div>${bar ? `<p class="how">${t("gradeHint", slot + 1)}</p>` : ""}</article>`;
}
function abilityReal(u, slot, e) {
  const a = abilityOf(u, slot);
  return `<aside><h4>${t("realEffect")}</h4><p class="dim">${esc(t(u.tiers[slot] > e.from ? "gradeLast" : "gradeNext", e.from + 1))}</p>${e.diff.length ? `<h5>${esc(pick(a.name))}</h5><ul>${gradeDiffs(a, e.diff)}</ul>` : ""}${fightPart(e.fight)}</aside>`;
}
function showTip(el, touch = false) {
  const cls = el.dataset.cls, i = cls && ix.items.get(cls), slot = cls ? null : +el.dataset.slot, hero = el.closest("#roster") ? { ...who(castFor), hero: shown } : el.closest("#past") && { ...mine(), ...state.rival }, u = hero || who(el.dataset.by) || (el.closest("#shop") ? shopper() : el.closest("#drawer") ? selected() : mine()); if (cls && !i) return;
  tipOf = el; tipJob++;
  const home = document.querySelector("dialog[open]") || document.body; if (tip.parentNode !== home) home.append(tip);
  tip.className = touch ? "touch" : ""; tip.style.scale = 1;
  const button = (act, name, off = false) => `<button data-act="${act}" ${i ? `data-cls="${cls}"` : `data-slot="${slot}"`}${off ? " disabled" : ""}>${name}</button>`, close = iconButton("tipclose", "close", t("close"));
  const foot = !touch ? "" : `<div class="row">${i ? button(...u.items.includes(cls) ? ["tipsell", t("sell")] : ["tipbuy", t("buy")]) : button("tipgrade", t("upgrade"), u.tiers[slot] >= GRADES.length) + button("tiplower", t("lower"), !u.tiers[slot]) + button("tipcast", t("use"))}${close}</div>`;
  const card = i ? gameCard(i, u, hero ? older.sim : sim) : abilityCard(u, slot, !!el.closest("#bar") && !touch, hero ? new Sim(data, { ...state, units: [hero] }) : sim);
  const draw = e => { tip.innerHTML = card + (hero ? "" : !e ? "<aside></aside>" : i ? realCard(i, u, e) : abilityReal(u, slot, e)) + foot; if (!tip.matches(":popover-open")) tip.showPopover(); if (!touch) placeTip(el); };
  draw(null);
  if (hero) return; // somebody you only look at
  const job = tipJob; setTimeout(() => { if (job === tipJob) i ? weighItem(i, u, draw) : weighGrade(u, slot, draw); }, 30);
}
function placeTip(el) {
  tip.classList.remove("left");
  const fits = Math.min(1, (innerHeight - 16) / tip.offsetHeight); tip.style.scale = fits; // the longest cards in a low window
  const r = el.getBoundingClientRect(), w = tip.offsetWidth * fits, h = tip.offsetHeight * fits, gap = 10, clamp = (v, size, all) => Math.max(8, Math.min(v, all - size - 8));
  const low = el.matches("#bar *, .slots *, #roster *"), left = !low && r.right + gap + w > innerWidth - 8 && (r.left - gap - w >= 8 || r.left > innerWidth - r.right);
  tip.classList.toggle("left", left);
  tip.style.left = clamp(low ? r.left + r.width / 2 - w / 2 : left ? r.left - gap - w : r.right + gap, w, innerWidth) + "px";
  tip.style.top = clamp(low ? r.top - gap - h : r.top + r.height / 2 - h / 2, h, innerHeight) + "px";
}
function hideTip() { clearTimeout(tipWait); tipJob++; tipOf = null; if (tip.matches(":popover-open")) tip.hidePopover(); }
let clicked = ""; // the counter that was just put on: its card stays away until you point elsewhere, or it would lie over the enemy
function point(el) { // after a moment, so that crossing the shop does not flash every card
  clearTimeout(tipWait);
  if (el === tipOf) return;
  if (clicked && el?.dataset.cls === clicked) return; clicked = "";
  if (!el) return hideTip();
  tipWait = setTimeout(() => { if (el.isConnected) showTip(el); }, tipOf ? 30 : 120);
}
// hovered looks again at what is under the pointer once the page below it was drawn anew.
function hovered() { if (tipOf && !tipOf.isConnected) { const el = mouse && document.elementFromPoint(...mouse)?.closest("[data-tip]"); if (el) showTip(el); else if (!tip.classList.contains("touch")) hideTip(); } }
const byTouch = e => e.pointerType === "touch";
document.addEventListener("pointerover", e => { if (byTouch(e)) return; mouse = [e.clientX, e.clientY]; if (!tip.contains(e.target)) point(e.target.closest?.("[data-tip]") || null); });
nameTips(); // and the names of the pictures that have no card
document.documentElement.addEventListener("pointerleave", e => { if (!byTouch(e)) { mouse = null; hideTip(); } });
document.addEventListener("focusin", e => { const el = e.target.closest?.("[data-tip]"); if (el?.matches(":focus-visible")) point(el); });
document.addEventListener("focusout", e => { if (tipOf === e.target && !tip.classList.contains("touch")) hideTip(); });
document.addEventListener("scroll", e => { if (tipOf && !tip.contains(e.target)) hideTip(); }, true);
$("shop").addEventListener("close", hideTip);

// --- the roster: the game's own screen for changing a hero (panorama/layout/popups/citadel_popup_roster_select) ---
// castFor is who changes, shown the hero looked at, typed the name being typed.
// touched is who was looked at when a finger came down: the first tap shows a hero, the next one takes them.
let castFor = "me", shown = "", touched = "", typed = "", typing = 0, staging = 0, portrait = null;
const cssUrl = path => `url(${data.assets}${path})`;
function openRoster(id) {
  const u = who(id) || mine(), box = $("roster"), list = [...data.heroes].sort((a, b) => pick(a.name).localeCompare(pick(b.name), language()));
  castFor = u.id; shown = typed = ""; hideTip(); held.clear(); box.className = "";
  box.innerHTML = `<div class="back"></div><div class="stand"></div>
    <div class="choose"><header>${u === mine() ? "" : `<p>${t(u.role)}</p>`}<h2 id="whom">${t("selectHero")}</h2></header>
      <div class="heroes">${list.map(h => `<button class="pick${h.cls === u.hero ? " now" : ""}" data-act="hero" data-cls="${h.cls}" aria-label="${esc(pick(h.name))}"${h.cls === u.hero ? ' aria-current="true"' : ""}><i></i>${pic(h.tall, "")}<em></em></button>`).join("")}</div><p class="how">${t("rosterHint")}</p></div>
    <div class="lift" aria-hidden="true"><i></i><img alt=""><em></em></div><div class="about"></div><p class="typed" role="status"></p>
    <button class="out" data-act="leave"><kbd>Esc</kbd>${t("close")}</button>`;
  box.showModal(); preview(u.hero); box.querySelector(".now").focus({ preventScroll: true });
}
function preview(cls, over) {
  const box = $("roster"), h = ix.heroes.get(cls), lift = box.querySelector(".lift");
  if (over) { // the card under the pointer, lifted out of the row
    const r = over.getBoundingClientRect(); lift.querySelector("img").src = data.assets + h.tall; lift.style.left = r.right + "px"; lift.style.top = r.top + r.height / 2 + "px";
  }
  lift.classList.toggle("on", !!over);
  if (cls === shown) return; shown = cls;
  for (const el of box.querySelectorAll(".pick")) el.classList.toggle("at", el.dataset.cls === cls);
  const [r, g, b] = h.color, dark = r * 0.299 + g * 0.587 + b * 0.114 > 140; box.style.setProperty("--hue", `rgb(${h.color})`); box.style.setProperty("--on-hue", dark ? "#10130d" : "#ffefd7");
  box.querySelector(".about").innerHTML = `<h3 aria-label="${esc(pick(h.name))}">${h.logo ? `<i style="--art:${cssUrl(h.logo)}"></i>` : ""}${!h.logo || pick(h.name) !== h.name[0] ? `<span>${esc(pick(h.name))}</span>` : ""}</h3>
    <p class="tags">${(h.tags || []).map(x => `<span>${esc(pick(x))}</span>`).join("")}</p>
    <div class="kit">${h.abilities.map((c, n) => `<span data-tip data-slot="${n}" role="img" tabindex="0" aria-label="${esc(pick(ix.abilities[c].name))}" style="--art:${cssUrl(ix.abilities[c].img)}"></span>`).join("")}</div><button class="become" data-act="become">${t("chooseThis")}</button>`;
  clearTimeout(staging); for (const el of box.querySelectorAll(".back, .stand")) el.classList.remove("on");
  staging = setTimeout(() => stage(h), 150); // not for every card the pointer crosses
}
// stage brings the hero's backdrop and the hero: their card's picture, until the model is there.
function stage(h) {
  const box = $("roster"), back = box.querySelector(".back"), stand = box.querySelector(".stand"), still = () => box.open && shown === h.cls && stand.isConnected;
  if (h.back && innerWidth > 820) { const p = new Image(); p.onload = () => { if (still()) { back.style.backgroundImage = cssUrl(h.back); back.classList.add("on"); } }; p.src = data.assets + h.back; }
  const art = () => { if (still() && !stand.classList.contains("on")) { stand.innerHTML = pic(h.card, "flat"); stand.classList.add("on"); } };
  if (!view) return art();
  const wait = setTimeout(art, 400);
  (portrait ||= new Portrait(view)).show(h).then(there => { clearTimeout(wait); if (!there || !still()) return; stand.replaceChildren(portrait.renderer.domElement); stand.classList.add("on"); }).catch(e => { console.warn(e); clearTimeout(wait); art(); });
}
function become(cls) {
  const u = who(castFor); $("roster").close(); if (!u || u.hero === cls) return;
  u.hero = cls; if (u !== mine()) state.auto = false; rebuild();
  sound?.speak(cls, ["select"], u.id, 1.5);
}
function write(s) { // typing anywhere in the roster looks for a hero, and is forgotten after a moment
  typed = s; clearTimeout(typing);
  const box = $("roster"), found = called(data.heroes, typed), all = [...box.querySelectorAll(".pick")];
  box.classList.toggle("finding", !!found.length); for (const el of all) el.classList.toggle("found", found.some(h => h.cls === el.dataset.cls));
  const say = box.querySelector(".typed"); say.textContent = typed; say.classList.toggle("bad", !!typed && !found.length); say.title = found.length || !typed ? "" : t("noHero");
  if (!typed) return;
  typing = setTimeout(() => write(""), 2500); all.find(el => el.classList.contains("found"))?.focus();
}
function rosterKey(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const all = [...$("roster").querySelectorAll(".pick")], k = e.key, at = all.findIndex(el => el.dataset.cls === shown);
  if (/^Arrow(Left|Right|Up|Down)$/.test(k)) { e.preventDefault(); all[beside(all.map(el => ({ x: el.offsetLeft, y: el.offsetTop })), Math.max(0, at), k)].focus(); }
  else if (k === "Enter" && !e.target.closest("button:not(.pick)")) { e.preventDefault(); become(shown); }
  else if (/^[\p{L}\p{N}]$/u.test(k) || (k === " " && typed)) { e.preventDefault(); write(typed + k); }
  else if (typed && (k === "Backspace" || k === "Escape")) { e.preventDefault(); write(k === "Escape" ? "" : typed.slice(0, -1)); }
}
$("roster").addEventListener("keyup", e => { if (e.key === " " && typed) e.preventDefault(); }); // the space in a name presses no card
$("roster").addEventListener("pointerover", e => { if (byTouch(e)) return; const el = e.target.closest(".pick"); if (el) { if (document.activeElement !== el) document.activeElement?.blur(); preview(el.dataset.cls, el); } else $("roster").querySelector(".lift")?.classList.remove("on"); });
$("roster").addEventListener("pointerdown", () => { touched = shown; }, true);
$("roster").addEventListener("pointermove", e => { if (portrait && !byTouch(e)) portrait.lean = (e.clientX / innerWidth - 0.5) * -0.5; }); // the hero turns a little with the mouse
$("roster").addEventListener("focusin", e => { const el = e.target.closest(".pick"); if (el && el.dataset.cls !== shown) preview(el.dataset.cls); });
$("roster").addEventListener("close", () => { hideTip(); clearTimeout(staging); clearTimeout(typing); });

// --- names, health and effects over the units ---
function updatePlates(box, view, sim) {
  const viewer = eyes() && sim.unit(eyes()), other = state.rival && sim === older?.sim, key = sim.units.map(u => u.id + u.hero.cls).join() + language();
  if (box.childElementCount !== sim.units.length || box.dataset.for !== key) {
    box.innerHTML = sim.units.map(u => `<div class="plate ${u.role}"><span class="state"></span><button ${other && u.id === "me" ? `data-act="open" data-k="duel">${esc(heroName(u))}` : `data-act="unit" data-id="${u.id}">${esc(unitName(u.id))}`}</button><div class="hp"><i></i><b></b></div><div class="fx"></div></div>`).join("");
    box.dataset.for = key;
  }
  const spots = [];
  sim.units.forEach((u, n) => {
    const el = box.children[n], a = view?.actors.get(u.id), p = a ? view.project(view.chest(u.id, 2.75)) : { x: (sim === older?.sim ? pastInsets() : insets()).left + 90 + (n % 4) * (older ? 130 : 170), y: 190 + Math.floor(n / 4) * 110, on: true };
    const off = !p.on || (viewer && (u === viewer || (a && !a.visible) || sim.hidden(u, viewer)));
    el.style.display = off ? "none" : ""; if (off) return;
    spots.push({ el, x: p.x, y: p.y });
    const whole = u.S.hp + u.barrier(); el.querySelector("i").style.width = u.hp / whole * 100 + "%"; el.querySelector("b").style.width = u.barrier() / whole * 100 + "%";
    const state_ = u.alive ? u.effects.filter(e => e.status && !e.held && !["busy", "airborne"].includes(e.status)).map(e => pick(STATES[e.status]?.[0]))[0] || "" : t("dead");
    const tag = el.querySelector(".state"); setText(tag, state_); tag.style.display = state_ ? "" : "none";
    const groups = new Map(); for (const e of u.effects) if (!e.hidden && image(e.src)) { const o = groups.get(e.src); if (!o || e.until > o.until) groups.set(e.src, { src: e.src, bad: e.bad, until: e.until, stacks: Math.max(e.stacks || 1, o?.stacks || 1) }); }
    const list = [...groups.values()].sort((a, b) => (b.src === state.item) - (a.src === state.item)).filter(e => sim.units.length < 5 || e.src === state.item).slice(0, 4), key = list.map(e => e.src + (e.bad ? "-" : "")).join(), fx = el.querySelector(".fx"); // the item on show comes first, and in a crowd it is the only one
    if (fx.dataset.key !== key) { fx.dataset.key = key; fx.innerHTML = list.map(e => `<span class="${e.bad ? "bad" : ""}${e.src === state.item ? " mine" : ""}">${pic(image(e.src), "")}<em></em></span>`).join(""); }
    list.forEach((e, i) => { const s = e.until - sim.time; setText(fx.children[i].querySelector("em"), e.stacks > 1 ? "×" + e.stacks : s < 90 ? num(Math.max(0, s), s < 3 ? 1 : 0) : ""); });
  });
  spots.sort((a, b) => b.y - a.y); // two names on the same spot: the one further back moves up
  spots.forEach((s, i) => { for (const o of spots.slice(0, i)) if (Math.abs(o.x - s.x) < 126 && s.y > o.y - 54 && s.y < o.y + 54) s.y = o.y - 54; s.el.style.transform = `translate(${s.x}px, ${s.y}px) translate(-50%, -100%)`; });
}
const VEIL = { stun: "#d9c04acc", sleep: "#5b6ee0cc", petrify: "#9a9a92cc", freeze: "#8fd3ffcc", silence: "#b083ddcc", curse: "#b14be0cc", disarm: "#e0705fcc", fear: "#7d2bb0cc", lift: "#d9c04a99", noheal: "#9bd04a88", stealth: "#9fd0ff66", unstoppable: "#ffc84a77", void: "#7a5cffcc" };
let noteKey = "";
function updateNotes() {
  const viewer = eyes() && sim.unit(eyes()), rows = [];
  let veil = "";
  if (viewer) {
    for (const e of viewer.effects) if (e.status && !e.held && !rows.some(r => r[2] === e.status) && STATES[e.status] && pick(STATES[e.status][1])) { rows.push(["big", `${pick(STATES[e.status][0])}: ${pick(STATES[e.status][1])}`, e.status]); veil ||= VEIL[e.status] || ""; }
    const gone = sim.units.filter(u => u.alive && sim.hidden(u, viewer)), dim = sim.units.filter(u => u.alive && u.team !== viewer.team && u.has("stealth") && !sim.hidden(u, viewer));
    if (gone.length) rows.push(["", t("cannotSee", unitName(viewer.id), gone.map(u => unitName(u.id)).join(", "))]);
    if (dim.length) rows.push(["", t("seesOutline", unitName(viewer.id), dim.map(u => unitName(u.id)).join(", "))]);
  }
  $("veil").style.setProperty("--veil", veil || "#0000");
  const key = JSON.stringify([rows, eyes(), control?.on, state.units.map(u => u.id + u.hero), language(), no3d]);
  if (key === noteKey) return; noteKey = key;
  $("notes").innerHTML = `${viewer && !control?.on ? `<div class="eyes">${esc(t("through", unitName(viewer.id)))}<button class="link" data-act="pov" data-id="">${t("arena")}</button></div>` : ""}${rows.map(([c, s]) => `<div class="${c}">${esc(s)}</div>`).join("")}${no3d ? `<div>${esc(no3d)}</div>` : ""}`;
}
function renderAll() { renderTools(); renderNews(); renderCard(); renderBar(); renderDrawer(); if ($("shop").open) renderShop(); else hovered(); }

// --- acting ---
let whyUntil = 0;
function told(why) { if (why) { setText($("why"), t("why_" + why)); whyUntil = performance.now() + 1500; } }
function act(name, arg, id = "me") { if (older) { const same = older.rival && name === "use" && id === "me" ? twin(arg) : arg; if (same !== undefined) perform(older.sim, () => {}, name, same, id); } perform(sim, told, name, arg, id); }
// twin is the active item the rival has under the same key as yours.
const actives = u => u.items.filter(c => itemRules(ix.items.get(c))?.active), twin = cls => actives(state.rival)[actives(mine()).indexOf(cls)];
function perform(sim, told, name, arg, id) {
  const u = sim.unit(id), foe = u && sim.targetOf(u); if (!u?.alive) return;
  if (name === "cast") told(sim.cast(u, arg, u.abilities[arg].spec.on === "ally" ? sim.alliesOf(u).find(o => o !== u) || u : foe));
  else if (name === "use") told(sim.use(u, arg, itemRules(ix.items.get(arg)).on === "ally" ? sim.alliesOf(u).filter(o => o !== u).sort((a, b) => a.hp / a.S.hp - b.hp / b.S.hp)[0] || u : foe));
  else if (name === "lightm" || name === "heavym") told(sim.melee(u, name === "heavym", foe)); else if (name === "parry") told(sim.parry(u)); else if (name === "dash") told(u.id === "me" ? rush(sim, u, ...(wish() || facing(u, foe))) : sim.dash(u));
}
// order changes what a unit keeps doing, in the running fight too.
function order(key, value, u = selected()) { u.order[key] = value; for (const s of [sim, older?.sim]) if (s) s.unit(u.id).order[key] = value; if (u !== mine()) state.auto = false; save(); renderDrawer(); }
// Your active items are used by themselves when the scene or the item on show asks for it, unless you
// keep them for your own hand. That is a habit of yours and no part of the build: the orders stay as
// they are, so comparisons and links still count on the items.
const itemsAlone = () => mine().order.use && !state.itemsByHand;
function itemHands() { for (const s of [sim, older?.sim]) if (s) s.unit("me").order.use = itemsAlone(); }
function autoItems() {
  state.itemsByHand = itemsAlone(); if (!state.itemsByHand) mine().order.use = true;
  if (!control?.on) itemHands();
  save(); renderHud(); renderDrawer();
}
const actor = el => el?.closest("#drawer") ? state.selected : "me";
const refocus = () => { for (const v of views()) v.frame(sim.units, faced()); };
const aim = () => { for (const v of views()) v.pov = eyes(); if (!eyes()) refocus(); };

// loud sets the sound as the state has it, and fetches the sounds a silent page skipped.
function loud() { sound?.set(state.muted ? 0 : state.volume); if (!state.muted) sound?.prepare(cast()); save(); }

const clicks = {
  control() { takeControl(); }, resume() { control.take(); }, letgo() { control.leave(); },
  play() { running = !running; renderPlay(); }, restart(d, el) { const i = el.firstElementChild; i.style.rotate = (parseFloat(i.style.rotate) || 0) - 360 + "deg"; running = true; rebuild(); },
  reset() { state = { ...fresh(), ...habits(), speed: 1 }; drawer = ""; choose(state.item); },
  mute(d, el) { if (el && (sound.asleep || sound.woken) && !state.muted) { sound.woken = false; return flick(el, "woke", 600); } state.muted = !state.muted; if (!state.muted && !state.volume) state.volume = 0.6; loud(); renderTools(); renderDrawer(); },
  lang(d) { state.lang = d.v; setLanguage(d.v); $("shop").innerHTML = ""; save(); renderAll(); }, speed(d) { state.speed = +d.v; save(); renderDrawer(); },
  open(d) { const again = drawer === d.k && !d.k.startsWith("details"); if (d.k === "stats" && drawer !== "unit") state.selected = "me"; drawer = again ? "" : d.k; if (drawer === "compare") compare(); if (drawer === "order") workOut(); if (drawer === "counter") scout(); renderTools(); renderDrawer(); if (drawer) $("drawer").querySelector("header button:last-child").focus({ preventScroll: true }); },
  async share() { const el = $("share"); el.classList.remove("copied"); flick(el, "tug", 400); try { await navigator.clipboard.writeText(WEB + "#" + writeLink(state)); flick(el, "copied", 2000); setText($("why"), t("copied")); whyUntil = performance.now() + 2500; } catch { news = "link"; renderNews(); $("news").firstChild.select(); } },
  mine() { state = { ...own, ...habits() }; own = null; news = ""; drawer = ""; rebuild(true); renderNews(); },
  duel() { const foe = mine(); state = { ...own, ...habits() }; own = null; rivalry(foe); }, endduel: endDuel, samelevel() { state.rival.level = mine().level; const foe = state.scenario === FACE && who("e1"); if (foe) foe.level = mine().level; rebuild(); },
  saveanims: saveAnims, async dropanims() { await pack.forget().catch(() => {}); clips = null; await view?.recast(); sayAnims(""); },
  async update() { news = "busy"; renderNews(); try { await api("selfupdate"); news = "done"; } catch (e) { news = e.message; } renderNews(); }, later() { news = ""; renderNews(); },
  close() { drawer = ""; state.selected = "me"; renderTools(); renderDrawer(); },
  page(d, el, e) { lately = d.k === "lately"; renderDrawer(); if (!e.detail) $("drawer").querySelector(`[data-act=page][data-k=${d.k}]`).focus({ preventScroll: true }); },
  unit(d, el) { const again = drawer === "unit" && state.selected === d.id; if (!again) lately = who(d.id)?.role === "enemy" && !el?.closest("#drawer"); state.selected = again ? "me" : d.id; drawer = again ? "" : "unit"; save(); renderTools(); renderDrawer(); },
  scene(d) { state.auto = false; if (drawer === "duel") drawer = ""; scenario(d.id); if (state.pov === null && state.face === "sees") state.face = "enemy"; running = true; rebuild(true); },
  add(d) { change(() => { const n = state.units.filter(u => u.role === d.role).length; let k = 1; while (who((d.role === "ally" ? "a" : "e") + k)) k++; const u = person((d.role === "ally" ? "a" : "e") + k, d.role, d.role === "ally" ? "hero_dynamo" : "hero_atlas", { level: mine().level, x: d.role === "ally" ? -1 : 9, y: (n % 2 ? 1 : -1) * (2.5 + n * 1.2) }); state.units.push(u); state.selected = u.id; drawer = "unit"; lately = false; }); refocus(); },
  remove() { const id = state.selected; state.auto = false; state.units = state.units.filter(u => u.id !== id); for (const u of state.units) if (u.order.target === id) u.order.target = null; if (state.pov === id) look("me"); state.selected = "me"; drawer = "scene"; rebuild(true); },
  item(d, el) { if (el.dataset.active !== undefined && d.cls === state.item && el.closest("#hud")) act("use", d.cls); else choose(d.cls); },
  good(d, el, e) { if (byTouch(e)) return showTip(el, true); if (d.n) { closeShop(); choose(d.cls, +d.n); } else shopBuy(d.cls); },
  pocket(d, el, e) { if (!wanted && byTouch(e)) return showTip(el, true); if (wanted) { if (swappable(d.cls)) { const cls = wanted; take(shopper(), d.cls); shopBuy(cls); } } else if (shopper() === mine()) show(d.cls); },
  tipbuy(d) { hideTip(); shopBuy(d.cls); }, tipsell(d) { hideTip(); sellFrom(shopper(), d.cls); }, tipclose() { hideTip(); },
  raise(d, el, e) { if (byTouch(e)) showTip(el, true); else grade(+d.slot, 1); }, tipgrade(d) { grade(+d.slot, 1); }, tiplower(d) { grade(+d.slot, -1); }, tipcast(d) { hideTip(); act("cast", +d.slot); },
  goal(d) { state.goal = GOALS.find(g => String(g) === d.v); save(); if (drawer === "order") workOut(); unseek(); renderDrawer(); },
  counter(d) { giveCounter(d.cls); }, arm() { armFailed = false; armTeam(); }, disarm() { undress(); rebuild(); }, each(d) { state.each = +d.v; save(); renderDrawer(); }, focus(d) { state.focus = d.v; save(); renderDrawer(); }, counterpage(d) { team = d.v === "1"; renderDrawer(); },
  once(d) { state.once = d.v === "1"; save(); unseek(); renderDrawer(); }, seek, wearbest() { const { build } = sought.found; wear(build.items, build.imbue, { level: build.level }); },
  autoitems(d, el, e) { autoItems(); if (!e.detail) $("hud").querySelector(".self")?.focus({ preventScroll: true }); },
  often(d) { once = d.v === "1"; const u = selected(), rest = atRest(u); if (once) for (const k of keepsUp(u)) order(k, rest[k], u); renderDrawer(); },
  deed(d, el) {
    const k = d.k, id = actor(el), one = onOnce(who(id)); if (!one) once = false; // the switch stays where it was seen
    if (!one || k === "shoot" || el.getAttribute("aria-pressed") === "true") return clicks.loop({ k });
    if (k.startsWith("cast")) act("cast", +k[4], id); else if (k === "use") for (const c of who(id).items) { if (itemRules(ix.items.get(c))?.active) act("use", c, id); } else act({ light: "lightm", heavy: "heavym" }[k] || k, null, id);
  },
  wear(d) { const b = played.get(mine().hero)?.list?.[+d.n]; if (!b) return; const { items, imbue } = b.set, level = earned(data.levels, items.reduce((n, c) => n + souls(ix.items.get(c)), 0)); wear(items, imbue, { level, ...(b.points.length && { tiers: upgraded(b.points, data.levels[level - 1][2]) }) }); },
  unwear, repopular() { played.delete(mine().hero); renderDrawer(); },
  versus(d) { drawer = ""; choose(state.item, d.n ? +d.n : null); },
  keep() { const why = mine().items.includes(state.item) ? "" : buy(mine(), state.item); if (why) return told(why); state.trying = null; rebuild(); },
  sell(d, el) { const u = who(actor(el)); if (u !== mine()) state.auto = false; take(u, d.cls); rebuild(); }, clear() { change(() => { for (const c of [...selected().items]) take(selected(), c); }); },
  shop(d) { shopFor = d.for || "me"; find = wanted = said = ""; if (shopFor === "me" && state.trying) { state.trying = null; renderCard(); renderBar(); } $("shop").innerHTML = ""; renderShop(); $("shop").showModal(); $("shop").focus(); }, closeshop() { closeShop(); },
  roster(d) { openRoster(d.for || "me"); }, hero(d, el, e) { if (byTouch(e) && d.cls !== touched) { $("roster").classList.add("touch"); preview(d.cls); } else become(d.cls); }, become() { become(shown); }, leave() { $("roster").close(); },
  shelf(d) { state.shelf = d.k; find = $("find").value = ""; save(); renderShop(); $("shop").querySelector(".page").scrollTop = 0; },
  tier(d) { change(() => { selected().tiers[+d.slot] = +d.n; }); }, slot(d) { state.imbueSlot = +d.slot; const u = mine(); if (u.items.includes(state.item)) u.imbue[state.item] = +d.slot; if (state.auto) u.order.cast = [0, 1, 2, 3].map(n => n === +d.slot); rebuild(); },
  loop(d) { const o = selected().order, k = d.k; if (selected() === mine() && (k === "shoot" || k === "use")) return k === "use" ? autoItems() : autoFire(); if (k.startsWith("cast")) order("cast", o.cast.map((v, n) => n === +k[4] ? !v : v)); else if (k === "heavy" || k === "light") order("melee", o.melee === k ? "" : k); else order(k, !o[k]); },
  face(d) { look(d.k); save(); aim(); renderCard(); }, spell(d) { state.spell = +d.v; ranks = null; job++; compare(); save(); renderDrawer(); }, logkind(d) { state.log = d.k; renderDrawer(); }, rank,
  pov(d) { if (d.id === "me" && state.pov !== "me" && view && Control.possible()) return takeControl(); state.pov = d.id && d.id !== state.pov ? d.id : null; if (!state.pov && state.face === "sees") state.face = "enemy"; aim(); save(); renderCard(); renderDrawer(); },
};
document.addEventListener("click", e => { const el = e.target.closest("[data-act]"); if (el && !["SELECT", "INPUT"].includes(el.tagName)) { clicks[el.dataset.act]?.(el.dataset, el, e); if (e.detail && el.closest("#bar, #hud, #tools")) el.blur(); } else if (e.target === $("shop") && !tip.contains(e.target)) { const r = $("shop").getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closeShop(); } });
// The right button takes back: it sells an item, wherever you see it carried, and lowers an ability.
document.addEventListener("contextmenu", e => {
  const skill = e.target.closest("#bar [data-slot]"); if (skill) { e.preventDefault(); if (byTouch(e)) showTip(skill, true); else grade(+skill.dataset.slot, -1); return; }
  const el = e.target.closest("#shop [data-cls], #hud [data-cls], .carry [data-cls]"); if (!el) return;
  e.preventDefault(); if (byTouch(e)) return showTip(el, true); // a finger that rests on it
  sellFrom(el.closest("#shop") ? shopper() : who(actor(el)), el.dataset.cls);
});
document.addEventListener("toggle", e => { const k = e.target.dataset?.k; if (k && e.target.tagName === "DETAILS") opened[e.target.open ? "add" : "delete"](k); }, true);
const changes = {
  rival: v => { if (v.trim()) readRival(v); }, anims: (v, el) => { if (el.files[0]) loadAnims(el.files[0]); },
  auto: (v, el) => { state.auto = el.checked; if (state.auto && state.item) { choose(state.item); drawer = "scene"; renderTools(); renderDrawer(); } else save(); },
  copy: v => v && change(() => { const u = selected(), o = who(v); u.items = [...o.items]; u.imbue = { ...o.imbue }; }),
  level: v => change(() => { selected().level = +v; }), hpPct: v => change(() => { selected().hpPct = +v; }), immortal: (v, el) => change(() => { state.immortal = el.checked; }),
  distance: v => { change(() => { const u = selected(), me = mine(), far = distance(u, me) || 1, x = far > 0.1 ? (u.x - me.x) / far : 1, y = far > 0.1 ? (u.y - me.y) / far : 0; u.x = me.x + x * v; u.y = me.y + y * v; }); if (!state.pov) refocus(); },
  imbue: (v, el) => change(() => { selected().imbue[el.dataset.cls] = +v; }), headshots: v => order("headshots", +v), accuracy: v => order("accuracy", +v), move: v => order("move", v), target: v => order("target", v || null),
  budget: v => { state.budget = +v; save(); unseek(); renderDrawer(); },
  fov: v => { state.fov = +v; save(); }, sens: v => { state.sens = +v; save(); },
  volume: v => { state.volume = +v; state.muted = !+v; loud(); renderTools(); }, talks: (v, el) => { state.wordless = !el.checked; if (sound) sound.talks = el.checked; loud(); },
  seconds: v => { state.seconds = +v; compared = null; ranks = null; job++; compare(); if (older) rebuild(); renderDrawer(); }, sort: v => { state[state.spell < 0 ? "sort" : "spellSort"] = v; renderDrawer(); }, most: v => { state.most = +v; ranks = null; job++; compare(); renderDrawer(); },
};
document.addEventListener("change", e => {
  const el = e.target, d = el.dataset;
  changes[d.act]?.(el.value, el);
  const again = d.act && el.tagName !== "SELECT" && document.querySelector(`[data-act="${d.act}"]`); if (again && again !== el) again.focus({ preventScroll: true });
});
document.addEventListener("input", e => {
  if (e.target.id === "find") { find = e.target.value; renderShop(); return; }
  const out = e.target.type === "range" && e.target.parentElement.querySelector("output"), v = +e.target.value, a = e.target.dataset.act;
  if (a === "volume") sound?.set(v); else if (a === "fov" && control.look) control.look.fov = v;
  if (out) out.textContent = ["hpPct", "headshots", "accuracy", "volume"].includes(a) ? Math.round(v * 100) + "%" : a === "fov" ? v + "°" : a === "budget" ? num(v, 0) : a === "distance" ? num(v, 1) + " m" : v;
});
const held = new Set();
let hinted = false; // whether you know that you can control the hero as in the game
// Space is the trigger: from the first time you hold it you shoot by hand, until R hands the gun back.
let byHand = false, pulled = false, byKeys = false;
function autoFire() { const on = byHand || !mine().order.shoot; byHand = false; order("shoot", on, mine()); }
function pull() { if (!byHand) { byHand = true; if (mine().order.shoot) { setText($("why"), t("byHand")); whyUntil = performance.now() + 3000; } if (drawer === "unit") renderDrawer(); } held.add(" "); pulled = true; }
addEventListener("pointerdown", () => { byKeys = false; }, true);
addEventListener("keydown", e => {
  if (e.key === "Tab") byKeys = true;
  if ($("roster").open) return rosterKey(e);
  const slot = (e.key === "Delete" || e.key === "Backspace") && e.target.closest?.("#bar [data-slot]"); if (slot) { e.preventDefault(); grade(+slot.dataset.slot, -1); return; }
  const good = (e.key === "Delete" || e.key === "Backspace") && e.target.closest?.("#shop [data-cls], #hud [data-cls]"); if (good) { e.preventDefault(); sellFrom(good.closest("#shop") ? shopper() : mine(), good.dataset.cls); return; }
  if (e.ctrlKey || e.metaKey || e.altKey || $("shop").open || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== "checkbox") return;
  const k = e.key.toLowerCase(), button = e.target.closest?.("button, summary, a, input");
  if (control.on && !control.live) return; // its settings are open
  if (k.length === 1 && "wasd".includes(k)) { held.add(k); if (!control.on && !hinted && view && Control.possible()) { hinted = true; setText($("why"), t("controlHint")); whyUntil = performance.now() + 4000; } return; }
  if (control.on) return control.key(e);
  if (k === " ") { if (button && byKeys) return; e.preventDefault(); button?.blur(); if (!e.repeat) pull(); return; } // a button reached with Tab keeps its Space
  if (e.repeat) return;
  const acts = { q: "lightm", e: "heavym", f: "parry", shift: "dash" }, use = document.querySelector(`#hud button[data-key="${CSS.escape(k)}"]`);
  if (k.length === 1 && k >= "1" && k <= "4") act("cast", +k - 1);
  else if (acts[k]) { e.preventDefault(); act(acts[k]); } else if (k === "r") autoFire(); else if (k === "t" && Control.possible()) takeControl(); else if (k === "p") clicks.play(); else if (k === "m" && sound) clicks.mute(); else if (k === "b") { e.preventDefault(); clicks.shop({}); } else if (k === "h") { e.preventDefault(); openRoster("me"); } else if (k === "escape" && drawer) clicks.close(); else if (k === "escape" && state.rival) endDuel(); else if (k === "escape" && older) clicks.versus({}); else if (use) act("use", use.dataset.cls);
});
document.addEventListener("paste", e => { const el = e.target; if (el.id === "rival") setTimeout(() => changes.rival(el.value)); }); // no key to press after it
addEventListener("keyup", e => held.delete(e.key.toLowerCase())); addEventListener("blur", () => held.clear());
addEventListener("keyup", e => { if (e.key === "Meta") held.clear(); }); // a Mac does not tell of keys let go while Cmd is down
function walk(dt) {
  if (control.on) {
    const firing = control.firing();
    for (const [s, v] of arenas()) { const u = s.unit("me"); u.aim = v.aim(s); u.zoomed = control.look.sights > 0; u.order.shoot = firing; }
  } else if (byHand) { for (const s of [sim, older?.sim]) { const u = s?.unit("me"); if (u) u.order.shoot = pulled || held.has(" "); } pulled = false; }
  const [x, y] = wish() || [0, 0];
  for (const s of [sim, older?.sim]) if (s) { for (const u of s.units) u.was = [u.x, u.y, u.z || 0]; steer(s, s.unit("me"), x, y, dt); }
}
// wish is where the keys want to go, seen from the camera, and facing where a hero looks.
function wish() {
  const f = held.has("w") - held.has("s"), r = held.has("d") - held.has("a"); if (!f && !r) return null;
  const [x, y] = view ? view.ahead() : [1, 0];
  return [x * f - y * r, y * f + x * r];
}
const facing = (u, foe) => foe ? [foe.x - u.x, foe.y - u.y] : view ? view.ahead() : [1, 0];

// --- controlling your hero, as in the game (control.mjs) ---
const arenas = () => [[sim, view, $("arena")], ...(older && pastView ? [[older.sim, pastView, $("past")]] : [])];
// handsOn stops what your hero does by themselves, in both arenas: now you do it.
function handsOn() { for (const s of [sim, older?.sim]) if (s) Object.assign(s.unit("me").order, { shoot: false, cast: [false, false, false, false], use: false, melee: "", dash: false, parry: false, move: "hold", target: null }); }
function takeControl() {
  if (control.on) return;
  if (!view) { setText($("why"), no3d || t("loading")); whyUntil = performance.now() + 2500; return; }
  const me = sim.unit("me"), to = sim.targetOf(me); held.clear(); drawer = ""; state.selected = "me"; running = true; hinted = true;
  const far = to && Math.max(1, distance(me, to)); // from the shoulder, with the crosshair on their chest
  control.enter(to ? Math.atan2(to.x - me.x, to.y - me.y) + Math.asin(Math.min(0.9, 0.635 / far)) : view.actors.get("me")?.yaw || 0, to ? Math.atan2(-0.4, far) : 0);
  for (const v of views()) { v.drive = control.look; v.pov = "me"; }
  handsOn(); renderTools(); renderDrawer(); renderControl();
  setText($("why"), t("controlHelp")); whyUntil = performance.now() + 5000;
}
function letGo() {
  held.clear();
  for (const s of [sim, older?.sim]) { const u = s?.unit("me"); if (u) { u.aim = null; u.zoomed = false; u.order = structuredClone(mine().order); } }
  itemHands();
  for (const v of [view, pastView]) v?.letGo();
  renderDrawer(); aim();
}
const both = run => { if (older) run(older.sim, older.sim.unit("me")); const why = run(sim, sim.unit("me")); if (why) told(why); };
function does(what, arg) {
  const dead = !sim.unit("me").alive;
  if (what === "jump") both((s, u) => jump(s, u, ...(wish() || [0, 0]))); else if (what === "surge") both((s, u) => u.alive && surge(s, u, ...(wish() || view.ahead())));
  else if (what === "reload") { if (dead) rebuild(); else both((s, u) => { if (u.ammo < u.S.clip) s.reload(u); }); }
  else if (what === "use") { const el = document.querySelector(`#hud button[data-key="${arg}"]`); if (el) act("use", el.dataset.cls); }
  else if (what === "shop" || what === "roster") { control.rest(); clicks[what]({}); } else if (what === "mute") { if (sound) clicks.mute(); }
  else act(what, arg);
}
function renderControl() {
  const keys = [[t("mouseLeft"), "fire"], [t("mouseRight"), "sights"], ["W A S D", "move"], [t("space"), "jump"], ["Shift", "surge"], ["Q / E", "lightHeavy"], ["F", "parry"], ["R", "reload"], ["1–4", "abilities"], ["Z X C V", "keyItems"], ["B / H", "shopHero"]];
  $("control").innerHTML = `<h2>${t("control")}</h2><div class="row"><button class="main" data-act="resume" autofocus>${t("resume")}</button><button data-act="letgo">${t("arena")}</button></div><p role="status" hidden>${t("noMouse")}</p>
    ${field(t("fov"), slider("fov", 60, 110, 1, state.fov, t("fov")), state.fov + "°")}${field(t("sens"), slider("sens", 0.1, 4, 0.1, state.sens, t("sens")), state.sens)}
    <dl class="keys">${keys.map(([k, n]) => `<dt><kbd>${k}</kbd></dt><dd>${t(n)}</dd>`).join("")}</dl>`;
}
function updateControl() {
  for (const [s, , el] of arenas()) gauge(el, s.unit("me"), s.time);
  vitals($("vitals"), sim.unit("me"), { reloading: t("reloading") });
  if (!sim.unit("me").alive) { setText($("why"), t("deadHint")); whyUntil = performance.now() + 300; }
}
for (const id of ["arena", "past"]) $(id).insertAdjacentHTML("beforeend", CROSSHAIR);
control = new Control({ stage: $("stage"), panel: $("control"), settings: () => state, busy: () => $("shop").open || $("roster").open, zoom: () => sim.unit("me").hero.gun.zoom || 0, act: does, left: letGo,
  rested(free) { held.clear(); if (free) renderControl(); }, failed() { $("control").querySelector("p").hidden = false; } });
for (const id of ["shop", "roster"]) $(id).addEventListener("close", () => { if (control.on) control.take(); });

// A click on a character opens it; a drag turns the camera.
let down = null;
$("arena").addEventListener("pointerdown", e => { down = [e.clientX, e.clientY]; });
$("arena").addEventListener("pointerup", e => {
  if (!view || !down || e.target.tagName !== "CANVAS" || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
  const left = $("arena").getBoundingClientRect().left, hit = sim.units.map(u => { const p = view.project(view.chest(u.id, 1.2)); return [u.id, p.on && u.id !== state.pov ? Math.hypot((p.x + left - e.clientX) * 1.4, p.y - e.clientY) : 1e9]; }).sort((a, b) => a[1] - b[1])[0];
  if (hit && hit[1] < 80) clicks.unit({ id: hit[0] }); else if (drawer) clicks.close();
});
addEventListener("resize", () => { view?.inset(insets()); if (older) pastView?.inset(pastInsets()); });

// --- running ---
let last = performance.now(), slowAt = 0;
const flash = (el, e) => { if (e.type === "damage" && e.from === "me" && e.src === "gun") mark(el, e.crit); };
function frame(now) {
  requestAnimationFrame(frame);
  const real = Math.min(0.1, (now - last) / 1000), dt = real * state.speed; last = now;
  if ($("roster").open) { sound?.hush(); portrait?.draw(real); return; } // it covers the arena, where the fight waits
  const goes = running && (!control.on || control.live); // the fight waits while the mouse is free
  if (goes) { left += dt; while (left >= TICK - 1e-9) { left -= TICK; walk(TICK); sim.step(); recent.look(sim, TICK); older?.sim.step(); } }
  if (older) for (const e of older.sim.events.splice(0)) { pastView?.event(e, older.sim); if (control.on) flash($("past"), e); }
  for (const e of sim.events.splice(0)) { view?.event(e, sim); if (control.on) flash($("arena"), e); sound?.mixer.event(e, sim); recent.event(e, sim); if (e.type !== "shot" && !e.quiet) log.push(e); }
  if (sound) { if (goes) sound.sustain(sound.mixer.lasting(sim)); else sound.hush(); }
  if (log.length > 3000) log.splice(0, 1500);
  if (older && pastView && !eyes() && lead?.held) (lead === view ? pastView : view).match(lead); // one camera for both
  view?.draw(sim, dt, goes, left / TICK); if (older) pastView?.draw(older.sim, dt, goes, left / TICK);
  if (control.on) updateControl();
  updatePlates($("arena").querySelector(".plates"), view, sim); if (older) updatePlates($("past").querySelector(".plates"), pastView, older.sim);
  if (now - slowAt > 100) {
    slowAt = now; updateBar(); updateNotes(); updateEras();
    if (now > whyUntil) setText($("why"), "");
    if (running && (drawer === "stats" || drawer === "log" || drawer === "unit" && lately) && (frame.n = (frame.n || 0) + 1) % 4 === 0 && !$("drawer").matches(":active")) { if (drawer === "unit") $("lately").innerHTML = latelyBody(); else renderDrawer(); }
  }
}
try { sound = new Sound(book, { game, assets: data.assets, volume: state.muted ? 0 : state.volume, talks: !state.wordless }); sound.context.onstatechange = renderTools; } catch (e) { console.warn(e); } // a browser without sound still trains
if (!linked && state.units.length === 1 && state.item) choose(state.item); else rebuild();
requestAnimationFrame(frame);
try {
  await load3D();
  view = new View($("arena"), { assets: data.assets, game, hints: hintsOf, clips: pack.hero, picture: image, kind: kindOf, color: () => null, floor: () => shade("--floor"), grabbed: v => { lead = v; } });
  view.pov = eyes(); view.focus = state.item; view.inset(insets()); view.reset(sim.units); view.frame(sim.units, faced());
  if (older) rebuild(true);
} catch (e) { console.warn(e); no3d = t("no3d"); view = null; }
window.trainer = { get sim() { return sim; }, get state() { return state; }, get view() { return view; }, get older() { return older; }, get sound() { return sound; }, get control() { return control; }, data }; // for tests and the curious
