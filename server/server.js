'use strict';
// Trippin' in the Trees server: serves the planner, stores each person's trips,
// caches topo tiles and fetches route links. Node 22, no dependencies.
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const dns = require('node:dns').promises;
const net = require('node:net');

const VERSION = process.env.APP_VERSION || 'dev';
const PORT = +(process.env.PORT || 8080);
const DATA = process.env.DATA_DIR || '/data';
const PUBLIC = process.env.PUBLIC_DIR || path.join(__dirname, 'public');
const CF_TEAM = (process.env.CF_ACCESS_TEAM || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
const CF_AUD = (process.env.CF_ACCESS_AUD || '').trim().replace(/^["']+|["']+$/g, '').trim();
const LOCAL_USER = (process.env.LOCAL_USER || '').trim().toLowerCase();
const ADMIN = (process.env.ADMIN_EMAIL || LOCAL_USER).trim().toLowerCase();
const CONTACT = process.env.CONTACT_EMAIL || 'trippininthetrees@gmail.com';
const UA = `TrippinInTheTrees-server/${VERSION} (private hiking trip planner${CONTACT ? '; ' + CONTACT : ''})`;
const MAX_BODY = 25 * 1024 * 1024;
// printing at home (server owner only): the print helper container beside this one, e.g. PRINT_URL=http://trippin-print:8631
const PRINT_URL = String(process.env.PRINT_URL || '').trim().replace(/\/+$/, ''), PRINT_TOKEN = String(process.env.PRINT_TOKEN || '');
function printReq(method, p, body) {
  return new Promise((ok, no) => {
    const r = http.request(new URL(PRINT_URL + p), { method, timeout: 30000, headers: { Authorization: 'Bearer ' + PRINT_TOKEN, ...(body ? { 'Content-Type': 'application/pdf', 'Content-Length': body.length } : {}) } }, res => {
      const c = []; res.on('data', d => c.push(d)); res.on('end', () => { let j = {}; try { j = JSON.parse(Buffer.concat(c).toString('utf8')); } catch (e) { } ok({ status: res.statusCode, j }); });
    });
    r.on('timeout', () => r.destroy(new Error("the print helper didn't answer"))); r.on('error', no); if (body) r.write(body); r.end();
  });
}
const MAX_FETCH = 15 * 1024 * 1024;
const TEXT_HOSTS = new Set(['overpass-api.de', 'overpass.kumi.systems', 'overpass.private.coffee', 'parks.canada.ca']);
const TILE_REFRESH_MS = 60 * 24 * 3600 * 1000;
const TILE_PARALLEL = +(process.env.TILE_PARALLEL || 6); // about what one browser asks OpenTopoMap for at once

const log = (...a) => console.log(new Date().toISOString(), ...a);

// ---------- identity ----------
// Behind Cloudflare Access: verify the signed token Access adds to every request.
// On the home network (no Cloudflare in the path): use LOCAL_USER, if set.
let jwks = { at: 0, keys: [] };
async function accessKeys() {
  if (Date.now() - jwks.at < 3600e3 && jwks.keys.length) return jwks.keys;
  const body = await simpleGet(`https://${CF_TEAM}/cdn-cgi/access/certs`);
  const keys = JSON.parse(body.toString('utf8')).keys || [];
  jwks = { at: Date.now(), keys };
  return keys;
}
const b64u = s => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
async function verifyAccess(token) {
  const [h, p, sig] = token.split('.');
  if (!sig) throw new Error('bad token');
  const head = JSON.parse(b64u(h)), claims = JSON.parse(b64u(p));
  if (head.alg !== 'RS256') throw new Error('bad alg');
  const jwk = (await accessKeys()).find(k => k.kid === head.kid);
  if (!jwk) { jwks.at = 0; throw new Error('unknown key'); }
  const ok = crypto.verify('RSA-SHA256', Buffer.from(h + '.' + p), crypto.createPublicKey({ key: jwk, format: 'jwk' }), b64u(sig));
  if (!ok) throw new Error('bad signature');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (CF_AUD && !aud.includes(CF_AUD)) { const sh = v => String(v || '').slice(0, 8) + '…'; console.warn('Access token audience ' + aud.join(', ') + ' does not match CF_ACCESS_AUD ' + CF_AUD); throw new Error('wrong audience: the token is for ' + aud.map(sh).join(', ') + ' but CF_ACCESS_AUD starts ' + sh(CF_AUD)); }
  if (claims.exp && claims.exp * 1000 < Date.now()) throw new Error('expired');
  if (!claims.email) throw new Error('no email');
  return String(claims.email).toLowerCase();
}
const TOKENS = new Map(); // a sign-in token that checked out, remembered for up to 10 minutes (never past its expiry)
async function whoIs(req) {
  const token = req.headers['cf-access-jwt-assertion'];
  if (CF_TEAM && token) { const c = TOKENS.get(token); if (c && c.until > Date.now()) return c.email;   // already checked (each map tile carries the same sign-in)
    try { const email = await verifyAccess(token); let exp = Infinity; try { exp = (JSON.parse(Buffer.from(token.split('.')[1], 'base64url')).exp || Infinity) * 1000; } catch (e) { }
      TOKENS.set(token, { email, until: Math.min(exp, Date.now() + 10 * 6e4) }); if (TOKENS.size > 500) TOKENS.delete(TOKENS.keys().next().value); return email; } catch (e) { throw Object.assign(new Error('Sign-in not accepted (' + e.message + '). Reload the page to sign in again.'), { status: 401 }); } }
  // Requests through the tunnel always carry Cf-Connecting-Ip; only direct home-network requests use LOCAL_USER.
  if (LOCAL_USER && !req.headers['cf-connecting-ip']) return LOCAL_USER;
  throw Object.assign(new Error(CF_TEAM ? 'Sign in through trippin.myrequest.me' : 'No user: set LOCAL_USER for home-network testing, or set up Cloudflare Access'), { status: 401 });
}
const userDir = email => path.join(DATA, 'users', crypto.createHash('sha256').update(email).digest('hex').slice(0, 20));
const READY = new Set();
async function ensureUser(email) {
  const d = userDir(email); if (READY.has(d)) return d;
  await fsp.mkdir(path.join(d, 'trips'), { recursive: true });
  const prof = path.join(d, 'profile.json');
  if (!fs.existsSync(prof)) await writeAtomic(prof, JSON.stringify({ email, created: new Date().toISOString() }));
  READY.add(d); return d;
}
// trip list entries without the trip itself, remembered until the file changes
const SUMMARY = new Map();
async function tripSummary(file) {
  const st = await fsp.stat(file), c = SUMMARY.get(file);
  if (c && c.m === st.mtimeMs && c.z === st.size) return c.r;
  const r = JSON.parse(await fsp.readFile(file, 'utf8'));
  const sum = r.deleted ? { id: r.id, deleted: true, updated: r.updated } : { id: r.id, name: r.name, updated: r.updated, start: r.start, days: r.days, dist: r.dist, pu: r.pu || (r.data && r.data.pu) || null };
  SUMMARY.set(file, { m: st.mtimeMs, z: st.size, r: sum }); if (SUMMARY.size > 5000) SUMMARY.delete(SUMMARY.keys().next().value);
  return sum;
}
async function writeAtomic(file, text) {
  const tmp = file + '.' + process.pid + '.' + Date.now() + '.tmp';
  await fsp.writeFile(tmp, text);
  await fsp.rename(tmp, file);
}

// ---------- who's been here (owner only; email, first/last visit, days used, app or web page, country; no IP addresses) ----------
const SEEN_FILE = () => path.join(DATA, 'seen.json');
let SEEN = null, seenTimer = null;
function seenLoad() { if (SEEN) return SEEN; try { SEEN = JSON.parse(fs.readFileSync(SEEN_FILE(), 'utf8')) || {}; } catch (e) { SEEN = {}; } return SEEN; }
function seenNote(email, req) {
  const s = seenLoad(), now = Date.now(), day = new Date(now).toISOString().slice(0, 10);
  const r = s[email] || (s[email] = { first: now, last: 0, days: 0, lastDay: '', app: 0, web: 0 });
  const isApp = /TrippinInTheTrees/.test(String(req.headers['user-agent'] || ''));
  const cc = String(req.headers['cf-ipcountry'] || '').toUpperCase();
  if (r.lastDay !== day) { r.days++; r.lastDay = day; }
  if (now - r.last < 60e3 && r[isApp ? 'app' : 'web'] && (!cc || r.cc === cc)) { r.last = now; } else { r.last = now; r[isApp ? 'app' : 'web'] = now; if (/^[A-Z]{2}$/.test(cc) && cc !== 'XX' && cc !== 'T1') r.cc = cc; }
  if (!seenTimer) seenTimer = setTimeout(() => { seenTimer = null; writeAtomic(SEEN_FILE(), JSON.stringify(SEEN)).catch(e => log('Could not save seen.json:', e.message)); }, 30e3);
}

// a recipe as stored (shared recipes; pantry recipes use the same fields)
function cleanRecipe(it, id) {
  const t = (v, n) => String(v == null ? '' : v).slice(0, n).trim();
  const num = (v, max, dp) => { if (v === '' || v == null) return null; const n = Number(v); return Number.isFinite(n) && n >= 0 && n < max ? (dp ? Math.round(n * 10) / 10 : Math.round(n)) : null; };
  return { id, kind: 'recipe', name: t(it.name, 200), cat: t(it.cat, 60) || 'Dinner', g: num(it.g, 1e5), cal: num(it.cal, 1e5), feeds: Math.max(0.5, Math.min(20, num(it.feeds, 21, true) || 1)),
    water: num(it.water, 1e4), steps: t(it.steps, 5000), url: /^https?:\/\//i.test(String(it.url || '')) ? t(it.url, 500) : '', notes: t(it.notes, 500), updated: Date.now(),
    ings: (Array.isArray(it.ings) ? it.ings : []).slice(0, 60).map(x => ({ name: t(x && x.name, 100), amt: t(x && x.amt, 60), qty: num(x && x.qty, 1e5, true), unit: t(x && x.unit, 20) })).filter(x => x.name) };
}

// ---------- outside fetches ----------
function isPrivate(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return isPrivate(v.slice(7));
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
}
async function publicAddress(host) {
  const addrs = await dns.lookup(host, { all: true });
  if (!addrs.length || addrs.some(a => isPrivate(a.address))) throw new Error('address not allowed');
  return addrs[0];
}
// GET with manual redirects; every hop must be http(s) on a public address.
async function guardedGet(start, { max = MAX_FETCH, hosts = null, accept = '*/*', timeout = 30000, headers = {} } = {}) {
  let current = start;
  for (let hop = 0; hop < 8; hop++) {
    const u = new URL(current);
    if (!/^https?:$/.test(u.protocol)) throw new Error('only web links');
    if (hosts && !hosts.has(u.hostname)) throw new Error('host not allowed');
    const addr = await publicAddress(u.hostname);
    const res = await new Promise((ok, no) => {
      const lib = u.protocol === 'https:' ? https : http;
      const r = lib.get(u, { headers: { 'User-Agent': UA, Accept: accept, ...headers }, timeout, lookup: (h, o, cb) => (o && o.all) ? cb(null, [{ address: addr.address, family: addr.family }]) : cb(null, addr.address, addr.family) }, ok);
      r.on('timeout', () => r.destroy(new Error('timed out')));
      r.on('error', no);
    });
    if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
      res.resume();
      if (!res.headers.location) throw new Error('redirect without a location');
      current = new URL(res.headers.location, current).toString();
      continue;
    }
    if (res.statusCode >= 400) { res.resume(); throw new Error('HTTP ' + res.statusCode); }
    const chunks = []; let n = 0;
    for await (const c of res) { n += c.length; if (n > max) { res.destroy(); throw new Error('file too large'); } chunks.push(c); }
    return { body: Buffer.concat(chunks), finalUrl: current, disposition: res.headers['content-disposition'] || '', type: res.headers['content-type'] || '' };
  }
  throw new Error('too many redirects');
}
function simpleGet(url) {
  return new Promise((ok, no) => {
    https.get(url, { headers: { 'User-Agent': UA }, timeout: 15000 }, res => {
      if (res.statusCode >= 400) { res.resume(); return no(new Error('HTTP ' + res.statusCode)); }
      const c = []; res.on('data', d => c.push(d)); res.on('end', () => ok(Buffer.concat(c)));
    }).on('error', no).on('timeout', function () { this.destroy(new Error('timed out')); });
  });
}
function looksLikeTrack(b) {
  if (!b || b.length < 12) return false;
  if (b.toString('latin1', 8, 12) === '.FIT') return true;
  const head = b.toString('utf8', 0, Math.min(b.length, 4000)).replace(/^﻿/, '').trim();
  if (head.startsWith('<?xml') || head.startsWith('<gpx') || head.startsWith('<kml')) return head.includes('<gpx') || head.includes('<kml');
  return head.startsWith('{') && head.includes('"coordinates"');
}
function gpxLinks(html, base) {
  const text = html.replace(/\\\//g, '/').replace(/\\u002[fF]/g, '/').replace(/&amp;/g, '&');
  const re = /["'(]((?:https?:)?\/\/[^"'\s<>()]*gpx[^"'\s<>()]*|\/[^"'\s<>()]*gpx[^"'\s<>()]*)["')]/gi;
  const out = []; let m;
  while ((m = re.exec(text)) && out.length < 6) {
    try { const u = new URL(m[1], base).toString(); if (/^https?:/.test(u) && !out.includes(u)) out.push(u); } catch (e) { }
  }
  return out;
}
function nameFor(f) {
  let name = null;
  const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(f.disposition || '');
  if (m) name = decodeURIComponent(m[1]);
  if (!name) { const seg = new URL(f.finalUrl).pathname.split('/').filter(Boolean).pop(); name = seg ? decodeURIComponent(seg) : 'Shared route'; }
  const fit = f.body.toString('latin1', 8, 12) === '.FIT';
  if (!/\.(gpx|fit|json|geojson|kml)$/i.test(name)) name += fit ? '.fit' : '.gpx';
  return name;
}
async function fetchRoute(url) {
  const first = await guardedGet(url, { accept: 'application/gpx+xml,application/xml,text/html,*/*' });
  if (looksLikeTrack(first.body)) return { name: nameFor(first), b64: first.body.toString('base64') };
  for (const cand of gpxLinks(first.body.toString('utf8'), first.finalUrl)) {
    try { const f = await guardedGet(cand); if (looksLikeTrack(f.body)) return { name: nameFor(f), b64: f.body.toString('base64') }; } catch (e) { }
  }
  throw Object.assign(new Error("Couldn't find a route file at that link. Open it in your browser, download the GPX, then use Import route."), { status: 422 });
}

// ---------- topo tiles (cached for everyone) ----------
let tileBusy = 0; const tileWait = [];
const tileSlot = () => new Promise(ok => { if (tileBusy < TILE_PARALLEL) { tileBusy++; ok(); } else tileWait.push(ok); });
const tileDone = () => { const n = tileWait.shift(); if (n) n(); else tileBusy--; };
const inflight = new Map();
// Tile health, for /api/tiles/status and the log.
const TSTAT = { served: 0, fetched: 0, failed: 0, recent: [], lastLog: 0 };
function tileFail(key, e) {
  TSTAT.failed++;
  TSTAT.recent.unshift({ at: new Date().toISOString(), tile: key, error: String(e.message || e) });
  TSTAT.recent.length = Math.min(TSTAT.recent.length, 20);
  if (Date.now() - TSTAT.lastLog > 60e3) { TSTAT.lastLog = Date.now(); log('tiles: OpenTopoMap failed for', key, '-', e.message || e, `(${TSTAT.failed} failures so far)`); }
}
async function tile(z, x, y) {
  TSTAT.served++;
  const file = path.join(DATA, 'tiles', String(z), String(x), y + '.png');
  let st = null; try { st = await fsp.stat(file); } catch (e) { }
  if (st && Date.now() - st.mtimeMs < TILE_REFRESH_MS) return fsp.readFile(file);
  const key = `${z}/${x}/${y}`;
  const fetchIt = () => { if (!inflight.has(key)) inflight.set(key, (async () => {
    await tileSlot();
    try {
      const sub = 'abc'[(x + y) % 3];
      const r = await guardedGet(`https://${sub}.tile.opentopomap.org/${z}/${x}/${y}.png`, { max: 2e6, accept: 'image/png' });
      if (!r.type.startsWith('image/')) throw new Error('not an image');
      await fsp.mkdir(path.dirname(file), { recursive: true });
      await fsp.writeFile(file, r.body);
      TSTAT.fetched++;
      return r.body;
    } finally { tileDone(); inflight.delete(key); }
  })()); return inflight.get(key); };
  // An old copy is shown straight away and refreshed in the background.
  if (st) { fetchIt().catch(() => { }); return fsp.readFile(file); }
  return fetchIt();
}

// ---------- page ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
let page = null;
const STATIC = new Map(); // public files kept in memory until they change on disk
async function staticFile(f, st) { const c = STATIC.get(f); if (c && c.m === st.mtimeMs && c.z === st.size) return c.b; const b = await fsp.readFile(f); STATIC.set(f, { m: st.mtimeMs, z: st.size, b }); return b; }
function indexHtml() {
  if (!page || process.env.NODE_ENV === 'development') {
    const raw = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
    const inject = `<script>window.TT_SERVER={version:${JSON.stringify(VERSION)}}</script><link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/icon-192.png"><meta name="theme-color" content="#14352d">`;
    page = raw.replace('</head>', inject + '</head>');
  }
  return page;
}

// ---------- campsites from OpenStreetMap (for the route builder) ----------
// Cached per 0.25 degree cell for 30 days in /data/campsites. Missing cells are fetched
// together in ONE Overpass request (Overpass allows only a couple of requests at a time
// per address; many parallel requests made some cells fail and their campsites go missing).
const CAMP_CELL = 0.25, CAMP_TTL = 30 * 864e5, CAMP_TTL_EMPTY = 3 * 864e5, CAMP_TAGS = '^(camp_site|camp_pitch|wilderness_hut|alpine_hut)$';
let campQueue = Promise.resolve();
const campFile = (i, j) => path.join(DATA, 'campsites', 'v2', `${i}_${j}.json`); // v2: earlier caches could hold empty results from timed-out queries
async function campCached(i, j) {
  try { const f = campFile(i, j), st = await fsp.stat(f), rows = JSON.parse(await fsp.readFile(f, 'utf8')); if (Date.now() - st.mtimeMs < (rows.length ? CAMP_TTL : CAMP_TTL_EMPTY)) return rows; } catch (e) { }
  return null;
}
function campRow(el) {
  const t = el.tags || {}, lat = el.lat ?? el.center?.lat, lon = el.lon ?? el.center?.lon;
  if (lat == null) return null;
  const kind = t.tourism === 'camp_pitch' ? 'pitch' : /hut/.test(t.tourism || '') || t.amenity === 'shelter' ? 'hut' : (t.backcountry === 'yes' || t.camp_site === 'basic' ? 'backcountry' : 'camp');
  return { lat: +lat.toFixed(6), lon: +lon.toFixed(6), name: t.name || t.ref || '', kind, ref: t.ref || '', res: t.reservation || '' };
}
async function overpass(q) {
  // overpass-api.de gives each address a couple of slots; when they're busy it answers 429 (or 504 under load).
  // Wait and ask it again before trying the smaller backup servers.
  let lastErr;
  const tries = [['overpass-api.de', 0], ['overpass-api.de', 4000], ['overpass-api.de', 10000], ['overpass.kumi.systems', 0], ['overpass.private.coffee', 0]];
  let skipMain = false;
  for (const [host, wait] of tries) {
    if (host === 'overpass-api.de' && skipMain) continue;
    if (wait) await new Promise(r => setTimeout(r, wait));
    try {
      const r = await guardedGet(`https://${host}/api/interpreter?data=${encodeURIComponent(q)}`, { hosts: TEXT_HOSTS, max: 12e6, accept: 'application/json' });
      const j = JSON.parse(r.body.toString('utf8'));
      // Overpass answers 200 with a 'remark' when the query timed out or ran out of memory: the list is incomplete, don't keep it.
      if (j.remark && /error|timed out|timeout|out of memory/i.test(j.remark)) throw new Error('incomplete answer: ' + j.remark.slice(0, 120));
      return j;
    } catch (e) {
      lastErr = new Error(host + ': ' + (e.message || e)); log('campsites:', lastErr.message);
      if (host === 'overpass-api.de' && !/HTTP (429|503|504)|timed out|incomplete/.test(String(e.message))) skipMain = true; // not a busy signal: go straight to the backups
    }
  }
  throw lastErr || new Error('no map server answered');
}
function campFetch(cells) { // cells all missing; one Overpass request per row of cells, one request at a time
  const run = async () => {
    const still = []; for (const c of cells) if (!(await campCached(c[0], c[1]))) still.push(c);
    const rows = new Map(); for (const c of still) { if (!rows.has(c[0])) rows.set(c[0], []); rows.get(c[0]).push(c[1]); }
    let err = null;
    for (const [i, js] of rows) {
      const j0 = Math.min(...js), j1 = Math.max(...js);
      const bb = `${(i * CAMP_CELL).toFixed(4)},${(j0 * CAMP_CELL).toFixed(4)},${((i + 1) * CAMP_CELL).toFixed(4)},${((j1 + 1) * CAMP_CELL).toFixed(4)}`;
      try {
        const j = await overpass(`[out:json][timeout:40];(nwr["tourism"~"${CAMP_TAGS}"](${bb});nwr["amenity"="shelter"]["shelter_type"~"^(basic_hut|lean_to)$"](${bb}););out center tags 2000;`);
        const by = new Map(js.map(jj => [jj, []]));
        for (const el of j.elements || []) { const r = campRow(el); if (!r) continue; const jj = Math.floor(r.lon / CAMP_CELL); if (Math.floor(r.lat / CAMP_CELL) === i && by.has(jj)) by.get(jj).push(r); }
        await fsp.mkdir(path.dirname(campFile(0, 0)), { recursive: true });
        for (const [jj, list] of by) await fsp.writeFile(campFile(i, jj), JSON.stringify(list));
      } catch (e) { err = e; }
    }
    if (err) throw err;
  };
  const p = campQueue.then(run, run);
  campQueue = p.catch(() => { });
  return p;
}
async function campsites(s, w, n, e) {
  const local = OSM.campsites(s, w, n, e); // from the downloaded map data, when this area is covered
  if (local) return { sites: local, complete: true, source: 'local', cells: localCells(s, w, n, e) };
  const i0 = Math.floor(s / CAMP_CELL), i1 = Math.floor(n / CAMP_CELL), j0 = Math.floor(w / CAMP_CELL), j1 = Math.floor(e / CAMP_CELL);
  if ((i1 - i0 + 1) * (j1 - j0 + 1) > 48) throw Object.assign(new Error('Zoom in to see campsites'), { status: 400 });
  const all = []; for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) all.push([i, j]);
  let error = null;
  const miss = []; for (const c of all) if (!(await campCached(c[0], c[1]))) miss.push(c);
  if (miss.length) { try { await campFetch(miss); } catch (e) { error = e.message; } }
  const sites = [], got = [];
  for (const c of all) { const r = await campCached(c[0], c[1]); if (r) { sites.push(...r); got.push(c[0] + '_' + c[1]); } }
  return { sites, cells: got, complete: got.length === all.length, ...(error ? { error } : {}) };
}

function localCells(s, w, n, e) { const out = []; for (let i = Math.floor(s / CAMP_CELL); i <= Math.floor(n / CAMP_CELL); i++) for (let j = Math.floor(w / CAMP_CELL); j <= Math.floor(e / CAMP_CELL); j++) out.push(i + '_' + j); return out; }

// ---------- Android app shipped in the image ----------
const APK_DIR = process.env.APK_DIR || path.join(__dirname, 'apk');
function apkFile() { try { const f = fs.readdirSync(APK_DIR).find(n => n.endsWith('.apk')); return f ? path.join(APK_DIR, f) : null; } catch (e) { return null; } }

// ---------- HTTP ----------
// files: a fingerprint (ETag) so a browser that already has the file gets "304, unchanged" instead of the whole thing,
// and text squeezed with gzip (made once per file and kept)
const ZIPPED = new Map();
function sendFile(req, res, buf, type, cache) {
  const tag = '"' + crypto.createHash('sha1').update(buf).digest('base64url').slice(0, 20) + '"';
  const base = { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': cache, ETag: tag, Vary: 'Accept-Encoding' };
  if (String(req.headers['if-none-match'] || '').split(/\s*,\s*/).includes(tag)) { res.writeHead(304, base); return res.end(); }
  if (buf.length > 1024 && /text|json|javascript|svg|manifest/.test(type) && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
    let z = ZIPPED.get(tag); if (!z) { z = zlib.gzipSync(buf, { level: 9 }); ZIPPED.set(tag, z); if (ZIPPED.size > 50) ZIPPED.delete(ZIPPED.keys().next().value); }
    res.writeHead(200, { ...base, 'Content-Encoding': 'gzip', 'Content-Length': z.length }); return res.end(z);
  }
  res.writeHead(200, { ...base, 'Content-Length': buf.length }); res.end(buf);
}
function send(res, code, body, type = 'application/json', extra = {}) {
  let buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  // bigger answers (a whole trip, the trip list) go gzipped when the other end takes it; the phone app and browsers do
  if (buf.length > 8192 && type === 'application/json' && res.req && /\bgzip\b/.test(String(res.req.headers['accept-encoding'] || ''))) { buf = zlib.gzipSync(buf, { level: 6 }); extra = { ...extra, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' }; }
  res.writeHead(code, { 'Content-Type': type, 'Content-Length': buf.length, 'X-Content-Type-Options': 'nosniff', ...extra });
  res.end(buf);
}
const json = (res, code, obj) => send(res, code, JSON.stringify(obj));
async function readBody(req) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > MAX_BODY) throw Object.assign(new Error('too large'), { status: 413 }); chunks.push(c); }
  return Buffer.concat(chunks).toString('utf8');
}
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const gearLocks = new Map();
const lookupLog = new Map();

async function api(req, res, url) {
  const p = url.pathname;
  if (p === '/api/health') return json(res, 200, { ok: true, version: VERSION });
  const email = await whoIs(req);
  const dir = await ensureUser(email);
  seenNote(email, req);
  if (p === '/api/seen') { // owner only
    if (!(ADMIN && email === ADMIN)) return json(res, 403, { error: 'Only the server owner can do that' });
    const s = seenLoad();
    return json(res, 200, { people: Object.keys(s).map(e => ({ email: e, first: s[e].first, last: s[e].last, days: s[e].days, app: s[e].app || 0, web: s[e].web || 0, cc: s[e].cc || '' })).sort((a, b) => b.last - a.last) });
  }
  if (p === '/api/me') return json(res, 200, { email, version: VERSION, admin: !!ADMIN && email === ADMIN, print: !!PRINT_URL && !!ADMIN && email === ADMIN, apk: !!apkFile(), friends: FRIENDS.configured() });
  if (p === '/api/friends') { // who may sign in (admin only)
    if (!(ADMIN && email === ADMIN)) return json(res, 403, { error: 'Only the server owner can do that' });
    try {
      if (req.method === 'GET') return json(res, 200, await FRIENDS.list());
      if (!FRIENDS.configured()) return json(res, 400, { error: 'Friends are not set up on the server yet' });
      if (req.method === 'POST') { const b = JSON.parse(await readBody(req) || '{}'); return json(res, 200, await FRIENDS.add(b.email, email)); }
      if (req.method === 'DELETE') return json(res, 200, await FRIENDS.remove(url.searchParams.get('email'), email, ADMIN));
    } catch (e) { return json(res, e.status || 502, { error: e.message }); }
  }
  if (p === '/api/app') { const f = apkFile(); return json(res, 200, { version: VERSION, apk: !!f, size: f ? fs.statSync(f).size : 0 }); }
  if (p === '/api/app.apk' && req.method === 'GET') {
    const f = apkFile(); if (!f) return json(res, 404, { error: 'No Android app in this server image' });
    const want = url.searchParams.get('v'), code = v => { const m = /^(\d+)\.(\d{6})$/.exec(String(v || '')); return m ? +m[1] * 1e6 + +m[2] : 0; };
    if (want && code(VERSION) && code(want) > code(VERSION)) { // the link is for a newer app than this server has: say so instead of handing out the older one
      res.writeHead(409, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      const e = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      return res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Not on the server yet</title><body style="font:17px/1.5 system-ui,sans-serif;max-width:32em;margin:2em auto;padding:0 1em"><h1 style="font-size:1.3em">Your server is still on ${e(VERSION)}</h1><p>This link is for version ${e(want)}, which your server doesn't have yet. Restart the server so it picks up the new version, then try the link again.</p></body>`);
    }
    const st = fs.statSync(f);
    res.writeHead(200, { 'Content-Type': 'application/vnd.android.package-archive', 'Content-Length': st.size, 'Content-Disposition': `attachment; filename="TrippinInTheTrees-v${VERSION}.apk"`, 'Cache-Control': 'no-store, private, max-age=0', 'CDN-Cache-Control': 'no-store', 'Cloudflare-CDN-Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    return fs.createReadStream(f).pipe(res);
  }
  const admin = () => { if (!ADMIN || email !== ADMIN) throw Object.assign(new Error('Only the server owner can do that'), { status: 403 }); };
  if (p === '/api/parks/lookup' && req.method === 'POST') { const b = JSON.parse(await readBody(req) || '{}'); return json(res, 200, PARKS.lookup(Array.isArray(b.pts) ? b.pts : [])); }
  if (p === '/api/parks/status') return json(res, 200, PARKS.status());
  if (p === '/api/route' && req.method === 'POST') {
    const b = JSON.parse(await readBody(req) || '{}');
    try { const r = await ROUTING.route(b.pts); return json(res, r.pending ? 202 : 200, r); }
    catch (e) { return json(res, e.status || 500, { error: e.message }); }
  }
  if (p === '/api/route/status') return json(res, 200, ROUTING.status());
  if (p === '/api/tiles/status') return json(res, 200, { parallel: TILE_PARALLEL, downloading: tileBusy, waiting: tileWait.length, requested: TSTAT.served, downloaded: TSTAT.fetched, failed: TSTAT.failed, recent_failures: TSTAT.recent });
  if (p === '/api/search') {
    const q = url.searchParams, text = (q.get('q') || '').slice(0, 80);
    if (!OSM.ready()) return json(res, 200, { results: [], note: 'The map data for search is still downloading to your server. Try again in a few minutes.' });
    return json(res, 200, { results: OSM.search(text, parseFloat(q.get('lat')), parseFloat(q.get('lon'))) });
  }
  if (p === '/api/osm/status') return json(res, 200, OSM.status());
  if (p === '/api/gauges' && req.method === 'POST') { // river gauges near named crossings (Environment Canada)
    let b; try { b = JSON.parse(await readBody(req) || '{}'); } catch (e) { return json(res, 400, { error: 'Bad request' }); }
    const items = Array.isArray(b.items) ? b.items.filter(i => i && typeof i.name === 'string' && i.name.length <= 120 && Number.isFinite(i.lat) && Number.isFinite(i.lon)) : [];
    if (!items.length) return json(res, 400, { error: 'Send [{name, lat, lon}]' });
    return json(res, 200, { list: await GAUGES.lookup(items) });
  }
  if (p === '/api/crossings' && req.method === 'POST') { // water crossings along a route, from the local map data
    let b; try { b = JSON.parse(await readBody(req) || '{}'); } catch (e) { return json(res, 400, { error: 'Bad request' }); }
    const pts = Array.isArray(b.pts) ? b.pts : [];
    if (pts.length < 2 || pts.length > 100000 || !pts.every(q => Array.isArray(q) && Math.abs(q[0]) <= 90 && Math.abs(q[1]) <= 180 && Number.isFinite(q[0]) && Number.isFinite(q[1]))) return json(res, 400, { error: 'Send the route as [[lat, lon], ...]' });
    if (!OSM.waterReady()) return json(res, 200, { ready: false, covered: false, list: [], note: 'The map data for water crossings is still being prepared on your server. Try again later.' });
    const t = Date.now(), r = OSM.crossings(pts);
    if (Date.now() - t > 2000) log('crossings took', Date.now() - t, 'ms for', pts.length, 'points');
    return json(res, 200, { ready: true, ...r });
  }
  if (p === '/api/campsites') {
    const q = url.searchParams, v = ['s', 'w', 'n', 'e'].map(k => parseFloat(q.get(k)));
    if (v.some(x => !isFinite(x)) || v[0] > v[2] || v[1] > v[3]) return json(res, 400, { error: 'Send s, w, n, e' });
    try { return json(res, 200, await campsites(...v)); } catch (e) { return json(res, e.status || 502, { error: e.message }); }
  }
  if (p === '/api/print' && req.method === 'POST') {   // a PDF made on the phone or the web page, printed at home
    admin(); if (!PRINT_URL) return json(res, 404, { error: 'Printing at home is not set up on the server' });
    const b = JSON.parse(await readBody(req) || '{}'), pdf = Buffer.from(String(b.pdf || ''), 'base64');
    if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') return json(res, 400, { error: "That isn't a PDF" });
    try { const r = await printReq('POST', '/print?copies=' + Math.max(1, Math.min(5, parseInt(b.copies, 10) || 1)), pdf); return json(res, r.status, r.j); }
    catch (e) { return json(res, 502, { error: "Couldn't reach the printer helper: " + e.message }); }
  }
  const mpr = /^\/api\/print\/([0-9a-f]{12})$/.exec(p);
  if (mpr && req.method === 'GET') { admin(); if (!PRINT_URL) return json(res, 404, { error: 'Printing at home is not set up' });
    try { const r = await printReq('GET', '/jobs/' + mpr[1]); return json(res, r.status, r.j); } catch (e) { return json(res, 502, { error: "Couldn't reach the printer helper: " + e.message }); } }
  if (p === '/api/parks/rebuild' && req.method === 'POST') { admin(); return json(res, 200, PARKS.rebuild()); }
  if (p === '/api/park-numbers') return json(res, 200, CHECK.numbers());
  if (p === '/api/park-check') { admin(); return json(res, 200, CHECK.status()); }
  if (p === '/api/park-check/run' && req.method === 'POST') { admin(); return json(res, 200, await CHECK.run()); }
  if (p === '/api/park-check/decide' && req.method === 'POST') { admin(); const b = JSON.parse(await readBody(req) || '{}'); await CHECK.decide(b.key, b.action === 'approve' ? 'approve' : 'dismiss'); return json(res, 200, CHECK.status()); }

  if (p === '/api/trips' && req.method === 'GET') {
    const files = (await fsp.readdir(path.join(dir, 'trips'))).filter(f => f.endsWith('.json'));
    const out = [];
    const tombs = url.searchParams.get('tombs') === '1', lite = url.searchParams.get('lite') === '1';
    for (const f of files) {
      const file = path.join(dir, 'trips', f);
      try {
        if (lite) { const r = await tripSummary(file); if (r && (tombs || !r.deleted)) out.push(r); continue; }   // the list without the trips themselves; Sync then fetches only what changed
        const r = JSON.parse(await fsp.readFile(file, 'utf8')); if (tombs || !r.deleted) out.push(r);
      } catch (e) { }
    }
    return json(res, 200, out);
  }
  let m = /^\/api\/trips\/([^/]+)$/.exec(p);
  if (m) {
    const id = decodeURIComponent(m[1]);
    if (!ID.test(id)) return json(res, 400, { error: 'bad id' });
    const file = path.join(dir, 'trips', id + '.json');
    if (req.method === 'PUT') {   // merge by parts with what's stored, so changes from another device aren't overwritten
      const rec = JSON.parse(await readBody(req));
      if (!rec || rec.id !== id) return json(res, 400, { error: 'id mismatch' });
      const key = dir + ':t:' + id, prev = gearLocks.get(key) || Promise.resolve(); let release; const mine = new Promise(r => release = r); gearLocks.set(key, prev.then(() => mine)); await prev;
      try {
        let stored = null; try { stored = JSON.parse(await fsp.readFile(file, 'utf8')); } catch (e) { }
        const keep = rec.data && Array.isArray(rec.data.keep) ? rec.data.keep : null;   // parts the device left out: unchanged since it last synced
        if (keep && !(stored && stored.data && !stored.deleted)) return json(res, 409, { error: 'send the whole trip', whole: true });
        const { rec: merged, conflicts, same } = MERGE.mergeTrip(rec, stored);
        await writeAtomic(file, JSON.stringify(merged));
        if (keep && same) return json(res, 200, { ok: true, same: true, id, updated: merged.updated, pu: merged.data.pu, sb: merged.data.sb, conflicts });   // nothing new for the device: no need to send the trip back
        return json(res, 200, { ok: true, trip: merged, conflicts });
      } finally { release(); }
    }
    if (req.method === 'DELETE') { await writeAtomic(file, JSON.stringify({ id, deleted: true, updated: Date.now() })); return json(res, 200, { ok: true }); }
    if (req.method === 'GET') { try { return send(res, 200, await fsp.readFile(file)); } catch (e) { return json(res, 404, { error: 'not found' }); } }
  }
  // gear closet: one item per id, so a change on one device never overwrites other items
  // camp pantry: one food per id (name, category, grams and calories per unit, how many on hand, how many people one usually feeds)
  if (p === '/api/food/barcode' && req.method === 'GET') {   // a barcode: what your group saved for it, else Open Food Facts. 60 lookups an hour per person
    const code = String(url.searchParams.get('code') || ''); if (!/^\d{8,14}$/.test(code)) return json(res, 400, { error: 'A barcode is 8 to 14 digits' });
    const now = Date.now(), L = (codeLog.get(email) || []).filter(t => now - t < 36e5);
    if (L.length >= 60) return json(res, 429, { error: "That's a lot of lookups for one hour. Try again a bit later." });
    L.push(now); codeLog.set(email, L);
    try { return json(res, 200, await BARCODES.lookup(code)); } catch (e) { return json(res, 502, { error: "Couldn't reach Open Food Facts. Fill in the food yourself; it's remembered for next time." }); }
  }
  if (p === '/api/recipes' || p.startsWith('/api/recipes/')) {   // recipes shared with everyone on this server; the person who added one, or the owner, can change it
    const file = path.join(DATA, 'recipes.json'), admin = !!ADMIN && email === ADMIN;
    const load = async () => { try { const g = JSON.parse(await fsp.readFile(file, 'utf8')); return g && g.items ? g : { items: {} }; } catch (e) { return { items: {} }; } };
    const show = r => { const { owner, ...rest } = r; return { ...rest, shared: true, mine: owner === email, canEdit: owner === email || admin }; };
    const prev = gearLocks.get('recipes') || Promise.resolve(); let release; const mine = new Promise(x => release = x); gearLocks.set('recipes', prev.then(() => mine)); await prev;
    try {
      if (p === '/api/recipes' && req.method === 'GET') return json(res, 200, Object.values((await load()).items).map(show));
      const id = decodeURIComponent(p.slice('/api/recipes/'.length)); if (!/^[A-Za-z0-9_-]{1,60}$/.test(id)) return json(res, 400, { error: 'bad id' });
      const g = await load(), had = g.items[id];
      if (had && had.owner !== email && !admin) return json(res, 403, { error: 'Only the person who added this recipe, or the server owner, can change it' });
      if (req.method === 'PUT') { const it = cleanRecipe(JSON.parse(await readBody(req) || '{}'), id); if (!it.name) return json(res, 400, { error: 'Give the recipe a name' }); if (!it.ings.length) return json(res, 400, { error: 'Add at least one ingredient' });
        it.owner = had ? had.owner : email; it.by = had ? had.by : String(email).split('@')[0].slice(0, 40); it.added = had ? had.added : Date.now();
        g.items[id] = it; await writeAtomic(file, JSON.stringify(g)); return json(res, 200, show(it)); }
      if (req.method === 'DELETE') { if (!had) return json(res, 404, { error: 'No such recipe' }); delete g.items[id]; await writeAtomic(file, JSON.stringify(g)); return json(res, 200, { ok: true }); }
      return json(res, 405, { error: 'method' });
    } finally { release(); }
  }
  if (p === '/api/pantry' || p.startsWith('/api/pantry/')) {
    const file = path.join(dir, 'pantry.json');
    const load = async () => { try { const g = JSON.parse(await fsp.readFile(file, 'utf8')); return g && g.items ? g : { items: {} }; } catch (e) { return { items: {} }; } };
    const num = (v, max, dp) => { if (v === '' || v == null) return null; const n = Number(v); return Number.isFinite(n) && n >= 0 && n < max ? (dp ? Math.round(n * 10) / 10 : Math.round(n)) : null; };
    const clean = (it, id) => { const t = (v, n) => String(v == null ? '' : v).slice(0, n).trim();
      return { id, name: t(it.name, 200), cat: t(it.cat, 60) || 'Other', g: num(it.g, 1e5), cal: num(it.cal, 1e5), have: num(it.have, 1e5) || 0, feeds: Math.max(0.5, Math.min(20, num(it.feeds, 21, true) || 1)), daily: !!it.daily, whole: !!it.whole, notes: t(it.notes, 500), updated: Date.now(),
        ...(/^\d{8,14}$/.test(String(it.code || '')) ? { code: String(it.code) } : {}),
        ...(it.kind === 'recipe' ? { kind: 'recipe', water: num(it.water, 1e4), steps: t(it.steps, 5000), url: /^https?:\/\//i.test(String(it.url || '')) ? t(it.url, 500) : '',
          ings: (Array.isArray(it.ings) ? it.ings : []).slice(0, 60).map(x => ({ name: t(x && x.name, 100), amt: t(x && x.amt, 60), qty: num(x && x.qty, 1e5, true), unit: t(x && x.unit, 20) })).filter(x => x.name) } : {}) }; };
    const key = dir + ':pantry', prev = gearLocks.get(key) || Promise.resolve(); let release; const mine = new Promise(r => release = r); gearLocks.set(key, prev.then(() => mine)); await prev;
    try {
      if (p === '/api/pantry' && req.method === 'GET') return json(res, 200, Object.values((await load()).items).filter(i => !i.deleted));
      if (p === '/api/pantry' && req.method === 'DELETE') {   // ?batch=<id> undoes one import; ?all=1 empties the pantry
        const all = url.searchParams.get('all') === '1', batch = url.searchParams.get('batch'); if (!all && !batch) return json(res, 400, { error: 'batch or all needed' });
        const g = await load(); let removed = 0; const now = Date.now();
        for (const [id, it] of Object.entries(g.items)) if (!it.deleted && (all || it.batch === batch)) { g.items[id] = { id, deleted: true, updated: now }; removed++; }
        await writeAtomic(file, JSON.stringify(g)); return json(res, 200, { removed });
      }
      if (p === '/api/pantry/recipe' && req.method === 'POST') {   // read a recipe page; nothing is saved until you check it and tap Save
        const b = JSON.parse(await readBody(req)); const u = String(b.url || '').trim();
        if (!/^https?:\/\/[^\s]+$/i.test(u) || u.length > 500) return json(res, 400, { error: 'Paste the full link to the recipe page' });
        try { const r = await guardedGet(u, { max: 2e6, timeout: 12000, accept: 'text/html' }); if (!/html/i.test(r.type)) return json(res, 422, { error: "That link isn't a web page" });
          const out = RECIPES.fromHtml(r.body.toString('utf8'), r.finalUrl); if (!out.ings.length) return json(res, 422, { error: "No ingredient list found on that page. Paste the ingredients instead." }); return json(res, 200, out);
        } catch (e) { return json(res, 502, { error: "Couldn't read that page: " + e.message }); }
      }
      if (p === '/api/pantry/import' && req.method === 'POST') {
        const b = JSON.parse(await readBody(req)); if (!Array.isArray(b.items)) return json(res, 400, { error: 'items needed' });
        const g = await load(), k = n => n.toLowerCase().replace(/\s+/g, ' ').trim(), have = new Set(Object.values(g.items).filter(i => !i.deleted).map(i => k(i.name)));
        let added = 0, skipped = 0; const batch = 'i' + Date.now().toString(36);
        for (const it of b.items.slice(0, 2000)) { const c = clean(it, crypto.randomBytes(8).toString('hex')); if (!c.name || have.has(k(c.name))) { skipped++; continue; } have.add(k(c.name)); c.batch = batch; g.items[c.id] = c; added++; }
        await writeAtomic(file, JSON.stringify(g)); return json(res, 200, { added, skipped, batch });
      }
      const m4 = /^\/api\/pantry\/([^/]+)$/.exec(p);
      if (m4) {
        const id = decodeURIComponent(m4[1]); if (!ID.test(id)) return json(res, 400, { error: 'bad id' });
        const g = await load();
        if (req.method === 'PUT') { const it = clean(JSON.parse(await readBody(req)), id); if (!it.name) return json(res, 400, { error: 'Give the food a name' }); g.items[id] = it; await writeAtomic(file, JSON.stringify(g));
          if (it.code && it.kind !== 'recipe') await BARCODES.remember(it.code, { name: it.name, cat: it.cat, g: it.g, cal: it.cal, src: 'group', by: email });   // the next person who scans it gets this
          return json(res, 200, it); }
        if (req.method === 'DELETE') { g.items[id] = { id, deleted: true, updated: Date.now() }; await writeAtomic(file, JSON.stringify(g)); return json(res, 200, { ok: true }); }
      }
    } finally { release(); }
  }
  if (p === '/api/gear/lookup' && req.method === 'GET') {   // weight suggestions from the web; 30 lookups an hour per person
    const now = Date.now(), L = (lookupLog.get(email) || []).filter(t => now - t < 36e5);
    if (L.length >= 30) return json(res, 429, { error: "That's a lot of lookups for one hour. Try again a bit later." });
    L.push(now); lookupLog.set(email, L);
    try { return json(res, 200, await WEIGHTS.lookup(url.searchParams.get('q'))); } catch (e) { return json(res, e.status || 502, { error: e.message }); }
  }
  if (p === '/api/basepacks' || p.startsWith('/api/basepacks/')) {
    const file = path.join(dir, 'basepacks.json');
    const load = async () => { try { const g = JSON.parse(await fsp.readFile(file, 'utf8')); return g && g.packs ? g : { packs: {} }; } catch (e) { return { packs: {} }; } };
    const s = (v, n) => String(v == null ? '' : v).slice(0, n).trim();
    const prev = gearLocks.get(dir + ':bp') || Promise.resolve(); let release; const mine = new Promise(r => release = r); gearLocks.set(dir + ':bp', prev.then(() => mine)); await prev;
    try {
      if (p === '/api/basepacks' && req.method === 'GET') return json(res, 200, Object.values((await load()).packs).filter(x => !x.deleted));
      const m3 = /^\/api\/basepacks\/([^/]+)$/.exec(p);
      if (m3) {
        const id = decodeURIComponent(m3[1]); if (!ID.test(id)) return json(res, 400, { error: 'bad id' });
        const g = await load();
        if (req.method === 'PUT') {
          const b = JSON.parse(await readBody(req)); const name = s(b.name, 80); if (!name) return json(res, 400, { error: 'Give the base pack a name' });
          const items = (Array.isArray(b.items) ? b.items : []).slice(0, 500).map(i => { const w = i.g == null || i.g === '' ? null : Math.round(Number(i.g)); return { gid: s(i.gid, 64), name: s(i.name, 200), cat: s(i.cat, 60) || 'Other', g: Number.isFinite(w) && w >= 0 && w < 1e6 ? w : null, qty: Math.max(1, Math.min(99, parseInt(i.qty, 10) || 1)), worn: !!i.worn, eat: !!i.eat }; }).filter(i => i.name);
          g.packs[id] = { id, name, items, updated: Date.now() }; await writeAtomic(file, JSON.stringify(g)); return json(res, 200, g.packs[id]);
        }
        if (req.method === 'DELETE') { g.packs[id] = { id, deleted: true, updated: Date.now() }; await writeAtomic(file, JSON.stringify(g)); return json(res, 200, { ok: true }); }
      }
    } finally { release(); }
  }
  if (p === '/api/gear' || p.startsWith('/api/gear/')) {
    const file = path.join(dir, 'gear.json');
    const load = async () => { try { const g = JSON.parse(await fsp.readFile(file, 'utf8')); return g && g.items ? g : { items: {} }; } catch (e) { return { items: {} }; } };
    const clean = (it, id) => {
      const s = (v, n) => String(v == null ? '' : v).slice(0, n).trim();
      const g = it.g === '' || it.g == null ? null : Math.round(Number(it.g));
      return { id, name: s(it.name, 200), cat: s(it.cat, 60) || 'Other', g: Number.isFinite(g) && g >= 0 && g < 1e6 ? g : null, worn: !!it.worn, eat: !!it.eat, qty: Math.max(1, Math.min(99, parseInt(it.qty, 10) || 1)), notes: s(it.notes, 500), src: s(it.src, 100), updated: Date.now() };
    };
    const lockKey = dir; const prev = gearLocks.get(lockKey) || Promise.resolve();
    let release; const mine = new Promise(r => release = r); gearLocks.set(lockKey, prev.then(() => mine));
    await prev;
    try {
      if (p === '/api/gear' && req.method === 'DELETE') { // ?batch=<id> undoes one import; ?all=1 empties the closet
        const all = url.searchParams.get('all') === '1', batch = url.searchParams.get('batch'); if (!all && !batch) return json(res, 400, { error: 'batch or all needed' });
        const g = await load(); let removed = 0; const now = Date.now();
        for (const [id, it] of Object.entries(g.items)) if (!it.deleted && (all || it.batch === batch)) { g.items[id] = { id, deleted: true, updated: now }; removed++; }
        await writeAtomic(file, JSON.stringify(g)); return json(res, 200, { removed });
      }
      if (p === '/api/gear' && req.method === 'GET') return json(res, 200, Object.values((await load()).items).filter(i => !i.deleted));
      if (p === '/api/gear/import' && req.method === 'POST') { // add many, skipping names already in the closet
        const b = JSON.parse(await readBody(req)); if (!Array.isArray(b.items)) return json(res, 400, { error: 'items needed' });
        const g = await load(); const have = new Set(Object.values(g.items).filter(i => !i.deleted).map(i => i.name.toLowerCase().replace(/\s+/g, ' ').trim()));
        let added = 0, skipped = 0; const batch = 'i' + Date.now().toString(36);
        for (const it of b.items.slice(0, 2000)) { const c = clean(it, crypto.randomBytes(8).toString('hex')); const k = c.name.toLowerCase().replace(/\s+/g, ' '); if (!c.name || have.has(k)) { skipped++; continue; } have.add(k); c.batch = batch; g.items[c.id] = c; added++; }
        await writeAtomic(file, JSON.stringify(g)); return json(res, 200, { added, skipped, batch });
      }
      const m2 = /^\/api\/gear\/([^/]+)$/.exec(p);
      if (m2) {
        const id = decodeURIComponent(m2[1]); if (!ID.test(id)) return json(res, 400, { error: 'bad id' });
        const g = await load();
        if (req.method === 'PUT') { const it = clean(JSON.parse(await readBody(req)), id); if (!it.name) return json(res, 400, { error: 'Give the item a name' }); g.items[id] = it; await writeAtomic(file, JSON.stringify(g)); return json(res, 200, it); }
        if (req.method === 'DELETE') { g.items[id] = { id, deleted: true, updated: Date.now() }; await writeAtomic(file, JSON.stringify(g)); return json(res, 200, { ok: true }); }
      }
    } finally { release(); }
  }
  if (p === '/api/book') { // saved people, contacts, vehicles and devices (one object per person, newer wins)
    const file = path.join(dir, 'book.json');
    if (req.method === 'GET') { try { return send(res, 200, await fsp.readFile(file)); } catch (e) { return send(res, 200, 'null'); } }
    if (req.method === 'PUT') {   // merged item by item with what's stored; the merged book comes back
      const b = JSON.parse(await readBody(req)); if (!b || typeof b !== 'object' || Array.isArray(b)) return json(res, 400, { error: 'bad book' });
      const key = dir + ':book', prev = gearLocks.get(key) || Promise.resolve(); let release; const mine = new Promise(r => release = r); gearLocks.set(key, prev.then(() => mine)); await prev;
      try { let st = null; try { st = JSON.parse(await fsp.readFile(file, 'utf8')); } catch (e) { } const m = MERGE.mergeBook(st, b); await writeAtomic(file, JSON.stringify(m)); return json(res, 200, { ok: true, book: m }); }
      finally { release(); }
    }
  }
  if (p === '/api/pace') {
    const file = path.join(dir, 'pace.json');
    if (req.method === 'GET') { try { return send(res, 200, await fsp.readFile(file)); } catch (e) { return send(res, 200, 'null'); } }
    if (req.method === 'PUT') { const body = await readBody(req); JSON.parse(body); await writeAtomic(file, body); return json(res, 200, { ok: true }); }
  }
  if (p === '/api/fetch-route' && req.method === 'POST') {
    const { url: link } = JSON.parse(await readBody(req) || '{}');
    if (!/^https?:\/\//i.test(link || '')) return json(res, 400, { error: "That doesn't look like a web link." });
    try { return json(res, 200, await fetchRoute(link)); }
    catch (e) { return json(res, e.status || 502, { error: e.status ? e.message : `Couldn't fetch that link (${e.message}). Download the GPX and use Import route.` }); }
  }
  if (p === '/api/fetch-text' && req.method === 'GET') {
    const target = url.searchParams.get('url') || '';
    try { const r = await guardedGet(target, { hosts: TEXT_HOSTS, max: 8e6 }); return send(res, 200, r.body, 'text/plain; charset=utf-8'); }
    catch (e) { return json(res, 502, { error: e.message }); }
  }
  return json(res, 404, { error: 'not found' });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    const t = /^\/tiles\/(\d{1,2})\/(\d{1,6})\/(\d{1,6})\.png$/.exec(url.pathname);
    if (t) {
      await whoIs(req); // tiles are for signed-in people only
      const [z, x, y] = t.slice(1).map(Number);
      if (z > 17 || x >= 2 ** z || y >= 2 ** z) return send(res, 404, 'no tile', 'text/plain');
      if (url.searchParams.get('cached') === '1') {   // Get ready for the trail: only what this server already has, never a new OpenTopoMap download
        try { return send(res, 200, await fsp.readFile(path.join(DATA, 'tiles', String(z), String(x), y + '.png')), 'image/png', { 'Cache-Control': 'no-store' }); }
        catch (e) { return send(res, 404, 'not cached', 'text/plain', { 'Cache-Control': 'no-store' }); }
      }
      try { return send(res, 200, await tile(z, x, y), 'image/png', { 'Cache-Control': 'private, max-age=604800' }); }
      catch (e) { tileFail(`${z}/${x}/${y}`, e); return send(res, 503, 'tile unavailable', 'text/plain', { 'Retry-After': '5', 'Cache-Control': 'no-store' }); }
    }
    if (url.pathname === '/' || url.pathname === '/index.html') return sendFile(req, res, Buffer.from(indexHtml()), TYPES['.html'], 'no-cache');
    const name = path.basename(url.pathname);
    const f = path.join(PUBLIC, name);
    let st = null; if (name) try { st = await fsp.stat(f); } catch (e) { }
    if (st && st.isFile()) { const ext = path.extname(name); return sendFile(req, res, await staticFile(f, st), TYPES[ext] || 'application/octet-stream', ext === '.woff2' ? 'public, max-age=31536000, immutable' : 'public, max-age=3600'); }
    return send(res, 404, 'Not found', 'text/plain');
  } catch (e) {
    if (!e.status) log('error', req.method, url.pathname, e.message);
    if (!res.headersSent) json(res, e.status || 500, { error: e.status ? e.message : 'Server error' });
  }
});
try {
  fs.mkdirSync(path.join(DATA, 'users'), { recursive: true });
  const probe = path.join(DATA, '.write-test'); fs.writeFileSync(probe, 'ok'); fs.rmSync(probe);
} catch (e) {
  const uid = process.getuid ? process.getuid() : '?';
  console.error(`\n*** Can't write to ${DATA} (${e.code || e.message}). The app runs as user ${uid}.\n*** On TrueNAS: Datasets > trippin > Permissions > Edit: owner user and group "apps" (568) with read, write and execute, then start the app again.\n`);
  process.exit(1);
}
const PARKS = require('./parks.js')({ DATA, guardedGet, log });
const CHECK = require('./parkcheck.js')({ DATA, guardedGet, log });
const ROUTING = require('./routing.js')({ DATA, log, UA });
const OSM = require('./osm.js')({ DATA, log, UA });
const FRIENDS = require('./friends.js')({ log, UA });
const WEIGHTS = require('./weights.js')({ DATA, guardedGet, log });
const BARCODES = require('./barcodes.js')({ DATA, guardedGet, writeAtomic, log });
const GAUGES = require('./gauges.js')({ DATA, guardedGet, log });
const codeLog = new Map();
const MERGE = require('./merge.js');
const RECIPES = require('./recipes.js');
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { ROUTING.stop(); if (seenTimer && SEEN) { try { fs.writeFileSync(SEEN_FILE(), JSON.stringify(SEEN)); } catch (e) {} } process.exit(0); });
server.listen(PORT, () => log(`Trippin' in the Trees server ${VERSION} on port ${PORT}; data in ${DATA}; ${CF_TEAM ? 'Cloudflare Access: ' + CF_TEAM : 'Cloudflare Access not set'}${LOCAL_USER ? '; home-network user: ' + LOCAL_USER : ''}`));
