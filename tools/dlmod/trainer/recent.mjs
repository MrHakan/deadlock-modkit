// What happened to each character in the last minute: who hurt them with what, and which effects they
// had, for how long and with what result. It is kept second by second, so old seconds can go.

import { STATUS } from "./engine.mjs";

export const SPAN = 60; // seconds
const QUIET = new Set(["busy", "airborne"]); // states that only say what somebody is doing
const GUARDS = ["bres", "sres", "mres", "bshred", "sshred", "mshred", "taken", "bulletTaken", "takenCut"];
const more = (a, b) => (b === undefined || Math.abs(a) >= Math.abs(b) ? a : b);

export class Recent {
  constructor() { this.seconds = []; }

  // at is what is kept of one unit for the second that holds this time.
  at(time, id) {
    const n = Math.floor(time + 1e-6);
    let s = this.seconds.at(-1);
    if (!s || s.n < n) { this.seconds.push(s = { n, units: new Map() }); while (this.seconds[0].n <= n - SPAN) this.seconds.shift(); }
    if (!s.units.has(id)) s.units.set(id, { hits: new Map(), effects: new Map(), kills: 0 });
    return s.units.get(id);
  }
  // effect is the row of one source on a unit; what harms and what helps are kept apart.
  effect(time, id, src, bad, by) {
    const rows = this.at(time, id).effects, key = (bad ? "-" : "+") + src;
    if (!rows.has(key)) rows.set(key, { src, bad, by: new Set(), time: 0, last: -1, stacks: 1, mods: {}, states: new Set(), amp: {}, leech: 0, hot: 0, dot: false, bullets: false, heal: 0, barrier: 0, credit: 0 });
    const row = rows.get(key);
    if (by) row.by.add(by);
    return row;
  }

  // look notes what everybody has on them. Call it after every step.
  look(sim, dt) {
    const now = sim.time;
    for (const u of sim.units) if (u.alive) {
      const on = (src, bad, by) => { const row = this.effect(now, u.id, src, bad, by?.id); if (row.last !== now) { row.time += dt; row.last = now; } return row; };
      for (const e of u.effects) {
        if (e.hidden || e.held || QUIET.has(e.status)) continue;
        const row = on(e.src, !!e.bad, e.by), n = e.stacks || 1;
        row.stacks = Math.max(row.stacks, n);
        for (const k in e.mods) row.mods[k] = more(e.mods[k] * n, row.mods[k]);
        if (STATUS[e.status]) row.states.add(e.status);
        if (e.amp) row.amp[e.ampType || ""] = more(e.amp * n, row.amp[e.ampType || ""]);
        if (e.leech) row.leech = Math.max(row.leech, e.leech);
        if (e.hot) row.hot = Math.max(row.hot, e.hot);
        row.dot ||= !!e.dot; row.bullets ||= !!(e.onHit || e.onShot);
      }
      for (const a of sim.auras) if (a.on === u) { const row = on(a.src, a.by.team !== u.team, a.by); for (const k in a.mods) row.mods[k] = more(a.mods[k], row.mods[k]); }
      for (const b of u.barriers) on(b.src, false);
    }
  }

  // event takes one of the simulation's events.
  event(e, sim) {
    if (!e.to) return;
    if (e.type === "damage") {
      const rows = this.at(e.t, e.to).hits, src = e.src || e.kind, key = [e.from, src, e.kind].join();
      if (!rows.has(key)) rows.set(key, { from: e.from, src, kind: e.kind, n: 0, crits: 0, amount: 0, absorbed: 0 });
      const row = rows.get(key);
      row.n++; row.crits += e.crit ? 1 : 0; row.amount += e.amount; row.absorbed += e.absorbed;
      const own = sim.unit(e.to)?.sources || {};
      for (const [from, amount] of e.credit || []) {
        const it = this.effect(e.t, e.to, from, amount > 0);
        it.credit += amount;
        for (const k of GUARDS) { // an item can give the same resist twice, always and now and then
          const all = (own[k] || []).filter(([s]) => s === from).map(([, v]) => v);
          if (all.length) it.mods[k] = more(/aken$/.test(k) ? all.reduce((a, b) => a + b) : 1 - all.reduce((n, v) => n * (1 - v), 1), it.mods[k]);
        }
      }
    } else if (e.type === "heal" || e.type === "leech") this.effect(e.t, e.to, e.src || "heal", false, e.from).heal += e.amount;
    else if (e.type === "barrier") this.effect(e.t, e.to, e.src, false, e.from).barrier += e.amount;
    else if (e.type === "kill") this.at(e.t, e.to).kills++;
  }

  // of sums up a unit's last minute: hits by damage, effects by what they did and how long they lasted.
  of(id, now) {
    const hits = new Map(), effects = new Map(), out = { seconds: Math.min(SPAN, now), damage: 0, absorbed: 0, kills: 0 };
    for (const s of this.seconds) {
      const u = s.n > Math.floor(now + 1e-6) - SPAN && s.units.get(id); if (!u) continue;
      out.kills += u.kills;
      for (const [key, h] of u.hits) {
        out.damage += h.amount; out.absorbed += h.absorbed;
        const row = hits.get(key); if (!row) { hits.set(key, { ...h }); continue; }
        for (const k of ["n", "crits", "amount", "absorbed"]) row[k] += h[k];
      }
      for (const [key, e] of u.effects) {
        const row = effects.get(key);
        if (!row) { effects.set(key, { ...e, by: new Set(e.by), mods: { ...e.mods }, states: new Set(e.states), amp: { ...e.amp } }); continue; }
        for (const k of ["time", "heal", "barrier", "credit"]) row[k] += e[k];
        for (const k of ["last", "stacks", "leech", "hot"]) row[k] = Math.max(row[k], e[k]);
        for (const k of ["mods", "amp"]) for (const n in e[k]) row[k][n] = more(e[k][n], row[k][n]);
        row.dot ||= e.dot; row.bullets ||= e.bullets;
        for (const b of e.by) row.by.add(b);
        for (const x of e.states) row.states.add(x);
      }
    }
    const rows = [...effects.values()].sort((a, b) => Math.abs(b.credit) + b.heal + b.barrier - Math.abs(a.credit) - a.heal - a.barrier || b.time - a.time);
    for (const e of rows) e.now = e.last > now - 0.08;
    return { ...out, hits: [...hits.values()].sort((a, b) => b.amount - a.amount), bad: rows.filter(e => e.bad), good: rows.filter(e => !e.bad) };
  }
}
