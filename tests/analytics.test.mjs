// Phase 6: reliability, utilization, fuel, productivity and engine state.
// Run with: npm test   and   TEST_DATABASE_URL=postgres://... npm test   (creates and replaces a database named baseera_analytics_test)
import test from 'node:test';
import assert from 'node:assert/strict';
import { basisHours, reliability, utilization, productivity, engineState, fleetTotals } from '../api/_analytics.js';
import { startTraccar, startBaseera, freshDatabase } from './helpers.mjs';

const P = { fromMs: Date.parse('2026-12-01T00:00:00Z'), toMs: Date.parse('2026-12-31T00:00:00Z') };
const wo = (type, opened, downtimeH, extra = {}) => ({ type, opened, downtimeH, cost: 100, status: 'closed', ...extra });

test('definitions: reliability', () => {
  const r = reliability([wo('BD', '2026-12-02T08:00:00Z', 10), wo('CM', '2026-12-03T08:00:00Z', 5), wo('PM', '2026-12-04T08:00:00Z', 5, { status: 'open' }),
    wo('BD', '2026-11-30T08:00:00Z', 50)], P, 720);
  assert.deepEqual([r.failures, r.repairDownH, r.plannedDownH, r.availability, r.mtbfH, r.mttrH, r.cost, r.openWorkOrders], [2, 15, 5, 97.2, 350, 7.5, 300, 1]);
  const none = reliability([wo('PM', '2026-12-04T08:00:00Z', 4)], P, 720);
  assert.deepEqual([none.failures, none.mtbfH, none.mttrH, none.availability], [0, null, null, 99.4]);
  assert.equal(reliability([wo('BD', '2026-12-02T00:00:00Z', 9999)], P, 720).availability, 0, 'downtime capped at the period');
  assert.deepEqual(basisHours(30, 10), { hours: 300, basis: 'planned' });
  assert.deepEqual(basisHours(30), { hours: 720, basis: 'calendar' });
});
test('definitions: utilization, fuel and productivity never fill in missing data', () => {
  const u = utilization({ engineHours: 100 * 3600000, distance: 2000000, spentFuel: 300 }, 300);
  assert.deepEqual([u.engineHours, u.utilization, u.distanceKm, u.fuelL, u.fuelPer100Km, u.fuelPerHour], [100, 33.3, 2000, 300, 15, 3]);
  const n = utilization({ engineHours: 0, distance: 50000, spentFuel: 0 }, 720);
  assert.deepEqual([n.engineHours, n.utilization, n.fuelL, n.reason], [null, null, null, 'engine hours not reported']);
  assert.equal(utilization(null, 720).reason, 'no report');
  const loads = [{ date: '2026-12-05T00:00:00Z', tonnage: 40, trips: 1 }, { date: '2026-12-06T00:00:00Z', tonnage: 60, trips: 2 }, { date: '2027-01-02T00:00:00Z', tonnage: 99, trips: 1 }];
  assert.deepEqual(productivity(loads, P, 50, 30), { loads: 2, loadsWithoutTonnage: 0, tonnage: 100, trips: 3, tonnagePerTrip: 33.33, targetTonnage: 1500, percent: 6.7, reason: null });
  assert.deepEqual([productivity(loads, P, null, 30).percent, productivity(loads, P, null, 30).reason], [null, 'no tonnage target for this vehicle']);
  const e = engineState({ signals: { coolantTemp: { value: 110, quality: 'ok' }, fuelLevel: { value: 140, quality: 'out_of_range' } }, faults: [] }, 105);
  assert.deepEqual([e.overheating, e.badSignals], [true, ['fuelLevel']]);
  assert.equal(engineState(null, 105).coolantTemp, null);
});

// Finding 10 of the launch review: a figure nobody entered is missing, never 0 or 100%.
test('a breakdown with no downtime hours, or a vehicle with no loads, shows as missing, not 100% or 0%', () => {
  const r = reliability([wo('BD', '2026-12-02T08:00:00Z', null), wo('BD', '2026-12-03T08:00:00Z', 4), wo('PM', '2026-12-04T08:00:00Z', 2)], P, 720);
  assert.deepEqual([r.failures, r.failuresWithoutHours, r.missingHours, r.availability, r.mtbfH, r.mttrH], [2, 1, 1, null, null, null]);
  assert.match(r.reason, /missing on 1/);
  const pm = reliability([wo('PM', '2026-12-04T08:00:00Z', ''), wo('BD', '2026-12-03T08:00:00Z', 4)], P, 720);
  assert.deepEqual([pm.availability, pm.mtbfH, pm.mttrH], [null, null, 4], 'MTTR is known when every failure has hours');
  const cost = reliability([wo('CM', '2026-12-02T08:00:00Z', 1, { cost: null })], P, 720);
  assert.deepEqual([cost.cost, cost.missingCost], [0, 1]);
  const none = productivity([], P, 50, 30);
  assert.deepEqual([none.tonnage, none.percent, none.reason], [null, null, 'no load records in the period']);
  const gap = productivity([{ date: '2026-12-05T00:00:00Z', tonnage: null, trips: 1 }, { date: '2026-12-06T00:00:00Z', tonnage: 30, trips: 1 }], P, 50, 30);
  assert.deepEqual([gap.loadsWithoutTonnage, gap.tonnage, gap.percent, gap.tonnagePerTrip], [1, 30, null, null]);
  const row = (rel, prod) => ({ basisHours: 720, reliability: { cost: 0, missingCost: 0, ...rel }, utilization: { engineHours: null }, productivity: prod, engine: { faults: [] } });
  const fleet = fleetTotals([row(r, none), row(reliability([wo('BD', '2026-12-02T08:00:00Z', 72)], P, 720), productivity([{ date: '2026-12-05T00:00:00Z', tonnage: 150, trips: 1 }], P, 50, 30))]);
  assert.deepEqual([fleet.availability, fleet.vehiclesWithDowntimeHours, fleet.failures, fleet.failuresWithoutHours, fleet.mttrH, fleet.productivity, fleet.vehiclesWithTarget],
    [90, 1, 3, 1, 72, 10, 1], 'fleet figures use only vehicles whose figure is known, and say how many');
});

async function suite(t, env) {
  const traccar = await startTraccar(), s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, ENGINE_COOLANT_MAX: '80', ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const [admin, a, b, disp] = await Promise.all([1, 2, 3, 5].map(s.login));
  const ok = async (cookie, path, body) => { const r = await s.call(path, { cookie, body }); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
  const put = (cookie, ...changes) => s.call('/api/store', { cookie, body: { op: 'put', changes } });
  const report = (cookie, extra = '') => s.call('/api/analytics?from=2026-12-01T00:00:00Z&to=2026-12-31T00:00:00Z' + extra, { cookie });

  await t.test('setup: company, vehicle with targets, device installed, work orders and loads', async () => {
    const co = (await ok(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co A' } })).id;
    await ok(admin, '/api/tenants', { op: 'member', userId: 2, tenantId: co, role: 'tenant_admin' });
    await ok(admin, '/api/tenants', { op: 'member', userId: 5, tenantId: co, role: 'dispatcher' });
    await ok(admin, '/api/registry', { op: 'import', rows: [{ imei: '350000000000014' }] });
    await ok(admin, '/api/registry', { op: 'link' });
    const truck = (await ok(a, '/api/registry', { op: 'saveAsset', asset: { name: 'Truck A1', targetTonnagePerDay: 50, plannedHoursPerDay: 10 } })).asset;
    assert.deepEqual([truck.targetTonnagePerDay, truck.plannedHoursPerDay], [50, 10]);
    assert.equal((await s.call('/api/registry', { cookie: a, body: { op: 'saveAsset', asset: { name: 'x', plannedHoursPerDay: 30 } } })).status, 400);
    for (const [to, extra] of [['assigned', { tenantId: co }], ['installed', { assetId: truck.id }], ['active', {}]]) await ok(admin, '/api/registry', { op: 'move', deviceId: 1, to, ...extra });
    const w = (id, type, opened, downtimeH) => ({ c: 'workOrders', r: { id, deviceId: 1, type, status: 'closed', opened, downtimeH, cost: 500, desc: 'x' } });
    assert.equal((await put(a, w('WO-1', 'BD', '2026-12-05T08:00:00Z', 10), w('WO-2', 'PM', '2026-12-06T08:00:00Z', 5))).status, 200);
    const load = (id, date, tonnage) => ({ c: 'loads', r: { id, deviceId: 1, date, tonnage, trips: 1, source: 'weighbridge', ticketNo: 'T' + id } });
    assert.equal((await put(disp, load('L-1', '2026-12-05T10:00:00Z', 40), load('L-2', '2026-12-06T10:00:00Z', 60))).status, 200, 'dispatchers record loads');
    assert.equal((await put(disp, w('WO-3', 'BD', '2026-12-07T08:00:00Z', 1))).status, 403, 'but not maintenance');
    assert.equal((await put(disp, { c: 'loads', r: { id: 'L-X', deviceId: 2, date: '2026-12-05T10:00:00Z', tonnage: 1 } })).status, 403, 'only their own vehicles');
  });
  await t.test('a company sees its vehicle with every figure and where it came from', async () => {
    const r = (await report(a)).json;
    assert.deepEqual(r.vehicles.map(v => v.deviceId), [1]);
    const v = r.vehicles[0];
    assert.deepEqual([v.basis, v.basisHours], ['planned', 300]);
    assert.deepEqual([v.reliability.failures, v.reliability.availability, v.reliability.mtbfH, v.reliability.mttrH, v.reliability.cost], [1, 95, 285, 10, 1000]);
    assert.equal('upH' in v.reliability, false);
    assert.deepEqual([v.utilization.engineHours, v.utilization.utilization, v.utilization.fuelPer100Km, v.utilization.fuelSource], [100, 33.3, 15, 'fuel level drop (Traccar)']);
    assert.deepEqual([v.productivity.tonnage, v.productivity.targetTonnage, v.productivity.percent], [100, 1500, 6.7]);
    assert.deepEqual([v.engine.coolantTemp, v.engine.overheating, v.engine.faults.length], [88, true, 2]);
    assert.equal(r.partial, false);
  });
  await t.test('the administrator sees the fleet; missing data stays missing', async () => {
    const r = (await report(admin)).json, b1 = r.vehicles.find(v => v.deviceId === 2);
    assert.deepEqual([b1.basis, b1.basisHours, b1.utilization.engineHours, b1.utilization.reason, b1.utilization.fuelL], ['calendar', 720, null, 'engine hours not reported', null]);
    assert.deepEqual([b1.productivity.percent, b1.reliability.availability, b1.reliability.mtbfH], [null, 100, null]);
    assert.deepEqual([r.fleet.vehicles, r.fleet.availability, r.fleet.utilization, r.fleet.vehiclesWithEngineHours, r.fleet.productivity, r.fleet.vehiclesWithTarget, r.fleet.failures],
      [2, 98.5, 33.3, 1, 6.7, 1, 1]);
    assert.deepEqual((await report(b)).json.vehicles.map(v => v.deviceId), [2]);
    assert.deepEqual((await report(admin, '&deviceId=2')).json.vehicles.map(v => v.deviceId), [2]);
  });
  await t.test('limits and errors', async () => {
    assert.equal((await s.call('/api/analytics?from=2026-12-01T00:00:00Z&to=2026-12-31T00:00:00Z')).status, 401);
    assert.equal((await s.call('/api/analytics?from=2025-01-01T00:00:00Z&to=2026-12-31T00:00:00Z', { cookie: a })).status, 400);
    assert.equal((await report(a, '&deviceId=x')).status, 400);
    const long = (await s.call('/api/analytics?from=2026-06-01T00:00:00Z&to=2026-12-31T00:00:00Z', { cookie: a })).json;
    assert.equal(long.vehicles[0].utilization.utilization, null); assert.match(long.notes.join(), /92/);
    traccar.broken = true; const p = (await report(a)).json; traccar.broken = false;
    assert.equal(p.partial, true); assert.equal(p.vehicles[0].reliability.failures, 1, 'store figures still come back');
  });
  await t.test('a work order saved with empty hours stays empty and the report says it is missing', async () => {
    const r0 = (await report(admin)).json, v2 = r0.vehicles.find(v => v.deviceId === 2);
    assert.deepEqual([v2.productivity.percent, v2.productivity.tonnage], [null, null]);
    assert.equal((await put(a, { c: 'workOrders', r: { id: 'WO-9', deviceId: 1, type: 'BD', status: 'open', opened: '2026-12-08T08:00:00Z', downtimeH: '', cost: '', desc: 'x' } })).status, 200);
    const r = (await report(a)).json, v = r.vehicles[0];
    assert.deepEqual([v.reliability.failures, v.reliability.failuresWithoutHours, v.reliability.availability, v.reliability.mtbfH, v.reliability.mttrH, v.reliability.missingCost, v.reliability.cost],
      [2, 1, null, null, null, 1, 1000]);
    assert.deepEqual([r.fleet.availability, r.fleet.failuresWithoutHours, r.fleet.workOrdersWithoutCost], [null, 1, 1]);
  });
}
test('analytics: JSON file', t => suite(t, {}));
test('analytics: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  suite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_analytics_test') }));
test('screens: the maintenance screen keeps empty hours and cost empty and says «ناقص بيانات»', async () => {
  const { readFile } = await import('node:fs/promises');
  const views = await readFile(new URL('../assets/platform-views.js', import.meta.url), 'utf8');
  assert.doesNotMatch(views, /\+x\.downtimeH \|\| 0|\+f\.get\('downtimeH'\) \|\| 0|w\.downtimeH \?\? 0/, 'no empty hours turned into 0');
  assert.match(views, /ناقص بيانات/);
  assert.match(views, /من غير ساعات/, 'the count of breakdowns without hours is shown');
});
