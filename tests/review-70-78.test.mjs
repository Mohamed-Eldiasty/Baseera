// Review findings 70 to 78 on part two (#42 to #52): what the server must refuse and what the screens must say.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { startTraccar, startBaseera, freshDatabase } from './helpers.mjs';

const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
const between = (a, b) => { const i = app.indexOf(a); assert.ok(i > 0, a); return app.slice(i, app.indexOf(b, i + a.length)); };

async function suite(t, env) {
  const traccar = await startTraccar(), s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const admin = await s.login(1), a = await s.login(2);
  const ok = async (cookie, path, body) => { const r = await s.call(path, { cookie, body }); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
  const perm = (cookie, body) => s.call('/api/traccar?p=' + encodeURIComponent('/permissions'), { cookie, method: 'POST', body });

  await t.test('74: a device the registry gives to one company cannot be linked to a user of another company', async () => {
    const coA = (await ok(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co A' } })).id;
    const coB = (await ok(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co B' } })).id;
    await ok(admin, '/api/tenants', { op: 'member', userId: 2, tenantId: coA, role: 'tenant_admin' });
    await ok(admin, '/api/tenants', { op: 'member', userId: 3, tenantId: coB, role: 'tenant_admin' });
    await ok(admin, '/api/registry', { op: 'import', rows: [{ imei: '350000000000014' }] });
    await ok(admin, '/api/registry', { op: 'link' });
    await ok(admin, '/api/registry', { op: 'move', deviceId: 1, to: 'assigned', tenantId: coA });
    const before = traccar.seen.filter(x => x === 'POST /api/permissions').length;
    const r = await perm(admin, { userId: 3, deviceId: 1 });
    assert.equal(r.status, 409); assert.match(r.json.error, /سجل الأجهزة/);
    assert.equal((await perm(admin, [{ userId: 2, deviceId: 1 }, { userId: 3, deviceId: 1 }])).status, 409, 'one wrong pair in a list stops the list');
    assert.equal(traccar.seen.filter(x => x === 'POST /api/permissions').length, before, 'nothing reached Traccar');
    assert.equal((await perm(admin, { userId: 2, deviceId: 1 })).status, 200, 'the same company is fine');
    assert.equal((await perm(admin, { userId: 3, deviceId: 2 })).status, 200, 'a device the registry does not give to a company is left to the screen');
    assert.equal((await perm(admin, { userId: 3, geofenceId: 5 })).status, 200, 'other links are untouched');
  });
  await t.test('76: a work order keeps the vehicle name it was saved with', async () => {
    const r = await s.call('/api/store', { cookie: admin, body: { op: 'put', changes: [{ c: 'workOrders', r: { id: 'WO-V1', deviceId: 1, vehicle: 'Truck A1', type: 'CM', status: 'open', desc: 'x', opened: new Date().toISOString() } }] } });
    assert.equal(r.status, 200, r.text);
    const w = (await s.call('/api/store', { cookie: a })).json.workOrders.find(x => x.id === 'WO-V1');
    assert.equal(w.vehicle, 'Truck A1');
  });
}
test('review 70 to 78: JSON file', t => suite(t, {}));
test('review 70 to 78: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  suite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_review70_test') }));

test('70: a live inspection is saved on the server, and its failures offer a work order on the server', () => {
  const r = between('function rInspLive(', '\nfunction ');
  assert.match(app, /function rInsp\([^)]*\)\{if\(S\.source==='live'&&!mlBrowserOnly\(\)\)\{rInspLive\(/);
  assert.match(r, /mlSave\('inspections',/);
  assert.match(r, /mlWoForm\(\{deviceId:/);
  assert.doesNotMatch(r, /localStorage|stPut|WOK\(\)/, 'nothing in this browser');
  // The browser screen says where its work orders went
  assert.match(app, /حُفظ في هذا المتصفح، وأُنشئ فيه/);
});

test('72: records kept in this browser are moved to the server once, and nothing is lost', () => {
  const m = between('function mlMove(', '\nfunction ');
  assert.match(m, /stPost\(/); assert.match(m, /\/maintenance/); assert.match(m, /\/permissions/);
  assert.match(app, /function mlKeepMoved\(k,moved\)/, 'moved records are kept aside, not deleted');
  // A system administrator also moves what was saved with the access key in this browser before accounts (no account suffix)
  assert.match(app, /function mlStores\(k\)\{var a=\[lsKey\(k\)\];if\(S\.user&&S\.user\.admin&&a\[0\]!==k\)a\.push\(k\);return a\}/);
  assert.match(app, /mlRawSet\(rk\+'-moved',/);
  // The move counts only what can move: a plan by days is counted apart, as staying in the browser (review finding 89)
  assert.match(app, /function mlPlanMoves\(p\)\{return \(p\.basis==='km'\|\|p\.basis==='h'\)&&\+p\.iv>0\}/);
  assert.match(app, /plans:L\.plans\.filter\(function\(p\)\{return on\(p\)&&mlPlanMoves\(p\)\}\)\.length/);
  assert.match(app, /id="mlMv"/); assert.match(app, /confirmBox\(/);
  // An error keeps its HTTP status, and a missing database is told apart from other errors
  assert.match(app, /function stErr\(r,j,m\)/);
  assert.match(app, /noStore/);
});

test('71: the live integrations screen makes no key and no webhook and calls the connectors coming', () => {
  const r = between('function rIntegLive(', '\nfunction ');
  assert.doesNotMatch(r, /bs_live_|iKey|webhook.*push|localStorage/i);
  assert.match(r, /قريبًا/);
  assert.match(app, /function rInteg\(\)\{if\(S\.source==='live'\)\{rIntegLive\(\);return\}/);
});

test('73: a list cut at 500 rows says so', () => {
  const ctx = { T: (a, b) => a, num: n => String(n) }; vm.createContext(ctx);
  vm.runInContext(between('function showsFirst(', '\n'), ctx);
  assert.equal(ctx.showsFirst(500), '');
  assert.match(ctx.showsFirst(812), /أول 500 من 812/);
  assert.equal([...app.matchAll(/showsFirst\((list|L)\.length\)/g)].length, 2);
});

test('77: the setup text points to the GPS server field in Settings, not the old platform', () => {
  assert.doesNotMatch(app, /في المنصة السابقة/);
  assert.match(app, /خانة عنوان خادم GPS/);
});

test('78: exported text that starts like a formula is not run by Excel, and the privacy page promises no daily backups', () => {
  const src = between('function csv(name,H,rows){', '\n');
  const q = vm.runInNewContext('(' + src.match(/var q=(function\(v\)\{.*?return \/.*?:v\})/)[1] + ')');
  assert.equal(q('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(q('@SUM(A1)'), "'@SUM(A1)"); assert.equal(q('+966500'), "'+966500");
  assert.equal(q(-12.5), '-12.5', 'a number stays a number'); assert.equal(q('-3'), '-3');
  assert.equal(q('Truck A1'), 'Truck A1');
  const privacy = readFileSync(new URL('../privacy.html', import.meta.url), 'utf8');
  assert.doesNotMatch(privacy, /نسخ احتياطية يومية|daily backups/);
});
