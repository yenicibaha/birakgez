import { T, TERMS } from './i18n.js';

const main = document.getElementById('main'), store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};
let lang = store.get('lang', (navigator.language || 'tr').startsWith('tr') ? 0 : 1), cfg = {}, pos = null, dates = null, blobs = [], shown = [], drawing = 0, after = null, map = null;
const t = (k, v = {}) => Object.entries(v).reduce((s, [a, b]) => s.replaceAll(`{${a}}`, b), (T[k] || [k, k])[lang]);
const money = n => new Intl.NumberFormat(lang ? 'en' : 'tr').format(n) + ' TL';
const day = d => new Date(d + 'T12:00:00').toLocaleDateString(lang ? 'en-GB' : 'tr-TR', { day: 'numeric', month: 'short', weekday: 'short' });
const wd = d => new Date(Date.UTC(2026, 1, 1 + d)).toLocaleDateString(lang ? 'en-GB' : 'tr-TR', { weekday: 'short', timeZone: 'UTC' });
const addDays = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);

// Everything is built from text nodes, so user content can never become markup.
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(9).filter(x => x != null && x !== false));
  return e;
}
// ---------- the square: every place in a shop, every code letter and every photo is one ----------
const boxes = (text, cls = '') => h('div', { class: 'boxes ' + cls, role: 'img', 'aria-label': text }, [...text].map(c => h('span', { 'aria-hidden': 'true' }, c)));
function bagIcon(large) {
  const NS = 'http://www.w3.org/2000/svg', e = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
  e.setAttribute('viewBox', '0 0 48 48'); e.setAttribute('aria-hidden', 'true'); e.setAttribute('class', 'bag');
  p.setAttribute('d', large ? 'M17 12V4h14v8M10 12h28v30H10zM19 12v30M29 12v30M15 42v3M33 42v3' : 'M17 20v-7h14v7M6 20h36v20H6zM6 28h36'); e.append(p);
  return e;
}

const toast = m => { const e = document.getElementById('toast'); e.textContent = m; e.className = 'on'; clearTimeout(toast.t); toast.t = setTimeout(() => { e.className = ''; }, 2600); };
const errText = e => T['e_' + e.message] ? t('e_' + e.message) : t('e_other');
async function api(path, body, tok) {
  let r;
  try { r = await fetch('api/' + path, { method: body ? 'POST' : 'GET', headers: { ...(body && { 'Content-Type': 'application/json' }), ...(tok && { 'X-Booking': tok }) }, body: body && JSON.stringify(body) }); }
  catch { throw new Error('network'); }
  const v = await r.json().catch(() => ({ error: 'server' }));
  if (!r.ok) throw Object.assign(new Error(v.error), { status: r.status });
  return v;
}
async function shrink(file) {
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' }), k = Math.min(1, 1280 / Math.max(img.width, img.height)), c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); // re-encoding also drops GPS metadata
  let q = 0.75, u; do { u = c.toDataURL('image/jpeg', q); q -= 0.15; } while (u.length > 900000 && q > 0.1);
  return u;
}
const readPhotos = async input => { try { return await Promise.all((input.taken?.length ? input.taken : [...input.files]).slice(0, 4).map(shrink)); } catch { throw new Error('bad_photos'); } };

const field = (label, name, a = {}) => h('label', {}, label, a.area ? h('textarea', { name, ...a, area: null }) : h('input', { name, ...a }));
const num = (label, name, value, min, max, a = {}) => field(label, name, { type: 'number', inputmode: 'numeric', step: 1, value, min, max, required: true, ...a });
const check = (label, name, a = {}) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name, ...a }), h('span', {}, label));
// Camera tile. Phones return one picture per shot, so shots are collected on the input as `taken`.
function camera(label, required, most = 4) {
  const thumbs = h('div', { class: 'photos' }), cta = h('span', {}, t('takePhoto'));
  const input = h('input', { type: 'file', name: 'photos', accept: 'image/*', capture: 'environment', required, onchange: () => { input.taken = [...input.taken, ...input.files].slice(most === 1 ? -1 : 0).slice(0, most); show(); } });
  input.taken = [];
  const clear = h('button', { type: 'button', class: 'link', hidden: true, onclick: () => { input.taken = []; input.value = ''; show(); } }, t('clearPhotos'));
  const show = () => {
    const n = input.taken.length;
    thumbs.replaceChildren(...input.taken.map(f => { const u = URL.createObjectURL(f); shown.push(u); return h('img', { src: u, alt: t('photos'), width: 92, height: 92 }); }));
    input.required = !!required && !n; input.disabled = most > 1 && n >= most; clear.hidden = !n; cta.textContent = t(n ? 'retake' : 'takePhoto');
  };
  return h('div', { class: 'camera' }, h('div', { class: 'lbl' }, label), thumbs, h('label', { class: 'shoot' }, cta, input), clear);
}
const photoField = (label, required) => camera(label, required);
const photoFieldOne = (label, required) => camera(label, required, 1);
// E-mail plus the code sent to it. Empty while the server has no mailbox configured.
function emailProof() {
  if (!cfg.verify) return null;
  const mail = h('input', { name: 'email', type: 'email', required: true, maxlength: 100, autocomplete: 'email' }), note = h('p', { class: 'muted', role: 'status', hidden: true }, t('codeSent'));
  return [h('label', {}, t('email'), mail), h('div', { class: 'actions' }, action(t('codeSend'), async () => { note.hidden = true; await api('email/code', { email: mail.value, lang: lang ? 'en' : 'tr' }); note.hidden = false; })), note,
    field(t('mailCode'), 'code', { inputmode: 'numeric', required: true, pattern: '\\s*[0-9]{6}\\s*', maxlength: 8, autocomplete: 'one-time-code' })];
}
// Street map: sharp vector tiles from OpenFreeMap. Phones and browsers without WebGL get plain OpenStreetMap pictures.
const link = (url, name) => `<a href="${url}" target="_blank" rel="noopener">${name}</a>`, OSM = '&copy; ' + link('https://www.openstreetmap.org/copyright', 'OpenStreetMap');
async function streets(m) {
  try {
    if (!document.createElement('canvas').getContext('webgl2')) throw new Error('no WebGL');
    if (!L.maplibreGL) {
      window.maplibregl ??= await import('./maplibre-gl.mjs');
      await new Promise((ok, no) => document.head.append(h('script', { src: 'leaflet-maplibre-gl.js', onload: ok, onerror: no })));
    }
    if (m === map) L.maplibreGL({ style: new URL('map-dark.json', document.baseURI).href, attribution: link('https://openfreemap.org', 'OpenFreeMap') + ' &copy; ' + link('https://openmaptiles.org', 'OpenMapTiles') + ' ' + OSM }).addTo(m);
  } catch (e) {
    console.warn(e);
    if (m === map) L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: OSM }).addTo(m);
  }
}
const pill = s => h('span', { class: 'pill ' + s }, t('s_' + s));
function form(kids, label, submit) {
  const err = h('p', { class: 'err', role: 'alert' }), btn = h('button', { class: 'main' }, label);
  return h('form', { onsubmit: async ev => {
    ev.preventDefault(); btn.disabled = true; err.textContent = '';
    try { await submit(ev.target.elements); } catch (e) { err.textContent = errText(e); } finally { btn.disabled = false; }
  } }, kids, err, btn);
}
const action = (label, fn, cls = 'ghost') => h('button', { type: 'button', class: cls, onclick: async ev => {
  const b = ev.currentTarget; b.disabled = true;
  try { await fn(b); } catch (e) { toast(errText(e)); } finally { b.disabled = false; }
} }, label);
const details = rows => h('dl', {}, rows.filter(Boolean).map(([a, b]) => [h('dt', {}, a), h('dd', {}, b)]));

function photoRow(list, url, tok) {
  if (!list.length) return null;
  return h('div', { class: 'photos' }, list.map(p => {
    const label = `${t('photos')} ${p.stage}`, img = h('img', { alt: label, width: 92, height: 92 }), a = h('a', { target: '_blank', 'aria-label': label }, img);
    fetch(url(p.id), { headers: tok ? { 'X-Booking': tok } : {} }).then(r => r.ok ? r.blob() : Promise.reject()).then(b => { const u = URL.createObjectURL(b); blobs.push(u); img.src = u; a.href = u; }).catch(() => {});
    return a;
  }));
}
const bothPhotos = (b, url, tok) => h('div', { class: 'halves' }, [['customer', 'photoMine'], ['shop', 'photoShop']].map(([by, k]) => { const l = b.photos.filter(p => p.by === by && p.stage === 'in'); return h('div', {}, h('b', {}, t(k)), l.length ? photoRow(l, url, tok) : h('p', { class: 'muted' }, t(b.no_customer_photo && by === 'customer' ? 'noCustPhotoNote' : 'photoNone'))); }));
const otherPhotos = b => b.photos.filter(p => p.stage !== 'in');
const shopImage = s => s.has_photo && h('img', { class: 'shopimg', src: `api/shops/${s.id}/photo`, alt: s.name, loading: 'lazy' });
const bookingRows = b => [[t('status'), pill(b.status)], [t('dates'), b.start === b.end ? day(b.start) : `${day(b.start)} - ${day(b.end)}`], [t('bags'), t('bagsN', { s: b.small, l: b.large })], [t('fee'), money(b.price)],
  b.status === 'booked' && b.deposit > 0 && [t('depositShop'), money(b.deposit)], b.extra > 0 && [t('extra'), money(b.extra)], b.tag && [t('tagNo'), b.tag], b.deposit_taken > 0 && [t('depTaken'), money(b.deposit_taken)],
  b.status === 'returned' && b.deposit_taken > 0 && [t('depBack'), money(b.deposit_returned)], b.withhold_reason && [t('withheld'), b.withhold_reason], b.release_note && [t('released'), b.release_note]];
function claimCards(b, me, send) {
  return b.claims.map(c => h('div', { class: 'card' }, h('div', { class: 'row' }, h('h3', {}, t('by_' + c.by)), pill(c.status)), h('p', {}, `${t('k_' + c.kind)}, ${money(c.amount)}`), h('p', {}, c.text),
    c.response && h('p', {}, h('b', {}, t('reply') + ': '), c.response), c.decision && h('p', {}, h('b', {}, t('decision') + ': '), `${c.decision} (${money(c.decided)})`),
    me && c.by !== me && c.status === 'open' && !c.response && form([field(t('reply'), 'text', { area: true, required: true, maxlength: 1000 })], t('replyDo'), f => send('respond', { text: f.text.value }))));
}
const claimForm = (b, me, send) => (b.status === 'stored' || b.status === 'returned') && !b.claims.some(c => c.by === me) && h('details', { class: 'card' }, h('summary', {}, h('b', {}, t('damage'))), h('p', { class: 'muted' }, t('damageHint')),
  form([h('label', {}, t('kind'), h('select', { name: 'kind' }, ['damage', 'loss', 'deposit', 'other'].map(k => h('option', { value: k }, t('k_' + k))))), field(t('what'), 'text', { area: true, required: true, minlength: 10, maxlength: 1000 }), num(t('amount'), 'amount', 0, 0, 1000000), photoField(t('addPhotos'))],
    t('send'), async f => send('claim', { kind: f.kind.value, text: f.text.value, amount: +f.amount.value, photos: await readPhotos(f.photos) })));

// ---------- customer ----------
const km = (a, b) => { const r = Math.PI / 180, x = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2; return 12742 * Math.asin(Math.sqrt(x)); };
const locate = () => new Promise((ok, no) => navigator.geolocation ? navigator.geolocation.getCurrentPosition(p => ok({ lat: p.coords.latitude, lng: p.coords.longitude }), no, { timeout: 10000 }) : no());
const mapLink = s => 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(s.lat != null && s.lng != null ? `${s.lat},${s.lng}` : `${s.address}, ${s.district}`);
const shopMeta = s => [s.is_demo && h('div', { class: 'note bad' }, t('demo')), h('p', {}, `${s.address}, ${s.district}`),
  h('p', { class: 'muted' }, `${t('hours')}: ${s.open}-${s.close}`, s.closed_days.length ? `, ${t('closedOn')}: ${s.closed_days.map(wd).join(', ')}` : ''), s.note && h('p', { class: 'muted' }, s.note)];
function datePick(redraw) {
  const change = k => ev => { if (!ev.target.value) return; dates[k] = ev.target.value; if (dates.end < dates.start) dates.end = dates.start; redraw(); };
  return h('div', { class: 'grid' }, field(t('from'), 'start', { type: 'date', value: dates.start, min: cfg.today, max: addDays(cfg.today, 90), onchange: change('start') }),
    field(t('to'), 'end', { type: 'date', value: dates.end, min: dates.start, max: addDays(dates.start, 29), onchange: change('end') }));
}
// Why bags cannot be brought right now, or empty when they can.
function shut(s) {
  if (!s.free) return t('full');
  if (s.closed_days.includes(new Date(dates.start + 'T00:00:00Z').getUTCDay())) return t('shutDay');
  if (dates.start !== cfg.today) return '';
  const now = new Date().toLocaleTimeString('en-GB', { timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit' });
  return (s.open < s.close ? now >= s.open && now < s.close : now >= s.open || now < s.close) ? '' : t('shutNow');
}
const ISTANBUL = [41.015, 29.0];
async function home() {
  const shops = await api(`shops?start=${dates.start}&end=${dates.end}`);
  if (pos) { shops.forEach(s => { s.km = s.lat != null && s.lng != null ? km(pos, s) : Infinity; }); shops.sort((a, b) => a.km - b.km); }
  if (!pos && !home.asked) { home.asked = true; navigator.permissions?.query({ name: 'geolocation' }).then(async p => { if (p.state === 'granted') { pos = await locate(); if (document.getElementById('map')) draw(); } }).catch(() => {}); }
  const box = h('div', { id: 'map', role: 'region', 'aria-label': t('mapLabel') }), pins = new Map();
  let picked = null;
  const info = h('div', { class: 'chosen', 'aria-live': 'polite' });
  const tell = s => {
    const why = shut(s), far = s.km < 3 ? t('walk', { n: Math.ceil(s.km * 1300 / 80) }) : s.km < 1e4 ? s.km.toFixed(1) + ' km' : '';
    info.replaceChildren(h('div', { class: 'grow' }, h('h2', {}, s.name), h('p', {}, [s.district, far].filter(Boolean).join(', ')),
      h('p', {}, h('span', { class: why ? 'state off' : 'state' }, why || t('openNow')), ` ${s.open}-${s.close}`), s.is_demo && h('p', { class: 'demo' }, t('demo'))),
    h('div', { class: 'go' }, s.free > 0 && h('a', { class: 'btn main', href: '#/s/' + s.id }, t('reserve')), !s.is_demo && h('a', { class: 'btn ghost', href: mapLink(s), target: '_blank', rel: 'noopener' }, t('directions'))));
  };
  const pick = (s, move, scroll) => {
    if (!map || picked === s.id) return;
    picked = s.id; tell(s);
    for (const [id, m] of pins) { m.getElement()?.classList.toggle('on', id === s.id); m.setZIndexOffset(id === s.id ? 1000 : 0); }
    for (const c of list.children) { const on = c.id === 'shop' + s.id; c.classList.toggle('on', on); c.setAttribute('aria-pressed', on); }
    if (move && pins.has(s.id)) map.panInside([s.lat, s.lng], { paddingTopLeft: [side() + 60, over() + 70], paddingBottomRight: [60, under() + 30] });
    if (scroll) document.getElementById('shop' + s.id).scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest', inline: 'center' });
  };
  const list = h('div', { class: 'tiles' }, shops.map((s, i) => h('button', { type: 'button', class: 'tile', id: 'shop' + s.id, 'aria-label': `${s.name}, ${money(s.price_small)}/${t('perDay')}`, onclick: () => pick(s, true, true) },
    h('span', {}, pos && !i && s.km < 1e4 ? t('nearest') : s.district), h('b', {}, String(s.price_small)), h('span', {}, `TL/${t('perDay')}`))));
  const wide = () => innerWidth >= 900, over = () => wide() ? 0 : document.querySelector('.search').offsetHeight, under = () => wide() ? 0 : document.querySelector('.sheet').offsetHeight, side = () => wide() ? 420 : 0;
  after = () => {
    map = L.map(box, { zoomControl: false, attributionControl: false, fadeAnimation: false }).setView(pos ? [pos.lat, pos.lng] : ISTANBUL, pos ? 14 : 12);
    L.control.attribution({ position: 'bottomleft', prefix: false }).addTo(map);
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    streets(map);
    if (pos) L.marker([pos.lat, pos.lng], { interactive: false, keyboard: false, icon: L.divIcon({ className: 'me', iconSize: [22, 22] }) }).addTo(map);
    const pts = shops.filter(s => s.lat != null && s.lng != null);
    for (const s of pts) pins.set(s.id, L.marker([s.lat, s.lng], { title: s.name, alt: s.name, icon: L.divIcon({ className: 'pin', iconSize: [56, 56], iconAnchor: [28, 62], html: h('span', { class: s.free ? '' : 'full' }, h('b', {}, String(s.price_small)), 'TL') }) }).addTo(map).on('click', () => pick(s, true, true)));
    const show = [...pts.slice(0, pos ? 3 : 50).map(s => [s.lat, s.lng]), ...(pos ? [[pos.lat, pos.lng]] : [])];
    if (shops.length) pick(shops[0], false);
    box.style.setProperty('--sheet', under() + 'px');
    if (show.length) map.fitBounds(show, { paddingTopLeft: [side() + 50, over() + 80], paddingBottomRight: [50, under() + 30], maxZoom: 15, animate: false });
  };
  return h('div', { class: 'explore' }, box,
    h('section', { class: 'search' }, h('h1', {}, t('title')), h('p', { class: 'lead' }, t('lead')), h('div', { class: 'when' }, datePick(draw),
      action(t('near'), async () => { try { pos = await locate(); } catch { return toast(t('locFail')); } draw(); }, 'near'))),
    h('section', { class: 'sheet' }, shops.length ? [list, info] : h('p', {}, t('noShops'))));
}
async function shopPage(id) {
  const s = (await api(`shops?start=${dates.start}&end=${dates.end}`)).find(x => x.id === +id);
  if (!s) throw new Error('not_found');
  const total = h('p', { class: 'price huge' }), days = Math.round((Date.parse(dates.end) - Date.parse(dates.start)) / 864e5) + 1, max = Math.min(10, s.free);
  const stepper = (key, large, start) => {
    const input = h('input', { type: 'hidden', name: key, value: start }), n = h('output', {}, String(start)), box = h('div', { class: 'pickbox' + (start ? ' on' : '') }, bagIcon(large), n);
    const add = d => () => { const v = +input.value + d, all = +f.elements.small.value + +f.elements.large.value + d; if (v < 0 || all < 1 || all > max) return; input.value = v; n.textContent = v; box.classList.toggle('on', v > 0); sum(); };
    return h('div', { class: 'stepper' }, box, h('div', { class: 'count' }, h('button', { type: 'button', class: 'ghost', 'aria-label': `${t(key)}: ${t('less')}`, onclick: add(-1) }, '−'), h('button', { type: 'button', class: 'ghost', 'aria-label': `${t(key)}: ${t('more')}`, onclick: add(1) }, '+')),
      h('h3', {}, t(key)), h('p', { class: 'muted' }, t(key + 'Hint')), h('p', {}, h('b', {}, `${money(large ? s.price_large : s.price_small)}/${t('perDay')}`)), input);
  };
  const f = form([h('div', { class: 'grid' }, stepper('small', false, 1), stepper('large', true, 0)),
    field(t('name'), 'name', { required: true, minlength: 2, maxlength: 60, autocomplete: 'name' }), field(t('phone'), 'phone', { type: 'tel', required: true, autocomplete: 'tel', placeholder: '+90 5xx xxx xx xx' }), emailProof(), num(t('declared'), 'declared', '', 0, 1000000, { required: false }),
    check(t('consent'), 'consent', { required: true }), h('p', {}, h('a', { href: '#/bilgi', target: '_blank' }, t('readTerms'))), h('div', { class: 'card' }, h('span', { class: 'muted' }, t('total')), total)],
  t('reserve'), async e => {
    const r = await api('bookings', { shop: s.id, start: dates.start, end: dates.end, small: +e.small.value, large: +e.large.value, name: e.name.value, phone: e.phone.value, email: e.email?.value, code: e.code?.value, declared: +e.declared.value || 0, consent: e.consent.checked });
    store.set('mine', [{ token: r.token, code: r.code, shop: s.name, start: dates.start }, ...store.get('mine', [])].slice(0, 20));
    location.hash = '#/r/' + r.token;
  });
  function sum() { total.textContent = money((f.elements.small.value * s.price_small + f.elements.large.value * s.price_large) * days) + (s.deposit ? ` + ${money(s.deposit)} ${t('refundable')}` : ''); }
  sum();
  return [shopImage(s), h('h1', {}, s.name), shopMeta(s), datePick(draw), s.free ? f : h('div', { class: 'note bad' }, t('full')), h('p', {}, h('a', { href: '#/' }, t('back')))];
}
async function bookingPage(tok) {
  const b = await api('booking', null, tok);
  const send = async (p, body) => { await api('booking/' + p, body, tok); draw(); };
  return [b.shop.is_demo && h('div', { class: 'note bad' }, t('demo')),
    (b.status === 'booked' || b.status === 'stored') && h('section', { class: 'pass' }, h('h1', {}, t('showCode')), boxes(b.code), b.pin && [h('h2', {}, t('pin')), boxes(b.pin, 'secret')], h('p', {}, t(b.pin ? 'pinHint' : 'pinLater'))),
    h('div', { class: 'card' }, h('h3', {}, b.shop.name), h('p', {}, `${b.shop.address}, ${b.shop.district}`), h('p', { class: 'muted' }, `${t('hours')}: ${b.shop.open}-${b.shop.close}`), details(bookingRows(b)), b.status !== 'booked' && bothPhotos(b, id => 'api/booking/photo/' + id, tok), photoRow(otherPhotos(b), id => 'api/booking/photo/' + id, tok),
      h('div', { class: 'actions' }, !b.shop.is_demo && [h('a', { class: 'btn', href: mapLink(b.shop), target: '_blank', rel: 'noopener' }, t('directions')), h('a', { class: 'btn ghost', href: 'tel:' + b.shop.phone }, b.shop.phone)],
        action(t('copy'), async () => { await navigator.clipboard.writeText(location.href); toast(t('copied')); }), b.status === 'booked' && action(t('cancel'), () => confirm(t('sure')) && send('cancel', {})), b.erasable && action(t('eraseMine'), async () => { if (!confirm(t('sure'))) return; await api('booking/erase', {}, tok); store.set('mine', store.get('mine', []).filter(x => x.token !== tok)); toast(t('erased')); location.hash = '#/r'; }))),
    b.status === 'booked' && h('div', { class: 'card' }, h('h3', {}, t('myPhoto')), h('p', { class: 'muted' }, t('myPhotoHint')), photoRow(b.photos, id => 'api/booking/photo/' + id, tok), b.photos.length < 4 && form([camera(t('addPhotos'), true, 4 - b.photos.length)], t('myPhotoSave'), async e => send('photos', { photos: await readPhotos(e.photos) }))),
    h('p', { class: 'muted' }, t('saveLink')), claimCards(b, 'customer', send), claimForm(b, 'customer', send)];
}
const mine = () => { const m = store.get('mine', []); return [h('h1', {}, t('my')), m.length ? m.map(b => h('a', { class: 'job', href: '#/r/' + b.token }, h('span', { class: 'jobcode' }, b.code), h('span', { class: 'grow' }, h('b', {}, b.shop), h('span', { class: 'muted' }, day(b.start))))) : h('div', { class: 'empty' }, bagIcon(true), h('p', {}, t('noBookings')), h('a', { class: 'btn', href: '#/' }, t('title')))]; };
const infoPage = () => [h('h1', {}, t('info')), TERMS[lang].map(([a, b]) => [h('h2', {}, a), h('p', {}, b.replace('{n}', cfg.retention))]), h('h2', {}, lang ? 'Operator' : 'Sorumlu'), h('p', {}, cfg.operator ? `${cfg.operator}, ${cfg.contact}` : lang ? 'Not set yet. This is a test version; please do not enter real personal data.' : 'Henüz tanımlanmadı. Bu bir deneme sürümüdür; lütfen gerçek kişisel bilgi girme.')];

// ---------- shop ----------
function shopForm(s, label, submit, extra = [], tail = []) {
  let loc = { lat: s.lat ?? null, lng: s.lng ?? null };
  return form([extra, field(t('shopName'), 'name', { value: s.name || '', required: true, maxlength: 60 }), field(t('owner'), 'owner', { value: s.owner || '', required: true, maxlength: 60 }), field(t('district'), 'district', { value: s.district || '', required: true, maxlength: 40 }), field(t('address'), 'address', { value: s.address || '', required: true, minlength: 5, maxlength: 200 }),
    h('div', { class: 'actions' }, action(loc.lat != null ? t('locOk') : t('useLoc'), async b => { try { loc = await locate(); b.textContent = t('locOk'); } catch { toast(t('locFail')); } })),
    h('div', { class: 'grid' }, field(t('open'), 'open', { type: 'time', value: s.open || '09:00', required: true }), field(t('close'), 'close', { type: 'time', value: s.close || '20:00', required: true })),
    h('div', { class: 'lbl' }, t('closedDays'), h('div', { class: 'days' }, [1, 2, 3, 4, 5, 6, 0].map(d => check(wd(d), 'cd' + d, { checked: !!s.closed_days?.includes(d) })))),
    h('div', { class: 'grid wide' }, num(t('priceS'), 'price_small', s.price_small ?? '', 1, 10000), num(t('priceL'), 'price_large', s.price_large ?? '', 1, 10000), num(t('capacity'), 'capacity', s.capacity ?? '', 1, 500), num(t('depositSet'), 'deposit', s.deposit ?? 0, 0, 20000)),
    field(t('shopNote'), 'note', { value: s.note || '', maxlength: 200 }), shopImage(s), photoFieldOne(t(s.id ? 'shopPhotoNew' : 'shopPhoto'), !s.id), tail], label,
  async e => submit({ photos: (await readPhotos(e.photos)).slice(0, 1), ...Object.fromEntries(['name', 'owner', 'district', 'address', 'open', 'close', 'note'].map(k => [k, e[k].value])), ...Object.fromEntries(['price_small', 'price_large', 'capacity', 'deposit'].map(k => [k, +e[k].value])), ...loc, closed_days: [0, 1, 2, 3, 4, 5, 6].filter(d => e['cd' + d].checked) }, e));
}
const loginForm = isAdmin => form([!isAdmin && field(t('shopPhone'), 'phone', { type: 'tel', required: true, autocomplete: 'username' }), field(t('passwordLogin'), 'password', { type: 'password', required: true, autocomplete: 'current-password' }), !isAdmin && h('p', { class: 'muted' }, t('forgot'))],
  t('login'), async e => { await api('login', { admin: isAdmin, phone: e.phone?.value, password: e.password.value }); draw(); });
const logout = () => action(t('logout'), async () => { await api('logout', {}); draw(); });
async function shopHome() {
  let d;
  try { d = await api('shop'); } catch (e) {
    if (e.status !== 401) throw e;
    return [h('h1', {}, t('shopTitle')), h('p', {}, t('shopLead', { n: cfg.commission })), h('div', { class: 'card' }, h('h3', {}, t('login')), loginForm(false)),
      h('details', { class: 'card' }, h('summary', {}, h('b', {}, t('register'))), shopForm({}, t('register'), async (v, e) => { await api('shop/register', { ...v, phone: e.phone.value, email: e.email?.value, code: e.code?.value, password: e.password.value, consent: e.consent.checked }); draw(); },
        [field(t('shopPhone'), 'phone', { type: 'tel', required: true, autocomplete: 'username', placeholder: '05xx xxx xx xx' }), emailProof(), field(t('password'), 'password', { type: 'password', required: true, minlength: 8, autocomplete: 'new-password' })], [check(t('shopConsent'), 'consent', { required: true }), h('p', {}, h('a', { href: '#/bilgi', target: '_blank' }, t('readTerms')))]))];
  }
  const inside = d.bookings.filter(b => b.status === 'stored'), waiting = d.bookings.filter(b => b.status === 'booked'), bags = l => l.reduce((n, b) => n + b.small + b.large, 0);
  const list = (title, rows) => [h('h2', {}, `${title} (${rows.length})`), rows.length ? rows.map(b => h('a', { class: 'job', href: '#/esnaf/' + b.code }, h('span', { class: 'jobcode' }, b.code), h('span', { class: 'grow' }, h('b', {}, b.name), h('span', { class: 'muted' }, `${t('bagsN', { s: b.small, l: b.large })} · ${day(b.status === 'stored' ? b.end : b.start)}`)),
    b.claims.some(c => c.status === 'open') ? h('span', { class: 'pill rejected' }, t('damage')) : b.status === 'stored' && b.extra > 0 ? h('span', { class: 'pill rejected' }, t('late', { n: b.extra })) : pill(b.status))) : h('p', { class: 'muted' }, t('none'))];
  // Six boxes drawn over one ordinary input, so pasting and screen readers keep working.
  const cells = Array.from({ length: 6 }, () => h('span')), code = h('input', { name: 'code', required: true, minlength: 6, maxlength: 6, pattern: '[A-Za-z0-9]{6}', autocapitalize: 'characters', autocomplete: 'off', spellcheck: 'false', 'aria-label': t('enterCode'), oninput: () => cells.forEach((x, i) => { x.textContent = (code.value[i] || '').toUpperCase(); }) });
  // The back room as a grid: one square per bag space. Filled squares open their booking.
  const spots = (rows, cls) => rows.flatMap(b => Array.from({ length: b.small + b.large }, (_, i) => h('a', { class: 'spot ' + cls + (b.extra > 0 ? ' late' : ''), href: '#/esnaf/' + b.code, 'aria-label': `${b.code}, ${b.name}`, tabindex: i ? -1 : null }, bagIcon(i >= b.small), b.code)));
  const taken = [...spots(inside, 'in'), ...spots(waiting.filter(b => b.start <= cfg.today), 'due')], free = Math.max(0, d.shop.capacity - taken.length), drawn = Math.min(free, Math.max(5, 20 - taken.length));
  return [h('div', { class: 'row' }, h('h1', {}, d.shop.name), pill(d.shop.status)), d.shop.status === 'pending' && h('div', { class: 'note' }, t('pendingNote')), d.shop.status === 'suspended' && h('div', { class: 'note bad' }, t('suspendedNote')),
    form([h('h3', {}, t('enterCode')), h('div', { class: 'cells' }, cells, code)], t('openCode'), async e => { const v = e.code.value.trim().toUpperCase(); await api('shop/booking/' + encodeURIComponent(v)); location.hash = '#/esnaf/' + v; }),
    h('div', { class: 'row roomhead' }, h('h2', {}, t('room')), h('b', {}, `${bags(inside)}/${d.shop.capacity}`)),
    h('div', { class: 'room' }, taken, Array.from({ length: drawn }, (_, i) => h('span', { class: 'spot', 'aria-hidden': 'true' }, i === drawn - 1 && free > drawn ? t('freeN', { n: free - drawn + 1 }) : ''))),
    h('p', { class: 'legend' }, h('span', { class: 'key in' }), t('full1'), h('span', { class: 'key due' }), t('due1'), h('span', { class: 'key' }), t('free1')),
    list(t('inside'), inside),
    list(t('waiting'), waiting), h('div', { class: 'card' }, h('span', { class: 'muted' }, t('monthShort')), h('p', { class: 'price huge' }, money(d.month.total)), h('p', {}, t('monthLine', { c: d.month.count, t: money(d.month.total), k: money(d.month.commission) }))), list(t('past'), d.bookings.filter(b => !['stored', 'booked'].includes(b.status))),
    h('details', { class: 'card' }, h('summary', {}, h('b', {}, t('settings'))), shopForm(d.shop, t('save'), async v => { await api('shop', v); toast(t('saved')); draw(); })),
    h('details', { class: 'card' }, h('summary', {}, h('b', {}, t('passChange'))), form([field(t('passNow'), 'current', { type: 'password', required: true, autocomplete: 'current-password' }), field(t('passNew'), 'password', { type: 'password', required: true, minlength: 8, autocomplete: 'new-password' })], t('save'), async e => { await api('shop/password', { current: e.current.value, password: e.password.value }); toast(t('saved')); draw(); })),
    h('details', { class: 'card' }, h('summary', {}, h('b', {}, t('delAccount'))), h('p', {}, t('delAccountHint')), form([field(t('passNow'), 'password', { type: 'password', required: true, autocomplete: 'current-password' })], t('delAccount'), async e => { if (!confirm(t('sure'))) return; await api('shop/delete', { password: e.password.value }); draw(true); })), h('div', { class: 'actions' }, logout())];
}
async function shopBooking(code) {
  const url = 'shop/booking/' + encodeURIComponent(code), b = await api(url), send = async (p, body) => { await api(`${url}/${p}`, body); draw(); };
  return [h('p', {}, h('a', { href: '#/esnaf' }, t('back'))), h('h1', {}, b.code), h('div', { class: 'card' }, details([[t('customer'), b.name], [t('shopPhone'), h('a', { href: 'tel:' + b.phone }, b.phone)], ...bookingRows(b), b.declared > 0 && [t('value'), money(b.declared)]]), bothPhotos(b, id => `api/${url}/photo/${id}`), photoRow(otherPhotos(b), id => `api/${url}/photo/${id}`)),
    b.status === 'booked' && h('div', { class: 'card' }, h('h3', {}, t('checkin')), form([photoField(t('bagPhotos'), true), field(t('tagNo'), 'tag', { required: true, maxlength: 40, placeholder: t('tagHint') }), b.deposit > 0 && num(t('depNow', { n: b.deposit }), 'deposit', b.deposit, 0, b.deposit), check(t('paid', { n: money(b.price) }), 'paid', { required: true }), !b.photos.length && check(t('noCustPhoto'), 'nophoto')],
      t('checkinDo'), async e => send('in', { tag: e.tag.value, deposit: +(e.deposit?.value || 0), paid: e.paid.checked, no_customer_photo: !!e.nophoto?.checked, photos: await readPhotos(e.photos) })), h('div', { class: 'actions' }, action(t('reject'), () => confirm(t('sure')) && send('reject', {})))),
    b.status === 'stored' && h('div', { class: 'card' }, h('h3', {}, t('checkout')), form([field(t('pinAsk'), 'pin', { inputmode: 'numeric', maxlength: 4, pattern: '[0-9]{4}', autocomplete: 'off' }), h('details', {}, h('summary', {}, t('noPin')), field(t('noPinWhy'), 'release', { maxlength: 300 })),
      b.extra > 0 && num(t('extraNow', { n: b.extra }), 'extra', b.extra, 0, b.extra), b.deposit_taken > 0 && [num(t('depReturn', { n: b.deposit_taken }), 'back', b.deposit_taken, 0, b.deposit_taken), field(t('why'), 'reason', { maxlength: 300 })], photoField(t('outPhotos'))],
    t('checkoutDo'), async e => send('out', { pin: e.pin.value, release_note: e.release.value, extra: +(e.extra?.value || 0), deposit_returned: +(e.back?.value || 0), reason: e.reason?.value || '', photos: await readPhotos(e.photos) }))),
    claimCards(b, 'shop', send), claimForm(b, 'shop', send)];
}

// ---------- admin ----------
async function adminPage() {
  let d;
  try { d = await api('admin'); } catch (e) { if (e.status !== 401) throw e; return [h('h1', {}, t('admin')), h('div', { class: 'card' }, loginForm(true))]; }
  const claims = d.claims.flatMap(b => b.claims.map(c => ({ b, c })));
  const urgent = s => s.status === 'pending' || s.review, wait = d.shops.filter(urgent), others = d.shops.filter(s => !urgent(s));
  const shopCard = s => { const com = num(t('commission'), 'com', s.commission, 0, 100), set = status => async () => { await api('admin/shop/' + s.id, { status, commission: +com.querySelector('input').value }); toast(t('saved')); draw(); };
    return h('div', { class: 'card' }, shopImage(s), h('div', { class: 'row' }, h('h3', {}, s.name), pill(s.status)), s.review && h('p', { class: 'note bad' }, t('changed')), s.lat == null && h('p', { class: 'note bad' }, t('noPlace')), h('p', {}, [s.owner, s.phone, s.email].filter(Boolean).join(', ')), shopMeta(s), h('p', {}, `${money(s.price_small)} / ${money(s.price_large)}, ${t('depositShop')} ${money(s.deposit)}, ${s.capacity}`), com,
      h('div', { class: 'actions' }, action(s.status === 'active' && !s.review ? t('save') : t('approve'), set('active'), ''), s.status !== 'suspended' && action(t('suspend'), set('suspended')), action(t('reset'), async () => { if (confirm(t('sure'))) prompt(t('newPass'), (await api(`admin/shop/${s.id}/password`, {})).password); }))); };
  return [h('div', { class: 'row' }, h('h1', {}, t('admin')), logout()), wait.length > 0 && [h('h2', {}, `${t('toApprove')} (${wait.length})`), wait.map(shopCard)], h('h2', {}, t('claims')), claims.length ? claims.map(({ b, c }) => h('div', { class: 'card' }, h('p', {}, h('b', {}, b.code), ` · ${b.shop.name} (${b.shop.phone}) · ${b.name} (${[b.phone, b.email].filter(Boolean).join(', ')})`), details(bookingRows(b)), claimCards({ claims: [c] }), bothPhotos(b, id => 'api/admin/photo/' + id), photoRow(otherPhotos(b), id => 'api/admin/photo/' + id),
    c.status === 'open' && (() => { const go = status => async e => { await api('admin/claim/' + c.id, { status, decision: e.decision.value, amount: status === 'rejected' ? 0 : +e.amount.value }); draw(); };
      const f = form([field(t('decision'), 'decision', { area: true, required: true, minlength: 5, maxlength: 1000 }), num(t('decided'), 'amount', c.amount, 0, 1000000)], t('accept'), go('resolved')); f.append(h('div', { class: 'actions' }, action(t('deny'), () => f.reportValidity() && go('rejected')(f.elements)))); return f; })())) : h('p', { class: 'muted' }, t('none')),
  h('h2', {}, `${t('archive')} (${d.archive.length})`), d.archive.length ? d.archive.map(b => { let open = false; return h('details', { class: 'card', ontoggle: ev => { if (open) return; open = true; ev.target.append(h('div', {}, bothPhotos(b, id => 'api/admin/photo/' + id), photoRow(otherPhotos(b), id => 'api/admin/photo/' + id))); } }, h('summary', {}, h('b', {}, b.code), ` · ${b.shop.name} · ${b.name} · ${new Date(b.in_at).toLocaleString(lang ? 'en-GB' : 'tr-TR', { dateStyle: 'medium', timeStyle: 'short' })}`)); }) : h('p', { class: 'muted' }, t('none')),
  h('h2', {}, t('shops')), others.map(shopCard),
  h('h2', {}, t('report')), d.report.length ? h('div', { class: 'scroll' }, h('table', {}, h('tr', {}, ['mon', 'shop', 'count', 'revenue', 'due'].map(k => h('th', {}, t(k)))), d.report.map(r => h('tr', {}, [r.month, r.name, r.count, money(r.total), money(r.due)].map(v => h('td', {}, String(v))))))) : h('p', { class: 'muted' }, t('none'))];
}

// ---------- router ----------
// The map page fills the screen below the demo notice, whose height depends on language and width.
const barSize = new ResizeObserver(([e]) => document.body.style.setProperty('--bar', e.target.offsetHeight + 'px'));
async function draw(scroll) {
  const me = ++drawing, [, a, b] = location.hash.split('/');
  document.documentElement.lang = lang ? 'en' : 'tr';
  document.getElementById('nav').replaceChildren(h('a', { href: '#/r' }, t('my')), h('a', { href: '#/esnaf' }, t('forShops')), h('button', { type: 'button', 'aria-label': lang ? 'Türkçe' : 'English', onclick: () => { lang = lang ? 0 : 1; store.set('lang', lang); draw(); } }, lang ? 'TR' : 'EN'));
  document.getElementById('foot').replaceChildren(h('a', { href: '#/bilgi' }, t('info')), h('a', { href: '#/yonetim' }, t('admin')));
  let v;
  after = null;
  try {
    if (!cfg.today) { cfg = await api('config'); dates = { start: cfg.today, end: cfg.today }; }
    if (cfg.portfolio) { const bar = document.getElementById('demobar'); bar.textContent = t('portfolio'); bar.hidden = false; barSize.observe(bar); }
    v = await (a === 's' ? shopPage(b) : a === 'r' ? (b ? bookingPage(b) : mine()) : a === 'esnaf' ? (b ? shopBooking(b) : shopHome()) : a === 'yonetim' ? adminPage() : a === 'bilgi' ? infoPage() : home());
  } catch (e) { v = [h('div', { class: 'card empty' }, h('p', {}, errText(e)), h('a', { class: 'btn', href: '#/' }, t('back')))]; }
  if (me !== drawing) return; // a newer navigation already won
  shown.splice(0).forEach(u => URL.revokeObjectURL(u)); shown = blobs.splice(0);
  map?.remove(); map = null;
  main.replaceChildren(...[v].flat(9).filter(Boolean));
  document.body.classList.toggle('mapmode', !!after);
  after?.();
  if (scroll === true) { scrollTo(0, 0); main.focus({ preventScroll: true }); }
}
addEventListener('hashchange', () => draw(true));
draw();
