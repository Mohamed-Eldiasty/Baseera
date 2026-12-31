// Item 5: a tracking link for one vehicle, for 1 hour, 1 day or 3 days. Only the company admin makes or revokes one; the key is
// shown once and only its hash is kept; the link shows the place and the last update only; it dies when it expires, when it is
// revoked and when the vehicle leaves the company; a company never sees or revokes another company's links.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startTraccar, startBaseera, freshDatabase } from './helpers.mjs';
import { hashOf } from '../api/_view-share.js';

async function suite(t, env) {
  const traccar = await startTraccar();
  // The admin account is there for the registry steps; the link reads with the read-only user (v@test, linked to Truck A1)
  const s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, TRACCAR_ADMIN_USER: 'admin@test', TRACCAR_ADMIN_PASS: 'pw-test-1',
    TRACCAR_SHARE_USER: 'v@test', TRACCAR_SHARE_PASS: 'pw-test-4', ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const [admin, a, b, viewer] = await Promise.all([1, 2, 3, 4].map(s.login));
  const ok = async (path, body) => { const r = await s.call(path, { cookie: admin, body }); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
  const share = (cookie, body) => s.call('/api/share', { cookie, body });
  const view = token => s.call('/api/share', { body: { op: 'view', t: token } });
  let coA, coB, made;

  await t.test('only the company admin of the vehicle\'s company makes a link, and the key is shown once', async () => {
    coA = (await ok('/api/tenants', { op: 'save', tenant: { name: 'Co A' } })).id;
    coB = (await ok('/api/tenants', { op: 'save', tenant: { name: 'Co B' } })).id;
    await ok('/api/tenants', { op: 'member', userId: 2, tenantId: coA, role: 'tenant_admin' });
    await ok('/api/tenants', { op: 'member', userId: 4, tenantId: coA, role: 'viewer' });
    await ok('/api/tenants', { op: 'member', userId: 3, tenantId: coB, role: 'tenant_admin' });
    assert.equal((await share(a, { op: 'create', deviceId: 1, hours: 24 })).status, 409, 'not yet the company\'s in the registry');
    await ok('/api/registry', { op: 'import', rows: [{ imei: '350000000000014' }] });
    await ok('/api/registry', { op: 'link' });
    await ok('/api/registry', { op: 'move', deviceId: 1, to: 'assigned', tenantId: coA });
    assert.equal((await share(viewer, { op: 'create', deviceId: 1, hours: 24 })).status, 403);
    assert.equal((await share(admin, { op: 'create', deviceId: 1, hours: 24 })).status, 403, 'links belong to a company');
    assert.equal((await share(b, { op: 'create', deviceId: 1, hours: 24 })).status, 404, 'B does not have the vehicle');
    assert.equal((await share(a, { op: 'create', deviceId: 1, hours: 5 })).status, 400, '1, 24 or 72 hours only');
    const r = await share(a, { op: 'create', deviceId: 1, hours: 24 });
    assert.equal(r.status, 200, JSON.stringify(r.json)); made = r.json;
    assert.match(made.token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(made.link.id, hashOf(made.token));
    const hours = (Date.parse(made.link.expiresAt) - Date.parse(made.link.createdAt)) / 3600000;
    assert.equal(hours, 24);
    const list = (await s.call('/api/share', { cookie: a })).json;
    assert.equal(list.canCreate, true); assert.equal(list.links.length, 1);
    assert.ok(!JSON.stringify(list).includes(made.token), 'the key is never shown again');
    assert.equal((await s.call('/api/share', { cookie: viewer })).json.canCreate, false);
    assert.deepEqual((await s.call('/api/share', { cookie: b })).json.links, [], 'B never sees A\'s links');
  });

  await t.test('the link shows the place and the last update, and nothing else', async () => {
    const r = await view(made.token);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.deepEqual(Object.keys(r.json).sort(), ['expiresAt', 'fixTime', 'lastUpdate', 'lat', 'lon']);
    assert.deepEqual([r.json.lat, r.json.lon], [26.42, 50.09]);
    assert.equal((await view('x'.repeat(43))).status, 404);
    assert.equal((await view('short')).status, 404);
    assert.ok(!traccar.seen.some(x => x.includes(made.token)), 'the key never reaches Traccar');
  });

  await t.test('B cannot revoke A\'s link; A revokes it and it stops at once, with an audit entry', async () => {
    assert.equal((await share(b, { op: 'revoke', id: made.link.id })).status, 404);
    assert.equal((await view(made.token)).status, 200);
    assert.equal((await share(viewer, { op: 'revoke', id: made.link.id })).status, 403);
    const r = await share(a, { op: 'revoke', id: made.link.id });
    assert.equal(r.status, 200); assert.ok(r.json.link.revokedAt);
    assert.equal((await view(made.token)).status, 404);
    const audit = await s.call('/api/audit', { cookie: admin });
    assert.ok(JSON.stringify(audit.json).includes('shares'), 'the change is in the audit log');
  });

  await t.test('a link stops when the vehicle leaves the company', async () => {
    const r = (await share(a, { op: 'create', deviceId: 1, hours: 1 })).json;
    assert.equal((await view(r.token)).status, 200);
    await ok('/api/registry', { op: 'move', deviceId: 1, to: 'in_stock' });
    assert.equal((await view(r.token)).status, 404);
  });
}
test('tracking links: JSON file', t => suite(t, {}));
test('tracking links: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  suite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_share_test') }));

test('a read-only user is enough, and one that does not see the vehicle gives a clear answer', async t => {
  const traccar = await startTraccar(), url = 'http://127.0.0.1:' + traccar.port;
  const s = await startBaseera({ TRACCAR_URL: url, TRACCAR_ADMIN_USER: 'admin@test', TRACCAR_ADMIN_PASS: 'pw-test-1', TRACCAR_SHARE_USER: 'b@test', TRACCAR_SHARE_PASS: 'pw-test-3' });
  t.after(() => { s.stop(); traccar.close(); });
  const [admin, a] = await Promise.all([1, 2].map(s.login));
  const ok = async (path, body) => { const r = await s.call(path, { cookie: admin, body }); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
  const co = (await ok('/api/tenants', { op: 'save', tenant: { name: 'Co A' } })).id;
  await ok('/api/tenants', { op: 'member', userId: 2, tenantId: co, role: 'tenant_admin' });
  await ok('/api/registry', { op: 'import', rows: [{ imei: '350000000000014' }] }); await ok('/api/registry', { op: 'link' });
  await ok('/api/registry', { op: 'move', deviceId: 1, to: 'assigned', tenantId: co });
  // finding 98: a link that could never show the vehicle is not made, and the reason is said
  const made = await s.call('/api/share', { cookie: a, body: { op: 'create', deviceId: 1, hours: 1 } });
  assert.equal(made.status, 409, 'b@test is not linked to Truck A1'); assert.match(made.json.error, /غير مربوط بهذه المركبة/);
});

test('the tracking page keeps the key out of URLs the server sees', () => {
  const page = readFileSync(new URL('../track.html', import.meta.url), 'utf8');
  assert.match(page, /location\.hash/); assert.match(page, /method:'POST'/);
  assert.doesNotMatch(page, /\/api\/share\?/); assert.match(page, /noindex/); assert.match(page, /no-referrer/);
  assert.match(readFileSync(new URL('../robots.txt', import.meta.url), 'utf8'), /Disallow: \/track\.html/);
});
