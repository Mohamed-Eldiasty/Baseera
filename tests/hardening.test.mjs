// Sign-in limits, session length and the public status page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { startTraccar, startBaseera } from './helpers.mjs';

test('sign-in and status hardening', async t => {
  const traccar = await startTraccar(), T = { TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, TRACCAR_ADMIN_USER: 'admin@test', TRACCAR_ADMIN_PASS: 'pw-test-1' };
  const s = await startBaseera(T);
  t.after(() => { s.stop(); traccar.close(); });
  const signIn = (email, password) => s.call('/api/traccar?p=/session', { body: { email, password } });

  await t.test('the sign-in cookie lasts 7 days by default', async () => {
    const c = (await signIn('a@test', 'pw-test-2')).headers.get('set-cookie');
    assert.match(c, /Max-Age=604800/); assert.match(c, /HttpOnly/);
  });
  await t.test('repeated sign-in attempts from one visitor are refused for a while', async () => {
    let r; for (let i = 0; i < 19; i++) { r = await signIn('a@test', 'wrong'); assert.equal(r.status, 401, 'attempt ' + (i + 2)); }
    r = await signIn('a@test', 'pw-test-2'); assert.equal(r.status, 429); assert.ok(r.headers.get('retry-after'));
    assert.ok(!r.headers.get('set-cookie'), 'no session after the limit');
  });
  await t.test('the public status page shows server health but not the number of vehicles', async () => {
    const r = (await s.call('/api/status')).json; assert.equal(r.gpsServer, 'up'); assert.equal(r.devices, null);
  });
  await t.test('vehicle counts appear only when switched on', async () => {
    const shown = await startBaseera({ ...T, STATUS_SHOW_DEVICES: 'true' }); t.after(() => shown.stop());
    assert.equal((await shown.call('/api/status')).json.devices.total, 2);
  });
  await t.test('browser security headers are configured for Vercel', async () => {
    const h = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8')).headers[0].headers.map(x => x.key);
    for (const k of ['X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy', 'Permissions-Policy']) assert.ok(h.includes(k), k);
  });
});

// Vercel Hobby deploys at most 12 serverless functions: every api/*.js not starting with "_" is one. A 13th fails the whole deployment.
test('deployment stays within 12 functions, and every rewrite points to one of them', async () => {
  const { readdir } = await import('node:fs/promises');
  const fns = (await readdir(new URL('../api/', import.meta.url))).filter(f => f.endsWith('.js') && !f.startsWith('_'));
  assert.ok(fns.length <= 12, `${fns.length} functions: ${fns.join(', ')}`);
  const cfg = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  for (const r of cfg.rewrites || []) assert.ok(fns.includes(r.destination.split('?')[0].replace('/api/', '') + '.js'), r.destination);
});
