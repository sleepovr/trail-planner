'use strict';
// Trail routing for the route builder: runs BRouter (bundled in the image) on
// localhost and downloads its map tiles (5x5 degree "segments") on first use.
// Tiles come from brouter.de and are refreshed after REFRESH_DAYS.
const https = require('node:https');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

module.exports = function routing({ DATA, log, UA }) {
  const BR = process.env.BROUTER_DIR || path.join(__dirname, 'brouter');
  const JAR = path.join(BR, 'brouter.jar');
  const PROFILES = path.join(BR, 'profiles2');
  const DIR = path.join(DATA, 'brouter');
  const SEG = path.join(DIR, 'segments4');
  const CUSTOM = path.join(DIR, 'customprofiles');
  const PORT = +(process.env.BROUTER_PORT || 17777);
  const SEG_BASE = (process.env.BROUTER_SEGMENTS_URL || 'https://brouter.de/brouter/segments4').replace(/\/+$/, '');
  const REFRESH_DAYS = +(process.env.BROUTER_REFRESH_DAYS || 60);
  const PROFILE = process.env.BROUTER_PROFILE || 'hiking-mountain';
  const JAVA_OPTS = (process.env.BROUTER_JAVA_OPTS || '-Xmx512M -Xms128M -Xmn8M -DmaxRunningTime=120 -DuseRFCMimeType=false').split(/\s+/).filter(Boolean);

  const SNAP_M = +(process.env.BROUTER_SNAP_METRES || 600);
  const metres = (a, b) => { const R = 6371e3, r = Math.PI / 180, dLa = (b[0] - a[0]) * r, dLo = (b[1] - a[1]) * r, x = Math.sin(dLa / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
  const available = () => fs.existsSync(JAR) && fs.existsSync(PROFILES);
  const jobs = new Map();      // tile name -> {got,total,error}
  const missing = new Set();   // tiles that don't exist on the server (open ocean etc.)
  let proc = null, ready = null, restartAfter = false;

  const tileName = (lat, lon) => {
    const lo = Math.floor(lon / 5) * 5, la = Math.floor(lat / 5) * 5;
    return `${lo < 0 ? 'W' + -lo : 'E' + lo}_${la < 0 ? 'S' + -la : 'N' + la}`;
  };
  // Tiles under every point, along the straight line between points, and any tile
  // within ~10 km of them (routes can wander a little off the straight line).
  function tilesFor(pts) {
    const out = new Set(), add = (la, lo) => { for (const d of [[0, 0], [.1, 0], [-.1, 0], [0, .15], [0, -.15]]) out.add(tileName(la + d[0], lo + d[1])); };
    for (let i = 0; i < pts.length; i++) {
      add(pts[i][0], pts[i][1]);
      if (i) { const [a, b] = [pts[i - 1], pts[i]], n = Math.ceil(Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) / .05); for (let k = 1; k < n; k++) add(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n); }
    }
    return [...out].filter(t => !missing.has(t));
  }
  const file = t => path.join(SEG, t + '.rd5');
  const have = t => fs.existsSync(file(t));
  const stale = t => { try { return Date.now() - fs.statSync(file(t)).mtimeMs > REFRESH_DAYS * 864e5; } catch (e) { return false; } };

  function download(t) {
    if (jobs.has(t)) return;
    const job = { got: 0, total: 0, error: null };
    jobs.set(t, job);
    fs.mkdirSync(SEG, { recursive: true });
    const tmp = file(t) + '.part';
    const fresh = !have(t);
    log('routing: downloading map tile', t);
    const get = (url, hops) => {
      const req = (url.startsWith('http:') ? http : https).get(url, { headers: { 'User-Agent': UA }, timeout: 60000 }, res => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && hops < 4) { res.resume(); return get(new URL(res.headers.location, url).toString(), hops + 1); }
        if (res.statusCode === 404) { res.resume(); missing.add(t); jobs.delete(t); log('routing: no map tile', t, '(nothing there)'); return; }
        if (res.statusCode !== 200) { res.resume(); return fail(new Error('HTTP ' + res.statusCode)); }
        job.total = +(res.headers['content-length'] || 0);
        const out = fs.createWriteStream(tmp);
        res.on('data', c => { job.got += c.length; });
        res.pipe(out);
        out.on('finish', () => {
          if (job.total && job.got !== job.total) return fail(new Error('download cut short'));
          fs.rename(tmp, file(t), e => {
            if (e) return fail(e);
            jobs.delete(t);
            log('routing: map tile ready', t, Math.round(job.got / 1e6) + ' MB');
            if (!fresh) restartAfter = true; // BRouter keeps old tiles open; restart it to pick up the new one
            if (restartAfter && proc && ![...jobs.keys()].length) { restartAfter = false; stop(); }
          });
        });
        out.on('error', fail);
        res.on('error', fail);
      });
      req.on('timeout', () => req.destroy(new Error('timed out')));
      req.on('error', fail);
    };
    const fail = e => { job.error = String(e.message || e); log('routing: tile', t, 'failed:', job.error); fs.rm(tmp, { force: true }, () => { }); setTimeout(() => jobs.delete(t), 60e3); };
    get(`${SEG_BASE}/${t}.rd5`, 0);
  }

  function stop() { if (proc) { try { proc.kill(); } catch (e) { } } proc = null; ready = null; }
  function start() {
    if (ready) return ready;
    fs.mkdirSync(SEG, { recursive: true }); fs.mkdirSync(CUSTOM, { recursive: true });
    const args = [...JAVA_OPTS, '-cp', JAR, 'btools.server.RouteServer', SEG, PROFILES, CUSTOM, String(PORT), '2', '127.0.0.1'];
    log('routing: starting BRouter');
    const p = spawn(process.env.JAVA || 'java', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    proc = p;
    let err = '';
    p.stderr.on('data', d => { err = (err + d).slice(-2000); });
    p.on('exit', code => { if (proc === p) { proc = null; ready = null; log('routing: BRouter stopped', code ?? '', err.trim().split('\n').pop() || ''); } });
    ready = (async () => {
      for (let i = 0; i < 60; i++) {
        if (proc !== p) throw new Error('BRouter would not start' + (err ? ': ' + err.trim().split('\n').pop() : ''));
        if (await ping()) return true;
        await new Promise(r => setTimeout(r, 250));
      }
      stop(); throw new Error('BRouter did not start in time');
    })();
    ready.catch(() => { });
    return ready;
  }
  const ping = () => new Promise(ok => { const s = require('node:net').connect(PORT, '127.0.0.1'); s.on('connect', () => { s.destroy(); ok(true); }); s.on('error', () => ok(false)); });

  function brGet(q) {
    return new Promise((ok, no) => {
      const req = http.get({ host: '127.0.0.1', port: PORT, path: '/brouter?' + q, timeout: 130000 }, res => {
        const ch = []; res.on('data', c => ch.push(c)); res.on('end', () => ok({ status: res.statusCode, text: Buffer.concat(ch).toString('utf8') }));
      });
      req.on('timeout', () => req.destroy(new Error('routing timed out')));
      req.on('error', no);
    });
  }

  function pending(tiles) {
    return { pending: true, tiles: tiles.map(t => ({ name: t, got: jobs.get(t)?.got || 0, total: jobs.get(t)?.total || 0, error: jobs.get(t)?.error || null })) };
  }

  // pts: [[lat,lon],...] (2 or more). Returns {pts:[[lat,lon,ele|null]], dist} or {pending,tiles} or throws {status,message}.
  async function route(pts) {
    if (!available()) throw Object.assign(new Error('Trail routing is not installed in this server image'), { status: 501 });
    if (!Array.isArray(pts) || pts.length < 2 || pts.length > 50 || pts.some(p => !Array.isArray(p) || !isFinite(p[0]) || !isFinite(p[1]) || Math.abs(p[0]) > 85 || Math.abs(p[1]) > 180)) throw Object.assign(new Error('Send 2 to 50 points as [lat, lon]'), { status: 400 });
    const need = tilesFor(pts), absent = need.filter(t => !have(t));
    for (const t of need) if (!have(t) || stale(t)) download(t);
    const waiting = absent.filter(t => jobs.has(t));
    if (waiting.length) return pending(waiting);
    await start();
    const q = `lonlats=${pts.map(p => (+p[1]).toFixed(6) + ',' + (+p[0]).toFixed(6)).join('%7C')}&profile=${encodeURIComponent(PROFILE)}&alternativeidx=0&format=geojson`;
    let r;
    try { r = await brGet(q); } catch (e) { stop(); throw Object.assign(new Error('Trail routing failed: ' + e.message), { status: 502 }); }
    if (r.status === 200 && r.text.trim().startsWith('{')) {
      const g = JSON.parse(r.text), f = g.features && g.features[0];
      const c = (f && f.geometry && f.geometry.coordinates) || [];
      const out = c.map(p => [+p[1].toFixed(6), +p[0].toFixed(6), p.length > 2 && p[2] > -500 ? Math.round(p[2] * 10) / 10 : null]);
      const dist = +(f?.properties?.['track-length'] || 0);
      // BRouter snaps each point to the nearest way, however far; refuse big jumps.
      const far = [[pts[0], out[0]], [pts[pts.length - 1], out[out.length - 1]]].some(([a, b]) => !b || metres(a, b) > SNAP_M);
      if (out.length < 2 || far) throw Object.assign(new Error('No trail found near that point. Tap closer to a trail, or use Off trail.'), { status: 422 });
      return { pts: out, dist, ascend: +(f?.properties?.['filtered ascend'] || 0) };
    }
    const msg = r.text.trim();
    const m = /datafile\s+(\S+)\.rd5\s+not found/i.exec(msg);
    if (m && missing.has(m[1])) throw Object.assign(new Error('There is no trail map for this area'), { status: 422 });
    if (m) { download(m[1]); if (jobs.has(m[1])) return pending([m[1]]); throw Object.assign(new Error('No trail map for this area'), { status: 422 }); }
    if (/not mapped|no track found|target island|position not found|from-position|to-position|via-position/i.test(msg)) throw Object.assign(new Error('No trail found near that point. Tap closer to a trail, or use Off trail.'), { status: 422 });
    if (/operation killed|timeout/i.test(msg)) throw Object.assign(new Error('That stretch is too long to route. Add a point in between.'), { status: 422 });
    throw Object.assign(new Error('Trail routing failed: ' + msg.slice(0, 200)), { status: 502 });
  }

  function status() {
    let tiles = [];
    try { tiles = fs.readdirSync(SEG).filter(n => n.endsWith('.rd5')).map(n => { const st = fs.statSync(path.join(SEG, n)); return { name: n.slice(0, -4), mb: Math.round(st.size / 1e5) / 10, updated: st.mtime.toISOString().slice(0, 10) }; }); } catch (e) { }
    return { available: available(), running: !!proc, profile: PROFILE, tiles, downloading: [...jobs].map(([name, j]) => ({ name, got: j.got, total: j.total, error: j.error })) };
  }

  return { route, status, tileName, tilesFor, stop };
};
