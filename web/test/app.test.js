import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp, addDays } from '../server.js';

const JPG = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xda]), Buffer.alloc(300)]).toString('base64');
const SHOP = { phone: '0532 111 22 33', password: 'longenough', name: 'Test Shop', owner: 'Test', district: 'Fatih', address: 'Test street 1', lat: 41, lng: 28.9, open: '09:00', close: '20:00',
  closed_days: [], capacity: 5, price_small: 100, price_large: 150, deposit: 200, note: '', consent: true, photos: [JPG] };

async function setup(t, opt = {}) {
  const clock = { now: Date.parse('2026-12-22T09:00:00Z') };
  const app = createApp({ dataDir: ':memory:', adminPassword: 'admin-pass', limits: false, now: () => clock.now, ...opt });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  t.after(() => { app.server.closeAllConnections(); app.server.close(); });
  const base = 'http://127.0.0.1:' + app.server.address().port;
  const client = (headers = {}) => {
    let jar = '';
    return async (method, path, body) => {
      const r = await fetch(base + path, { method, headers: { ...headers, ...(jar && { cookie: jar }), ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) });
      const set = r.headers.get('set-cookie'); if (set) jar = set.split(';')[0];
      const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
      return { status: r.status, data };
    };
  };
  const shop = client(), admin = client(), anon = client();
  assert.equal((await shop('POST', '/api/shop/register', SHOP)).status, 200);
  assert.equal((await admin('POST', '/api/login', { admin: true, password: 'admin-pass' })).status, 200);
  const id = (await admin('GET', '/api/admin')).data.shops[0].id;
  const book = over => anon('POST', '/api/bookings', { shop: id, name: 'Ada', phone: '+4915112345678', start: '2026-12-22', end: '2026-12-23', small: 1, large: 1, consent: true, ...over });
  const approve = () => admin('POST', '/api/admin/shop/' + id, { status: 'active', commission: 20 });
  return { clock, app, client, shop, admin, anon, id, book, approve, base };
}

test('shop is hidden until approved', async t => {
  const x = await setup(t);
  assert.equal((await x.anon('GET', '/api/shops')).data.length, 0);
  assert.equal((await x.book()).status, 404);
  await x.approve();
  assert.equal((await x.anon('GET', '/api/shops')).data.length, 1);
});

test('full flow: book, check in, overdue pickup, withheld deposit, claim, decision', async t => {
  const x = await setup(t); await x.approve();
  const { token, code } = (await x.book()).data;
  const cust = x.client({ 'x-booking': token });
  let b = (await cust('GET', '/api/booking')).data;
  assert.equal(b.pin, null); assert.equal(b.price, 500); assert.equal(b.deposit, 200);
  const p = '/api/shop/booking/' + code;
  assert.equal((await x.shop('GET', p)).data.pin, undefined);
  assert.equal((await x.shop('POST', p + '/in', { tag: 'A1', deposit: 200, paid: true, photos: [] })).data.error, 'bad_photos');
  assert.equal((await x.shop('POST', p + '/in', { tag: 'A1', deposit: 200, paid: false, photos: [JPG] })).data.error, 'fee_required');
  const inn = { tag: 'A1', deposit: 200, paid: true, photos: [JPG] };
  assert.equal((await x.shop('POST', p + '/in', inn)).data.error, 'customer_photo');
  assert.equal((await cust('POST', '/api/booking/photos', { photos: [] })).data.error, 'bad_photos');
  assert.equal((await cust('POST', '/api/booking/photos', { photos: [JPG, JPG] })).data.photos.length, 2);
  assert.equal((await cust('POST', '/api/booking/photos', { photos: [JPG, JPG, JPG] })).data.error, 'bad_photos');
  const stored = (await x.shop('POST', p + '/in', inn)).data;
  assert.deepEqual([stored.status, stored.no_customer_photo, stored.photos.map(v => v.by).join()], ['stored', false, 'customer,customer,shop']);
  assert.equal((await cust('POST', '/api/booking/photos', { photos: [JPG] })).data.error, 'bad_state');
  assert.deepEqual((await x.admin('GET', '/api/admin')).data.archive.map(b => b.photos.length), [3]);
  assert.equal((await cust('POST', '/api/booking/cancel', {})).status, 409);

  b = (await cust('GET', '/api/booking')).data;
  assert.match(b.pin, /^\d{4}$/);
  x.clock.now += 3 * 86400000;
  assert.equal((await x.shop('GET', p)).data.extra, 500);
  const out = { extra: 500, deposit_returned: 50, reason: 'Broken lock', photos: [] };
  assert.equal((await x.shop('POST', p + '/out', { ...out, pin: b.pin === '0000' ? '1111' : '0000' })).data.error, 'bad_pin');
  assert.equal((await x.shop('POST', p + '/out', out)).data.error, 'pin_required');
  assert.equal((await x.shop('POST', p + '/out', { ...out, pin: b.pin, reason: '' })).data.error, 'reason_required');
  assert.equal((await x.shop('POST', p + '/out', { ...out, pin: b.pin, deposit_returned: 201 })).data.error, 'bad_deposit');
  assert.equal((await x.shop('POST', p + '/out', { ...out, pin: b.pin })).data.status, 'returned');

  const claim = { kind: 'damage', text: 'The wheel is broken off', amount: 900, photos: [JPG] };
  b = (await cust('POST', '/api/booking/claim', claim)).data;
  assert.equal(b.claims.length, 1); assert.equal(b.withhold_reason, 'Broken lock');
  assert.equal((await cust('POST', '/api/booking/claim', claim)).data.error, 'claim_exists');
  assert.equal((await x.shop('POST', p + '/respond', { text: 'It was already broken' })).data.claims[0].response, 'It was already broken');
  assert.equal((await x.admin('GET', '/api/admin')).status, 401); // admin sessions last one day
  await x.admin('POST', '/api/login', { admin: true, password: 'admin-pass' });
  const a = (await x.admin('GET', '/api/admin')).data;
  assert.deepEqual([a.report[0].total, a.report[0].due], [1000, 200]);
  assert.equal((await x.admin('POST', '/api/admin/claim/' + a.claims[0].claims[0].id, { status: 'resolved', decision: 'Shop pays half', amount: 450 })).status, 200);
  assert.equal((await cust('GET', '/api/booking')).data.claims[0].decided, 450);
});

test('capacity counts overlapping days and uncollected bags', async t => {
  const x = await setup(t); await x.approve();
  assert.equal((await x.book({ small: 4, large: 0 })).status, 200);
  assert.equal((await x.book({ small: 2, large: 0 })).data.error, 'full');
  assert.equal((await x.book({ small: 2, large: 0, start: '2026-12-24', end: '2026-12-24' })).status, 200);
  const y = await setup(t); await y.approve();
  const { code } = (await y.book({ small: 5, large: 0, end: '2026-12-22' })).data;
  await y.shop('POST', `/api/shop/booking/${code}/in`, { tag: '1', deposit: 0, paid: true, photos: [JPG], no_customer_photo: true });
  y.clock.now += 2 * 86400000;
  assert.equal((await y.book({ small: 1, large: 0, start: '2026-12-24', end: '2026-12-24' })).data.error, 'full');
});

test('simultaneous bookings cannot oversell', async t => {
  const x = await setup(t); await x.approve();
  const r = await Promise.all(Array.from({ length: 8 }, (_, i) => x.book({ small: 1, large: 0, phone: '+49151000000' + (10 + i) })));
  assert.equal(r.filter(v => v.status === 200).length, 5);
});

test('input and access rules', async t => {
  const x = await setup(t); await x.approve();
  for (const [over, err] of [[{ consent: false }, 'consent'], [{ start: '2026-12-21' }, 'bad_date'], [{ start: '2026-02-30' }, 'bad_date'], [{ end: '2026-12-21' }, 'bad_date'], [{ small: 0, large: 0 }, 'bad_bags'],
    [{ small: 1.5 }, 'bad_bags'], [{ small: -1, large: 3 }, 'bad_bags'], [{ phone: '123' }, 'bad_phone'], [{ name: 5 }, 'bad_name']]) assert.equal((await x.book(over)).data.error, err, JSON.stringify(over));
  const { token, code } = (await x.book()).data;
  const other = x.client();
  await other('POST', '/api/shop/register', { ...SHOP, phone: '05321112244' });
  assert.equal((await other('GET', '/api/shop/booking/' + code)).status, 404);
  assert.equal((await other('GET', '/api/admin')).status, 401);
  assert.equal((await x.anon('GET', '/api/shop')).status, 401);
  assert.equal((await x.anon('GET', '/api/booking')).status, 404);
  assert.equal((await x.admin('GET', '/api/shop')).status, 401);
  await x.shop('POST', `/api/shop/booking/${code}/in`, { tag: 'A', deposit: 0, paid: true, photos: [JPG], no_customer_photo: true });
  const cust = x.client({ 'x-booking': token }), photo = (await cust('GET', '/api/booking')).data.photos[0].id;
  assert.equal((await cust('GET', '/api/booking/photo/' + photo)).status, 200);
  assert.equal((await x.anon('GET', '/api/booking/photo/' + photo)).status, 404);
  assert.equal((await x.anon('GET', '/api/admin/photo/' + photo)).status, 401);
  assert.equal((await fetch(x.base + '/api/login', { method: 'POST', body: '{}' })).status, 415);
  assert.equal((await fetch(x.base + '/../server.js')).status, 404);
  assert.equal((await x.anon('POST', '/api/bookings', { name: 'x'.repeat(30000) })).status, 413);
});

test('closed days, wrong password, password reset', async t => {
  const x = await setup(t); await x.approve();
  await x.shop('POST', '/api/shop', { ...SHOP, closed_days: [3] });
  assert.equal((await x.book()).data.error, 'closed_day'); // 2026-12-23 is a Wednesday
  assert.equal((await x.anon('POST', '/api/login', { phone: '05321112233', password: 'wrong-pass' })).status, 401);
  const { password } = (await x.admin('POST', `/api/admin/shop/${x.id}/password`, {})).data;
  assert.equal((await x.shop('GET', '/api/shop')).status, 401);
  assert.equal((await x.anon('POST', '/api/login', { phone: '05321112233', password })).status, 200);
});

test('rate limit, expiry and personal data erasure', async t => {
  const x = await setup(t, { limits: true }); await x.approve();
  const { token } = (await x.book()).data;
  for (let i = 0; i < 9; i++) await x.anon('POST', '/api/login', { admin: true, password: 'nope' });
  assert.equal((await x.anon('POST', '/api/login', { admin: true, password: 'nope' })).status, 429);
  x.clock.now += 5 * 86400000; x.app.housekeeping();
  assert.equal(x.app.db.prepare('SELECT status FROM bookings').get().status, 'expired');
  x.clock.now += 91 * 86400000; x.app.housekeeping();
  assert.equal(x.app.db.prepare('SELECT phone FROM bookings').get().phone, '-');
  assert.equal((await x.client({ 'x-booking': token })('GET', '/api/booking')).status, 404);
});

test('demo shops vanish once a real shop is live', async t => {
  const x = await setup(t, { demo: true });
  const list = async () => (await x.anon('GET', '/api/shops')).data;
  const demo = await list();
  assert.equal(demo.length, 3);
  const real = (await x.admin('GET', '/api/admin')).data.shops.find(s => !s.is_demo).id;
  await x.admin('POST', '/api/admin/shop/' + real, { status: 'active', commission: 15 });
  assert.deepEqual((await list()).map(s => s.id), [real]);
  assert.equal((await x.book({ shop: demo[0].id })).status, 404);
});

test('shop photo: required, private until approved', async t => {
  const x = await setup(t), url = `/api/shops/${x.id}/photo`;
  assert.equal((await x.client()('POST', '/api/shop/register', { ...SHOP, phone: '05321112255', photos: [] })).data.error, 'bad_photos');
  assert.deepEqual([(await x.anon('GET', url)).status, (await x.shop('GET', url)).status, (await x.admin('GET', url)).status], [404, 200, 200]);
  await x.approve();
  assert.equal((await x.anon('GET', url)).status, 200);
  const { photos, ...noPhoto } = SHOP;
  assert.equal((await x.shop('POST', '/api/shop', noPhoto)).status, 200);
  assert.equal((await x.anon('GET', url)).status, 200);
});

test('date helper', () => assert.equal(addDays('2026-12-31', 1), '2027-01-01'));
