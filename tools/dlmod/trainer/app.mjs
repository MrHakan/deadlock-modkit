// The Item Trainer's page: scenarios, builds, the item pages and the controls around the arena.
// engine.mjs plays the fight, view.mjs draws it, probe.mjs answers "what does this item do".

import { Sim, TICK, distance, imbuable, imbueSlot, index, itemRules, itemState, scaled } from "./engine.mjs";
import { bundled, changed, past, span, withOld } from "./patches.mjs";
import { SHOWN, facts, imbueDiff, ranking, score, statDiff, withItem, withoutItem } from "./probe.mjs";
import { SCENARIOS } from "./scenarios.mjs";
import { person, readLink, writeLink } from "./share.mjs";
import { Sound } from "./sound.mjs";
import { STATES, STATS, language, num, pick, secs, setLanguage, statName, statValue, t } from "./text.mjs";
import { View, load3D } from "./view.mjs";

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
// item is the one on show and trying says it is only being tried: the next one picked replaces it.
// face is whose side of it the card tells; auto lets the item choose the scene that shows it best.
const fresh = () => ({ scenario: "dummy", auto: true, immortal: true, units: [person("me", "me", "hero_haze", { items: ["upgrade_toxic_bullets"] })], selected: "me", item: "upgrade_toxic_bullets", trying: "upgrade_toxic_bullets", face: "enemy", shelf: "weapon", imbueSlot: 0, lang: "", speed: 1, volume: 0.6, muted: false, pov: null, seconds: 15, sort: "dps", most: 9999, log: "items" });
let state = fresh(), own = null, news = ""; // own is your build while a link's is on show; news is what the notice says
try {
  const old = JSON.parse(localStorage.getItem(SAVED));
  if (old?.units?.[0]?.role === "me" && old.units.every(u => ix.heroes.has(u.hero))) {
    state = { ...state, ...old };
    for (const u of state.units) u.items = u.items.filter(c => ix.items.has(c));
    if (!ix.items.has(state.item)) state.item = state.trying = null;
    own = state;
  }
} catch { /* nothing saved, or no storage */ }
const linked = readLink(location.hash, { ix, levels: data.levels.length, scenes: SCENARIOS.map(s => s.id) });
if (linked) {
  state = { ...state, ...linked.state };
  if (own && writeLink(own) === writeLink(state)) own = null;
  news = linked.lost || own ? "linked" : "";
} else { own = null; if (location.hash.startsWith("#b=")) news = "badLink"; }
// save keeps your build for the next visit, a link's only if you have none of your own, and keeps
// the address a link to what is on the page.
function save() {
  const { lang, speed, volume, muted } = state;
  try { localStorage.setItem(SAVED, JSON.stringify(own ? { ...own, lang, speed, volume, muted } : state)); } catch { /* private window */ }
  try { history.replaceState(null, "", "#" + writeLink(state)); } catch { /* too many in a row for the browser */ }
}
addEventListener("hashchange", () => location.reload()); // another link, opened in the same tab
setLanguage(state.lang || (navigator.language || "").slice(0, 2));

// versus says which of the item's older selves fights next to today's (null: none); older is that fight.
let versus = null, older = null, pastView = null, lead = null;
let sim, view = null, sound = null, running = true, left = 0, log = [], no3d = "", ranks = null, compared = null, job = 0, seen = new Map(), drawer = "";
const who = id => state.units.find(u => u.id === id);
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
const price = u => u.items.reduce((n, c) => n + (ix.items.get(c).cost < 9999 ? ix.items.get(c).cost : 0), 0);

// scenario puts the ready-made units on the field; yours keeps its build.
function scenario(id) {
  const s = SCENARIOS.find(s => s.id === id) || SCENARIOS[0], me = mine(), count = { ally: 0, enemy: 0 };
  Object.assign(me, { x: 0, y: 0, hpPct: 1, order: person("", "me", me.hero, { order: { ...s.order, headshots: me.order.headshots, accuracy: me.order.accuracy } }).order });
  const units = s.units.map(u => person((u.role === "ally" ? "a" : "e") + ++count[u.role], u.role, u.hero, { ...structuredClone(u), level: me.level }));
  for (const u of units) if (u.order.target === "ally") u.order.target = units.find(o => o.role === "ally")?.id || null;
  Object.assign(state, { scenario: s.id, immortal: !!s.immortal, units: [me, ...units], selected: "me", pov: null });
  if (s.view === "enemy") look("sees");
}

function rebuild(aim) {
  for (const u of state.units) for (const c of u.items) if (ix.items.get(c).imbue) u.imbue[c] = imbueSlot(data, ix.items.get(c), u.hero, u.imbue[c] ?? 0);
  save();
  sim = new Sim(data, state, { explain: true });
  older = versus !== null && mine().items.includes(state.item) && pastOf(state.item)[versus] || null;
  if (older) { older = { ...older, data: withOld(data, older.item), seconds: span(state.seconds, older.item, ix.items.get(state.item)) }; older.sim = new Sim(older.data, state); } else versus = null;
  document.body.classList.toggle("versus", !!older); $("past").hidden = !older;
  left = 0; log = []; ranks = null; compared = null; job++;
  sound?.prepare(cast());
  if (view) { view.pov = state.pov; view.focus = state.item; view.reset(sim.units); if (aim) view.frame(sim.units, faced()); view.inset(insets()); }
  if (older && view) {
    pastView ||= Object.assign(new View($("past"), { ...view.o, floor: () => shade("--past") }), { gameModels: view.gameModels ||= new Map() });
    Object.assign(pastView, { pov: state.pov, focus: state.item }); pastView.reset(older.sim.units); pastView.inset(pastInsets()); if (aim) pastView.frame(older.sim.units, faced());
  }
  renderAll();
  if (older) weigh();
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

// choose puts an item on show: on you, in place of the one being tried, in a scene that suits it.
function choose(cls, old = null) {
  const me = mine();
  versus = old; scouted = "";
  if (!me.items.includes(cls)) { if (state.trying) take(me, state.trying); put(me, cls, state.imbueSlot); state.trying = cls; }
  state.item = cls; state.shelf = ix.items.get(cls).slot; state.selected = "me";
  if (drawer !== "details" && drawer !== "compare") drawer = "";
  const f = factsOf(buildOf(me), cls), says = list => list.some(x => !x.always && sentence(x));
  look(itemRules(ix.items.get(cls))?.on === "ally" ? "ally" : says(f.enemy) ? "enemy" : says(f.ally) && !says(f.me) ? "ally" : "me");
  if (state.auto) suit(f);
  running = true; rebuild(true);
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
const heroes = [...data.heroes];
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
function propLine(prop, S) {
  const l = data.labels[prop.l];
  if (!l) return "";
  const v = scaled(prop, S);
  return `<b>${v > 0 ? esc(l[2] === "-" ? "" : l[2]) : ""}${num(v)}${esc(l[3])}</b><span>${esc(pick(l))}</span>`;
}
const diffTable = (rows, name, show) => `<table><tbody>${rows.map(r => `<tr><td>${name(r)}</td><td class="dim">${show(r, r.from)}</td><td>${show(r, r.to)}</td></tr>`).join("")}</tbody></table>`;
const change1 = (name, from, to) => `<li class="diff"><span>${name}</span><span class="from">${from}</span><b>${to}</b></li>`;
const unitOf = (a, r) => r.name === "charges" ? "" : data.labels[a.props[r.name]?.l]?.[3] || "";
const nameOf = (a, r) => esc(r.name === "charges" ? statName("charges") : pick(data.labels[a.props[r.name]?.l]) || r.name);

function renderCard() {
  const u = mine(), i = state.item && ix.items.get(state.item);
  document.body.dataset.slot = i?.slot || "weapon";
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
    ${i.imbue ? `<div class="imbue"><p>${t("imbueOn")} <b>${esc(pick(ability.name))}</b></p><div class="row">${ix.heroes.get(u.hero).abilities.map((c, n) => tile("slot", `data-slot="${n}" title="${esc(pick(ix.abilities[c].name))}" aria-pressed="${n === slot}"${imbuable(data, i, u.hero, n) ? "" : " disabled"}`, pic(ix.abilities[c].img, "") + (n === slot ? pic(i.img, "badge") : ""), n === slot ? "on" : "")).join("")}</div>
      ${imb.length ? `<ul>${imb.slice(0, 3).map(r => change1(nameOf(ability, r), num(r.from) + unitOf(ability, r), num(r.to) + unitOf(ability, r))).join("")}</ul>` : ""}</div>` : ""}
    <div class="sides" role="tablist">${["me", "ally", "enemy", "sees"].map(k => `<button role="tab" data-act="face" data-k="${k}" aria-selected="${k === state.face}" class="${sides[k].length ? "" : "empty"}">${t("side_" + k)}</button>`).join("")}</div>
    <ul class="says">${list.slice(0, MOST).join("") || `<li>${t(state.face === "enemy" ? "nothingEnemy" : "nothingAlly")}</li>`}${list.length > MOST ? `<li><button class="link" data-act="open" data-k="details">${t("moreLines", list.length - MOST)}</button></li>` : ""}</ul>
    <div class="row wrap"><button class="main" data-act="shop">${t("chooseItem")}</button>${!has || state.trying === i.cls ? `<button data-act="keep">${t("keep")}</button>` : `<button data-act="sell" data-cls="${i.cls}">${t("sell")}</button>`}<button class="link" data-act="open" data-k="details">${t("details")}</button></div>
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
  const sums = [older.sim, sim].map(s => s.totals("me")), heals = sums.some(s => s.heal >= 1);
  [["past", "oldOne", t("beforePatch", patchName(older.patch))], ["arena", "newOne", t("today")]].forEach(([id, name, when], n) => {
    const html = `<b>${t(name)}</b><span>${esc(when)}</span><span>${t("eraDamage", num(sums[n].damage, 0))}${heals ? ", " + t("eraHeal", num(sums[n].heal, 0)) : ""}</span>`, el = $(id).querySelector(".era");
    if (el.dataset.html !== html) el.innerHTML = el.dataset.html = html;
  });
}

// --- the bar: you, what you carry, what you can cast ---
function renderBar() {
  const u = mine(), h = ix.heroes.get(u.hero);
  let n = -1;
  $("bar").innerHTML = `${tile("unit", `data-id="me" title="${esc(heroName(u))}" aria-label="${esc(heroName(u) + ", " + t("level") + " " + u.level)}"`, pic(h.icon, "") + `<span class="n">${u.level}</span>`, "face")}
    <div class="group items">${u.items.map(c => {
      const i = ix.items.get(c), a = i.imbue && abilityOf(u, u.imbue[c] ?? 0), key = itemRules(i)?.active && ++n < 4 ? "ZXCV"[n] : "";
      return tile("item", `data-cls="${c}" title="${esc(pick(i.name))}"${key ? ` data-key="${key.toLowerCase()}"` : ""}${itemRules(i)?.active ? " data-active" : ""}`, `${pic(i.img, "")}${key ? `<kbd>${key}</kbd>` : ""}${a ? pic(a.img, "badge") : ""}<span class="cd"></span>`, `${i.slot}${c === state.item ? " on" : ""}${c === state.trying ? " try" : ""}`);
    }).join("")}${tile("shop", `title="${t("addItem")}" aria-label="${t("addItem")}"`, "+", "plus")}</div>
    <div class="group">${h.abilities.map((c, i) => { const im = u.items.find(x => ix.items.get(x).imbue && (u.imbue[x] ?? 0) === i); return tile("cast", `data-slot="${i}" id="ab${i}" title="${esc(pick(ix.abilities[c].name))}: ${esc(pick(ix.abilities[c].text))}"`, `${pic(ix.abilities[c].img, "")}<kbd>${i + 1}</kbd>${im ? pic(image(im), "badge") : ""}<span class="n"></span><span class="cd"></span>`); }).join("")}</div>`;
}
const setText = (el, s) => { if (el && el.textContent !== s) el.textContent = s; };
const wait = s => s > 0.05 ? num(s, s < 10 ? 1 : 0) : "";
function updateBar() {
  const u = sim.unit("me");
  u.abilities.forEach((a, i) => { const el = $("ab" + i); if (!el) return; setText(el.querySelector(".cd"), a.spec.passive ? "" : wait((a.charges < 1 ? a.ready : a.nextUse) - sim.time)); setText(el.querySelector(".n"), a.max > 1 ? String(a.charges) : ""); el.classList.toggle("locked", u.stops("cast") && !u.has("busy")); });
  document.querySelectorAll("#bar [data-active]").forEach(el => { setText(el.querySelector(".cd"), wait((u.cds[el.dataset.cls] || 0) - sim.time)); el.classList.toggle("locked", u.stops("item")); });
}
function renderTools() {
  const s = SCENARIOS.find(s => s.id === state.scenario);
  $("tools").innerHTML = `<button data-act="open" data-k="scene" aria-expanded="${drawer === "scene"}">${t("scenario")}: <b>${esc(pick(s.name))}</b></button><button data-act="play" id="play"></button><button data-act="restart">${t("restart")}</button>${sound ? `<button data-act="mute" class="icon" aria-pressed="${!state.muted}" aria-label="${t("sound")}" title="${t("sound")} (M)"><svg viewBox="0 0 24 24" aria-hidden="true"><path class="full" d="M4 9.5v5h3.5L12 19V5L7.5 9.5z"/>${state.muted ? `<path d="m16 9.5 5 5m0-5-5 5"/>` : `<path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11"/>`}</svg>${sound.asleep && !state.muted ? `<span>${t("wakeSound")}</span>` : ""}</button>` : ""}<button data-act="share" class="icon" aria-label="${t("share")}" title="${t("shareAbout")}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3A4.5 4.5 0 0 0 13 4.6l-1 1M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"/></svg><span>${t("share")}</span></button><button data-act="open" data-k="more" aria-expanded="${drawer === "more"}">${t("more")}</button>`;
  document.documentElement.lang = language(); document.title = "Deadlock Modkit: " + t("title");
  renderPlay();
}
const renderPlay = () => { setText($("play"), t(running ? "pause" : "play")); $("play").classList.toggle("running", running); };

// --- the program's version, and a newer one ---
let about = null;
function renderNews() {
  const el = $("news");
  el.hidden = !news; if (!news) return;
  if (news === "link") { // the browser did not let the page copy it
    el.innerHTML = `<input readonly value="${esc(WEB + "#" + writeLink(state))}" aria-label="${t("share")}"><button class="link" data-act="later">${t("close")}</button>`;
    return;
  }
  const words = { out: t("newVersion", about?.latest), busy: t("updating"), done: t("updated", about?.latest), linked: t("fromLink") + (linked?.lost ? " " + t("lostItems", linked.lost) : ""), badLink: t("badLink") }[news] ?? news;
  el.innerHTML = `<span class="grow">${esc(words)}</span>${news === "out" ? `<button data-act="update">${t("update")}</button>` : ""}${news === "linked" && own ? `<button data-act="mine">${t("backToMine")}</button>` : ""}${news === "busy" ? "" : `<button class="link" data-act="later">${t("close")}</button>`}`;
}
if (TOKEN) api("about").then(a => { about = a; if (a.latest && !news) news = "out"; renderNews(); renderDrawer(); }).catch(() => {});

// --- the drawer: one thing at a time, over the right side ---
const drawers = {
  scene: { title: () => t("scenario"), body() {
    const faces = us => us.map(u => `<img class="${u.role}" src="${esc(data.assets + ix.heroes.get(u.hero).icon)}" alt="" loading="lazy">`).join("");
    return `<label class="check"><input type="checkbox" data-act="auto"${state.auto ? " checked" : ""}> ${t("autoScene")}</label>
      <div class="scenes">${SCENARIOS.map(s => `<button data-act="scene" data-id="${s.id}" aria-pressed="${s.id === state.scenario}"><span class="faces">${faces(s.units)}</span><b>${esc(pick(s.name))}</b>${s.id === state.scenario ? `<span class="about">${esc(named(pick(s.about)))}</span>` : ""}</button>`).join("")}</div>
      <h3>${t("onField")}</h3>
      <div class="cast">${state.units.map(x => tile("unit", `data-id="${x.id}" title="${esc(unitName(x.id))}"`, pic(ix.heroes.get(x.hero).icon, ""), "face " + x.role)).join("")}</div>
      <div class="row wrap"><button data-act="add" data-role="enemy">${t("addEnemy")}</button><button data-act="add" data-role="ally">${t("addAlly")}</button></div>
      <label class="check"><input type="checkbox" data-act="immortal"${state.immortal ? " checked" : ""}> ${t("immortal")}</label>`;
  } },
  unit: { title: () => unitName(state.selected), body: unitBody },
  details: { title: () => t("details"), body: detailsBody },
  more: { title: () => t("more"), body() {
    return `<nav class="menu"><button data-act="open" data-k="compare"><b>${t("tabCompare")}</b><span>${t("compareAbout")}</span></button><button data-act="open" data-k="stats"><b>${t("tabStats")}</b><span>${t("statsAbout")}</span></button><button data-act="open" data-k="log"><b>${t("tabLog")}</b><span>${t("logAbout")}</span></button>${game ? `<a href="/?t=${encodeURIComponent(TOKEN)}"><b>${t("studio")}</b></a>` : ""}</nav>
      ${field(t("speed"), `<div class="pips">${[0.25, 0.5, 1, 2].map(v => `<button data-act="speed" data-v="${v}" aria-pressed="${v === state.speed}">${num(v)}×</button>`).join("")}</div>`)}
      ${sound ? field(t("sound"), slider("volume", 0, 1, 0.05, state.muted ? 0 : state.volume, t("sound")), Math.round((state.muted ? 0 : state.volume) * 100) + "%") : ""}
      ${field(t("lang"), `<div class="pips">${[["tr", "Türkçe"], ["en", "English"]].map(([k, n]) => `<button data-act="lang" data-v="${k}" lang="${k}" aria-pressed="${k === language()}">${n}</button>`).join("")}</div>`)}
      <h3>${t("keysTitle")}</h3><dl class="keys">${[["1–4", "abilities"], ["Z X C V", "keyItems"], ["B", "shop"], ["R", "fire"], ["Q", "lightM"], ["E", "heavyM"], ["F", "parry"], [t("space"), "dash"], ["W A S D", "move"], ["P", "pause"], ["M", "mute"]].map(([k, n]) => `<dt><kbd>${k}</kbd></dt><dd>${t(n)}</dd>`).join("")}</dl>
      <p class="dim">${esc(sourceNote())} ${t("schematic")}</p>
      <button data-act="reset">${t("reset")}</button>
      <p class="app"><img src="icon.svg" width="28" height="28" alt=""> ${TOKEN ? "Deadlock Modkit " + esc(about?.version ?? "") : `<span><a href="${PROJECT}">Deadlock Modkit</a> <span class="dim">${t("getApp")}</span></span>`}</p>`;
  } },
  compare: { title: () => t("tabCompare"), back: "more", body: compareBody }, stats: { title: () => t("statsOf", unitName(state.selected)), back: "more", body: statsBody }, log: { title: () => t("tabLog"), back: "more", body: logBody },
};
const sourceNote = () => { const from = view && view.sources(); return [no3d || (from?.has("figure") ? "" : t(from?.has("game") ? "modelsGame" : "modelsWeb")), view?.stuck() && t("noClips", view.stuck()), game && game.values ? t("valuesGame", game.build, game.values) : t("valuesData", data.clientVersion)].filter(Boolean).join(". ") + "."; };
function renderDrawer() {
  const el = $("drawer"), d = drawers[drawer], on = !!d;
  if (el.classList.toggle("open", on), el.inert = !on, view?.inset(insets()), older && pastView?.inset(pastInsets()), !on) return;
  const at = el.scrollTop, key = drawer + (drawer === "unit" ? state.selected : ""), same = el.dataset.key === key;
  el.innerHTML = `<header>${d.back ? `<button class="link" data-act="open" data-k="${d.back}">${t("back")}</button>` : ""}<h2>${esc(d.title())}</h2><button data-act="close">${t("close")}</button></header>${d.body()}`;
  el.dataset.key = key; el.scrollTop = same ? at : 0;
}
// With two arenas the page itself makes room for the drawer, and the card lies on the past one.
const insets = () => innerWidth <= 820 ? { left: 0, right: 0, bottom: 0 } : older ? { left: 0, right: 0, bottom: 90 } : { left: 400, right: drawer ? 400 : 0, bottom: 90 };
const pastInsets = () => innerWidth <= 820 ? insets() : { left: 400, right: 0, bottom: 90 };

const opened = new Set(["does"]); // the sections of a character that stand open
const part = (k, title, inner) => `<details data-k="${k}"${opened.has(k) ? " open" : ""}><summary>${title}</summary>${inner}</details>`;
function unitBody() {
  const u = selected(), me = mine(), h = ix.heroes.get(u.hero), row = data.levels[u.level - 1], o = u.order, foes = state.units.filter(x => (x.role === "enemy") !== (u.role === "enemy"));
  const does = (img, name, now, loop, on) => `<div class="does">${img}<span class="grow">${esc(name)}</span>${now ? `<button data-act="${now[0]}" data-slot="${now[1] ?? ""}">${t("once")}</button>` : ""}<button data-act="loop" data-k="${loop}" aria-pressed="${!!on}">${t("always")}</button></div>`;
  return `<div class="who ${u.role}">${pic(h.icon, "")}<div class="grow"><span class="dim">${t(u.role)}</span><select data-act="hero" aria-label="${t("hero")}">${heroes.sort((a, b) => pick(a.name).localeCompare(pick(b.name))).map(x => option(x.cls, pick(x.name), u.hero)).join("")}</select></div></div>
    ${field(t("level"), slider("level", 1, data.levels.length, 1, u.level, t("level")), u.level)}
    ${u !== me ? field(t("distance"), slider("distance", 1.5, 60, 0.5, distance(u, me), t("distance")), num(distance(u, me), 1) + " m") : ""}
    ${part("does", t(u === me ? "ordersMe" : "orders"), `${does("", t("shoot"), null, "shoot", o.shoot)}${h.abilities.map((c, i) => does(pic(ix.abilities[c].img), pick(ix.abilities[c].name), ["cast", i], "cast" + i, o.cast[i])).join("")}${does("", t("heavyM"), ["heavym"], "heavy", o.melee === "heavy")}`)}
    ${part("items", `${t("items")} <span class="dim">${u.items.length ? t("cost", num(price(u), 0)) : t("none")}</span>`, `<div class="carry">${u.items.map(c => tile("sell", `data-cls="${c}" title="${esc(t("sell") + ": " + pick(ix.items.get(c).name))}"`, pic(image(c), "") + `<span class="x">×</span>`, ix.items.get(c).slot)).join("")}${tile("shop", `data-for="${u.id}" title="${t("addItem")}" aria-label="${t("addItem")}"`, "+", "plus")}</div>
      ${u.items.filter(c => ix.items.get(c).imbue).map(c => field(pick(ix.items.get(c).name), `<select data-act="imbue" data-cls="${c}" aria-label="${t("imbueOn")}">${h.abilities.map((a, i) => !imbuable(data, ix.items.get(c), u.hero, i) ? "" : option(i, pick(ix.abilities[a].name), u.imbue[c] ?? 0)).join("")}</select>`)).join("")}
      ${u.items.some(c => itemRules(ix.items.get(c))?.active) ? does("", t("autoItems"), null, "use", o.use) : ""}
      <div class="row wrap">${u.items.length ? `<button data-act="clear">${t("clearItems")}</button>` : ""}${state.units.length > 1 ? `<select data-act="copy" aria-label="${t("copyFrom")}">${option("", t("copyFrom"), "")}${state.units.filter(x => x !== u).map(x => option(x.id, unitName(x.id), "")).join("")}</select>` : ""}</div>`)}
    ${part("tiers", t("tier"), `${h.abilities.map((c, i) => `<div class="does">${pic(ix.abilities[c].img)}<span class="grow">${esc(pick(ix.abilities[c].name))}</span><div class="pips">${[0, 1, 2, 3].map(n => `<button data-act="tier" data-slot="${i}" data-n="${n}" aria-pressed="${u.tiers[i] === n}" title="${esc(n ? pick(ix.abilities[c].tiers[n - 1]) : "")}">${n}</button>`).join("")}</div></div>`).join("")}<p class="dim">${t("levelInfo", num(row[0], 0), row[1], row[2])}</p>`)}
    ${part("fine", t("fine"), `${field(t("startHealth"), slider("hpPct", 0.05, 1, 0.05, u.hpPct, t("startHealth")), Math.round(u.hpPct * 100) + "%")}
      ${field(t("headshots"), slider("headshots", 0, 1, 0.05, o.headshots, t("headshots")), Math.round(o.headshots * 100) + "%")}
      ${field(t("accuracy"), slider("accuracy", 0, 1, 0.05, o.accuracy, t("accuracy")), Math.round(o.accuracy * 100) + "%")}
      ${field(t("move"), `<select data-act="move" aria-label="${t("move")}">${["hold", "approach", "retreat"].map(v => option(v, t(v), o.move)).join("")}</select>`)}
      ${field(t("target"), `<select data-act="target" aria-label="${t("target")}">${option("", t("nearest"), o.target || "")}${foes.map(x => option(x.id, unitName(x.id), o.target || "")).join("")}</select>`)}
      ${does("", t("lightM"), ["lightm"], "light", o.melee === "light")}${does("", t("parry"), ["parry"], "parry", o.parry)}${does("", t("dash"), ["dash"], "dash", o.dash)}`)}
    <div class="row wrap"><button data-act="pov" data-id="${u.id}" aria-pressed="${state.pov === u.id}">${t("eyes")}</button><button data-act="open" data-k="stats">${t("tabStats")}</button>${u !== me ? `<button data-act="remove">${t("remove")}</button>` : ""}</div>`;
}

function detailsBody() {
  const i = state.item && ix.items.get(state.item); if (!i) return "";
  const u = mine(), def = itemRules(i), build = buildOf(u), diff = statDiff(data, build, i.cls), S = sim.unit("me").S, f = factsOf(build, i.cls);
  const into = data.items.filter(x => x.from?.includes(i.cls)), link = c => `<button data-act="item" data-cls="${c}" class="withpic">${pic(image(c))}${esc(sourceName(c))}</button>`;
  return `<div class="tip ${i.slot}">${pic(i.img, "")}<div><h3>${esc(pick(i.name))}</h3>${language() === "tr" && i.name[0] !== i.name[1] ? `<span class="dim">${esc(i.name[0])}</span>` : ""}</div></div>
    ${def?.missing ? `<p class="warn"><b>${t("statePart")}.</b> ${esc(pick(def.missing))}</p>` : itemState(i) === "stats" ? `<p class="warn">${t("stateStats")}</p>` : ""}${def?.guess ? `<p class="warn"><b>${t("guess")}.</b> ${esc(pick(def.guess))}</p>` : ""}
    ${i.text.map(([kind, en, tr, props]) => `<section>${kind !== "innate" ? `<h3>${t(kind)}</h3>` : ""}${en ? `<p>${esc(pick([en, tr]))}</p>` : ""}<div class="props">${props.map(n => i.props[n] ? propLine(i.props[n], S) : "").join("")}</div></section>`).join("")}
    ${def?.charges && !f.me.some(x => x.kind === "charges") ? `<p class="dim">${esc(t("chargedOnly", heroName(u)))}</p>` : ""}
    ${i.imbue ? `<p class="dim">${t("imbueLook")}</p>` : ""}
    ${diff.length ? `<section><h3>${esc(t("changesYou", heroName(u), u.level))}</h3>${diffTable(diff, r => esc(statName(r.stat)), (r, v) => statValue(r.stat, v))}<p class="dim">${t("withInvestment")}</p></section>` : ""}
    ${i.from?.length ? `<section><h3>${t("builds")}</h3><div class="row wrap">${i.from.map(link).join("")}</div></section>` : ""}${into.length ? `<section><h3>${t("buildsInto")}</h3><div class="row wrap">${into.map(x => link(x.cls)).join("")}</div></section>` : ""}`;
}

// --- comparing ---
const MEASURES = [["dps", "mDps", 1], ["heal", "mHeal", 1], ["taken", "mTaken", -1], ["foes", "mFoes", -1], ["kill", "mKill", -1], ["death", "mDeath", 1]];
const measure = (k, v, s = state.seconds) => (k === "kill" || k === "death") ? (v >= s - 0.01 ? k === "kill" ? t("never", s) : secs(s) + "+" : secs(v)) : num(v, older ? undefined : 0);
function compareBody() {
  const i = state.item && ix.items.get(state.item), sorts = { dps: "mDps", heal: "mHeal", taken: "mTaken", death: "mDeath", kill: "mKill" };
  return `${i ? `<p>${esc(t("compareInfo", pick(i.name), state.seconds))}</p>${compared ? `<table><thead><tr><th></th><th>${t("without")}</th><th>${t("with")}</th></tr></thead><tbody>${MEASURES.map(([k, name, way]) => { const a = compared.a[k], b = compared.b[k], d = (b - a) * way; return `<tr><td>${t(name)}</td><td class="dim">${measure(k, a)}</td><td class="${Math.abs(b - a) < Math.max(0.5, Math.abs(a) * 0.005) ? "" : d > 0 ? "ok" : "bad"}">${measure(k, b)}</td></tr>`; }).join("")}</tbody></table>` : `<p class="dim">…</p>`}` : ""}
    ${field(t("seconds"), slider("seconds", 5, 40, 5, state.seconds, t("seconds")), state.seconds)}
    <section><h3>${t("rank")}</h3><p class="dim">${t("rankAbout")}</p>${field(t("sortBy"), `<select data-act="sort" aria-label="${t("sortBy")}">${Object.entries(sorts).map(([k, n]) => option(k, t(n), state.sort)).join("")}</select>`)}
    ${field(t("maxCost"), `<select data-act="most" aria-label="${t("maxCost")}">${[800, 1600, 3200, 6400, 9999].map(v => option(v, v === 9999 ? t("anyCost") : t("cost", num(v, 0)), state.most)).join("")}</select>`)}
    <button class="main" data-act="rank">${ranks && !ranks.done ? t("stop") : t("rankGo")}</button></section><div id="ranks">${rankTable()}</div>`;
}
function rankTable() {
  if (!ranks) return "";
  const k = state.sort, unit = v => (v > 0 ? "+" : "") + (k === "death" || k === "kill" ? secs(v) : num(v, 1));
  const rows = [...ranks.rows].sort((a, b) => b[k] - a[k]).slice(0, 40);
  return `${ranks.done ? "" : `<p class="dim">${t("ranking", ranks.rows.length, ranks.n || "…")}</p>`}<table><tbody>${rows.map(r => `<tr class="pick" data-act="item" data-cls="${r.item.cls}"><td>${pic(r.item.img, "")}${esc(pick(r.item.name))}${r.item.imbue ? ` <span class="dim">→ ${r.now.slot + 1}</span>` : ""}</td><td class="dim">${r.item.cost < 9999 ? num(r.item.cost, 0) : ""}</td><td class="${r[k] > 0.5 ? "ok" : r[k] < -0.5 ? "bad" : "dim"}">${unit(r[k])}</td></tr>`).join("")}</tbody></table>`;
}
function compare() { // the numbers come a moment after the drawer
  if (!state.item) return;
  const now = job, setup = structuredClone(state), cls = state.item, seeds = [7, 21, 42];
  setTimeout(() => {
    if (now !== job || drawer !== "compare" || compared) return;
    compared = { a: score(data, withoutItem(setup, "me", cls), "me", state.seconds, seeds), b: score(data, withItem(setup, "me", cls, state.imbueSlot), "me", state.seconds, seeds) };
    renderDrawer();
  }, 30);
}
function rank() {
  if (ranks && !ranks.done) { ranks.done = true; job++; renderDrawer(); return; }
  const mine = ++job, run = ranking(data, structuredClone(state), "me", state.seconds, i => state.most === 9999 ? i.cost < 9999 : i.cost <= state.most);
  ranks = { rows: [], n: 0, done: false }; renderDrawer();
  const more = () => {
    if (mine !== job) return;
    const until = performance.now() + 40;
    while (performance.now() < until) { const r = run.next(); if (r.done) { ranks.done = true; break; } ranks.rows.push(r.value); ranks.n = r.value.n; }
    if (ranks.done) renderDrawer(); else { if (drawer === "compare" && $("ranks")) $("ranks").innerHTML = rankTable(); setTimeout(more, 10); }
  };
  more();
}

// --- stats and log ---
function statsBody() {
  const u = sim.unit(state.selected), src = u.sources || {}, twin = { healIn: "healCut", regenIn: "regenCut", dmgOut: "dmgCut", spiritOut: "spiritCut" }, tot = sim.totals(u.id), by = Object.entries(sim.dealt[u.id] || {}).map(([k, r]) => [k, r.bullet + r.spirit + r.melee + r.pure, r.heal]).sort((a, b) => b[1] + b[2] - a[1] - a[2]);
  const list = [...new Set([...SHOWN, "slow", "bshred", "sshred", "evasion"])].filter(k => u.S[k] !== undefined && (Math.abs(u.S[k]) > 1e-6 || ["hp", "sp", "wp"].includes(k)));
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

// --- the shop: one section at a time ---
let find = "", shopFor = "me";
function renderShop() {
  const u = who(shopFor) || mine(), lower = s => (s || "").toLocaleLowerCase(language()), q = lower(find.trim()), box = $("shop");
  const lately = u === mine() && !q && state.shelf === "changed", shelves = ["weapon", "vitality", "spirit", ...(u === mine() && before.size ? ["changed"] : [])];
  const list = data.items.filter(i => q ? [...i.name, ...i.text.flatMap(x => [x[1], x[2]])].some(s => lower(s).includes(q)) : i.slot === state.shelf);
  const first = i => i.name.some(n => lower(n).includes(q)) ? 0 : 1; // names before descriptions
  if (!box.querySelector("header")) box.innerHTML = `<header><div class="sides shelves" role="tablist"></div><input type="search" id="find" placeholder="${t("search")}" aria-label="${t("search")}"><button data-act="closeshop">${t("close")}</button></header><div class="shelf"></div>`;
  box.dataset.slot = state.shelf === "changed" ? document.body.dataset.slot : state.shelf;
  box.querySelector(".shelves").innerHTML = shelves.map(k => `<button role="tab" data-act="shelf" data-k="${k}" aria-selected="${!q && k === state.shelf}">${t(k === "changed" ? "changedShelf" : k)}</button>`).join("");
  const goods = (l, patch) => `<div class="goods">${l.map(i => `<button class="good ${i.slot}" data-act="good" data-cls="${i.cls}"${patch ? ` data-n="${pastOf(i.cls).findIndex(o => o.patch === patch)}"` : ""} aria-pressed="${u.items.includes(i.cls)}">${pic(i.img, "")}<span>${esc(pick(i.name))}</span></button>`).join("")}</div>`;
  const byName = (a, b) => pick(a.name).localeCompare(pick(b.name)), costs = [...new Set(list.map(i => i.cost))].sort((a, b) => a - b);
  box.querySelector(".shelf").innerHTML = (u !== mine() ? `<p>${esc(t("shopFor", unitName(u.id)))}</p>` : "") + (lately ? notes.patches.map(p => [p, data.items.filter(i => pastOf(i.cls).some(o => o.patch === p))]).filter(([, l]) => l.length).map(([p, l]) => `<h3>${esc(patchTitle(p))}</h3>${goods(l, p)}`).join("") : !list.length ? `<p>${esc(t("notFound", find))}</p>` : q ? goods(list.sort((a, b) => first(a) - first(b) || byName(a, b))) : costs.map(c => `<h3>${c < 9999 ? t("cost", num(c, 0)) : t("brawl")}</h3>${goods(list.filter(i => i.cost === c).sort(byName))}`).join(""));
}

// --- names, health and effects over the units ---
function updatePlates(box, view, sim) {
  const viewer = state.pov && sim.unit(state.pov), key = state.units.map(u => u.id + u.hero).join() + language();
  if (box.childElementCount !== sim.units.length || box.dataset.for !== key) {
    box.innerHTML = sim.units.map(u => `<div class="plate ${u.role}"><span class="state"></span><button data-act="unit" data-id="${u.id}">${esc(unitName(u.id))}</button><div class="hp"><i></i><b></b></div><div class="fx"></div></div>`).join("");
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
  const viewer = state.pov && sim.unit(state.pov), rows = [];
  let veil = "";
  if (viewer) {
    for (const e of viewer.effects) if (e.status && !e.held && !rows.some(r => r[2] === e.status) && STATES[e.status] && pick(STATES[e.status][1])) { rows.push(["big", `${pick(STATES[e.status][0])}: ${pick(STATES[e.status][1])}`, e.status]); veil ||= VEIL[e.status] || ""; }
    const gone = sim.units.filter(u => u.alive && sim.hidden(u, viewer)), dim = sim.units.filter(u => u.alive && u.team !== viewer.team && u.has("stealth") && !sim.hidden(u, viewer));
    if (gone.length) rows.push(["", t("cannotSee", unitName(viewer.id), gone.map(u => unitName(u.id)).join(", "))]);
    if (dim.length) rows.push(["", t("seesOutline", unitName(viewer.id), dim.map(u => unitName(u.id)).join(", "))]);
  }
  $("veil").style.setProperty("--veil", veil || "#0000");
  const key = JSON.stringify([rows, state.pov, state.units.map(u => u.id + u.hero), language(), no3d]);
  if (key === noteKey) return; noteKey = key;
  $("notes").innerHTML = `${viewer ? `<div class="eyes">${esc(t("through", unitName(viewer.id)))}<button class="link" data-act="pov" data-id="">${t("arena")}</button></div>` : ""}${rows.map(([c, s]) => `<div class="${c}">${esc(s)}</div>`).join("")}${no3d ? `<div>${esc(no3d)}</div>` : ""}`;
}
function renderAll() { renderTools(); renderNews(); renderCard(); renderBar(); renderDrawer(); if ($("shop").open) renderShop(); }

// --- acting ---
let whyUntil = 0;
function told(why) { if (why) { setText($("why"), t("why_" + why)); whyUntil = performance.now() + 1500; } }
function act(name, arg, id = "me") { if (older) perform(older.sim, () => {}, name, arg, id); perform(sim, told, name, arg, id); }
function perform(sim, told, name, arg, id) {
  const u = sim.unit(id), foe = u && sim.targetOf(u); if (!u?.alive) return;
  if (name === "cast") told(sim.cast(u, arg, u.abilities[arg].spec.on === "ally" ? sim.alliesOf(u).find(o => o !== u) || u : foe));
  else if (name === "use") told(sim.use(u, arg, itemRules(ix.items.get(arg)).on === "ally" ? sim.alliesOf(u).filter(o => o !== u).sort((a, b) => a.hp / a.S.hp - b.hp / b.S.hp)[0] || u : foe));
  else if (name === "lightm" || name === "heavym") told(sim.melee(u, name === "heavym", foe)); else if (name === "parry") told(sim.parry(u)); else if (name === "dash") told(sim.dash(u));
}
// order changes what a unit keeps doing, in the running fight too.
function order(key, value, u = selected()) { u.order[key] = value; for (const s of [sim, older?.sim]) if (s) s.unit(u.id).order[key] = value; if (u !== mine()) state.auto = false; save(); renderDrawer(); }
const actor = el => el?.closest("#drawer") ? state.selected : "me";
const refocus = () => { for (const v of views()) v.frame(sim.units, faced()); };
const aim = () => { for (const v of views()) v.pov = state.pov; if (!state.pov) refocus(); };

// loud sets the sound as the state has it, and fetches the sounds a silent page skipped.
function loud() { sound?.set(state.muted ? 0 : state.volume); if (!state.muted) sound?.prepare(cast()); save(); }

const clicks = {
  play() { running = !running; renderPlay(); }, restart() { running = true; rebuild(); },
  reset() { state = { ...fresh(), lang: state.lang, volume: state.volume, muted: state.muted }; drawer = ""; choose(state.item); },
  mute(d, el) { if (el && sound.asleep && !state.muted) return; state.muted = !state.muted; if (!state.muted && !state.volume) state.volume = 0.6; loud(); renderTools(); renderDrawer(); },
  lang(d) { state.lang = d.v; setLanguage(d.v); $("shop").innerHTML = ""; save(); renderAll(); }, speed(d) { state.speed = +d.v; save(); renderDrawer(); },
  open(d) { const again = drawer === d.k && !d.k.startsWith("details"); if (d.k === "stats" && drawer !== "unit") state.selected = "me"; drawer = again ? "" : d.k; if (drawer === "compare") compare(); renderTools(); renderDrawer(); if (drawer) $("drawer").querySelector("header button:last-child").focus({ preventScroll: true }); },
  async share() { try { await navigator.clipboard.writeText(WEB + "#" + writeLink(state)); setText($("why"), t("copied")); whyUntil = performance.now() + 2500; } catch { news = "link"; renderNews(); $("news").firstChild.select(); } },
  mine() { const { lang, speed, volume, muted } = state; state = { ...own, lang, speed, volume, muted }; own = null; news = ""; drawer = ""; rebuild(true); renderNews(); },
  async update() { news = "busy"; renderNews(); try { await api("selfupdate"); news = "done"; } catch (e) { news = e.message; } renderNews(); }, later() { news = ""; renderNews(); },
  close() { drawer = ""; state.selected = "me"; renderTools(); renderDrawer(); },
  unit(d) { const again = drawer === "unit" && state.selected === d.id; state.selected = again ? "me" : d.id; drawer = again ? "" : "unit"; save(); renderTools(); renderDrawer(); },
  scene(d) { state.auto = false; scenario(d.id); if (state.pov === null && state.face === "sees") state.face = "enemy"; running = true; rebuild(true); },
  add(d) { change(() => { const n = state.units.filter(u => u.role === d.role).length; let k = 1; while (who((d.role === "ally" ? "a" : "e") + k)) k++; const u = person((d.role === "ally" ? "a" : "e") + k, d.role, d.role === "ally" ? "hero_dynamo" : "hero_atlas", { level: mine().level, x: d.role === "ally" ? -1 : 9, y: (n % 2 ? 1 : -1) * (2.5 + n * 1.2) }); state.units.push(u); state.selected = u.id; drawer = "unit"; }); refocus(); },
  remove() { const id = state.selected; state.auto = false; state.units = state.units.filter(u => u.id !== id); for (const u of state.units) if (u.order.target === id) u.order.target = null; if (state.pov === id) look("me"); state.selected = "me"; drawer = "scene"; rebuild(true); },
  item(d, el) { if (el.dataset.active !== undefined && d.cls === state.item && el.closest("#bar")) act("use", d.cls); else choose(d.cls); },
  good(d) { if (shopFor === "me") { $("shop").close(); choose(d.cls, d.n ? +d.n : null); } else { const u = who(shopFor); if (u.items.includes(d.cls)) take(u, d.cls); else put(u, d.cls, 0); state.auto = false; rebuild(); } },
  versus(d) { drawer = ""; choose(state.item, d.n ? +d.n : null); },
  keep() { if (!mine().items.includes(state.item)) put(mine(), state.item, state.imbueSlot); state.trying = null; rebuild(); },
  sell(d, el) { const u = who(actor(el)); if (u !== mine()) state.auto = false; take(u, d.cls); rebuild(); }, clear() { change(() => { for (const c of [...selected().items]) take(selected(), c); }); },
  shop(d) { shopFor = d.for || "me"; find = ""; $("shop").innerHTML = ""; renderShop(); $("shop").showModal(); $("shop").querySelector(".shelf").scrollTop = 0; if (matchMedia("(hover: hover)").matches) $("find").focus(); }, closeshop() { $("shop").close(); },
  shelf(d) { state.shelf = d.k; find = $("find").value = ""; save(); renderShop(); $("shop").querySelector(".shelf").scrollTop = 0; },
  tier(d) { change(() => { selected().tiers[+d.slot] = +d.n; }); }, slot(d) { state.imbueSlot = +d.slot; const u = mine(); if (u.items.includes(state.item)) u.imbue[state.item] = +d.slot; if (state.auto) u.order.cast = [0, 1, 2, 3].map(n => n === +d.slot); rebuild(); },
  loop(d) { const o = selected().order, k = d.k; if (k.startsWith("cast")) order("cast", o.cast.map((v, n) => n === +k[4] ? !v : v)); else if (k === "heavy" || k === "light") order("melee", o.melee === k ? "" : k); else order(k, !o[k]); },
  face(d) { look(d.k); save(); aim(); renderCard(); }, logkind(d) { state.log = d.k; renderDrawer(); }, rank,
  pov(d) { state.pov = d.id && d.id !== state.pov ? d.id : null; if (!state.pov && state.face === "sees") state.face = "enemy"; aim(); save(); renderCard(); renderDrawer(); }, cast(d, el) { act("cast", +d.slot, actor(el)); },
};
for (const k of ["lightm", "heavym", "parry", "dash"]) clicks[k] = (d, el) => act(k, null, actor(el));
document.addEventListener("click", e => { const el = e.target.closest("[data-act]"); if (el && !["SELECT", "INPUT"].includes(el.tagName)) { clicks[el.dataset.act]?.(el.dataset, el); if (el.closest("#bar")) el.blur(); } else if (e.target === $("shop")) $("shop").close(); });
document.addEventListener("toggle", e => { const k = e.target.dataset?.k; if (k && e.target.tagName === "DETAILS") opened[e.target.open ? "add" : "delete"](k); }, true);
const changes = {
  auto: (v, el) => { state.auto = el.checked; if (state.auto && state.item) { choose(state.item); drawer = "scene"; renderTools(); renderDrawer(); } else save(); },
  hero: v => change(() => { selected().hero = v; }), copy: v => v && change(() => { const u = selected(), o = who(v); u.items = [...o.items]; u.imbue = { ...o.imbue }; }),
  level: v => change(() => { selected().level = +v; }), hpPct: v => change(() => { selected().hpPct = +v; }), immortal: (v, el) => change(() => { state.immortal = el.checked; }),
  distance: v => { change(() => { const u = selected(), me = mine(), far = distance(u, me) || 1, x = far > 0.1 ? (u.x - me.x) / far : 1, y = far > 0.1 ? (u.y - me.y) / far : 0; u.x = me.x + x * v; u.y = me.y + y * v; }); if (!state.pov) refocus(); },
  imbue: (v, el) => change(() => { selected().imbue[el.dataset.cls] = +v; }), headshots: v => order("headshots", +v), accuracy: v => order("accuracy", +v), move: v => order("move", v), target: v => order("target", v || null),
  volume: v => { state.volume = +v; state.muted = !+v; loud(); renderTools(); },
  seconds: v => { state.seconds = +v; compared = null; ranks = null; job++; compare(); if (older) rebuild(); renderDrawer(); }, sort: v => { state.sort = v; renderDrawer(); }, most: v => { state.most = +v; ranks = null; job++; renderDrawer(); },
};
document.addEventListener("change", e => {
  const el = e.target, d = el.dataset;
  changes[d.act]?.(el.value, el);
  const again = d.act && el.tagName !== "SELECT" && document.querySelector(`[data-act="${d.act}"]`); if (again && again !== el) again.focus({ preventScroll: true });
});
document.addEventListener("input", e => {
  if (e.target.id === "find") { find = e.target.value; renderShop(); return; }
  const out = e.target.type === "range" && e.target.parentElement.querySelector("output"), v = +e.target.value, a = e.target.dataset.act;
  if (a === "volume") sound?.set(v);
  if (out) out.textContent = ["hpPct", "headshots", "accuracy", "volume"].includes(a) ? Math.round(v * 100) + "%" : a === "distance" ? num(v, 1) + " m" : v;
});
const held = new Set();
addEventListener("keydown", e => {
  if (e.ctrlKey || e.metaKey || e.altKey || $("shop").open || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== "checkbox") return;
  const k = e.key.toLowerCase(), button = e.target.closest?.("button, summary, a");
  if (k.length === 1 && "wasd".includes(k)) { held.add(k); return; }
  if (e.repeat) return;
  const acts = { q: "lightm", e: "heavym", f: "parry", " ": "dash" }, use = document.querySelector(`#bar [data-key="${CSS.escape(k)}"]`);
  if (k.length === 1 && k >= "1" && k <= "4") act("cast", +k - 1);
  else if (k === " " && button) return;
  else if (acts[k]) { e.preventDefault(); act(acts[k]); } else if (k === "r") order("shoot", !mine().order.shoot, mine()); else if (k === "p") clicks.play(); else if (k === "m" && sound) clicks.mute(); else if (k === "b") { e.preventDefault(); clicks.shop({}); } else if (k === "escape" && drawer) clicks.close(); else if (k === "escape" && older) clicks.versus({}); else if (use) act("use", use.dataset.cls);
});
addEventListener("keyup", e => held.delete(e.key.toLowerCase())); addEventListener("blur", () => held.clear());
function walk(dt) {
  if (!held.size) return;
  const [fx, fy] = view ? view.ahead() : [1, 0], f = held.has("w") - held.has("s"), r = held.has("d") - held.has("a"), x = fx * f - fy * r, y = fy * f + fx * r, n = Math.hypot(x, y);
  if (n) for (const s of [sim, older?.sim]) { const u = s?.unit("me"); if (u?.alive && !u.stops("move")) { u.x += x / n * u.S.speed * dt; u.y += y / n * u.S.speed * dt; } }
}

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
function frame(now) {
  requestAnimationFrame(frame);
  const real = Math.min(0.1, (now - last) / 1000), dt = real * state.speed; last = now;
  if (running) { left += dt; while (left >= TICK) { left -= TICK; walk(TICK); sim.step(); older?.sim.step(); } }
  if (older) for (const e of older.sim.events.splice(0)) pastView?.event(e, older.sim);
  for (const e of sim.events.splice(0)) { view?.event(e, sim); sound?.mixer.event(e, sim); if (e.type !== "shot" && !e.quiet) log.push(e); }
  if (log.length > 3000) log.splice(0, 1500);
  if (older && pastView && !state.pov && lead?.held) (lead === view ? pastView : view).match(lead); // one camera for both
  view?.draw(sim, dt, running); if (older) pastView?.draw(older.sim, dt, running);
  updatePlates($("arena").querySelector(".plates"), view, sim); if (older) updatePlates($("past").querySelector(".plates"), pastView, older.sim);
  if (now - slowAt > 100) {
    slowAt = now; updateBar(); updateNotes(); updateEras();
    if (now > whyUntil) setText($("why"), "");
    if (running && (drawer === "stats" || drawer === "log") && (frame.n = (frame.n || 0) + 1) % 4 === 0 && !$("drawer").matches(":active")) renderDrawer();
  }
}
try { sound = new Sound(book, { game, assets: data.assets, volume: state.muted ? 0 : state.volume }); sound.context.onstatechange = renderTools; } catch (e) { console.warn(e); } // a browser without sound still trains
if (!linked && state.units.length === 1 && state.item) choose(state.item); else rebuild();
requestAnimationFrame(frame);
try {
  await load3D();
  view = new View($("arena"), { assets: data.assets, game, hints: hero => ix.heroes.get(hero).abilities.map(c => [c, ix.abilities[c].name[0], ...(book.sources[c]?.acts || [])]), picture: image, kind: kindOf, color: () => null, floor: () => shade("--floor"), grabbed: v => { lead = v; } });
  view.pov = state.pov; view.focus = state.item; view.inset(insets()); view.reset(sim.units); view.frame(sim.units, faced());
  if (older) rebuild(true);
} catch (e) { console.warn(e); no3d = t("no3d"); view = null; }
window.trainer = { get sim() { return sim; }, get state() { return state; }, get view() { return view; }, get older() { return older; }, get sound() { return sound; }, data }; // for tests and the curious
