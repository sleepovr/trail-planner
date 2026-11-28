'use strict';
// Park boundaries for all of Canada (Canadian Protected and Conserved Areas Database)
// and US National Park Service units, downloaded by the server itself and refreshed monthly.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const CPCAD = 'https://maps-cartes.ec.gc.ca/arcgis/rest/services/CWS_SCF/CPCAD/MapServer/0';
const NPS = 'https://services1.arcgis.com/fBc8EJBxQRMcHlei/arcgis/rest/services/NPS_Land_Resources_Division_Boundary_and_Tract_Data_Service/FeatureServer/2';
const PROV = { 1: 'AB', 2: 'BC', 3: 'MB', 4: 'NB', 5: 'NL', 6: 'NT', 7: 'NS', 8: 'NU', 9: 'ON', 10: 'PE', 11: 'QC', 12: 'SK', 13: 'YT' };
const TOL = 0.0003; // degrees, about 20-30 m
const REFRESH_MS = 30 * 864e5;

module.exports = function parks({ DATA, guardedGet, log }) {
  const dir = path.join(DATA, 'parks');
  const FILE = path.join(dir, 'wide.json');
  let db = [], grid = new Map();
  const state = { built: null, sources: {}, counts: {}, building: false, error: '' };

  function index(list) {
    db = list; grid = new Map();
    list.forEach((e, i) => {
      const [x0, y0, x1, y1] = e.b;
      for (let x = Math.floor(x0); x <= Math.floor(x1); x++) for (let y = Math.floor(y0); y <= Math.floor(y1); y++) {
        const k = x + ',' + y; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i);
      }
    });
  }
  function load() {
    try {
      const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
      index(j.parks || []); Object.assign(state, { built: j.built, sources: j.sources || {}, counts: j.counts || {} });
      log('park boundaries loaded:', db.length, 'areas, built', j.built);
    } catch (e) { if (e.code !== 'ENOENT') log('park boundaries unreadable:', e.message); }
  }

  async function arcgis(base, where, fields) {
    const out = []; let off = 0;
    for (let page = 0; page < 200; page++) {
      const q = new URLSearchParams({ where, outFields: fields, f: 'geojson', outSR: '4326', returnGeometry: 'true',
        maxAllowableOffset: String(TOL), geometryPrecision: '5', resultOffset: String(off), resultRecordCount: '1000', orderByFields: 'OBJECTID' });
      let j = null, last = null;
      for (let t = 0; t < 4 && !j; t++) {
        try { j = JSON.parse((await guardedGet(base + '/query?' + q, { max: 300e6 })).body.toString('utf8')); if (j.error) throw new Error(JSON.stringify(j.error).slice(0, 200)); }
        catch (e) { last = e; j = null; await new Promise(r => setTimeout(r, 5000 * (t + 1))); }
      }
      if (!j) throw last;
      const fs_ = j.features || [];
      out.push(...fs_); off += fs_.length;
      const more = j.exceededTransferLimit || (j.properties && j.properties.exceededTransferLimit);
      if (!fs_.length || (!more && fs_.length < 1000)) break;
    }
    return out;
  }
  function pack(geom) {
    if (!geom) return null;
    const list = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];
    const polys = []; let x0 = 180, y0 = 90, x1 = -180, y1 = -90;
    for (const p of list) {
      const rings = p.map(r => r.map(([x, y]) => { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; return [Math.round(x * 1e4) / 1e4, Math.round(y * 1e4) / 1e4]; })).filter(r => r.length >= 4);
      if (rings.length) polys.push(rings);
    }
    return polys.length ? { g: polys, b: [x0, y0, x1, y1].map(v => Math.round(v * 1e4) / 1e4) } : null;
  }
  const tcase = s => s && s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s(\-\/])([a-z])/g, (m, a, c) => a + c.toUpperCase()).replace(/\b(And|Of|The|De|Du|La|Des)\b/g, w => w.toLowerCase()).replace(/^./, c => c.toUpperCase()) : s;

  async function build() {
    if (state.building) return;
    state.building = true; state.error = '';
    const old = new Map(); for (const e of db) { if (!old.has(e.k === 'us' ? 'us' : 'ca')) old.set(e.k === 'us' ? 'us' : 'ca', []); old.get(e.k === 'us' ? 'us' : 'ca').push(e); }
    const parksOut = [], sources = {}, counts = {};
    const source = async (name, fn) => {
      try { const r = await fn(); parksOut.push(...r); sources[name] = new Date().toISOString().slice(0, 10); counts[name] = r.length; log('parks source', name, r.length); }
      catch (e) { const keep = old.get(name) || []; parksOut.push(...keep); sources[name] = 'failed, kept previous (' + e.message.slice(0, 120) + ')'; counts[name] = keep.length; state.error += name + ': ' + e.message + '; '; log('parks source FAILED', name, e.message); }
    };
    await source('ca', async () => {
      const feats = await arcgis(CPCAD, "BIOME='T' AND STATUS<>0 AND GOV_TYPE IN (1,2)", 'NAME_E,TYPE_E,LOC,MGMT_E,PROVIDER');
      const out = [];
      for (const f of feats) {
        const p = f.properties || {}, name = (p.NAME_E || '').trim(); if (!name) continue;
        const g = pack(f.geometry); if (!g) continue;
        const pc = +p.PROVIDER === 71 || /parks canada/i.test(p.MGMT_E || '');
        const fed = !pc && /environment|fisheries|government of canada|agriculture|national capital/i.test(p.MGMT_E || '');
        out.push({ n: tcase(name), k: pc ? 'np' : fed ? 'fed' : 'pp', p: PROV[+p.LOC] || '', t: (p.TYPE_E || '').trim(), ...g });
      }
      if (out.length < 500) throw new Error('only ' + out.length + ' areas returned');
      return out;
    });
    await source('us', async () => {
      const feats = await arcgis(NPS, '1=1', 'UNIT_NAME,UNIT_TYPE,STATE');
      const out = [];
      for (const f of feats) {
        const p = f.properties || {}, name = (p.UNIT_NAME || '').trim(); if (!name) continue;
        const g = pack(f.geometry); if (!g) continue;
        out.push({ n: name, k: 'us', p: (p.STATE || '').trim(), t: (p.UNIT_TYPE || '').trim(), ...g });
      }
      if (out.length < 100) throw new Error('only ' + out.length + ' units returned');
      return out;
    });
    try {
      if (parksOut.length) {
        await fsp.mkdir(dir, { recursive: true });
        const built = new Date().toISOString();
        const tmp = FILE + '.tmp';
        await fsp.writeFile(tmp, JSON.stringify({ built, sources, counts, parks: parksOut }));
        await fsp.rename(tmp, FILE);
        index(parksOut); Object.assign(state, { built, sources, counts });
      }
    } catch (e) { state.error += 'save: ' + e.message; }
    state.building = false;
  }

  function inRings(polys, x, y) {
    let inside = false;
    for (const rings of polys) for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const xi = r[i][0], yi = r[i][1], xj = r[j][0], yj = r[j][1];
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }
  function lookup(pts) {
    const seen = new Set(), hits = [];
    for (const [lat, lon] of pts.slice(0, 600)) {
      if (!isFinite(lat) || !isFinite(lon)) continue;
      for (const i of grid.get(Math.floor(lon) + ',' + Math.floor(lat)) || []) {
        if (seen.has(i)) continue;
        const e = db[i], [x0, y0, x1, y1] = e.b;
        if (lon < x0 || lon > x1 || lat < y0 || lat > y1) continue;
        if (inRings(e.g, lon, lat)) { seen.add(i); hits.push({ n: e.n, k: e.k, p: e.p, t: e.t }); }
      }
    }
    return hits;
  }

  load();
  const due = () => !state.built || Date.now() - Date.parse(state.built) > REFRESH_MS;
  setTimeout(() => { if (due()) build(); }, 15000);
  setInterval(() => { if (due()) build(); }, 6 * 3600e3).unref();

  return {
    status: () => ({ ...state, areas: db.length }),
    lookup: pts => ({ built: state.built, building: state.building, hits: lookup(pts) }),
    rebuild: () => { build(); return { started: true }; },
  };
};
