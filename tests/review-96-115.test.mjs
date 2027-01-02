// Review of part three (53314dc, PR #65), findings 96 to 115: one lasting test per fix. Findings 102, 103 and 104 are in
// tests/equipment.test.mjs and tests/drivers.test.mjs; 98 in tests/share.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { startTraccar, startBaseera, freshDatabase } from './helpers.mjs';
import { signalsFrom, modelReadingsFrom } from '../api/_tracking.js';
import { engineState } from '../api/_analytics.js';
import { ALARMS, ALARM_INFO, alarmName } from '../api/_alarms.js';
import { DTC } from '../api/_dtc.js';
import { newKey } from '../api/_apikeys.js';

const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
const ADMIN = { TRACCAR_ADMIN_USER: 'admin@test', TRACCAR_ADMIN_PASS: 'pw-test-1' };

async function company(s) {
  const [admin, a] = await Promise.all([1, 2].map(s.login));
  const ok = async (path, body) => { const r = await s.call(path, { cookie: admin, body }); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
  const co = (await ok('/api/tenants', { op: 'save', tenant: { name: 'Co A' } })).id;
  await ok('/api/tenants', { op: 'member', userId: 2, tenantId: co, role: 'tenant_admin' });
  await ok('/api/registry', { op: 'import', rows: [{ imei: '350000000000014' }] }); await ok('/api/registry', { op: 'link' });
  await ok('/api/registry', { op: 'move', deviceId: 1, to: 'assigned', tenantId: co });
  return { admin, a, co, ok };
}

// 97: the tracking link and the customer API never fall back to the Traccar admin account
for (const [name, env] of [['no reading user at all', {}], ['a reading user with no password', { TRACCAR_SHARE_USER: 'v@test', TRACCAR_API_USER: 'v@test' }]])
  test('97: ' + name + ' turns links and keys off, never the admin account', async t => {
    const traccar = await startTraccar();
    const s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, ...ADMIN, ...env });
    t.after(() => { s.stop(); traccar.close(); });
    const { a } = await company(s);
    const list = await s.call('/api/share', { cookie: a });
    assert.equal(list.json.ready, false);
    const made = await s.call('/api/share', { cookie: a, body: { op: 'create', deviceId: 1, hours: 1 } });
    assert.equal(made.status, 503); assert.match(made.json.error, /حساب القراءة غير مُعدّ/);
    assert.equal((await s.call('/api/keys', { cookie: a })).json.ready, false);
    const key = await s.call('/api/keys', { cookie: a, body: { op: 'create', name: 'ERP', scopes: ['vehicles'], days: 30 } });
    assert.equal(key.status, 503);
    const before = traccar.seen.length;
    assert.equal((await s.call('/api/v1/vehicles', { headers: { Authorization: 'Bearer ' + newKey() } })).status, 503);
    assert.ok(!traccar.seen.slice(before).some(x => /devices|positions/.test(x)), 'no vehicle is read at all, so never as the admin');
  });

test('97: the screens hide the new-link and new-key buttons when the server has no reading user', () => {
  assert.match(app, /ready===false/);
});

// 99 and 112: a suspended company's link stops; the link shows the time of the place itself
async function shareSuite(t, env) {
  const traccar = await startTraccar();
  const s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, ...ADMIN, TRACCAR_SHARE_USER: 'v@test', TRACCAR_SHARE_PASS: 'pw-test-4', ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const { a, co, ok } = await company(s);
  const made = (await s.call('/api/share', { cookie: a, body: { op: 'create', deviceId: 1, hours: 24 } })).json;
  const view = () => s.call('/api/share', { body: { op: 'view', t: made.token } });
  await t.test('112: the place comes with its own time, apart from the device\'s last contact', async () => {
    const r = (await view()).json;
    assert.equal(r.fixTime, '2026-12-23T10:00:00.000Z'); assert.ok(r.lastUpdate && r.lastUpdate !== r.fixTime);
    const page = readFileSync(new URL('../track.html', import.meta.url), 'utf8');
    assert.match(page, /وقت هذا المكان/); assert.match(page, /آخر اتصال من الجهاز/);
  });
  await t.test('99: the link stops while the company is suspended, and works again after', async () => {
    await ok('/api/tenants', { op: 'save', tenant: { id: co, name: 'Co A', status: 'suspended' } });
    assert.equal((await view()).status, 404);
    await ok('/api/tenants', { op: 'save', tenant: { id: co, name: 'Co A', status: 'active' } });
    assert.equal((await view()).status, 200);
  });
}
test('99 and 112: JSON file', t => shareSuite(t, {}));
test('99 and 112: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  shareSuite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_r96_share') }));

// 100: two work orders for the same fault sent at the same moment give one open work order (119: in any order)
async function woSuite(t, env) {
  const traccar = await startTraccar();
  const s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const a = await s.login(2);
  const put = id => s.call('/api/store', { cookie: a, body: { op: 'put', changes: [{ c: 'workOrders', r: { id, type: 'CM', status: 'open', opened: '2026-12-28T08:00:00.000Z', desc: 'x', deviceId: 1, fault: 'P0217' } }] } });
  const r = await Promise.all(['WO-R1', 'WO-R2', 'WO-R3'].map(put));
  assert.deepEqual(r.map(x => x.status).sort(), [200, 409, 409]);
  const open = (await s.call('/api/store', { cookie: a })).json.workOrders.filter(w => w.fault === 'P0217' && w.status === 'open');
  assert.equal(open.length, 1);
  // 119: two saves with the same five faults, one in order and one reversed: one keeps all five, the other is refused
  // with the reason (409), never a server error from the two waiting on each other
  const codes = ['P0101', 'P0102', 'P0103', 'P0104', 'P0105'];
  const many = (tag, list) => s.call('/api/store', { cookie: a, body: { op: 'put', changes: list.map(f => (
    { c: 'workOrders', r: { id: 'WO-' + tag + f, type: 'CM', status: 'open', opened: '2026-12-28T08:00:00.000Z', desc: 'x', deviceId: 1, fault: f } })) } });
  for (let round = 0; round < 3; round++) {
    const both = await Promise.all([many('A' + round, codes), many('B' + round, [...codes].reverse())]);
    assert.deepEqual(both.map(x => x.status).sort(), round ? [409, 409] : [200, 409], JSON.stringify(both.map(x => x.json)));
  }
  const kept = (await s.call('/api/store', { cookie: a })).json.workOrders.filter(w => codes.includes(w.fault) && w.status === 'open');
  assert.equal(kept.length, 5, 'one work order for each fault');
}
test('100: JSON file', t => woSuite(t, {}));
test('100: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  woSuite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_r96_wo') }));

// 101: faults where driving on can wreck the engine are the most urgent, with a stop-safely step
test('101: fuel pressure, crank sensor, timing and oil pressure faults say stop safely', () => {
  for (const c of ['P0520', 'P0087', 'P0088', 'P0335', 'P0016']) {
    assert.equal(DTC[c][2], 3, c); assert.match(DTC[c][3], /أوقف المركبة بأمان/, c); assert.match(DTC[c][4], /Stop safely/i, c);
  }
  for (let n = 0; n <= 6; n++) assert.match(DTC['P030' + n][4], /flashing, stop safely/, 'P030' + n);
  assert.match(DTC.P2463[3], /^ابحث أولًا عن سبب/);
});

// 106 to 108: FMC650 names, a sensor error is never a temperature, and the overheating alert on an FMC130 with a CAN reader
test('106: on an FMC650 Traccar\'s FMB names are never read; the model\'s own io is', () => {
  const a = { faultCount: 62, engineLoad: 20, coolantTemp: 23, rpm: 1507, fuelUsed: 327.75, temp1: 1638407.3, io85: 55, io86: 45000, io88: 1320, io127: 88 };
  const s = signalsFrom(a, null, {}, 'FMC650');
  assert.deepEqual([s.engineLoad.value, s.engineLoad.source, s.engineRpm.value, s.fuelUsed.value], [55, 'io85', 1320, 45000]);
  assert.equal(s.coolantTemp.source, 'io127'); assert.equal(s.coolantTemp.unconfirmed, true);
  const r = modelReadingsFrom(a, 'FMC650').readings;
  assert.equal(r.dallasTemp1, undefined, 'Traccar\'s 4-byte temp1 is not read on an FMC650');
  // FMC650 Dallas is 2 bytes, signed: 65481 is -5.5 °C
  assert.equal(modelReadingsFrom({ io72: 250, io73: 65481 }, 'FMC650').readings.dallasTemp2.value, -5.5);
});

test('106: PTO «not available» is not «engaged», and PTO drive says its state', () => {
  const r = modelReadingsFrom({ io83: 2, io137: 3 }, 'FMC650').readings;
  assert.equal(r.pto.state, null); assert.equal(r.pto.notAvailable, true);
  assert.equal(r.ptoDrive.stateName, 'not_available');
  assert.equal(modelReadingsFrom({ io137: 1 }, 'FMC650').readings.ptoDrive.stateName, 'engaged');
  assert.equal(modelReadingsFrom({ io83: 1 }, 'FMC650').readings.pto.state, true);
});

test('107: a temperature or humidity sensor\'s error code is never shown as a reading', () => {
  // Traccar's own names (already scaled): Dallas 85 / 200 / 300 / 400, BLE 327.67, humidity 6553.5
  const t = modelReadingsFrom({ temp1: 85, temp2: 200, temp3: 300, temp4: 400, bleTemp4: 327.67 }, 'FMC130').readings;
  assert.deepEqual(['dallasTemp1', 'dallasTemp2', 'dallasTemp3', 'dallasTemp4', 'bleTemp4'].map(k => [t[k].value, t[k].error]),
    [[null, 'not_ready'], [null, 'read_error'], [null, 'not_connected'], [null, 'id_failed'], [null, 'not_found']]);
  const raw = modelReadingsFrom({ io72: 3000, io86: 65535, io104: 65533 }, 'FMC130').readings;
  assert.equal(raw.dallasTemp1.error, 'not_connected'); assert.equal(raw.bleHumidity1.error, 'not_found'); assert.equal(raw.bleHumidity2.error, 'abnormal');
  // a raw negative Dallas reading (4 bytes on the FMC130) is signed
  assert.equal(modelReadingsFrom({ io72: 4294967241 }, 'FMC130').readings.dallasTemp1.value, -5.5);
  // BLE 40, 30 and 20 °C are real readings, but older firmware sent them as errors: marked, not hidden
  const b = modelReadingsFrom({ bleTemp1: 40 }, 'FMC130').readings.bleTemp1;
  assert.equal(b.value, 40); assert.equal(b.maybeError, true);
  assert.equal(modelReadingsFrom({ temp1: 25.5 }, 'FMC130').readings.dallasTemp1.value, 25.5);
  // the screen says the sensor is disconnected or faulty, never a number
  const s0 = app.indexOf('var MIO='), src = app.slice(s0, app.indexOf('function snConn(', s0));
  const ctx = vm.createContext({ T: a => a, num: v => String(v), esc: v => String(v) }); vm.runInContext(src, ctx);
  ctx.r = { dallasTemp1: { value: null, error: 'not_connected', code: 3000, unit: '°C' }, dallasTemp2: { value: null, error: 'read_error', code: 2000, unit: '°C' }, pto: { value: 2, state: null, notAvailable: true } };
  const h = vm.runInContext("snModel({modelIo:{model:'FMC130',readings:r}})", ctx);
  assert.match(h, /الحساس مفصول/); assert.match(h, /الحساس عطلان/); assert.match(h, /PTO: <bdi dir="ltr">غير متاح/);
  assert.doesNotMatch(h, /<bdi dir="ltr">\d/, 'no number in place of the reading');
});

test('108: on an FMC130 with a CAN reader, coolant and fuel rate come through, and overheating is raised', () => {
  // with the model exactly «FMC130» Traccar names io115 engineTemp and io110 fuelConsumption
  const s = signalsFrom({ engineTemp: 112.4, fuelConsumption: 18.5, rpm: 1450 }, null, {}, 'FMC130');
  assert.deepEqual([s.coolantTemp.value, s.coolantTemp.source], [112.4, 'engineTemp']);
  assert.equal(s.fuelRate.value, 18.5); assert.equal(s.fuelRate.maybeEstimate, true, 'Traccar also names the GPS estimate fuelConsumption');
  assert.equal(engineState({ signals: s }, 105).overheating, true);
  // a model name Traccar does not know: the raw io
  const raw = signalsFrom({ io115: 884, io110: 185 }, null, {}, 'Teltonika FMC130');
  assert.deepEqual([raw.coolantTemp.value, raw.fuelRate.value], [88.4, 18.5]); assert.equal(raw.fuelRate.maybeEstimate, undefined);
  // no alert on a coolant reading whose meaning is not yet checked (FMC650 io127)
  assert.equal(engineState({ signals: signalsFrom({ io127: 128 }, null, {}, 'FMC650') }, 105).overheating, false);
  assert.match(app, /\(تقديري\)/);
});

// 111: every Traccar alarm has a name, and normal events are not red
test('111: geofence enter and exit and the rest of Traccar\'s alarms have names', () => {
  assert.equal(alarmName('geofenceEnter'), 'دخول منطقة'); assert.equal(alarmName('geofenceExit', 'en'), 'Geofence exited');
  for (const c of ['lowspeed', 'fallDown', 'powerOn', 'lock', 'unlock', 'geofence', 'laneChange', 'parking', 'bonnet', 'footBrake', 'fuelLeak'])
    assert.ok(ALARMS[c], c);
  // 38 position codes, plus the names the receiver raises itself (tests/receiver-alarms.json, tests/receiver-alarms.test.mjs)
  assert.equal(Object.keys(ALARMS).length, 38 + JSON.parse(readFileSync(new URL('./receiver-alarms.json', import.meta.url), 'utf8')).names.length);
  assert.ok(ALARM_INFO.includes('powerRestored') && ALARM_INFO.includes('geofenceEnter') && !ALARM_INFO.includes('sos'));
  assert.deepEqual(JSON.parse(app.match(/var ALARM_INFO=(\[[^\]]*\])/)[1]), ALARM_INFO);
});

// 96: a link with a field name Traccar does not use, in any case, is refused before it reaches Traccar
test('96: «UserId» and other unknown link fields are refused', async t => {
  const traccar = await startTraccar();
  const s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port });
  t.after(() => { s.stop(); traccar.close(); });
  const [admin, a] = await Promise.all([1, 2].map(s.login));
  for (const [cookie, body] of [[admin, { UserId: 3, DeviceId: 1 }], [admin, [{ deviceId: 1, geofenceId: 2 }, { userid: 3, deviceId: 1 }]], [a, { deviceId: 1, ManagedUserId: 3 }]]) {
    const before = traccar.seen.length;
    const r = await s.call('/api/traccar?p=/permissions', { cookie, body });
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.ok(!traccar.seen.slice(before).some(x => x.includes('/permissions')), 'never sent on');
  }
  const ok = await s.call('/api/traccar?p=/permissions', { cookie: admin, body: { deviceId: 1, geofenceId: 2 } });
  assert.notEqual(ok.status, 400, 'Traccar\'s own field names still pass');
});

test('116: the customer API guide says what the code does: no administrator fallback, readable, missing and the 409', async () => {
  const { readFile } = await import('node:fs/promises');
  const doc = await readFile(new URL('../docs/customer-api.md', import.meta.url), 'utf8');
  assert.doesNotMatch(doc, /administrator account \(`TRACCAR_ADMIN_USER`[^)]*\) is used/);
  assert.match(doc, /administrator account is never used/);
  for (const w of ['readable: false', '`missing`', 'vehicle_not_readable', '`503`']) assert.ok(doc.includes(w), w);
});

test('113: a device set to report every 4 hours when parked is off, not unknown; one long silence is still unknown', async () => {
  const { splitDay, gapsOf } = await import('../api/_equipment.js');
  const DAY = '2026-12-27T21:00:00.000Z', t0 = Date.parse(DAY);
  const off = h => ({ fixTime: new Date(t0 + h * 3600000).toISOString(), speed: 0, attributes: { ignition: false } });
  // every 4 hours from 6 hours before the day to its end
  const parked = [-4, 0, 4, 8, 12, 16, 20].map(off);
  assert.deepEqual(gapsOf(parked), { on: 15, off: 360 });
  const x = splitDay(parked, DAY);
  assert.equal(x.off, 24); assert.equal(x.unknown, 0);
  // the default rhythm (about once an hour) keeps 90 minutes, and a 10-hour silence in it is mostly unknown
  const hourly = [-2, -1, 0, 1, 2, 3, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23].map(off);
  assert.deepEqual(gapsOf(hourly), { on: 15, off: 90 });
  const y = splitDay(hourly, DAY);
  assert.equal(y.unknown, 8.5, 'from 4:30 to 13:00 nobody knows');
  // too few gaps: the defaults stay
  assert.deepEqual(gapsOf([off(0), off(4), off(8)]), { on: 15, off: 90 });
});

// 115 (#64 and #60): a key or a link stops when its maker leaves the company; only the company admin sees the keys; a link
// stops when the vehicle is set out of service; a tracking server that is down is not called a database error.
async function leaveSuite(t, env) {
  const traccar = await startTraccar();
  const s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, ...ADMIN, TRACCAR_SHARE_USER: 'v@test', TRACCAR_SHARE_PASS: 'pw-test-4',
    TRACCAR_API_USER: 'v@test', TRACCAR_API_PASS: 'pw-test-4', ...env });
  let closed = false;
  t.after(() => { s.stop(); if (!closed) traccar.close(); });
  const { a, co, ok } = await company(s);
  const [b, viewer] = await Promise.all([3, 4].map(s.login));
  await ok('/api/tenants', { op: 'member', userId: 3, tenantId: co, role: 'tenant_admin' });
  await ok('/api/tenants', { op: 'member', userId: 4, tenantId: co, role: 'viewer' });
  const keyA = (await s.call('/api/keys', { cookie: a, body: { op: 'create', name: 'ERP', scopes: ['vehicles', 'positions'], days: 30 } })).json.key;
  const keyB = (await s.call('/api/keys', { cookie: b, body: { op: 'create', name: 'BI', scopes: ['vehicles'], days: 30 } })).json.key;
  const link = async () => { const r = await s.call('/api/share', { cookie: a, body: { op: 'create', deviceId: 1, hours: 24 } }); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json.token; };
  const linkA = await link();
  const api = (key, what = 'vehicles') => s.call('/api/v1/' + what, { headers: { Authorization: 'Bearer ' + key } });
  const view = tok => s.call('/api/share', { body: { op: 'view', t: tok } });
  await t.test('only the company admin sees the keys', async () => {
    const v = (await s.call('/api/keys', { cookie: viewer })).json;
    assert.deepEqual([v.keys, v.hidden, v.canCreate], [[], true, false]);
    assert.ok(!JSON.stringify(v).includes('ERP'));
    assert.equal((await s.call('/api/keys', { cookie: a })).json.keys.length, 2);
  });
  await t.test('a vehicle set out of service stops its link, and back in service it works again', async () => {
    const asset = (await ok('/api/registry', { op: 'saveAsset', asset: { tenantId: co, name: 'Truck A1', kind: 'vehicle' } })).asset;
    await ok('/api/registry', { op: 'move', deviceId: 1, to: 'installed', assetId: asset.id });
    assert.equal((await view(linkA)).status, 200);
    await ok('/api/registry', { op: 'saveAsset', asset: { id: asset.id, tenantId: co, name: 'Truck A1', kind: 'vehicle', status: 'inactive' } });
    assert.equal((await view(linkA)).status, 404);
    await ok('/api/registry', { op: 'saveAsset', asset: { id: asset.id, tenantId: co, name: 'Truck A1', kind: 'vehicle', status: 'active' } });
    assert.equal((await view(linkA)).status, 200);
  });
  await t.test('when the maker leaves, their key and link stop; another admin\'s key goes on', async () => {
    assert.equal((await api(keyA)).status, 200);
    await ok('/api/tenants', { op: 'member', userId: 2, tenantId: null });
    assert.equal((await api(keyA)).status, 401); assert.equal((await view(linkA)).status, 404);
    assert.equal((await api(keyB)).status, 200);
    const gone = (await s.call('/api/keys', { cookie: b })).json.keys.find(k => k.name === 'ERP');
    assert.deepEqual([gone.active, gone.makerLeft], [false, true]);
    const l = (await s.call('/api/share', { cookie: b })).json.links[0];
    assert.deepEqual([l.active, l.makerLeft], [false, true]);
  });
  await t.test('a tracking server that is down is not called a database error', async () => {
    traccar.close(); closed = true; await new Promise(r => setTimeout(r, 50));
    const r = await api(keyB);
    assert.equal(r.status, 502); assert.match(r.json.error, /tracking server/); assert.doesNotMatch(r.json.error, /قاعدة|database|Traccar user/);
  });
}
test('115 (#64, #60): JSON file', t => leaveSuite(t, {}));
test('115 (#64, #60): PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  leaveSuite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_r115_leave') }));

test('115 (#62, #63, #53): fault codes open from the sensors screen, a big fleet reads in parts, the assistant answers', () => {
  assert.ok(app.includes(`data-eqdtc="'+u.devId+'" style="margin-top:4px"`), 'the sensors screen has the button for any vehicle');
  assert.equal(app.split("$" + "$('[data-eqdtc]').forEach").length - 1, 2, 'and it is wired there too');
  const eq = readFileSync(new URL('../api/_view-equipment.js', import.meta.url), 'utf8');
  assert.match(eq, /all\.slice\(part \* MAX_DEVICES, \(part \+ 1\) \* MAX_DEVICES\)/);
  assert.ok(app.includes("euApi('?date='+EU.day+'&part='"));
  const src = readFileSync(new URL('../assistant.js', import.meta.url), 'utf8');
  const box = { window: {}, document: { addEventListener() {} } };
  const kb = src.slice(src.indexOf('var KB'), src.indexOf('var QUICK')), fns = src.match(/function norm[^\n]*\n/)[0] + src.match(/function match[^\n]*\n/)[0];
  vm.runInNewContext(fns + kb + ';this.out=[match("هل تقدرون توقفون المحرك عن بعد").k, match("صلاحيات المستخدمين").k]', box);
  assert.equal(box.out.join(','), 'immob,roles');
});
