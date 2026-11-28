'use strict';
// Monthly check of Parks Canada's emergency contacts page. Changes are flagged for the
// admin to approve; nothing changes for hikers until a change is approved.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const PC_URL = 'https://parks.canada.ca/voyage-travel/securite-safety/urgence-emergency';
const REFRESH_MS = 30 * 864e5;
const PHONE = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}|\b911\b/g;
// The numbers built into the app for parks Stephen checked by hand (27 Nov 2026).
const CURATED = {
  bykt: { name: 'Banff, Yoho and Kootenay', match: /banff/i, nums: ['403-762-1470', '403-762-4506'] },
  jasper: { name: 'Jasper', match: /jasper/i, nums: ['780-852-6155', '780-852-3100'] },
  glrev: { name: 'Glacier and Mount Revelstoke', match: /revelstoke|glacier national park/i, nums: ['1-877-852-3100'] },
  waterton: { name: 'Waterton Lakes', match: /waterton/i, nums: ['1-888-927-3367'] },
  pacrim: { name: 'Pacific Rim', match: /pacific rim/i, nums: ['250-726-3604', '1-877-852-3100'] },
};
const digits = s => String(s).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '-', mdash: '-', eacute: 'é', egrave: 'è', ecirc: 'ê', agrave: 'à', ccedil: 'ç', ocirc: 'ô', icirc: 'î' };
const decode = s => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENT[e.toLowerCase()] ?? m));
const text = h => decode(h.replace(/<(br|\/p|\/li|\/div|\/strong|\/h\d)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ')).split('\n').map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean);

// Same reading of the table as the app's parsePcTable: [location, [[label, number], ...]]
function parse(html) {
  const rows = [];
  for (const tr of html.match(/<tr[\s\S]*?<\/tr>/gi) || []) {
    const cells = tr.match(/<t[dh][\s\S]*?<\/t[dh]>/gi) || [];
    if (cells.length < 2) continue;
    const loc = text(cells[cells.length - 2]).join(' ');
    const parts = text(cells[cells.length - 1]), lines = []; let label = '';
    for (const p of parts) {
      const nums = p.match(PHONE);
      if (nums) { const lead = p.replace(PHONE, '').replace(/\s+or\s*$/i, '').replace(/[:,;\s]+$/, '').replace(/\s{2,}/g, ' ').trim(); lines.push([(lead || label || 'Emergency').replace(/\s*\([^)]*\)/g, '').trim(), nums.join(' or ')]); label = ''; }
      else if (!/^n\/?a$/i.test(p)) label = label ? label + ' ' + p : p;
    }
    if (lines.length && /national|park|reserve|site|marine/i.test(loc)) rows.push([loc, lines]);
  }
  return rows;
}

module.exports = function parkCheck({ DATA, guardedGet, log }) {
  const FILE = path.join(DATA, 'park-numbers.json');
  let st = { approvedRows: null, rowsAt: null, overrides: {}, pending: [], dismissed: [], checked: null, error: '' };
  try { st = { ...st, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch (e) { }
  const save = async () => { const tmp = FILE + '.tmp'; await fsp.writeFile(tmp, JSON.stringify(st)); await fsp.rename(tmp, FILE); };
  const key = o => crypto.createHash('sha1').update(JSON.stringify(o)).digest('hex').slice(0, 12);
  const numsOf = lines => [...new Set(lines.flatMap(l => (l[1].match(PHONE) || []).map(digits)))].sort();
  let running = false;

  async function run() {
    if (running) return; running = true;
    try {
      const html = (await guardedGet(PC_URL, { max: 8e6 })).body.toString('utf8');
      const rows = parse(html);
      if (rows.length < 20) throw new Error('the page layout seems to have changed (' + rows.length + ' rows read)');
      const pending = [];
      const add = item => { item.key = key([item.kind, item.park, item.new]); if (!st.dismissed.includes(item.key)) pending.push(item); };
      if (!st.approvedRows) { st.approvedRows = rows; st.rowsAt = new Date().toISOString(); }
      else {
        const old = new Map(st.approvedRows.map(r => [r[0], r[1]]));
        for (const [loc, lines] of rows) {
          const o = old.get(loc);
          if (!o) add({ kind: 'added', park: loc, old: null, new: lines });
          else if (numsOf(o).join() !== numsOf(lines).join()) add({ kind: 'changed', park: loc, old: o, new: lines });
          old.delete(loc);
        }
        for (const [loc, lines] of old) add({ kind: 'removed', park: loc, old: lines, new: null });
      }
      // The hand-checked numbers built into the app: still listed on the page?
      for (const [id, c] of Object.entries(CURATED)) {
        if (st.overrides[id]) continue;
        const row = rows.find(r => c.match.test(r[0]));
        const onPage = row ? numsOf(row[1]) : [];
        const missing = c.nums.filter(n => !onPage.includes(digits(n)));
        if (missing.length) add({ kind: 'curated', id, park: c.name, old: missing.map(n => ['In the app', n]), new: row ? row[1] : null, missing });
      }
      st.pending = pending; st.checked = new Date().toISOString(); st.error = '';
      log('park number check:', rows.length, 'rows,', pending.length, 'to review');
    } catch (e) { st.checked = new Date().toISOString(); st.error = e.message; log('park number check failed:', e.message); }
    running = false;
    await save().catch(() => { });
  }

  async function decide(k, action) {
    const i = st.pending.findIndex(p => p.key === k);
    if (i < 0) throw Object.assign(new Error('That change is no longer waiting'), { status: 404 });
    const p = st.pending[i];
    if (action === 'approve') {
      if (p.kind === 'curated') { if (p.new) st.overrides[p.id] = p.new; }
      else {
        const rows = (st.approvedRows || []).filter(r => r[0] !== p.park);
        if (p.new) rows.push([p.park, p.new]);
        st.approvedRows = rows; st.rowsAt = new Date().toISOString();
      }
    } else st.dismissed.push(k);
    st.pending.splice(i, 1);
    await save();
  }

  const due = () => !st.checked || Date.now() - Date.parse(st.checked) > REFRESH_MS;
  setTimeout(() => { if (due()) run(); }, 30000);
  setInterval(() => { if (due()) run(); }, 6 * 3600e3).unref();

  return {
    numbers: () => ({ rows: st.approvedRows || [], rowsAt: st.rowsAt, overrides: st.overrides }),
    status: () => ({ checked: st.checked, error: st.error, pending: st.pending, running }),
    run: async () => { await run(); return { checked: st.checked, error: st.error, pending: st.pending.length }; },
    decide,
    _parse: parse,
  };
};
