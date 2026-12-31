// Weight calibration per vehicle (api/_calibration.js, the 'calibrations' collection and the weight block of /api/vehicles).
// A weight is only worked out from a calibration a person saved; without one, the answer is calibration_required.
// Sample data only. Run with: npm test   and   TEST_DATABASE_URL=postgres://... npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { problemOf, currentFor, weightFrom, readingOf, deviceProblem } from '../api/_calibration.js';
import { startTraccar, startBaseera, freshDatabase, POSITIONS, registerDevice1 } from './helpers.mjs';

const CAL = { id: 'CAL-1', deviceId: 1, sensor: 'io9', date: '2026-12-20', emptyRaw: 1000, loadedRaw: 3000, knownLoadKg: 20000, tareKg: 15000, maxPayloadKg: 25000 };

test('no calibration, or a broken one, gives no weight', () => {
  assert.deepEqual(weightFrom(null, 2965), { status: 'calibration_required' });
  for (const [change, why] of [[{ loadedRaw: 1000 }, 'the two readings are the same'], [{ knownLoadKg: 0 }, 'known load must be above zero'],
    [{ sensor: 'io1' }, 'unknown sensor'], [{ emptyRaw: -5 }, 'readings out of range'], [{ tareKg: -1 }, 'tareKg must be above zero']]) {
    const w = weightFrom({ ...CAL, ...change }, 2965);
    assert.equal(w.status, 'calibration_required'); assert.equal(w.problem, why); assert.equal(w.netKg, undefined);
  }
  assert.equal(problemOf(CAL), null);
});

test('a calibration gives net, gross and overload; a missing or wild reading says so', () => {
  assert.deepEqual(weightFrom(CAL, 2000), { status: 'ok', sensor: 'io9', raw: 2000, netKg: 10000, grossKg: 25000, overload: false, calibrationId: 'CAL-1', calibratedAt: '2026-12-20' });
  assert.equal(weightFrom(CAL, 4500).overload, true, '30 t on board is over the 25 t limit');
  assert.equal(weightFrom({ ...CAL, maxPayloadKg: null, maxGrossKg: 40000 }, 4500).overload, true, 'gross 45 t over 40 t');
  assert.equal(weightFrom({ ...CAL, tareKg: null }, 2000).grossKg, null, 'no gross without the empty weight');
  assert.equal(weightFrom({ ...CAL, maxPayloadKg: null }, 4500).overload, false, 'no limit, no alert');
  assert.deepEqual(weightFrom(CAL, undefined), { status: 'no_reading', calibrationId: 'CAL-1', sensor: 'io9' });
  const wild = weightFrom(CAL, 60000);
  assert.equal(wild.status, 'out_of_range'); assert.equal(wild.above, true);
  assert.equal(wild.overload, true, 'far above a span of at least half the limit is past the limit (finding 45)');
  assert.equal(weightFrom({ ...CAL, maxPayloadKg: null }, 60000).overload, null, 'no limit, so no alert either way');
  const low = weightFrom(CAL, 200);
  assert.equal(low.status, 'out_of_range', 'well below empty'); assert.equal(low.above, false); assert.equal(low.overload, null);
  assert.equal(weightFrom({ ...CAL, emptyRaw: 3000, loadedRaw: 1000 }, 2000).netKg, 10000, 'a sensor that falls as the load rises');
});

test('review finding 42: two readings too close together, or a known load in tonnes, are refused', () => {
  assert.match(problemOf({ ...CAL, emptyRaw: 2965, loadedRaw: 2966 }), /at least 100 apart/);
  assert.match(problemOf({ ...CAL, emptyRaw: 2965, loadedRaw: 3064 }), /at least 100 apart/);
  assert.equal(problemOf({ ...CAL, emptyRaw: 2965, loadedRaw: 3065, maxPayloadKg: null }), null, '100 apart is the least accepted');
  assert.equal(problemOf({ ...CAL, emptyRaw: 3065, loadedRaw: 2965, maxPayloadKg: null }), null, 'a falling sensor counts the same');
});

test('review finding 43: a calibration dated later than now, or cancelled, is not the one in use', () => {
  const now = '2026-12-25T12:00:00.000Z';
  const list = [CAL, { ...CAL, id: 'CAL-F', date: '2027-12-20' }, { ...CAL, id: 'CAL-X', date: '2026-12-24', cancelledAt: '2026-12-24T09:00:00Z' }];
  assert.equal(currentFor(list, 1, { now }).id, 'CAL-1');
  assert.equal(currentFor([{ ...CAL, cancelledAt: now }], 1, { now }), null, 'nothing left: calibration required');
});

test('review finding 44: limits that cannot work are refused by name', () => {
  assert.match(problemOf({ ...CAL, knownLoadKg: 20 }), /at least 500 kg/, '20 typed for 20 t');
  assert.match(problemOf({ ...CAL, maxPayloadKg: 5000000 }), /at most 200000/, 'never cut to a limit');
  assert.match(problemOf({ ...CAL, tareKg: null, maxPayloadKg: null, maxGrossKg: 40000 }), /needs tareKg/);
  assert.match(problemOf({ ...CAL, maxPayloadKg: null, maxGrossKg: 15000 }), /above tareKg/);
  assert.equal(problemOf({ ...CAL, maxPayloadKg: null, maxGrossKg: 40000 }), null);
});

test('review finding 45: a light known load is refused; far above the span is an overload', () => {
  assert.match(problemOf({ ...CAL, knownLoadKg: 5000 }), /half the maximum payload/, '5 t against a 25 t limit');
  assert.match(problemOf({ ...CAL, knownLoadKg: 5000, maxPayloadKg: null, maxGrossKg: 40000 }), /half the maximum payload/, 'the gross limit less the empty weight');
  assert.equal(problemOf({ ...CAL, knownLoadKg: 12500 }), null, 'half is enough');
  const w = weightFrom({ ...CAL, knownLoadKg: 12500 }, 1000 + 2000 * 3.2);
  assert.deepEqual([w.status, w.above, w.overload], ['out_of_range', true, true], '40 t on a 25 t vehicle still alerts');
});

test('review finding 46: an old reading, a changed device and another company', () => {
  const now = Date.parse('2026-12-25T12:00:00Z');
  const fresh = weightFrom(CAL, 2000, undefined, '2026-12-25T11:55:00Z', now);
  assert.deepEqual([fresh.status, fresh.overload, fresh.readAt], ['ok', false, '2026-12-25T11:55:00Z']);
  const old = weightFrom({ ...CAL, maxPayloadKg: 5000, knownLoadKg: 20000 }, 3000, undefined, '2026-09-25T12:00:00Z', now);
  assert.deepEqual([old.status, old.netKg, old.overload], ['old_reading', 20000, null], 'shown, but three months old raises no alert');
  assert.equal(weightFrom(CAL, 2000, undefined, 'never', now).status, 'old_reading', 'a time that cannot be read is not fresh');
  const saved = { ...CAL, uniqueId: '350000000000014', deviceName: 'Truck A1' };
  assert.equal(deviceProblem(saved, { imei: '350000000000014', name: 'Truck A1' }), null);
  assert.match(deviceProblem(saved, { imei: '350000000000099', name: 'Truck A1' }), /IMEI changed/);
  assert.match(deviceProblem(saved, { imei: '350000000000014', name: 'Truck Z' }), /renamed/);
  assert.match(deviceProblem(CAL, { imei: '350000000000014', name: 'Truck A1' }), /without the device identity/);
  assert.equal(weightFrom(saved, 2000, { imei: '350000000000099', name: 'Truck A1' }).status, 'calibration_required');
  const list = [{ ...CAL, tenantId: null }, { ...CAL, id: 'CAL-A', tenantId: 7, date: '2026-12-10' }];
  assert.equal(currentFor(list, 1, { now: '2026-12-25', tenant: 7 }).id, 'CAL-A', 'one saved before the vehicle had a company stays behind');
  assert.equal(currentFor(list, 1, { now: '2026-12-25', tenant: 8 }), null, 'nor does the former company\'s');
});

test('the newest calibration of a vehicle is the one in use; readings come from the position', () => {
  const list = [CAL, { ...CAL, id: 'CAL-2', date: '2026-12-22' }, { ...CAL, id: 'CAL-9', deviceId: 2, date: '2026-12-30' }];
  assert.equal(currentFor(list, 1).id, 'CAL-2'); assert.equal(currentFor(list, 3), null);
  assert.equal(readingOf('io9', { raw: { io9: 2965 } }), 2965);
  assert.equal(readingOf('io9', { attributes: { io9: '2965' } }), 2965);
  assert.equal(readingOf('io9', { raw: { io9: 'x' } }), undefined);
  assert.equal(readingOf('io9', null), undefined);
});

async function suite(t, env) {
  const traccar = await startTraccar(), s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const [admin, a, b, disp] = await Promise.all([1, 2, 3, 5].map(s.login));
  POSITIONS[0].deviceTime = new Date().toISOString(); t.after(() => { delete POSITIONS[0].deviceTime; });
  const json = async (cookie, path, body) => { const r = await s.call(path, { cookie, body }); assert.equal(r.status, 200, path + ' ' + JSON.stringify(r.json)); return r.json; };
  const put = (cookie, ...changes) => s.call('/api/store', { cookie, body: { op: 'put', changes } });
  const weightOf = async (cookie, id) => (await json(cookie, '/api/vehicles')).vehicles.find(v => v.id === id)?.weight;
  let coA, coB;

  await t.test('without a calibration every vehicle says calibration_required', async () => {
    coA = (await json(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co A' } })).id;
    coB = (await json(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co B' } })).id;
    for (const [userId, tenantId, role] of [[2, coA, 'tenant_admin'], [5, coA, 'dispatcher'], [3, coB, 'tenant_admin']])
      await json(admin, '/api/tenants', { op: 'member', userId, tenantId, role });
    await registerDevice1(json, admin, coA);   // finding 87: only a registered vehicle can be calibrated
    assert.deepEqual(await weightOf(a, 1), { status: 'calibration_required' });
    const one = await json(a, '/api/vehicles?id=1');
    assert.deepEqual(one.weight, { status: 'calibration_required' });
  });

  await t.test('a broken calibration is refused, and a dispatcher cannot calibrate', async () => {
    const bad = await put(a, { c: 'calibrations', r: { ...CAL, loadedRaw: 1000 } });
    assert.equal(bad.status, 400); assert.match(bad.json.error, /same/);
    assert.equal((await put(disp, { c: 'calibrations', r: CAL })).status, 403);
    assert.equal((await put(b, { c: 'calibrations', r: { ...CAL, id: 'CAL-B' } })).status, 403, 'not B\'s vehicle');
    // Review finding 87: a vehicle that is not registered to a company cannot be calibrated, by its user or by staff
    for (const who of [b, admin]) {
      const r = await put(who, { c: 'calibrations', r: { ...CAL, id: 'CAL-B2', deviceId: 2 } });
      assert.equal(r.status, 409); assert.match(r.json.error, /سجل الأجهزة/);
    }
  });

  await t.test('a saved calibration gives the weight from the live reading, and the history stays', async () => {
    assert.equal((await put(a, { c: 'calibrations', r: CAL })).status, 200);
    let w = await weightOf(a, 1);
    assert.equal(w.status, 'ok'); assert.equal(w.raw, 2965); assert.equal(w.netKg, 19650); assert.equal(w.grossKg, 34650); assert.equal(w.overload, false);
    assert.equal((await put(a, { c: 'calibrations', r: { ...CAL, id: 'CAL-2', date: '2026-12-22', maxPayloadKg: 15000 } })).status, 200);
    w = await weightOf(a, 1);
    assert.equal(w.calibrationId, 'CAL-2'); assert.equal(w.overload, true);
    const page = await json(a, '/api/store?c=calibrations');
    assert.deepEqual(page.records.map(x => x.id), ['CAL-2', 'CAL-1'], 'both are kept, newest first');
    assert.deepEqual((await json(a, '/api/store')).calibrations, [], 'not sent with the rest');
  });

  await t.test('a date later than now, a figure that cannot be read and a second save of the same id are refused', async () => {
    const future = await put(a, { c: 'calibrations', r: { ...CAL, id: 'CAL-F', date: new Date(Date.now() + 86400000).toISOString() } });
    assert.equal(future.status, 400); assert.match(future.json.error, /future/);
    for (const [field, v] of [['maxPayloadKg', '25,000'], ['tareKg', '١٥٠٠٠'], ['knownLoadKg', 'abc']]) {
      const r = await put(a, { c: 'calibrations', r: { ...CAL, id: 'CAL-N', [field]: v } });
      assert.equal(r.status, 400, field); assert.match(r.json.error, new RegExp(field + ' is not a number'));
    }
    assert.equal((await put(a, { c: 'calibrations', r: { ...CAL, id: 'CAL-S', maxPayloadKg: '25000' } })).status, 200, 'digits as text are fine');
    const again = await put(a, { c: 'calibrations', r: { ...CAL, id: 'CAL-S', knownLoadKg: 21000 } });
    assert.equal(again.status, 400); assert.match(again.json.error, /not changed/);
  });

  await t.test('cancelling the one in use goes back to the one before, once, and keeps who did it', async () => {
    assert.equal((await put(a, { c: 'calibrations', r: { id: 'CAL-S', deviceId: 1, cancel: true, cancelReason: 'wrong ticket' } })).status, 200);
    assert.equal((await weightOf(a, 1)).calibrationId, 'CAL-2');
    const twice = await put(a, { c: 'calibrations', r: { id: 'CAL-S', deviceId: 1, cancel: true } });
    assert.equal(twice.status, 400); assert.match(twice.json.error, /already cancelled/);
    const rec = (await json(a, '/api/store?c=calibrations')).records.find(x => x.id === 'CAL-S');
    assert.deepEqual([rec.cancelReason, typeof rec.cancelledAt, rec.uniqueId], ['wrong ticket', 'string', '350000000000014']);
    assert.ok(rec.cancelledBy && rec.savedBy, 'who saved it and who cancelled it');
  });

  await t.test('a reading three days old is shown without an overload alert', async () => {
    delete POSITIONS[0].deviceTime;
    const w = await weightOf(a, 1);
    assert.deepEqual([w.status, w.netKg, w.overload, w.readAt], ['old_reading', 19650, null, '2026-12-23T10:00:00.000Z']);
    POSITIONS[0].deviceTime = new Date().toISOString();
  });

  await t.test('another company never sees or uses them', async () => {
    assert.deepEqual(await weightOf(b, 2), { status: 'calibration_required' });
    const page = await json(b, '/api/store?c=calibrations');
    assert.deepEqual(page.records, []);
  });

  await t.test('a calibration with no company on it is never used for the live weight', async () => {
    // Since review fix 84 (#54) a calibration can't be saved for a vehicle with no company, so none can be made this way now;
    // the live weight still never uses one.
    const r = await put(admin, { c: 'calibrations', r: { ...CAL, id: 'CAL-0', deviceId: 2 } });
    assert.equal(r.status, 409, JSON.stringify(r.json));
    assert.deepEqual(await weightOf(b, 2), { status: 'calibration_required' }, 'the company that sees the vehicle');
    assert.deepEqual(await weightOf(admin, 2), { status: 'calibration_required' }, 'the administrator too');
    assert.equal((await weightOf(a, 1)).calibrationId, 'CAL-2', 'a company\'s own calibration still works');
  });
}

test('calibration: JSON file', t => suite(t, {}));
test('calibration: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  suite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_calibration_test') }));

test('a calibration on io9 also reads adc1 in volts when a device model is set in Traccar (review finding 41)', () => {
  assert.equal(readingOf('io9', { raw: { adc1: 2.965 } }), 2965);
  assert.equal(readingOf('io9', { attributes: { adc1: '21.305' } }), 21305);
  assert.equal(readingOf('io9', { raw: { io9: 2965, adc1: 9 } }), 2965);
  assert.equal(readingOf('io9', { raw: {} }), undefined);
});

// Review finding 46: `npm run migrate` runs every file each time, so with a calibration saved it must still get past 005.
test('migrations run again from 001 with a calibration saved', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async () => {
  const url = await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_calibration_migrate');
  const { default: pg } = await import('pg');
  const c = new pg.Client({ connectionString: url }); await c.connect();
  await c.query(`INSERT INTO business_records (collection, id, data) VALUES ('calibrations', 'CAL-M', '{}')`); await c.end();
  const { execFileSync } = await import('node:child_process');
  const out = execFileSync(process.execPath, ['db/migrate.mjs'], { env: { ...process.env, DATABASE_URL: url }, encoding: 'utf8' });
  assert.match(out, /ok 009_calibrations\.sql/);
});

// The same with a driver, a tracking link and a trip plan saved: every file lists every collection, so none fails on another's rows.
test('migrations run again from 001 with drivers, links and trip plans saved', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async () => {
  const url = await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_trips_migrate');
  const { default: pg } = await import('pg');
  const c = new pg.Client({ connectionString: url }); await c.connect();
  for (const k of ['calibrations', 'drivers', 'shares', 'trips']) await c.query(`INSERT INTO business_records (collection, id, data) VALUES ($1, $2, '{}')`, [k, 'M-' + k]);
  await c.end();
  const { execFileSync } = await import('node:child_process');
  const out = execFileSync(process.execPath, ['db/migrate.mjs'], { env: { ...process.env, DATABASE_URL: url }, encoding: 'utf8' });
  for (const f of ['005_asset_targets', '009_calibrations', '010_drivers', '011_shares', '012_trips']) assert.match(out, new RegExp('ok ' + f + '\\.sql'));
});
