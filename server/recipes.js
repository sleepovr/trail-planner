'use strict';
// Recipes: read a recipe page (schema.org Recipe data, or the Ingredients / Steps lists on the page) and split ingredient lines.
const ENT = { ntilde: 'ñ', Ntilde: 'Ñ', eacute: 'é', egrave: 'è', ccedil: 'ç', deg: '°', ndash: '–', mdash: '—', hellip: '…', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"' };
const decode = s => String(s || '').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&([a-zA-Z]+);/g, (m, n) => ENT[n] || m).replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#x27;|&rsquo;|&#8217;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&frac12;/g, '1/2').replace(/&frac14;/g, '1/4').replace(/&frac34;/g, '3/4').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const FR = { '½': '1/2', '¼': '1/4', '¾': '3/4', '⅓': '1/3', '⅔': '2/3', '⅛': '1/8' };
const num = s => { s = String(s).trim(); for (const k in FR) s = s.replace(k, FR[k]); const m = /^(\d+)\s+(\d+)\/(\d+)$/.exec(s); if (m) return +m[1] + m[2] / m[3]; const f = /^(\d+)\/(\d+)$/.exec(s); if (f) return f[1] / f[2]; const n = parseFloat(s); return Number.isFinite(n) ? n : null; };
const NUMRE = '(\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d+(?:\\.\\d+)?|[½¼¾⅓⅔⅛])';
// "Bacon - 4 strips", "Pickled Jalapeños - 1/4 C / 30 g", "Boxed Mac & Cheese - 1 - 7.25 oz / 205 g", "Water - 12 oz / 750 ml", "4 strips bacon"
function parseLine(line) {
  line = decode(line).replace(/^\d+\.\s+/, '').trim(); if (!line) return null;
  for (const k in FR) line = line.replace(new RegExp('(\\d)\\s*' + k, 'g'), '$1 ' + FR[k]).replace(new RegExp(k, 'g'), FR[k]);   // 1½ → 1 1/2
  let name, amt;
  const dash = line.indexOf(' - ');
  if (dash > 0) { name = line.slice(0, dash).trim(); amt = line.slice(dash + 3).trim(); }
  else { const m = new RegExp('^' + NUMRE + '(?:\\s*[-–]\\s*' + NUMRE + ')?\\s*([a-zA-Z.]+)?\\s+(.+)$').exec(line); if (m) { name = m[4]; amt = line.slice(0, line.length - m[4].length).trim(); } else { name = line; amt = ''; } }
  let qty = null, unit = '';
  const box = new RegExp('^' + NUMRE + '\\s+-\\s+').exec(amt);                              // "1 - 7.25 oz / 205 g": one box
  const metric = /\/\s*(?:\d+(?:\.\d+)?\s*-\s*)?(\d+(?:\.\d+)?)\s*(g|kg|ml|l)\b/i.exec(amt);  // the metric amount after a slash
  if (box) { qty = num(box[1]); unit = ''; }
  else if (metric) { qty = +metric[1]; unit = metric[2].toLowerCase(); }
  else { const m = new RegExp('^' + NUMRE + '(?:\\s*[-–]\\s*' + NUMRE + ')?\\s*([a-zA-Z.]+)?').exec(amt); if (m) { qty = num(m[2] || m[1]); unit = (m[3] || '').replace(/\.$/, '').toLowerCase(); } }
  return { name: name.slice(0, 100), amt: amt.slice(0, 60), qty: qty == null ? null : Math.round(qty * 100) / 100, unit: unit.slice(0, 20) };
}
function fromHtml(html, url) {
  const out = { name: '', ings: [], steps: '', url, cal: null, feeds: null };
  // 1. schema.org Recipe in JSON-LD
  const blocks = [...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]);
  const find = o => { if (!o || typeof o !== 'object') return null; if (Array.isArray(o)) { for (const x of o) { const r = find(x); if (r) return r; } return null; }
    const t = [].concat(o['@type'] || []); if (t.includes('Recipe')) return o; return find(o['@graph']) || null; };
  for (const b of blocks) { let j; try { j = JSON.parse(b); } catch (e) { continue; } const r = find(j); if (!r) continue;
    out.name = decode(r.name); out.ings = [].concat(r.recipeIngredient || []).map(parseLine).filter(Boolean);
    const P = [{ name: 'Steps', L: [] }]; const walk = x => { if (!x) return; if (typeof x === 'string') P[P.length - 1].L.push(decode(x)); else if (Array.isArray(x)) x.forEach(walk);
      else if (x.itemListElement) { P.push({ name: decode(x.name || '') || 'Steps', L: [] }); walk(x.itemListElement); } else if (x.text) P[P.length - 1].L.push(decode(x.text)); };
    walk(r.recipeInstructions); out.steps = stepText(P.filter(p => p.L.length));
    const c = r.nutrition && parseFloat(String(r.nutrition.calories || '')); if (c) out.cal = Math.round(c);
    const y = parseFloat([].concat(r.recipeYield || [])[0]); if (y) out.feeds = y;
    if (out.ings.length) return out.steps ? out : fromHeadings(html, out); }
  // 2. the lists under the page's headings. A heading can be <h1>-<h6> or a short bold line (Squarespace pages);
  // steps can be split in parts ("At home", "At camp"), each kept with its name
  return fromHeadings(html, out);
}
const STEPW = /\b(steps?|directions?|instructions?|method|preparation|prep|how to (make|cook)|at home|at camp|in camp|on (the )?trail|in the field|cooking|to make)\b/i;
function heads(html) {
  const H = [];
  for (const m of html.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi)) H.push({ at: m.index, end: m.index + m[0].length, text: decode(m[2]) });
  for (const m of html.matchAll(/<p\b[^>]*>\s*<(strong|b)\b[^>]*>([\s\S]{1,80}?)<\/\1>\s*:?\s*<\/p>/gi)) H.push({ at: m.index, end: m.index + m[0].length, text: decode(m[2]) });
  return H.filter(h => h.text && h.text.length <= 60).sort((a, b) => a.at - b.at);
}
function fromHeadings(html, out) {
  const H = heads(html), items = (from, to) => { const part = html.slice(from, Math.min(to, from + 30000));
    let L = [...part.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map(x => decode(x[1])).filter(Boolean);
    if (!L.length) L = [...part.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(x => decode(x[1]).replace(/^\d+[.)]\s*/, '')).filter(t => t && t.length > 3);
    return L.slice(0, 60); };
  const kind = t => { t = t.replace(/:$/, '').trim(); if (/ingredients?\b/i.test(t) && t.length <= 40) return 'ing'; if (STEPW.test(t) && t.length <= 40) return 'step'; return ''; };
  const parts = [];
  H.forEach((h, i) => { const k = kind(h.text); if (!k) return; const L = items(h.end, i + 1 < H.length ? H[i + 1].at : html.length); if (L.length) parts.push({ k, name: h.text.replace(/:$/, '').trim(), L }); });
  if (!out.ings.length) out.ings = parts.filter(x => x.k === 'ing').flatMap(x => x.L).map(parseLine).filter(Boolean).slice(0, 60);
  if (!out.steps) out.steps = stepText(parts.filter(x => x.k === 'step').map(x => ({ name: x.name, L: x.L })));
  if (!out.name) { const t = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html) || /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html); out.name = t ? decode(t[1]).replace(/\s*[|–-]\s*Outdoor Eats.*$/i, '').slice(0, 120) : ''; }
  const w = /Weight per serving/i.exec(html); if (w && out.g == null) { const near = decode(html.slice(Math.max(0, w.index - 600), w.index)); const g = /~?\s*(\d{2,4})\s*g\b(?!.*\d+\s*g\b)/.exec(near); if (g) out.g = +g[1]; }
  return out;
}
// steps in parts: a part's name on its own line when there's more than one, or when it says where ("At camp")
function stepText(P) {
  const many = P.length > 1;
  return P.map(p => (many || !/^(steps?|directions?|instructions?|method)$/i.test(p.name) ? p.name + ':\n' : '') + p.L.map((s, i) => (i + 1) + '. ' + s).join('\n')).join('\n').slice(0, 5000);
}
module.exports = { parseLine, fromHtml };
