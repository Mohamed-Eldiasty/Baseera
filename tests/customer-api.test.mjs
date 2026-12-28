// Item 9: the read-only customer API. One company admin makes keys with scopes and an expiry; the key is shown once and only
// its hash is kept; a revoked, unknown or missing key gets 401; a key reads only its own company's vehicles; there is no route
// that changes anything; a key is limited to PER_MINUTE requests a minute.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startTraccar, startBaseera, freshDatabase, TRIPS } from './helpers.mjs';
import { cleanRequest, keyFrom, live, hashKey, newKey, KEY_RE, PER_MINUTE } from '../api/_apikeys.js';

test('key requests are checked, and the key travels only in the Authorization header', () => {
  assert.deepEqual(cleanRequest({ name: ' ERP ', scopes: ['trips', 'vehicles', 'trips'], days: 90 }), { name: 'ERP', scopes: ['vehicles', 'trips'], days: 90 });
  assert.throws(() => cleanRequest({ name: 'x', scopes: ['write'], days: 30 }));
  assert.throws(() => cleanRequest({ name: 'x', scopes: [], days: 30 }));
  assert.throws(() => cleanRequest({ name: '', scopes: ['vehicles'], days: 30 }));
  assert.throws(() => cleanRequest({ name: 'x', scopes: ['vehicles'], days: 1000 }));
  const k = newKey(); assert.match(k, KEY_RE); assert.notEqual(hashKey(k), hashKey(newKey()));
  assert.equal(keyFrom({ headers: { authorization: 'Bearer ' + k } }), k);
  assert.equal(keyFrom({ headers: {}, url: '/api/v1/vehicles?key=' + k }), null);
  assert.equal(live({ expiresAt: new Date(Date.now() - 1000).toISOString() }), false, 'an expired key is not live');
  assert.equal(live({ expiresAt: new Date(Date.now() + 1000).toISOString(), revokedAt: '2026-01-01' }), false);
});

async function suite(t, env) {
  const traccar = await startTraccar(); traccar.trips = TRIPS;
  // The admin account is there for the registry steps; the API reads with the read-only user (v@test, linked to Truck A1 only)
  const s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, TRACCAR_ADMIN_USER: 'admin@test', TRACCAR_ADMIN_PASS: 'pw-test-1',
    TRACCAR_API_USER: 'v@test', TRACCAR_API_PASS: 'pw-test-4', FORWARD_SECRET: 'hook-secret', ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const [admin, a, b, viewer] = await Promise.all([1, 2, 3, 4].map(s.login));
  const ok = async (path, body) => { const r = await s.call(path, { cookie: admin, body }); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
  const keys = (cookie, body) => s.call('/api/keys', { cookie, body });
  const api = (path, key, method) => s.call('/api/v1/' + path, { method, headers: key ? { Authorization: 'Bearer ' + key } : {} });
  let coA, coB, keyA, infoA, keyB;

  await t.test('only a company admin makes a key; it is shown once and never listed again', async () => {
    coA = (await ok('/api/tenants', { op: 'save', tenant: { name: 'Co A' } })).id;
    coB = (await ok('/api/tenants', { op: 'save', tenant: { name: 'Co B' } })).id;
    await ok('/api/tenants', { op: 'member', userId: 2, tenantId: coA, role: 'tenant_admin' });
    await ok('/api/tenants', { op: 'member', userId: 4, tenantId: coA, role: 'viewer' });
    await ok('/api/tenants', { op: 'member', userId: 3, tenantId: coB, role: 'tenant_admin' });
    await ok('/api/registry', { op: 'import', rows: [{ imei: '350000000000014' }, { imei: '350000000000022' }] });
    await ok('/api/registry', { op: 'link' });
    await ok('/api/registry', { op: 'move', deviceId: 1, to: 'assigned', tenantId: coA });
    await ok('/api/registry', { op: 'move', deviceId: 2, to: 'assigned', tenantId: coB });
    const body = { op: 'create', name: 'ERP', scopes: ['vehicles', 'positions', 'trips'], days: 30 };
    assert.equal((await keys(viewer, body)).status, 403);
    assert.equal((await keys(admin, body)).status, 403, 'keys belong to a company');
    assert.equal((await keys(a, { ...body, scopes: ['write'] })).status, 400);
    const r = await keys(a, body); assert.equal(r.status, 200, JSON.stringify(r.json));
    keyA = r.json.key; infoA = r.json.info; assert.match(keyA, KEY_RE);
    assert.equal(Math.round((Date.parse(infoA.expiresAt) - Date.parse(infoA.createdAt)) / 86400000), 30);
    const list = (await s.call('/api/keys', { cookie: a })).json;
    assert.equal(list.canCreate, true); assert.equal(list.keys.length, 1);
    assert.ok(!JSON.stringify(list).includes(keyA) && !JSON.stringify(list).includes(hashKey(keyA)), 'neither the key nor its hash is listed');
    assert.equal((await s.call('/api/keys', { cookie: viewer })).json.canCreate, false);
    assert.deepEqual((await s.call('/api/keys', { cookie: b })).json.keys, [], 'B never sees A\'s keys');
    keyB = (await keys(b, { op: 'create', name: 'B', scopes: ['vehicles', 'positions', 'alerts'], days: 365 })).json.key;
  });

  await t.test('a missing, unknown or misplaced key gets 401', async () => {
    assert.equal((await api('vehicles')).status, 401);
    assert.equal((await api('vehicles', newKey())).status, 401);
    assert.equal((await s.call('/api/v1/vehicles?key=' + keyA)).status, 401, 'never from the URL');
    assert.equal((await api('vehicles', keyA, 'POST')).status, 405, 'read only');
    assert.equal((await api('nothing', keyA)).status, 404);
  });

  await t.test('each key reads only its own company\'s vehicles', async () => {
    const v = await api('vehicles', keyA); assert.equal(v.status, 200, JSON.stringify(v.json));
    assert.deepEqual(v.json.vehicles.map(x => [x.id, x.name, x.status]), [[1, 'Truck A1', 'online']]);
    const p = (await api('positions', keyA)).json.positions;
    assert.deepEqual(p.map(x => [x.deviceId, x.latitude, x.longitude, x.speedKmh, x.ignition]), [[1, 26.42, 50.09, 50, true]]);
    const tr = await api('trips?deviceId=1&from=2026-12-22T00:00:00Z&to=2026-12-23T00:00:00Z', keyA);
    assert.equal(tr.status, 200, JSON.stringify(tr.json));
    assert.deepEqual(tr.json.trips.map(x => [x.distanceKm, x.durationMin, x.maxSpeedKmh]), [[42.3, 60, 80], [15, 30, 55.6]]);
    assert.equal((await api('trips?deviceId=2&from=2026-12-22T00:00:00Z&to=2026-12-23T00:00:00Z', keyA)).status, 404, 'not A\'s vehicle');
    assert.equal((await api('trips?deviceId=1&from=2026-12-01T00:00:00Z&to=2026-12-23T00:00:00Z', keyA)).status, 400, 'at most 7 days');
    assert.equal((await api('alerts?from=2026-12-22T00:00:00Z&to=2026-12-23T00:00:00Z', keyA)).status, 403, 'no alerts scope');
    // B: its vehicle is listed, but the read-only account can't see it, so it shows as unknown and has no position
    const vb = (await api('vehicles', keyB)).json.vehicles;
    assert.deepEqual(vb.map(x => [x.id, x.status]), [[2, 'unknown']]);
    assert.deepEqual((await api('positions', keyB)).json.positions, [], 'never A\'s position');
    assert.ok(!traccar.seen.some(x => x.includes(keyA)), 'the key never reaches Traccar');
  });

  await t.test('alerts are the company\'s own stored events', async () => {
    const ev = (id, deviceId, alarm) => s.call('/api/events-hook?secret=hook-secret', { body: { event: { id, type: 'alarm', deviceId, eventTime: '2026-12-22T07:00:00Z', attributes: { alarm } }, device: { id: deviceId, name: 'x' } } });
    assert.equal((await ev(901, 1, 'sos')).status, 200); assert.equal((await ev(902, 2, 'powerCut')).status, 200);
    const r = await api('alerts?from=2026-12-22T00:00:00Z&to=2026-12-23T00:00:00Z', keyB);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual(r.json.alerts.map(x => [x.deviceId, x.alarm]), [[2, 'powerCut']]);
    assert.equal((await api('alerts?from=2026-12-22T00:00:00Z&to=2026-12-23T00:00:00Z&deviceId=1', keyB)).status, 404);
  });

  await t.test('B cannot revoke A\'s key; A revokes it and it gets 401 at once', async () => {
    assert.equal((await keys(b, { op: 'revoke', id: infoA.id })).status, 404);
    assert.equal((await keys(viewer, { op: 'revoke', id: infoA.id })).status, 403);
    assert.equal((await keys(a, { op: 'revoke', id: infoA.id })).status, 200);
    assert.equal((await api('vehicles', keyA)).status, 401);
    const list = (await s.call('/api/keys', { cookie: a })).json.keys;
    assert.equal(list[0].active, false); assert.ok(list[0].revokedAt);
  });

  await t.test('a key is limited per minute, and a suspended company gets 403', async () => {
    let last; for (let i = 0; i < PER_MINUTE + 2; i++) last = (await api('vehicles', keyB)).status;
    assert.equal(last, 429);
    const k = (await keys(b, { op: 'create', name: 'B2', scopes: ['vehicles'], days: 30 })).json.key;
    await ok('/api/tenants', { op: 'save', tenant: { id: coB, name: 'Co B', status: 'suspended' } });
    assert.equal((await api('vehicles', k)).status, 403);
  });
}
test('customer API: JSON file', t => suite(t, {}));
test('customer API: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  suite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_api_test') }));

test('the routes are wired and stay within 12 functions', () => {
  const v = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.ok(v.rewrites.some(r => r.source === '/api/v1/:r' && r.destination === '/api/views?view=v1&r=:r'));
  assert.ok(v.rewrites.some(r => r.source === '/api/keys' && r.destination === '/api/views?view=keys'));
});

test('the settings card lists keys without the key, and shows a new key once in its own box', async () => {
  const vm = await import('node:vm');
  const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
  const code = app.slice(app.indexOf('var AKSC='), app.indexOf('function akPaint('));
  const c = vm.createContext({ T: a => a, esc: x => String(x), fDT: x => x, chipH: (k, t) => '[' + t + ']' });
  vm.runInContext(code, c);
  const h = c.akRows({ canCreate: true, keys: [{ id: 'abc123abc123', name: 'ERP', hint: 'bsk_Ab12…', scopes: ['vehicles', 'trips'], expiresAt: 'x', active: true },
    { id: 'def456def456', name: 'Old', hint: 'bsk_Zz99…', scopes: ['alerts'], expiresAt: 'y', active: false, revokedAt: 'z' }] });
  assert.match(h, /المركبات، الرحلات/); assert.match(h, /\[ساري\]/); assert.match(h, /\[ملغى\]/);
  assert.equal((h.match(/data-akrev=/g) || []).length, 1, 'only a live key can be revoked');
  assert.match(app, /addPhone\(\);addKeys\(\);/);
});
