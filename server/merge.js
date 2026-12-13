'use strict';
// Sync by parts: a trip is four parts (route, dates, safety, pack), each with its own "last changed" time (pu).
// Merging keeps the newer copy of each part, so edits to different parts on two devices both survive.
// The same split is in index.html (tripParts / joinParts); keep them in step.
const PARTS = ['route', 'dates', 'safety', 'pack', 'food'];
const DATE_F = ['start', 'buf', 'otime', 'hstart', 'tz'];
const pick = (o, ks) => { const r = {}; for (const k of ks) if (o && o[k] !== undefined) r[k] = o[k]; return r; };
const omit = (o, ks) => { const r = {}; for (const k in (o || {})) if (!ks.includes(k)) r[k] = o[k]; return r; };
function split(d) {
  d = d || {}; const f = d.f || {};
  return {
    route: omit(d, ['f', 'dstart', 'pack', 'food', 'party', 'comms', 'pu', 'sb', 'ph']),
    dates: { f: pick(f, DATE_F), dstart: d.dstart },
    safety: { f: omit(f, DATE_F), party: d.party, comms: d.comms },
    pack: { pack: d.pack },
    food: { food: d.food },
  };
}
function join(p) {
  const d = { ...p.route, f: { ...(p.safety.f || {}), ...(p.dates.f || {}) } };
  if (p.dates.dstart !== undefined) d.dstart = p.dates.dstart;
  if (p.safety.party !== undefined) d.party = p.safety.party;
  if (p.safety.comms !== undefined) d.comms = p.safety.comms;
  if (p.pack.pack !== undefined) d.pack = p.pack.pack;
  if (p.food && p.food.food !== undefined) d.food = p.food.food;
  return d;
}
const times = rec => { const pu = (rec.data && rec.data.pu) || rec.pu || {}, t = rec.updated || 0, o = {}; for (const k of PARTS) o[k] = +pu[k] || t; return o; };
// incoming = what a device sends, stored = what the server has. Returns the merged record and any part changed in both places.
function mergeTrip(incoming, stored) {
  if (!stored || stored.deleted || !stored.data) { const r = { ...incoming }; delete r.base; if (r.data) { r.data = { ...r.data, pu: times(incoming), sb: times(incoming) }; delete r.data.keep; r.pu = r.data.pu; } return { rec: r, conflicts: [], same: true }; }
  const ti = times(incoming), ts = times(stored), base = (incoming.data && incoming.data.sb) || null;
  const pi = split(incoming.data), ps = split(stored.data), out = {}, pu = {}, conflicts = [];
  // an older app may not know a part at all (no pack before 3.261104, no food before 3.261114): never let that wipe the part
  const ipu = (incoming.data && incoming.data.pu) || {};
  for (const k of PARTS) if (!(k in ipu) && (Object.values(pi[k]).every(v => v === undefined || (v && typeof v === 'object' && !Object.keys(v).length)))) ti[k] = 0;
  // parts the device left out (unchanged on it since it last synced): keep what's stored
  const keep = new Set((incoming.data && Array.isArray(incoming.data.keep)) ? incoming.data.keep : []);
  for (const k of keep) if (PARTS.includes(k)) ti[k] = 0;
  for (const k of PARTS) {
    const mine = ti[k] >= ts[k];
    out[k] = mine ? pi[k] : ps[k]; pu[k] = Math.max(ti[k], ts[k]);
    if (base && ti[k] > (+base[k] || 0) && ts[k] > (+base[k] || 0) && ti[k] !== ts[k]) conflicts.push({ part: k, kept: mine ? 'this' : 'other' });
  }
  const data = { ...join(out), pu, sb: pu }; delete data.keep;
  // same: the device already has everything in the result (each part is its own, or a stored part no newer than what it last saw)
  const same = PARTS.every(k => keep.has(k) ? ts[k] <= (base ? (+base[k] || 0) : 0) : ti[k] >= ts[k]);
  const routeFrom = ti.route >= ts.route ? incoming : stored;
  const rec = { ...stored, ...incoming, id: stored.id, name: data.name || routeFrom.name, updated: Math.max(incoming.updated || 0, stored.updated || 0), start: (data.f && data.f.start) || '', days: routeFrom.days, dist: routeFrom.dist, pu, data };
  delete rec.base; delete rec.deleted;
  return { rec, conflicts, same };
}
// saved people, contacts, vehicles and devices: newer copy of each item (u), deletions kept in gone
const KINDS = ['people', 'contacts', 'vehicles', 'devices'];
function mergeBook(a, b) {
  a = a || {}; b = b || {}; const out = { updated: Math.max(a.updated || 0, b.updated || 0), seeded: !!(a.seeded || b.seeded), gone: {} };
  for (const k of KINDS) {
    const ga = (a.gone && a.gone[k]) || {}, gb = (b.gone && b.gone[k]) || {}, gone = { ...ga };
    for (const id in gb) gone[id] = Math.max(+gone[id] || 0, +gb[id] || 0);
    const m = new Map();
    for (const [src, list] of [[a, a[k]], [b, b[k]]]) for (const it of (Array.isArray(list) ? list : [])) {
      if (!it || !it.id) continue; const u = +it.u || src.updated || 0, cur = m.get(it.id);
      if (!cur || u > (+cur.u || 0)) m.set(it.id, { ...it, u });
    }
    out[k] = [...m.values()].filter(it => !(gone[it.id] >= it.u));
    for (const id in gone) if (Date.now() - gone[id] > 400 * 864e5) delete gone[id];   // forget very old deletions
    out.gone[k] = gone;
  }
  return out;
}
module.exports = { PARTS, split, join, mergeTrip, mergeBook };
