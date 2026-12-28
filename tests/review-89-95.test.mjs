// Review findings 89 to 95 on #56: small fixes in the move of browser data, the device screen, the link guard and invoices.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { startTraccar, startBaseera, freshDatabase } from './helpers.mjs';

const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
const between = (a, b) => { const i = app.indexOf(a); assert.ok(i > 0, a); return app.slice(i, app.indexOf(b, i + a.length)); };
const fnOf = name => { const at = app.indexOf('function ' + name + '('); assert.ok(at > 0, name); return app.slice(at, app.indexOf('\n', at)); };

test('95: changing the customer keeps staff of the same company linked, and unlinks other companies', () => {
  const ctx = {}; vm.createContext(ctx); vm.runInContext(between('function dvOff(', 'function dvHolders('), ctx);
  const users = [{ id: 2, name: 'Owner A' }, { id: 4, name: 'Viewer A' }, { id: 5, name: 'Dispatcher A' }, { id: 3, name: 'Owner B' }, { id: 9, name: 'Loose' }];
  const ed = { users }, co = { 2: 10, 4: 10, 5: 10, 3: 20 };
  const off = (holders, now, c = co) => ctx.dvOff(ed, holders, now, c).map(u => u.id);
  assert.deepEqual(off([users[1], users[2], users[3], users[4]], 'Owner A'), [3, 9], 'the viewer and the dispatcher of company A stay');
  assert.deepEqual(off([users[1], users[2]], 'Owner A', {}), [4, 5], 'with no company list, every other account is unlinked as before');
  assert.deepEqual(off([users[0], users[1]], ''), [2, 4], 'clearing the customer unlinks everyone');
  assert.deepEqual(off([users[1], users[3]], 'Loose'), [4, 3], 'a new customer with no company keeps no one');
});

function moveContext({ store = {}, maint = [], linkFails = 0 } = {}) {
  const posts = [], links = [], ls = { ...store };
  const units = [{ id: 'L1', devId: 1, name: 'Truck A1' }, { id: 'L2', devId: 2, name: 'Truck B1' }];
  const ctx = {
    S: { user: { admin: false } }, GEN: 1, MTL: { wo: [] }, units, byId: { L1: units[0], L2: units[1] }, TASKS: { oil: ['زيت', 'Oil'] }, WeakMap,
    T: (a, b) => b, num: v => String(v), arr: v => Array.isArray(v) ? v : null, lsKey: k => k, ls: () => null, WOK: () => 'dtp-wo', MK: k => k,
    cuvHas: () => true, localStorage: { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = v; } }, Promise, JSON, String, Math, Date, Number, Object,
    stPost: () => Promise.resolve({}),
    trJson: (path, o = {}) => {
      if (path === '/maintenance' && o.method === 'POST') { const m = { id: 100 + posts.length, ...o.body }; posts.push(m); maint.push(m); return Promise.resolve(m); }
      if (path === '/maintenance' && o.q) { const dev = +o.q.split('=')[1]; return Promise.resolve(maint.filter(m => links.some(l => l.deviceId === dev && l.maintenanceId === m.id))); }
      if (path === '/maintenance') return Promise.resolve(maint.slice());
      if (path === '/permissions') { if (linkFails-- > 0) return Promise.reject(new Error('link failed')); links.push(o.body); return Promise.resolve({}); }
      return Promise.resolve([]);
    }
  };
  vm.createContext(ctx);
  vm.runInContext(between('function mlDev(', '// Review finding 73') + '\n' + fnOf('mlUnits') + '\n' + fnOf('mlName'), ctx);
  return { ctx, posts, links, ls };
}
const put = (k, v) => JSON.stringify(v);

test('89 and 90: what stays in the browser is counted and said; the confirm box counts what the banner counts', () => {
  const { ctx } = moveContext({ store: {
    'dtp-wo': put(0, [{ id: 'WO-1', unit: 'L1', status: 'open', created: 1 }, { id: 'WO-2', unit: 'L9', created: 2 }]),
    'dtp-plans': put(0, [{ id: 'P1', unit: 'L1', basis: 'km', iv: 5000 }, { id: 'P2', unit: 'L1', basis: 'd', iv: 30 }, { id: 'P3', unit: 'L9', basis: 'km', iv: 5000 }]),
    'dtp-svc': put(0, [{ t: 1, unit: 'L2' }]), 'dtp-insp': put(0, [{ t: 1, unit: 'L1', fails: [] }, { t: 2, unit: 'L2', fails: [] }]) } });
  const n = ctx.mlCount();
  assert.deepEqual({ ...n }, { wo: 1, plans: 1, days: 1, svc: 1, insp: 2 }, 'only vehicles this account sees, and a plan by days is not a plan that moves');
  assert.match(ctx.mlStayText(n), /stay in this browser and its backup only.*1 plans by days, 1 old service log entries, 2 old inspections/);
  assert.equal(ctx.mlStayText({ days: 0, svc: 0, insp: 0 }), '');
  const banner = between(" var LL=mlCount()", "\n h+='<div class=\"tabs2");
  assert.match(banner, /if\(mv\|\|LL\.days\|\|LL\.svc\|\|LL\.insp\)/, 'the banner shows even when only what stays is left');
  assert.match(app, /on\('#mlMv',function\(\)\{var b=this,L=mlCount\(\);/, 'the confirm box counts the same way');
});

test('91: a moved work order keeps its vehicle name', () => {
  const { ctx } = moveContext();
  assert.equal(ctx.mlFromOld({ id: 'WO-1', unit: 'L1', status: 'open', created: 5 }).vehicle, 'Truck A1');
  assert.equal(ctx.mlFromOld({ id: 'WO-1', unit: 'L7', status: 'open', created: 5 }).vehicle, undefined);
});

test('92: a plan whose link failed is linked on the second press, not made again', async () => {
  const plan = { id: 'P1', unit: 'L1', basis: 'km', iv: 5000, last: 1000, created: 7 };
  const m = moveContext({ store: { 'dtp-plans': put(0, [plan]) }, linkFails: 1 });
  const run = () => new Promise(r => m.ctx.mlMove(null, r));
  const first = await run();
  assert.equal(first.plans, 0); assert.match(first.err, /link failed/);
  assert.equal(m.posts.length, 1); assert.equal(m.posts[0].attributes.baseeraPlan, 'P1|1|7');
  const second = await run();
  assert.equal(second.err, null); assert.equal(second.plans, 1);
  assert.equal(m.posts.length, 1, 'no second plan in Traccar');
  assert.deepEqual(m.links.map(l => [l.deviceId, l.maintenanceId]), [[1, 100]]);
});

async function suite(t, env) {
  const traccar = await startTraccar(), s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const admin = await s.login(1);
  const ok = async (path, body) => { const r = await s.call(path, { cookie: admin, body }); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
  const perm = (path, body) => s.call('/api/traccar?p=' + encodeURIComponent(path), { cookie: admin, method: 'POST', body });

  await t.test('93: the registry guard also holds for ids sent as text and for /permissions/bulk', async () => {
    const coA = (await ok('/api/tenants', { op: 'save', tenant: { name: 'Co A' } })).id;
    const coB = (await ok('/api/tenants', { op: 'save', tenant: { name: 'Co B' } })).id;
    await ok('/api/tenants', { op: 'member', userId: 2, tenantId: coA, role: 'tenant_admin' });
    await ok('/api/tenants', { op: 'member', userId: 3, tenantId: coB, role: 'tenant_admin' });
    await ok('/api/registry', { op: 'import', rows: [{ imei: '350000000000014' }] });
    await ok('/api/registry', { op: 'link' });
    await ok('/api/registry', { op: 'move', deviceId: 1, to: 'assigned', tenantId: coA });
    const seen = () => traccar.seen.filter(x => x.startsWith('POST /api/permissions')).length, before = seen();
    assert.equal((await perm('/permissions', { userId: '3', deviceId: '1' })).status, 409, 'numbers as text');
    assert.equal((await perm('/permissions', { userId: ' 3 ', deviceId: 1 })).status, 409);
    assert.equal((await perm('/permissions/bulk', [{ userId: 3, deviceId: 1 }])).status, 409, 'the bulk path');
    assert.equal((await perm('/permissions/bulk', [{ userId: '2', deviceId: '1' }, { userId: '3', deviceId: 1 }])).status, 409);
    assert.equal((await perm('/permissions', { userId: '3x', deviceId: 1 })).status, 400, 'an id that is not a number is refused');
    assert.equal(seen(), before, 'nothing reached Traccar');
    assert.equal((await perm('/permissions/bulk', [{ userId: '2', deviceId: '1' }])).status, 200, 'the same company is fine');
    assert.equal((await perm('/permissions/bulk', [{ userId: 3, geofenceId: 5 }])).status, 200, 'other links are untouched');
  });

  await t.test('94: a customer known by name only is the same customer whatever the spaces or letter case', async () => {
    await ok('/api/store', { op: 'put', changes: [{ c: 'settings', r: { sellerName: 'Baseera', vatNo: '300000000000003' } }] });
    const inv = customer => s.call('/api/store', { cookie: admin, body: { op: 'invoice', invoice: { customer, month: '2026-11', plan: 'Pro', unit: 75, qty: 1, date: new Date().toISOString(), total: 1 } } });
    assert.equal((await inv('Acme Trading Co')).status, 200);
    for (const again of ['acme trading co', '  Acme   Trading Co ', 'ACME TRADING CO']) assert.equal((await inv(again)).status, 409, again);
    assert.equal((await inv('Acme Logistics')).status, 200, 'another name is another customer');
  });
}
test('review 89 to 95: JSON file', t => suite(t, {}));
test('review 89 to 95: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  suite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_review89_test') }));
