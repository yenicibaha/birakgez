// Attacks a running server the way an outsider, a customer or a dishonest shop could.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { cleanJpeg } from '../server.js';
import { world, seg, jpeg, uri, JPG, shopData } from './world.mjs';

test('admin routes reject visitors, customers and shops', async t => {
  const w = await world(t), { token } = await w.book();
  for (const c of [w.anon, w.a, w.client({ 'x-booking': token })])
    for (const [m, p, b] of [['GET', '/api/admin'], ['GET', '/api/admin/photo/1'], ['POST', '/api/admin/shop/1', { status: 'active', commission: 0 }], ['POST', '/api/admin/shop/1/password', {}], ['POST', '/api/admin/claim/1', { status: 'resolved', decision: 'mine now', amount: 1 }]])
      assert.equal((await c(m, p, b)).status, 401, p);
});

test('one shop cannot reach another shop\'s bookings, photos or actions', async t => {
  const w = await world(t), { token, code } = await w.book();
  await w.client({ 'x-booking': token })('POST', '/api/booking/photos', { photos: [JPG] });
  const pid = (await w.a('GET', '/api/shop/booking/' + code)).data.photos[0].id;
  assert.equal((await w.a('GET', `/api/shop/booking/${code}/photo/${pid}`)).status, 200);
  assert.equal((await w.b('GET', `/api/shop/booking/${code}/photo/${pid}`)).status, 404);
  assert.equal((await w.b('GET', '/api/shop/booking/' + code)).status, 404);
  for (const p of ['reject', 'in', 'out', 'claim', 'respond']) assert.equal((await w.b('POST', `/api/shop/booking/${code}/${p}`, {})).status, 404, p);
  // Own booking code combined with someone else's photo number.
  const own = await w.book(w.ids[1]);
  assert.equal((await w.b('GET', `/api/shop/booking/${own.code}/photo/${pid}`)).status, 404);
  assert.equal((await w.client({ 'x-booking': own.token })('GET', '/api/booking/photo/' + pid)).status, 404);
});

test('nothing private leaks: PIN, password hash, token, other people', async t => {
  const w = await world(t), { token, code } = await w.book();
  const cust = w.client({ 'x-booking': token }); await cust('POST', '/api/booking/photos', { photos: [JPG] });
  await w.a('POST', `/api/shop/booking/${code}/in`, { tag: '1', deposit: 0, paid: true, photos: [JPG] });
  const pin = (await cust('GET', '/api/booking')).data.pin; assert.match(pin, /^\d{4}$/);
  const seen = JSON.stringify([(await w.a('GET', '/api/shop')).data, (await w.a('GET', '/api/shop/booking/' + code)).data, (await w.admin('GET', '/api/admin')).data, (await w.anon('GET', '/api/shops')).data]);
  assert.ok(!/"pin"|"pass"|"token"/.test(seen)); assert.ok(!seen.includes(token));
  const pub = JSON.stringify((await w.anon('GET', '/api/shops')).data);
  assert.ok(!/905321112201|Owner|commission/.test(pub));
  assert.notEqual(w.app.db.prepare('SELECT token FROM bookings').get().token, token, 'booking tokens are stored hashed');
  assert.ok(!w.a.jar().includes(w.app.db.prepare('SELECT hash FROM sessions').get().hash), 'sessions are stored hashed');
});

test('booking tokens cannot be guessed, omitted or injected', async t => {
  const w = await world(t); await w.book();
  for (const k of ['', 'x', "' OR 1=1 --", 'erased-1', '%']) assert.equal((await w.client({ 'x-booking': k })('GET', '/api/booking')).status, 404);
  assert.equal((await w.anon('GET', '/api/booking')).status, 404);
});

test('SQL injection and odd types are refused, never a server error', async t => {
  const w = await world(t), bad = ["'; DROP TABLE shops;--", '" OR ""="', null, {}, [], 1e99, -1, true, '\u0000', 'a'.repeat(5000)];
  for (const v of bad) {
    for (const k of ['shop', 'small', 'start', 'phone', 'name', 'declared']) { const r = await w.anon('POST', '/api/bookings', { shop: w.ids[0], name: 'Ada', phone: '+4915112345678', start: '2026-12-22', end: '2026-12-22', small: 1, large: 0, consent: true, [k]: v }); assert.ok(r.status < 500, `${k}=${JSON.stringify(v)} gave ${r.status}`); }
    for (const k of ['phone', 'password']) assert.ok((await w.anon('POST', '/api/login', { phone: '05321112201', password: 'wrong', [k]: v })).status < 500);
    for (const k of Object.keys(shopData('05321112203'))) assert.ok((await w.client()('POST', '/api/shop/register', shopData('05321112203', { [k]: v }))).status < 500, k);
    for (const k of ['photos', 'tag', 'deposit']) assert.ok((await w.a('POST', '/api/shop/booking/AAAAAA/in', { [k]: v })).status < 500);
    assert.ok((await w.anon('GET', '/api/shops?start=' + encodeURIComponent(String(v)))).status < 500);
  }
  assert.ok(w.app.db.prepare('SELECT COUNT(*) n FROM shops').get().n >= 2);
});

test('script in a name stays data', async t => {
  const w = await world(t), x = '<img src=x onerror=alert(1)>', { token } = await w.book(w.ids[0], { name: x });
  const r = await w.client({ 'x-booking': token })('GET', '/api/booking');
  assert.equal(r.data.name, x); assert.match(r.headers.get('content-type'), /^application\/json/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
});

test('prices, deposits and commission are decided by the server', async t => {
  const w = await world(t), { token, code } = await w.book(w.ids[0], { price: 1, daily: 1, deposit: 0, commission: 0, status: 'returned' }), cust = w.client({ 'x-booking': token });
  const b = (await cust('GET', '/api/booking')).data; assert.deepEqual([b.price, b.deposit, b.status], [100, 200, 'booked']);
  await cust('POST', '/api/booking/photos', { photos: [JPG] });
  assert.equal((await w.a('POST', `/api/shop/booking/${code}/in`, { tag: '1', deposit: 9999, paid: true, photos: [JPG] })).data.error, 'bad_deposit');
  assert.equal((await w.a('POST', `/api/shop/booking/${code}/in`, { tag: '1', deposit: 200, paid: true, photos: [JPG] })).status, 200);
  assert.equal((await w.a('POST', `/api/shop/booking/${code}/out`, { pin: '', release_note: 'checked the passport', deposit_returned: 0, extra: 500 })).data.error, 'bad_amount');
  await w.a('POST', '/api/shop', { ...shopData('05321112201'), commission: 0, status: 'active', is_demo: 1 });
  assert.equal((await w.a('GET', '/api/shop')).data.shop.commission, 15);
});

test('cross-site requests and wrong content types are blocked', async t => {
  const w = await world(t);
  for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data']) assert.equal((await w.a('POST', '/api/logout', '{}', { 'content-type': type })).status, 415);
  assert.match(w.a.set, /HttpOnly/); assert.match(w.a.set, /SameSite=Lax/);
  assert.equal((await w.anon('GET', '/api/config', undefined, { origin: 'https://evil.example' })).headers.get('access-control-allow-origin'), null);
});

test('security headers, and HTTPS-only cookies in production mode', async t => {
  const w = await world(t, { secure: true });
  for (const p of ['/', '/api/config', '/nope', '/gizlilik']) {
    const { headers: h } = await w.anon('GET', p);
    assert.match(h.get('content-security-policy'), /default-src 'none'.*script-src 'self'.*frame-ancestors 'none'/); assert.ok(!h.get('content-security-policy').includes('unsafe'));
    assert.equal(h.get('x-frame-options'), 'DENY'); assert.match(h.get('strict-transport-security'), /max-age=\d{8}/); assert.equal(h.get('x-powered-by'), null);
  }
  assert.match(w.a.set, /; Secure/);
});

test('files outside the public folder are unreachable', async t => {
  const w = await world(t);
  const raw = path => new Promise((ok, no) => http.get({ port: w.port, path }, r => { let s = ''; r.on('data', d => s += d).on('end', () => ok([r.statusCode, s])); }).on('error', no));
  for (const p of ['/../server.js', '/..%2fserver.js', '/.env', '/var/birakgez.sqlite', '/%2e%2e/.env', '//etc/passwd', '/public/../.env', '/backup-1.sqlite', '//', '/%', '/api/__proto__', '/constructor'])
    { const [s, body] = await raw(p); assert.ok(s === 404 || (p === '//' && s < 500), `${p} gave ${s}`); assert.ok(!body.includes('ADMIN_PASSWORD')); }
});

test('oversized, broken and unauthenticated uploads are stopped', async t => {
  const w = await world(t), { token } = await w.book(), cust = w.client({ 'x-booking': token });
  assert.equal((await w.anon('POST', '/api/login', { phone: 'x'.repeat(30000) })).status, 413);
  assert.equal((await w.anon('POST', '/api/booking/photos', { photos: [JPG] })).status, 404);
  assert.equal((await w.anon('POST', '/api/shop', shopData('05321112201'))).status, 401);
  for (const x of ['{', '[]', 'null', '"x"']) assert.equal((await w.anon('POST', '/api/login', x)).data.error, 'bad_json');
  for (const p of ['data:text/html;base64,PHNjcmlwdD4=', 'data:image/svg+xml;base64,PHN2Zz4=', uri(Buffer.from('<script>' + 'x'.repeat(300))), uri(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(300)])), 'https://evil.example/a.jpg'])
    assert.equal((await cust('POST', '/api/booking/photos', { photos: [p] })).data.error, 'bad_photos');
  assert.equal((await cust('POST', '/api/booking/photos', { photos: [JPG, JPG, JPG, JPG, JPG] })).status, 400);
});

test('location data is removed from photos', async t => {
  const gps = seg(0xe1, 'Exif\0\0GPS 41.0082N'), icc = seg(0xe2, 'ICC_PROFILE\0\x01\x01data'), jfif = seg(0xe0, 'JFIF\0\x01\x01'), note = seg(0xfe, 'secret comment');
  const w = await world(t), { token } = await w.book(), cust = w.client({ 'x-booking': token });
  const { data } = await cust('POST', '/api/booking/photos', { photos: [uri(jpeg(jfif, gps, icc, note))] });
  const saved = (await cust('GET', '/api/booking/photo/' + data.photos[0].id)).data;
  assert.ok(!saved.includes('GPS') && !saved.includes('secret')); assert.ok(saved.includes('ICC_PROFILE') && saved.includes('JFIF'));
  assert.equal(cleanJpeg(Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 0, 0])), null);
});
