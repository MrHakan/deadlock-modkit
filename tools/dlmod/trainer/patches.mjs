// What items were before each patch. history.json (tools/update_trainer_data.py) holds, newest patch
// first, the old values of what changed; today's rules (items.mjs) play the old numbers.

// past gives each changed item's older selves, newest first: class -> [{ patch, item, redone }].
// With an installed game of an older build, patches that game does not have yet are left out.
export function past(data, history, build = 0) {
  const now = new Map(data.items.map(i => [i.cls, i])), out = new Map();
  for (const patch of history.patches) {
    if (build && patch.build > build) continue;
    for (const [cls, was] of Object.entries(patch.items)) {
      const item = now.get(cls); if (!item) continue;
      const props = { ...item.props };
      let redone = false; // it did something else, not only more or less of it
      for (const [name, old] of Object.entries(was.props || {})) {
        if ((!old || !props[name]) && !(old || props[name]).i) redone = true; // plain stats need no rule
        if (!old) { delete props[name]; continue; }
        const { l, i, c } = props[name] || {}, prop = { l, i, c, ...old };
        if (Array.isArray(prop.l)) prop.l = data.labels.push(prop.l) - 1; // a label today's data may not have
        props[name] = prop;
      }
      const older = { ...item, cost: was.cost ?? item.cost, props };
      now.set(cls, older);
      if (!out.has(cls)) out.set(cls, []);
      out.get(cls).push({ patch, item: older, redone: redone || !!out.get(cls).at(-1)?.redone });
    }
  }
  return out;
}

// bundled is the step from the bundled numbers to those of a newer installed game, as a patch.
export function bundled(build, changes) {
  const items = {};
  for (const { cls, name, prop } of changes) ((items[cls] ||= { props: {} }).props)[name] = { v: prop.v, s: prop.s, t: prop.t };
  return { build, date: "", items };
}

// withOld is the data with one item as it was; everything else stays as it is today.
export const withOld = (data, item) => ({ ...data, items: data.items.map(i => i.cls === item.cls ? item : i) });

// changed lists what differs between two selves of an item: { name, part, l, from, to }, with part
// "v" for a base value and a stat's name for how much of that stat is added to it.
export function changed(from, to) {
  const rows = from.cost !== to.cost ? [{ name: "cost", part: "cost", from: from.cost, to: to.cost }] : [], seen = new Set();
  const put = row => { const key = [row.l, row.part, row.from, row.to].join(); if (!seen.has(key)) { seen.add(key); rows.push(row); } }; // healing and regen share a line
  for (const name of new Set([...Object.keys(to.props), ...Object.keys(from.props)])) {
    const a = from.props[name], b = to.props[name], l = (b || a).l;
    if (l === undefined || a === b) continue;
    if (a?.v !== b?.v) put({ name, part: "v", l, from: a?.v, to: b?.v });
    const grows = p => p?.s?.[1] && p.s[0] ? p.s : null, x = grows(a), y = grows(b);
    if (x && y && x[1] === y[1]) { if (x[0] !== y[0]) put({ name, part: x[1], l, from: x[0], to: y[0] }); }
    else { if (x) put({ name, part: x[1], l, from: x[0], to: a && b ? 0 : undefined }); if (y) put({ name, part: y[1], l, from: a && b ? 0 : undefined, to: y[0] }); }
  }
  return rows;
}

// span is how long a fight has to be for an item's cooldown to come round twice.
export const span = (seconds, ...items) => Math.min(120, Math.max(seconds, ...items.map(i => Math.ceil((i.props.AbilityCooldown?.v || 0) * 2.2 / 5) * 5)));
