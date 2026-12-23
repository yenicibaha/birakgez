// Shared set-up for the security tests: they attack a running server the way an outsider, a customer or a dishonest shop could.
import assert from 'node:assert/strict';
import { createApp } from '../server.js';

export const seg = (m, data) => { const b = Buffer.from(data, 'latin1'), l = Buffer.alloc(2); l.writeUInt16BE(b.length + 2); return Buffer.concat([Buffer.from([0xff, m]), l, b]); };
export const jpeg = (...parts) => Buffer.concat([Buffer.from([0xff, 0xd8]), ...parts, Buffer.from([0xff, 0xda]), Buffer.alloc(300)]);
export const uri = b => 'data:image/jpeg;base64,' + b.toString('base64'), JPG = uri(jpeg());
export const DAY = 864e5, shopData = (phone, over = {}) => ({ phone, password: 'longenough', name: 'Shop ' + phone.slice(-1), owner: 'Owner', district: 'Fatih', address: 'Street 1', lat: 41, lng: 29, open: '09:00', close: '20:00', closed_days: [], capacity: 9, price_small: 100, price_large: 150, deposit: 200, note: '', consent: true, photos: [JPG], ...over });

export async function world(t, opt = {}) {
  const clock = { now: Date.parse('2026-12-22T09:00:00Z') };
  const app = createApp({ dataDir: ':memory:', adminPassword: 'a-long-admin-password', limits: false, now: () => clock.now, ...opt });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  t.after(() => { app.server.closeAllConnections(); app.server.close(); });
  const port = app.server.address().port, base = 'http://127.0.0.1:' + port;
  const client = (headers = {}) => { let jar = ''; const f = async (method, path, body, extra = {}) => {
    const r = await fetch(base + path, { method, headers: { ...headers, ...(jar && { cookie: jar }), ...(body && { 'content-type': 'application/json' }), ...extra }, body: body && (typeof body === 'string' ? body : JSON.stringify(body)) });
    const set = r.headers.get('set-cookie'); if (set) { jar = set.split(';')[0]; f.set = set; }
    const buf = Buffer.from(await r.arrayBuffer()); let data; try { data = JSON.parse(buf); } catch { data = buf; } return { status: r.status, data, headers: r.headers }; }; f.jar = () => jar; return f; };
  const a = client(), b = client(), admin = client(), anon = client();
  for (const [c, p] of [[a, '05321112201'], [b, '05321112202']]) assert.equal((await c('POST', '/api/shop/register', shopData(p))).status, 200);
  assert.equal((await admin('POST', '/api/login', { admin: true, password: 'a-long-admin-password' })).status, 200);
  const ids = (await admin('GET', '/api/admin')).data.shops.map(s => s.id).sort();
  for (const id of ids) await admin('POST', '/api/admin/shop/' + id, { status: 'active', commission: 15 });
  const book = async (shop = ids[0], over = {}) => (await anon('POST', '/api/bookings', { shop, name: 'Ada', phone: '+4915112345678', start: '2026-12-22', end: '2026-12-22', small: 1, large: 0, consent: true, ...over })).data;
  return { clock, app, port, base, client, a, b, admin, anon, ids, book };
}
