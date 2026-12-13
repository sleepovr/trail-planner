'use strict';
// Test of water crossings on real map data (run in CI on the branch "next"):
//   node server/test/water-crossings.js <region.osm.pbf> <data dir> <region path> "<route relation name>"
// Indexes the extract the way the server does, rebuilds the named hiking route from its OSM relation,
// and prints every crossing the server would show.
const fs = require('node:fs'), path = require('node:path');
const { index, blobs, block } = require('../osmpbf.js');
const [file, DATA, REGION, NAME] = process.argv.slice(2);
const slug = REGION.split('/').pop();
(async () => {
  let t = Date.now(); const mem = () => Math.round(process.memoryUsage().rss / 1e6) + ' MB';
  const dir = path.join(DATA, 'osm'); fs.mkdirSync(path.join(dir, 'water'), { recursive: true });
  const wd = path.join(dir, 'water', slug);
  const d = index(file, (st, n) => { }, wd + '.part');
  console.log(`indexed in ${((Date.now() - t) / 1000).toFixed(1)} s, ${d.items.length} places, water ${JSON.stringify(d.water)}, rss ${mem()}`);
  const water = d.water; delete d.water; d.built = new Date().toISOString(); d.region = REGION;
  fs.writeFileSync(path.join(dir, slug + '.json'), JSON.stringify(d));
  fs.rmSync(wd, { recursive: true, force: true }); fs.renameSync(wd + '.part', wd);
  fs.writeFileSync(path.join(wd, 'meta.json'), JSON.stringify({ v: 3, built: d.built, ...water }));
  const du = fs.readdirSync(wd).reduce((a, f) => a + fs.statSync(path.join(wd, f)).size, 0);
  console.log(`water cells on disk: ${(du / 1e6).toFixed(1)} MB in ${fs.readdirSync(wd).length} files`);

  const hav = (a, b) => { const R = 6371000, r = x => x * Math.PI / 180, dLa = r(b[0] - a[0]), dLo = r(b[1] - a[1]); const h = Math.sin(dLa / 2) ** 2 + Math.cos(r(a[0])) * Math.cos(r(b[0])) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
  let line;
  if (/\.json$/.test(NAME)) { // a recorded track instead of a named trail: [[lat, lon], ...]
    if (!fs.existsSync(NAME)) { console.log('track file not here (only on a test branch):', NAME); process.exit(0); }
    line = JSON.parse(fs.readFileSync(NAME, 'utf8'));
  } else {
  // the route: relation members (ways) in order, joined end to end
  let rel = null; for (const b of blobs(file)) { block(b, { relation(id, tags, m) { if (!rel && tags.name === NAME && /hiking|foot/.test(tags.route || '')) rel = { id, tags, m }; } }); if (rel) break; }
  let wids, wr = new Map();
  if (rel) {
    wids = rel.m.filter(x => x.type === 'way').map(x => x.id); const want = new Set(wids);
    console.log(`relation ${rel.id}: ${wids.length} ways`);
    for (const b of blobs(file)) block(b, { way(id, tags, refs) { if (want.has(id)) wr.set(id, refs); } });
  } else { // no route relation: the trail's ways by name
    const nm = NAME.toLowerCase(); wids = [];
    for (const b of blobs(file)) block(b, { way(id, tags, refs) { if (tags.highway && (tags.name || '').toLowerCase() === nm) { wids.push(id); wr.set(id, refs); } } });
    console.log(`no route relation; ${wids.length} ways named "${NAME}"`);
    if (!wids.length) { console.log('trail not found:', NAME); process.exit(1); }
  }
  const nodes = new Map(); for (const r of wr.values()) for (const n of r) nodes.set(n, null);
  for (const b of blobs(file)) block(b, { node(id, lat, lon) { if (nodes.has(id)) nodes.set(id, [lat, lon]); } });
  // join ways end to end; a jump over 1 km starts a new piece, and the longest piece is the trail
  const pieces = []; line = [];
  for (const id of wids) {
    const pts = (wr.get(id) || []).map(n => nodes.get(n)).filter(Boolean); if (pts.length < 2) continue;
    if (!line.length) { line = pts.slice(); continue; }
    const end = line[line.length - 1], st = line[0];
    const dF = hav(end, pts[0]), dB = hav(end, pts[pts.length - 1]), dSF = hav(st, pts[0]), dSB = hav(st, pts[pts.length - 1]);
    const m = Math.min(dF, dB, dSF, dSB);
    if (m > 1000) { pieces.push(line); line = pts.slice(); continue; }
    if (m === dSF || m === dSB) line.reverse();
    const e2 = line[line.length - 1]; line.push(...(hav(e2, pts[0]) <= hav(e2, pts[pts.length - 1]) ? pts : pts.slice().reverse()));
  }
  pieces.push(line);
  const plen = p => { let d = 0; for (let i = 1; i < p.length; i++) d += hav(p[i - 1], p[i]); return d; };
  console.log('pieces (km):', pieces.map(p => (plen(p) / 1000).toFixed(1)).join(', '));
  // start with the longest piece's far end, then keep adding the nearest piece within 3 km (the gaps are beach sections or bits missing from the route)
  const rest = pieces.slice().sort((a, b) => plen(b) - plen(a)); line = rest.shift().slice(); const used = [(plen(line) / 1000).toFixed(1)];
  for (;;) {
    let best = null;
    for (const [k, p] of rest.entries()) for (const [atEnd, rev] of [[1, 0], [1, 1], [0, 0], [0, 1]]) {
      const a = atEnd ? line[line.length - 1] : line[0], b = rev ? p[p.length - 1] : p[0], d = hav(a, b);
      if (!best || d < best.d) best = { d, k, atEnd, rev };
    }
    if (!best || best.d > 3000) break;
    let p = rest.splice(best.k, 1)[0].slice(); if (best.rev) p.reverse();
    if (best.atEnd) line.push(...p); else line.unshift(...p.reverse());
    used.push((plen(p) / 1000).toFixed(1) + (best.d > 50 ? ' (gap ' + Math.round(best.d) + ' m)' : ''));
  }
  if (process.env.REVERSE ? line[0][0] > line[line.length - 1][0] : line[0][0] < line[line.length - 1][0]) line.reverse(); // north to south (REVERSE=1: south to north)
  console.log('joined:', used.join(' + '), rest.length ? ' · left out: ' + rest.map(p => (plen(p) / 1000).toFixed(1)).join(', ') : '');
  }
  let km = 0; const cum = [0]; for (let i = 1; i < line.length; i++) { km += hav(line[i - 1], line[i]); cum.push(km); }
  console.log(`route: ${line.length} points, ${(km / 1000).toFixed(1)} km, from ${line[0].map(v => v.toFixed(4))} to ${line[line.length - 1].map(v => v.toFixed(4))}`);

  process.env.OSM_REGIONS = REGION;
  const osm = require('../osm.js')({ DATA, log: () => { }, UA: 'test' });
  await new Promise(r => setTimeout(r, 1500));
  t = Date.now(); const r = osm.crossings(line, true);
  console.log(`crossings in ${Date.now() - t} ms: covered ${r.covered}, partial ${r.partial}, ${r.list.length} found\n`);
  const counts = {};
  for (const c of r.list) { counts[c.how] = (counts[c.how] || 0) + 1;
    const at = cum[c.i] + c.f * (cum[c.i + 1] - cum[c.i]);
    console.log(`km ${(at / 1000).toFixed(1).padStart(5)}  ${c.how.padEnd(8)} ${c.size.padEnd(6)} ${String(c.up).padStart(6)} km  ${c.kind.padEnd(7)} ${c.name || '(no name)'}${c.seasonal ? ' (seasonal)' : ''}  ${c.lat.toFixed(5)}, ${c.lon.toFixed(5)}${c.why ? '   nearest: ' + c.why : ''}`); }
  console.log('\n' + JSON.stringify(counts));
  fs.writeFileSync(path.join(DATA, 'crossings.json'), JSON.stringify({ ...r, route: line.map(p => [+p[0].toFixed(6), +p[1].toFixed(6)]) }));
  fs.writeFileSync(path.join(DATA, 'result.json'), JSON.stringify({ list: r.list.map(({ why, ...c }) => c), route: line.map(p => [+p[0].toFixed(5), +p[1].toFixed(5)]) }));
  if (!r.covered || r.list.length < 5) { console.log('too few crossings: something is wrong'); process.exit(1); }
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
