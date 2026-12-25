import { randomInt } from 'node:crypto';
import { all, get, run, tx, setting } from './db.js';
import { token } from './auth.js';

export class Oops extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const MIN = 60000, OFFSET = 6 * 3600e3; // Asia/Dhaka is UTC+6 all year
export const dateKey = (ms = Date.now()) => new Date(ms + OFFSET).toISOString().slice(0, 10);
export const dayStart = (key) => Date.parse(key + 'T00:00:00+06:00');

export function haversine(a, b) {
  const r = Math.PI / 180, x = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
}
/** Work out km and minutes for an ordered stop list (road factor 1.15, 25 km/h average). */
export function setRouteStops(routeId, stopIds) {
  const stops = stopIds.map((id) => get('SELECT * FROM stops WHERE id=?', id));
  if (stops.length < 2 || stops.some((s) => !s) || new Set(stopIds).size !== stopIds.length) throw new Oops(400, 'A route needs at least 2 different stops');
  run('DELETE FROM route_stops WHERE route_id=?', routeId);
  let km = 0, prev = -1;
  stops.forEach((s, i) => {
    if (i) km += haversine(stops[i - 1], s) * 1.15;
    const min = Math.max(prev + 1, Math.round(km / 25 * 60)); prev = min;
    run('INSERT INTO route_stops VALUES(?,?,?,?,?)', routeId, s.id, i, km, min);
  });
}
export function pathOf(routeId, dir) {
  const rows = all('SELECT rs.km, rs.min, s.id, s.name, s.lat, s.lng FROM route_stops rs JOIN stops s ON s.id=rs.stop_id WHERE route_id=? ORDER BY seq', routeId);
  if (!dir) return rows;
  const end = rows.at(-1);
  return rows.map((r) => ({ ...r, km: end.km - r.km, min: end.min - r.min })).reverse();
}
export const summary = (path) => {
  if (path.length < 6) return path.map((s) => s.name).join(', ');
  const n = path.length - 1; return [0, 1, 2, 3].map((i) => path[Math.round(i * n / 3)].name).join(', ');
};
export function fareFor(km, student) {
  const base = Math.max(setting('min_fare'), Math.round(km * setting('fare_per_km') / 5) * 5);
  return student ? Math.max(5, Math.round(base * (100 - setting('student_discount')) / 100)) : base;
}
/** Students get the reduced fare on one trip per day. */
export function studentEligible(user, date) {
  return user?.type === 'student' && !get(`SELECT 1 FROM tickets t JOIN trips p ON p.id=t.trip_id WHERE t.user_id=? AND t.student=1 AND p.date=? AND (t.status NOT IN('cancelled','expired') OR (t.status='expired' AND EXISTS(SELECT 1 FROM payments y WHERE y.ticket_id=t.id)))`, user.id, date);
}

// ---- trip clock. A trip is at `anchor_min` minutes along its route at time `anchor_at`, and moves on from there.
const virtual = (routeId, dir, date, dep) => ({ id: null, route_id: routeId, dir, date, dep_min: dep, status: 'scheduled', anchor_min: 0, anchor_at: dayStart(date) + dep * MIN });
const findTrip = (r, d, date, dep) => get('SELECT * FROM trips WHERE route_id=? AND dir=? AND date=? AND dep_min=?', r, d, date, dep);
export function ensureTrip(routeId, dir, date, dep) {
  run('INSERT OR IGNORE INTO trips(route_id,dir,date,dep_min,anchor_at) VALUES(?,?,?,?,?)', routeId, dir, date, dep, dayStart(date) + dep * MIN);
  return findTrip(routeId, dir, date, dep);
}
// A departure nobody has started yet cannot leave in the past while its bus is late, but we only know the timetable, so keep it.
export const progress = (t, now = Date.now()) => t.anchor_min + Math.max(0, now - t.anchor_at) / MIN;
export const eta = (t, min) => t.anchor_at + (min - t.anchor_min) * MIN;
export function position(t, path) {
  if (t.status === 'running' && t.gps_at > Date.now() - 60000) return { lat: t.lat, lng: t.lng };
  const p = progress(t);
  if (p <= 0) return { lat: path[0].lat, lng: path[0].lng };
  const i = path.findIndex((s) => s.min >= p);
  if (i < 0) return { lat: path.at(-1).lat, lng: path.at(-1).lng };
  const a = path[i - 1] || path[0], b = path[i], f = b.min === a.min ? 0 : (p - a.min) / (b.min - a.min);
  return { lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f };
}
/** Snap a GPS fix to the route; null when it is more than 2 km away from it. */
export function project(path, pt) {
  let best = null; const kx = Math.cos(pt.lat * Math.PI / 180);
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i], vx = (b.lng - a.lng) * kx, vy = b.lat - a.lat, wx = (pt.lng - a.lng) * kx, wy = pt.lat - a.lat;
    const f = Math.max(0, Math.min(1, (vx * wx + vy * wy) / (vx * vx + vy * vy || 1)));
    const d = haversine(pt, { lat: a.lat + vy * f, lng: a.lng + (b.lng - a.lng) * f });
    if (!best || d < best.d) best = { d, min: a.min + (b.min - a.min) * f };
  }
  return best && best.d <= 2 ? best.min : null;
}
export function live(t) {
  const path = pathOf(t.route_id, t.dir), p = progress(t), done = t.status === 'completed';
  const gps = t.status === 'running' && t.gps_at > Date.now() - 60000;
  return { status: t.status, source: gps ? 'gps' : t.status === 'running' ? 'driver' : 'timetable', bus: position(t, path),
    held: !done && t.status === 'running' && t.anchor_at > Date.now(),
    delay: Math.max(0, Math.round((eta(t, 0) - dayStart(t.date)) / MIN - t.dep_min)),
    stops: path.map((s) => ({ id: s.id, name: s.name, lat: s.lat, lng: s.lng, min: s.min, eta: eta(t, s.min), passed: done || p > s.min })) };
}

const OPEN = "('reserved','valid','active')";
export function seatsLeft(trip, path, fromId, toId, ignore = 0) {
  if (!trip.id) return setting('default_capacity');
  const cap = get('SELECT capacity FROM buses WHERE id=?', trip.bus_id ?? 0)?.capacity ?? setting('default_capacity');
  const at = (id) => path.findIndex((s) => s.id === id), a = at(fromId), b = at(toId);
  const used = all(`SELECT id,from_stop f,to_stop t FROM tickets WHERE trip_id=? AND id<>? AND status IN('pending','reserved','valid','active')`, trip.id, ignore).filter((x) => at(x.f) < b && at(x.t) > a).length;
  return Math.max(0, cap - used);
}
function departures(route, dir, now) {
  const out = [];
  for (const base of [now - 864e5, now, now + 864e5]) {
    const date = dateKey(base);
    for (let m = route.first_min; m <= route.last_min; m += route.headway) out.push(findTrip(route.id, dir, date, m) || virtual(route.id, dir, date, m));
  }
  return out;
}
export function search(user, fromId, toId) {
  sweep(); const now = Date.now(), out = [];
  for (const route of all('SELECT * FROM routes WHERE active=1')) for (const dir of [0, 1]) {
    const path = pathOf(route.id, dir), a = path.find((s) => s.id === fromId), b = path.find((s) => s.id === toId);
    if (!a || !b || a.min >= b.min) continue;
    departures(route, dir, now).filter((t) => t.status !== 'completed' && eta(t, a.min) > now + MIN).sort((x, y) => eta(x, a.min) - eta(y, a.min)).slice(0, 3)
      .forEach((t) => out.push(offer(user, route, t, path, a, b)));
  }
  return out.sort((x, y) => x.depAt - y.depAt).slice(0, 9);
}
function offer(user, route, t, path, a, b) {
  const student = studentEligible(user, t.date);
  return { route: route.id, busNo: route.bus_no, dir: t.dir, date: t.date, dep: t.dep_min, via: summary(path.slice(path.indexOf(a), path.indexOf(b) + 1)),
    from: a, to: b, depAt: eta(t, a.min), arrAt: eta(t, b.min), fare: fareFor(b.km - a.km, student), student, seats: seatsLeft(t, path, a.id, b.id),
    path: path.slice(path.indexOf(a), path.indexOf(b) + 1).map(({ name, lat, lng }) => ({ name, lat, lng })) };
}
export function quote(user, q) {
  const route = get('SELECT * FROM routes WHERE id=? AND active=1', Number(q.route) || 0), dir = Number(q.dir) ? 1 : 0, dep = Number(q.dep), date = String(q.date);
  if (!route || !/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isInteger(dep) || dep < route.first_min || dep > route.last_min || (dep - route.first_min) % route.headway) throw new Oops(404, 'That departure does not exist');
  if (Math.abs(dayStart(date) - Date.now()) > 3 * 864e5) throw new Oops(400, 'Tickets are sold for today and tomorrow only');
  const path = pathOf(route.id, dir), a = path.find((s) => s.id === Number(q.from)), b = path.find((s) => s.id === Number(q.to));
  if (!a || !b || a.min >= b.min) throw new Oops(400, 'This bus does not go that way');
  const t = findTrip(route.id, dir, date, dep) || virtual(route.id, dir, date, dep);
  if (t.status === 'completed' || eta(t, a.min) <= Date.now()) throw new Oops(409, 'This bus has already left your stop. Please pick another one.');
  return offer(user, route, t, path, a, b);
}
export function book(user, q) {
  return tx(() => {
    sweep(); const o = quote(user, q);
    if (!o.seats) throw new Oops(409, 'This bus is full. Please pick another one.');
    if (get(`SELECT COUNT(*) n FROM tickets WHERE user_id=? AND status IN('pending','reserved')`, user.id).n >= 5) throw new Oops(429, 'You have several unpaid tickets. Pay or cancel them first.');
    const t = ensureTrip(o.route, o.dir, o.date, o.dep);
    let code; do code = String(randomInt(100000000, 1000000000)); while (get('SELECT 1 FROM tickets WHERE code=?', code));
    const id = run('INSERT INTO tickets(code,share,user_id,trip_id,from_stop,to_stop,fare,student,status,created) VALUES(?,?,?,?,?,?,?,?,?,?)',
      code, token(12), user.id, t.id, o.from.id, o.to.id, o.fare, o.student ? 1 : 0, q.mode === 'cash' ? 'reserved' : 'pending', Date.now()).lastInsertRowid;
    return get('SELECT * FROM tickets WHERE id=?', id);
  });
}
export const tripOf = (ticket) => get('SELECT t.*, r.bus_no, b.plate, u.name driver FROM trips t JOIN routes r ON r.id=t.route_id LEFT JOIN buses b ON b.id=t.bus_id LEFT JOIN users u ON u.id=b.driver_id WHERE t.id=?', ticket.trip_id);
export const VALID_FOR = 30 * MIN, HOLD = 10 * MIN;
export function ticketView(k) {
  const t = tripOf(k), path = pathOf(t.route_id, t.dir), a = path.find((s) => s.id === k.from_stop), b = path.find((s) => s.id === k.to_stop);
  const pay = get('SELECT provider,account FROM payments WHERE ticket_id=? ORDER BY id LIMIT 1', k.id);
  const seg = path.slice(path.indexOf(a), path.indexOf(b) + 1);
  return { id: k.id, code: k.code, share: k.share, status: k.status, fare: k.fare, student: !!k.student, checkedAt: k.checked_at, created: k.created,
    busNo: t.bus_no, plate: t.plate, tripId: t.id, date: t.date, via: summary(seg), from: a, to: b, depAt: eta(t, a.min), arrAt: eta(t, b.min),
    validUntil: eta(t, a.min) + VALID_FOR, holdUntil: k.created + HOLD, pay: pay || null, path: seg.map(({ name, lat, lng }) => ({ name, lat, lng })) };
}
/** Move tickets and trips on when time has passed. Runs before reads, so nothing depends on the timer alone. */
export function sweep(now = Date.now()) {
  tx(() => {
    for (const t of all("SELECT * FROM trips WHERE status='running'")) {
      const total = pathOf(t.route_id, t.dir).at(-1).min;
      if (progress(t, now) > total + 60) endTrip(t, now);
    }
    for (const k of all(`SELECT * FROM tickets WHERE status IN('pending','reserved','valid','active')`)) {
      const t = get('SELECT * FROM trips WHERE id=?', k.trip_id), path = pathOf(t.route_id, t.dir);
      const at = (id) => eta(t, path.find((s) => s.id === id).min); let next = null;
      if (k.status === 'pending' && now > k.created + HOLD) next = 'cancelled';
      else if (k.status === 'reserved' && now > at(k.from_stop) + 5 * MIN) next = 'expired';
      else if (k.status === 'valid' && now > at(k.from_stop) + VALID_FOR) next = 'expired';
      else if (k.status === 'active' && now > at(k.to_stop) + (t.status === 'running' ? 2 * MIN : 0)) next = 'completed';
      if (next) run('UPDATE tickets SET status=?, ended_at=? WHERE id=?', next, now, k.id);
    }
  });
}
export function endTrip(t, now = Date.now()) {
  run("UPDATE trips SET status='completed', ended_at=? WHERE id=?", now, t.id);
  run("UPDATE tickets SET status='completed', ended_at=? WHERE trip_id=? AND status='active'", now, t.id);
  run("UPDATE tickets SET status='expired', ended_at=? WHERE trip_id=? AND status IN('reserved','valid')", now, t.id);
  run("UPDATE tickets SET status='cancelled', ended_at=? WHERE trip_id=? AND status='pending'", now, t.id);
}
export const passengersOf = (tripId) => all(`SELECT DISTINCT user_id FROM tickets WHERE trip_id=? AND status IN${OPEN}`, tripId).map((r) => r.user_id);
export const notify = (userId, body) => run('INSERT INTO notifications(user_id,body,created) VALUES(?,?,?)', userId, body, Date.now());

/** One-change suggestions when no direct bus exists. */
export function viaOneChange(fromId, toId) {
  const lines = all('SELECT * FROM routes WHERE active=1').flatMap((r) => [0, 1].map((d) => ({ no: r.bus_no, path: pathOf(r.id, d) }))), out = [];
  for (const a of lines) {
    const i = a.path.findIndex((s) => s.id === fromId); if (i < 0) continue;
    for (const b of lines) {
      const j = b.path.findIndex((s) => s.id === toId); if (j < 0 || a.no === b.no) continue;
      for (const s of a.path.slice(i + 1)) {
        const m = b.path.findIndex((x) => x.id === s.id);
        if (m >= 0 && m < j) out.push({ first: a.no, second: b.no, at: { id: s.id, name: s.name }, min: s.min - a.path[i].min + b.path[j].min - b.path[m].min });
      }
    }
  }
  const seen = new Set();
  return out.sort((x, y) => x.min - y.min).filter((o) => !seen.has(o.first + o.second) && seen.add(o.first + o.second)).slice(0, 3);
}
