// Item 3: drivers and their scores. Score = 100 - (5 per overspeed + 3 per harsh event) per 100 km, on the driver's own
// trips only, and only on vehicles whose device sends both kinds of event (review finding 103); no score with too little
// driving or no such vehicle; time with no driver stays apart; a card belongs to a driver for a span of days (finding 104);
// a company only sees and changes its own drivers, and only its admin and dispatcher see names and scores (104, default
// until the owner decides); no ID number or birth date is ever kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTraccar, startBaseera, freshDatabase, POSITIONS } from './helpers.mjs';
import { driverReport, scoreOf, keyOf, sendsFrom, holds, spansMeet, weightsOf } from '../api/_drivers.js';

const H = 3600000, T0 = Date.parse('2026-12-20T05:00:00Z');
const at = h => new Date(T0 + h * H).toISOString();
const trip = (deviceId, fromH, toH, km, key) => ({ deviceId, startTime: at(fromH), endTime: at(toH), distance: km * 1000, ...(key !== undefined && { driverUniqueId: key }) });
const ev = (deviceId, h, type, alarm) => ({ deviceId, time: at(h), type, data: alarm ? { alarm } : {} });

test('the score counts only the driver\'s own trips, and says why when there is none', () => {
  const both = { overspeed: true, harsh: true };
  const r = driverReport({ sends: new Map([[1, both], [2, both]]), trips: [trip(1, 0, 2, 120, 'aa01'), trip(1, 3, 4, 60, null), trip(2, 0, 0.5, 5, 'BB02')],
    events: [ev(1, 1, 'deviceOverspeed'), ev(1, 1.5, 'alarm', 'hardBraking'), ev(1, 1.6, 'alarm', 'powerCut'), ev(1, 3.5, 'deviceOverspeed'), ev(1, 2.5, 'alarm', 'hardCornering')],
    driverOf: (c, k) => k === 'AA01' ? { id: 'DRV-x', name: 'Ali' } : null });
  const ali = r.drivers.find(d => d.key === 'AA01'), b = r.drivers.find(d => d.key === 'BB02');
  // (5 + 3) points on 120 km = 6.67 per 100 km
  assert.deepEqual([ali.name, ali.trips, ali.km, ali.hours, ali.overspeed, ali.harsh, ali.score], ['Ali', 1, 120, 2, 1, 1, 93]);
  assert.deepEqual([b.name, b.score, b.noScore], [null, null, 'too_little'], 'half an hour and 5 km is too little to judge');
  assert.deepEqual(r.noDriver, { trips: 1, km: 60, hours: 1, overspeed: 1, harsh: 0 }, 'a trip with no key is never given to anyone');
  assert.deepEqual(r.outsideTrips, { overspeed: 0, harsh: 1 }, 'an event between trips counts for nobody');
  assert.deepEqual(r.noData, []);
  assert.equal(scoreOf({ hours: 10, km: 900, overspeed: 300, harsh: 0, trips: 3 }).score, 0, 'never below 0');
});

test('finding 103: a vehicle whose device never sent overspeed and harsh events gives no score, not 100', () => {
  const none = driverReport({ trips: [trip(1, 0, 5, 300, 'AA01')], events: [] });
  assert.deepEqual([none.drivers[0].score, none.drivers[0].noScore, none.drivers[0].unscoredTrips], [null, 'no_data', 1]);
  assert.deepEqual(none.noData, [1]);
  // a device that sends overspeed but never a harsh event is not scored either
  const half = driverReport({ sends: sendsFrom([{ deviceId: 1, type: 'deviceOverspeed' }]), trips: [trip(1, 0, 5, 300, 'AA01')], events: [] });
  assert.equal(half.drivers[0].noScore, 'no_data');
  // a driver on two vehicles is scored on the one that sends both, and the other is counted apart
  const two = driverReport({ sends: sendsFrom([{ deviceId: 1, type: 'deviceOverspeed' }, { deviceId: 1, type: 'alarm', alarm: 'hardBraking' }, { deviceId: 2, type: 'alarm', alarm: 'powerCut' }]),
    trips: [trip(1, 0, 2, 100, 'AA01'), trip(2, 3, 9, 500, 'AA01')], events: [ev(1, 1, 'deviceOverspeed')] });
  assert.deepEqual([two.drivers[0].score, two.drivers[0].scoredKm, two.drivers[0].unscoredTrips, two.drivers[0].km], [95, 100, 1, 600]);
  assert.deepEqual(two.noData, [2]);
  // the same events on a longer drive weigh less: per 100 km
  assert.equal(scoreOf({ hours: 2, km: 100, overspeed: 2, harsh: 0, trips: 1 }).score, 90);
  assert.equal(scoreOf({ hours: 20, km: 1000, overspeed: 2, harsh: 0, trips: 9 }).score, 99);
});

test('a company\'s own points per event change the score; anything not a whole number 0 to 20 falls back to 5 and 3', () => {
  const fig = { hours: 2, km: 100, overspeed: 2, harsh: 1, trips: 1 };
  assert.equal(scoreOf(fig).score, 87, '100 - (2 x 5 + 1 x 3)');
  assert.equal(scoreOf(fig, { overspeed: 10, harsh: 0 }).score, 80);
  assert.equal(scoreOf(fig, { overspeed: 0, harsh: 0 }).score, 100, 'zero points is allowed: the company counts nothing');
  for (const bad of [{ overspeed: 21, harsh: 3 }, { overspeed: -1, harsh: 3 }, { overspeed: 2.5, harsh: 3 }, { overspeed: 'x', harsh: 3 }, null, {}])
    assert.equal(scoreOf(fig, bad).score, 87, JSON.stringify(bad));
  assert.deepEqual(weightsOf({ overspeed: '7', harsh: 4 }), { overspeed: 7, harsh: 4 });
  const r = driverReport({ sends: new Map([[1, { overspeed: true, harsh: true }]]), trips: [trip(1, 0, 2, 100, 'AA01')], events: [ev(1, 1, 'deviceOverspeed')], weights: { overspeed: 8, harsh: 2 } });
  assert.deepEqual([r.drivers[0].score, r.rules.overspeedPoints, r.rules.harshPoints, r.rules.custom, r.rules.defaults.overspeedPoints], [92, 8, 2, true, 5]);
  assert.equal(driverReport({ trips: [], events: [] }).rules.custom, false);
});

test('finding 104: a card belongs to a driver for a span of days, and a trip goes to the card holder on its day', () => {
  const old = { from: '2026-12-01', to: '2026-12-15' }, now = { from: '2026-12-16', to: null }, open = { from: null, to: null };
  assert.equal(holds(old, Date.parse('2026-12-15T20:59:00Z')), true, 'the last day counts to its end in Riyadh');
  assert.equal(holds(old, Date.parse('2026-12-15T21:00:00Z')), false);
  assert.equal(holds(now, Date.parse('2026-12-15T21:00:00Z')), true);
  assert.equal(holds(open, 0), true, 'a card saved before spans holds from the beginning');
  assert.equal(spansMeet(old, now), false); assert.equal(spansMeet(old, { from: '2026-12-15' }), true); assert.equal(spansMeet(open, now), true);
  const cards = [{ id: 'DRV-old', name: 'Old', ...old }, { id: 'DRV-new', name: 'New', ...now }];
  const r = driverReport({ trips: [trip(1, -24 * 10, -24 * 10 + 2, 50, 'K1'), trip(1, 0, 2, 60, 'K1')], events: [],
    driverOf: (c, k, at) => cards.find(d => holds(d, at)) ?? null });
  assert.deepEqual(r.drivers.map(d => d.name).sort(), ['New', 'Old'], 'the same card, two drivers, each on their own days');
});

test('a driver key is a short code; zeros, spaces and long text are not keys', () => {
  assert.equal(keyOf('01a2b3c4d5e6f708'), '01A2B3C4D5E6F708');
  for (const bad of ['', '0000000000000000', 'a b', 'x'.repeat(41), null, '1234<5']) assert.equal(keyOf(bad), null, String(bad));
});

test('the same key in two companies names two different drivers', () => {
  const r = driverReport({ trips: [trip(1, 0, 2, 100, 'K1'), trip(2, 0, 2, 100, 'K1')], events: [],
    companyOf: d => d === 1 ? 7 : 8, driverOf: (c, k) => ({ id: 'DRV-' + c, name: c === 7 ? 'A' : 'B' }) });
  assert.deepEqual(r.drivers.map(d => d.name).sort(), ['A', 'B']);
});

async function suite(t, env) {
  const traccar = await startTraccar(), s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, FORWARD_SECRET: 'hook-secret', ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const [admin, a, b, viewer, disp, fm] = await Promise.all([1, 2, 3, 4, 5, 6].map(s.login));
  const json = async (cookie, path, body) => { const r = await s.call(path, { cookie, body }); assert.equal(r.status, 200, path + ' ' + JSON.stringify(r.json)); return r.json; };
  const save = (cookie, driver) => s.call('/api/drivers', { cookie, body: { op: 'save', driver } });
  const span = `?from=${at(-24)}&to=${at(24)}`;
  let ali, coA;

  await t.test('only the company admin or dispatcher adds a driver, and only the name, the key and the card days are kept', async () => {
    coA = (await json(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co A' } })).id;
    const coB = (await json(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co B' } })).id;
    for (const [userId, tenantId, role] of [[2, coA, 'tenant_admin'], [4, coA, 'viewer'], [5, coA, 'dispatcher'], [6, coA, 'fleet_manager'], [3, coB, 'tenant_admin']])
      await json(admin, '/api/tenants', { op: 'member', userId, tenantId, role });
    const r = await save(a, { name: 'Ali Hassan', key: '01a2b3c4d5e6f708', from: '2026-12-01', nationalId: '1012345678', birthDate: '1990-01-01', phone: '0550000000' });
    assert.equal(r.status, 200, JSON.stringify(r.json)); ali = r.json.driver;
    assert.deepEqual(Object.keys(ali).sort(), ['active', 'createdAt', 'date', 'from', 'id', 'key', 'name', 'notes', 'tenantId', 'to']);
    assert.equal(ali.key, '01A2B3C4D5E6F708');
    const n = (await save(a, { name: 'No start day', key: 'CD34' })).json.driver;
    assert.equal(n.from, null, 'the first card for a key with no start day covers the past too (finding 115)');
    const n2 = (await save(a, { name: 'Next holder', key: 'CD34' })).json;
    assert.match(String(n2.error), /سائق آخر/, 'a second open card for the same key still clashes');
    assert.equal((await save(a, { name: 'Bad day', key: 'CD36', from: '2026-02-31' })).status, 400, '31 February is refused');
    assert.equal((await save(a, { name: 'Bad', key: 'CD35', from: '2026-12-10', to: '2026-12-01' })).status, 400);
    assert.equal((await save(disp, { name: 'By dispatcher', key: 'AB12', from: '2026-12-01' })).status, 200, 'the dispatcher keeps the list');
    assert.equal((await save(viewer, { name: 'X', key: 'AB12' })).status, 403);
    assert.equal((await save(admin, { name: 'X', key: 'AB12' })).status, 403, 'drivers belong to a company');
    assert.equal((await save(a, { name: 'Second', key: '01A2B3C4D5E6F708' })).status, 409, 'one driver per card on the same days');
    assert.equal((await save(a, { name: 'Before Ali', key: '01A2B3C4D5E6F708', from: '2026-11-01', to: '2026-11-30' })).status, 200, 'the card had another holder before');
    assert.equal((await save(b, { name: 'Other company', key: '01A2B3C4D5E6F708', from: '2026-12-01' })).status, 200, 'another company may use the same key');
    // two saves at once for the same card: the lock lets one through
    const race = await Promise.all([save(a, { name: 'R1', key: 'RACE1' }), save(a, { name: 'R2', key: 'RACE1' })]);
    assert.deepEqual(race.map(x => x.status).sort(), [200, 409]);
    assert.equal((await save(b, { id: ali.id, name: 'Taken', key: 'FF01' })).status, 404, 'B cannot change A\'s driver');
    assert.equal((await save(a, { name: 'No key', key: '0000' })).status, 400);
  });

  await t.test('a viewer does not see drivers\' names or scores; the fleet manager sees and edits them (Mohamed, Dec 29)', async () => {
    const r = await s.call('/api/drivers' + span, { cookie: viewer });
    assert.equal(r.status, 403); assert.ok(!JSON.stringify(r.json).includes('Ali'));
    assert.equal((await json(disp, '/api/drivers' + span)).canEdit, true);
    const f = await json(fm, '/api/drivers' + span);
    assert.equal(f.canEdit, true); assert.ok(f.list.some(d => d.name === 'Ali Hassan'));
    assert.equal((await save(fm, { name: 'By fleet manager', key: 'FM01', from: '2026-12-01' })).status, 200);
  });

  await t.test('with trips but no stored events there is no score, and time with no driver is shown apart', async () => {
    traccar.trips = [trip(1, 0, 2, 120, '01A2B3C4D5E6F708'), trip(1, 3, 4, 40, null), trip(2, 0, 3, 150, '01A2B3C4D5E6F708')];
    const r = await json(a, '/api/drivers' + span);
    assert.equal(r.drivers.length, 1, 'only A\'s vehicle');
    assert.deepEqual([r.drivers[0].name, r.drivers[0].score, r.drivers[0].noScore], ['Ali Hassan', null, 'no_data']);
    assert.deepEqual(r.noData, [1]);
    assert.deepEqual([r.noDriver.trips, r.noDriver.km], [1, 40]);
    assert.equal(r.canEdit, true);
    assert.ok(r.list.some(d => d.name === 'Ali Hassan' && d.from === '2026-12-01' && d.to === null), 'A\'s list, with the card days');
    assert.ok(!r.list.some(d => d.name === 'Other company'));
  });

  await t.test('finding 117: the plain trips report, the route and Traccar\'s driver list keep drivers from roles that may not see them', async () => {
    const before = traccar.trips;
    traccar.trips = [{ ...trip(1, 0, 2, 120, '01A2B3C4D5E6F708'), driverName: 'Ali in Traccar' }];
    traccar.route = [{ deviceId: 1, fixTime: at(1), latitude: 26.4, longitude: 50.1, attributes: { driverUniqueId: '01A2B3C4D5E6F708', ignition: true } }];
    const q = `&deviceId=1&from=${encodeURIComponent(at(-1))}&to=${encodeURIComponent(at(5))}`;
    const read = (cookie, p) => s.call('/api/traccar?p=' + p + q, { cookie, headers: { Accept: 'application/json' } });
    const hidden = await read(viewer, '/reports/trips');
    assert.equal(hidden.status, 200); assert.equal(hidden.json.length, 1, 'the trip itself is still there');
    assert.equal(hidden.json[0].distance, 120000);
    assert.ok(!('driverUniqueId' in hidden.json[0]) && !('driverName' in hidden.json[0]), JSON.stringify(hidden.json));
    const route = await read(viewer, '/reports/route');
    assert.deepEqual(route.json[0].attributes, { ignition: true });
    for (const who of [a, disp, admin, fm]) {
      const r = await read(who, '/reports/trips');
      assert.equal(r.json[0].driverUniqueId, '01A2B3C4D5E6F708', 'the roles that see drivers still get the card number');
    }
    assert.equal((await s.call('/api/traccar?p=/drivers', { cookie: viewer })).status, 403);
    assert.equal((await s.call('/api/traccar?p=/drivers', { cookie: a })).status, 200);
    traccar.route = null; traccar.trips = before;
  });

  await t.test('finding 120: /api/vehicles keeps the driver\'s card number from roles that may not see drivers', async () => {
    const card = { driverUniqueId: '01A2B3C4D5E6F708', driverName: 'Ali in Traccar', io78: '01A2B3C4D5E6F708', io195: 1234, io196: 5678, io207: 99887766, rfid: '99887766' };
    const keep = POSITIONS[0].attributes, before = traccar.history;
    POSITIONS[0].attributes = { ...keep, ...card };
    traccar.history = [{ ...POSITIONS[0], id: 200, fixTime: at(1) }];
    const names = Object.keys(card);
    const look = async who => {
      const list = await json(who, '/api/vehicles'), one = await json(who, '/api/vehicles?id=1');
      const detail = await json(who, `/api/vehicles?id=1&detail=1&from=${encodeURIComponent(at(0))}&to=${encodeURIComponent(at(2))}`);
      return [list.vehicles.find(v => v.id === 1).position, one.position, detail.points[0]];
    };
    try {
      await json(admin, '/api/tenants', { op: 'member', userId: 5, tenantId: coA, role: 'maintenance_manager' });
      for (const who of [viewer, disp]) for (const p of await look(who)) {
        for (const k of names) assert.ok(!(k in p.raw), k + ' reached a role that does not see drivers');
        assert.ok(!('driverId' in (p.modelIo?.readings || {})), 'no driverId in the model readings');
        assert.ok(!JSON.stringify(p).includes('01A2B3C4D5E6F708') && !JSON.stringify(p).includes('99887766'));
        assert.equal(p.raw.ignition, true, 'the rest of the raw readings stay');
      }
      for (const who of [a, fm, admin]) for (const p of await look(who)) {
        assert.equal(p.raw.driverUniqueId, '01A2B3C4D5E6F708', 'the roles that see drivers still get the card number');
        assert.equal(p.modelIo.readings.driverId.value, '01A2B3C4D5E6F708');
      }
      // the same names leave Traccar's own answers too
      const pos = await s.call('/api/traccar?p=/positions', { cookie: viewer, headers: { Accept: 'application/json' } });
      for (const k of names) assert.ok(!(k in pos.json[0].attributes), k + ' in /api/traccar positions');
    } finally {
      POSITIONS[0].attributes = keep; traccar.history = before;
      await json(admin, '/api/tenants', { op: 'member', userId: 5, tenantId: coA, role: 'dispatcher' });
    }
  });

  await t.test('stored events give the score on the trip they happened in', async () => {
    const hook = (id, h, type, alarm) => s.call('/api/events-hook?secret=hook-secret', { body: { event: { id, deviceId: 1, type, eventTime: at(h), attributes: alarm ? { alarm } : {} },
      device: { id: 1, name: 'Truck A1' }, position: { deviceId: 1, valid: true, latitude: 26.4, longitude: 50.1, speed: 50, fixTime: at(h), attributes: {} } } });
    for (const [id, h, type, alarm] of [[1, 0.5, 'deviceOverspeed'], [2, 1, 'alarm', 'hardBraking'], [3, 1.2, 'alarm', 'hardAcceleration'], [4, 3.5, 'deviceOverspeed'], [5, 2.5, 'ignitionOff']])
      assert.equal((await hook(id, h, type, alarm)).status, 200);
    const r = await json(a, '/api/drivers' + span), d = r.drivers[0];
    // (5 + 3 + 3) points on 120 km = 9.17 per 100 km
    assert.deepEqual([d.overspeed, d.harsh, d.score], [1, 2, 91]);
    assert.equal(r.noDriver.overspeed, 1, 'the overspeed with no driver stays with no driver');
    assert.deepEqual(r.noData, []);
  });

  await t.test('the company admin and the fleet manager set the score\'s points for their company only', async () => {
    const w = (cookie, weights) => s.call('/api/drivers', { cookie, body: { op: 'weights', weights } });
    assert.equal((await w(disp, { overspeed: 10, harsh: 0 })).status, 403, 'the dispatcher keeps the list, not the policy');
    assert.equal((await w(viewer, { overspeed: 10, harsh: 0 })).status, 403);
    assert.equal((await w(admin, { overspeed: 10, harsh: 0 })).status, 403, 'points belong to a company');
    assert.equal((await w(a, { overspeed: 21, harsh: 0 })).status, 400);
    assert.equal((await w(a, { overspeed: 2.5, harsh: 0 })).status, 400);
    assert.equal((await w(fm, { overspeed: 10, harsh: 0 })).status, 200);
    const r = await json(a, '/api/drivers' + span), d = r.drivers[0];
    // 10 points for the one overspeed on 120 km = 8.33 per 100 km
    assert.deepEqual([d.score, r.rules.overspeedPoints, r.rules.harshPoints, r.rules.custom, r.canWeigh], [92, 10, 0, true, true]);
    assert.equal((await json(disp, '/api/drivers' + span)).canWeigh, false);
    const only = await json(disp, '/api/drivers?weights=1');
    assert.deepEqual([only.rules.overspeedPoints, only.rules.harshPoints, only.canWeigh, 'drivers' in only], [10, 0, false, false], 'the points alone, no drivers');
    const other = await json(b, '/api/drivers' + span);
    assert.deepEqual([other.rules.overspeedPoints, other.rules.harshPoints, other.rules.custom], [5, 3, false], 'company B keeps the defaults');
    assert.equal((await json(admin, '/api/drivers' + span)).rules.custom, false, 'the platform admin scores with the defaults');
    assert.equal((await w(a, null)).status, 200);
    assert.deepEqual((await json(a, '/api/drivers' + span)).drivers[0].score, 91, 'back to 5 and 3');
  });

  await t.test('company B never sees A\'s drivers, names or events', async () => {
    const r = await json(b, '/api/drivers' + span);
    assert.deepEqual(r.list.map(d => d.name), ['Other company']);
    assert.deepEqual(r.noData, [2], 'B\'s device sent no events');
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
