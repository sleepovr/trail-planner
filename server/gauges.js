'use strict';
// River gauges (water level and flow) for named crossings, from Environment and Climate Change Canada's
// open hydrometric service (api.weather.gc.ca, Open Government Licence - Canada).
// For each crossing: the nearest active real-time station on a river or creek with the same name,
// its latest reading, and the usual monthly flow there (median of the monthly means of past years).
const fs = require('node:fs'), fsp = fs.promises, path = require('node:path');

module.exports = ({ DATA, guardedGet, log }) => {
  const DIR = path.join(DATA, 'gauges'), API = 'https://api.weather.gc.ca/collections/';
  const HOSTS = new Set(['api.weather.gc.ca']);
  const DAY = 864e5, mem = new Map(); // short-lived results in memory

  async function getJSON(url) {
    const r = await guardedGet(url, { hosts: HOSTS, accept: 'application/geo+json, application/json', timeout: 20000, max: 40e6 });
    if (r.status && r.status >= 400) throw new Error('the water service answered ' + r.status);
    return JSON.parse(r.body.toString('utf8'));
  }
  async function cached(file, maxAge, make) {
    const f = path.join(DIR, file);
    try { const st = await fsp.stat(f); if (Date.now() - st.mtimeMs < maxAge) return JSON.parse(await fsp.readFile(f, 'utf8')); } catch (e) { }
    const v = await make(); await fsp.mkdir(DIR, { recursive: true }); await fsp.writeFile(f, JSON.stringify(v)); return v;
  }
  const once = (key, ms, make) => { const m = mem.get(key); if (m && Date.now() - m.at < ms) return m.p; const p = make(); mem.set(key, { at: Date.now(), p }); p.catch(() => mem.delete(key)); if (mem.size > 500) mem.delete(mem.keys().next().value); return p; };

  // stations in a 1° square, kept 7 days
  const stationsIn = (y, x) => once('st' + y + '_' + x, 36e5, () => cached(`stations-${y}_${x}.json`, 7 * DAY, async () => {
    const j = await getJSON(`${API}hydrometric-stations/items?f=json&limit=2000&bbox=${x},${y},${x + 1},${y + 1}`);
    return (j.features || []).map(f => ({ id: f.properties.STATION_NUMBER, name: f.properties.STATION_NAME || '', rt: +f.properties.REAL_TIME === 1, active: /active/i.test(f.properties.STATUS_EN || ''), area: f.properties.DRAINAGE_AREA_GROSS || null, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }))
      .filter(s => s.id && s.rt && s.active);
  }));

  // latest reading in the last 2 days, kept 15 minutes
  const latest = id => once('rt' + id, 15 * 6e4, async () => {
    const since = new Date(Date.now() - 2 * DAY).toISOString().replace(/\.\d+Z$/, 'Z');
    const j = await getJSON(`${API}hydrometric-realtime/items?f=json&limit=1000&STATION_NUMBER=${encodeURIComponent(id)}&datetime=${since}/..`);
    let best = null;
    for (const f of j.features || []) { const p = f.properties, t = Date.parse(p.DATETIME); if (!best || t > best.t) best = { t, level: p.LEVEL ?? null, flow: p.DISCHARGE ?? null }; }
    return best;
  });

  // usual flow and level for each month: median of past years' monthly means, kept 30 days
  const months = id => once('mm' + id, 36e5, () => cached(`months-${id}.json`, 30 * DAY, async () => {
    const j = await getJSON(`${API}hydrometric-monthly-mean/items?f=json&limit=3000&STATION_NUMBER=${encodeURIComponent(id)}`);
    const by = {}; for (const f of j.features || []) { const p = f.properties, m = +String(p.DATE || '').slice(5, 7); if (!m) continue; (by[m] = by[m] || { f: [], l: [] }); if (p.MONTHLY_MEAN_DISCHARGE != null) by[m].f.push(p.MONTHLY_MEAN_DISCHARGE); if (p.MONTHLY_MEAN_LEVEL != null) by[m].l.push(p.MONTHLY_MEAN_LEVEL); }
    const med = a => { if (!a.length) return null; a.sort((p, q) => p - q); const k = a.length >> 1; return a.length % 2 ? a[k] : (a[k - 1] + a[k]) / 2; };
    const out = {}; for (const m in by) out[m] = { flow: med(by[m].f), level: med(by[m].l), years: Math.max(by[m].f.length, by[m].l.length) };
    return out;
  }));

  // "Cullite Creek - qawšadt" → "CULLITE CREEK"; accents off; one space
  const norm = s => String(s || '').split(' - ')[0].normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const km = (a, b, c, d) => { const r = x => x * Math.PI / 180, h = Math.sin(r(c - a) / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(r(d - b) / 2) ** 2; return 12742 * Math.asin(Math.sqrt(h)); };

  async function forCrossing({ name, lat, lon }) {
    const n = norm(name); if (n.length < 4) return { name, station: null };
    const ys = [Math.floor(lat) - 1, Math.floor(lat), Math.floor(lat) + 1], xs = [Math.floor(lon) - 1, Math.floor(lon), Math.floor(lon) + 1];
    let all = []; for (const y of ys) for (const x of xs) { try { all = all.concat(await stationsIn(y, x)); } catch (e) { if (y === Math.floor(lat) && x === Math.floor(lon)) throw e; } }
    const same = all.filter(s => { const sn = norm(s.name); return sn === n || sn.startsWith(n + ' '); })
      .map(s => ({ ...s, km: km(lat, lon, s.lat, s.lon) })).filter(s => s.km <= 80).sort((a, b) => a.km - b.km);
    if (!same.length) return { name, station: null };
    const s = same[0];
    const [now, mm] = await Promise.all([latest(s.id).catch(e => { log('gauge reading', s.id, e.message); return null; }), months(s.id).catch(e => { log('gauge months', s.id, e.message); return null; })]);
    return { name, station: { id: s.id, name: s.name, km: Math.round(s.km * 10) / 10, area: s.area }, now, months: mm, url: `https://wateroffice.ec.gc.ca/report/real_time_e.html?stn=${encodeURIComponent(s.id)}` };
  }

  // items: [{name, lat, lon}] (named crossings; at most 25)
  async function lookup(items) {
    const out = [];
    for (const it of items.slice(0, 25)) {
      if (!(Math.abs(it.lat) <= 90 && Math.abs(it.lon) <= 180) || typeof it.name !== 'string') continue;
      if (it.lat < 41.5 || it.lat > 84 || it.lon < -142 || it.lon > -52) { out.push({ name: it.name, station: null, outside: true }); continue; } // Canada only for now
      try { out.push(await forCrossing(it)); } catch (e) { out.push({ name: it.name, station: null, error: 'The water service didn\'t answer. Try again later.' }); log('gauges:', e.message); }
    }
    return out;
  }
  return { lookup, norm };
};
