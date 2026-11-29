'use strict';
// Who may sign in: a Cloudflare Zero Trust email list that the Access policy allows.
// The admin adds and removes friends from the app; this module talks to the Cloudflare API.
// Needs CF_API_TOKEN (account permission "Zero Trust: Edit"), CF_ACCOUNT_ID, and
// CF_EMAIL_LIST (the list's name, default "Trippin hikers", or its id).
const https = require('node:https');
const http = require('node:http');

module.exports = function friends({ log, UA }) {
  const TOKEN = (process.env.CF_API_TOKEN || '').trim();
  const ACCOUNT = (process.env.CF_ACCOUNT_ID || '').trim();
  const LIST = (process.env.CF_EMAIL_LIST || 'Trippin hikers').trim();
  const BASE = (process.env.CF_API_BASE || 'https://api.cloudflare.com/client/v4').replace(/\/+$/, '');
  const configured = () => !!(TOKEN && ACCOUNT);
  let listId = /^[0-9a-f-]{36}$/i.test(LIST) ? LIST : null;

  function call(method, path, body) {
    return new Promise((ok, no) => {
      const u = new URL(BASE + path), data = body ? JSON.stringify(body) : null;
      const req = (u.protocol === 'http:' ? http : https).request(u, { method, timeout: 20000, headers: { Authorization: 'Bearer ' + TOKEN, 'User-Agent': UA, Accept: 'application/json', ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}) } }, res => {
        const ch = []; res.on('data', c => ch.push(c));
        res.on('end', () => {
          let j = null; try { j = JSON.parse(Buffer.concat(ch).toString('utf8')); } catch (e) { }
          if (res.statusCode >= 200 && res.statusCode < 300 && j && j.success !== false) return ok(j.result);
          const msg = (j && j.errors && j.errors.map(e => e.message).join('; ')) || ('HTTP ' + res.statusCode);
          no(Object.assign(new Error('Cloudflare said: ' + msg), { status: res.statusCode === 403 || res.statusCode === 401 ? 502 : 502, cf: res.statusCode }));
        });
      });
      req.on('timeout', () => req.destroy(new Error('Cloudflare did not answer')));
      req.on('error', no);
      if (data) req.write(data);
      req.end();
    });
  }
  async function findList() {
    if (listId) return listId;
    const all = await call('GET', `/accounts/${ACCOUNT}/gateway/lists?type=EMAIL`);
    const l = (all || []).find(x => x.type === 'EMAIL' && x.name && x.name.trim().toLowerCase() === LIST.toLowerCase());
    if (!l) throw Object.assign(new Error(`No email list called "${LIST}" in Cloudflare Zero Trust`), { status: 404 });
    return (listId = l.id);
  }
  const clean = e => String(e || '').trim().toLowerCase();
  const valid = e => /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[a-z]{2,}$/i.test(e) && e.length <= 254;

  async function list() {
    if (!configured()) return { configured: false, list: LIST };
    const id = await findList();
    const items = await call('GET', `/accounts/${ACCOUNT}/gateway/lists/${id}/items?per_page=1000`);
    const emails = (Array.isArray(items) ? items.flat() : []).map(i => ({ email: clean(i.value), added: i.created_at || null, note: i.description || '' })).filter(i => i.email).sort((a, b) => a.email.localeCompare(b.email));
    return { configured: true, list: LIST, emails };
  }
  async function add(email, by) {
    const e = clean(email);
    if (!valid(e)) throw Object.assign(new Error('That doesn\'t look like an email address'), { status: 400 });
    const id = await findList();
    const now = await list();
    if (now.emails.some(x => x.email === e)) return { already: true, ...now };
    await call('PATCH', `/accounts/${ACCOUNT}/gateway/lists/${id}`, { append: [{ value: e, description: `Added in Trippin' in the Trees by ${by} on ${new Date().toISOString().slice(0, 10)}` }] });
    log('friends: added', e, 'by', by);
    return list();
  }
  async function remove(email, by, admin) {
    const e = clean(email);
    if (e === admin) throw Object.assign(new Error("You can't remove yourself: you'd be locked out"), { status: 400 });
    const id = await findList();
    await call('PATCH', `/accounts/${ACCOUNT}/gateway/lists/${id}`, { remove: [e] });
    log('friends: removed', e, 'by', by);
    return list();
  }
  return { configured, list, add, remove };
};
