// Per-model reading of Teltonika IO numbers (api/_tracking.js MODEL_IO). The numbers are from Teltonika's
// "Data Sending Parameters ID" pages for FMC130 and FMC650; these tests check how they are applied, not the devices.
import test from 'node:test';
import assert from 'node:assert/strict';
import { signalsFrom, positionFrom, vehicleFrom, modelOf, modelReadingsFrom, MODEL_IO } from '../api/_tracking.js';

const msg = { io85: 40, io89: 7300, io104: 512, io6: 4200, io86: 455, io118: 6100, io83: 1, io87: 61 };

test('the same message reads differently on an FMC130 and an FMC650', () => {
  const a = signalsFrom(msg, null, {}, 'FMC130'), b = signalsFrom(msg, null, {}, 'FMC650');
  // io85: engine RPM on the FMC130 (CAN adapter), engine load on the FMC650
  assert.equal(a.engineRpm.value, 40); assert.equal(a.engineRpm.source, 'io85'); assert.equal(a.engineLoad, undefined);
  assert.equal(b.engineLoad.value, 40); assert.equal(b.engineLoad.source, 'io85'); assert.equal(b.engineRpm, undefined);
  // io104: engine hours on the FMC650 only
  assert.equal(b.engineHours.value, 512); assert.equal(b.engineHours.source, 'io104');
  assert.equal(a.engineHours, undefined);
  const ra = modelReadingsFrom(msg, 'FMC130').readings, rb = modelReadingsFrom(msg, 'FMC650').readings;
  // io89: fuel level % on the FMC130, axle 1 weight on the FMC650
  assert.equal(a.fuelLevel.value, 7300); assert.equal(a.fuelLevel.quality, 'out_of_range');
  assert.deepEqual(rb.axleLoad1, { value: 7300, unit: 'kg', source: 'io89' });
  assert.equal(ra.axleLoad1.source, 'io118'); assert.equal(ra.axleLoad1.value, 6100);
  // io104: BLE humidity 2 on the FMC130 (×0.1)
  assert.equal(ra.bleHumidity2.value, 51.2); assert.equal(ra.bleHumidity2.unit, '%RH');
  assert.equal(rb.bleHumidity2, undefined);
  // io6: analog input 2 on the FMC130 only; io83: PTO state on the FMC650
  assert.deepEqual(ra.analogInput2, { value: 4200, unit: 'mV', source: 'io6' });
  assert.equal(rb.analogInput2, undefined);
  assert.equal(rb.pto.state, true);
  assert.equal(b.fuelLevel.value, 61); assert.equal(b.fuelLevel.source, 'io87');
});

test('a device with no model or an unknown model stays raw', () => {
  for (const m of [null, '', 'FMB920', 'Queclink GV300', 123]) {
    assert.equal(modelOf(m), null);
    assert.equal(modelReadingsFrom(msg, m), null);
    assert.deepEqual(signalsFrom(msg, null, {}, m), {}, 'no signal guessed from raw io for ' + m);
    const p = positionFrom({ latitude: 24.7, longitude: 46.7, attributes: msg }, {}, m);
    assert.equal(p.modelIo, null);
    assert.equal(p.raw.io85, 40, 'the raw value is still there');
  }
});

test('model text is matched as a whole model name', () => {
  assert.equal(modelOf('FMC130'), 'FMC130');
  assert.equal(modelOf(' teltonika fmc650 '), 'FMC650');
  assert.equal(modelOf('FMC1300'), null);
});

test('a value the device did not send stays missing, not 0', () => {
  const r = modelReadingsFrom({ io118: 5000 }, 'FMC130').readings;
  assert.deepEqual(Object.keys(r), ['axleLoad1']);
  const s = signalsFrom({}, null, {}, 'FMC650');
  assert.deepEqual(s, {});
  assert.deepEqual(modelReadingsFrom({ io89: '', io90: null, io91: 'x' }, 'FMC650').readings, {});
  assert.equal(modelReadingsFrom({ io89: 0 }, 'FMC650').readings.axleLoad1.value, 0, 'a real 0 the device sent is kept');
});

test('Traccar names come before the raw io, and TRACKING_ATTRIBUTE_MAP before both', () => {
  // Traccar sends rpm itself when it knows the model: its value wins over io85
  const s = signalsFrom({ rpm: 1500, io85: 40 }, null, {}, 'FMC130');
  assert.equal(s.engineRpm.value, 1500); assert.equal(s.engineRpm.source, 'rpm');
  const t = signalsFrom({ hours: 7200000, io104: 9 }, null, {}, 'FMC650');
  assert.equal(t.engineHours.value, 2); assert.equal(t.engineHours.source, 'hours');
  // the map wins over the model table
  const m = signalsFrom({ io85: 40, io4135: 300 }, null, { engineLoad: { attr: 'io4135', scale: 0.1 } }, 'FMC650');
  assert.equal(m.engineLoad.value, 30); assert.equal(m.engineLoad.source, 'io4135');
  // Traccar names for the model readings too
  const r = modelReadingsFrom({ temp1: 4.5, io72: 999, adc2: 3.1, driverUniqueId: '0A1B2C', bleTemp1: -18.2 }, 'FMC130').readings;
  assert.deepEqual(r.dallasTemp1, { value: 4.5, unit: '°C', source: 'temp1' });
  assert.deepEqual(r.analogInput2, { value: 3100, unit: 'mV', source: 'adc2' });
  assert.deepEqual(r.driverId, { value: '0A1B2C', source: 'driverUniqueId' });
  assert.equal(r.bleTemp1.value, -18.2); assert.equal(r.bleTemp1.scaleBySensor, true);
  const raw = modelReadingsFrom({ io72: 45, io25: -1820 }, 'FMC130').readings;
  assert.equal(raw.dallasTemp1.value, 4.5); assert.equal(raw.bleTemp1.value, -18.2);
});

test('FMC650 tyre pressures are marked unconfirmed and keep the value as sent', () => {
  const r = modelReadingsFrom({ io10192: 205, io10215: 0 }, 'FMC650').readings;
  assert.deepEqual(r.tyrePressure1, { value: 205, unit: null, source: 'io10192', unconfirmed: true });
  assert.equal(r.tyrePressure24.value, 0);
  assert.equal(Object.keys(MODEL_IO.FMC650.readings).filter(k => k.startsWith('tyrePressure')).length, 24);
  assert.equal(Object.keys(MODEL_IO.FMC650.readings).filter(k => k.startsWith('axleLoad')).length, 15);
});

test('vehicleFrom reads with the device model', () => {
  const v = vehicleFrom({ id: 1, name: 'T', model: 'FMC650', status: 'online', lastUpdate: new Date().toISOString() },
    { latitude: 24, longitude: 46, attributes: { io85: 55, io89: 8000 } });
  assert.equal(v.position.signals.engineLoad.value, 55);
  assert.equal(v.position.modelIo.model, 'FMC650');
  assert.equal(v.position.modelIo.readings.axleLoad1.value, 8000);
});

test('the sensors screen shows model readings and asks for a model when none is set', async () => {
  const { readFileSync } = await import('node:fs');
  const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
  assert.match(app, /modelIo:p\.modelIo\|\|null/);
  assert.match(app, /T\('قراءات حسب الموديل','Model readings'\)/);
  assert.match(app, /T\('حدّد موديل الجهاز','Set the device model'\)/);
  assert.match(app, /T\('\(خام\)','\(raw\)'\)/);
});

test('through the server: an FMC130 device comes back with its model readings, a device with no model without', async t => {
  const { startTraccar, startBaseera } = await import('./helpers.mjs');
  const traccar = await startTraccar(), s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port });
  t.after(() => { s.stop(); traccar.close(); });
  const admin = await s.login(1);
  const r = await s.call('/api/vehicles', { cookie: admin });
  assert.equal(r.status, 200);
  const one = r.json.vehicles.find(v => v.id === 1), two = r.json.vehicles.find(v => v.id === 2);
  assert.equal(one.deviceModel, 'FMC130');
  assert.equal(one.position.modelIo.model, 'FMC130');
  assert.equal(one.position.signals.fuelLevel.source, 'io89', 'io89 is fuel level on an FMC130');
  assert.equal(one.position.signals.engineRpm.source, 'rpm', 'Traccar\'s own rpm comes first');
  assert.equal(two.position.modelIo, null);
});

test('snModel draws each model reading, marks raw tyre pressure, and draws nothing without readings', async () => {
  const { readFileSync } = await import('node:fs');
  const vm = await import('node:vm');
  const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
  const s0 = app.indexOf('var MIO='), src = app.slice(s0, app.indexOf('function snConn(', s0));
  const ctx = { T: (a) => a, num: (v, d) => (d ? Number(v).toFixed(d) : String(Math.round(v))), esc: (v) => String(v) }; vm.createContext(ctx);
  vm.runInContext(src, ctx);
  const h = vm.runInContext("snModel({modelIo:{model:'FMC650',readings:{axleLoad1:{value:7300,unit:'kg',source:'io89'},pto:{value:1,state:true,source:'io83'},tyrePressure2:{value:205,unit:null,source:'io10193',unconfirmed:true}}}})", ctx);
  assert.match(h, /وزن المحور 1: <bdi dir="ltr">7300 kg/);
  assert.match(h, /PTO: <bdi dir="ltr">معشّق/);
  assert.match(h, /ضغط الإطار 2: <bdi dir="ltr">205<\/bdi> <small>\(خام\)/);
  assert.equal(vm.runInContext("snModel({modelIo:null})", ctx), '');
  assert.equal(vm.runInContext("snModel({modelIo:{model:'FMC130',readings:{}}})", ctx), '');
});
