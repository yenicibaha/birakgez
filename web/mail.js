// E-mail checks and a minimal SMTP client (implicit TLS, port 465), so no npm package is needed.
import tls from 'node:tls';
import { readFileSync } from 'node:fs';
import { resolveMx } from 'node:dns/promises';

// Public list (CC0): github.com/disposable-email-domains/disposable-email-domains. Refresh with ops/update-disposable.sh.
const LIST = new Set(readFileSync(new URL('./disposable.txt', import.meta.url), 'utf8').split('\n').filter(Boolean));
export const isDisposable = host => { const p = host.toLowerCase().split('.'); return p.some((_, i) => i < p.length - 1 && LIST.has(p.slice(i).join('.'))); };

export function parseEmail(v) {
  const e = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return e.length <= 100 && /^[a-z0-9_%+'-]+(\.[a-z0-9_%+'-]+)*@([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(e) ? e : null;
}
// One mailbox, one key: "+tag" aliases (and dots at Gmail) reach the same person.
export function mailbox(e) {
  let [name, host] = e.split('@');
  name = name.split('+')[0];
  if (host === 'gmail.com' || host === 'googlemail.com') { name = name.replaceAll('.', ''); host = 'gmail.com'; }
  return name + '@' + host;
}
// Returns null when fine, otherwise the error code. New throwaway domains often share a mail server with a listed one.
export async function rejectEmail(e, mx = resolveMx) {
  const host = e.split('@')[1];
  if (isDisposable(host)) return 'temp_email';
  let list;
  try { list = await mx(host); } catch (x) { return ['ENOTFOUND', 'ENODATA'].includes(x.code) ? 'bad_email' : null; } // a DNS outage must not lock people out
  if (!list.some(m => m.exchange)) return 'bad_email';
  return list.some(m => isDisposable(m.exchange)) ? 'temp_email' : null;
}

export function smtp({ host, port = 465, user, pass, from = user, connect = () => tls.connect({ host, port, servername: host }) }) {
  const b64 = s => Buffer.from(s).toString('base64');
  return ({ to, subject, text }) => new Promise((ok, no) => {
    const sock = connect(), steps = [
      [220, 'EHLO birakgez'], [250, 'AUTH PLAIN ' + b64(`\0${user}\0${pass}`)], [235, `MAIL FROM:<${from}>`], [250, `RCPT TO:<${to}>`], [250, 'DATA'],
      [354, [`From: =?utf-8?B?${b64('BırakGez')}?= <${from}>`, `To: <${to}>`, `Subject: =?utf-8?B?${b64(subject)}?=`, `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
        `Message-ID: <${crypto.randomUUID()}@${from.split('@')[1]}>`, 'Auto-Submitted: auto-generated', 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64(text).replace(/.{76}/g, '$&\r\n'), '.'].join('\r\n')],
      [250, 'QUIT']];
    let buf = '', i = 0;
    const fail = why => { sock.destroy(); no(new Error('SMTP: ' + why)); };
    sock.setEncoding('utf8'); sock.setTimeout(15000, () => fail('timeout')); sock.on('error', e => fail(e.message)); sock.on('close', () => fail('closed'));
    sock.on('data', d => {
      buf += d;
      for (let n; (n = buf.indexOf('\n')) >= 0;) {
        const line = buf.slice(0, n).trim(); buf = buf.slice(n + 1);
        if (line[3] === '-' || i >= steps.length) continue;
        const [want, send] = steps[i++];
        if (!line.startsWith(want)) return fail(`step ${i}: ${line.slice(0, 120)}`);
        sock.write(send + '\r\n');
        if (i === steps.length) { ok(); sock.end(); }
      }
    });
  });
}
