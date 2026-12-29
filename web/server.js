// BirakGez: luggage storage at partner shops. No npm dependencies.
// Money never passes through this app: fees and deposits are handed over at the shop and only recorded here.
import http from 'node:http';
import { readFileSync, readdirSync, mkdirSync, rmSync, chmodSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomInt, scrypt, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TERMS } from './public/i18n.js';
import { parseEmail, rejectEmail, mailbox, smtp } from './mail.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const DAY = 86400000;
const sha = s => createHash('sha256').update(String(s)).digest('hex');
const token = () => randomBytes(24).toString('base64url');
// scrypt N=2^14, r=8, p=5 (OWASP). The third part is p; hashes without it are from the first release (p=1).
const kdf = promisify(scrypt), packed = (salt, key) => `${salt}:${key.toString('hex')}:5`, newSalt = () => randomBytes(16).toString('hex');
const hashPass = async p => { const salt = newSalt(); return packed(salt, await kdf(p, salt, 32, { p: 5 })); };
const hashPassSync = p => { const salt = newSalt(); return packed(salt, scryptSync(p, salt, 32, { p: 5 })); };
const checkPass = async (p, stored) => {
  const [salt, hash, cost] = stored.split(':');
  return timingSafeEqual(await kdf(p, salt, 32, { p: Number(cost || 1) }), Buffer.from(hash, 'hex'));
};
const NOBODY = hashPassSync(token()); // compared against when the phone is unknown, so both cases take equally long
// Removes EXIF (GPS position, device), comments and vendor data from a JPEG. Returns null when it is not one.
export function cleanJpeg(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  const out = [b.subarray(0, 2)];
  for (let i = 2; i + 4 <= b.length;) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m === 0xda) { out.push(b.subarray(i)); return Buffer.concat(out); }
    if (m <= 0x01 || (m >= 0xd0 && m <= 0xd9)) return null;
    const end = i + 2 + b.readUInt16BE(i + 2);
    if (end < i + 4 || end > b.length) return null;
    const keep = m === 0xe0 || m === 0xee || (m === 0xe2 && b.toString('latin1', i + 4, i + 15) === 'ICC_PROFILE') || !((m >= 0xe1 && m <= 0xef) || m === 0xfe);
    if (keep) out.push(b.subarray(i, end));
    i = end;
  }
  return null;
}
class Fail extends Error { constructor(code, status = 400) { super(code); this.status = status; } }
const need = (ok, code, status) => { if (!ok) throw new Fail(code, status); };

export const addDays = (d, n) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

// Demo shops disappear by themselves as soon as one real shop is live.
const LISTED = "status='active' AND (is_demo=0 OR NOT EXISTS(SELECT 1 FROM shops r WHERE r.is_demo=0 AND r.status='active'))";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS shops(id INTEGER PRIMARY KEY, phone TEXT UNIQUE NOT NULL, pass TEXT NOT NULL,
  name TEXT NOT NULL, owner TEXT NOT NULL, district TEXT NOT NULL, address TEXT NOT NULL, lat REAL, lng REAL,
  open TEXT NOT NULL, close TEXT NOT NULL, closed_days TEXT NOT NULL DEFAULT '', capacity INTEGER NOT NULL,
  price_small INTEGER NOT NULL, price_large INTEGER NOT NULL, deposit INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', commission INTEGER NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, photo BLOB,
  review INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS bookings(id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, token TEXT UNIQUE NOT NULL,
  pin TEXT NOT NULL, shop_id INTEGER NOT NULL REFERENCES shops(id), name TEXT NOT NULL, phone TEXT NOT NULL,
  small INTEGER NOT NULL, large INTEGER NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, daily INTEGER NOT NULL,
  price INTEGER NOT NULL, deposit INTEGER NOT NULL, declared INTEGER NOT NULL DEFAULT 0, commission INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'booked', tag TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL, in_at INTEGER, out_at INTEGER,
  extra INTEGER NOT NULL DEFAULT 0, deposit_taken INTEGER NOT NULL DEFAULT 0, deposit_returned INTEGER NOT NULL DEFAULT 0,
  withhold_reason TEXT NOT NULL DEFAULT '', release_note TEXT NOT NULL DEFAULT '', erased INTEGER NOT NULL DEFAULT 0,
  no_customer_photo INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS b_shop ON bookings(shop_id, status);
CREATE TABLE IF NOT EXISTS claims(id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings(id), by TEXT NOT NULL,
  kind TEXT NOT NULL, text TEXT NOT NULL, amount INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'open',
  response TEXT NOT NULL DEFAULT '', decision TEXT NOT NULL DEFAULT '', decided INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL, UNIQUE(booking_id, by));
CREATE TABLE IF NOT EXISTS photos(id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings(id),
  stage TEXT NOT NULL, by TEXT NOT NULL, data BLOB NOT NULL, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS p_booking ON photos(booking_id);
CREATE TABLE IF NOT EXISTS codes(box TEXT PRIMARY KEY, hash TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, shop_id INTEGER, expires INTEGER NOT NULL);
`;

export function createApp(opt = {}) {
  const cfg = { dataDir: join(HERE, 'var'), adminPassword: '', trustProxy: false, secure: false, commission: 15,
    retentionDays: 90, demo: false, portfolio: false, demoPassword: '', operatorName: '', operatorContact: '', now: () => Date.now(), limits: true,
    mail: null, mx: undefined, // mail: async ({ to, subject, text }); without it e-mail verification is off
    ...opt };
  if (cfg.dataDir !== ':memory:') mkdirSync(cfg.dataDir, { recursive: true });
  const db = new DatabaseSync(cfg.dataDir === ':memory:' ? ':memory:' : join(cfg.dataDir, 'birakgez.sqlite'));
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON;' + SCHEMA);
  // Columns added after the first release.
  for (const [tbl, col, def] of [['shops', 'photo', 'BLOB'], ['shops', 'review', 'INTEGER NOT NULL DEFAULT 0'], ['bookings', 'no_customer_photo', 'INTEGER NOT NULL DEFAULT 0'],
    ['shops', 'email', "TEXT NOT NULL DEFAULT ''"], ['bookings', 'email', "TEXT NOT NULL DEFAULT ''"]])
    if (!db.prepare(`SELECT 1 FROM pragma_table_info('${tbl}') WHERE name=?`).get(col)) db.exec(`ALTER TABLE ${tbl} ADD COLUMN ${col} ${def}`);
  const one = (q, ...a) => db.prepare(q).get(...a);
  const all = (q, ...a) => db.prepare(q).all(...a);
  const run = (q, ...a) => db.prepare(q).run(...a);
  const tx = fn => { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };
  const today = () => new Date(cfg.now()).toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });

  // ---------- validation ----------
  const str = (v, code, min, max) => { need(typeof v === 'string', code); v = v.trim(); need(v.length >= min && v.length <= max, code); return v; };
  const int = (v, code, min, max) => { need(Number.isInteger(v) && v >= min && v <= max, code); return v; };
  const date = v => { need(typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !isNaN(Date.parse(v)) && addDays(v, 0) === v, 'bad_date'); return v; };
  const phone = v => {
    let p = String(v ?? '').replace(/[\s().-]/g, '');
    if (/^0?5\d{9}$/.test(p)) p = '+90' + p.replace(/^0/, '');
    if (/^(90|00)\d+$/.test(p)) p = '+' + p.replace(/^00/, '');
    need(/^\+\d{8,15}$/.test(p), 'bad_phone');
    return p;
  };
  const photosIn = (v, min) => {
    need(Array.isArray(v) && v.length >= min && v.length <= 4, 'bad_photos');
    return v.map(x => {
      need(typeof x === 'string' && x.startsWith('data:image/jpeg;base64,'), 'bad_photos');
      const b = Buffer.from(x.slice(23), 'base64');
      const clean = b.length > 100 && b.length < 700000 && cleanJpeg(b);
      need(clean, 'bad_photos');
      return clean;
    });
  };
  const savePhotos = (id, stage, by, list) => list.forEach(b => run('INSERT INTO photos(booking_id,stage,by,data,created) VALUES(?,?,?,?,?)', id, stage, by, b, cfg.now()));
  const shopFields = b => {
    const time = v => { need(/^([01]\d|2[0-3]):[0-5]\d$/.test(v), 'bad_hours'); return v; };
    const coord = (v, m) => v == null || v === '' ? null : (need(typeof v === 'number' && Math.abs(v) <= m, 'bad_location'), v);
    need(Array.isArray(b.closed_days) && b.closed_days.every(d => Number.isInteger(d) && d >= 0 && d <= 6) && new Set(b.closed_days).size < 7, 'bad_hours');
    const f = { name: str(b.name, 'bad_name', 2, 60), owner: str(b.owner, 'bad_name', 2, 60), district: str(b.district, 'bad_address', 2, 40),
      address: str(b.address, 'bad_address', 5, 200), lat: coord(b.lat, 90), lng: coord(b.lng, 180), open: time(b.open), close: time(b.close),
      closed_days: [...new Set(b.closed_days)].join(','), capacity: int(b.capacity, 'bad_capacity', 1, 500),
      price_small: int(b.price_small, 'bad_price', 1, 10000), price_large: int(b.price_large, 'bad_price', 1, 10000),
      deposit: int(b.deposit, 'bad_deposit', 0, 20000), note: str(b.note ?? '', 'bad_note', 0, 200) };
    need(f.open < f.close, 'bad_hours');
    return f;
  };

  // ---------- e-mail verification ----------
  const email = v => { const e = parseEmail(v); need(e, 'bad_email'); return e; };
  // Call before writing; delete the code with useCode only once the record is saved, so a full shop does not cost the customer a new code.
  const provenEmail = b => {
    if (!cfg.mail) return '';
    const e = email(b.email), c = one('SELECT * FROM codes WHERE box=? AND expires>?', mailbox(e), cfg.now());
    need(c && c.tries < 5, 'bad_code', 403);
    if (!timingSafeEqual(Buffer.from(c.hash), Buffer.from(sha(e + ':' + String(b.code ?? '').trim())))) { run('UPDATE codes SET tries=tries+1 WHERE box=?', c.box); throw new Fail('bad_code', 403); }
    return e;
  };
  const useCode = e => e && run('DELETE FROM codes WHERE box=?', mailbox(e));

  // ---------- domain ----------
  const load = (shopId, start, end) => {
    const t = today();
    const rows = all("SELECT small+large n,start,end,status FROM bookings WHERE shop_id=? AND status IN('booked','stored')", shopId);
    let max = 0;
    for (let d = start; d <= end; d = addDays(d, 1)) {
      let n = 0;
      // Bags that were not collected in time keep occupying space until they are handed back.
      for (const r of rows) if (r.start <= d && d <= (r.status === 'stored' && r.end < t ? t : r.end)) n += r.n;
      max = Math.max(max, n);
    }
    return max;
  };
  const publicShop = (s, start, end) => ({ id: s.id, name: s.name, district: s.district, address: s.address, lat: s.lat, lng: s.lng, open: s.open, close: s.close,
    closed_days: s.closed_days ? s.closed_days.split(',').map(Number) : [], price_small: s.price_small, price_large: s.price_large, deposit: s.deposit, note: s.note,
    is_demo: !!s.is_demo, has_photo: !!s.photo, free: Math.max(0, s.capacity - load(s.id, start, end)) });
  const ownShop = s => ({ ...publicShop(s, today(), today()), phone: s.phone, email: s.email, owner: s.owner, capacity: s.capacity, status: s.status, commission: s.commission, review: !!s.review });
  const extraFor = b => Math.max(0, daysBetween(b.end, today())) * b.daily;
  const photoIds = id => all('SELECT id,stage,by FROM photos WHERE booking_id=? ORDER BY id', id);
  const claimsOf = id => all('SELECT id,by,kind,text,amount,status,response,decision,decided,created FROM claims WHERE booking_id=? ORDER BY id', id);
  // The PIN is deliberately absent here: only the customer may see it.
  const view = b => ({ code: b.code, name: b.name, small: b.small, large: b.large, start: b.start, end: b.end, daily: b.daily, price: b.price,
    deposit: b.deposit, declared: b.declared, status: b.status, tag: b.tag, in_at: b.in_at, out_at: b.out_at,
    extra: b.status === 'stored' ? extraFor(b) : b.extra, deposit_taken: b.deposit_taken, deposit_returned: b.deposit_returned, erasable: canErase(b),
    withhold_reason: b.withhold_reason, release_note: b.release_note, no_customer_photo: !!b.no_customer_photo, photos: photoIds(b.id), claims: claimsOf(b.id) });
  const customerView = b => {
    const s = one('SELECT * FROM shops WHERE id=?', b.shop_id);
    // The code is shown to the shop at drop-off, so the PIN only appears once the bags are in storage.
    return { ...view(b), pin: b.status === 'stored' ? b.pin : null, shop: { ...publicShop(s, today(), today()), phone: s.phone } };
  };
  const shopView = b => ({ ...view(b), phone: b.phone });
  const addClaim = (b, by, body) => {
    need(b.status === 'stored' || b.status === 'returned', 'claim_not_allowed', 409);
    need(!b.out_at || cfg.now() - b.out_at < 7 * DAY, 'claim_too_late', 409);
    need(['damage', 'loss', 'deposit', 'other'].includes(body.kind), 'bad_claim');
    const text = str(body.text, 'bad_claim', 10, 1000), amount = int(body.amount, 'bad_amount', 0, 1000000), pics = photosIn(body.photos ?? [], 0);
    need(!one('SELECT 1 FROM claims WHERE booking_id=? AND by=?', b.id, by), 'claim_exists', 409);
    tx(() => { run('INSERT INTO claims(booking_id,by,kind,text,amount,created) VALUES(?,?,?,?,?,?)', b.id, by, body.kind, text, amount, cfg.now()); savePhotos(b.id, 'claim', by, pics); });
  };
  const respond = (b, by, body) => {
    const other = by === 'shop' ? 'customer' : 'shop';
    const c = one("SELECT * FROM claims WHERE booking_id=? AND by=? AND status='open'", b.id, other);
    need(c && !c.response, 'bad_claim', 409);
    run('UPDATE claims SET response=? WHERE id=?', str(body.text, 'bad_claim', 2, 1000), c.id);
  };

  // Keeps the amounts for the commission report, removes everything personal.
  const erase = id => tx(() => {
    run('DELETE FROM photos WHERE booking_id=?', id);
    run("UPDATE claims SET text='',response='',decision='' WHERE booking_id=?", id);
    run("UPDATE bookings SET name='-',phone='-',email='',tag='',withhold_reason='',release_note='',token=?,erased=1 WHERE id=?", 'erased-' + id, id);
  });
  const canErase = b => ['cancelled', 'expired'].includes(b.status) || (b.status === 'returned' && cfg.now() - b.out_at >= 7 * DAY && !one("SELECT 1 FROM claims WHERE booking_id=? AND status='open'", b.id));
  function housekeeping() {
    const now = cfg.now(), cut = now - cfg.retentionDays * DAY;
    run("UPDATE bookings SET status='expired' WHERE status='booked' AND end<?", today());
    run('DELETE FROM sessions WHERE expires<?', now);
    run('DELETE FROM codes WHERE expires<?', now);
    const old = all(`SELECT id FROM bookings b WHERE erased=0 AND status IN('returned','cancelled','expired') AND COALESCE(out_at,created)<?
      AND NOT EXISTS(SELECT 1 FROM claims c WHERE c.booking_id=b.id AND c.status='open')`, cut);
    for (const { id } of old) erase(id);
    wipe();
  }
  // Portfolio mode: bookings are only try-outs, so those made before today (Turkish time) are removed completely.
  function wipe() {
    if (!cfg.portfolio) return;
    const cut = Date.parse(today() + 'T00:00:00+03:00'), old = 'SELECT id FROM bookings WHERE created<?';
    tx(() => { for (const t of ['photos', 'claims']) run(`DELETE FROM ${t} WHERE booking_id IN(${old})`, cut); run('DELETE FROM bookings WHERE created<?', cut); });
  }
  function backup() {
    if (cfg.dataDir === ':memory:') return;
    const f = join(cfg.dataDir, `backup-${new Date(cfg.now()).getUTCDay()}.sqlite`);
    rmSync(f, { force: true });
    db.prepare('VACUUM INTO ?').run(f);
    chmodSync(f, 0o600);
  }
  function seedDemo() {
    if (one('SELECT 1 FROM shops LIMIT 1')) return;
    const pass = hashPassSync(cfg.demoPassword || token());
    [['+905000000001', 'DEMO Kafe', 'Sultanahmet', 41.0058, 28.9768, 20, 120, 180, 0], ['+905000000002', 'DEMO Kırtasiye', 'Taksim', 41.0369, 28.985, 12, 100, 150, 200],
      ['+905000000003', 'DEMO Büfe', 'Kadıköy', 40.9903, 29.0275, 8, 90, 140, 100]].forEach(([p, n, d, lat, lng, cap, s, l, dep]) =>
      run(`INSERT INTO shops(phone,pass,name,owner,district,address,lat,lng,open,close,capacity,price_small,price_large,deposit,note,status,commission,is_demo,created)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'active',?,1,?)`, p, pass, n, 'Demo', d, 'Örnek adres, gerçek bir dükkân değildir', lat, lng, '09:00', '21:00', cap, s, l, dep, '', cfg.commission, cfg.now()));
  }
  if (cfg.demo) seedDemo();
  housekeeping();

  // ---------- http plumbing ----------
  const hits = new Map();
  const limit = (key, max, ms) => {
    if (!cfg.limits) return;
    // The portfolio copy sits behind a proxy that hides visitors' addresses, so they share these three counters.
    if (cfg.portfolio && /^(all|book|reg):/.test(key)) max *= 10;
    const now = cfg.now(), h = hits.get(key);
    if (!h || h.until < now) { hits.set(key, { n: 1, until: now + ms }); return; }
    need(++h.n <= max, 'too_many', 429);
  };
  const sweep = () => { const now = cfg.now(); for (const [k, h] of hits) if (h.until < now) hits.delete(k); };
  // The last X-Forwarded-For entry is the one our own proxy added. One IPv6 customer usually owns a whole /64.
  const ipOf = req => {
    const ip = (cfg.trustProxy && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || req.socket.remoteAddress || '';
    return ip.includes(':') && !ip.includes('.') ? ip.split('::')[0].split(':').slice(0, 4).join(':') : ip;
  };
  const session = req => {
    const m = /(?:^|;\s*)sid=([\w-]+)/.exec(req.headers.cookie || '');
    return m && one('SELECT * FROM sessions WHERE hash=? AND expires>?', sha(m[1]), cfg.now());
  };
  const asShop = c => { need(c.s && c.s.shop_id, 'login', 401); const s = one('SELECT * FROM shops WHERE id=?', c.s.shop_id); need(s, 'login', 401); return s; };
  const asAdmin = c => need(c.s && c.s.shop_id === null, 'login', 401);
  const cookie = (v, age) => `sid=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${cfg.secure ? '; Secure' : ''}`;
  const login = (c, shopId) => { const t = token(), days = shopId ? 30 : 1; run('INSERT INTO sessions VALUES(?,?,?)', sha(t), shopId, cfg.now() + days * DAY); c.res.setHeader('Set-Cookie', cookie(t, days * 86400)); };
  const byToken = c => { const b = one('SELECT * FROM bookings WHERE token=?', sha(c.req.headers['x-booking'] || '')); need(b, 'not_found', 404); return b; };
  const byCode = (s, code) => { const b = one('SELECT * FROM bookings WHERE code=? AND shop_id=?', String(code).toUpperCase(), s.id); need(b, 'not_found', 404); return b; };
  const sendPhoto = (c, id, bookingId) => {
    const p = bookingId ? one('SELECT data FROM photos WHERE id=? AND booking_id=?', id, bookingId) : one('SELECT data FROM photos WHERE id=?', id);
    need(p, 'not_found', 404);
    c.res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store' }).end(p.data);
    return null;
  };

  const routes = [
    ['GET', '/api/config', () => ({ today: today(), operator: cfg.operatorName, contact: cfg.operatorContact, retention: cfg.retentionDays, commission: cfg.commission, verify: !!cfg.mail, portfolio: cfg.portfolio })],
    ['POST', '/api/email/code', async c => {
      need(cfg.mail, 'not_found', 404);
      limit('code:' + c.ip, 10, 3600000);
      const e = email(c.body.email), box = mailbox(e), en = c.body.lang === 'en', bad = await rejectEmail(e, cfg.mx);
      need(!bad, bad);
      limit('codebox:' + box, 5, 3600000);
      limit('codeall', 300, DAY); // stay under a normal mailbox's daily sending limit
      const code = String(randomInt(1000000)).padStart(6, '0');
      run('INSERT OR REPLACE INTO codes(box,hash,expires) VALUES(?,?,?)', box, sha(e + ':' + code), cfg.now() + 900000);
      try {
        await cfg.mail({ to: e, subject: en ? `${code} is your BırakGez code` : `BırakGez kodun: ${code}`,
          text: en ? `Your code: ${code}\n\nIt is valid for 15 minutes. If you did not ask for it, ignore this e-mail.` : `Kodun: ${code}\n\n15 dakika geçerli. Bu kodu sen istemediysen bu e-postayı dikkate alma.` });
      } catch (x) { console.error(x.message); throw new Fail('mail_failed', 502); }
      return { ok: true };
    }],
    ['GET', '/api/shops', c => {
      const start = c.q.get('start') ? date(c.q.get('start')) : today(), end = c.q.get('end') ? date(c.q.get('end')) : start;
      need(end >= start && daysBetween(start, end) < 30, 'bad_date');
      return all(`SELECT * FROM shops WHERE ${LISTED} ORDER BY district, name`).map(s => publicShop(s, start, end));
    }],
    ['POST', '/api/bookings', c => {
      limit('book:' + c.ip, 10, 3600000);
      const b = c.body, t = today();
      need(b.consent === true, 'consent');
      const name = str(b.name, 'bad_name', 2, 60), ph = phone(b.phone), start = date(b.start), end = date(b.end);
      const small = int(b.small, 'bad_bags', 0, 10), large = int(b.large, 'bad_bags', 0, 10), declared = int(b.declared ?? 0, 'bad_amount', 0, 1000000);
      need(small + large >= 1 && small + large <= 10, 'bad_bags');
      need(start >= t && start <= addDays(t, 90) && end >= start && daysBetween(start, end) < 30, 'bad_date');
      const em = provenEmail(b);
      return tx(() => {
        const s = one(`SELECT * FROM shops WHERE id=? AND ${LISTED}`, int(b.shop, 'not_found', 1, 1e9));
        need(s, 'not_found', 404);
        const closed = s.closed_days ? s.closed_days.split(',').map(Number) : [];
        need(![start, end].some(d => closed.includes(new Date(d).getUTCDay())), 'closed_day', 409);
        need(one("SELECT COUNT(*) n FROM bookings WHERE phone=? AND status='booked'", ph).n < 3, 'too_many_bookings', 409);
        need(!em || all("SELECT email FROM bookings WHERE status='booked' AND email<>''").filter(x => mailbox(x.email) === mailbox(em)).length < 3, 'too_many_bookings', 409);
        need(load(s.id, start, end) + small + large <= s.capacity, 'full', 409);
        const daily = small * s.price_small + large * s.price_large, tok = token(), abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        let code; do code = Array.from({ length: 6 }, () => abc[randomInt(abc.length)]).join(''); while (one('SELECT 1 FROM bookings WHERE code=?', code));
        run(`INSERT INTO bookings(code,token,pin,shop_id,name,phone,email,small,large,start,end,daily,price,deposit,declared,commission,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          code, sha(tok), String(randomInt(10000)).padStart(4, '0'), s.id, name, ph, em, small, large, start, end, daily, daily * (daysBetween(start, end) + 1), s.deposit, declared, s.commission, cfg.now());
        useCode(em);
        return { token: tok, code };
      });
    }],
    ['GET', '/api/booking', c => customerView(byToken(c))],
    ['GET', '/api/shops/:id/photo', c => {
      const s = one('SELECT id,photo,status FROM shops WHERE id=?', +c.p.id);
      // Unapproved shop photos are only visible to the shop itself and the administrator.
      need(s?.photo && (s.status === 'active' || (c.s && (c.s.shop_id === null || c.s.shop_id === s.id))), 'not_found', 404);
      c.res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=300' }).end(s.photo);
      return null;
    }],
    // Both sides document the bags at drop-off: the customer here, the shop at check-in.
    ['POST', '/api/booking/photos', c => {
      const b = byToken(c), pics = photosIn(c.body.photos, 1);
      need(b.status === 'booked', 'bad_state', 409);
      need(one("SELECT COUNT(*) n FROM photos WHERE booking_id=? AND by='customer'", b.id).n + pics.length <= 4, 'bad_photos', 409);
      savePhotos(b.id, 'in', 'customer', pics);
      return customerView(byToken(c));
    }],
    ['POST', '/api/booking/cancel', c => { const b = byToken(c); need(b.status === 'booked', 'bad_state', 409); run("UPDATE bookings SET status='cancelled' WHERE id=?", b.id); return customerView(byToken(c)); }],
    ['POST', '/api/booking/erase', c => { const b = byToken(c); need(canErase(b), 'erase_later', 409); erase(b.id); return { ok: true }; }],
    ['POST', '/api/booking/claim', c => { addClaim(byToken(c), 'customer', c.body); return customerView(byToken(c)); }],
    ['POST', '/api/booking/respond', c => { respond(byToken(c), 'customer', c.body); return customerView(byToken(c)); }],
    ['GET', '/api/booking/photo/:id', c => sendPhoto(c, +c.p.id, byToken(c).id)],

    ['POST', '/api/shop/register', async c => {
      limit('reg:' + c.ip, 5, 3600000);
      need(c.body.consent === true, 'consent');
      const f = shopFields(c.body), [photo] = photosIn(c.body.photos, 1), ph = phone(c.body.phone), pw = str(c.body.password, 'bad_password', 8, 100), hash = await hashPass(pw);
      need(!one('SELECT 1 FROM shops WHERE phone=?', ph), 'phone_taken', 409);
      const em = provenEmail(c.body);
      const k = Object.keys(f);
      const r = run(`INSERT INTO shops(phone,email,pass,commission,created,photo,${k}) VALUES(?,?,?,?,?,?,${k.map(() => '?')})`, ph, em, hash, cfg.commission, cfg.now(), photo, ...Object.values(f));
      useCode(em);
      login(c, Number(r.lastInsertRowid));
      return { ok: true };
    }],
    ['POST', '/api/login', async c => {
      limit('login:' + c.ip, 10, 900000);
      const pw = String(c.body.password ?? '').trim().slice(0, 100);
      if (c.body.admin) {
        need(cfg.adminPassword && timingSafeEqual(Buffer.from(sha(pw)), Buffer.from(sha(cfg.adminPassword))), 'bad_login', 401);
        login(c, null);
      } else {
        const ph = phone(c.body.phone), s = one('SELECT * FROM shops WHERE phone=?', ph);
        limit('acct:' + ph, 20, 3600000); // guessing one account from many addresses
        need(await checkPass(pw, s ? s.pass : NOBODY) && s, 'bad_login', 401);
        if (s.pass.split(':').length < 3) run('UPDATE shops SET pass=? WHERE id=?', await hashPass(pw), s.id);
        login(c, s.id);
      }
      return { ok: true };
    }],
    ['POST', '/api/logout', c => { if (c.s) run('DELETE FROM sessions WHERE hash=?', c.s.hash); c.res.setHeader('Set-Cookie', cookie('', 0)); return { ok: true }; }],
    ['GET', '/api/shop', c => {
      const s = asShop(c);
      housekeeping();
      const month = today().slice(0, 7);
      const done = all("SELECT price+extra total,commission,in_at FROM bookings WHERE shop_id=? AND in_at IS NOT NULL", s.id)
        .filter(b => new Date(b.in_at).toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' }).startsWith(month));
      return { shop: ownShop(s), month: { count: done.length, total: done.reduce((a, b) => a + b.total, 0), commission: Math.round(done.reduce((a, b) => a + b.total * b.commission / 100, 0)) },
        bookings: all("SELECT * FROM bookings WHERE shop_id=? AND erased=0 ORDER BY status='stored' DESC, status='booked' DESC, start DESC LIMIT 100", s.id).map(shopView) };
    }],
    ['POST', '/api/shop', c => { const s = asShop(c), f = shopFields(c.body), k = Object.keys(f); if (c.body.photos?.length) f.photo = photosIn(c.body.photos, 1)[0], k.push('photo');
      // The administrator approved a specific place; tell them when it turns into another one.
      if (s.status === 'active' && (f.photo || ['name', 'owner', 'district', 'address', 'lat', 'lng'].some(x => f[x] !== s[x]))) f.review = 1, k.push('review');
      run(`UPDATE shops SET ${k.map(x => x + '=?')} WHERE id=?`, ...Object.values(f), s.id); return { ok: true }; }],
    ['POST', '/api/shop/password', async c => {
      const s = asShop(c), pw = str(c.body.password, 'bad_password', 8, 100);
      limit('acct:' + s.phone, 20, 3600000);
      need(await checkPass(String(c.body.current ?? '').trim().slice(0, 100), s.pass), 'bad_login', 403);
      run('UPDATE shops SET pass=? WHERE id=?', await hashPass(pw), s.id);
      run('DELETE FROM sessions WHERE shop_id=? AND hash<>?', s.id, c.s.hash);
      return { ok: true };
    }],
    // Account deletion, required by the app stores. The shop name stays for the commission records.
    ['POST', '/api/shop/delete', async c => {
      const s = asShop(c);
      limit('acct:' + s.phone, 20, 3600000);
      need(await checkPass(String(c.body.password ?? '').trim().slice(0, 100), s.pass), 'bad_login', 403);
      const gone = await hashPass(token());
      need(!one("SELECT 1 FROM bookings WHERE shop_id=? AND status IN('booked','stored')", s.id), 'has_bags', 409);
      need(!one("SELECT 1 FROM claims c JOIN bookings b ON b.id=c.booking_id WHERE b.shop_id=? AND c.status='open'", s.id), 'open_claim', 409);
      run("UPDATE shops SET phone=?,pass=?,email='',owner='-',district='-',address='-',note='',lat=NULL,lng=NULL,photo=NULL,review=0,status='deleted' WHERE id=?", 'deleted-' + s.id, gone, s.id);
      run('DELETE FROM sessions WHERE shop_id=?', s.id);
      c.res.setHeader('Set-Cookie', cookie('', 0));
      return { ok: true };
    }],
    ['GET', '/api/shop/booking/:code', c => shopView(byCode(asShop(c), c.p.code))],
    ['POST', '/api/shop/booking/:code/reject', c => { const s = asShop(c), b = byCode(s, c.p.code); need(b.status === 'booked', 'bad_state', 409); run("UPDATE bookings SET status='cancelled' WHERE id=?", b.id); return shopView(byCode(s, c.p.code)); }],
    ['POST', '/api/shop/booking/:code/in', c => {
      const s = asShop(c), b = byCode(s, c.p.code), t = today();
      need(s.status === 'active', 'shop_inactive', 403);
      need(b.status === 'booked' && b.end >= t, 'bad_state', 409);
      need(b.start <= t, 'too_early', 409);
      need(c.body.paid === true, 'fee_required');
      const tag = str(c.body.tag, 'bad_tag', 1, 40), dep = int(c.body.deposit, 'bad_deposit', 0, b.deposit), pics = photosIn(c.body.photos, 1);
      const missing = !one("SELECT 1 FROM photos WHERE booking_id=? AND stage='in' AND by='customer'", b.id);
      need(!missing || c.body.no_customer_photo === true, 'customer_photo', 409);
      tx(() => { run("UPDATE bookings SET status='stored',tag=?,deposit_taken=?,in_at=?,no_customer_photo=? WHERE id=?", tag, dep, cfg.now(), +missing, b.id); savePhotos(b.id, 'in', 'shop', pics); });
      return shopView(byCode(s, c.p.code));
    }],
    ['POST', '/api/shop/booking/:code/out', c => {
      const s = asShop(c), b = byCode(s, c.p.code);
      need(b.status === 'stored', 'bad_state', 409);
      const back = int(c.body.deposit_returned, 'bad_deposit', 0, b.deposit_taken), extra = int(c.body.extra, 'bad_amount', 0, extraFor(b)), pics = photosIn(c.body.photos ?? [], 0);
      const why = back < b.deposit_taken ? str(c.body.reason ?? '', 'reason_required', 5, 300) : '';
      let note = '';
      if (c.body.pin) { limit('pin:' + b.id, 5, 900000); need(String(c.body.pin) === b.pin, 'bad_pin', 403); }
      else note = str(c.body.release_note ?? '', 'pin_required', 10, 300);
      tx(() => { run("UPDATE bookings SET status='returned',out_at=?,extra=?,deposit_returned=?,withhold_reason=?,release_note=? WHERE id=?", cfg.now(), extra, back, why, note, b.id); savePhotos(b.id, 'out', 'shop', pics); });
      return shopView(byCode(s, c.p.code));
    }],
    ['POST', '/api/shop/booking/:code/claim', c => { const s = asShop(c); addClaim(byCode(s, c.p.code), 'shop', c.body); return shopView(byCode(s, c.p.code)); }],
    ['POST', '/api/shop/booking/:code/respond', c => { const s = asShop(c); respond(byCode(s, c.p.code), 'shop', c.body); return shopView(byCode(s, c.p.code)); }],
    ['GET', '/api/shop/booking/:code/photo/:id', c => sendPhoto(c, +c.p.id, byCode(asShop(c), c.p.code).id)],

    ['GET', '/api/admin', c => {
      asAdmin(c); housekeeping();
      const months = {};
      for (const b of all('SELECT shop_id,price+extra total,commission,in_at FROM bookings WHERE in_at IS NOT NULL')) {
        const m = new Date(b.in_at).toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' }).slice(0, 7), k = m + '|' + b.shop_id;
        months[k] ??= { month: m, shop_id: b.shop_id, count: 0, total: 0, due: 0 };
        months[k].count++; months[k].total += b.total; months[k].due += b.total * b.commission / 100;
      }
      return { shops: all("SELECT * FROM shops WHERE status<>'deleted' ORDER BY status='pending' DESC, review DESC, is_demo, name").map(ownShop),
        report: Object.values(months).map(m => ({ ...m, name: one('SELECT name FROM shops WHERE id=?', m.shop_id).name, due: Math.round(m.due) })).sort((a, b) => b.month.localeCompare(a.month)),
        // Photo archive: every drop-off, newest first, with both sides' photos until they are erased.
        archive: all("SELECT * FROM bookings WHERE in_at IS NOT NULL AND erased=0 ORDER BY in_at DESC LIMIT 100").map(b => ({ ...shopView(b), email: b.email, shop: one('SELECT name,phone FROM shops WHERE id=?', b.shop_id) })),
        claims: all("SELECT DISTINCT b.* FROM bookings b JOIN claims c ON c.booking_id=b.id WHERE b.erased=0 ORDER BY c.status='open' DESC, c.created DESC LIMIT 100").map(b => ({ ...shopView(b), email: b.email, shop: one('SELECT name,phone FROM shops WHERE id=?', b.shop_id) })) };
    }],
    ['POST', '/api/admin/shop/:id', c => {
      asAdmin(c);
      need(['active', 'suspended'].includes(c.body.status), 'bad_state');
      const r = run("UPDATE shops SET status=?,commission=?,review=0 WHERE id=? AND status<>'deleted'", c.body.status, int(c.body.commission, 'bad_amount', 0, 100), +c.p.id);
      need(r.changes, 'not_found', 404);
      return { ok: true };
    }],
    ['POST', '/api/admin/shop/:id/password', async c => {
      asAdmin(c);
      const pw = randomBytes(8).toString('base64url');
      need(run("UPDATE shops SET pass=? WHERE id=? AND status<>'deleted'", await hashPass(pw), +c.p.id).changes, 'not_found', 404);
      run('DELETE FROM sessions WHERE shop_id=?', +c.p.id);
      return { password: pw };
    }],
    ['POST', '/api/admin/claim/:id', c => {
      asAdmin(c);
      need(['resolved', 'rejected'].includes(c.body.status), 'bad_state');
      const r = run("UPDATE claims SET status=?,decision=?,decided=? WHERE id=? AND status='open'", c.body.status, str(c.body.decision, 'bad_claim', 5, 1000), int(c.body.amount, 'bad_amount', 0, 1000000), +c.p.id);
      need(r.changes, 'not_found', 404);
      return { ok: true };
    }],
    ['GET', '/api/admin/photo/:id', c => { asAdmin(c); return sendPhoto(c, +c.p.id); }],
  ].map(([m, p, fn]) => ({ m, fn, re: new RegExp('^' + p.replace(/:(\w+)/g, '(?<$1>[\\w-]+)') + '$'), big: /\/(in|out|claim|photos)$/.test(p), auth: p === '/api/shop', mid: p === '/api/shop' || p === '/api/shop/register' }));

  const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
  const files = new Map(readdirSync(join(HERE, 'public')).map(f => ['/' + f, { type: TYPES[extname(f)], data: readFileSync(join(HERE, 'public', f)) }]));
  // Plain pages for the app stores and for people without JavaScript.
  const esc = v => String(v).replace(/[&<>"]/g, x => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[x]);
  const page = (title, html) => ({ type: TYPES['.html'], data: `<!DOCTYPE html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} - BırakGez</title><link rel="icon" href="icon.svg"><link rel="stylesheet" href="style.css"><header id="top"><a class="brand" href="./">BırakGez</a></header>${cfg.portfolio ? '<p id="demobar">Portfolyo demosu: gerçek bilgi girmeyin. Rezervasyonlar her gece silinir. / Portfolio demo: do not enter real details. Bookings are deleted every night.</p>' : ''}<main>${html}</main></html>` });
  const who = cfg.operatorName ? `<p>${esc(cfg.operatorName)}, ${esc(cfg.operatorContact)}</p>` : '<p>Henüz tanımlanmadı. / Not set yet.</p>';
  const terms = i => TERMS[i].map(([a, b]) => `<h2>${esc(a)}</h2><p>${esc(b.replace('{n}', cfg.retentionDays))}</p>`).join('');
  const pages = new Map([
    ['/gizlilik', page('Koşullar ve gizlilik', `<h1>Koşullar ve gizlilik</h1>${terms(0)}<h2>Sorumlu</h2>${who}<h1 lang="en">Terms and privacy</h1><div lang="en">${terms(1)}<h2>Operator</h2>${who}</div>`)],
    ['/hesap-silme', page('Hesap ve veri silme', `<h1>Hesap ve veri silme</h1><h2>Dükkân hesabı</h2><p>Giriş yap, Dükkân ayarları bölümünde "Hesabı sil" düğmesine bas ve şifreni yaz. Telefon, e-posta, yetkili adı, adres, konum ve fotoğraf hemen silinir. Muhasebe için yalnızca dükkân adı ve tutarlar kalır. Dükkânda bavul, bekleyen rezervasyon veya açık hasar kaydı varsa önce onların kapanması gerekir.</p><h2>Müşteri kaydı</h2><p>Müşteri hesabı yoktur. İptal edilen rezervasyonu hemen, tamamlananı 7 gün sonra rezervasyon sayfasındaki "Bilgilerimi sil" düğmesiyle silebilirsin. Silmezsen ${cfg.retentionDays} gün sonra kendiliğinden silinir. Yedeklerden en geç bir hafta sonra çıkar.</p>
      <div lang="en"><h1>Account and data deletion</h1><h2>Shop account</h2><p>Log in, open Shop settings, press "Delete account" and enter your password. Phone, e-mail, owner name, address, location and photo are deleted at once. Only the shop name and amounts stay for accounting. Stored bags, waiting bookings and open damage reports must be closed first.</p><h2>Customer record</h2><p>Customers have no account. Use "Delete my details" on the booking page: at once for cancelled bookings, 7 days after pick-up for completed ones. Otherwise details are deleted automatically after ${cfg.retentionDays} days. Backups follow within a week.</p></div><h2>İletişim / Contact</h2>${who}`)],
  ]);
  const body = (req, max) => new Promise((ok, no) => {
    let n = 0; const parts = [];
    req.on('data', d => { n += d.length; if (n > max) { no(new Fail('too_large', 413)); req.pause(); } else parts.push(d); });
    req.on('end', () => { try { const v = JSON.parse(Buffer.concat(parts).toString() || '{}'); need(v && typeof v === 'object' && !Array.isArray(v), 'bad_json'); ok(v); } catch { no(new Fail('bad_json')); } });
    req.on('error', no);
  });

  const server = http.createServer(async (req, res) => {
    const json = (status, v) => res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...(status === 413 && { Connection: 'close' }) }).end(JSON.stringify(v));
    for (const [k, v] of Object.entries({ 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' blob: data: https://tile.openstreetmap.org; connect-src 'self' https://tiles.openfreemap.org; worker-src 'self'; manifest-src 'self'; object-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin', ...(cfg.secure && { 'Strict-Transport-Security': 'max-age=31536000' }), 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Permissions-Policy': 'camera=(self), geolocation=(self), microphone=()' })) res.setHeader(k, v);
    try {
      let url; try { url = new URL(req.url, 'http://x'); } catch { throw new Fail('not_found', 404); }
      if (url.pathname === '/health') { one('SELECT 1'); return res.end('ok'); }
      if (!url.pathname.startsWith('/api/')) {
        const f = pages.get(url.pathname) || files.get(url.pathname === '/' ? '/index.html' : url.pathname);
        need(f && (req.method === 'GET' || req.method === 'HEAD'), 'not_found', 404);
        return res.writeHead(200, { 'Content-Type': f.type, 'Cache-Control': /maplibre|leaflet|\.(woff2?|ttf)$/.test(url.pathname) ? 'public, max-age=604800' : 'no-cache' }).end(f.data);
      }
      const ip = ipOf(req);
      limit('all:' + ip, 300, 60000);
      for (const r of routes) {
        const m = r.m === req.method && r.re.exec(url.pathname);
        if (!m) continue;
        const c = { req, res, q: url.searchParams, p: m.groups || {}, ip, s: session(req) };
        if (r.m === 'POST') {
          // JSON-only plus SameSite cookies blocks cross-site form posts.
          need(String(req.headers['content-type']).startsWith('application/json'), 'bad_json', 415);
          if (r.auth) asShop(c);
          if (r.big) url.pathname.startsWith('/api/shop/') ? asShop(c) : byToken(c);
          c.body = await body(req, r.big ? 4000000 : r.mid ? 1000000 : 20000);
        }
        const out = await r.fn(c);
        return out === null ? undefined : json(200, out);
      }
      throw new Fail('not_found', 404);
    } catch (e) {
      if (!(e instanceof Fail)) console.error(e);
      if (!res.headersSent) json(e.status || 500, { error: e instanceof Fail ? e.message : 'server' });
    }
  });
  server.requestTimeout = 60000;
  return { server, db, cfg, housekeeping, backup, sweep };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const e = process.env;
  // MAIL_LOG=1 prints the codes instead of sending them: local testing only.
  const mail = e.SMTP_HOST && e.SMTP_USER && e.SMTP_PASS ? smtp({ host: e.SMTP_HOST, port: Number(e.SMTP_PORT || 465), user: e.SMTP_USER, pass: e.SMTP_PASS, from: e.MAIL_FROM || e.SMTP_USER })
    : e.MAIL_LOG === '1' ? async m => console.log(`mail to ${m.to}: ${m.subject}`) : null;
  if (!mail) console.warn('SMTP_* is not set: e-mail verification is OFF.');
  const app = createApp({ mail, dataDir: e.DATA_DIR || join(HERE, 'var'), adminPassword: e.ADMIN_PASSWORD || '', trustProxy: e.TRUST_PROXY === '1', secure: e.SECURE_COOKIES === '1',
    commission: Number(e.COMMISSION || 15), demo: e.DEMO === '1', portfolio: e.PORTFOLIO === '1', demoPassword: e.DEMO_PASSWORD || '', operatorName: e.OPERATOR_NAME || '', operatorContact: e.OPERATOR_CONTACT || '' });
  if ((e.ADMIN_PASSWORD || '').length < 12) console.warn('ADMIN_PASSWORD is missing or shorter than 12 characters.');
  const safe = fn => () => { try { fn(); } catch (err) { console.error(err); } };
  safe(app.backup)();
  setInterval(safe(app.housekeeping), 600000);
  setInterval(safe(app.sweep), 60000);
  setInterval(safe(app.backup), DAY);
  app.server.listen(Number(e.PORT || 4041), () => console.log('BirakGez listening on ' + (e.PORT || 4041)));
  for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { app.server.close(); app.db.close(); process.exit(0); });
}
