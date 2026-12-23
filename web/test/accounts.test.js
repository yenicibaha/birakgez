// Passwords, sessions, limits and deletion of personal data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scryptSync } from 'node:crypto';
import { world, JPG, DAY, shopData } from './world.mjs';

test('password guessing is limited per address and per account', async t => {
  const w = await world(t, { limits: true, trustProxy: true }), go = (ip, phone, password) => w.client({ 'x-forwarded-for': ip })('POST', '/api/login', { phone, password });
  const one = []; for (let i = 0; i < 12; i++) one.push((await go('1.1.1.1', '05321112201', 'nope')).status);
  assert.deepEqual([one[9], one[10]], [401, 429]);
  // A forged first entry does not help: only the address added by our proxy counts.
  assert.equal((await go('9.9.9.9, 1.1.1.1', '05321112201', 'nope')).status, 429);
  // Many addresses, one account.
  let last; for (let i = 0; i < 12; i++) last = (await go('2.2.2.' + i, '05321112201', 'nope')).status; assert.equal(last, 429);
  assert.equal((await go('2.2.3.1', '05321112202', 'longenough')).status, 200, 'other accounts keep working');
  // One IPv6 network counts as one visitor.
  const six = []; for (let i = 0; i < 11; i++) six.push((await go('2001:db8:1:2::' + i, '0532111230' + (i % 9), 'nope')).status); assert.equal(six[10], 429);
});

test('unknown phone and wrong password look the same', async t => {
  const w = await world(t), time = async phone => { const l = []; for (let i = 0; i < 7; i++) { const s = performance.now(), r = await w.anon('POST', '/api/login', { phone, password: 'wrongwrong' }); l.push(performance.now() - s); assert.equal(r.data.error, 'bad_login'); } return l.sort((a, b) => a - b)[3]; };
  const known = await time('05321112201'), unknown = await time('05329999999');
  assert.ok(unknown > known * .4 && unknown < known * 2.5, `${known} ms against ${unknown} ms`);
});

test('the pick-up PIN cannot be tried endlessly', async t => {
  const w = await world(t, { limits: true }), { token, code } = await w.book(), cust = w.client({ 'x-booking': token });
  await cust('POST', '/api/booking/photos', { photos: [JPG] }); await w.a('POST', `/api/shop/booking/${code}/in`, { tag: '1', deposit: 0, paid: true, photos: [JPG] });
  const pin = (await cust('GET', '/api/booking')).data.pin, wrong = pin === '0000' ? '0001' : '0000', r = [];
  for (let i = 0; i < 6; i++) r.push((await w.a('POST', `/api/shop/booking/${code}/out`, { pin: wrong, deposit_returned: 0, extra: 0 })).status);
  assert.deepEqual(r, [403, 403, 403, 403, 403, 429]);
});

test('sessions end on logout, password change and expiry', async t => {
  const w = await world(t), old = w.a.jar(), second = w.client(); await second('POST', '/api/login', { phone: '05321112201', password: 'longenough' });
  assert.equal((await w.a('POST', '/api/shop/password', { current: 'wrong', password: 'brand-new-pass' })).status, 403);
  assert.equal((await w.a('POST', '/api/shop/password', { current: 'longenough', password: 'short' })).status, 400);
  assert.equal((await w.a('POST', '/api/shop/password', { current: 'longenough', password: 'brand-new-pass' })).status, 200);
  assert.equal((await second('GET', '/api/shop')).status, 401, 'other devices are logged out'); assert.equal((await w.a('GET', '/api/shop')).status, 200);
  await w.a('POST', '/api/logout', {}); assert.equal((await w.client({ cookie: old })('GET', '/api/shop')).status, 401);
  w.clock.now += 31 * DAY; assert.equal((await w.b('GET', '/api/shop')).status, 401); assert.equal((await w.admin('GET', '/api/admin')).status, 401);
});

test('passwords from the first release still work and are strengthened', async t => {
  const w = await world(t), salt = 'ab'.repeat(16); w.app.db.prepare('UPDATE shops SET pass=? WHERE id=?').run(salt + ':' + scryptSync('oldpassword', salt, 32).toString('hex'), w.ids[0]);
  assert.equal((await w.client()('POST', '/api/login', { phone: '05321112201', password: 'oldpassword' })).status, 200);
  assert.match(w.app.db.prepare('SELECT pass FROM shops WHERE id=?').get(w.ids[0]).pass, /:5$/);
  assert.equal((await w.client()('POST', '/api/login', { phone: '05321112201', password: 'oldpassword' })).status, 200);
});

test('a shop that changes its place after approval is flagged', async t => {
  const w = await world(t), flag = async () => (await w.admin('GET', '/api/admin')).data.shops.find(s => s.id === w.ids[0]).review;
  await w.a('POST', '/api/shop', shopData('05321112201', { photos: [], price_small: 90, name: 'Shop 1' })); assert.equal(await flag(), false, 'a price change needs no review');
  await w.a('POST', '/api/shop', shopData('05321112201', { photos: [], address: 'Somewhere else 9' })); assert.equal(await flag(), true);
  await w.admin('POST', '/api/admin/shop/' + w.ids[0], { status: 'active', commission: 15 }); assert.equal(await flag(), false);
});

test('shop account deletion', async t => {
  const w = await world(t), { token } = await w.book(), del = p => w.a('POST', '/api/shop/delete', { password: p });
  assert.equal((await del('wrong')).status, 403); assert.equal((await del('longenough')).data.error, 'has_bags');
  await w.client({ 'x-booking': token })('POST', '/api/booking/cancel', {});
  assert.equal((await del('longenough')).status, 200); assert.equal((await w.a('GET', '/api/shop')).status, 401);
  const row = JSON.stringify(w.app.db.prepare('SELECT * FROM shops WHERE id=?').get(w.ids[0])); assert.ok(!/905321112201|Owner|Street/.test(row));
  assert.equal((await w.client()('POST', '/api/login', { phone: '05321112201', password: 'longenough' })).status, 401);
  assert.equal((await w.anon('GET', '/api/shops')).data.length, 1);
  assert.equal((await w.admin('POST', '/api/admin/shop/' + w.ids[0], { status: 'active', commission: 1 })).status, 404);
  assert.equal((await w.client()('POST', '/api/shop/register', shopData('05321112201'))).status, 200, 'the phone can register again');
});

test('customers can delete their own details, but not during a dispute window', async t => {
  const w = await world(t), x = await w.book(), y = await w.book(), cx = w.client({ 'x-booking': x.token }), cy = w.client({ 'x-booking': y.token });
  assert.equal((await cx('POST', '/api/booking/erase', {})).status, 409);
  await cx('POST', '/api/booking/cancel', {}); assert.equal((await cx('POST', '/api/booking/erase', {})).status, 200); assert.equal((await cx('GET', '/api/booking')).status, 404);
  await cy('POST', '/api/booking/photos', { photos: [JPG] }); await w.a('POST', `/api/shop/booking/${y.code}/in`, { tag: '1', deposit: 0, paid: true, photos: [JPG] });
  await w.a('POST', `/api/shop/booking/${y.code}/out`, { pin: (await cy('GET', '/api/booking')).data.pin, deposit_returned: 0, extra: 0 });
  assert.equal((await cy('POST', '/api/booking/erase', {})).status, 409);
  w.clock.now += 7 * DAY; assert.equal((await cy('POST', '/api/booking/erase', {})).status, 200);
  assert.equal(w.app.db.prepare('SELECT COUNT(*) n FROM photos').get().n, 0);
  assert.ok(!JSON.stringify(w.app.db.prepare('SELECT * FROM bookings').all()).includes('4915112345678'));
});

test('privacy and deletion pages work without JavaScript', async t => {
  const w = await world(t, { operatorName: '<b>Op</b>', operatorContact: 'x' });
  for (const p of ['/gizlilik', '/hesap-silme']) { const r = await w.anon('GET', p); assert.equal(r.status, 200); assert.ok(r.data.includes('&lt;b&gt;Op') && !r.data.includes('<script')); }
});
