// api/fleet.js, the key-protected feed for the modern platform: both ways of signing in to Traccar,
// the key check, timeouts and the raw sensor fields (io9). A fake Traccar on this machine, sample data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const now = new Date().toISOString();
const POS = { id: 9, deviceId: 1, latitude: 24.7, longitude: 46.7, speed: 10, valid: true, fixTime: now,
  attributes: { ignition: true, motion: true, fuelLevel: 62, fuel: 180, io9: 2965, power: 27.6, battery: 4.1, in1: true, out1: false, sat: 11, odometer: 5000000, hours: 7200000, io999: 5 } };
let auth = [], slow = 0, status = 200;
const traccar = http.createServer((q, r) => {
  auth.push(q.headers.authorization || '');
  if (!q.headers.authorization) { r.statusCode = 401; return r.end('{}'); }
  setTimeout(() => { r.statusCode = status; r.setHeader('Content-Type', 'application/json');
    r.end(JSON.stringify(q.url.startsWith('/api/devices') ? [{ id: 1, name: 'T1', uniqueId: '350000000000014', status: 'online' }, { id: 2, name: 'T2', uniqueId: '350000000000022', status: 'offline' }]
      : q.url.startsWith('/api/positions') ? [POS] : q.url.startsWith('/api/reports/route') ? [POS, { ...POS, id: 10, attributes: { ignition: false } }] : [])); }, slow);
}).listen(0);
await new Promise(r => traccar.once('listening', r));
const URL_ = 'http://127.0.0.1:' + traccar.address().port;
const { default: handler } = await import('../api/fleet.js');
const ENV = ['TRACCAR_URL', 'TRACCAR_TOKEN', 'TRACCAR_ADMIN_USER', 'TRACCAR_ADMIN_PASS', 'DASHBOARD_KEY'];
async function call(env, { key = 'k', url = '/api/fleet', method = 'GET' } = {}) {
  for (const k of ENV) delete process.env[k];
  Object.assign(process.env, { TRACCAR_URL: URL_, DASHBOARD_KEY: 'k' }, env);
  let code, body; const res = { setHeader() {}, status(c) { code = c; return this; }, json(b) { body = b; return this; } };
  await handler({ method, url, headers: key === null ? {} : { 'x-dashboard-key': key } }, res);
  return { code, body };
}
test.after(() => traccar.close());

test('/api/fleet signs in with the admin user and password when there is no token (the live site today)', async () => {
  auth = [];
  const r = await call({ TRACCAR_ADMIN_USER: 'a@test', TRACCAR_ADMIN_PASS: 'pw' });
  assert.equal(r.code, 200); assert.equal(r.body.count, 2);
  assert.ok(auth.every(a => a === 'Basic ' + Buffer.from('a@test:pw').toString('base64')));
});

test('/api/fleet uses the token when there is one', async () => {
  auth = [];
  assert.equal((await call({ TRACCAR_TOKEN: 'tok', TRACCAR_ADMIN_USER: 'a', TRACCAR_ADMIN_PASS: 'b' })).code, 200);
  assert.ok(auth.every(a => a === 'Bearer tok'));
});

test('/api/fleet refuses a wrong or missing key, and says when it is not set up', async () => {
  const env = { TRACCAR_TOKEN: 'tok' };
  assert.equal((await call(env, { key: 'wrong' })).code, 401);
  assert.equal((await call(env, { key: null })).code, 401);
  assert.equal((await call({}, {})).code, 500, 'no token and no admin user');
  assert.equal((await call(env, { method: 'POST' })).code, 405);
});

test('/api/fleet keeps the raw sensor readings and never invents a weight', async () => {
  const u = (await call({ TRACCAR_TOKEN: 'tok' })).body.units.find(x => x.id === 1);
  assert.equal(u.io9, 2965); assert.equal(u.sensorRaw, 2965);
  assert.equal(u.power, 27.6); assert.equal(u.battery, 4.1);
  assert.equal(u.fuelLevel, 62); assert.equal(u.fuelLitres, 180);
  assert.equal(u.sat, 11); assert.equal(u.valid, true); assert.equal(u.in1, true); assert.equal(u.out1, false);
  assert.equal(u.weightKg, null); assert.equal(u.weightTons, null); assert.equal(u.sensorCalibrated, false);
  assert.equal(u.attributes.io999, 5, 'unknown attributes are kept');
  const off = (await call({ TRACCAR_TOKEN: 'tok' })).body.units.find(x => x.id === 2);
  assert.equal(off.io9, null); assert.equal(off.lat, null);
});

test('/api/fleet reports check their input and return the route with io9', async () => {
  const env = { TRACCAR_TOKEN: 'tok' }, day = 864e5, from = new Date(Date.now() - day).toISOString(), to = new Date().toISOString();
  const r = await call(env, { url: `/api/fleet?action=route&deviceId=1&from=${from}&to=${to}` });
  assert.equal(r.code, 200); assert.equal(r.body.points[0].io9, 2965); assert.equal(r.body.points[1].io9, null);
  assert.equal(r.body.total, 2); assert.equal(r.body.thinned, false, 'a short route is sent whole');
  assert.equal((await call(env, { url: `/api/fleet?action=route&deviceId=1,2&from=${from}&to=${to}` })).code, 400);
  assert.equal((await call(env, { url: `/api/fleet?action=trips&deviceId=x&from=${from}&to=${to}` })).code, 400);
  assert.equal((await call(env, { url: `/api/fleet?action=trips&deviceId=1&from=${from}&to=${new Date(Date.now() + 40 * day).toISOString()}` })).code, 400);
  assert.equal((await call(env, { url: '/api/fleet?action=drop' })).code, 400);
});

test('/api/fleet says when Traccar refuses the sign-in or answers with an error', async () => {
  status = 401; assert.deepEqual((await call({ TRACCAR_TOKEN: 'tok' })).body, { error: 'Tracking server authentication failed' });
  status = 500; assert.equal((await call({ TRACCAR_TOKEN: 'tok' })).code, 502);
  status = 200;
});

// The modern platform reads either feed: /api/fleet with the staff key, or /api/vehicles once a user signs in.
// app.html turns a vehicle from /api/vehicles into the same fields, so the screens show the same readings either way.
test('a signed-in vehicle (api/vehicles) reaches the screens with the same readings as /api/fleet', async () => {
  const { readFileSync } = await import('node:fs'), vm = await import('node:vm');
  const { vehicleFrom } = await import('../api/_tracking.js');
  const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
  const code = app.slice(app.indexOf('/* One sign-in.'), app.indexOf('function liveDone('));
  const ctx = { S: {} }; vm.createContext(ctx); vm.runInContext(code + ';this.fromVehicle=fromVehicle;', ctx);
  const unit = (await call({ TRACCAR_TOKEN: 'tok' })).body.units.find(u => u.id === 1);
  const mine = ctx.fromVehicle(JSON.parse(JSON.stringify({ ...vehicleFrom({ id: 1, name: 'T1', uniqueId: '350000000000014', status: 'online', lastUpdate: now }, POS), weight: { status: 'calibration_required' } })));
  for (const k of ['id', 'name', 'imei', 'status', 'lat', 'lon', 'valid', 'fixTime', 'sat', 'ignition', 'motion', 'power', 'battery', 'io9', 'sensorVoltage',
    'fuelLevel', 'fuelLitres', 'in1', 'out1', 'odometerKm', 'hours']) assert.deepEqual(mine[k], unit[k], k);
  assert.equal(Math.round(mine.speedKmh), Math.round(unit.speedKmh));
  assert.equal(mine.attributes.io999, 5, 'unknown readings are kept');
  assert.deepEqual(mine.weight, { status: 'calibration_required' });
  const none = ctx.fromVehicle(JSON.parse(JSON.stringify(vehicleFrom({ id: 2, name: 'T2', status: 'offline' }, null))));
  assert.deepEqual([none.status, none.fixTime, none.lat, none.io9, none.power, none.ignition], ['unknown', null, null, null, null, null], 'nothing is made up for a device with no position');
});

test('/api/fleet reads io9 from adc1 in volts when a device model is set in Traccar (review finding 41)', async () => {
  const before = POS.attributes;
  POS.attributes = { ...before, adc1: 2.965 }; delete POS.attributes.io9;
  try {
    const r = await call({ TRACCAR_TOKEN: 'tok' });
    assert.equal(r.code, 200); const u = r.body.units.find(v => v.id === 1);
    assert.equal(u.io9, 2965);
    const route = await call({ TRACCAR_TOKEN: 'tok' }, { url: `/api/fleet?action=route&deviceId=1&from=${new Date(Date.now() - 864e5).toISOString()}&to=${new Date().toISOString()}` });
    assert.equal(route.body.points[0].io9, 2965);
  } finally { POS.attributes = before; }
});
