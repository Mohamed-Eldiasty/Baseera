// Phase 4: the tracking adapter, the vehicles route and stored events.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signalsFrom, faultsFrom, connectionOf, positionFrom, eventFrom, attributeMap, summaryOf, vehicleFrom } from '../api/_tracking.js';
import { startTraccar, startBaseera, freshDatabase, POSITIONS } from './helpers.mjs';

const A = POSITIONS[0].attributes;

test('adapter: engine signals come only from what the device reported', () => {
  const s = signalsFrom(A, 'T', {});
  assert.deepEqual(s.engineRpm, { value: 1450, unit: 'rpm', spn: 190, time: 'T', source: 'rpm', quality: 'ok' });
  assert.equal(s.engineHours.value, 1250.5); assert.equal(s.engineHours.spn, 247);
  assert.equal(s.vehicleDistance.value, 152345); assert.equal(s.vehicleDistance.unit, 'km');
  assert.equal(s.coolantTemp.spn, 110); assert.equal(s.batteryVoltage.value, 27.6);
  // Nothing is invented: no torque, oil pressure or fuel rate was sent, so there is no key at all
  for (const k of ['engineTorque', 'oilPressure', 'fuelRate', 'fuelUsed', 'wheelSpeed']) assert.equal(k in s, false, k);
  // Review finding 8: Traccar 6.11+ sends fuel as litres in the tank and fuelLevel as the percentage. 140 L is not a level.
  assert.deepEqual([s.fuelVolume.value, s.fuelVolume.unit, s.fuelVolume.quality], [140, 'L', 'ok']);
  assert.equal('fuelLevel' in s, false, 'no level was sent, so none is shown');
  const t = signalsFrom({ fuel: 60, fuelLevel: 15 }, 'T', {});
  assert.deepEqual([t.fuelLevel.value, t.fuelLevel.unit, t.fuelVolume.value], [15, '%', 60], '60 L of a 400 L tank is 15%, not 60%');
  assert.deepEqual(signalsFrom({ rpm: 'abc', coolantTemp: null, engineLoad: '' }, null, {}), {});
});

test('adapter: raw device IO numbers are used only when mapped', () => {
  const m = attributeMap('{"io89":"fuelLevel","io4135":{"signal":"oilPressure","scale":1},"io1":"notASignal","bad key":"engineRpm"}');
  assert.deepEqual(Object.keys(m).sort(), ['fuelLevel', 'oilPressure']);
  const s = signalsFrom(A, null, m);
  assert.deepEqual([s.fuelLevel.value, s.fuelLevel.source, s.fuelLevel.quality], [47, 'io89', 'ok']);
  assert.deepEqual([s.oilPressure.value, s.oilPressure.spn], [412, 100]);
  assert.deepEqual(attributeMap('{not json'), {});
});

test('adapter: fault codes, connection state and positions', () => {
  assert.deepEqual(faultsFrom(A), [{ standard: 'obd2', code: 'P0300' }, { standard: 'obd2', code: 'P0171' }]);
  assert.deepEqual(faultsFrom({ dm1: [{ spn: 110, fmi: 0, oc: 3 }, { spn: 'x' }] }), [{ standard: 'j1939', spn: 110, fmi: 0, count: 3 }]);
  const now = Date.parse('2026-12-23T10:00:00Z');
  assert.equal(connectionOf({ status: 'online', lastUpdate: '2026-12-23T09:58:00Z' }, now), 'online');
  assert.equal(connectionOf({ status: 'online', lastUpdate: '2026-12-23T09:00:00Z' }, now), 'stale');
  assert.equal(connectionOf({ status: 'offline', lastUpdate: '2026-12-23T09:59:00Z' }, now), 'offline');
  assert.equal(connectionOf({ status: 'unknown' }, now), 'never');
  const p = positionFrom(POSITIONS[0], {});
  assert.deepEqual([p.valid, p.speedKmh, p.ignition, p.satellites], [true, 50, true, 12]);
  const none = positionFrom(POSITIONS[1], {}); // 0,0 is "no fix", never a place in the sea
  assert.deepEqual([none.valid, none.latitude, none.longitude], [false, null, null]);
  const v = [vehicleFrom({ id: 1, status: 'online', lastUpdate: new Date().toISOString() }, POSITIONS[0], Date.now(), {}), vehicleFrom({ id: 2, status: 'offline' }, null, Date.now(), {})];
  assert.deepEqual(summaryOf(v), { total: 2, online: 1, stale: 0, offline: 0, never: 1, withEngineData: 1, withFaults: 1, outOfRange: 0 }); // 140 L of fuel is litres, not a level out of range (review finding 8)
});

test('adapter: forwarded events are normalized, junk is refused', () => {
  assert.equal(eventFrom({}), null);
  assert.equal(eventFrom({ event: { type: 'alarm' } }), null); // no device
  assert.equal(eventFrom({ event: { type: 'drop table', deviceId: 1 } }), null);
  const e = eventFrom({ event: { id: 55, type: 'alarm', deviceId: 1, eventTime: '2026-12-23T10:00:00Z', attributes: { alarm: 'sos' } }, position: POSITIONS[0] }, {});
  assert.deepEqual([e.sourceId, e.deviceId, e.type, e.time, e.speedKmh, e.data.alarm], ['55', 1, 'alarm', '2026-12-23T10:00:00.000Z', 50, 'sos']);
  assert.equal(e.data.signals.engineRpm.value, 1450);
  assert.equal('geofence' in e.data, false);
});

async function suite(t, env) {
  const traccar = await startTraccar();
  const s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, FORWARD_SECRET: 'fw', TRACKING_ATTRIBUTE_MAP: '{"io89":"fuelLevel"}', TRACKING_TIMEOUT_SECONDS: '1', ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const [admin, a, b] = [await s.login(1), await s.login(2), await s.login(3)];
  const get = (path, cookie) => s.call('/api/vehicles' + path, { cookie });

  await t.test('each user sees only their own vehicles, in one shape', async () => {
    assert.equal((await get('')).status, 401);
    const r = (await get('', a)).json;
    assert.deepEqual(r.vehicles.map(v => v.name), ['Truck A1']);
    const v = r.vehicles[0];
    assert.deepEqual([v.source, v.connection, v.deviceModel, v.position.signals.fuelLevel.value], ['traccar', 'online', 'FMC130', 47]);
    assert.deepEqual([r.summary.total, r.summary.online, r.partial], [1, 1, false]);
    const all = (await get('', admin)).json;
    assert.deepEqual([all.summary.total, all.summary.offline], [2, 1]);
    assert.equal(all.vehicles.find(x => x.id === 2).position.valid, false);
  });
  await t.test('one vehicle and its history, never another company\'s', async () => {
    assert.equal((await get('?id=1', a)).json.position.signals.engineRpm.value, 1450);
    assert.equal((await get('?id=2', a)).status, 404);
    const h = (await get('?id=1&from=2026-12-22T00:00:00Z&to=2026-12-23T00:00:00Z&detail=1', a)).json;
    assert.deepEqual(h.points.map(p => p.signals.engineRpm.value), [1000, 1001, 1002]);
    const c = (await get('?id=1&from=2026-12-22T00:00:00Z&to=2026-12-23T00:00:00Z', a)).json; // the compact route (review finding 2)
    assert.deepEqual([c.fields[0], c.count, c.thinned, c.points[0].length], ['time', 3, false, 6]);
    assert.equal((await get('?id=1&from=2026-12-01T00:00:00Z&to=2026-12-23T00:00:00Z', a)).status, 400);
    assert.equal((await get('?id=x', a)).status, 400);
  });
  await t.test('Traccar trouble gives a clear answer, and the vehicle list still loads', async () => {
    traccar.broken = true;
    const r = await get('', a); traccar.broken = false;
    assert.deepEqual([r.status, r.json.partial, r.json.vehicles.length, r.json.vehicles[0].position], [200, true, 1, null]);
    traccar.slow = 1500;
    const slow = await get('?id=1&from=2026-12-22T00:00:00Z&to=2026-12-23T00:00:00Z', a); traccar.slow = 0;
    assert.equal(slow.status, 504);
  });
  await t.test('forwarded events are stored once and shown only to the vehicle\'s users', async () => {
    const ev = id => ({ event: { id, type: id === 3 ? 'ignitionOn' : 'alarm', deviceId: id === 2 ? 2 : 1, eventTime: '2026-12-23T08:0' + id + ':00Z', attributes: { alarm: 'sos' } }, device: { id: 1, name: 'Truck A1' }, position: POSITIONS[0] });
    const first = await s.call('/api/events-hook?secret=fw', { body: ev(1) });
    assert.equal(first.json.stored, true);
    assert.equal((await s.call('/api/events-hook?secret=fw', { body: ev(1) })).json.stored, false); // a repeat from Traccar
    assert.deepEqual((await s.call('/api/events-hook?secret=fw', { body: ev(3) })).json, { skipped: 'ignitionOn', stored: true }); // no alert, still kept
    await s.call('/api/events-hook?secret=fw', { body: ev(2) });
    const q = '?events=1&from=2026-12-23T00:00:00Z&to=2026-12-24T00:00:00Z';
    const mine = (await get(q, a)).json.events;
    assert.deepEqual(mine.map(e => [e.deviceId, e.type]), [[1, 'ignitionOn'], [1, 'alarm']]);
    assert.equal(mine[1].data.signals.engineRpm.value, 1450);
    assert.deepEqual((await get(q, b)).json.events.map(e => e.deviceId), [2]);
    assert.equal((await get(q + '&id=2', a)).status, 403);
    assert.equal((await get(q, admin)).json.count, 3);
    assert.equal((await get(q + '&type=alarm', admin)).json.count, 2);
  });
}
test('vehicles: JSON file', t => suite(t, {}));
test('vehicles: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  suite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_tracking_test') }));

// Review finding 8: the screens show the percentage from fuelLevel and the litres from fuel, each only when sent
test('screens: fuel shows as percentage and litres, never litres as a percentage', async () => {
  const { readFile } = await import('node:fs/promises');
  const core = await readFile(new URL('../assets/platform-core.js', import.meta.url), 'utf8');
  const B = {}; new Function('B', core.match(/^B\.fuelText = .*$/m)[0])(B);
  assert.equal(B.fuelText({ fuel: 60, fuelLevel: 15 }), '15% · 60 لتر');
  assert.equal(B.fuelText({ fuel: 60 }), '60 لتر');
  assert.equal(B.fuelText({ fuelLevel: 15.4 }), '15%');
  assert.equal(B.fuelText({}), '');
  const views = await readFile(new URL('../assets/platform-views.js', import.meta.url), 'utf8');
  assert.doesNotMatch(views, /B\.n\(a\.fuel\b/, 'no screen prints the raw fuel attribute as a number without its unit');
});

test('adapter keeps the sensor readings and the raw attributes, with external power and internal battery apart (review finding 31)', () => {
  const p = positionFrom({ id: 1, deviceId: 1, latitude: 24, longitude: 46, valid: true, fixTime: 'T',
    attributes: { io9: 2965, power: 27.6, battery: 4.1, in1: true, in2: 0, out1: false, io999: 5, note: 'x'.repeat(300), obj: { a: 1 }, 'bad key': 1 } }, {});
  assert.deepEqual(p.io.analogInput1, { raw: 2965, volts: 2.965, source: 'io9' }, 'io9 is a voltage, never a weight');
  assert.equal(p.io.externalPowerV, 27.6); assert.equal(p.io.internalBatteryV, 4.1);
  assert.deepEqual(p.io.inputs, { in1: true, in2: false }); assert.deepEqual(p.io.outputs, { out1: false });
  assert.equal(p.raw.io999, 5, 'an attribute this layer does not know is kept'); assert.equal(p.raw.io9, 2965); assert.equal(p.raw.battery, 4.1);
  assert.equal(p.raw.note.length, 200); assert.equal('obj' in p.raw, false); assert.equal('bad key' in p.raw, false);
  assert.equal(JSON.stringify(p).includes('weight'), false);
  const none = positionFrom({ id: 2, deviceId: 1, latitude: 24, longitude: 46, attributes: {} }, {});
  assert.deepEqual([none.io.externalPowerV, none.io.internalBatteryV, none.io.analogInput1], [null, null, null], 'missing stays missing');
});

test('analog input 1 is read from adc1 (volts) when Traccar has a device model set and sends no io9 (review finding 41)', () => {
  const at = attributes => positionFrom({ id: 3, deviceId: 1, latitude: 24, longitude: 46, valid: true, fixTime: 'T', attributes }, {}).io.analogInput1;
  assert.deepEqual(at({ adc1: 2.965 }), { raw: 2965, volts: 2.965, source: 'adc1' }, 'same input, same millivolts');
  assert.deepEqual(at({ adc1: '21.305' }), { raw: 21305, volts: 21.305, source: 'adc1' });
  assert.deepEqual(at({ io9: 2965, adc1: 9 }), { raw: 2965, volts: 2.965, source: 'io9' }, 'io9 wins when both are sent');
  assert.equal(at({ adc1: '' }), null, 'an empty adc1 is no reading');
});
