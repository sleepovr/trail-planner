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

if (!isMainThread) { // ---- indexing worker ----
  const { index } = require('./osmpbf.js');
  let last = 0;
  const r = index(workerData.file, (stage, n) => { if (Date.now() - last > 2000) { last = Date.now(); parentPort.postMessage({ progress: stage + ' ' + n }); } });
  parentPort.postMessage({ done: r });
  return;
}

module.exports = function osm({ DATA, log, UA }) {
  const DIR = path.join(DATA, 'osm');
  const BASE = (process.env.OSM_EXTRACT_URL || 'https://download.geofabrik.de').replace(/\/+$/, '');
  const REGIONS = (process.env.OSM_REGIONS || 'north-america/canada/british-columbia,north-america/canada/alberta,north-america/canada/saskatchewan,north-america/us/washington,north-america/us/idaho,north-america/us/montana').split(',').map(s => s.trim()).filter(Boolean);
  const REFRESH = +(process.env.OSM_REFRESH_DAYS || 30) * 864e5;
  const slug = r => r.split('/').pop();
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
      const w = new Worker(__filename, { workerData: { file }, resourceLimits: { maxOldGenerationSizeMb: 3072 } });
      w.on('message', m => { if (m.progress) st[r].progress = m.progress; if (m.done) ok(m.done); });
      w.on('error', no); w.on('exit', c => { if (c) no(new Error('indexer stopped (' + c + ')')); });
    });
  }
  async function refresh(r) {
    const s = st[r], jf = path.join(DIR, slug(r) + '.json');
    try {
      let fresh = false; try { fresh = Date.now() - (await fsp.stat(jf)).mtimeMs < REFRESH; } catch (e) { }
      if (fresh && loaded.has(r)) return;
      if (fresh && await load(r)) { rebuildViews(); return; }
      await fsp.mkdir(DIR, { recursive: true });
      s.state = 'downloading'; s.error = null; log('osm: downloading', r);
      const file = await download(r);
      s.state = 'indexing'; log('osm: indexing', r, Math.round(s.got / 1e6) + ' MB');
      const d = await indexFile(r, file);
      d.built = new Date().toISOString(); d.region = r;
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
  function status() { return { regions: REGIONS.map(r => ({ region: r, ...st[r], got: st[r].got, total: st[r].total })), places: all.length }; }
  return { campsites, search, status, ready: () => all.length > 0, refresh: cycle };
};
