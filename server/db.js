import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const DATA_DIR = resolve(process.env.DATA_DIR || 'data');
mkdirSync(join(DATA_DIR, 'uploads'), { recursive: true });
const raw = new DatabaseSync(join(DATA_DIR, 'bdbus.db'));
raw.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=4000;');

raw.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, role TEXT NOT NULL DEFAULT 'passenger' CHECK(role IN('guest','passenger','driver','admin')),
  type TEXT NOT NULL DEFAULT 'general' CHECK(type IN('student','general')),
  name TEXT NOT NULL, phone TEXT UNIQUE, email TEXT UNIQUE COLLATE NOCASE, student_id TEXT, university TEXT,
  pass_hash TEXT, avatar TEXT, google_id TEXT UNIQUE, facebook_id TEXT UNIQUE, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS resets(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, code_hash TEXT, expires INTEGER, tries INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS stops(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, alias TEXT DEFAULT '', lat REAL NOT NULL, lng REAL NOT NULL);
CREATE TABLE IF NOT EXISTS routes(id INTEGER PRIMARY KEY, bus_no TEXT NOT NULL, first_min INTEGER NOT NULL, last_min INTEGER NOT NULL, headway INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS route_stops(route_id INTEGER NOT NULL REFERENCES routes(id) ON DELETE CASCADE, stop_id INTEGER NOT NULL REFERENCES stops(id), seq INTEGER NOT NULL, km REAL NOT NULL, min INTEGER NOT NULL, PRIMARY KEY(route_id,seq));
CREATE TABLE IF NOT EXISTS buses(id INTEGER PRIMARY KEY, plate TEXT NOT NULL UNIQUE, route_id INTEGER REFERENCES routes(id), driver_id INTEGER UNIQUE REFERENCES users(id), capacity INTEGER NOT NULL DEFAULT 40);
CREATE TABLE IF NOT EXISTS trips(id INTEGER PRIMARY KEY, route_id INTEGER NOT NULL REFERENCES routes(id), dir INTEGER NOT NULL, date TEXT NOT NULL, dep_min INTEGER NOT NULL,
  bus_id INTEGER REFERENCES buses(id), status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN('scheduled','running','completed')),
  started_at INTEGER, ended_at INTEGER, anchor_min REAL NOT NULL DEFAULT 0, anchor_at INTEGER NOT NULL, lat REAL, lng REAL, gps_at INTEGER,
  UNIQUE(route_id,dir,date,dep_min));
CREATE TABLE IF NOT EXISTS tickets(id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, share TEXT NOT NULL UNIQUE, user_id INTEGER NOT NULL REFERENCES users(id), trip_id INTEGER NOT NULL REFERENCES trips(id),
  from_stop INTEGER NOT NULL REFERENCES stops(id), to_stop INTEGER NOT NULL REFERENCES stops(id), fare INTEGER NOT NULL, student INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK(status IN('pending','reserved','valid','active','completed','expired','cancelled')),
  checked_at INTEGER, started_at INTEGER, ended_at INTEGER, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS payments(id INTEGER PRIMARY KEY, ticket_id INTEGER NOT NULL REFERENCES tickets(id), user_id INTEGER NOT NULL REFERENCES users(id), kind TEXT NOT NULL, provider TEXT NOT NULL, account TEXT, amount INTEGER NOT NULL, collected_by INTEGER REFERENCES users(id), created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS methods(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, provider TEXT NOT NULL, account TEXT NOT NULL, is_default INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS addresses(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK(kind IN('home','work','other')), label TEXT NOT NULL, stop_id INTEGER NOT NULL REFERENCES stops(id));
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, sender TEXT NOT NULL CHECK(sender IN('user','authority')), body TEXT NOT NULL DEFAULT '', file TEXT, file_type TEXT, ticket_id INTEGER REFERENCES tickets(id), seen INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS uploads(name TEXT PRIMARY KEY, user_id INTEGER NOT NULL, type TEXT NOT NULL, kind TEXT NOT NULL, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS incidents(id INTEGER PRIMARY KEY, trip_id INTEGER NOT NULL REFERENCES trips(id), driver_id INTEGER NOT NULL REFERENCES users(id), type TEXT NOT NULL, note TEXT DEFAULT '', delay INTEGER NOT NULL DEFAULT 0, resolved INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS notifications(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, body TEXT NOT NULL, seen INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS t_user ON tickets(user_id); CREATE INDEX IF NOT EXISTS t_trip ON tickets(trip_id); CREATE INDEX IF NOT EXISTS t_status ON tickets(status);
CREATE INDEX IF NOT EXISTS m_user ON messages(user_id); CREATE INDEX IF NOT EXISTS p_user ON payments(user_id); CREATE INDEX IF NOT EXISTS n_user ON notifications(user_id);
`);

const cache = new Map();
const st = (sql) => { let s = cache.get(sql); if (!s) cache.set(sql, (s = raw.prepare(sql))); return s; };
export const all = (sql, ...p) => st(sql).all(...p);
export const get = (sql, ...p) => st(sql).get(...p);
export const run = (sql, ...p) => st(sql).run(...p);
let depth = 0;
export function tx(fn) {
  if (depth) return fn();
  raw.exec('BEGIN IMMEDIATE'); depth++;
  try { const r = fn(); raw.exec('COMMIT'); return r; } catch (e) { raw.exec('ROLLBACK'); throw e; } finally { depth--; }
}
export const setting = (k) => Number(get('SELECT value FROM settings WHERE key=?', k)?.value);
