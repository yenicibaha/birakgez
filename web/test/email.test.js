import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { world, shopData } from './world.mjs';
import { isDisposable, parseEmail, mailbox, rejectEmail, smtp } from '../mail.js';

const mx = async h => { if (h === 'nomail.example') throw Object.assign(new Error(), { code: 'ENODATA' }); if (h === 'dnsdown.example') throw Object.assign(new Error(), { code: 'ETIMEOUT' }); return [{ exchange: h === 'new-throwaway.example' ? 'mx.mailinator.com' : 'mx.' + h }]; };
// Shops register before the mailbox is switched on, then every request needs a code.
async function mailWorld(t, opt = {}) {
  const w = await world(t, { mx, ...opt }), sent = [];
  w.app.cfg.mail = async m => { sent.push(m); };
  const ask = (email, lang = 'tr') => w.anon('POST', '/api/email/code', { email, lang });
  return { ...w, sent, ask, last: () => /\d{6}/.exec(sent.at(-1).subject)[0] };
}
const BOOK = { name: 'Ada', phone: '+4915112345678', start: '2026-12-22', end: '2026-12-22', small: 1, large: 0, consent: true };

test('addresses: syntax, throwaway domains, aliases', async () => {
  for (const bad of ['', 'a', 'a@b', 'a b@c.com', 'a@c.com\r\nRCPT TO:<x@y.com>', 'a@c.com>', '.a@c.com', 'a@-c.com', null, {}, ['a@c.com'], 'x'.repeat(100) + '@c.com']) assert.equal(parseEmail(bad), null, String(bad));
  assert.equal(parseEmail(' Ada.B+trip@Gmail.com '), 'ada.b+trip@gmail.com');
  assert.equal(mailbox('ada.b+trip@gmail.com'), 'adab@gmail.com');
  assert.equal(mailbox('ada.b+x@icloud.com'), 'ada.b@icloud.com');
  for (const d of ['mailinator.com', 'sub.mailinator.com', 'yopmail.com', 'guerrillamail.com']) assert.ok(isDisposable(d), d);
  for (const d of ['gmail.com', 'hotmail.com', 'outlook.com', 'icloud.com', 'yandex.com', 'mynet.com', 'proton.me', 'privaterelay.appleid.com']) assert.ok(!isDisposable(d), d);
  assert.equal(await rejectEmail('a@new-throwaway.example', mx), 'temp_email', 'shares a listed mail server');
  assert.equal(await rejectEmail('a@nomail.example', mx), 'bad_email');
  assert.equal(await rejectEmail('a@dnsdown.example', mx), null);
});

test('a booking needs the code that was sent to that address, once', async t => {
  const w = await mailWorld(t), book = over => w.anon('POST', '/api/bookings', { shop: w.ids[0], ...BOOK, ...over });
  assert.equal((await w.anon('GET', '/api/config')).data.verify, true);
  assert.equal((await book()).data.error, 'bad_email');
  assert.equal((await w.ask('x@mailinator.com')).data.error, 'temp_email');
  assert.equal(w.sent.length, 0);
  assert.equal((await book({ email: 'ada@example.com', code: '000000' })).data.error, 'bad_code');
  assert.equal((await w.ask('ada@example.com')).status, 200);
  const code = w.last(), email = 'ada@example.com';
  assert.equal((await book({ email: 'other@example.com', code })).data.error, 'bad_code');
  assert.equal((await book({ email, code, small: 9, large: 1 })).data.error, 'full', 'a refused booking keeps the code');
  const r = await book({ email, code });
  assert.equal(r.status, 200);
  assert.equal((await book({ email, code })).data.error, 'bad_code', 'single use');
  assert.ok(!JSON.stringify((await w.a('GET', '/api/shop/booking/' + r.data.code)).data).includes(email), 'the shop never sees the address');
  assert.ok(!JSON.stringify(w.app.db.prepare('SELECT * FROM codes').all()).includes(code));
});

test('codes expire, and five wrong guesses kill them', async t => {
  const w = await mailWorld(t), email = 'ada@example.com', book = code => w.anon('POST', '/api/bookings', { shop: w.ids[0], ...BOOK, email, code });
  await w.ask(email); w.clock.now += 901000;
  assert.equal((await book(w.last())).data.error, 'bad_code');
  await w.ask(email); const wrong = w.last() === '111111' ? '222222' : '111111';
  for (let i = 0; i < 5; i++) assert.equal((await book(wrong)).data.error, 'bad_code');
  assert.equal((await book(w.last())).data.error, 'bad_code');
});

test('three open bookings per mailbox, whatever the alias or phone', async t => {
  const w = await mailWorld(t); let n = 0;
  const go = async email => { await w.ask(email); return w.anon('POST', '/api/bookings', { shop: w.ids[0], ...BOOK, phone: '+491511234500' + n++, email, code: w.last() }); };
  for (const e of ['ada.b@gmail.com', 'adab+1@gmail.com', 'a.d.a.b@gmail.com']) assert.equal((await go(e)).status, 200);
  assert.equal((await go('adab+2@gmail.com')).data.error, 'too_many_bookings');
});

test('sending is limited and a mail failure is reported', async t => {
  const w = await mailWorld(t);
  w.app.cfg.limits = true;
  for (let i = 0; i < 5; i++) assert.equal((await w.ask('ada@example.com')).status, 200);
  assert.equal((await w.ask('ada+x@example.com')).status, 429, 'per mailbox');
  for (let i = 0; i < 4; i++) await w.ask(`u${i}@example.com`);
  assert.equal((await w.ask('u9@example.com')).status, 429, 'per address');
  w.app.cfg.limits = false; w.app.cfg.mail = async () => { throw new Error('down'); };
  assert.deepEqual([(await w.ask('z@example.com')).status, (await w.ask('z@example.com')).data.error], [502, 'mail_failed']);
});

test('shops prove their address too, and deletion removes it', async t => {
  const w = await mailWorld(t), c = w.client(), email = 'shop@example.com';
  assert.equal((await c('POST', '/api/shop/register', shopData('05321112209', { email, code: '1' }))).data.error, 'bad_code');
  await w.ask(email, 'en');
  assert.equal((await c('POST', '/api/shop/register', shopData('05321112209', { email, code: w.last() }))).status, 200);
  assert.ok((await w.admin('GET', '/api/admin')).data.shops.some(s => s.email === email));
  assert.equal((await c('POST', '/api/shop/delete', { password: 'longenough' })).status, 200);
  assert.equal(w.app.db.prepare('SELECT COUNT(*) n FROM shops WHERE email=?').get(email).n, 0);
});

test('without a mailbox the endpoint is off', async t => {
  const w = await world(t);
  assert.equal((await w.anon('GET', '/api/config')).data.verify, false);
  assert.equal((await w.anon('POST', '/api/email/code', { email: 'a@example.com' })).status, 404);
});

test('SMTP conversation', async t => {
  let got = '', refuse = false;
  const srv = net.createServer(s => { let data = false; s.write('220 hi\r\n'); s.on('data', d => { got += d; const x = String(d);
    if (data) { if (x.endsWith('\r\n.\r\n')) { data = false; s.write('250 ok\r\n'); } } else if (x.startsWith('EHLO')) s.write('250-a\r\n250 AUTH PLAIN\r\n'); else if (x.startsWith('AUTH')) s.write(refuse ? '535 no\r\n' : '235 ok\r\n');
    else if (x.startsWith('DATA')) { data = true; s.write('354 go\r\n'); } else if (x.startsWith('QUIT')) s.end('221 bye\r\n'); else s.write('250 ok\r\n'); }); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); t.after(() => srv.close());
  const send = smtp({ user: 'me@example.com', pass: 'pw', connect: () => net.connect(srv.address().port, '127.0.0.1') }), text = 'Kodun: 123456 ğüşıöç '.repeat(9);
  await send({ to: 'ada@example.com', subject: 'Şifre', text });
  assert.match(got, /MAIL FROM:<me@example.com>\r\nRCPT TO:<ada@example.com>/);
  assert.equal(Buffer.from(got.split('\r\n\r\n')[1].split('\r\n.\r\n')[0].replace(/\s/g, ''), 'base64').toString(), text);
  refuse = true;
  await assert.rejects(send({ to: 'ada@example.com', subject: 'x', text: 'x' }), /535/);
});
