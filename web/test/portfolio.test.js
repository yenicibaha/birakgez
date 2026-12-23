import test from 'node:test';
import assert from 'node:assert/strict';
import { world, JPG } from './world.mjs';

const count = (w, t) => w.app.db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n;
async function used(t, opt) {
  const w = await world(t, opt), b = await w.book(), cust = (m, p, d) => w.anon(m, p, d, { 'x-booking': b.token });
  assert.equal((await cust('POST', '/api/booking/photos', { photos: [JPG] })).status, 200);
  assert.equal((await w.a('POST', `/api/shop/booking/${b.code}/in`, { tag: '1', deposit: 0, paid: true, photos: [JPG] })).status, 200);
  assert.equal((await cust('POST', '/api/booking/claim', { kind: 'damage', text: 'The wheel is broken off', amount: 1, photos: [] })).status, 200);
  return w;
}

test('portfolio mode deletes bookings, photos and claims after midnight in Turkey, and keeps the shops', async t => {
  const w = await used(t, { portfolio: true }), shops = count(w, 'shops');
  w.clock.now = Date.parse('2026-12-22T20:59:00Z'); w.app.housekeeping();
  assert.equal(count(w, 'bookings'), 1, 'still there at 23:59');
  w.clock.now = Date.parse('2026-12-22T21:01:00Z'); await w.book(w.ids[0], { start: '2026-12-23', end: '2026-12-23' }); w.app.housekeeping();
  assert.deepEqual([count(w, 'bookings'), count(w, 'photos'), count(w, 'claims'), count(w, 'shops')], [1, 0, 0, shops], 'only the new booking is left');
  assert.equal((await w.anon('GET', '/api/config')).data.portfolio, true);
});

test('normal mode never deletes bookings overnight', async t => {
  const w = await used(t); w.clock.now += 3 * 864e5; w.app.housekeeping();
  assert.deepEqual([count(w, 'bookings'), count(w, 'claims')], [1, 1]);
  assert.equal((await w.anon('GET', '/api/config')).data.portfolio, false);
});
