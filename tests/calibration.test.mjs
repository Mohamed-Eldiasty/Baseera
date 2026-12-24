// Weight calibration per vehicle (api/_calibration.js, the 'calibrations' collection and the weight block of /api/vehicles).
// A weight is only worked out from a calibration a person saved; without one, the answer is calibration_required.
// Sample data only. Run with: npm test   and   TEST_DATABASE_URL=postgres://... npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { problemOf, currentFor, weightFrom, readingOf } from '../api/_calibration.js';
import { startTraccar, startBaseera, freshDatabase } from './helpers.mjs';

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
  assert.equal(wild.status, 'out_of_range'); assert.equal(wild.overload, null);
  assert.equal(weightFrom(CAL, 200).status, 'out_of_range', 'well below empty');
  assert.equal(weightFrom({ ...CAL, emptyRaw: 3000, loadedRaw: 1000 }, 2000).netKg, 10000, 'a sensor that falls as the load rises');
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
  const json = async (cookie, path, body) => { const r = await s.call(path, { cookie, body }); assert.equal(r.status, 200, path + ' ' + JSON.stringify(r.json)); return r.json; };
  const put = (cookie, ...changes) => s.call('/api/store', { cookie, body: { op: 'put', changes } });
  const weightOf = async (cookie, id) => (await json(cookie, '/api/vehicles')).vehicles.find(v => v.id === id)?.weight;
  let coA, coB;

  await t.test('without a calibration every vehicle says calibration_required', async () => {
    coA = (await json(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co A' } })).id;
    coB = (await json(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co B' } })).id;
    for (const [userId, tenantId, role] of [[2, coA, 'tenant_admin'], [5, coA, 'dispatcher'], [3, coB, 'tenant_admin']])
      await json(admin, '/api/tenants', { op: 'member', userId, tenantId, role });
    assert.deepEqual(await weightOf(a, 1), { status: 'calibration_required' });
    const one = await json(a, '/api/vehicles?id=1');
    assert.deepEqual(one.weight, { status: 'calibration_required' });
  });

  await t.test('a broken calibration is refused, and a dispatcher cannot calibrate', async () => {
    const bad = await put(a, { c: 'calibrations', r: { ...CAL, loadedRaw: 1000 } });
    assert.equal(bad.status, 400); assert.match(bad.json.error, /same/);
    assert.equal((await put(disp, { c: 'calibrations', r: CAL })).status, 403);
    assert.equal((await put(b, { c: 'calibrations', r: { ...CAL, id: 'CAL-B' } })).status, 403, 'not B\'s vehicle');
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

  await t.test('another company never sees or uses them', async () => {
    assert.deepEqual(await weightOf(b, 2), { status: 'calibration_required' });
    const page = await json(b, '/api/store?c=calibrations');
    assert.deepEqual(page.records, []);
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
