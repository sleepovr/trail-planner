'use strict';
// Food barcodes: what your group saved for a barcode, else Open Food Facts (free, open food database).
// Only the barcode number leaves the server. Found foods are kept in DATA/barcodes.json so a second scan
// needs no lookup, and a food someone in the group saves with its barcode replaces what Open Food Facts said.
const fsp = require('node:fs/promises');
const path = require('node:path');

module.exports = function ({ DATA, guardedGet, writeAtomic, log }) {
  const file = path.join(DATA, 'barcodes.json');
  let lock = Promise.resolve();
  const load = async () => { try { const j = JSON.parse(await fsp.readFile(file, 'utf8')); return j && j.codes ? j : { codes: {} }; } catch (e) { return { codes: {} }; } };
  const s = (v, n) => String(v == null ? '' : v).slice(0, n).trim();
  const num = v => { const n = Number(v); return v != null && v !== '' && Number.isFinite(n) && n >= 0 && n < 1e5 ? Math.round(n) : null; };
  const missed = new Map();   // barcodes Open Food Facts didn't know, for an hour, so a retry doesn't ask again

  async function remember(code, f) {
    if (!/^\d{8,14}$/.test(code)) return;
    const run = lock.then(async () => {
      const j = await load();
      j.codes[code] = { name: s(f.name, 200), cat: s(f.cat, 60), g: num(f.g), cal: num(f.cal), src: f.src === 'off' ? 'off' : 'group', updated: Date.now() };
      await writeAtomic(file, JSON.stringify(j));
    });
    lock = run.catch(() => { }); return run;
  }

  // Open Food Facts gives grams per package (product_quantity) and calories per 100 g; the pantry wants one package
  function fromOff(p) {
    const name = s(p.product_name_en || p.product_name || p.generic_name, 160), brand = s(String(p.brands || '').split(',')[0], 60);
    const full = brand && name && !name.toLowerCase().includes(brand.toLowerCase()) ? brand + ' ' + name : name || brand;
    const unit = String(p.product_quantity_unit || '').toLowerCase();
    let g = num(p.product_quantity); if (g != null && unit && unit !== 'g' && unit !== 'ml') g = null;
    if (g == null) { const m = /(\d+(?:[.,]\d+)?)\s*(kg|g|ml|l|oz)\b/i.exec(String(p.quantity || '')); if (m) { const v = parseFloat(m[1].replace(',', '.')), u = m[2].toLowerCase(); g = Math.round(v * ({ kg: 1000, l: 1000, oz: 28.3495 }[u] || 1)); } }
    const n = p.nutriments || {}; let cal = null;
    if (g != null && n['energy-kcal_100g'] != null) cal = Math.round(Number(n['energy-kcal_100g']) * g / 100);
    const tags = (p.categories_tags || []).join(' ');
    const cat = /beverage|drink|coffee|tea|cocoa/.test(tags) ? 'Drinks' : /breakfast|cereal|oat|porridge/.test(tags) ? 'Breakfast' : /snack|bar|nut|chocolate|candy|crisps|chips|jerky|dried-fruit/.test(tags) ? 'Snacks' : /meal|dish|pasta|noodle|rice|soup/.test(tags) ? 'Dinner' : '';
    return { name: full, g, cal: Number.isFinite(cal) ? cal : null, cat };
  }

  async function lookup(code) {
    const j = await load(), have = j.codes[code];
    if (have) return { found: true, code, ...have };
    const t = missed.get(code); if (t && Date.now() - t < 36e5) return { found: false, code };
    let body;
    try {
      const r = await guardedGet(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name,product_name_en,generic_name,brands,product_quantity,product_quantity_unit,quantity,nutriments,categories_tags`,
        { max: 1e6, timeout: 10000, accept: 'application/json', headers: { 'User-Agent': 'TrippinInTheTrees/3 (self-hosted hiking planner)' } });
      body = JSON.parse(r.body.toString('utf8'));
    } catch (e) { if (/HTTP 404/.test(e.message)) { missed.set(code, Date.now()); return { found: false, code }; } log && log('barcode lookup: ' + e.message); throw e; }
    if (!body || body.status !== 1 || !body.product) { missed.set(code, Date.now()); return { found: false, code }; }
    const f = fromOff(body.product); if (!f.name) { missed.set(code, Date.now()); return { found: false, code }; }
    await remember(code, { ...f, src: 'off' });
    return { found: true, code, ...f, src: 'off' };
  }
  return { lookup, remember, fromOff };
};
