import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'bdbus-')); process.env.PORT = '0';
const { server } = await import('../server/index.js');
const T = await import('../server/transit.js'); const db = await import('../server/db.js');
if (!server.listening) await new Promise((r) => server.once('listening', r));
const base = `http://localhost:${server.address().port}/api`;
test.after(() => server.close());
// Freeze to noon in Dhaka so results do not depend on when the tests run.
const noon = T.dayStart(T.dateKey()) + 12 * 3600e3 + 30e3, real = Date.now; let clock = noon; Date.now = () => clock;
test.after(() => { Date.now = real; });
const mins = (n) => { clock += n * 60000; };
function client() {
  let jar = '';
  return async (method, path, body, raw) => {
    const r = await fetch(base + path, { method, headers: { 'X-BDBus': '1', cookie: jar, 'Content-Type': raw || 'application/json' }, body: raw ? body : body && JSON.stringify(body) });
    for (const c of r.headers.getSetCookie()) jar = c.split(';')[0];
    return { s: r.status, d: await r.json().catch(() => null) };
  };
}
const as = async (who) => { const c = client(); assert.equal((await c('POST', '/login', { who, password: 'Demo123' })).s, 200); return c; };
const stop = (n) => db.get('SELECT id FROM stops WHERE name=?', n).id;
const pick = async (c, a = 'Azampur', b = 'Mohakhali', no = '121') => { const { d } = await c('GET', `/search?from=${stop(a)}&to=${stop(b)}`); const o = d.buses.find((x) => x.busNo === no); return { ...o, q: { route: o.route, dir: o.dir, date: o.date, dep: o.dep, from: stop(a), to: stop(b) } }; };

test('fares match the design', async () => {
  const c = await as('01700000006');
  assert.equal((await pick(c)).fare, 20); assert.equal((await pick(c, 'Azampur', 'Banani')).fare, 15);
  const back = await pick(c, 'Mohakhali', 'Azampur'); assert.equal(back.dir, 1); assert.equal(back.fare, 20);
  const none = await c('GET', `/search?from=${stop('Gabtoli')}&to=${stop('Azampur')}`); assert.equal(none.d.buses.length, 0); assert.ok(none.d.change.length);
});
test('sign up rules, duplicate, wrong password, request header', async () => {
  const c = client(), b = { type: 'student', name: 'A', phone: '+88 01811111111', studentId: '1', university: 'X', password: 'abc' };
  assert.equal((await c('POST', '/signup', b)).s, 400); assert.equal((await c('POST', '/signup', { ...b, password: 'Abc123' })).s, 200);
  assert.equal((await client()('POST', '/signup', { ...b, password: 'Abc123' })).s, 409);
  assert.equal((await client()('POST', '/login', { who: '01811111111', password: 'no' })).s, 401);
  assert.equal((await fetch(base + '/guest', { method: 'POST' })).status, 403); assert.equal((await client()('GET', '/tickets')).s, 401);
});
test('student fare is for one trip a day', async () => {
  const c = await as('01700000005'), o = await pick(c); assert.equal(o.fare, 10); assert.equal(o.student, true);
  const k = (await c('POST', '/tickets', { ...o.q, mode: 'cash' })).d; assert.equal((await pick(c)).fare, 20);
  await c('POST', `/tickets/${k.id}/cancel`); assert.equal((await pick(c)).fare, 10);
});
test('digital payment, journey, longer destination, sharing, completion', async () => {
  const c = await as('01700000006'), o = await pick(c), k = (await c('POST', '/tickets', { ...o.q, mode: 'digital' })).d; assert.equal(k.status, 'pending');
  assert.equal((await c('POST', `/tickets/${k.id}/pay`, { provider: 'nagad', account: '123' })).s, 400);
  const other = await as('01700000005'); assert.equal((await other('GET', `/tickets/${k.id}`)).s, 404); assert.equal((await other('POST', `/tickets/${k.id}/pay`, { provider: 'visa', account: '4242' })).s, 404);
  assert.equal((await c('POST', `/tickets/${k.id}/pay`, { provider: 'nagad', account: '01712345678' })).d.status, 'valid');
  assert.equal((await c('POST', `/tickets/${k.id}/pay`, { provider: 'nagad', account: '01712345678' })).s, 409);
  while (o.depAt - clock > 10 * 60000) mins(5);
  assert.equal((await c('POST', `/tickets/${k.id}/start`)).d.status, 'active');
  const q = (await c('GET', `/tickets/${k.id}/change?to=${stop('Farmgate')}`)).d; assert.ok(q.extra > 0);
  assert.equal((await c('POST', `/tickets/${k.id}/change`, { to: stop('Farmgate'), extra: 0, provider: 'visa', account: '4242' })).s, 409);
  const n = (await c('POST', `/tickets/${k.id}/change`, { to: stop('Farmgate'), extra: q.extra, provider: 'visa', account: '4242' })).d; assert.equal(n.to.name, 'Farmgate'); assert.equal(n.fare, 20 + q.extra);
  assert.equal((await c('GET', `/tickets/${k.id}/change?to=${stop('Tongi')}`)).s, 400);
  const t = (await client()('GET', `/track/${k.share}`)); assert.equal(t.s, 200); assert.ok(!JSON.stringify(t.d).includes('Demo Passenger'));
  mins(90); assert.equal((await c('GET', `/tickets/${k.id}`)).d.status, 'completed'); assert.equal((await c('GET', '/payments')).d.length, 2);
});
test('unpaid holds are released and unused tickets expire', async () => {
  const c = await as('01700000006'), o = await pick(c), k = (await c('POST', '/tickets', { ...o.q, mode: 'digital' })).d, r = (await c('POST', '/tickets', { ...o.q, mode: 'cash' })).d;
  mins(11); assert.equal((await c('GET', `/tickets/${k.id}`)).d.status, 'cancelled'); mins(30); assert.equal((await c('GET', `/tickets/${r.id}`)).d.status, 'expired');
});
test('seats run out', async () => {
  const c = await as('01700000006'), o = await pick(c); db.run("UPDATE settings SET value='1' WHERE key='default_capacity'");
  const k = (await c('POST', '/tickets', { ...o.q, mode: 'cash' })).d; assert.equal((await c('POST', '/tickets', { ...o.q, mode: 'cash' })).s, 409);
  await c('POST', `/tickets/${k.id}/cancel`); assert.equal((await c('POST', '/tickets', { ...o.q, mode: 'cash' })).s, 200); db.run("UPDATE settings SET value='40' WHERE key='default_capacity'");
});
test('driver trip: start, cash, check, repeat check, delay, GPS, end', async () => {
  mins(60); const d = await as('01700000002'), c = await as('01700000006'), a = await as('01700000001');
  // Book on the slot the driver is about to take.
  const slot = db.get("SELECT * FROM routes WHERE bus_no='121'"), now = Math.round((clock - T.dayStart(T.dateKey())) / 60000);
  const dep = slot.first_min + Math.round((now - slot.first_min) / slot.headway) * slot.headway;
  const book = () => c('POST', '/tickets', { route: slot.id, dir: 0, date: T.dateKey(), dep, from: stop('Azampur'), to: stop('Mohakhali'), mode: 'cash' });
  const k = (await book()).d, k2 = (await book()).d; assert.equal(k.status, 'reserved');
  assert.equal((await d('POST', '/driver/check', { code: k.code })).s, 409);
  const s = (await d('POST', '/driver/start', { dir: 0 })).d; assert.equal(s.trip.depMin, dep); assert.equal(s.riders.length, 2); assert.equal((await d('POST', '/driver/start', {})).s, 409);
  assert.equal((await d('POST', '/driver/check', { code: k.code })).d.result, 'unpaid'); assert.equal((await d('POST', '/driver/check', { code: k.code, collect: true })).d.result, 'ok');
  assert.equal((await d('POST', '/driver/check', { code: k.code })).d.result, 'repeat'); assert.equal((await d('POST', '/driver/check', { code: '111111111' })).s, 404);
  assert.equal((await a('POST', `/admin/tickets/${k2.id}/cash`)).s, 200); assert.equal((await a('POST', `/admin/tickets/${k2.id}/cash`)).s, 409);
  const before = (await c('GET', `/tickets/${k.id}`)).d.arrAt; mins(2);
  assert.equal((await d('POST', '/driver/update', { type: 'Tire punctured', delay: 20 })).s, 200);
  const v = (await c('GET', `/tickets/${k.id}`)).d; assert.ok(Math.abs(v.arrAt - before - 20 * 60000) < 2000); assert.ok(v.live.held);
  assert.ok((await c('GET', '/notifications')).d.some((n) => /tire punctured/.test(n.body)));
  assert.equal((await a('GET', '/admin/overview')).d.incidents.length, 1);
  const z = db.get("SELECT * FROM stops WHERE name='Airport'"); assert.equal((await d('POST', '/driver/location', z)).d.used, true);
  const g = (await c('GET', `/tickets/${k.id}`)).d.live; assert.equal(g.source, 'gps'); assert.equal(g.stops.find((x) => x.name === 'Azampur').passed, true); assert.equal(g.stops.find((x) => x.name === 'Banani').passed, false);
  assert.equal((await d('POST', '/driver/location', { lat: 22.3, lng: 91.8 })).d.used, false);
  const e = (await d('POST', '/driver/end')).d; assert.equal(e.trip, null); assert.equal(e.nextDir, 1); assert.equal((await c('GET', `/tickets/${k.id}`)).d.status, 'completed');
});
test('messages, files and who can see them', async () => {
  const c = await as('01700000006'), a = await as('01700000001'), o = await as('01700000005'), png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(30)]);
  const f = (await c('POST', '/files', png, 'image/png')).d; assert.equal((await c('POST', '/files', Buffer.from('<script>alert(1)</script>'), 'image/png')).s, 415);
  assert.equal((await c('POST', '/messages', { body: 'Bag lost', file: f.name })).d.at(-1).file, f.name); assert.equal((await o('POST', '/messages', { body: 'x', file: f.name })).s, 400);
  const st = async (x) => (await x('GET', '/files/' + f.name)).s; assert.equal(await st(c), 200); assert.equal(await st(a), 200); assert.equal(await st(o), 404);
  const u = (await a('GET', '/admin/threads')).d[0]; assert.equal(u.unread, 1); await a('POST', `/admin/threads/${u.id}`, { body: 'Found it' }); assert.equal((await c('GET', '/messages')).d.at(-1).sender, 'authority');
});
test('admin edits keep old tickets readable; roles are enforced', async () => {
  const a = await as('01700000001'), c = await as('01700000006'); assert.equal((await c('GET', '/admin/overview')).s, 403); assert.equal((await c('GET', '/driver')).s, 403); assert.equal((await a('POST', '/tickets', {})).s, 403);
  mins(180); const f = (await a('GET', '/admin/fleet')).d, r = f.routes.find((x) => x.bus_no === '121');
  const e = { id: r.id, busNo: '121', first: 330, last: 1380, headway: 10, stops: r.stops.slice(6).map((s) => s.id) };
  assert.equal((await a('POST', '/admin/routes', { ...e, stops: [] })).s, 400); assert.equal((await a('POST', '/admin/routes', e)).s, 200);
  assert.equal((await c('GET', '/tickets')).s, 200); assert.ok((await c('GET', '/tickets')).d.some((k) => k.from.name === 'Azampur')); assert.equal((await (await as('01700000002'))('GET', '/driver')).d.paths[0].length, r.stops.length - 6);
});
test('saved methods and addresses, guest tickets move to the account', async () => {
  const c = await as('01700000006'); await c('POST', '/methods', { provider: 'nagad', account: '01712345678' }); const m = (await c('POST', '/methods', { provider: 'dbbl', account: '9876' })).d; assert.equal(m.length, 2);
  assert.equal((await c('POST', '/methods', { provider: 'visa', account: '4242424242424242' })).s, 400); assert.equal((await c('DELETE', `/methods/${m[0].id}`)).d[0].isDefault, 1);
  await c('POST', '/addresses', { kind: 'home', stopId: stop('Azampur') }); assert.equal((await c('POST', '/addresses', { kind: 'home', stopId: stop('Banani') })).d.length, 1);
  const g = client(); await g('POST', '/guest'); const o = await pick(g, 'Airport', 'Banani', '171'), k = (await g('POST', '/tickets', { ...o.q, mode: 'cash' })).d; assert.equal((await g('POST', '/methods', { provider: 'nagad', account: '01712345678' })).s, 403);
  await g('POST', '/login', { who: '01700000006', password: 'Demo123' }); assert.equal((await g('GET', `/tickets/${k.id}`)).s, 200);
});
test('password change and reset', async () => {
  const c = await as('01700000005'); assert.equal((await c('POST', '/password', { current: 'bad', password: 'New1234' })).s, 400); assert.equal((await c('POST', '/password', { current: 'Demo123', password: 'New1234' })).s, 200); assert.equal((await c('GET', '/me')).d.user.phone, '01700000005');
  const log = console.log; let line = ''; console.log = (x) => { line = x; }; await client()('POST', '/forgot', { who: '01700000005' }); console.log = log; const code = line.match(/(\d{6})$/)[1];
  assert.equal((await client()('POST', '/forgot/confirm', { who: '01700000005', code: '000000', password: 'Back123' })).s, 400); assert.equal((await client()('POST', '/forgot/confirm', { who: '01700000005', code, password: 'Back123' })).s, 200);
  assert.equal((await client()('POST', '/login', { who: '01700000005', password: 'Back123' })).s, 200); assert.equal((await c('GET', '/me')).d.user, null);
});
