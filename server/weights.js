'use strict';
// Gear weight lookup: search the web for "<item> weight", read the top pages and pull out weights.
// Every page fetch goes through guardedGet (public addresses only, size and time limits). Results are cached.
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const G = { g: 1, gr: 1, gram: 1, grams: 1, kg: 1000, kilogram: 1000, kilograms: 1000, oz: 28.3495, ounce: 28.3495, ounces: 28.3495, lb: 453.592, lbs: 453.592, pound: 453.592, pounds: 453.592 };
const NUM = '(\\d{1,4}(?:[.,]\\d{1,3})?)';
const UNIT = '(kilograms?|kg|grams?|gr|g|ounces?|oz|pounds?|lbs?)\\b';
const RE_LBOZ = new RegExp(NUM + '\\s*(?:lbs?|pounds?)\\.?\\s*,?\\s*' + NUM + '\\s*(?:oz|ounces?)\\b', 'gi');
const RE_ONE = new RegExp(NUM + '\\s?' + UNIT, 'gi');

function decode(s) { return s.replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>'); }
function pageText(html) {
  return decode(html.replace(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi, ' $1 ')   // keep product data
    .replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
}
const n = s => parseFloat(String(s).replace(',', '.'));
// weights that sit right after the word "weight" (or in product data), in grams
function weightsIn(text) {
  const out = []; const re = /(weight|weighs|"weight")/gi; let m;
  while ((m = re.exec(text)) && out.length < 12) {
    const win = text.slice(m.index, m.index + 90);
    let w = null, shown = null, mm;
    RE_LBOZ.lastIndex = 0; if ((mm = RE_LBOZ.exec(win))) { w = n(mm[1]) * G.lb + n(mm[2]) * G.oz; shown = mm[0]; }
    else { RE_ONE.lastIndex = 0; if ((mm = RE_ONE.exec(win))) { const u = mm[2].toLowerCase(); w = n(mm[1]) * (G[u] || 1); shown = mm[0]; } }
    if (w && w >= 1 && w <= 20000 && !out.some(o => o.g === Math.round(w))) out.push({ g: Math.round(w), shown: shown.replace(/\s+/g, ' ').trim() });
  }
  // product data: "weight": { "value": 1.33, "unitCode": "KGM" }
  const LD = /"weight"\s*:\s*\{[^{}]{0,200}?"value"\s*:\s*"?(\d+(?:\.\d+)?)"?[^{}]{0,200}?"unitCode"\s*:\s*"(KGM|GRM|ONZ|LBR)"/gi; const UC = { KGM: 1000, GRM: 1, ONZ: 28.3495, LBR: 453.592 };
  while ((m = LD.exec(text)) && out.length < 14) { const w = Math.round(n(m[1]) * UC[m[2].toUpperCase()]); if (w >= 1 && w <= 20000 && !out.some(o => o.g === w)) out.unshift({ g: w, shown: m[1] + ' ' + { KGM: 'kg', GRM: 'g', ONZ: 'oz', LBR: 'lb' }[m[2].toUpperCase()] }); }
  return out;
}
const titleOf = html => { const m = /<title[^>]*>([\s\S]{0,300}?)<\/title>/i.exec(html); return m ? decode(m[1]).replace(/\s+/g, ' ').trim().slice(0, 90) : ''; };
const domainOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } };

module.exports = function weights({ DATA, guardedGet, log }) {
  const dir = path.join(DATA, 'weights');
  const KEY = (process.env.BRAVE_API_KEY || '').trim();

  async function searchLinks(q) {
    if (KEY) {   // optional: Brave Search API (free key) is steadier than reading a search page
      const r = await guardedGet('https://api.search.brave.com/res/v1/web/search?count=8&q=' + encodeURIComponent(q), { hosts: new Set(['api.search.brave.com']), max: 2e6, timeout: 10000, accept: 'application/json', headers: { 'X-Subscription-Token': KEY } });
      const j = JSON.parse(r.body.toString('utf8'));
      return ((j.web && j.web.results) || []).map(x => ({ url: x.url, title: x.title || '', snippet: (x.description || '').replace(/<[^>]+>/g, '') }));
    }
    const r = await guardedGet('https://html.duckduckgo.com/html/?q=' + encodeURIComponent(q), { hosts: new Set(['html.duckduckgo.com']), max: 2e6, timeout: 10000, accept: 'text/html' });
    const html = r.body.toString('utf8'), out = [];
    const re = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:class="result__snippet"[^>]*>([\s\S]*?)<\/a>)?/g; let m;
    while ((m = re.exec(html)) && out.length < 8) {
      let u = decode(m[1]); const uddg = /[?&]uddg=([^&]+)/.exec(u); if (uddg) u = decodeURIComponent(uddg[1]);
      if (u.startsWith('//')) u = 'https:' + u;
      if (!/^https?:\/\//.test(u) || /duckduckgo\.com\/y\.js|\/\/duckduckgo\.com/.test(u)) continue;   // skip ads
      out.push({ url: u, title: decode(m[2].replace(/<[^>]+>/g, '')).trim(), snippet: decode((m[3] || '').replace(/<[^>]+>/g, '')) });
    }
    return out;
  }

  async function lookup(name) {
    const q = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (q.length < 3) throw Object.assign(new Error('Give the item a longer name first'), { status: 400 });
    const query = q + ' weight';
    const file = path.join(dir, crypto.createHash('sha1').update(query.toLowerCase()).digest('hex') + '.json');
    try { const c = JSON.parse(await fsp.readFile(file, 'utf8')); if (Date.now() - c.at < 30 * 864e5 && c.results.length) return c; } catch (e) { }
    let links = [];
    try { links = await searchLinks(query); } catch (e) { log('weight search failed: ' + e.message); throw Object.assign(new Error("The web search didn't answer. Try again in a minute, or open the search yourself."), { status: 502 }); }
    const found = [];
    // weights in the search results themselves, then in the top pages (read side by side, 8 s each)
    for (const l of links) for (const w of weightsIn(l.title + ' ' + l.snippet)) found.push({ ...w, title: l.title.slice(0, 90), domain: domainOf(l.url), url: l.url });
    const pages = links.filter(l => !/\.pdf($|\?)/i.test(l.url)).slice(0, 5);
    await Promise.all(pages.map(async l => {
      try {
        const r = await guardedGet(l.url, { max: 1.5e6, timeout: 8000, accept: 'text/html' });
        if (!/html|text/i.test(r.type)) return;
        const html = r.body.toString('utf8'), t = titleOf(html) || l.title;
        for (const w of weightsIn(pageText(html)).slice(0, 4)) found.push({ ...w, title: t.slice(0, 90), domain: domainOf(r.finalUrl), url: r.finalUrl });
      } catch (e) { }
    }));
    // merge near-equal weights (within 3%), most often seen first, one row per weight
    const groups = [];
    for (const f of found) { const g = groups.find(x => Math.abs(x.g - f.g) <= Math.max(2, x.g * 0.03)); if (g) { g.n++; if (!g.domains.includes(f.domain)) g.domains.push(f.domain); } else groups.push({ ...f, n: 1, domains: [f.domain] }); }
    groups.sort((a, b) => b.n - a.n || a.g - b.g);
    const results = groups.slice(0, 5).map(g => ({ g: g.g, shown: g.shown, title: g.title, domain: g.domain, url: g.url, seen: g.domains.length }));
    const out = { query, at: Date.now(), results };
    if (results.length) { try { await fsp.mkdir(dir, { recursive: true }); await fsp.writeFile(file, JSON.stringify(out)); } catch (e) { } }
    return out;
  }
  return { lookup, weightsIn };
};
