'use strict';
// Minimal OpenStreetMap .osm.pbf reader (no dependencies), enough to pull out named
// places for search and campsites. Reads nodes (plain and dense) and ways; skips relations.
// Two passes: ways first (to learn which nodes they need), then nodes.
const fs = require('node:fs');
const zlib = require('node:zlib');

// ---- protobuf helpers (numbers kept as JS doubles: OSM ids and coordinates fit) ----
function varint(b, p) { let r = 0, m = 1, c; do { c = b[p.i++]; r += (c & 0x7f) * m; m *= 128; } while (c & 0x80); return r; }
const zz = n => (n % 2 ? -(n + 1) / 2 : n / 2);
function fields(b, start, end, cb) { // calls cb(field, wiretype, p) where p.i is at the value
  const p = { i: start };
  while (p.i < end) {
    const key = varint(b, p), f = Math.floor(key / 8), w = key & 7;
    if (w === 2) { const len = varint(b, p), s = p.i; p.i += len; cb(f, w, s, s + len); }
    else if (w === 0) { const v = varint(b, p); cb(f, w, v); }
    else if (w === 1) { p.i += 8; } else if (w === 5) { p.i += 4; } else throw new Error('bad wire type ' + w);
  }
}
function packed(b, s, e, signed) { const out = [], p = { i: s }; while (p.i < e) { const v = varint(b, p); out.push(signed ? zz(v) : v); } return out; }

function* blobs(file) {
  const fd = fs.openSync(file, 'r'), head = Buffer.alloc(4);
  try {
    let pos = 0;
    for (;;) {
      if (fs.readSync(fd, head, 0, 4, pos) < 4) return;
      const hl = head.readUInt32BE(0); pos += 4;
      const hb = Buffer.alloc(hl); fs.readSync(fd, hb, 0, hl, pos); pos += hl;
      let type = '', size = 0;
      fields(hb, 0, hl, (f, w, s, e) => { if (f === 1) type = hb.toString('utf8', s, e); else if (f === 3) size = s; });
      const bb = Buffer.alloc(size); fs.readSync(fd, bb, 0, size, pos); pos += size;
      if (type !== 'OSMData') continue;
      let data = null;
      fields(bb, 0, size, (f, w, s, e) => { if (f === 1) data = bb.subarray(s, e); else if (f === 3) data = zlib.inflateSync(bb.subarray(s, e)); });
      if (data) yield data;
    }
  } finally { fs.closeSync(fd); }
}

function block(b, on) {
  const strings = [], groups = []; let gran = 100, latOff = 0, lonOff = 0;
  fields(b, 0, b.length, (f, w, s, e) => {
    if (f === 1) fields(b, s, e, (f2, w2, s2, e2) => { if (f2 === 1) strings.push(b.toString('utf8', s2, e2)); });
    else if (f === 2) groups.push([s, e]);
    else if (f === 17) gran = s; else if (f === 19) latOff = s; else if (f === 20) lonOff = s;
  });
  const deg = (v, off) => (off + gran * v) * 1e-9;
  for (const [gs, ge] of groups) fields(b, gs, ge, (f, w, s, e) => {
    if (f === 2 && on.node) { // dense nodes
      let ids = [], lats = [], lons = [], kv = [];
      fields(b, s, e, (f2, w2, s2, e2) => { if (f2 === 1) ids = packed(b, s2, e2, true); else if (f2 === 8) lats = packed(b, s2, e2, true); else if (f2 === 9) lons = packed(b, s2, e2, true); else if (f2 === 10) kv = packed(b, s2, e2, false); });
      let id = 0, la = 0, lo = 0, k = 0;
      for (let n = 0; n < ids.length; n++) {
        id += ids[n]; la += lats[n]; lo += lons[n];
        let tags = null;
        while (k < kv.length && kv[k] !== 0) { (tags || (tags = {}))[strings[kv[k]]] = strings[kv[k + 1]]; k += 2; }
        k++;
        on.node(id, deg(la, latOff), deg(lo, lonOff), tags);
      }
    } else if (f === 1 && on.node) { // plain node
      let id = 0, la = 0, lo = 0, keys = [], vals = [];
      fields(b, s, e, (f2, w2, s2, e2) => { if (f2 === 1) id = zz(s2); else if (f2 === 2) keys = packed(b, s2, e2); else if (f2 === 3) vals = packed(b, s2, e2); else if (f2 === 8) la = zz(s2); else if (f2 === 9) lo = zz(s2); });
      let tags = null; keys.forEach((kk, n) => { (tags || (tags = {}))[strings[kk]] = strings[vals[n]]; });
      on.node(id, deg(la, latOff), deg(lo, lonOff), tags);
    } else if (f === 3 && on.way) {
      let id = 0, keys = [], vals = [], refs = [];
      fields(b, s, e, (f2, w2, s2, e2) => { if (f2 === 1) id = s2; else if (f2 === 2) keys = packed(b, s2, e2); else if (f2 === 3) vals = packed(b, s2, e2); else if (f2 === 8) refs = packed(b, s2, e2, true); });
      if (!keys.length) return;
      const tags = {}; keys.forEach((kk, n) => { tags[strings[kk]] = strings[vals[n]]; });
      for (let n = 1; n < refs.length; n++) refs[n] += refs[n - 1];
      on.way(id, tags, refs);
    }
  });
}

// What to keep. Returns [kind, label] or null.
function classify(t) {
  const name = t.name || t.ref || '';
  if (t.tourism === 'camp_site' || t.tourism === 'camp_pitch') return ['camp', t.backcountry === 'yes' || t.camp_site === 'basic' ? 'Backcountry campsite' : 'Campsite'];
  if (t.tourism === 'wilderness_hut' || t.tourism === 'alpine_hut' || (t.amenity === 'shelter' && /^(basic_hut|lean_to)$/.test(t.shelter_type || ''))) return ['hut', 'Hut or shelter'];
  if (!t.name) return null;
  if (t.highway === 'trailhead') return ['trailhead', 'Trailhead'];
  if (t.natural === 'peak' || t.natural === 'volcano') return ['peak', 'Peak'];
  if (t.mountain_pass === 'yes' || t.natural === 'saddle') return ['pass', 'Pass'];
  if (t.natural === 'glacier') return ['glacier', 'Glacier'];
  if (t.waterway === 'waterfall' || t.natural === 'waterfall') return ['falls', 'Waterfall'];
  if (t.natural === 'water' && !/^(river|canal|stream|ditch|wastewater|reservoir)$/.test(t.water || '')) return ['lake', 'Lake'];
  if (t.tourism === 'viewpoint') return ['view', 'Viewpoint'];
  if (/^(city|town|village|hamlet|locality)$/.test(t.place || '')) return ['place', t.place === 'locality' ? 'Place' : 'Town'];
  if (t.amenity === 'parking' && /trail|trailhead/i.test(t.name)) return ['trailhead', 'Trailhead parking'];
  if (t.amenity === 'ranger_station') return ['ranger', 'Ranger or warden station'];
  return null;
}

// Builds the index: [{lat, lon, k: kind, l: label, n: name, r: ref}], plus the data's bounding box.
function index(file, progress = () => { }) {
  const want = new Map(); // node id -> [sum slot]
  const ways = [];
  let nb = 0;
  for (const b of blobs(file)) { // pass 1: ways
    block(b, { way(id, tags, refs) {
      const c = classify(tags); if (!c || !refs.length) return;
      const step = Math.max(1, Math.floor(refs.length / 12)), pick = [];
      for (let i = 0; i < refs.length; i += step) pick.push(refs[i]);
      ways.push({ c, tags, pick }); for (const r of pick) want.set(r, null);
    } });
    if (++nb % 200 === 0) progress('ways', nb);
  }
  const out = []; let s = 90, w = 180, n = -90, e = -180; nb = 0;
  for (const b of blobs(file)) { // pass 2: nodes
    block(b, { node(id, lat, lon, tags) {
      if (lat < s) s = lat; if (lat > n) n = lat; if (lon < w) w = lon; if (lon > e) e = lon;
      if (want.has(id)) want.set(id, [lat, lon]);
      if (tags) { const c = classify(tags); if (c) out.push(row(lat, lon, c, tags)); }
    } });
    if (++nb % 200 === 0) progress('nodes', nb);
  }
  for (const wy of ways) {
    const pts = wy.pick.map(r => want.get(r)).filter(Boolean); if (!pts.length) continue;
    const lat = pts.reduce((a, p) => a + p[0], 0) / pts.length, lon = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    out.push(row(lat, lon, wy.c, wy.tags));
  }
  return { bbox: [s, w, n, e], items: out };
}
function row(lat, lon, c, t) {
  const o = { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6, k: c[0], l: c[1], n: t.name || t.ref || '' };
  if (t.ref && t.name) o.r = t.ref; if (t.reservation) o.res = t.reservation;
  return o;
}

module.exports = { index, classify, blobs, block };
