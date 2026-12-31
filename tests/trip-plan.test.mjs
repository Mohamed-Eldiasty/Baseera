// Comparison item 13: trip plans against what happened. Stops are reached only from the vehicle's own Traccar positions;
// a stop the device sent nothing after is unknown, never "not reached"; a company only sees and changes its own plans.
import test from 'node:test';
import assert from 'node:assert/strict';
import { matchPlan, metres, windowOf } from '../api/_trips.js';
import { cleanPlan } from '../api/_view-trips.js';
import { startTraccar, startBaseera, freshDatabase } from './helpers.mjs';

const M = 60000, T0 = Date.parse('2026-12-20T05:00:00Z');
const at = m => new Date(T0 + m * M).toISOString();
const A = { lat: 26.4, lon: 50.1 }, B = { lat: 26.5, lon: 50.2 }, C = { lat: 26.6, lon: 50.3 };
const pos = (p, m, extra = {}) => ({ deviceId: 1, latitude: p.lat, longitude: p.lon, fixTime: at(m), valid: true, ...extra });
const away = { lat: 26.0, lon: 49.0 };

test('stops reached in order from positions, with delay and time stayed', () => {
  const plan = { stops: [{ name: 'A', ...A, planned: at(0) }, { name: 'B', ...B, planned: at(60) }, { name: 'C', ...C, planned: at(120) }] };
  const p = [pos(A, 5), pos(A, 20), pos(away, 30), pos(B, 90), pos(B, 100, { valid: false }), pos(away, 110), pos(away, 200)];
  const r = matchPlan(plan, p, T0 + 300 * M);
  assert.equal(r.stops.map(s => s.state).join(), 'on-time,late,not-reached');
  assert.equal(r.stops.map(s => s.delayMin).join(), '5,30,');
  assert.equal([r.stops[0].dwellMin, r.stops[1].dwellMin].join(), '25,20');
  assert.equal([r.reached, r.late, r.done].join(), '2,2,false');
});

test('a skipped stop does not hide the next one; silence after a stop\'s time is unknown; the future is waiting', () => {
  const plan = { stops: [{ name: 'A', ...A, planned: at(0) }, { name: 'B', ...B, planned: at(60) }, { name: 'C', ...C, planned: at(500) }] };
  const r = matchPlan(plan, [pos(away, 0), pos(B, 30), pos(away, 70)], T0 + 300 * M);
  assert.equal(r.stops.map(s => s.state).join(), 'not-reached,early,waiting');
  const silent = matchPlan({ stops: [{ name: 'A', ...A, planned: at(60) }] }, [pos(away, 10)], T0 + 300 * M);
  assert.equal(silent.stops[0].state, 'unknown', 'the device sent nothing after the stop\'s time');
  assert.ok(Math.abs(metres(A, B) - 14900) < 300);
  assert.equal(windowOf({ stops: [{ planned: at(0) }, { planned: at(60) }] }).to - T0, 7 * 60 * M);
});

test('a plan is cleaned: own vehicle only, real places, times in order, at least one time', () => {
  const s = (o = {}) => ({ name: 'A', lat: 26.4, lon: 50.1, planned: at(0), ...o });
  assert.throws(() => cleanPlan({ deviceId: 9, stops: [s()] }, [1]), /مركباتك/);
  assert.throws(() => cleanPlan({ deviceId: 1, stops: [s({ lat: 0, lon: 0 })] }, [1]), /غير صالح/);
  assert.throws(() => cleanPlan({ deviceId: 1, stops: [s({ lat: '' })] }, [1]), /غير صالح/);
  assert.throws(() => cleanPlan({ deviceId: 1, stops: [s({ planned: at(60) }), s({ planned: at(0) })] }, [1]), /بالترتيب/);
  assert.throws(() => cleanPlan({ deviceId: 1, stops: [s({ planned: '' })] }, [1]), /وقتًا مخططًا/);
  assert.throws(() => cleanPlan({ deviceId: 1, stops: [s({ radiusM: 10 })] }, [1]), /نصف القطر/);
  const ok = cleanPlan({ deviceId: '1', ref: 'Load 7', stops: [s({ driverPhone: '055', lat: '26.4000001' })] }, [1]);
  assert.deepEqual(Object.keys(ok.stops[0]).sort(), ['lat', 'lon', 'name', 'planned', 'radiusM']);
  assert.equal([ok.deviceId, ok.ref, ok.stops[0].lat].join(), '1,Load 7,26.4');
});

async function suite(t, env) {
  const traccar = await startTraccar(), s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const [admin, a, b, viewer] = await Promise.all([1, 2, 3, 4].map(s.login));
  const json = async (cookie, path, body) => { const r = await s.call(path, { cookie, body }); assert.equal(r.status, 200, path + ' ' + JSON.stringify(r.json)); return r.json; };
  const save = (cookie, trip) => s.call('/api/trips', { cookie, body: { op: 'save', trip } });
  const plan = (deviceId, ref) => ({ deviceId, ref, stops: [{ name: 'Quarry', ...A, planned: at(0) }, { name: 'Site', ...B, planned: at(60) }] });
  let id;
  await t.test('only the company\'s editors save a plan, for their own vehicle', async () => {
    const coA = (await json(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co A' } })).id, coB = (await json(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co B' } })).id;
    for (const [userId, tenantId, role] of [[2, coA, 'tenant_admin'], [4, coA, 'viewer'], [3, coB, 'tenant_admin']]) await json(admin, '/api/tenants', { op: 'member', userId, tenantId, role });
    assert.equal((await save(viewer, plan(1, 'x'))).status, 403);
    assert.equal((await save(admin, plan(1, 'x'))).status, 403, 'plans belong to a company');
    assert.equal((await save(a, plan(2, 'x'))).status, 400, 'not A\'s vehicle');
    const r = await save(a, plan(1, 'Load 7')); assert.equal(r.status, 200, JSON.stringify(r.json)); id = r.json.trip.id;
    assert.equal((await save(b, { ...plan(2, 'x'), id })).status, 404, 'B cannot change A\'s plan');
    assert.equal((await s.call('/api/trips', { cookie: b, body: { op: 'cancel', id } })).status, 404);
  });
  await t.test('the day\'s plans with what happened, for the company only', async () => {
    traccar.route = [pos(A, 3), pos(away, 20), pos(B, 95), pos(away, 120)].concat([{ ...pos(A, 3), deviceId: 2 }]);
    const r = await json(a, '/api/trips?date=2026-12-20');
    assert.equal(r.trips.length, 1); assert.equal(r.canEdit, true);
    assert.equal(r.trips[0].stops.map(x => x.state).join(), 'on-time,late');
    assert.equal(r.trips[0].stops[1].delayMin, 35);
    assert.equal((await json(a, '/api/trips?date=2026-12-21')).trips.length, 0, 'another day');
    assert.equal((await json(viewer, '/api/trips?date=2026-12-20')).canEdit, false, 'a viewer reads');
    assert.equal((await json(b, '/api/trips?date=2026-12-20')).trips.length, 0);
    assert.equal((await s.call('/api/trips?date=2026-02-31', { cookie: a })).status, 400);
    assert.equal((await s.call('/api/trips?date=2026-12-20')).status, 401);
  });
  await t.test('a cancelled plan stays listed, marked cancelled, with no positions read', async () => {
    await json(a, '/api/trips', { op: 'cancel', id });
    const r = await json(a, '/api/trips?date=2026-12-20');
    assert.equal([r.trips[0].cancelled, 'state' in r.trips[0].stops[0]].join(), 'true,false');
    traccar.route = null;
  });
}
test('trip plans: JSON file', t => suite(t, {}));
test('trip plans: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  suite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_trips_test') }));

test('the trips screen reads live plans, and the demo stays', async () => {
  const { readFileSync } = await import('node:fs'), vm = await import('node:vm');
  const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
  assert.match(app, /function rTrips\(\)\{\n if\(S\.source!=='demo'\)\{tpLive\(\);return\}\n genTrips\(\)/);
  const code = app.slice(app.indexOf('var TPST='), app.indexOf('function tpRow('));
  const c = vm.createContext({ T: a => a, esc: x => String(x), num: v => String(v), chipH: (k, x) => '<' + k + ':' + x + '>', fDT: () => 'D', fT: () => 'H' });
  vm.runInContext(code, c);
  assert.match(c.tpStop({ name: 'Site', planned: at(60), arrived: at(95), left: null, dwellMin: null, delayMin: 35, state: 'late' }), /\+35 د.*<sv-crit:متأخرة>/);
  assert.match(c.tpStop({ name: 'Site', planned: at(60), state: 'unknown' }), /<sv-warn:غير معروف: الجهاز لم يرسل بعد موعدها>/);
});
