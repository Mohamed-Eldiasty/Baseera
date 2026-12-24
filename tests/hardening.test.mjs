// Sign-in limits, session length and the public status page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { startTraccar, startBaseera } from './helpers.mjs';

test('sign-in and status hardening', async t => {
  const traccar = await startTraccar(), T = { TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, TRACCAR_ADMIN_USER: 'admin@test', TRACCAR_ADMIN_PASS: 'pw-test-1' };
  const s = await startBaseera(T);
  t.after(() => { s.stop(); traccar.close(); });
  const signIn = (email, password, ip) => s.call('/api/traccar?p=/session', { body: { email, password }, headers: ip ? { 'x-real-ip': ip } : {} });

  await t.test('the sign-in cookie lasts 7 days by default', async () => {
    const c = (await signIn('a@test', 'pw-test-2')).headers.get('set-cookie');
    assert.match(c, /Max-Age=604800/); assert.match(c, /HttpOnly/);
  });
  await t.test('repeated sign-in attempts from one visitor are refused for a while', async () => {
    let r; for (let i = 0; i < 19; i++) { r = await signIn(`guess${i}@test`, 'wrong'); assert.equal(r.status, 401, 'attempt ' + (i + 2)); }
    r = await signIn('a@test', 'pw-test-2'); assert.equal(r.status, 429); assert.ok(r.headers.get('retry-after'));
    assert.ok(!r.headers.get('set-cookie'), 'no session after the limit');
  });
  await t.test('guessing one account from many addresses is refused for a while (review finding 18)', async () => {
    let r; for (let i = 0; i < 10; i++) { r = await signIn('b@test', 'wrong', '10.9.0.' + i); assert.equal(r.status, 401, 'attempt ' + (i + 1)); }
    r = await signIn('B@test ', 'wrong', '10.9.1.1'); assert.equal(r.status, 429, 'the same account, written differently, from a new address');
    r = await signIn('c@test', 'wrong', '10.9.1.2'); assert.equal(r.status, 401, 'other accounts are not held');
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

// The platform's menu, its screens and the server endpoints they call must line up, or a menu item opens a blank page.
test('every platform menu item has a screen, and the screens call endpoints that exist', async () => {
  const src = f => readFile(new URL('../' + f, import.meta.url), 'utf8');
  const app = await src('assets/platform-app.js'), views = (await src('assets/platform-views.js')) + (await src('assets/platform-company.js')) + (await src('assets/platform-ops.js'));
  const nav = [...app.match(/const NAV = \[([\s\S]*?)\];/)[1].matchAll(/\['(\w+)'/g)].map(m => m[1]);
  for (const k of nav) assert.match(views, new RegExp(`V\\.${k} = `), 'screen for ' + k);
  const html = await src('platform.html'), sw = await src('sw.js');
  for (const f of ['platform-core', 'platform-views', 'platform-company', 'platform-ops', 'platform-app']) { assert.ok(html.includes(`/assets/${f}.js`), f); assert.ok(sw.includes(`/assets/${f}.js`), 'offline ' + f); }
  const { readdir } = await import('node:fs/promises');
  const fns = (await readdir(new URL('../api/', import.meta.url))).filter(f => !f.startsWith('_')).map(f => f.replace('.js', ''));
  const rewrites = JSON.parse(await src('vercel.json')).rewrites.map(r => r.source.replace('/api/', ''));
  for (const [, name] of views.matchAll(/B\.srv\('(\w+)'/g)) assert.ok(fns.includes(name) || rewrites.includes(name), 'endpoint ' + name);
});
