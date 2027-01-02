// Tracking-link limits (decided Dec 29, see launch/fixes.md). The count is per visitor and per link, so people behind one mobile
// network address no longer use up each other's links; wrong, revoked or ended links are counted per visitor on their own, and
// past that limit a visitor is turned away before any lookup. The page stops asking after 30 minutes with nobody at it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startTraccar, startBaseera, freshDatabase } from './helpers.mjs';
import { hashOf } from '../api/_view-share.js';

async function suite(t, env) {
  const traccar = await startTraccar();
  const s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, TRACCAR_ADMIN_USER: 'admin@test', TRACCAR_ADMIN_PASS: 'pw-test-1',
    TRACCAR_SHARE_USER: 'v@test', TRACCAR_SHARE_PASS: 'pw-test-4', ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const [admin, a] = await Promise.all([1, 2].map(s.login));
  const ok = async (path, body) => { const r = await s.call(path, { cookie: admin, body }); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
  const co = (await ok('/api/tenants', { op: 'save', tenant: { name: 'Co A' } })).id;
  await ok('/api/tenants', { op: 'member', userId: 2, tenantId: co, role: 'tenant_admin' });
  await ok('/api/registry', { op: 'import', rows: [{ imei: '350000000000014' }] });
  await ok('/api/registry', { op: 'link' });
  await ok('/api/registry', { op: 'move', deviceId: 1, to: 'assigned', tenantId: co });
  const make = async () => { const r = await s.call('/api/share', { cookie: a, body: { op: 'create', deviceId: 1, hours: 24 } }); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json.token; };
  const view = (token, ip) => s.call('/api/share', { body: { op: 'view', t: token }, headers: { 'x-real-ip': ip } });
  const [one, two] = [await make(), await make()];

  await t.test('one visitor\'s count is per link, and other visitors are not affected', async () => {
    for (let i = 0; i < 120; i++) assert.equal((await view(one, '10.0.0.1')).status, 200, 'ask ' + (i + 1));
    assert.equal((await view(one, '10.0.0.1')).status, 429, 'the 121st ask for the same link in 15 minutes');
    assert.equal((await view(two, '10.0.0.1')).status, 200, 'another link from the same address still opens');
    assert.equal((await view(one, '10.0.0.2')).status, 200, 'the same link from another address still opens');
  });

  await t.test('wrong keys are counted on their own, and past the limit the visitor is turned away before any lookup', async () => {
    const wrong = i => ('w' + i).padEnd(43, 'x');
    for (let i = 0; i < 60; i++) assert.equal((await view(wrong(i), '10.0.0.3')).status, 404, 'wrong key ' + (i + 1));
    const seen = traccar.seen.length;
    assert.equal((await view(wrong(99), '10.0.0.3')).status, 429);
    assert.equal((await view(two, '10.0.0.3')).status, 429, 'a good link too, from a visitor past the limit');
    assert.equal((await view('short', '10.0.0.3')).status, 429, 'a malformed key too');
    assert.equal(traccar.seen.length, seen, 'nothing was read from Traccar for a turned-away visitor');
    assert.equal((await view('short', '10.0.0.4')).status, 404, 'a malformed key from another address is just not found');
    assert.equal((await view(two, '10.0.0.4')).status, 200, 'and that address still opens a good link');
  });

  await t.test('a revoked link counts as a miss', async () => {
    const three = await make();
    assert.equal((await s.call('/api/share', { cookie: a, body: { op: 'revoke', id: hashOf(three) } })).status, 200);
    assert.equal((await view(three, '10.0.0.5')).status, 404);
    for (let i = 0; i < 59; i++) assert.equal((await view(('r' + i).padEnd(43, 'x'), '10.0.0.5')).status, 404);
    assert.equal((await view(two, '10.0.0.5')).status, 429, 'the revoked link was the 60th miss');
  });
}
test('tracking-link limits: JSON file', t => suite(t, {}));
test('tracking-link limits: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  suite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_share_limits_test') }));

test('the tracking page stops asking after 30 minutes with nobody at it, and says so', () => {
  const page = readFileSync(new URL('../track.html', import.meta.url), 'utf8');
  assert.match(page, /IDLE=30/);
  assert.match(page, /id="more" hidden/);
  assert.match(page, /توقف التحديث التلقائي بعد 30 دقيقة/);
  assert.match(page, /r\.status===429/, 'a turned-away page says so and keeps the place it had');
  assert.match(page, /timer=setInterval\(tick,60000\)/);
});
