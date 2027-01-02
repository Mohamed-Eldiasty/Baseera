// Comparison item 12: what each vehicle cost, split into parts, tyres, labour and other, per km and per engine hour, and
// against its current value. A work order's lines make its cost (the server sums them). A work order with no cost is
// counted, never taken as 0, and then no per-km or per-value figure shows. Only the company's admin or fleet manager
// sets a vehicle's value, and only for a vehicle in its own register.
import test from 'node:test';
import assert from 'node:assert/strict';
import { costOf } from '../api/_analytics.js';
import { startTraccar, startBaseera, freshDatabase } from './helpers.mjs';

const P = { fromMs: Date.parse('2026-12-01T00:00:00Z'), toMs: Date.parse('2026-12-31T00:00:00Z') };
const line = (kind, qty, unit) => ({ kind, desc: kind, qty, unit });

test('cost: lines split into parts, tyres, labour and other; one figure is «not split»', () => {
  const w = [
    { opened: '2026-12-02T08:00:00Z', lines: [line('part', 2, 150), line('tyre', 4, 900), line('labour', 3, 100)], cost: 4200 },
    { opened: '2026-12-03T08:00:00Z', cost: 500 },
    { opened: '2026-11-03T08:00:00Z', cost: 99999 }, // before the period
  ];
  const c = costOf(w, P, { distanceKm: 2000, engineHours: 100 }, 50000);
  assert.equal([c.total, c.parts, c.tyres, c.labour, c.other, c.unsplit, c.missingCost].join(), '4700,300,3600,300,0,500,0');
  assert.equal([c.per100Km, c.perEngineHour, c.value, c.ofValue].join(), '235,47,50000,9.4');
});

test('cost: a work order with no cost hides the per-km and per-value figures; little distance shows none', () => {
  const c = costOf([{ opened: '2026-12-02T08:00:00Z', cost: 300 }, { opened: '2026-12-02T09:00:00Z', cost: null }], P, { distanceKm: 2000, engineHours: 100 }, 50000);
  assert.equal([c.total, c.missingCost, c.per100Km, c.perEngineHour, c.ofValue].join(), '300,1,,,');
  const d = costOf([{ opened: '2026-12-02T08:00:00Z', cost: 300 }], P, { distanceKm: 40, engineHours: 0.5 }, null);
  assert.equal([d.per100Km, d.perEngineHour, d.value, d.ofValue].join(), ',,,');
});

async function suite(t, env) {
  const traccar = await startTraccar(), s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const [admin, a, b, viewer] = await Promise.all([1, 2, 3, 4].map(s.login));
  const ok = async (cookie, path, body) => { const r = await s.call(path, { cookie, body }); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
  const put = (cookie, ...changes) => s.call('/api/store', { cookie, body: { op: 'put', changes } });
  const report = cookie => s.call('/api/analytics?from=2026-12-01T00:00:00Z&to=2026-12-31T00:00:00Z', { cookie });
  const value = (cookie, assetId, v) => s.call('/api/analytics', { cookie, body: { op: 'value', assetId, value: v } });
  let truck;
  await t.test('setup, and the server keeps a work order\'s cost equal to its lines', async () => {
    const co = (await ok(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co A' } })).id, coB = (await ok(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co B' } })).id;
    await ok(admin, '/api/tenants', { op: 'member', userId: 2, tenantId: co, role: 'tenant_admin' });
    await ok(admin, '/api/tenants', { op: 'member', userId: 4, tenantId: co, role: 'viewer' });
    await ok(admin, '/api/tenants', { op: 'member', userId: 3, tenantId: coB, role: 'tenant_admin' });
    await ok(admin, '/api/registry', { op: 'import', rows: [{ imei: '350000000000014' }] });
    await ok(admin, '/api/registry', { op: 'link' });
    truck = (await ok(a, '/api/registry', { op: 'saveAsset', asset: { name: 'Truck A1' } })).asset;
    for (const [to, extra] of [['assigned', { tenantId: co }], ['installed', { assetId: truck.id }], ['active', {}]]) await ok(admin, '/api/registry', { op: 'move', deviceId: 1, to, ...extra });
    const r = await put(a, { c: 'workOrders', r: { id: 'WO-1', deviceId: 1, type: 'CM', status: 'closed', opened: '2026-12-05T08:00:00Z', downtimeH: 2, cost: 1, desc: 'x',
      lines: [line('tyre', 2, 800), line('labour', 1, 150), line('part', 0, 999), { kind: 'bogus', qty: 1, unit: 1 }].slice(0, 3) } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal((await put(a, { c: 'workOrders', r: { id: 'WO-X', deviceId: 1, type: 'CM', status: 'open', opened: '2026-12-05T08:00:00Z', desc: 'x', lines: [{ kind: 'bogus', qty: 1, unit: 1 }] } })).status, 400);
    const got = (await s.call('/api/store?c=workOrders', { cookie: a })).json.records.find(w => w.id === 'WO-1');
    assert.equal(got.cost, 1750, 'the sum of the lines, not the figure sent'); assert.equal(got.lines.length, 2, 'a line with no quantity is dropped');
  });
  await t.test('each vehicle\'s cost, split, per km and per hour', async () => {
    const v = (await report(a)).json.vehicles[0];
    assert.equal([v.cost.total, v.cost.tyres, v.cost.labour, v.cost.parts, v.cost.unsplit, v.cost.value].join(), '1750,1600,150,0,0,');
    assert.equal(v.cost.perEngineHour, 17.5, '1750 over the 100 engine hours of the report');
    assert.equal((await report(a)).json.canEditValue, true); assert.equal((await report(viewer)).json.canEditValue, false);
  });
  await t.test('only the company\'s admin or fleet manager sets a value, for its own vehicle', async () => {
    assert.equal((await value(viewer, truck.id, 70000)).status, 403);
    assert.equal((await value(admin, truck.id, 70000)).status, 403, 'a value belongs to a company');
    assert.equal((await value(b, truck.id, 70000)).status, 404, 'another company\'s vehicle');
    assert.equal((await value(a, truck.id, -5)).status, 400); assert.equal((await value(a, truck.id, 'abc')).status, 400);
    assert.equal((await value(a, truck.id, 70000)).status, 200);
    assert.equal((await report(a)).json.vehicles[0].cost.ofValue, 2.5);
    assert.equal((await report(admin)).json.vehicles.find(x => x.deviceId === 1).cost.value, 70000, 'the platform admin sees it too');
    assert.deepEqual((await report(b)).json.vehicles.map(x => x.cost.value), [null]);
    assert.equal((await value(a, truck.id, '')).status, 200);
    assert.equal((await report(a)).json.vehicles[0].cost.value, null, 'cleared');
  });
}
test('vehicle cost: JSON file', t => suite(t, {}));
test('vehicle cost: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  suite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_cost_test') }));

test('the cost tab and the work order lines are on the screens', async () => {
  const { readFileSync } = await import('node:fs'), vm = await import('node:vm');
  const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
  assert.match(app, /\['cost',T\('التكلفة','Cost'\)\]/); assert.match(app, /if\(AN2\.tab==='cost'\)h\+=coBlock\(r\)/);
  assert.match(app, /var LL=mlLnGet\(\);if\(LL\.length\)\{r\.lines=LL;r\.cost=mlLnSum\(LL\)\}/);
  const code = app.slice(app.indexOf('function coCell('), app.indexOf('function coWire('));
  const c = vm.createContext({ T: a => a, esc: x => String(x), num: v => String(v), kpi: (i, v, l) => '[' + l + ':' + v + ']', mlMissing: w => '{' + w + '}', AN2: {},
    anVeh: () => [{ deviceId: 1, name: 'A1', assetId: 7, cost: { total: 1750, parts: 0, tyres: 1600, labour: 150, other: 0, unsplit: 0, missingCost: 1, per100Km: null, perEngineHour: null, value: 70000, ofValue: null } }] });
  vm.runInContext(code, c);
  const h = c.coBlock({ canEditValue: true });
  assert.match(h, /\[الإطارات:1600 ر\.س\]/); assert.match(h, /data-coval="7" value="70000"/); assert.match(h, /\{1 أمر عمل بلا تكلفة\}/);
  assert.doesNotMatch(c.coBlock({ canEditValue: false }), /data-coval/);
});
