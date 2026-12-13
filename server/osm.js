'use strict';
// Local OpenStreetMap data for campsites and place search.
// Downloads region extracts from Geofabrik (monthly), indexes them in a worker thread
// (server/osmpbf.js), and keeps the small index in memory. No outside service is
// needed to look things up once a region is ready.
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const https = require('node:https');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const CELL_DEG = 0.1; // must match osmpbf.js CELL

if (!isMainThread) { // ---- indexing worker ----
  const { index } = require('./osmpbf.js');
  let last = 0;
  const r = index(workerData.file, (stage, n) => { if (Date.now() - last > 2000) { last = Date.now(); parentPort.postMessage({ progress: stage + ' ' + n }); } }, workerData.water || null);
  parentPort.postMessage({ done: r });
  return;
}

module.exports = function osm({ DATA, log, UA }) {
  const DIR = path.join(DATA, 'osm');
  const BASE = (process.env.OSM_EXTRACT_URL || 'https://download.geofabrik.de').replace(/\/+$/, '');
  const REGIONS = (process.env.OSM_REGIONS || 'north-america/canada/british-columbia,north-america/canada/alberta,north-america/canada/saskatchewan,north-america/us/washington,north-america/us/idaho,north-america/us/montana').split(',').map(s => s.trim()).filter(Boolean);
  const REFRESH = +(process.env.OSM_REFRESH_DAYS || 30) * 864e5;
  const slug = r => r.split('/').pop();
  const WATER_V = 3, waterDir = r => path.join(DIR, 'water', slug(r));
  const waterMeta = r => { try { const m = JSON.parse(fs.readFileSync(path.join(waterDir(r), 'meta.json'), 'utf8')); return m.v === WATER_V ? m : null; } catch (e) { return null; } };
  const st = {}; // region -> {state, got, total, items, built, error}
  const loaded = new Map(); // region -> {bbox, items}
  let grid = new Map(), all = [];
  for (const r of REGIONS) st[r] = { state: 'waiting' };

  function rebuildViews() {
    grid = new Map(); all = [];
    for (const d of loaded.values()) for (const it of d.items) {
      all.push(it);
      if (it.k === 'camp' || it.k === 'hut') { const key = Math.floor(it.lat / .25) + '_' + Math.floor(it.lon / .25); if (!grid.has(key)) grid.set(key, []); grid.get(key).push(it); }
    }
    for (const it of all) if (!it.s) it.s = norm(it.n);
  }
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

  async function load(r) {
    const wm = waterMeta(r); if (wm) st[r].water = { built: wm.built, cells: wm.cells, lines: wm.lines, fords: wm.fords };
    try { const d = JSON.parse(await fsp.readFile(path.join(DIR, slug(r) + '.json'), 'utf8')); loaded.set(r, d); Object.assign(st[r], { state: 'ready', items: d.items.length, built: d.built }); return d; } catch (e) { return null; }
  }
  function download(r) {
    const file = path.join(DIR, slug(r) + '.osm.pbf'), tmp = file + '.part', s = st[r];
    return new Promise((ok, no) => {
      const get = (url, hops) => (url.startsWith('http:') ? require('node:http') : https).get(url, { headers: { 'User-Agent': UA }, timeout: 120000 }, res => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && hops < 5) { res.resume(); return get(new URL(res.headers.location, url).toString(), hops + 1); }
        if (res.statusCode !== 200) { res.resume(); return no(new Error('HTTP ' + res.statusCode)); }
        s.total = +(res.headers['content-length'] || 0); s.got = 0;
        const out = fs.createWriteStream(tmp);
        res.on('data', c => { s.got += c.length; }); res.pipe(out);
        out.on('finish', () => { if (s.total && s.got !== s.total) return no(new Error('download cut short')); fs.rename(tmp, file, e => e ? no(e) : ok(file)); });
        out.on('error', no); res.on('error', no);
      }).on('timeout', function () { this.destroy(new Error('timed out')); }).on('error', no);
      get(`${BASE}/${r}-latest.osm.pbf`, 0);
    });
  }
  function indexFile(r, file) {
    return new Promise((ok, no) => {
      const w = new Worker(__filename, { workerData: { file, water: waterDir(r) + '.part' }, resourceLimits: { maxOldGenerationSizeMb: 6144 } });
      w.on('message', m => { if (m.progress) st[r].progress = m.progress; if (m.done) ok(m.done); });
      w.on('error', no); w.on('exit', c => { if (c) no(new Error('indexer stopped (' + c + ')')); });
    });
  }
  async function refresh(r) {
    const s = st[r], jf = path.join(DIR, slug(r) + '.json');
    try {
      let fresh = false; try { fresh = Date.now() - (await fsp.stat(jf)).mtimeMs < REFRESH; } catch (e) { }
      if (fresh && !waterMeta(r)) fresh = false; // made before water crossings: index it again
      if (fresh && loaded.has(r)) return;
      if (fresh && await load(r)) { rebuildViews(); return; }
      await fsp.mkdir(DIR, { recursive: true });
      s.state = 'downloading'; s.error = null; log('osm: downloading', r);
      const file = await download(r);
      s.state = 'indexing'; log('osm: indexing', r, Math.round(s.got / 1e6) + ' MB');
      const d = await indexFile(r, file);
      d.built = new Date().toISOString(); d.region = r;
      const water = d.water; delete d.water;
      if (water) { const wd = waterDir(r); await fsp.writeFile(path.join(wd + '.part', 'meta.json'), JSON.stringify({ v: WATER_V, built: d.built, ...water })); await fsp.rm(wd, { recursive: true, force: true }); await fsp.rename(wd + '.part', wd); s.water = { built: d.built, ...water }; CELLS.clear(); }
      await fsp.writeFile(jf + '.part', JSON.stringify(d)); await fsp.rename(jf + '.part', jf);
      await fsp.rm(file, { force: true }); // the index is all we keep; the extract comes again next month
      loaded.set(r, d); Object.assign(s, { state: 'ready', items: d.items.length, built: d.built, progress: null });
      rebuildViews(); log('osm: ready', r, d.items.length, 'places');
    } catch (e) {
      s.error = String(e.message || e); s.state = loaded.has(r) ? 'ready' : 'failed'; log('osm:', r, 'failed:', s.error);
    }
  }
  let running = false;
  async function cycle() { if (running) return; running = true; try { for (const r of REGIONS) await refresh(r); } finally { running = false; } }
  (async () => { for (const r of REGIONS) await load(r); rebuildViews(); setTimeout(cycle, 20e3); setInterval(cycle, 24 * 3600e3); })();

  // a view is covered when every point of a 5x5 grid over it lies inside some loaded region (so views across a border, e.g. Alberta/BC, still count)
  const inAny = (la, lo) => [...loaded.values()].some(d => d.bbox && la >= d.bbox[0] - 1e-9 && lo >= d.bbox[1] - 1e-9 && la <= d.bbox[2] + 1e-9 && lo <= d.bbox[3] + 1e-9);
  const covers = (s, w, n, e) => { for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) if (!inAny(s + (n - s) * i / 4, w + (e - w) * j / 4)) return false; return loaded.size > 0; };
  function campsites(s, w, n, e) {
    if (!covers(s, w, n, e)) return null;
    const out = [];
    for (let i = Math.floor(s / .25); i <= Math.floor(n / .25); i++) for (let j = Math.floor(w / .25); j <= Math.floor(e / .25); j++)
      for (const it of grid.get(i + '_' + j) || []) if (it.lat >= s && it.lat <= n && it.lon >= w && it.lon <= e)
        out.push({ lat: it.lat, lon: it.lon, name: it.n, kind: it.k === 'hut' ? 'hut' : /Backcountry/.test(it.l) ? 'backcountry' : 'camp', ref: it.r || '', res: it.res || '' });
    return out;
  }
  const PRI = { trailhead: 0, camp: 1, hut: 1, lake: 2, peak: 2, pass: 2, falls: 2, glacier: 3, view: 3, ranger: 3, place: 4 };
  function search(q, lat, lon) {
    const t = norm(q).split(' ').filter(Boolean); if (!t.length) return [];
    const near = isFinite(lat) && isFinite(lon), cos = Math.cos((lat || 0) * Math.PI / 180), res = [];
    for (const it of all) {
      if (!t.every(x => it.s.includes(x))) continue;
      const km = near ? Math.hypot(it.lat - lat, (it.lon - lon) * cos) * 111.2 : 0;
      const exact = it.s === t.join(' '), start = it.s.startsWith(t[0]);
      res.push({ it, km, score: (exact ? 0 : start ? 1 : 2) * 30 + (PRI[it.k] ?? 4) * 8 + Math.log10(1 + km) * 25 });
    }
    res.sort((a, b) => a.score - b.score);
    const seen = new Set(), out = [];
    for (const r of res) { const k = r.it.n + '|' + r.it.k + '|' + Math.round(r.it.lat * 100) + '|' + Math.round(r.it.lon * 100); if (seen.has(k)) continue; seen.add(k); out.push({ name: r.it.n, kind: r.it.k, label: r.it.l, lat: r.it.lat, lon: r.it.lon, ref: r.it.r || '', km: near ? Math.round(r.km) : null }); if (out.length >= 12) break; }
    return out;
  }

  // ---------- water crossings along a route ----------
  // cells are read from disk when needed and kept in memory (most recent 400)
  const CELLS = new Map();
  function cellRows(key) {
    let c = CELLS.get(key); if (c) { CELLS.delete(key); CELLS.set(key, c); return c; }
    c = { w: [], f: [] };
    for (const r of REGIONS) {
      if (!st[r].water) continue;
      let d; try { d = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(waterDir(r), key + '.json.gz')))); } catch (e) { continue; }
      for (const row of d.w) {
        const n = (row.length - 5) / 2, la = new Int32Array(n), lo = new Int32Array(n), up = row[4] || null;
        la[0] = row[5]; lo[0] = row[6]; for (let i = 1; i < n; i++) { la[i] = la[i - 1] + row[5 + i * 2]; lo[i] = lo[i - 1] + row[6 + i * 2]; }
        let s = 9e9, w = 9e9, nn = -9e9, e = -9e9; for (let i = 0; i < n; i++) { if (la[i] < s) s = la[i]; if (la[i] > nn) nn = la[i]; if (lo[i] < w) w = lo[i]; if (lo[i] > e) e = lo[i]; }
        c.w.push({ k: row[0], fl: row[1], id: row[2], name: row[3] >= 0 ? d.n[row[3]] : '', la, lo, up, s, w, n: nn, e });
      }
      for (const f of d.f) c.f.push(f);
    }
    CELLS.set(key, c); if (CELLS.size > 400) CELLS.delete(CELLS.keys().next().value);
    return c;
  }
  const waterReady = (la, lo) => REGIONS.some(r => { const d = loaded.get(r); return st[r].water && d && d.bbox && la >= d.bbox[0] && lo >= d.bbox[1] && la <= d.bbox[2] && lo <= d.bbox[3]; });
  // size from km of mapped streams flowing into the crossing (a rough stand-in for how much water)
  const SIZE_BIG = +process.env.WATER_BIG_KM || 30, SIZE_MID = +process.env.WATER_MID_KM || 5;
  const KINDS = { 1: 'river', 2: 'stream', 3: 'canal' }, RANK = { 1: 3, 3: 2, 2: 1 };
  // pts: [[lat, lon], ...] along the route. Returns {covered, partial, list:[{i, f, lat, lon, kind, name, how, seasonal}]}
  function crossings(pts, diag) {
    const P = pts.map(p => [Math.round(p[0] * 1e6), Math.round(p[1] * 1e6)]), N = P.length;
    let inside = 0, checked = 0; for (let i = 0; i < N; i += Math.max(1, Math.floor(N / 200))) { checked++; if (waterReady(P[i][0] / 1e6, P[i][1] / 1e6)) inside++; }
    if (!inside) return { covered: false, partial: false, list: [] };
    const lat0 = P.reduce((a, p) => a + p[0], 0) / N / 1e6, KX = 0.11132 * Math.cos(lat0 * Math.PI / 180), KY = 0.11054; // metres per micro-degree
    const cum = [0]; for (let i = 1; i < N; i++) cum.push(cum[i - 1] + Math.hypot((P[i][1] - P[i - 1][1]) * KX, (P[i][0] - P[i - 1][0]) * KY));
    const hits = [], CD = CELL_DEG * 1e6;
    for (let i = 0; i + 1 < N; i++) {
      const a = P[i], b = P[i + 1]; if (a[0] === b[0] && a[1] === b[1]) continue;
      const s = Math.min(a[0], b[0]), nn = Math.max(a[0], b[0]), w = Math.min(a[1], b[1]), e = Math.max(a[1], b[1]);
      for (let y = Math.floor(s / CD); y <= Math.floor(nn / CD); y++) for (let x = Math.floor(w / CD); x <= Math.floor(e / CD); x++) {
        for (const r of cellRows(y + '_' + x).w) {
          if (r.k >= 10 || r.s > nn || r.n < s || r.w > e || r.e < w) continue;
          for (let j = 0; j + 1 < r.la.length; j++) {
            // segment a-b against c-d, in metres around a
            const ux = (b[1] - a[1]) * KX, uy = (b[0] - a[0]) * KY, cx = (r.lo[j] - a[1]) * KX, cy = (r.la[j] - a[0]) * KY, vx = (r.lo[j + 1] - r.lo[j]) * KX, vy = (r.la[j + 1] - r.la[j]) * KY;
            const den = ux * vy - uy * vx; if (!den) continue;
            const t = (cx * vy - cy * vx) / den, u = (cx * uy - cy * ux) / den;
            if (t < 0 || t >= 1 || u < 0 || u > 1) continue;
            const upKm = r.up ? r.up[j] / 10 + u * Math.hypot(vx, vy) / 1000 : 0;
            hits.push({ i, f: t, m: cum[i] + t * (cum[i + 1] - cum[i]), la: a[0] + (b[0] - a[0]) * t, lo: a[1] + (b[1] - a[1]) * t, r, up: upKm });
          }
        }
      }
    }
    hits.sort((p, q) => p.m - q.m);
    // one crossing per stream: the same stream again within 250 m of route (a trail beside a winding creek), or any crossing within 30 m of the last
    const kept = [], lastById = new Map();
    for (const h of hits) {
      const prev = lastById.get(h.r.id); lastById.set(h.r.id, h.m);
      if (prev != null && h.m - prev < 250) continue;
      const k = kept[kept.length - 1];
      if (k && h.m - k.m < 30) { if (RANK[h.r.k] > RANK[k.r.k] || (RANK[h.r.k] === RANK[k.r.k] && h.up > k.up)) kept[kept.length - 1] = h; continue; }
      kept.push(h);
    }
    const list = kept.map(h => {
      const near = []; const cy = Math.floor(h.la / CD), cx = Math.floor(h.lo / CD);
      for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) near.push(cellRows(y + '_' + x));
      const distTo = (r, qa, qo) => { let best = 1e9; for (let j = 0; j < r.la.length; j++) {
        const px = (qo - r.lo[j]) * KX, py = (qa - r.la[j]) * KY;
        if (j + 1 < r.la.length) { const dx = (r.lo[j + 1] - r.lo[j]) * KX, dy = (r.la[j + 1] - r.la[j]) * KY, L = dx * dx + dy * dy; const u = L ? Math.max(0, Math.min(1, (px * dx + py * dy) / L)) : 0; best = Math.min(best, Math.hypot(px - u * dx, py - u * dy)); }
        else best = Math.min(best, Math.hypot(px, py)); } return best; }, dist = r => distTo(r, h.la, h.lo);
      const box = (r, m) => !(r.s > h.la + m / KY || r.n < h.la - m / KY || r.w > h.lo + m / KX || r.e < h.lo - m / KX);
      // the route's own points within 80 m either side of the crossing (a bridge the trail is on, when the stream is drawn a little off)
      const rp = []; for (let k = h.i; k >= 0 && h.m - cum[k] <= 80; k--) rp.push(P[k]); for (let k = h.i + 1; k < N && cum[k] - h.m <= 80; k++) rp.push(P[k]);
      const onRoute = (r, m) => rp.some(q => { if (r.s > q[0] + m / KY || r.n < q[0] - m / KY || r.w > q[1] + m / KX || r.e < q[1] - m / KX) return false; return distTo(r, q[0], q[1]) <= m; });
      const has = (k, m, mr) => near.some(c => c.w.some(r => r.k === k && ((box(r, m) && dist(r) <= m) || onRoute(r, mr))));
      let how = 'none';
      if (h.r.fl & 2) how = 'culvert';
      else if (has(10, 30, 12)) how = 'bridge';
      else if (has(12, 40, 15)) how = 'cable';
      else if (has(13, 80, 30)) how = 'ferry';
      else if (has(11, 25, 12) || near.some(c => c.f.some(f => Math.hypot((f[1] - h.lo) * KX, (f[0] - h.la) * KY) <= 40))) how = 'ford';
      const why = diag && how === 'none' ? [10, 11, 12, 13].map(k => { let b = 1e9; for (const c of near) for (const r of c.w) if (r.k === k) b = Math.min(b, dist(r)); return b < 1e9 ? { bridge: 'bridge', 11: 'ford', 12: 'cable', 13: 'ferry' }[k === 10 ? 'bridge' : k] + ' ' + Math.round(b) + ' m' : ''; }).filter(Boolean).join(', ') : '';
      const up = Math.round(h.up * 10) / 10, size = h.r.k === 1 || up >= SIZE_BIG ? 'big' : up >= SIZE_MID ? 'medium' : 'small';
      return { ...(why ? { why } : {}), up, size, i: h.i, f: Math.round(h.f * 1000) / 1000, lat: h.la / 1e6, lon: h.lo / 1e6, kind: KINDS[h.r.k], name: h.r.name, how, seasonal: !!(h.r.fl & 1) };
    });
    // a ferry ride passes side streams too: keep one crossing per ferry (the river, or the named one)
    const out = [];
    list.forEach((c, k) => {
      const p = out[out.length - 1];
      if (p && p.how === 'ferry' && c.how === 'ferry' && kept[k].m - p._m < 1500) { const better = (c.kind === 'river') - (p.kind === 'river') || !!c.name - !!p.name; if (better > 0) out[out.length - 1] = { ...c, _m: p._m }; return; }
      out.push({ ...c, _m: kept[k].m });
    });
    out.forEach(c => delete c._m);
    return { covered: true, partial: inside < checked, list: out };
  }
  function status() { return { regions: REGIONS.map(r => ({ region: r, ...st[r], got: st[r].got, total: st[r].total })), places: all.length, waterCells: CELLS.size }; }
  return { campsites, search, status, crossings, ready: () => all.length > 0, waterReady: () => REGIONS.some(r => st[r].water), refresh: cycle };
};
