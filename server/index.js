import express from 'express';
import { writeFileSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomInt } from 'node:crypto';
import { all, get, run, tx, setting, DATA_DIR } from './db.js';
import { seed } from './seed.js';
import * as A from './auth.js';
import * as T from './transit.js';
import { oauth, providers } from './oauth.js';

seed();
const { Oops } = T, PROD = process.env.NODE_ENV === 'production';
const dist = resolve(dirname(fileURLToPath(import.meta.url)), '../dist');
export const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || 1);
app.use((req, res, next) => { res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'strict-origin-when-cross-origin' }); next(); });
const api = express.Router();
api.use(express.json({ limit: '100kb' }));
api.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  // Other sites cannot send this header without a CORS preflight, which is never granted.
  if (req.method !== 'GET' && req.get('X-BDBus') !== '1') throw new Oops(403, 'Bad request origin');
  req.user = A.currentUser(req); req.body ??= {}; next();
});
const need = (...roles) => (req, res, next) => {
  if (!req.user) throw new Oops(401, 'Please log in first');
  if (roles.length && !roles.includes(req.user.role)) throw new Oops(403, 'You cannot do that with this account');
  next();
};
const rider = need('guest', 'passenger'), member = need('passenger', 'driver', 'admin'), driver = need('driver'), admin = need('admin');
const text = (v, max, label, min = 1) => { const s = typeof v === 'string' ? v.trim() : ''; if (s.length < min || s.length > max) throw new Oops(400, `${label} is ${s.length > max ? 'too long' : 'required'}`); return s; };
const int = (v, lo, hi, label) => { const n = Number(v); if (v === '' || v == null || !Number.isInteger(n) || n < lo || n > hi) throw new Oops(400, `${label} must be a whole number from ${lo} to ${hi}`); return n; };
const id = (v) => Number(v) || 0;
const slow = (key, max, ms) => { if (A.limited(key, max, ms)) throw new Oops(429, 'Too many tries. Please wait a few minutes.'); };
const me = (u) => u && { id: u.id, role: u.role, type: u.type, name: u.name, phone: u.phone, email: u.email, studentId: u.student_id, university: u.university, avatar: u.avatar, hasPassword: !!u.pass_hash };

// ---------- account
function signIn(req, res, user, remember) {
  if (req.user?.role === 'guest' && user.role === 'passenger') tx(() => { for (const t of ['tickets', 'payments', 'messages', 'notifications']) run(`UPDATE ${t} SET user_id=? WHERE user_id=?`, user.id, req.user.id); });
  A.logout(req, res); A.login(res, user.id, remember);
}
api.get('/me', (req, res) => res.json({ user: me(req.user) || null, providers: providers(), unread: req.user ? get('SELECT COUNT(*) n FROM notifications WHERE user_id=? AND seen=0', req.user.id).n : 0 }));
api.post('/login', (req, res) => {
  const who = String(req.body.who ?? ''), key = A.normPhone(who) || A.normEmail(who);
  slow('login:' + req.ip, 40, 6e5); slow('login:' + key, 10, 6e5);
  const u = key && get("SELECT * FROM users WHERE (phone=? OR email=?) AND role<>'guest'", key, key);
  if (!A.checkPassword(req.body.password ?? '', u?.pass_hash)) throw new Oops(401, 'Wrong number, email or password');
  signIn(req, res, u, !!req.body.remember); res.json({ user: me(u) });
});
api.post('/guest', (req, res) => {
  slow('guest:' + req.ip, 30, 36e5);
  const u = run("INSERT INTO users(role,name,created) VALUES('guest','Guest',?)", Date.now()).lastInsertRowid;
  A.logout(req, res); A.login(res, u, true); res.json({ user: me(get('SELECT * FROM users WHERE id=?', u)) });
});
api.post('/signup', (req, res) => {
  slow('signup:' + req.ip, 20, 36e5);
  const b = req.body, type = b.type === 'student' ? 'student' : 'general', name = text(b.name, 80, 'Name'), phone = A.normPhone(b.phone);
  if (!phone) throw new Oops(400, 'Enter a Bangladeshi mobile number, like 01712345678');
  const sid = type === 'student' ? text(b.studentId, 40, 'ID number') : null, uni = type === 'student' ? text(b.university, 120, 'University name') : null;
  const bad = A.passwordProblem(b.password); if (bad) throw new Oops(400, bad);
  if (get('SELECT 1 FROM users WHERE phone=?', phone)) throw new Oops(409, 'This number already has an account. Try logging in.');
  if (sid && get('SELECT 1 FROM users WHERE student_id=? AND university=? COLLATE NOCASE', sid, uni)) throw new Oops(409, 'This student ID is already registered');
  const u = run('INSERT INTO users(type,name,phone,student_id,university,pass_hash,created) VALUES(?,?,?,?,?,?,?)', type, name, phone, sid, uni, A.hashPassword(b.password), Date.now()).lastInsertRowid;
  const user = get('SELECT * FROM users WHERE id=?', u); signIn(req, res, user, true); res.json({ user: me(user) });
});
api.post('/logout', (req, res) => { A.logout(req, res); res.json({}); });
// No SMS or email provider is connected yet: the code goes to the server log. Replace this function to send it.
const sendCode = (user, code) => console.log(`[password reset] code for ${user.phone || user.email}: ${code}`);
api.post('/forgot', (req, res) => {
  const key = A.normPhone(req.body.who) || A.normEmail(req.body.who); if (!key) throw new Oops(400, 'Enter your mobile number or email');
  slow('forgot:' + req.ip, 10, 36e5); slow('forgot:' + key, 4, 36e5);
  const u = get("SELECT * FROM users WHERE (phone=? OR email=?) AND role<>'guest'", key, key);
  if (u) { const code = String(randomInt(100000, 1000000)); run('INSERT OR REPLACE INTO resets VALUES(?,?,?,0)', u.id, A.sha(code), Date.now() + 9e5); sendCode(u, code); }
  res.json({});
});
api.post('/forgot/confirm', (req, res) => {
  const key = A.normPhone(req.body.who) || A.normEmail(req.body.who) || ''; slow('confirm:' + req.ip, 30, 6e5);
  const u = get('SELECT * FROM users WHERE phone=? OR email=?', key, key), r = u && get('SELECT * FROM resets WHERE user_id=?', u.id);
  const bad = A.passwordProblem(req.body.password); if (bad) throw new Oops(400, bad);
  if (!r || r.expires < Date.now() || r.tries >= 5) throw new Oops(400, 'That code is not valid any more. Ask for a new one.');
  if (r.code_hash !== A.sha(String(req.body.code).trim())) { run('UPDATE resets SET tries=tries+1 WHERE user_id=?', u.id); throw new Oops(400, 'That code is not right'); }
  tx(() => { run('UPDATE users SET pass_hash=? WHERE id=?', A.hashPassword(req.body.password), u.id); run('DELETE FROM resets WHERE user_id=?', u.id); run('DELETE FROM sessions WHERE user_id=?', u.id); });
  res.json({});
});
api.post('/password', member, (req, res) => {
  slow('pw:' + req.user.id, 10, 6e5);
  if (req.user.pass_hash && !A.checkPassword(req.body.current ?? '', req.user.pass_hash)) throw new Oops(400, 'Current password is not right');
  const bad = A.passwordProblem(req.body.password); if (bad) throw new Oops(400, bad);
  run('UPDATE users SET pass_hash=? WHERE id=?', A.hashPassword(req.body.password), req.user.id);
  run('DELETE FROM sessions WHERE user_id=?', req.user.id); A.login(res, req.user.id, true); res.json({});
});
api.put('/me', member, (req, res) => {
  const b = req.body, name = text(b.name, 80, 'Name'), phone = A.normPhone(b.phone), email = b.email ? A.normEmail(b.email) : null;
  if (!phone && (b.phone || req.user.phone)) throw new Oops(400, 'Enter a Bangladeshi mobile number, like 01712345678');
  if (b.email && !email) throw new Oops(400, 'Enter a valid email address');
  if (phone && get('SELECT 1 FROM users WHERE phone=? AND id<>?', phone, req.user.id)) throw new Oops(409, 'Another account uses this number');
  if (email && get('SELECT 1 FROM users WHERE email=? AND id<>?', email, req.user.id)) throw new Oops(409, 'Another account uses this email');
  let avatar = req.user.avatar;
  if (b.avatar) { const f = get("SELECT * FROM uploads WHERE name=? AND user_id=? AND type LIKE 'image/%'", String(b.avatar), req.user.id); if (!f) throw new Oops(400, 'Upload the photo again'); avatar = '/api/files/' + f.name; }
  run('UPDATE users SET name=?,phone=?,email=?,avatar=? WHERE id=?', name, phone, email, avatar, req.user.id);
  res.json({ user: me(get('SELECT * FROM users WHERE id=?', req.user.id)) });
});

// ---------- files
const TYPES = { 'image/jpeg': ['jpg', (b) => b[0] === 0xff && b[1] === 0xd8], 'image/png': ['png', (b) => b.readUInt32BE(0) === 0x89504e47], 'image/webp': ['webp', (b) => b.toString('latin1', 8, 12) === 'WEBP'],
  'image/gif': ['gif', (b) => b.toString('latin1', 0, 3) === 'GIF'], 'video/mp4': ['mp4', (b) => b.toString('latin1', 4, 8) === 'ftyp'], 'video/quicktime': ['mov', (b) => b.toString('latin1', 4, 8) === 'ftyp'], 'video/webm': ['webm', (b) => b.readUInt32BE(0) === 0x1a45dfa3] };
api.post('/files', need(), (req, res, next) => { slow('file:' + req.user.id, 40, 36e5); next(); }, express.raw({ type: Object.keys(TYPES), limit: '20mb' }), (req, res) => {
  const type = (req.get('content-type') || '').split(';')[0], t = TYPES[type];
  if (!t || !Buffer.isBuffer(req.body) || req.body.length < 16 || !t[1](req.body)) throw new Oops(415, 'Use a JPG, PNG, WebP or GIF picture, or an MP4, MOV or WebM video');
  const name = `${A.token(18)}.${t[0]}`; writeFileSync(join(DATA_DIR, 'uploads', name), req.body);
  run('INSERT INTO uploads VALUES(?,?,?,?,?)', name, req.user.id, type, 'file', Date.now()); res.json({ name, type });
});
api.get('/files/:name', need(), (req, res) => {
  const f = get('SELECT * FROM uploads WHERE name=?', req.params.name);
  if (!f || (f.user_id !== req.user.id && req.user.role !== 'admin' && !get("SELECT 1 FROM messages WHERE file=? AND user_id=?", f.name, req.user.id))) throw new Oops(404, 'File not found');
  res.set({ 'Content-Type': f.type, 'Cache-Control': 'private, max-age=86400' }).sendFile(join(DATA_DIR, 'uploads', f.name));
});

// ---------- city
api.get('/stops', (req, res) => res.json({ stops: all('SELECT id,name,alias,lat,lng FROM stops ORDER BY name'), lines: all('SELECT id,bus_no FROM routes WHERE active=1').map((r) => ({ id: r.id, busNo: r.bus_no, stops: T.pathOf(r.id, 0).map((s) => s.id) })) }));
let sky = { at: 0, data: null };
api.get('/weather', async (req, res) => {
  if (Date.now() - sky.at > (sky.data ? 9e5 : 6e4)) {
    sky.at = Date.now();
    try {
      const r = await fetch('https://api.open-meteo.com/v1/forecast?latitude=23.81&longitude=90.41&current=temperature_2m,weather_code,is_day', { signal: AbortSignal.timeout(4000) });
      const c = (await r.json()).current, w = c.weather_code;
      sky.data = { temp: Math.round(c.temperature_2m), text: w === 0 ? (c.is_day ? 'Sunny' : 'Clear') : w <= 2 ? 'Partly cloudy' : w === 3 ? 'Cloudy' : w <= 48 ? 'Foggy' : w >= 95 ? 'Thunderstorm' : 'Rain' };
    } catch { sky.data = null; }
  }
  res.json(sky.data);
});
api.get('/search', need(), (req, res) => {
  const from = id(req.query.from), to = id(req.query.to), buses = T.search(req.user, from, to);
  res.json({ buses, change: buses.length ? [] : T.viaOneChange(from, to) });
});
api.get('/quote', need(), (req, res) => res.json(T.quote(req.user, req.query)));

// ---------- tickets
const mine = (req) => { T.sweep(); const k = get('SELECT * FROM tickets WHERE id=? AND user_id=?', id(req.params.id), req.user.id); if (!k) throw new Oops(404, 'Ticket not found'); return k; };
const fresh = (k) => T.ticketView(get('SELECT * FROM tickets WHERE id=?', k.id));
api.post('/tickets', rider, (req, res) => res.json(T.ticketView(T.book(req.user, req.body))));
api.get('/tickets', need(), (req, res) => { T.sweep(); res.json(all("SELECT * FROM tickets WHERE user_id=? AND NOT(status='cancelled') ORDER BY id DESC LIMIT 100", req.user.id).map(T.ticketView)); });
api.get('/tickets/:id', need(), (req, res) => { const k = mine(req); res.json({ ...T.ticketView(k), live: T.live(T.tripOf(k)) }); });

const PROVIDERS = { nagad: 'mfs', bkash: 'mfs', visa: 'card', dbbl: 'bank', pubali: 'bank', islami: 'bank' };
function account(req, body) {
  if (body.method) { const m = get('SELECT * FROM methods WHERE id=? AND user_id=?', id(body.method), req.user.id); if (!m) throw new Oops(404, 'That payment method is gone'); return { provider: m.provider, account: m.account }; }
  const provider = String(body.provider), kind = PROVIDERS[provider]; if (!kind) throw new Oops(400, 'Pick a payment method');
  if (kind === 'mfs') { const p = A.normPhone(body.account); if (!p) throw new Oops(400, 'Enter the mobile number of the account, like 01712345678'); return { provider, account: p }; }
  // Full card and bank numbers never reach the server: the page sends the last 4 digits only.
  const last = String(body.account ?? ''); if (!/^\d{4}$/.test(last)) throw new Oops(400, 'Enter a valid number'); return { provider, account: '•••• ' + last };
}
// TEST GATEWAY: approves every payment and moves no money. Connect the real Nagad/bKash/card merchant API here.
const charge = () => true;
api.post('/tickets/:id/pay', rider, (req, res) => {
  const a = account(req, req.body), k = mine(req);
  tx(() => {
    if (k.status !== 'pending' && k.status !== 'reserved') throw new Oops(409, k.status === 'cancelled' ? 'The 10 minute hold ended. Please book again.' : 'This ticket is not waiting for payment');
    if (!charge(a, k.fare)) throw new Oops(402, 'The payment was declined');
    run('INSERT INTO payments(ticket_id,user_id,kind,provider,account,amount,created) VALUES(?,?,?,?,?,?,?)', k.id, req.user.id, 'fare', a.provider, a.account, k.fare, Date.now());
    run("UPDATE tickets SET status='valid' WHERE id=?", k.id);
  });
  res.json(fresh(k));
});
api.post('/tickets/:id/cancel', rider, (req, res) => {
  const k = mine(req); if (!['pending', 'reserved'].includes(k.status)) throw new Oops(409, 'A paid ticket cannot be cancelled here');
  run("UPDATE tickets SET status='cancelled', ended_at=? WHERE id=?", Date.now(), k.id); res.json({});
});
api.post('/tickets/:id/start', rider, (req, res) => {
  const k = mine(req), v = T.ticketView(k);
  if (k.status === 'active') return res.json(v);
  if (k.status !== 'valid') throw new Oops(409, 'This ticket cannot be used');
  if (v.depAt - Date.now() > 15 * 6e4) throw new Oops(409, 'You can start 15 minutes before your bus is due');
  run("UPDATE tickets SET status='active', started_at=? WHERE id=?", Date.now(), k.id); res.json(fresh(k));
});
api.post('/tickets/:id/finish', rider, (req, res) => {
  const k = mine(req); if (k.status !== 'active') throw new Oops(409, 'This journey is not running');
  run("UPDATE tickets SET status='completed', ended_at=? WHERE id=?", Date.now(), k.id); res.json(fresh(k));
});
function change(k, user, toId) {
  if (!['valid', 'active'].includes(k.status)) throw new Oops(409, 'The destination can be changed only on a paid, unused ticket or during the journey');
  const t = T.tripOf(k), path = T.pathOf(t.route_id, t.dir), a = path.find((s) => s.id === k.from_stop), b = path.find((s) => s.id === toId);
  if (!b || b.min <= a.min) throw new Oops(400, `Bus ${t.bus_no} does not go there from ${a.name}`);
  if (b.id === k.to_stop) throw new Oops(400, 'That is already your destination');
  if (T.eta(t, b.min) <= Date.now()) throw new Oops(409, 'The bus has already passed that stop');
  if (!T.seatsLeft(t, path, a.id, b.id, k.id)) throw new Oops(409, 'No seat is free for the longer trip');
  const fare = T.fareFor(b.km - a.km, !!k.student);
  return { to: b, fare: Math.max(fare, k.fare), extra: Math.max(0, fare - k.fare), arrAt: T.eta(t, b.min), path: path.slice(path.indexOf(a), path.indexOf(b) + 1).map(({ name, lat, lng }) => ({ name, lat, lng })) };
}
api.get('/tickets/:id/change', rider, (req, res) => {
  const k = mine(req);
  if (req.query.to) return res.json(change(k, req.user, id(req.query.to)));
  const t = T.tripOf(k), path = T.pathOf(t.route_id, t.dir), a = path.find((s) => s.id === k.from_stop);
  res.json(path.filter((s) => s.min > a.min && s.id !== k.to_stop && T.eta(t, s.min) > Date.now()).map((s) => ({ id: s.id, name: s.name })));
});
api.post('/tickets/:id/change', rider, (req, res) => {
  const k = mine(req), q = change(k, req.user, id(req.body.to)), a = q.extra ? account(req, req.body) : null;
  if (q.extra !== Number(req.body.extra)) throw new Oops(409, 'The price changed. Please check it again.');
  tx(() => {
    if (a) { if (!charge(a, q.extra)) throw new Oops(402, 'The payment was declined'); run('INSERT INTO payments(ticket_id,user_id,kind,provider,account,amount,created) VALUES(?,?,?,?,?,?,?)', k.id, req.user.id, 'extra', a.provider, a.account, q.extra, Date.now()); }
    run('UPDATE tickets SET to_stop=?, fare=? WHERE id=?', q.to.id, q.fare, k.id);
  });
  res.json(fresh(k));
});
// Public link: shows the bus only, never who is travelling.
api.get('/track/:share', (req, res) => {
  T.sweep(); const k = get("SELECT * FROM tickets WHERE share=? AND status IN('valid','active','completed')", req.params.share); if (!k) throw new Oops(404, 'This shared trip is not available');
  const { busNo, from, to, depAt, arrAt, status, path } = T.ticketView(k); res.json({ busNo, from, to, depAt, arrAt, status, path, live: T.live(T.tripOf(k)) });
});

// ---------- saved things
api.get('/payments', need(), (req, res) => res.json(all('SELECT p.id,p.kind,p.provider,p.account,p.amount,p.created,k.code,r.bus_no busNo FROM payments p JOIN tickets k ON k.id=p.ticket_id JOIN trips t ON t.id=k.trip_id JOIN routes r ON r.id=t.route_id WHERE p.user_id=? ORDER BY p.id DESC LIMIT 100', req.user.id)));
const methods = (u) => all('SELECT id,provider,account,is_default isDefault FROM methods WHERE user_id=? ORDER BY is_default DESC,id', u);
api.get('/methods', need(), (req, res) => res.json(methods(req.user.id)));
api.post('/methods', need('passenger'), (req, res) => {
  const a = account(req, { ...req.body, method: undefined }); if (methods(req.user.id).length >= 10) throw new Oops(400, 'You can save up to 10 methods');
  if (get('SELECT 1 FROM methods WHERE user_id=? AND provider=? AND account=?', req.user.id, a.provider, a.account)) throw new Oops(409, 'You already saved this one');
  run('INSERT INTO methods(user_id,provider,account,is_default) VALUES(?,?,?,?)', req.user.id, a.provider, a.account, methods(req.user.id).length ? 0 : 1); res.json(methods(req.user.id));
});
api.post('/methods/:id/default', need('passenger'), (req, res) => { if (!get('SELECT 1 FROM methods WHERE id=? AND user_id=?', id(req.params.id), req.user.id)) throw new Oops(404, 'Not found'); run('UPDATE methods SET is_default=(id=?) WHERE user_id=?', id(req.params.id), req.user.id); res.json(methods(req.user.id)); });
api.delete('/methods/:id', need('passenger'), (req, res) => { tx(() => { run('DELETE FROM methods WHERE id=? AND user_id=?', id(req.params.id), req.user.id); const m = methods(req.user.id); if (m[0] && !m[0].isDefault) run('UPDATE methods SET is_default=1 WHERE id=?', m[0].id); }); res.json(methods(req.user.id)); });
const addresses = (u) => all("SELECT a.id,a.kind,a.label,a.stop_id stopId,s.name stop FROM addresses a JOIN stops s ON s.id=a.stop_id WHERE user_id=? ORDER BY CASE kind WHEN 'home' THEN 0 WHEN 'work' THEN 1 ELSE 2 END,a.id", u);
api.get('/addresses', need(), (req, res) => res.json(addresses(req.user.id)));
api.post('/addresses', need('passenger'), (req, res) => {
  const kind = ['home', 'work'].includes(req.body.kind) ? req.body.kind : 'other', stop = get('SELECT * FROM stops WHERE id=?', id(req.body.stopId)); if (!stop) throw new Oops(400, 'Pick a bus stop');
  const label = kind === 'other' ? text(req.body.label, 40, 'Name') : kind === 'home' ? 'Home' : 'Work'; if (addresses(req.user.id).length >= 20) throw new Oops(400, 'You can save up to 20 addresses');
  tx(() => { if (kind !== 'other') run('DELETE FROM addresses WHERE user_id=? AND kind=?', req.user.id, kind); run('INSERT INTO addresses(user_id,kind,label,stop_id) VALUES(?,?,?,?)', req.user.id, kind, label, stop.id); });
  res.json(addresses(req.user.id));
});
api.delete('/addresses/:id', need('passenger'), (req, res) => { run('DELETE FROM addresses WHERE id=? AND user_id=?', id(req.params.id), req.user.id); res.json(addresses(req.user.id)); });
api.get('/notifications', need(), (req, res) => { const n = all('SELECT id,body,seen,created FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 50', req.user.id); run('UPDATE notifications SET seen=1 WHERE user_id=?', req.user.id); res.json(n); });

// ---------- messages to the authority
const thread = (u) => all('SELECT m.id,m.sender,m.body,m.file,m.file_type fileType,m.created,k.code FROM messages m LEFT JOIN tickets k ON k.id=m.ticket_id WHERE m.user_id=? ORDER BY m.id DESC LIMIT 200', u).reverse();
function post(req, userId, sender) {
  const body = typeof req.body.body === 'string' ? req.body.body.trim().slice(0, 2000) : ''; let f = null;
  if (req.body.file) { f = get('SELECT * FROM uploads WHERE name=? AND user_id=?', String(req.body.file), req.user.id); if (!f) throw new Oops(400, 'Attach the file again'); }
  if (!body && !f) throw new Oops(400, 'Write a message first');
  const k = sender === 'user' && req.body.ticket ? get('SELECT id FROM tickets WHERE id=? AND user_id=?', id(req.body.ticket), userId) : null;
  run('INSERT INTO messages(user_id,sender,body,file,file_type,ticket_id,created) VALUES(?,?,?,?,?,?,?)', userId, sender, body, f?.name ?? null, f?.type ?? null, k?.id ?? null, Date.now());
}
api.get('/messages', need(), (req, res) => { run("UPDATE messages SET seen=1 WHERE user_id=? AND sender='authority'", req.user.id); res.json(thread(req.user.id)); });
api.post('/messages', need('guest', 'passenger', 'driver'), (req, res) => { slow('msg:' + req.user.id, 30, 6e4); post(req, req.user.id, 'user'); res.json(thread(req.user.id)); });

// ---------- driver
const busOf = (u) => { const b = get('SELECT b.*, r.bus_no FROM buses b JOIN routes r ON r.id=b.route_id WHERE driver_id=? AND r.active=1', u); if (!b) throw new Oops(409, 'No bus is assigned to you yet. Please contact the authority.'); return b; };
const running = (u) => get("SELECT t.* FROM trips t JOIN buses b ON b.id=t.bus_id WHERE b.driver_id=? AND t.status='running'", u);
function driverState(u) {
  T.sweep(); const r = running(u.id), bus = r ? get('SELECT b.*, r.bus_no FROM buses b, routes r WHERE b.id=? AND r.id=?', r.bus_id, r.route_id) : busOf(u.id), routeId = r ? r.route_id : bus.route_id;
  const last = get('SELECT dir FROM trips WHERE bus_id=? AND route_id=? ORDER BY started_at DESC', bus.id, routeId);
  const riders = r ? all("SELECT k.*, u.name FROM tickets k JOIN users u ON u.id=k.user_id WHERE k.trip_id=? AND k.status IN('reserved','valid','active') ORDER BY k.id", r.id).map((k) => ({ ...T.ticketView(k), name: k.name })) : [];
  const incidents = r ? all('SELECT * FROM incidents WHERE trip_id=? AND resolved=0 ORDER BY id DESC', r.id) : [];
  return { busNo: bus.bus_no, plate: bus.plate, nextDir: last ? 1 - last.dir : 0, trip: r ? { id: r.id, dir: r.dir, depMin: r.dep_min, live: T.live(r) } : null, paths: [0, 1].map((d) => T.pathOf(routeId, d)), riders, incidents };
}
api.get('/driver', driver, (req, res) => res.json(driverState(req.user)));
api.post('/driver/start', driver, (req, res) => {
  tx(() => {
    if (running(req.user.id)) throw new Oops(409, 'You are already on a trip'); const bus = busOf(req.user.id), dir = req.body.dir ? 1 : 0, now = Date.now();
    const route = get('SELECT * FROM routes WHERE id=?', bus.route_id), slots = [];
    for (const d of [T.dateKey(now - 864e5), T.dateKey(now), T.dateKey(now + 864e5)]) for (let m = route.first_min; m <= route.last_min; m += route.headway) slots.push({ d, m, off: Math.abs(T.dayStart(d) + m * 6e4 - now) });
    slots.sort((a, b) => a.off - b.off);
    // Take the timetable slot nearest to now that no other bus has taken.
    const s = slots.find((x) => !get("SELECT 1 FROM trips WHERE route_id=? AND dir=? AND date=? AND dep_min=? AND status<>'scheduled'", route.id, dir, x.d, x.m));
    if (!s) throw new Oops(409, 'No departure is free right now');
    const t = T.ensureTrip(route.id, dir, s.d, s.m);
    run("UPDATE trips SET status='running',bus_id=?,started_at=?,anchor_min=0,anchor_at=? WHERE id=?", bus.id, now, now, t.id);
    for (const p of T.passengersOf(t.id)) T.notify(p, `Bus ${bus.bus_no} (${bus.plate}) has started its trip.`);
  });
  res.json(driverState(req.user));
});
const onTrip = (req) => { const t = running(req.user.id); if (!t) throw new Oops(409, 'Start the trip first'); return t; };
api.post('/driver/end', driver, (req, res) => { tx(() => { const t = onTrip(req); T.endTrip(t); run('UPDATE incidents SET resolved=1 WHERE trip_id=?', t.id); }); res.json(driverState(req.user)); });
api.post('/driver/location', driver, (req, res) => {
  const t = onTrip(req), lat = Number(req.body.lat), lng = Number(req.body.lng), now = Date.now(); if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) throw new Oops(400, 'Bad location');
  const p = T.project(T.pathOf(t.route_id, t.dir), { lat, lng }); if (p == null) return res.json({ used: false });
  const held = t.anchor_at > now && Math.abs(p - t.anchor_min) < 1;
  run('UPDATE trips SET lat=?,lng=?,gps_at=?,anchor_min=?,anchor_at=? WHERE id=?', lat, lng, now, p, held ? t.anchor_at : now, t.id); res.json({ used: true });
});
const INCIDENTS = ['Tire punctured', 'Engine breakdown', 'Traffic jam', 'Got an accident', 'Empty fuel', 'Taking oil', 'Other reason'];
api.post('/driver/update', driver, (req, res) => {
  tx(() => {
    const t = onTrip(req), now = Date.now(), type = String(req.body.type), delay = int(req.body.delay ?? 0, 0, 180, 'Delay'); if (!INCIDENTS.includes(type)) throw new Oops(400, 'Pick what happened');
    const note = type === 'Other reason' ? text(req.body.note, 300, 'A short note') : String(req.body.note ?? '').trim().slice(0, 300);
    run('INSERT INTO incidents(trip_id,driver_id,type,note,delay,created) VALUES(?,?,?,?,?,?)', t.id, req.user.id, type, note, delay, now);
    if (delay) run('UPDATE trips SET anchor_min=?, anchor_at=? WHERE id=?', T.progress(t, now), Math.max(now, t.anchor_at) + delay * 6e4, t.id);
    const no = get('SELECT bus_no FROM routes WHERE id=?', t.route_id).bus_no;
    for (const p of T.passengersOf(t.id)) T.notify(p, `Bus ${no}: ${type.toLowerCase()}${note ? ` (${note})` : ''}.${delay ? ` Expect about ${delay} minutes delay.` : ''}`);
  });
  res.json(driverState(req.user));
});
// A driver checks tickets for the running trip only.
function checkTicket(req, collect) {
  slow('check:' + req.user.id, 120, 6e4);
  const t = onTrip(req); T.sweep(); const k = get('SELECT k.*, u.name FROM tickets k JOIN users u ON u.id=k.user_id WHERE code=?', String(req.body.code ?? '').replace(/\D/g, '').slice(0, 9));
  if (!k) throw new Oops(404, 'No ticket has this number'); if (k.trip_id !== t.id) throw new Oops(409, 'This ticket is for another bus or another time');
  if (k.status === 'reserved' && collect) { cash(k, req.user.id); k.status = 'valid'; }
  let result = k.status === 'reserved' ? 'unpaid' : k.checked_at ? 'repeat' : ['valid', 'active'].includes(k.status) ? 'ok' : k.status;
  if (result === 'ok') run("UPDATE tickets SET status='active', checked_at=?, started_at=COALESCE(started_at,?) WHERE id=?", Date.now(), Date.now(), k.id);
  return { result, name: k.name, ticket: fresh(k) };
}
function cash(k, by) {
  tx(() => { run("INSERT INTO payments(ticket_id,user_id,kind,provider,amount,collected_by,created) VALUES(?,?,'fare','cash',?,?,?)", k.id, k.user_id, k.fare, by, Date.now()); run("UPDATE tickets SET status='valid' WHERE id=?", k.id); T.notify(k.user_id, `Cash received. Ticket ${k.code} is ready.`); });
}
api.post('/driver/check', driver, (req, res) => res.json(checkTicket(req, !!req.body.collect)));

// ---------- admin (the "authority")
api.use('/admin', admin);
const bn = (where) => get(`SELECT COALESCE(SUM(amount),0) n FROM payments WHERE created>=? ${where}`, T.dayStart(T.dateKey())).n;
api.get('/admin/overview', (req, res) => {
  T.sweep(); const day = T.dayStart(T.dateKey());
  res.json({ sales: bn(''), cash: bn("AND provider='cash'"), tickets: get("SELECT COUNT(*) n FROM tickets WHERE created>=? AND status NOT IN('pending','cancelled')", day).n, unread: get("SELECT COUNT(*) n FROM messages WHERE sender='user' AND seen=0").n,
    trips: all("SELECT t.*, r.bus_no, b.plate, b.capacity, u.name driver FROM trips t JOIN routes r ON r.id=t.route_id LEFT JOIN buses b ON b.id=t.bus_id LEFT JOIN users u ON u.id=b.driver_id WHERE t.status='running'").map((t) => { const l = T.live(t); return { id: t.id, busNo: t.bus_no, plate: t.plate, driver: t.driver, riders: T.passengersOf(t.id).length, capacity: t.capacity, bus: l.bus, source: l.source, delay: l.delay, next: l.stops.find((s) => !s.passed)?.name || l.stops.at(-1).name, to: l.stops.at(-1).name }; }),
    incidents: all('SELECT i.*, r.bus_no busNo, u.name driver FROM incidents i JOIN trips t ON t.id=i.trip_id JOIN routes r ON r.id=t.route_id JOIN users u ON u.id=i.driver_id WHERE i.resolved=0 ORDER BY i.id DESC LIMIT 50') });
});
api.post('/admin/incidents/:id/resolve', (req, res) => { run('UPDATE incidents SET resolved=1 WHERE id=?', id(req.params.id)); res.json({}); });
api.get('/admin/tickets', (req, res) => {
  T.sweep(); const q = `%${String(req.query.q ?? '').replace(/[%_]/g, '')}%`;
  res.json(all("SELECT k.*, u.name, u.phone FROM tickets k JOIN users u ON u.id=k.user_id WHERE k.code LIKE ? OR u.name LIKE ? OR u.phone LIKE ? ORDER BY (k.status='reserved') DESC, k.id DESC LIMIT 60", q, q, q).map((k) => ({ ...T.ticketView(k), path: undefined, name: k.name, phone: k.phone })));
});
api.post('/admin/tickets/:id/cash', (req, res) => { T.sweep(); const k = get('SELECT * FROM tickets WHERE id=?', id(req.params.id)); if (k?.status !== 'reserved') throw new Oops(409, 'This ticket is not waiting for cash'); cash(k, req.user.id); res.json({}); });
api.get('/admin/threads', (req, res) => res.json(all("SELECT u.id,u.name,u.phone,u.role, m.body, m.file, m.created, (SELECT COUNT(*) FROM messages x WHERE x.user_id=u.id AND x.sender='user' AND x.seen=0) unread FROM users u JOIN messages m ON m.id=(SELECT MAX(id) FROM messages WHERE user_id=u.id) ORDER BY m.id DESC LIMIT 100")));
api.get('/admin/threads/:id', (req, res) => { run("UPDATE messages SET seen=1 WHERE user_id=? AND sender='user'", id(req.params.id)); res.json(thread(id(req.params.id))); });
api.post('/admin/threads/:id', (req, res) => { const u = get('SELECT * FROM users WHERE id=?', id(req.params.id)); if (!u) throw new Oops(404, 'Not found'); post(req, u.id, 'authority'); T.notify(u.id, 'The authority replied to your message.'); res.json(thread(u.id)); });
const fleet = () => ({ routes: all('SELECT * FROM routes WHERE active=1 ORDER BY CAST(bus_no AS INTEGER)').map((r) => { const p = T.pathOf(r.id, 0); return { ...r, stops: p.map((s) => ({ id: s.id, name: s.name })), km: Math.round(p.at(-1).km * 10) / 10, min: p.at(-1).min }; }),
  stops: all('SELECT * FROM stops ORDER BY name'), buses: all('SELECT b.*, r.bus_no, u.name driver FROM buses b LEFT JOIN routes r ON r.id=b.route_id LEFT JOIN users u ON u.id=b.driver_id ORDER BY b.id'),
  drivers: all("SELECT u.id,u.name,u.phone,b.plate FROM users u LEFT JOIN buses b ON b.driver_id=u.id WHERE role='driver' ORDER BY u.name"), settings: Object.fromEntries(all('SELECT * FROM settings').map((s) => [s.key, Number(s.value)])) });
api.get('/admin/fleet', (req, res) => res.json(fleet()));
const busy = (r) => get("SELECT 1 FROM trips t WHERE route_id=? AND (t.status='running' OR EXISTS(SELECT 1 FROM tickets k WHERE k.trip_id=t.id AND k.status IN('pending','reserved','valid','active')))", r);
api.post('/admin/routes', (req, res) => {
  tx(() => {
    T.sweep(); const b = req.body, old = b.id ? get('SELECT * FROM routes WHERE id=? AND active=1', id(b.id)) : null; if (b.id && !old) throw new Oops(404, 'Route not found');
    const no = text(String(b.busNo ?? ''), 10, 'Bus number'), first = int(b.first, 0, 1439, 'First bus'), last = int(b.last, first, 1439, 'Last bus'), head = int(b.headway, 5, 240, 'Minutes between buses');
    if (get('SELECT 1 FROM routes WHERE bus_no=? AND active=1 AND id<>?', no, old?.id ?? 0)) throw new Oops(409, 'Another route already uses this bus number');
    if (old && busy(old.id)) throw new Oops(409, 'This route has a running trip or open tickets. Change it when they are finished.');
    // Past tickets keep the old version of the route, so an edit creates a new one.
    const n = run('INSERT INTO routes(bus_no,first_min,last_min,headway) VALUES(?,?,?,?)', no, first, last, head).lastInsertRowid;
    T.setRouteStops(n, (Array.isArray(b.stops) ? b.stops : []).map(id));
    if (old) { run('UPDATE routes SET active=0 WHERE id=?', old.id); run('UPDATE buses SET route_id=? WHERE route_id=?', n, old.id); }
  });
  res.json(fleet());
});
api.delete('/admin/routes/:id', (req, res) => { T.sweep(); if (busy(id(req.params.id))) throw new Oops(409, 'This route has a running trip or open tickets'); run('UPDATE routes SET active=0 WHERE id=?', id(req.params.id)); run('UPDATE buses SET route_id=NULL WHERE route_id=?', id(req.params.id)); res.json(fleet()); });
api.post('/admin/stops', (req, res) => {
  const name = text(req.body.name, 60, 'Stop name'), lat = Number(req.body.lat), lng = Number(req.body.lng); if (!(lat > 20 && lat < 27 && lng > 88 && lng < 93)) throw new Oops(400, 'Pick a point inside Bangladesh');
  if (get('SELECT 1 FROM stops WHERE name=? COLLATE NOCASE', name)) throw new Oops(409, 'A stop with this name already exists'); run('INSERT INTO stops(name,alias,lat,lng) VALUES(?,?,?,?)', name, String(req.body.alias ?? '').slice(0, 80), lat, lng); res.json(fleet());
});
api.delete('/admin/stops/:id', (req, res) => { const s = id(req.params.id); if (get('SELECT 1 FROM route_stops WHERE stop_id=?', s) || get('SELECT 1 FROM addresses WHERE stop_id=?', s)) throw new Oops(409, 'This stop is used by a route or a saved address'); run('DELETE FROM stops WHERE id=?', s); res.json(fleet()); });
api.post('/admin/buses', (req, res) => {
  tx(() => {
    const b = req.body, plate = text(b.plate, 40, 'Plate number'), cap = int(b.capacity, 1, 120, 'Seats'), route = id(b.routeId) || null, drv = id(b.driverId) || null, bid = id(b.id);
    if (route && !get('SELECT 1 FROM routes WHERE id=? AND active=1', route)) throw new Oops(400, 'Route not found'); if (drv && !get("SELECT 1 FROM users WHERE id=? AND role='driver'", drv)) throw new Oops(400, 'Driver not found');
    if (get('SELECT 1 FROM buses WHERE plate=? AND id<>?', plate, bid)) throw new Oops(409, 'This plate is already registered');
    if (get("SELECT 1 FROM trips t JOIN buses b ON b.id=t.bus_id WHERE t.status='running' AND (b.id=? OR b.driver_id=?)", bid, drv)) throw new Oops(409, 'This bus or driver is on a trip now');
    if (drv) run('UPDATE buses SET driver_id=NULL WHERE driver_id=?', drv);
    if (bid) run('UPDATE buses SET plate=?,route_id=?,driver_id=?,capacity=? WHERE id=?', plate, route, drv, cap, bid); else run('INSERT INTO buses(plate,route_id,driver_id,capacity) VALUES(?,?,?,?)', plate, route, drv, cap);
  });
  res.json(fleet());
});
api.post('/admin/drivers', (req, res) => {
  const name = text(req.body.name, 80, 'Name'), phone = A.normPhone(req.body.phone), bad = A.passwordProblem(req.body.password); if (!phone) throw new Oops(400, 'Enter a Bangladeshi mobile number'); if (bad) throw new Oops(400, bad);
  if (get('SELECT 1 FROM users WHERE phone=?', phone)) throw new Oops(409, 'This number already has an account');
  run("INSERT INTO users(role,name,phone,pass_hash,created) VALUES('driver',?,?,?,?)", name, phone, A.hashPassword(req.body.password), Date.now()); res.json(fleet());
});
api.put('/admin/settings', (req, res) => {
  const rate = Number(req.body.fare_per_km); if (!(rate > 0 && rate < 100)) throw new Oops(400, 'Fare per km is not valid');
  const v = { fare_per_km: rate, min_fare: int(req.body.min_fare, 1, 500, 'Lowest fare'), student_discount: int(req.body.student_discount, 0, 90, 'Student discount'), default_capacity: int(req.body.default_capacity, 1, 120, 'Seats') };
  for (const [k, x] of Object.entries(v)) run('UPDATE settings SET value=? WHERE key=?', String(x), k); res.json(fleet());
});

api.use((req, res) => { throw new Oops(404, 'Not found'); });
api.use((err, req, res, next) => {
  const status = err.status || 500; if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Something went wrong. Please try again.' : err.type === 'entity.too.large' ? 'That file is too big (20 MB at most)' : err.message });
});
oauth(app, (req, res, user) => { req.user = A.currentUser(req); signIn(req, res, user, true); });
app.use('/api', api);
if (existsSync(dist)) {
  app.use(express.static(dist, { index: false, setHeaders: (r, p) => p.includes('assets') && r.set('Cache-Control', 'public, max-age=31536000, immutable') }));
  app.use((req, res) => (req.method === 'GET' ? res.set('Cache-Control', 'no-cache').sendFile(join(dist, 'index.html')) : res.sendStatus(404)));
}
setInterval(() => {
  try { T.sweep(); run('DELETE FROM sessions WHERE expires<?', Date.now()); } catch (e) { console.error(e); }
}, 30000).unref();
const port = Number(process.env.PORT ?? 3000);
export const server = app.listen(port, () => { console.log(`BD Bus is running at http://localhost:${server.address().port}`); if (!PROD) console.log('Demo accounts (password Demo123): admin 01700000001, driver 01700000002, student 01700000005, passenger 01700000006'); });
