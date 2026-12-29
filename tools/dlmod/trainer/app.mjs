// The Item Trainer's page: scenarios, builds, the item pages and the controls around the arena.
// engine.mjs plays the fight, view.mjs draws it, probe.mjs answers "what does this item do".

import { Sim, TICK, distance, imbuable, imbueSlot, index, itemRules, itemState, scaled } from "./engine.mjs";
import { SHOWN, facts, imbueDiff, ranking, score, statDiff, withItem, withoutItem } from "./probe.mjs";
import { SCENARIOS } from "./scenarios.mjs";
import { STATES, STATS, language, num, pick, secs, setLanguage, statName, statValue, t } from "./text.mjs";
import { View, load3D } from "./view.mjs";

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const TOKEN = new URLSearchParams(location.search).get("t") || "";
const SAVED = "dlmod-trainer";

const data = await fetch("data.json").then(r => r.json());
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
    game = { api, heroes: new Set(g.heroes), build: g.build, values: g.build && g.build !== data.clientVersion ? useValues(g.values) : 0 };
  } catch { game = null; }
}
// useValues puts the installed game's own numbers in place of the bundled ones, for a game of
// another build. Most numbers stay the same between builds: when they do not agree, the game's
// file is read wrong or has changed too much, and the bundled numbers are the better ones.
function useValues(values) {
  const change = [];
  let same = 0;
  for (const [cls, props] of Object.entries(values)) {
    const row = ix.items.get(cls) || ix.abilities[cls];
    if (row) for (const [name, v] of Object.entries(props)) if (row.props[name]) { if (Math.abs(row.props[name].v - v) < 1e-3) same++; else change.push([row.props[name], v]); }
  }
  if (same < 500 || change.length > same / 4) return 0;
  for (const [prop, v] of change) prop.v = v;
  return change.length;
}

// --- state ---
const START = { hero: "hero_haze", level: 20, items: ["upgrade_toxic_bullets", "upgrade_rapid_rounds"] };
const person = (id, role, hero, more = {}) => ({ id, role, hero, level: START.level, tiers: [1, 1, 1, 1], items: [], imbue: {}, x: 0, y: 0, hpPct: 1, ...more, order: { shoot: false, headshots: 0.1, accuracy: 1, melee: "", cast: [false, false, false, false], use: false, move: "hold", target: null, parry: false, dash: false, ...(more.order || {}) } });
const fresh = () => ({ scenario: "dummy", immortal: true, units: [person("me", "me", START.hero, { items: [...START.items] })], selected: "me", item: "upgrade_toxic_bullets", imbueSlot: 0, tab: "item", lang: "", speed: 1, pov: null, seconds: 15, sort: "dps", most: 9999, log: "all" });
let state = fresh();
try {
  const old = JSON.parse(localStorage.getItem(SAVED));
  if (old?.units?.[0]?.role === "me" && old.units.every(u => ix.heroes.has(u.hero))) {
    state = { ...state, ...old };
    for (const u of state.units) u.items = u.items.filter(c => ix.items.has(c));
    if (!ix.items.has(state.item)) state.item = null;
  }
} catch { /* nothing saved, or no storage */ }
const save = () => { try { localStorage.setItem(SAVED, JSON.stringify(state)); } catch { /* private window */ } };
setLanguage(state.lang || (navigator.language || "").slice(0, 2));

let sim, view = null, running = true, left = 0, log = [], no3d = "", ranks = null, compared = null, job = 0, seen = new Map();
const who = id => state.units.find(u => u.id === id);
const selected = () => who(state.selected) || state.units[0];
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
  const s = SCENARIOS.find(s => s.id === id) || SCENARIOS[0], me = state.units[0], count = { ally: 0, enemy: 0 };
  Object.assign(me, { x: 0, y: 0, hpPct: 1, order: person("", "me", me.hero, { order: { ...s.order, headshots: me.order.headshots, accuracy: me.order.accuracy } }).order });
  const units = s.units.map(u => person((u.role === "ally" ? "a" : "e") + ++count[u.role], u.role, u.hero, { ...structuredClone(u), level: me.level }));
  for (const u of units) if (u.order.target === "ally") u.order.target = units.find(o => o.role === "ally")?.id || null;
  Object.assign(state, { scenario: s.id, immortal: !!s.immortal, units: [me, ...units], selected: "me", pov: s.view === "enemy" ? "e1" : null });
  rebuild(true);
}
if (state.units.length === 1) { const s = SCENARIOS[0]; state.units.push(...s.units.map((u, i) => person("e" + (i + 1), "enemy", u.hero, structuredClone(u)))); state.units[0].order.shoot = true; }

function rebuild(aim) {
  for (const u of state.units) for (const c of u.items) if (ix.items.get(c).imbue) u.imbue[c] = imbueSlot(data, ix.items.get(c), u.hero, u.imbue[c] ?? 0);
  save();
  sim = new Sim(data, state, { explain: true });
  left = 0; log = []; ranks = null; compared = null; job++;
  if (view) { view.pov = state.pov; view.reset(sim.units); if (aim) view.frame(sim.units); }
  renderAll();
}
const change = run => { run(); rebuild(); };
function put(u, cls, slot = 0) { if (!u.items.includes(cls)) { u.items.push(cls); if (ix.items.get(cls).imbue) u.imbue[cls] ??= slot; } }
function take(u, cls) { u.items = u.items.filter(c => c !== cls); delete u.imbue[cls]; }

// --- small pieces of page ---
const option = (value, label, now) => `<option value="${esc(value)}"${String(value) === String(now) ? " selected" : ""}>${esc(label)}</option>`;
const field = (label, input, out = "") => `<div class="field"><label>${esc(label)}</label>${input}${out ? `<output>${out}</output>` : ""}</div>`;
const slider = (act, min, max, step, value, label) => `<input type="range" data-act="${act}" min="${min}" max="${max}" step="${step}" value="${value}" aria-label="${esc(label)}">`;
const heroes = [...data.heroes];

function renderTop() {
  $("top").innerHTML = `<h1>${t("title")}</h1><span class="dim sub">${esc(t("sub", data.clientVersion))}</span>
    <select data-act="scenario" aria-label="${t("scenario")}">${SCENARIOS.map(s => option(s.id, pick(s.name), state.scenario)).join("")}</select>
    <button data-act="play" id="play"></button><button data-act="restart">${t("restart")}</button>
    <select data-act="speed" aria-label="${t("speed")}">${[0.25, 0.5, 1, 2, 4].map(v => option(v, num(v) + "×", state.speed)).join("")}</select>
    <span class="clock" id="clock"></span><span class="space"></span>
    ${game ? `<a href="/?t=${encodeURIComponent(TOKEN)}">${t("studio")}</a>` : ""}
    <button data-act="reset">${t("reset")}</button>
    <button data-act="lang" lang="${language() === "tr" ? "en" : "tr"}">${language() === "tr" ? "English" : "Türkçe"}</button>`;
  document.documentElement.lang = language(); document.title = "dlmod: " + t("title");
  renderPlay();
}
const renderPlay = () => { $("play").textContent = t(running ? "pause" : "play"); $("play").className = running ? "" : "main"; };

function itemSlots(u) {
  return `<div class="items">${u.items.map(c => {
    const i = ix.items.get(c), a = i.imbue && abilityOf(u, u.imbue[c] ?? 0);
    return `<div class="slot ${i.slot}${c === state.item ? " sel" : ""}"><button style="all:unset;cursor:pointer;display:contents" data-act="item" data-cls="${c}" title="${esc(pick(i.name))}">${pic(i.img, "")}</button>${a ? pic(a.img, "badge") : ""}<button class="off" data-act="sell" data-cls="${c}" aria-label="${esc(t("sell") + ": " + pick(i.name))}">×</button></div>`;
  }).join("")}<button class="slot" data-act="shop" title="${t("addItem")}" aria-label="${t("addItem")}" style="font-size:22px">+</button></div>`;
}
function renderLeft() {
  const s = SCENARIOS.find(s => s.id === state.scenario), u = selected(), me = state.units[0], h = ix.heroes.get(u.hero), row = data.levels[u.level - 1], o = u.order, foes = state.units.filter(x => (x.role === "enemy") !== (u.role === "enemy"));
  const imbues = u.items.filter(c => ix.items.get(c).imbue), scroll = $("left").scrollTop;
  $("left").innerHTML = `<p class="dim">${esc(named(pick(s.about)))}</p>
    <div class="block"><div class="chips">${state.units.map(x => `<button class="chip ${x.role}${x === u ? " on" : ""}" data-act="select" data-id="${x.id}" title="${t(x.role)}">${pic(ix.heroes.get(x.hero).icon, "")}${esc(unitName(x.id))}</button>`).join("")}</div>
      <div class="row wrap"><button data-act="add" data-role="enemy">${t("addEnemy")}</button><button data-act="add" data-role="ally">${t("addAlly")}</button>${u.role !== "me" ? `<button data-act="remove">${t("remove")}</button>` : ""}</div>
      <label class="check"><input type="checkbox" data-act="immortal"${state.immortal ? " checked" : ""}> ${t("immortal")}</label></div>
    <div class="block ${u.role}"><h2 style="color:var(--c)">${esc(t(u.role))}: ${esc(unitName(u.id))}</h2>
      ${field(t("hero"), `<select data-act="hero">${heroes.sort((a, b) => pick(a.name).localeCompare(pick(b.name))).map(x => option(x.cls, pick(x.name), u.hero)).join("")}</select>`)}
      ${field(t("level"), slider("level", 1, data.levels.length, 1, u.level, t("level")), u.level)}
      <p class="dim">${t("levelInfo", num(row[0], 0), row[1], row[2])}</p>
      ${field(t("startHealth"), slider("hpPct", 0.05, 1, 0.05, u.hpPct, t("startHealth")), Math.round(u.hpPct * 100) + "%")}
      ${u.role !== "me" ? field(t("distance"), slider("distance", 1.5, 60, 0.5, distance(u, me), t("distance")), num(distance(u, me), 1) + " m") : ""}</div>
    <div class="block"><h3>${t("items")} <span class="dim">· ${t("itemsInfo", num(price(u), 0))}</span></h3>${itemSlots(u)}
      ${imbues.map(c => field(pick(ix.items.get(c).name), `<select data-act="imbue" data-cls="${c}" aria-label="${t("imbueOn")}">${h.abilities.map((a, i) => !imbuable(data, ix.items.get(c), u.hero, i) ? "" : option(i, `${t("imbuedTo")}: ${pick(ix.abilities[a].name)}`, u.imbue[c] ?? 0)).join("")}</select>`)).join("")}
      <div class="row wrap"><button data-act="shop" class="main">${t("addItem")}</button><button data-act="clear">${t("clearItems")}</button>${state.units.length > 1 ? `<select data-act="copy" class="grow" aria-label="${t("copyFrom")}">${option("", t("copyFrom"), "")}${state.units.filter(x => x !== u).map(x => option(x.id, unitName(x.id), "")).join("")}</select>` : ""}</div></div>
    <div class="block"><h3>${t("abilities")} <span class="dim">· ${t("tier")}</span></h3>${h.abilities.map((c, i) => { const a = ix.abilities[c]; return `<div class="tier">${pic(a.img)}<span class="name" title="${esc(pick(a.text))}">${i + 1}. ${esc(pick(a.name))}</span><span class="pips">${[0, 1, 2, 3].map(n => `<button data-act="tier" data-slot="${i}" data-n="${n}" class="${u.tiers[i] === n ? "on" : ""}" title="${esc(n ? pick(a.tiers[n - 1]) : "")}">${n}</button>`).join("")}</span></div>`; }).join("")}</div>
    <div class="block"><h3>${t("orders")}</h3><div class="checks">
      <label><input type="checkbox" data-order="shoot"${o.shoot ? " checked" : ""}> ${t("shoot")}</label><label><input type="checkbox" data-order="parry"${o.parry ? " checked" : ""}> ${t("parry")}</label>
      <label><input type="checkbox" data-order="use"${o.use ? " checked" : ""}> ${t("autoItems")}</label><label><input type="checkbox" data-order="dash"${o.dash ? " checked" : ""}> ${t("dash")}</label></div>
      <span class="dim">${t("autoCast")}</span><div class="checks">${h.abilities.map((c, i) => `<label><input type="checkbox" data-cast="${i}"${o.cast[i] ? " checked" : ""}> <span class="name">${i + 1}. ${esc(pick(ix.abilities[c].name))}</span></label>`).join("")}</div>
      ${field(t("headshots"), slider("headshots", 0, 1, 0.05, o.headshots, t("headshots")), Math.round(o.headshots * 100) + "%")}
      ${field(t("accuracy"), slider("accuracy", 0, 1, 0.05, o.accuracy, t("accuracy")), Math.round(o.accuracy * 100) + "%")}
      ${field(t("melee"), `<select data-act="melee">${["", "light", "heavy"].map(v => option(v, t(v || "none"), o.melee)).join("")}</select>`)}
      ${field(t("move"), `<select data-act="move">${["hold", "approach", "retreat"].map(v => option(v, t(v), o.move)).join("")}</select>`)}
      ${field(t("target"), `<select data-act="target">${option("", t("nearest"), o.target || "")}${foes.map(x => option(x.id, unitName(x.id), o.target || "")).join("")}</select>`)}</div>`;
  $("left").scrollTop = scroll;
}

// --- the item page ---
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

function itemPage() {
  if (!state.item) return `<p>${t("pickItem")}</p><button class="main" data-act="shop">${t("shop")}</button>`;
  const u = selected(), i = ix.items.get(state.item), def = itemRules(i), how = itemState(i), build = buildOf(u), has = u.items.includes(i.cls);
  const slot = i.imbue ? imbueSlot(data, i, u.hero, u.imbue[i.cls] ?? state.imbueSlot) : 0;
  if (i.imbue) build.imbue[i.cls] = slot;
  const f = factsOf(build, i.cls), diff = statDiff(data, build, i.cls), S = sim.unit(u.id).S;
  const into = data.items.filter(x => x.from?.includes(i.cls)), link = c => `<button data-act="item" data-cls="${c}" class="row" style="padding:2px 8px 2px 3px">${pic(image(c))}${esc(sourceName(c))}</button>`;
  const say = (list, none) => { const rows = list.filter(x => !x.always).map(sentence).filter(Boolean); return rows.length ? `<ul>${rows.map(r => `<li>${r}</li>`).join("")}</ul>` : `<p class="dim">${none}</p>`; };
  const imb = i.imbue && imbueDiff(data, build, i.cls, slot), ability = i.imbue && abilityOf(u, slot);
  return `<div class="head ${i.slot}">${pic(i.img, "")}<div class="block" style="gap:4px"><h2>${esc(pick(i.name))}</h2>${language() === "tr" && i.name[0] !== i.name[1] ? `<span class="dim">${esc(i.name[0])}</span>` : ""}<div class="row wrap" style="gap:5px"><span class="tag slotc">${t(i.slot)}</span><span class="tag">${i.cost < 9999 ? t("cost", num(i.cost, 0)) : t("brawl")}</span>${i.act !== "passive" ? `<span class="tag">${t("isActive")}</span>` : ""}${i.imbue ? `<span class="tag">${t("imbues")}</span>` : ""}</div></div></div>
    <div class="row wrap"><button data-act="${has ? "sell" : "buy"}" data-cls="${i.cls}" class="${has ? "" : "main"}">${has ? t("sell") : esc(t("buy", unitName(u.id)))}</button><button data-act="demo">${t("demo")}</button><button data-act="shop">${t("shop")}</button></div>
    ${def?.missing ? `<p class="warn"><b>${t("statePart")}:</b> ${esc(pick(def.missing))}</p>` : how === "stats" ? `<p class="warn">${t("stateStats")}</p>` : ""}${def?.guess ? `<p class="warn"><b>${t("guess")}:</b> ${esc(pick(def.guess))}</p>` : ""}
    <div class="tip">${i.text.map(([kind, en, tr, props]) => `${kind !== "innate" ? `<span class="kind">${t(kind)}</span>` : ""}${en ? `<p>${esc(pick([en, tr]))}</p>` : ""}<div class="props">${props.map(n => i.props[n] ? propLine(i.props[n], S) : "").join("")}</div>`).join("")}</div>
    ${i.imbue ? `<div class="block"><h3>${t("imbueOn")}</h3><div class="row wrap">${ix.heroes.get(u.hero).abilities.map((c, n) => `<button data-act="slot" data-slot="${n}" class="slot${n === slot ? " sel" : ""}" style="width:52px" title="${esc(pick(ix.abilities[c].name))}"${imbuable(data, i, u.hero, n) ? "" : " disabled"}>${pic(ix.abilities[c].img, "")}${n === slot ? pic(i.img, "badge") : ""}</button>`).join("")}</div>
      <p><b>${esc(pick(ability.name))}</b></p>${imb.length ? diffTable(imb, r => esc(r.name === "charges" ? statName("charges") : pick(data.labels[ability.props[r.name]?.l]) || r.name), (r, v) => num(v) + (data.labels[ability.props[r.name]?.l]?.[3] || "")) : `<p class="dim">${t("imbueNone")}</p>`}<p class="dim">${t("imbueLook")}</p></div>` : ""}
    ${diff.length ? `<div class="block"><h3>${esc(t("changesYou", heroName(u), u.level))}</h3>${diffTable(diff, r => esc(statName(r.stat)), (r, v) => statValue(r.stat, v))}<p class="dim">${t("withInvestment")}</p></div>` : ""}
    <div class="who me"><h3>${t("toMe")}</h3>${say(f.me, t("nothingMe"))}${def?.charges && !f.me.some(x => x.kind === "charges") ? `<p class="dim">${esc(t("chargedOnly", heroName(u)))}</p>` : ""}</div>
    <div class="who ally"><h3>${t("toAlly")}</h3>${say(f.ally, t("nothingAlly"))}</div>
    <div class="who enemy"><h3>${t("toEnemy")}</h3>${say(f.enemy, t("nothingEnemy"))}</div>
    <div class="who enemy"><h3>${t("enemySees")}</h3><ul>${sees(f).map(x => `<li>${esc(x)}</li>`).join("")}</ul></div>
    ${i.from?.length ? `<div class="row wrap"><span class="dim">${t("builds")}</span>${i.from.map(link).join("")}</div>` : ""}${into.length ? `<div class="row wrap"><span class="dim">${t("buildsInto")}</span>${into.map(x => link(x.cls)).join("")}</div>` : ""}
    <p class="dim">${t("schematic")}</p>`;
}

// demo sets up a fight that makes the item do its thing.
function demo() {
  const i = ix.items.get(state.item), def = itemRules(i) || {}, me = state.units[0], f = factsOf(buildOf(me), i.cls), slot = i.imbue ? imbueSlot(data, i, me.hero, me.imbue[i.cls] ?? state.imbueSlot) : 0;
  const good = s => f.me.some(x => x.status === s);
  const id = good("stealth") ? "stealth" : def.on === "ally" || (!def.aura && f.ally.some(x => x.kind === "heal" || x.kind === "barrier" || (x.kind === "effect" && !x.aura))) ? "support" : def.ccd || def.ward || good("unstoppable") ? "control"
    : def.parried ? "melee" : def.foecast ? "burst" : def.guard || def.deflect || good("bulletproof") || def.dying || def.hurt || (f.me.some(x => x.kind === "barrier") && def.active) ? "gun" : def.on === "aoe" || f.me.some(x => x.key === "extraTargets") || f.zones.length || f.beam ? "group" : "dummy";
  put(me, i.cls, slot);
  scenario(id);
  const o = me.order, spell = def.cast || def.ability || i.imbue || (def.dealt && !def.bullet && !def.hit);
  Object.assign(o, { shoot: id !== "stealth", use: !!def.active, parry: !!def.parried || !!def.parryup, dash: !!(def.dashjump || def.stamina) });
  if (def.headshot) o.headshots = 0.5;
  if (def.melee || def.swing || def.throughParry) o.melee = "heavy";
  if (spell) o.cast = i.imbue ? [0, 1, 2, 3].map(n => n === slot) : [true, true, true, false];
  running = true; state.tab = "item"; rebuild(true);
}

// --- comparing ---
const MEASURES = [["dps", "mDps", 1], ["heal", "mHeal", 1], ["taken", "mTaken", -1], ["foes", "mFoes", -1], ["kill", "mKill", -1], ["death", "mDeath", 1]];
const measure = (k, v) => (k === "kill" || k === "death") ? (v >= state.seconds - 0.01 ? k === "kill" ? t("never", state.seconds) : secs(state.seconds) + "+" : secs(v)) : num(v, 0);
function comparePage() {
  const u = selected(), i = state.item && ix.items.get(state.item);
  const sorts = { dps: "mDps", heal: "mHeal", taken: "mTaken", death: "mDeath", kill: "mKill" };
  return `<p>${t("compareInfo", state.seconds)} <b>${esc(unitName(u.id))}</b></p>
    ${field(t("seconds"), slider("seconds", 5, 40, 5, state.seconds, t("seconds")), state.seconds)}
    ${i ? `<button class="main" data-act="compare">${esc(t("compareOne", pick(i.name)))}</button>` : ""}
    ${compared ? `<table><thead><tr><th>${esc(sourceName(compared.cls))}</th><th>${t("without")}</th><th>${t("with")}</th></tr></thead><tbody>${MEASURES.map(([k, name, way]) => { const a = compared.a[k], b = compared.b[k], d = (b - a) * way; return `<tr><td>${t(name)}</td><td class="dim">${measure(k, a)}</td><td class="${Math.abs(b - a) < Math.max(0.5, Math.abs(a) * 0.005) ? "" : d > 0 ? "ok" : "bad"}">${measure(k, b)}</td></tr>`; }).join("")}</tbody></table>` : ""}
    <div class="block"><h3>${t("rank")}</h3>${field(t("sortBy"), `<select data-act="sort">${Object.entries(sorts).map(([k, n]) => option(k, t(n), state.sort)).join("")}</select>`)}
    ${field(t("maxCost"), `<select data-act="most">${[800, 1600, 3200, 6400, 9999].map(v => option(v, v === 9999 ? t("anyCost") : t("cost", num(v, 0)), state.most)).join("")}</select>`)}
    <button data-act="rank">${ranks && !ranks.done ? t("stop") : t("rank")}</button></div><div id="ranks">${rankTable()}</div>`;
}
function rankTable() {
  if (!ranks) return "";
  const k = state.sort, unit = v => (v > 0 ? "+" : "") + (k === "death" || k === "kill" ? secs(v) : num(v, 1));
  const rows = [...ranks.rows].sort((a, b) => b[k] - a[k]).slice(0, 40);
  return `${ranks.done ? "" : `<p class="dim">${t("ranking", ranks.rows.length, ranks.n || "…")}</p>`}<table><tbody>${rows.map(r => `<tr class="pick" data-act="item" data-cls="${r.item.cls}"><td>${pic(r.item.img, "")}${esc(pick(r.item.name))}${r.item.imbue ? ` <span class="dim">→ ${r.now.slot + 1}</span>` : ""}</td><td class="dim">${r.item.cost < 9999 ? num(r.item.cost, 0) : ""}</td><td class="${r[k] > 0.5 ? "ok" : r[k] < -0.5 ? "bad" : "dim"}">${unit(r[k])}</td></tr>`).join("")}</tbody></table>`;
}
function compare() {
  const id = state.selected, cls = state.item, setup = structuredClone(state), seeds = [7, 21, 42];
  compared = { cls, a: score(data, withoutItem(setup, id, cls), id, state.seconds, seeds), b: score(data, withItem(setup, id, cls, state.imbueSlot), id, state.seconds, seeds) };
  renderPage();
}
function rank() {
  if (ranks && !ranks.done) { ranks.done = true; job++; renderPage(); return; }
  const mine = ++job, run = ranking(data, structuredClone(state), state.selected, state.seconds, i => state.most === 9999 ? i.cost < 9999 : i.cost <= state.most);
  ranks = { rows: [], n: 0, done: false }; renderPage();
  const more = () => {
    if (mine !== job) return;
    const until = performance.now() + 40;
    while (performance.now() < until) { const r = run.next(); if (r.done) { ranks.done = true; break; } ranks.rows.push(r.value); ranks.n = r.value.n; }
    if (ranks.done) renderPage(); else { if (state.tab === "compare" && $("ranks")) $("ranks").innerHTML = rankTable(); setTimeout(more, 10); }
  };
  more();
}

// --- stats and log ---
let open = new Set();
function statsPage() {
  const u = sim.unit(state.selected), src = u.sources || {}, twin = { healIn: "healCut", regenIn: "regenCut", dmgOut: "dmgCut", spiritOut: "spiritCut" }, tot = sim.totals(u.id), by = Object.entries(sim.dealt[u.id] || {}).map(([k, r]) => [k, r.bullet + r.spirit + r.melee + r.pure, r.heal]).sort((a, b) => b[1] + b[2] - a[1] - a[2]);
  const list = [...new Set([...SHOWN, "slow", "bshred", "sshred", "evasion"])].filter(k => u.S[k] !== undefined && (Math.abs(u.S[k]) > 1e-6 || ["hp", "sp", "wp"].includes(k)));
  return `<div class="block ${u.role}"><h3>${esc(t("statsOf", unitName(u.id)))}</h3><table><tbody>${list.map(k => { const rows = [...(src[k] || []), ...(src[twin[k]] || []).map(([s, v]) => [s, -v])]; return `<tr><td>${esc(statName(k))}</td><td>${statValue(k, u.S[k])}</td></tr>${rows.map(([s, v]) => `<tr class="src"><td>${pic(image(s), "")}${esc(sourceName(s))}</td><td>${statValue(k, v, true)}</td></tr>`).join("")}`; }).join("")}</tbody></table></div>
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
function logPage() {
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
  return `<div class="row">${["all", "items"].map(k => `<button data-act="logkind" data-k="${k}" class="${state.log === k ? "on" : ""}">${t(k === "all" ? "logAll" : "logItems")}</button>`).join("")}</div><div class="log">${lines.map(([e, line]) => `<div><time>${num(e.t, 1)}</time><span>${line}${e.n > 1 ? ` <span class="dim">×${e.n}</span>` : ""}</span></div>`).join("") || `<p class="dim">…</p>`}</div>`;
}
function renderPage() {
  if ($("tabs").dataset.now !== state.tab + language()) $("tabs").innerHTML = [["item", "tabItem"], ["compare", "tabCompare"], ["stats", "tabStats"], ["log", "tabLog"]].map(([k, n]) => `<button data-act="tab" data-tab="${k}" class="${state.tab === k ? "on" : ""}">${t(n)}</button>`).join("");
  $("tabs").dataset.now = state.tab + language();
  const at = $("page").scrollTop, same = $("page").dataset.tab === state.tab;
  $("page").innerHTML = { item: itemPage, compare: comparePage, stats: statsPage, log: logPage }[state.tab]();
  $("page").scrollTop = same ? at : 0; $("page").dataset.tab = state.tab;
}

// --- the shop ---
let find = "";
function renderShop() {
  const u = selected(), q = find.trim().toLocaleLowerCase(language()), fits = i => !q || [...i.name, ...i.text.flatMap(x => [x[1], x[2]])].some(s => (s || "").toLocaleLowerCase(language()).includes(q));
  const shelf = slot => {
    const list = data.items.filter(i => i.slot === slot && fits(i)), costs = [...new Set(list.map(i => i.cost))].sort((a, b) => a - b);
    return `<section class="${slot}"><h3>${t(slot)}</h3>${costs.map(c => `<p class="price">${c < 9999 ? t("cost", num(c, 0)) : t("brawl")}</p><div class="goods">${list.filter(i => i.cost === c).sort((a, b) => pick(a.name).localeCompare(pick(b.name))).map(i => `<button class="good${u.items.includes(i.cls) ? " on" : ""}" data-act="good" data-cls="${i.cls}">${pic(i.img, "")}${esc(pick(i.name))}</button>`).join("")}</div>`).join("")}</section>`;
  };
  const top = $("shop").querySelector(".shoptop");
  if (!top) $("shop").innerHTML = `<div class="shoptop"><h2 id="shopfor"></h2><input type="search" id="find" placeholder="${t("search")}" aria-label="${t("search")}"><button data-act="close">${t("close")}</button></div><div class="shelf"></div>`;
  $("shopfor").textContent = t("shop") + ": " + unitName(u.id) + " · " + t("itemsInfo", num(price(u), 0));
  $("shop").querySelector(".shelf").innerHTML = ["weapon", "vitality", "spirit"].map(shelf).join("");
}

// --- the bar under the arena ---
function renderBar() {
  const u = selected(), h = ix.heroes.get(u.hero), KEYS = ["1", "2", "3", "4"], actives = u.items.filter(c => itemRules(ix.items.get(c))?.active);
  $("bar").innerHTML = `<div class="row"><span class="${u.role}" style="color:var(--c)"><b>${esc(t("control", unitName(u.id)))}</b></span><span class="dim" id="vitals"></span><span class="grow"></span><span class="dim" id="why"></span></div>
    <div class="cards">${h.abilities.map((c, i) => { const im = u.items.filter(x => ix.items.get(x).imbue && (u.imbue[x] ?? 0) === i); return `<button class="act" data-act="cast" data-slot="${i}" id="ab${i}" title="${esc(pick(ix.abilities[c].name))}: ${esc(pick(ix.abilities[c].text))}">${pic(ix.abilities[c].img, "")}<kbd>${KEYS[i]}</kbd>${im.length ? pic(image(im[0]), "im") : ""}<span class="n"></span><span class="cd"></span></button>`; }).join("")}
      ${actives.length ? `<span class="sep"></span>${actives.map((c, n) => `<button class="act" data-act="use" data-cls="${c}" id="use${n}" title="${esc(sourceName(c))}">${pic(image(c), "")}${n < 4 ? `<kbd>${"ZXCV"[n]}</kbd>` : ""}<span class="n"></span><span class="cd"></span></button>`).join("")}` : ""}<span class="sep"></span>
      ${[["fire", "R", "fire"], ["lightm", "Q", "light"], ["heavym", "E", "heavy"], ["parry", "F", "parry"], ["dash", "␣", "dash"]].map(([a, k, n]) => `<button class="act text" data-act="${a}" id="do-${a}"><kbd>${k}</kbd>${t(n)}</button>`).join("")}</div>
    <p class="dim" style="font-size:12px">${t("keys")}</p>`;
}
const setText = (el, s) => { if (el && el.textContent !== s) el.textContent = s; };
function updateBar() {
  const u = sim.unit(state.selected); if (!u) return;
  setText($("vitals"), u.alive ? `${num(u.hp, 0)} / ${num(u.S.hp, 0)}${u.barrier() > 0 ? " + " + num(u.barrier(), 0) : ""} · ${u.reloading ? "…" : num(Math.floor(u.ammo), 0)} / ${num(u.S.clip, 0)}` : t("dead"));
  u.abilities.forEach((a, i) => { const el = $("ab" + i); if (!el) return; const wait = a.charges < 1 ? a.ready - sim.time : a.nextUse - sim.time; setText(el.querySelector(".cd"), a.spec.passive ? "" : wait > 0.05 ? num(wait, wait < 10 ? 1 : 0) : ""); setText(el.querySelector(".n"), a.max > 1 ? String(a.charges) : ""); el.classList.toggle("locked", u.stops("cast") && !u.has("busy")); });
  document.querySelectorAll("[id^=use]").forEach(el => { const wait = (u.cds[el.dataset.cls] || 0) - sim.time; setText(el.querySelector(".cd"), wait > 0.05 ? num(wait, wait < 10 ? 1 : 0) : ""); el.classList.toggle("locked", u.stops("item")); });
  $("do-fire")?.classList.toggle("on", !!u.order.shoot);
}

// --- names, health and effects over the units ---
function updatePlates() {
  const box = $("plates"), viewer = state.pov && sim.unit(state.pov);
  if (box.childElementCount !== sim.units.length || box.dataset.for !== state.units.map(u => u.id + u.hero).join() + language()) {
    box.innerHTML = sim.units.map(u => `<div class="plate ${u.role}" id="pl-${u.id}"><span class="state"></span><span class="name">${esc(unitName(u.id))}</span><div class="hp"><i></i><b></b></div><div class="fx"></div></div>`).join("");
    box.dataset.for = state.units.map(u => u.id + u.hero).join() + language();
  }
  sim.units.forEach((u, n) => {
    const el = $("pl-" + u.id), a = view?.actors.get(u.id), p = a ? view.project(view.chest(u.id, 2.75)) : { x: 90 + (n % 4) * 170, y: 150 + Math.floor(n / 4) * 110, on: true };
    const off = !p.on || (viewer && (u === viewer || (a && !a.visible) || sim.hidden(u, viewer)));
    el.style.display = off ? "none" : ""; if (off) return;
    el.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -100%)`;
    const whole = u.S.hp + u.barrier(); el.querySelector("i").style.width = u.hp / whole * 100 + "%"; el.querySelector("b").style.width = u.barrier() / whole * 100 + "%";
    const state_ = u.alive ? u.effects.filter(e => e.status && !e.held && !["busy", "airborne"].includes(e.status)).map(e => pick(STATES[e.status]?.[0]))[0] || "" : t("dead");
    const tag = el.querySelector(".state"); setText(tag, state_); tag.style.display = state_ ? "" : "none";
    const groups = new Map(); for (const e of u.effects) if (!e.hidden && image(e.src)) { const o = groups.get(e.src); if (!o || e.until > o.until) groups.set(e.src, { src: e.src, bad: e.bad, until: e.until, stacks: Math.max(e.stacks || 1, o?.stacks || 1) }); }
    const list = [...groups.values()].slice(0, 10), key = list.map(e => e.src + (e.bad ? "-" : "")).join(), fx = el.querySelector(".fx");
    if (fx.dataset.key !== key) { fx.dataset.key = key; fx.innerHTML = list.map(e => `<span class="${e.bad ? "bad" : ""}">${pic(image(e.src), "")}<em></em></span>`).join(""); }
    list.forEach((e, i) => { const s = e.until - sim.time; setText(fx.children[i].querySelector("em"), e.stacks > 1 ? "×" + e.stacks : s < 90 ? num(Math.max(0, s), s < 3 ? 1 : 0) : ""); });
  });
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
  const from = view && view.sources(), models = no3d || (from?.has("figure") ? "" : t(from?.has("game") ? "modelsGame" : "modelsWeb"));
  const key = JSON.stringify([rows, state.pov, state.units.map(u => u.id + u.hero), language(), models]);
  if (key === noteKey) return; noteKey = key;
  $("notes").innerHTML = `<div class="views"><span class="dim">${t("view")}</span><button data-act="pov" data-id="" class="${state.pov ? "" : "on"}">${t("arena")}</button>${state.units.map(u => `<button data-act="pov" data-id="${u.id}" class="${u.role}${state.pov === u.id ? " on" : ""}" title="${esc(t("through", unitName(u.id)))}">${esc(unitName(u.id))}</button>`).join("")}</div>${rows.map(([c, s]) => `<div class="${c}">${esc(s)}</div>`).join("")}${models ? `<div class="dim" style="font-size:12px">${esc(models)}${game ? " · " + esc(game.values ? t("valuesGame", game.build, game.values) : t("valuesData", data.clientVersion)) : ""}</div>` : ""}`;
}
function renderAll() { renderTop(); renderLeft(); renderBar(); renderPage(); if ($("shop").open) renderShop(); }

// --- acting ---
let whyUntil = 0;
function told(why) { if (why) { setText($("why"), t("why_" + why)); whyUntil = performance.now() + 1500; } }
function act(name, arg) {
  const u = sim.unit(state.selected), foe = sim.targetOf(u); if (!u?.alive) return;
  if (name === "cast") told(sim.cast(u, arg, u.abilities[arg].spec.on === "ally" ? sim.alliesOf(u).find(o => o !== u) || u : foe));
  else if (name === "use") told(sim.use(u, arg, itemRules(ix.items.get(arg)).on === "ally" ? sim.alliesOf(u).filter(o => o !== u).sort((a, b) => a.hp / a.S.hp - b.hp / b.S.hp)[0] || u : foe));
  else if (name === "lightm" || name === "heavym") told(sim.melee(u, name === "heavym", foe)); else if (name === "parry") told(sim.parry(u)); else if (name === "dash") told(sim.dash(u));
  else if (name === "fire") order("shoot", !u.order.shoot);
}
// order changes what a unit keeps doing, in the running fight too.
function order(key, value) { const u = selected(); u.order[key] = value; sim.unit(u.id).order[key] = value; save(); renderLeft(); }

const clicks = {
  play() { running = !running; renderPlay(); }, restart() { running = true; rebuild(); }, reset() { state = { ...fresh(), lang: state.lang }; scenario("dummy"); },
  lang() { state.lang = language() === "tr" ? "en" : "tr"; setLanguage(state.lang); $("shop").innerHTML = ""; save(); renderAll(); },
  select(d) { state.selected = d.id; compared = null; ranks = null; job++; save(); renderLeft(); renderBar(); renderPage(); },
  add(d) { change(() => { const n = state.units.filter(u => u.role === d.role).length; let k = 1; while (who((d.role === "ally" ? "a" : "e") + k)) k++; const u = person((d.role === "ally" ? "a" : "e") + k, d.role, d.role === "ally" ? "hero_dynamo" : "hero_atlas", { level: state.units[0].level, x: d.role === "ally" ? -1 : 9, y: (n % 2 ? 1 : -1) * (2.5 + n * 1.2) }); state.units.push(u); state.selected = u.id; }); },
  remove() { change(() => { const id = state.selected; state.units = state.units.filter(u => u.id !== id); for (const u of state.units) if (u.order.target === id) u.order.target = null; if (state.pov === id) state.pov = null; state.selected = "me"; }); },
  item(d) { state.item = d.cls; state.tab = "item"; compared = null; $("page").dataset.tab = ""; save(); renderLeft(); renderPage(); },
  good(d) { const u = selected(); if (u.items.includes(d.cls)) take(u, d.cls); else put(u, d.cls, state.imbueSlot); state.item = d.cls; state.tab = "item"; rebuild(); },
  buy(d) { change(() => put(selected(), d.cls, state.imbueSlot)); }, sell(d) { change(() => take(selected(), d.cls)); }, clear() { change(() => { selected().items = []; selected().imbue = {}; }); },
  shop() { find = ""; $("shop").innerHTML = ""; renderShop(); $("shop").showModal(); $("find").focus(); }, close() { $("shop").close(); },
  tier(d) { change(() => { selected().tiers[+d.slot] = +d.n; }); }, slot(d) { state.imbueSlot = +d.slot; const u = selected(); if (u.items.includes(state.item)) change(() => { u.imbue[state.item] = +d.slot; }); else renderPage(); },
  tab(d) { state.tab = d.tab; save(); renderPage(); }, logkind(d) { state.log = d.k; renderPage(); }, demo, compare, rank,
  pov(d) { state.pov = d.id || null; if (view) { view.pov = state.pov; if (!state.pov) view.frame(sim.units); } save(); }, cast(d) { act("cast", +d.slot); }, use(d) { act("use", d.cls); },
};
for (const k of ["fire", "lightm", "heavym", "parry", "dash"]) clicks[k] = () => act(k);
document.addEventListener("click", e => { const el = e.target.closest("[data-act]"); if (el && !["SELECT", "INPUT"].includes(el.tagName)) { clicks[el.dataset.act]?.(el.dataset); if (el.closest("#bar")) el.blur(); } else if (e.target === $("shop")) $("shop").close(); });
const changes = {
  scenario: v => scenario(v), speed: v => { state.speed = +v; save(); }, hero: v => change(() => { selected().hero = v; }), copy: v => v && change(() => { const u = selected(), o = who(v); u.items = [...o.items]; u.imbue = { ...o.imbue }; }),
  level: v => change(() => { selected().level = +v; }), hpPct: v => change(() => { selected().hpPct = +v; }), immortal: (v, el) => change(() => { state.immortal = el.checked; }),
  distance: v => { change(() => { const u = selected(), me = state.units[0], far = distance(u, me) || 1, x = far > 0.1 ? (u.x - me.x) / far : 1, y = far > 0.1 ? (u.y - me.y) / far : 0; u.x = me.x + x * v; u.y = me.y + y * v; }); if (view && !state.pov) view.frame(sim.units); },
  imbue: (v, el) => change(() => { selected().imbue[el.dataset.cls] = +v; }), headshots: v => order("headshots", +v), accuracy: v => order("accuracy", +v), melee: v => order("melee", v), move: v => order("move", v), target: v => order("target", v || null),
  seconds: v => { state.seconds = +v; compared = null; ranks = null; job++; renderPage(); }, sort: v => { state.sort = v; renderPage(); }, most: v => { state.most = +v; ranks = null; job++; renderPage(); },
};
document.addEventListener("change", e => {
  const el = e.target, d = el.dataset;
  if (d.order) order(d.order, el.checked); else if (d.cast !== undefined) { const c = [...selected().order.cast]; c[+d.cast] = el.checked; order("cast", c); } else changes[d.act]?.(el.value, el);
  const again = d.act && el.tagName !== "SELECT" && document.querySelector(`[data-act="${d.act}"]`); if (again && again !== el) again.focus({ preventScroll: true });
});
document.addEventListener("input", e => {
  if (e.target.id === "find") { find = e.target.value; renderShop(); return; }
  const out = e.target.type === "range" && e.target.parentElement.querySelector("output"), v = +e.target.value, a = e.target.dataset.act;
  if (out) out.textContent = ["hpPct", "headshots", "accuracy"].includes(a) ? Math.round(v * 100) + "%" : a === "distance" ? num(v, 1) + " m" : v;
});
const held = new Set();
addEventListener("keydown", e => {
  if (e.ctrlKey || e.metaKey || e.altKey || $("shop").open || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && e.target.type !== "checkbox") return;
  const k = e.key.toLowerCase();
  if ("wasd".includes(k) && k.length === 1) { held.add(k); return; }
  if (e.repeat) return;
  const acts = { q: "lightm", e: "heavym", f: "parry", r: "fire", " ": "dash" }, n = "zxcv".indexOf(k);
  if (k >= "1" && k <= "4" && k.length === 1) act("cast", +k - 1); else if (acts[k]) { if (k === " " && e.target.tagName === "BUTTON") return; e.preventDefault(); act(acts[k]); } else if (k === "p") clicks.play(); else if (n >= 0 && k.length === 1 && $("use" + n)) act("use", $("use" + n).dataset.cls);
});
addEventListener("keyup", e => held.delete(e.key.toLowerCase())); addEventListener("blur", () => held.clear());
function walk(dt) {
  if (!held.size) return;
  const u = sim.unit(state.selected); if (!u?.alive || u.stops("move")) return;
  const [fx, fy] = view ? view.ahead() : [1, 0], f = held.has("w") - held.has("s"), r = held.has("d") - held.has("a"), x = fx * f - fy * r, y = fy * f + fx * r, n = Math.hypot(x, y);
  if (n) { u.x += x / n * u.S.speed * dt; u.y += y / n * u.S.speed * dt; }
}

// --- running ---
let last = performance.now(), slowAt = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const real = Math.min(0.1, (now - last) / 1000), dt = real * state.speed; last = now;
  if (running) { left += dt; while (left >= TICK) { left -= TICK; walk(TICK); sim.step(); } }
  for (const e of sim.events.splice(0)) { view?.event(e, sim); if (e.type !== "shot" && !e.quiet) log.push(e); }
  if (log.length > 3000) log.splice(0, 1500);
  view?.draw(sim, dt, running);
  updatePlates();
  if (now - slowAt > 100) {
    slowAt = now; setText($("clock"), num(sim.time, 1) + (language() === "tr" ? " sn" : " s")); updateBar(); updateNotes();
    if (now > whyUntil) setText($("why"), "");
    if (running && (state.tab === "stats" || state.tab === "log") && (frame.n = (frame.n || 0) + 1) % 4 === 0 && !$("page").matches(":active")) renderPage();
  }
}
sim = new Sim(data, state, { explain: true });
renderAll();
requestAnimationFrame(frame);
try {
  await load3D();
  view = new View($("arena"), { assets: data.assets, game, picture: image, kind: kindOf, color: () => null });
  view.pov = state.pov; view.reset(sim.units); view.frame(sim.units);
} catch (e) { console.warn(e); no3d = t("no3d"); view = null; }
window.trainer = { get sim() { return sim; }, get state() { return state; }, get view() { return view; }, data }; // for tests and the curious
