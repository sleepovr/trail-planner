'use strict';
// Minimal OpenStreetMap .osm.pbf reader (no dependencies), enough to pull out named
// places for search and campsites, and rivers/streams with their bridges and fords for water crossings.
// Reads nodes (plain and dense) and ways; skips relations.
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
    } else if (f === 4 && on.relation) { // relations: only read when asked (tests)
      let id = 0, keys = [], vals = [], roles = [], mem = [], types = [];
      fields(b, s, e, (f2, w2, s2, e2) => { if (f2 === 1) id = s2; else if (f2 === 2) keys = packed(b, s2, e2); else if (f2 === 3) vals = packed(b, s2, e2); else if (f2 === 8) roles = packed(b, s2, e2); else if (f2 === 9) mem = packed(b, s2, e2, true); else if (f2 === 10) types = packed(b, s2, e2); });
      const tags = {}; keys.forEach((kk, n) => { tags[strings[kk]] = strings[vals[n]]; });
      for (let n = 1; n < mem.length; n++) mem[n] += mem[n - 1];
      on.relation(id, tags, mem.map((m, n) => ({ id: m, type: ['node', 'way', 'relation'][types[n]], role: strings[roles[n]] || '' })));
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

// ---- water: rivers and streams as lines, plus the bridges, fords, culverts and cable cars that cross them ----
// Kinds: 1 river, 2 stream, 3 canal (flags: 1 seasonal, 2 culvert); 10 bridge, 11 ford way, 12 cable car or aerialway, 13 ferry.
function waterKind(t) {
  if (t.waterway === 'river') return 1; if (t.waterway === 'stream' || t.waterway === 'brook') return 2; if (t.waterway === 'canal') return 3;
  if (t.route === 'ferry') return 13;
  if ((t.highway || t.railway === 'abandoned') && t.bridge && t.bridge !== 'no') return 10;
  if (t.man_made === 'bridge') return 10;
  if (t.highway && /^(yes|stepping_stones)$/.test(t.ford || '')) return 11;
  if (t.aerialway && t.aerialway !== 'pylon' && t.aerialway !== 'station') return 12;
  return 0;
}
const isFordNode = t => !!t && /^(yes|stepping_stones)$/.test(t.ford || '');
// growable typed array
function grow(a, need) { if (need <= a.length) return a; const b = new a.constructor(Math.max(need, a.length * 2)); b.set(a); return b; }
// Douglas-Peucker on integer micro-degrees; tol in micro-degrees of latitude (1 ≈ 0.11 m)
function simplify(la, lo, tol) {
  const n = la.length; if (n < 3) return [...Array(n).keys()];
  const c = Math.cos(la[0] / 1e6 * Math.PI / 180), keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1;
  const st = [[0, n - 1]];
  while (st.length) {
    const [a, b] = st.pop(); let best = -1, bi = -1;
    const ax = lo[a] * c, ay = la[a], dx = lo[b] * c - ax, dy = la[b] - ay, L = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) { const px = lo[i] * c - ax, py = la[i] - ay; let d;
      if (L === 0) d = px * px + py * py; else { const u = Math.max(0, Math.min(1, (px * dx + py * dy) / L)); const qx = px - u * dx, qy = py - u * dy; d = qx * qx + qy * qy; }
      if (d > best) { best = d; bi = i; } }
    if (best > tol * tol) { keep[bi] = 1; st.push([a, bi], [bi, b]); }
  }
  const out = []; for (let i = 0; i < n; i++) if (keep[i]) out.push(i); return out;
}
const CELL = 0.1; // degrees
const cellKey = (la, lo) => Math.floor(la / 1e6 / CELL) + '_' + Math.floor(lo / 1e6 / CELL);

// Builds the index: [{lat, lon, k: kind, l: label, n: name, r: ref}], plus the data's bounding box.
// With waterOut, also writes water cells (gzipped JSON, one per 0.1° cell) into that folder.
function index(file, progress = () => { }, waterOut = null) {
  const want = new Map(); // node id -> [sum slot]
  const ways = [];
  // water ways: refs in one big array, per-way [start, count, kind, flags, osm id, name]
  let refs = new Float64Array(1 << 20), nref = 0; const W = [];
  let nb = 0;
  for (const b of blobs(file)) { // pass 1: ways
    block(b, { way(id, tags, rf) {
      const c = classify(tags);
      if (c && rf.length) {
        const step = Math.max(1, Math.floor(rf.length / 12)), pick = [];
        for (let i = 0; i < rf.length; i += step) pick.push(rf[i]);
        ways.push({ c, tags, pick }); for (const r of pick) want.set(r, null);
      }
      if (waterOut && rf.length > 1) { const k = waterKind(tags); if (k) {
        const fl = (/^(yes|intermittent|ephemeral)$/.test(tags.intermittent || '') || tags.seasonal === 'yes' ? 1 : 0) | (tags.tunnel === 'culvert' || tags.culvert === 'yes' ? 2 : 0);
        refs = grow(refs, nref + rf.length); refs.set(rf, nref);
        W.push([nref, rf.length, k, fl, id, k < 10 ? (tags.name || '') : (tags.name || '')]); nref += rf.length;
      } }
    } });
    if (++nb % 200 === 0) progress('ways', nb);
  }
  // sorted unique node ids needed for water, with room for their positions
  let ids = null, la = null, lo = null, nid = 0;
  if (W.length) {
    ids = refs.slice(0, nref).sort(); let j = 0; for (let i = 0; i < nref; i++) if (!i || ids[i] !== ids[i - 1]) ids[j++] = ids[i];
    nid = j; ids = ids.slice(0, nid); la = new Int32Array(nid).fill(0x7fffffff); lo = new Int32Array(nid);
  }
  const find = id => { let a = 0, b = nid - 1; while (a <= b) { const m = (a + b) >> 1, v = ids[m]; if (v === id) return m; if (v < id) a = m + 1; else b = m - 1; } return -1; };
  const fords = [];
  const out = []; let s = 90, w = 180, n = -90, e = -180; nb = 0; let ptr = 0, last = -Infinity, sorted = true;
  for (const b of blobs(file)) { // pass 2: nodes
    block(b, { node(id, lat, lon, tags) {
      if (lat < s) s = lat; if (lat > n) n = lat; if (lon < w) w = lon; if (lon > e) e = lon;
      if (want.has(id)) want.set(id, [lat, lon]);
      if (tags) { const c = classify(tags); if (c) out.push(row(lat, lon, c, tags)); }
      if (nid) {
        let k = -1;
        if (sorted && id >= last) { last = id; while (ptr < nid && ids[ptr] < id) ptr++; if (ptr < nid && ids[ptr] === id) k = ptr; }
        else { sorted = false; k = find(id); }
        if (k >= 0) { la[k] = Math.round(lat * 1e6); lo[k] = Math.round(lon * 1e6); }
      }
      if (waterOut && isFordNode(tags)) fords.push([Math.round(lat * 1e6), Math.round(lon * 1e6)]);
    } });
    if (++nb % 200 === 0) progress('nodes', nb);
  }
  for (const wy of ways) {
    const pts = wy.pick.map(r => want.get(r)).filter(Boolean); if (!pts.length) continue;
    const lat = pts.reduce((a, p) => a + p[0], 0) / pts.length, lon = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    out.push(row(lat, lon, wy.c, wy.tags));
  }
  let water = null;
  if (waterOut) { progress('water', W.length); water = writeWater(waterOut, W, refs, find, la, lo, fords); }
  return { bbox: [s, w, n, e], items: out, ...(water ? { water } : {}) };
}

// Each cell file: {n: [names], w: [[kind, flags, id, nameIndex, ups, lat0, lon0, dlat, dlon, ...]], f: [[lat, lon]]}
// (ups: per point, tenths of a km of stream upstream; 0 for bridges and the like)
// (lines are cut into the runs that fall in that cell; coordinates in micro-degrees, deltas after the first point)
function writeWater(dir, W, refs, find, la, lo, fords) {
  const path = require('node:path');
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const cells = new Map(), cell = k => { let c = cells.get(k); if (!c) cells.set(k, c = { n: [], ni: new Map(), w: [], f: [] }); return c; };
  let lines = 0;
  // how much stream flows into each point: km of mapped rivers and streams upstream (ways are drawn downstream).
  // Node graph over all river/stream/canal nodes; edges follow each way; summed in topological order.
  const nid = la.length, M = (a, b) => { const dy = (la[b] - la[a]) * 0.11054, dx = (lo[b] - lo[a]) * 0.11132 * Math.cos(la[a] / 1e6 * Math.PI / 180); return Math.sqrt(dx * dx + dy * dy); };
  // a river never flows into a creek: water that came down a river isn't passed on along a stream's edge
  // (stops a creek drawn the wrong way at its mouth from picking up the whole river above)
  const outN = new Uint32Array(nid + 1), indeg = new Uint32Array(nid);
  for (const [st, cnt, kind] of W) if (kind < 10) { let p = -1; for (let i = 0; i < cnt; i++) { const k = find(refs[st + i]); if (k < 0 || la[k] === 0x7fffffff || k === p) continue; if (p >= 0) { outN[p + 1]++; indeg[k]++; } p = k; } }
  for (let i = 0; i < nid; i++) outN[i + 1] += outN[i];
  const tgt = new Uint32Array(outN[nid]), eriv = new Uint8Array(outN[nid]), fill = outN.slice(0, nid);
  for (const [st, cnt, kind] of W) if (kind < 10) { let p = -1; for (let i = 0; i < cnt; i++) { const k = find(refs[st + i]); if (k < 0 || la[k] === 0x7fffffff || k === p) continue; if (p >= 0) { eriv[fill[p]] = kind === 1 ? 1 : 0; tgt[fill[p]++] = k; } p = k; } }
  const up = new Float32Array(nid), riv = new Float32Array(nid); // metres upstream; the part of it that came down a river
  let q = []; for (let i = 0; i < nid; i++) if (!indeg[i] && outN[i + 1] > outN[i]) q.push(i);
  // where a stream splits (braided channels), its water is shared between the channels, so it adds back up to the same when they rejoin
  while (q.length) { const nq = []; for (const a of q) { const od = outN[a + 1] - outN[a]; for (let e = outN[a]; e < outN[a + 1]; e++) { const b = tgt[e], d = M(a, b);
    if (eriv[e]) { const w = up[a] / od + d; up[b] += w; riv[b] += w; } else up[b] += (up[a] - riv[a]) / od + d;
    if (--indeg[b] === 0) nq.push(b); } } q = nq; }
  for (const [st, cnt, kind, fl, id, name] of W) {
    const A = [], O = [], U = [];
    for (let i = 0; i < cnt; i++) { const k = find(refs[st + i]); if (k < 0 || la[k] === 0x7fffffff) continue; if (A.length && A[A.length - 1] === la[k] && O[O.length - 1] === lo[k]) continue; A.push(la[k]); O.push(lo[k]); U.push(kind < 10 ? Math.round(up[k] / 100) : 0); }
    if (A.length < 2) continue;
    const keep = kind < 10 ? simplify(A, O, 30) : [...A.keys()]; // ~3 m for rivers and streams; bridges kept whole
    const pa = keep.map(i => A[i]), po = keep.map(i => O[i]), pu = keep.map(i => U[i]);
    const runs = new Map(); // cell -> {last segment, current run}
    for (let i = 0; i + 1 < pa.length; i++) {
      const s0 = Math.floor(Math.min(pa[i], pa[i + 1]) / 1e6 / CELL), s1 = Math.floor(Math.max(pa[i], pa[i + 1]) / 1e6 / CELL);
      const w0 = Math.floor(Math.min(po[i], po[i + 1]) / 1e6 / CELL), w1 = Math.floor(Math.max(po[i], po[i + 1]) / 1e6 / CELL);
      for (let y = s0; y <= s1; y++) for (let x = w0; x <= w1; x++) {
        const key = y + '_' + x; let r = runs.get(key);
        if (r && r.seg === i - 1) { r.pts.push(pa[i + 1], po[i + 1]); r.up.push(pu[i + 1]); r.seg = i; }
        else { if (r) flush(key, r); r = { seg: i, pts: [pa[i], po[i], pa[i + 1], po[i + 1]], up: [pu[i], pu[i + 1]] }; runs.set(key, r); }
      }
    }
    for (const [key, r] of runs) flush(key, r);
    lines++;
    function flush(key, r) {
      const c = cell(key); let ni = -1;
      if (name) { ni = c.ni.get(name); if (ni == null) { ni = c.n.length; c.n.push(name); c.ni.set(name, ni); } }
      const row = [kind, fl, id, ni, kind < 10 ? r.up : 0, r.pts[0], r.pts[1]];
      for (let i = 2; i < r.pts.length; i += 2) row.push(r.pts[i] - r.pts[i - 2], r.pts[i + 1] - r.pts[i - 1]);
      c.w.push(row); r.pts = []; r.up = [];
    }
  }
  for (const f of fords) cell(cellKey(f[0], f[1])).f.push(f);
  for (const [key, c] of cells) fs.writeFileSync(path.join(dir, key + '.json.gz'), zlib.gzipSync(JSON.stringify({ n: c.n, w: c.w, f: c.f })));
  return { cells: cells.size, lines, fords: fords.length };
}
function row(lat, lon, c, t) {
  const o = { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6, k: c[0], l: c[1], n: t.name || t.ref || '' };
  if (t.ref && t.name) o.r = t.ref; if (t.reservation) o.res = t.reservation;
  return o;
}

module.exports = { index, classify, blobs, block, CELL };
