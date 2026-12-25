import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { get, run } from './db.js';

export const sha = (s) => createHash('sha256').update(String(s)).digest('hex');
export const token = (n = 24) => randomBytes(n).toString('base64url');
export function hashPassword(p) { const salt = randomBytes(16); return salt.toString('hex') + ':' + scryptSync(p, salt, 32).toString('hex'); }
export function checkPassword(p, stored) {
  const [s, h] = (stored || '00:' + '00'.repeat(32)).split(':');
  return timingSafeEqual(scryptSync(String(p), Buffer.from(s, 'hex'), 32), Buffer.from(h, 'hex')) && !!stored;
}
export const passwordProblem = (p) =>
  typeof p !== 'string' || p.length < 6 ? 'Password needs at least 6 characters'
  : p.length > 200 ? 'Password is too long'
  : !/\d/.test(p) ? 'Password needs at least 1 number'
  : !/[a-z]/.test(p) || !/[A-Z]/.test(p) ? 'Password needs both upper and lowercase letters' : null;
export function normPhone(v) { const d = String(v ?? '').replace(/\D/g, '').replace(/^(00)?88(?=0)/, ''); return /^01[3-9]\d{8}$/.test(d) ? d : null; }
export function normEmail(v) { const s = String(v ?? '').trim().toLowerCase(); return s.length < 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : null; }

const COOKIE = 'bdbus';
export function cookie(req, name) { return (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(name + '='))?.slice(name.length + 1); }
export function login(res, userId, remember) {
  const t = token(32), days = remember ? 60 : 1;
  run('INSERT INTO sessions VALUES(?,?,?)', sha(t), userId, Date.now() + days * 864e5);
  res.cookie(COOKIE, t, { httpOnly: true, sameSite: 'lax', secure: res.req.secure, path: '/', ...(remember ? { maxAge: days * 864e5 } : {}) });
}
export function logout(req, res) { const t = cookie(req, COOKIE); if (t) run('DELETE FROM sessions WHERE token_hash=?', sha(t)); res.clearCookie(COOKIE, { path: '/' }); }
export function currentUser(req) {
  const t = cookie(req, COOKIE);
  return t ? get('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires>?', sha(t), Date.now()) : undefined;
}
// Small in-memory limiter: enough for one server process.
const hits = new Map();
export function limited(key, max, ms) {
  const now = Date.now(), list = (hits.get(key) || []).filter((t) => t > now - ms);
  list.push(now); hits.set(key, list);
  if (hits.size > 20000) hits.clear();
  return list.length > max;
}
