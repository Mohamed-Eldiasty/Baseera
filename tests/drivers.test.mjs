// Item 3: drivers and their scores. Score = 100 - 5 per overspeed - 3 per harsh event, on the driver's own trips only;
// no score with too little driving or when no event was stored; time with no driver stays apart; a company only sees
// and changes its own drivers; no ID number or birth date is ever kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTraccar, startBaseera, freshDatabase } from './helpers.mjs';
import { driverReport, scoreOf, keyOf } from '../api/_drivers.js';

const H = 3600000, T0 = Date.parse('2026-12-20T05:00:00Z');
const at = h => new Date(T0 + h * H).toISOString();
const trip = (deviceId, fromH, toH, km, key) => ({ deviceId, startTime: at(fromH), endTime: at(toH), distance: km * 1000, ...(key !== undefined && { driverUniqueId: key }) });
const ev = (deviceId, h, type, alarm) => ({ deviceId, time: at(h), type, data: alarm ? { alarm } : {} });

test('the score counts only the driver\'s own trips, and says why when there is none', () => {
  const r = driverReport({ eventsStored: true, trips: [trip(1, 0, 2, 120, 'aa01'), trip(1, 3, 4, 60, null), trip(2, 0, 0.5, 5, 'BB02')],
    events: [ev(1, 1, 'deviceOverspeed'), ev(1, 1.5, 'alarm', 'hardBraking'), ev(1, 1.6, 'alarm', 'powerCut'), ev(1, 3.5, 'deviceOverspeed'), ev(1, 2.5, 'alarm', 'hardCornering')],
    driverOf: (c, k) => k === 'AA01' ? { id: 'DRV-x', name: 'Ali' } : null });
  const ali = r.drivers.find(d => d.key === 'AA01'), b = r.drivers.find(d => d.key === 'BB02');
  assert.deepEqual([ali.name, ali.trips, ali.km, ali.hours, ali.overspeed, ali.harsh, ali.score], ['Ali', 1, 120, 2, 1, 1, 92]);
  assert.deepEqual([b.name, b.score, b.noScore], [null, null, 'too_little'], 'half an hour and 5 km is too little to judge');
  assert.deepEqual(r.noDriver, { trips: 1, km: 60, hours: 1, overspeed: 1, harsh: 0 }, 'a trip with no key is never given to anyone');
  assert.deepEqual(r.outsideTrips, { overspeed: 0, harsh: 1 }, 'an event between trips counts for nobody');
  const none = driverReport({ eventsStored: false, trips: [trip(1, 0, 5, 300, 'AA01')], events: [] });
  assert.deepEqual([none.drivers[0].score, none.drivers[0].noScore], [null, 'no_events'], 'no stored events is not a perfect driver');
  assert.equal(scoreOf({ hours: 10, km: 900, overspeed: 30, harsh: 0 }, true).score, 0, 'never below 0');
});

test('a driver key is a short code; zeros, spaces and long text are not keys', () => {
  assert.equal(keyOf('01a2b3c4d5e6f708'), '01A2B3C4D5E6F708');
  for (const bad of ['', '0000000000000000', 'a b', 'x'.repeat(41), null, '1234<5']) assert.equal(keyOf(bad), null, String(bad));
});

test('the same key in two companies names two different drivers', () => {
  const r = driverReport({ eventsStored: true, trips: [trip(1, 0, 2, 100, 'K1'), trip(2, 0, 2, 100, 'K1')], events: [],
    companyOf: d => d === 1 ? 7 : 8, driverOf: (c, k) => ({ id: 'DRV-' + c, name: c === 7 ? 'A' : 'B' }) });
  assert.deepEqual(r.drivers.map(d => d.name).sort(), ['A', 'B']);
});

async function suite(t, env) {
  const traccar = await startTraccar(), s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, FORWARD_SECRET: 'hook-secret', ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const [admin, a, b, viewer, disp] = await Promise.all([1, 2, 3, 4, 5].map(s.login));
  const json = async (cookie, path, body) => { const r = await s.call(path, { cookie, body }); assert.equal(r.status, 200, path + ' ' + JSON.stringify(r.json)); return r.json; };
  const save = (cookie, driver) => s.call('/api/drivers', { cookie, body: { op: 'save', driver } });
  const span = `?from=${at(-24)}&to=${at(24)}`;
  let ali;

  await t.test('only the company admin or fleet manager adds a driver, and only the name and the key are kept', async () => {
    const coA = (await json(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co A' } })).id;
    const coB = (await json(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co B' } })).id;
    for (const [userId, tenantId, role] of [[2, coA, 'tenant_admin'], [4, coA, 'viewer'], [5, coA, 'dispatcher'], [3, coB, 'tenant_admin']])
      await json(admin, '/api/tenants', { op: 'member', userId, tenantId, role });
    const r = await save(a, { name: 'Ali Hassan', key: '01a2b3c4d5e6f708', nationalId: '1012345678', birthDate: '1990-01-01', phone: '0550000000' });
    assert.equal(r.status, 200, JSON.stringify(r.json)); ali = r.json.driver;
    assert.deepEqual(Object.keys(ali).sort(), ['active', 'createdAt', 'date', 'id', 'key', 'name', 'notes', 'tenantId']);
    assert.equal(ali.key, '01A2B3C4D5E6F708');
    assert.equal((await save(disp, { name: 'X', key: 'AB12' })).status, 403);
    assert.equal((await save(viewer, { name: 'X', key: 'AB12' })).status, 403);
    assert.equal((await save(admin, { name: 'X', key: 'AB12' })).status, 403, 'drivers belong to a company');
    assert.equal((await save(a, { name: 'Second', key: '01A2B3C4D5E6F708' })).status, 409, 'one active driver per key in a company');
    assert.equal((await save(b, { name: 'Other company', key: '01A2B3C4D5E6F708' })).status, 200, 'another company may use the same key');
    assert.equal((await save(b, { id: ali.id, name: 'Taken', key: 'FF01' })).status, 404, 'B cannot change A\'s driver');
    assert.equal((await save(a, { name: 'No key', key: '0000' })).status, 400);
  });

  await t.test('with trips but no stored events there is no score, and time with no driver is shown apart', async () => {
    traccar.trips = [trip(1, 0, 2, 120, '01A2B3C4D5E6F708'), trip(1, 3, 4, 40, null), trip(2, 0, 3, 150, '01A2B3C4D5E6F708')];
    const r = await json(a, '/api/drivers' + span);
    assert.equal(r.drivers.length, 1, 'only A\'s vehicle');
    assert.deepEqual([r.drivers[0].name, r.drivers[0].score, r.drivers[0].noScore], ['Ali Hassan', null, 'no_events']);
    assert.deepEqual([r.noDriver.trips, r.noDriver.km], [1, 40]);
    assert.equal(r.canEdit, true);
    assert.deepEqual(r.list.map(d => d.name), ['Ali Hassan'], 'A\'s list only');
  });

  await t.test('stored events give the score on the trip they happened in', async () => {
    const hook = (id, h, type, alarm) => s.call('/api/events-hook?secret=hook-secret', { body: { event: { id, deviceId: 1, type, eventTime: at(h), attributes: alarm ? { alarm } : {} },
      device: { id: 1, name: 'Truck A1' }, position: { deviceId: 1, valid: true, latitude: 26.4, longitude: 50.1, speed: 50, fixTime: at(h), attributes: {} } } });
    for (const [id, h, type, alarm] of [[1, 0.5, 'deviceOverspeed'], [2, 1, 'alarm', 'hardBraking'], [3, 1.2, 'alarm', 'hardAcceleration'], [4, 3.5, 'deviceOverspeed'], [5, 2.5, 'ignitionOff']])
      assert.equal((await hook(id, h, type, alarm)).status, 200);
    const r = await json(a, '/api/drivers' + span), d = r.drivers[0];
    assert.deepEqual([d.overspeed, d.harsh, d.score], [1, 2, 89]);
    assert.equal(r.noDriver.overspeed, 1, 'the overspeed with no driver stays with no driver');
    const v = await json(viewer, '/api/drivers' + span);
    assert.equal(v.canEdit, false); assert.equal(v.drivers[0].score, 89);
  });

  await t.test('company B never sees A\'s drivers, names or events', async () => {
    const r = await json(b, '/api/drivers' + span);
    assert.deepEqual(r.list.map(d => d.name), ['Other company']);
    assert.equal(r.drivers.length, 1); assert.equal(r.drivers[0].name, 'Other company');
    assert.deepEqual([r.drivers[0].overspeed, r.drivers[0].harsh], [0, 0]);
    assert.ok(!JSON.stringify(r).includes('Ali'));
  });

  await t.test('a period over 31 days or a bad date is refused', async () => {
    assert.equal((await s.call(`/api/drivers?from=${at(-24 * 40)}&to=${at(0)}`, { cookie: a })).status, 400);
    assert.equal((await s.call('/api/drivers?from=x&to=y', { cookie: a })).status, 400);
  });
}

test('drivers: JSON file', t => suite(t, {}));
test('drivers: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  suite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_drivers_test') }));
