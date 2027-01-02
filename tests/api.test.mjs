// Run with: npm test            (JSON-file storage)
// and:      TEST_DATABASE_URL=postgres://... npm test   (also PostgreSQL; use an EMPTY test database, its tables are wiped)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { startTraccar, startBaseera, migrations } from './helpers.mjs';

// A day ago, so closed records stay inside the screens' recent window whatever today is
const iso = new Date(Date.now() - 86400000).toISOString();
const wo = (id, deviceId, x = {}) => ({ c: 'workOrders', r: { id, deviceId, type: 'CM', status: 'open', opened: iso, downtimeH: 2, cost: 100, desc: 'x', ...x } });
const ticket = (id, x = {}) => ({ c: 'tickets', r: { id, name: 'n', phone: '0500000000', subject: 's', message: 'm', priority: 'normal', status: 'open', date: iso, ...x } });
const invoice = (customer, x = {}) => ({ op: 'invoice', invoice: { customer, month: '2026-12', plan: 'Pro', unit: 75, qty: 3, date: iso, total: 1, ...x } });

async function suite(t, env) {
  const traccar = await startTraccar(), T = { TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, ...env };
  const s = await startBaseera({ ...T, LEAD_WEBHOOK_URL: T.TRACCAR_URL + '/hook' });
  t.after(() => { s.stop(); traccar.close(); });
  const [admin, a, b, viewer] = await Promise.all([1, 2, 3, 4].map(s.login));
  const put = (cookie, ...changes) => s.call('/api/store', { cookie, body: { op: 'put', changes } });
  const get = async cookie => (await s.call('/api/store', { cookie })).json;

  await t.test('no session, or a made-up one, gets nothing', async () => {
    assert.equal((await s.call('/api/store')).status, 401);
    assert.equal((await s.call('/api/store', { cookie: 'bsr_sid=sess9.node0' })).status, 401);
    assert.equal((await put('bsr_sid=x', wo('WO-0', 1))).status, 401);
  });
  await t.test('each company sees and edits only its own vehicles', async () => {
    assert.equal((await put(a, wo('WO-A', 1))).status, 200);
    assert.equal((await put(b, wo('WO-B', 2))).status, 200);
    assert.equal((await put(a, wo('WO-X', 2))).status, 403, 'record on another company vehicle');
    assert.equal((await put(a, wo('WO-B', 1))).status, 403, 'taking over another company record');
    assert.deepEqual((await get(a)).workOrders.map(x => x.id), ['WO-A']);
    assert.deepEqual((await get(b)).workOrders.map(x => x.id), ['WO-B']);
    assert.equal((await get(admin)).workOrders.length, 2);
    assert.equal((await put(viewer, wo('WO-V', 1))).status, 403, 'view-only account');
  });
  await t.test('a batch is saved whole or not at all', async () => {
    assert.equal((await put(a, wo('WO-OK', 1), wo('WO-BAD', 2))).status, 403);
    assert.ok(!(await get(admin)).workOrders.some(x => x.id === 'WO-OK'));
  });
  await t.test('bad input is refused', async () => {
    for (const r of [wo('<img>', 1), wo('W1', 1, { type: 'ZZ' }), wo('W1', 'x'), { c: '__proto__', r: {} }, { c: 'leads', r: { id: 'L' } }, { c: 'config', r: {} }]) assert.equal((await put(admin, r)).status, 400);
    assert.equal((await s.call('/api/store', { cookie: a, method: 'POST', headers: { 'Content-Type': 'text/plain' } })).status, 415);
  });
  await t.test('tickets belong to their author and notify the team', async () => {
    assert.equal((await put(a, ticket('T-A'))).status, 200);
    assert.equal(traccar.hooks.at(-1).id, 'T-A');
    assert.equal((await put(b, ticket('T-A', { status: 'closed' }))).status, 403);
    assert.equal((await get(b)).tickets.length, 0);
    assert.equal((await put(admin, ticket('T-A', { status: 'closed' }))).status, 200);
    assert.equal((await get(a)).tickets[0].status, 'closed');
  });
  await t.test('only the administrator bills; numbers are unique; amounts are fixed', async () => {
    assert.equal((await s.call('/api/store', { cookie: a, body: invoice('Company A') })).status, 403);
    // A tax invoice needs the seller's VAT number first (review finding 75)
    assert.equal((await s.call('/api/store', { cookie: admin, body: invoice('Company A') })).status, 400);
    assert.equal((await put(admin, { c: 'settings', r: { sellerName: 'Baseera', vatNo: '300000000000003' } })).status, 200);
    const made = await Promise.all(Array.from({ length: 8 }, (_, i) => s.call('/api/store', { cookie: admin, body: invoice(i % 2 ? 'Company A' : 'Company B', { month: '2026-0' + (i + 1) }) })));
    assert.ok(made.every(r => r.status === 200));
    assert.equal(new Set(made.map(r => r.json.invoice.no)).size, 8);
    const v = made[1].json.invoice; assert.deepEqual([v.sub, v.vat, v.total, v.customerUserId], [225, 33.75, 258.75, 2]);
    assert.equal((await get(a)).invoices.length, 4); assert.ok((await get(a)).invoices.every(x => x.customer === 'Company A'));
    assert.equal((await put(a, { c: 'invoices', r: { no: v.no, paid: true } })).status, 403);
    await put(admin, { c: 'invoices', r: { ...v, total: 5, paid: true } });
    const now = (await get(admin)).invoices.find(x => x.no === v.no); assert.deepEqual([now.total, now.paid], [258.75, true]);
  });
  await t.test('the administrator can bill an account by id and open a ticket for a customer', async () => {
    const r = await s.call('/api/store', { cookie: admin, body: invoice('any name', { customerUserId: 3, month: '2026-10' }) }); assert.deepEqual([r.json.invoice.customer, r.json.invoice.customerUserId], ['Company B', 3]);
    assert.equal((await s.call('/api/store', { cookie: admin, body: invoice('x', { customerUserId: 99 }) })).status, 400);
    await put(admin, ticket('T-FOR-B', { userId: 3 })); await put(a, ticket('T-SPOOF', { userId: 3 }));
    assert.deepEqual((await get(b)).tickets.map(x => x.id), ['T-FOR-B']);
  });
  await t.test('settings and plans: administrator only; customers see only their own plan', async () => {
    const plans = { c: 'customerPlans', r: { 2: 'pro', 3: 'basic' } };
    assert.equal((await put(a, plans)).status, 403);
    assert.equal((await put(admin, plans, { c: 'settings', r: { sellerName: 'Baseera', vatNo: '300000000000003', workHours: 99 } })).status, 200);
    assert.deepEqual((await get(a)).customerPlans, { 2: 'pro' });
    assert.equal((await get(a)).settings.workHours, 24);
  });
  await t.test('moving old browser data adds, never overwrites, and continues the invoice numbers', async () => {
    const data = { workOrders: [wo('WO-A', 1, { desc: 'old' }).r, wo('WO-OLD', 2).r, { id: 'broken' }], invoices: [{ ...invoice('Company B').invoice, no: 'INV-2026-00500', sub: 10, vat: 1.5, total: 11.5 }] };
    assert.equal((await s.call('/api/store', { cookie: a, body: { op: 'import', data } })).status, 403);
    const r = (await s.call('/api/store', { cookie: admin, body: { op: 'import', data } })).json;
    assert.deepEqual([r.added, r.skipped, r.invalid], [2, 1, 1]);
    const all = await get(admin);
    assert.equal(all.workOrders.find(x => x.id === 'WO-A').desc, 'x'); assert.equal(all.invoices.find(x => x.no === 'INV-2026-00500').total, 11.5);
    assert.match((await s.call('/api/store', { cookie: admin, body: invoice('Company A') })).json.invoice.no, /-00501$/);
    // One invoice a customer a month: the same month again is refused, unless the administrator confirms it (review finding 75)
    const dup = await s.call('/api/store', { cookie: admin, body: invoice('Company A') });
    assert.equal(dup.status, 409); assert.match(dup.json.error, /INV-\d{4}-00501/);
    assert.match((await s.call('/api/store', { cookie: admin, body: invoice('Company A', { again: true }) })).json.invoice.no, /-00502$/);
    // Two presses at the same moment for a new month make one invoice
    const two = await Promise.all([1, 2].map(() => s.call('/api/store', { cookie: admin, body: invoice('Company A', { month: '2027-01' }) })));
    assert.deepEqual(two.map(r => r.status).sort(), [200, 409]);
  });
  await t.test('website requests are stored with their delivery status, admin-only, and limited per visitor', async () => {
    const lead = { type: 'demo', name: 'Test <b>', phone: '0512345678', company: 'Co', package: 'Professional' };
    const r = await s.call('/api/lead', { body: lead }); assert.deepEqual([r.status, r.json.saved, r.json.delivered], [200, true, true]);
    const l = (await get(admin)).leads.find(x => x.id === r.json.id); assert.deepEqual([l.name, l.delivered, l.company], ['Test b', true, 'Co']);
    assert.deepEqual((await get(a)).leads, []);
    let last; for (let i = 0; i < 21; i++) last = await s.call('/api/lead', { body: lead });
    assert.equal(last.status, 429);
  });
  if (env.DATABASE_URL) await t.test('every change is in the audit log', async () => {
    const { default: pg } = await import('pg'); const c = new pg.Client({ connectionString: env.DATABASE_URL }); await c.connect();
    const r = (await c.query("SELECT actor_user_id::int AS who, action, before->>'status' AS was, after->>'status' AS now FROM audit_log WHERE record_id='T-A' ORDER BY seq")).rows; await c.end();
    assert.deepEqual(r, [{ who: 2, action: 'create', was: null, now: 'open' }, { who: 1, action: 'update', was: 'open', now: 'closed' }]);
  });
}
test('storage: JSON file', t => suite(t, {}));
test('storage: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t => {
  const { default: pg } = await import('pg'), c = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL }); await c.connect();
  const sql = await migrations();
  await c.query(sql); await c.query(sql); // must be safe to run twice
  await c.query('TRUNCATE business_records, counters, audit_log, rate_limits, subscriptions, memberships, tenants, tracking_events, device_history, devices, sims, assets RESTART IDENTITY CASCADE'); await c.end();
  await suite(t, { DATABASE_URL: process.env.TEST_DATABASE_URL });
});

test('endpoints are closed by default', async t => {
  const traccar = await startTraccar(), T = { TRACCAR_URL: 'http://127.0.0.1:' + traccar.port };
  const open = await startBaseera(T), locked = await startBaseera({ ...T, FORWARD_SECRET: 'fw-test', CRON_SECRET: 'cr-test', ALERT_WEBHOOK: T.TRACCAR_URL + '/hook' });
  t.after(() => { open.stop(); locked.stop(); traccar.close(); });
  const ev = { event: { type: 'alarm', attributes: { alarm: 'sos' } }, device: { name: 'X' } };
  await t.test('alerts need FORWARD_SECRET', async () => {
    assert.equal((await open.call('/api/events-hook', { body: ev })).status, 503);
    assert.equal((await locked.call('/api/events-hook', { body: ev })).status, 401);
    assert.equal((await locked.call('/api/events-hook?secret=nope', { body: ev })).status, 401);
    assert.equal(traccar.hooks.length, 0);
    assert.equal((await locked.call('/api/events-hook?secret=fw-test', { body: ev })).json.sent, 1);
  });
  await t.test('monthly report needs CRON_SECRET', async () => {
    assert.equal((await open.call('/api/monthly-report')).status, 503);
    assert.equal((await locked.call('/api/monthly-report', { headers: { authorization: 'Bearer undefined' } })).status, 401);
    assert.equal((await locked.call('/api/monthly-report', { headers: { authorization: 'Bearer cr-test' } })).status, 200);
  });
  await t.test('the Traccar proxy cannot leave the allowed paths', async () => {
    const n = traccar.seen.length;
    for (const p of ['/devices/../../hook', '/devices/%2e%2e/%2e%2e/hook', '/devices/..\\..\\hook', '/devices?x=/../..', '//evil', '/password/reset', '/devices/%252e%252e/x', ''])
      assert.equal((await open.call('/api/traccar?p=' + encodeURIComponent(p))).status, 400, p);
    assert.equal(traccar.seen.length, n);
    assert.equal((await open.call('/api/traccar?p=/devices', { cookie: await open.login(2) })).json.length, 1);
  });
  await t.test('customers cannot change vehicles, accounts or links; the administrator can', async () => {
    const a = await open.login(2), v = await open.login(4), adm = await open.login(1), w = (cookie, method, p, body = {}) => open.call('/api/traccar?p=' + p, { cookie, method, body }).then(r => r.status);
    for (const [m, p, b] of [['DELETE', '/devices/1'], ['PUT', '/devices/1'], ['POST', '/devices'], ['PUT', '/users/2'], ['POST', '/users'], ['POST', '/commands/send'], ['DELETE', '/permissions', { userId: 2, deviceId: 1 }],
      ['POST', '/permissions', [{ deviceId: 1, geofenceId: 1 }, { userId: 2, deviceId: 2 }]], ['PUT', '/server']]) { assert.equal(await w(a, m, p, b), 403, m + p); assert.notEqual(await w(adm, m, p, b), 403, 'admin ' + m + p); }
    for (const [p, b] of [['/geofences'], ['/notifications'], ['/permissions', { deviceId: 1, geofenceId: 1 }]]) { assert.equal(await w(a, 'POST', p, b), 200, p); assert.equal(await w(v, 'POST', p, b), 403, 'view-only ' + p); }
    assert.equal(await w('', 'POST', '/geofences'), 401);
  });
  await t.test('Traccar internals never reach the browser', async () => {
    const r = await open.call('/api/traccar?p=/statistics', { cookie: await open.login(2) }); assert.equal(r.status, 403); assert.ok(!/java|Security/.test(r.text));
  });
  await t.test('a request that reached nobody is reported as failed', async () => {
    const s = await startBaseera({ ...T, BASEERA_STORE_FILE: '/dev/null/x' }); t.after(() => s.stop());
    assert.equal((await s.call('/api/lead', { body: { name: 'T', phone: '0512345678' } })).status, 503);
  });
  await t.test('the local server only serves site files', async () => {
    for (const p of ['/', '/platform.html', '/assets/platform-core.js', '/lead-form.js']) assert.equal((await open.call(p)).status, 200, p);
    for (const p of ['/start-local.bat', '/package.json', '/api/_lib.js', '/data/baseera-store.json', '/.git/config', '/db/migrate.mjs', '/..%2fetc/passwd']) assert.equal((await open.call(p)).status, 404, p);
  });
});
