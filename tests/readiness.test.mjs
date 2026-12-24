// Phase 8: regulatory readiness checks on our own data. No regulator is contacted.
// Run with: npm test   and   TEST_DATABASE_URL=postgres://... npm test   (creates and replaces a database named baseera_readiness_test)
import test from 'node:test';
import assert from 'node:assert/strict';
import { companyChecks, vehicleChecks } from '../api/_readiness.js';
import { startTraccar, startBaseera, freshDatabase } from './helpers.mjs';

test('definitions: company and vehicle checks', () => {
  assert.deepEqual(companyChecks({ crNo: '1010101010', vatNo: '300000000000003' }), { crNo: 'ok', vatNo: 'ok' });
  assert.deepEqual(companyChecks({ crNo: '12', vatNo: null }), { crNo: 'invalid', vatNo: 'missing' });
  const asset = { plate: 'أ ب ج 1234', sequenceNo: '123456789', vin: '1HGCM82633A004352' }, now = Date.parse('2026-12-23T10:00:00Z');
  const dev = { status: 'active', traccarId: 1 };
  assert.deepEqual(vehicleChecks(asset, [dev], { 1: '2026-12-23T09:00:00Z' }, now), { checks: { plate: 'ok', sequenceNo: 'ok', vin: 'ok', device: 'ok', linked: 'ok', reporting: 'ok' }, ready: true, missing: [] });
  assert.equal(vehicleChecks({ ...asset, plate: 'ABC 1234' }, [dev], { 1: '2026-12-23T09:00:00Z' }, now).checks.plate, 'ok');
  const bad = vehicleChecks({ plate: '1234', vin: 'IOQ', sequenceNo: null }, [dev, { status: 'installed' }], null, now);
  assert.deepEqual(bad.checks, { plate: 'invalid', sequenceNo: 'missing', vin: 'invalid', device: 'invalid', linked: 'ok', reporting: 'unknown' });
  assert.equal(vehicleChecks(asset, [dev], { 1: '2026-12-20T09:00:00Z' }, now).checks.reporting, 'missing', 'silent for more than a day');
  assert.deepEqual(vehicleChecks(asset, [], {}, now).missing, ['device', 'linked', 'reporting']);
});

async function suite(t, env) {
  const traccar = await startTraccar(), s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const [admin, a, b, disp] = await Promise.all([1, 2, 3, 5].map(s.login));
  const ok = async (cookie, path, body) => { const r = await s.call(path, { cookie, body }); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
  let coA;
  await t.test('setup', async () => {
    coA = (await ok(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co A', crNo: '1010101010', vatNo: '300000000000003' } })).id;
    const coB = (await ok(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co B' } })).id;
    await ok(admin, '/api/tenants', { op: 'member', userId: 2, tenantId: coA, role: 'tenant_admin' });
    await ok(admin, '/api/tenants', { op: 'member', userId: 5, tenantId: coA, role: 'dispatcher' });
    await ok(admin, '/api/tenants', { op: 'member', userId: 3, tenantId: coB, role: 'fleet_manager' });
    await ok(admin, '/api/registry', { op: 'import', rows: [{ imei: '350000000000014' }] });
    await ok(admin, '/api/registry', { op: 'link' });
    assert.equal((await s.call('/api/registry', { cookie: a, body: { op: 'saveAsset', asset: { name: 'x', sequenceNo: '12a' } } })).status, 400);
    const truck = (await ok(a, '/api/registry', { op: 'saveAsset', asset: { name: 'Truck A1', plate: 'أ ب ج 1234', sequenceNo: '123456789', vin: '1hgcm82633a004352', plateType: 'نقل خاص' } })).asset;
    assert.deepEqual([truck.sequenceNo, truck.plateType, truck.vin], ['123456789', 'نقل خاص', '1HGCM82633A004352']);
    await ok(a, '/api/registry', { op: 'saveAsset', asset: { name: 'Loader A2' } });
    await ok(b, '/api/registry', { op: 'saveAsset', asset: { name: 'Truck B1', plate: '1234' } });
    for (const [to, extra] of [['assigned', { tenantId: coA }], ['installed', { assetId: truck.id }], ['active', {}]]) await ok(admin, '/api/registry', { op: 'move', deviceId: 1, to, ...extra });
  });
  await t.test('each company sees its own vehicles and what is missing', async () => {
    const r = (await s.call('/api/readiness', { cookie: a })).json;
    assert.match(r.integration.note, /No connection to any regulator/);
    assert.deepEqual(r.companies.map(c => c.name), ['Co A']);
    const [c] = r.companies;
    assert.deepEqual([c.companyReady, c.ready, c.total], [true, 1, 2]);
    assert.deepEqual(c.vehicles.find(v => v.name === 'Loader A2').missing, ['plate', 'sequenceNo', 'vin', 'device', 'linked', 'reporting']);
    const rb = (await s.call('/api/readiness', { cookie: b })).json.companies[0];
    assert.deepEqual([rb.checks, rb.vehicles[0].checks.plate], [{ crNo: 'missing', vatNo: 'missing' }, 'invalid']);
  });
  await t.test('staff see everything; others are refused', async () => {
    const r = (await s.call('/api/readiness', { cookie: admin })).json;
    assert.deepEqual([r.companies.length, r.totals.vehicles, r.totals.ready, r.traccarChecked], [2, 3, 1, true]);
    assert.equal((await s.call('/api/readiness', { cookie: disp })).status, 403);
    assert.equal((await s.call('/api/readiness')).status, 401);
    assert.equal((await s.call('/api/readiness', { cookie: admin, body: {} })).status, 405);
    traccar.devicesBroken = true; const p = (await s.call('/api/readiness', { cookie: a })).json; traccar.devicesBroken = false;
    assert.deepEqual([p.traccarChecked, p.companies[0].vehicles.find(v => v.name === 'Truck A1').checks.reporting], [false, 'unknown']);
  });
}
test('readiness: JSON file', t => suite(t, {}));
test('readiness: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  suite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_readiness_test') }));
