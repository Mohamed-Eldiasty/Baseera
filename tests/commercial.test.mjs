// Phase 7: subscriptions, billing run, onboarding and support SLA.
// Run with: npm test   and   TEST_DATABASE_URL=postgres://... npm test   (creates and replaces a database named baseera_commercial_test)
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanSubscription, dueThisMonth, invoiceFor, onboarding, ticketSla, slaSummary, cleanSla, SLA_DEFAULT } from '../api/_commercial.js';
import { startTraccar, startBaseera, freshDatabase } from './helpers.mjs';

test('definitions: subscriptions and the billing run', () => {
  assert.throws(() => cleanSubscription({ startDate: '2026-01-01', cycle: 'weekly' }));
  assert.throws(() => cleanSubscription({ startDate: '2026-01-01' }), /الفترة التجريبية/);
  assert.throws(() => cleanSubscription({ status: 'active', startDate: '2026-02-01', endDate: '2026-01-01' }));
  const q = { id: 1, status: 'active', cycle: 'quarterly', startDate: '2026-01-01', unitPrice: 40, vehicleLimit: 2 };
  assert.deepEqual(['2026-01', '2026-02', '2026-04', '2025-12'].map(m => dueThisMonth(q, m)), [null, 'not a billing month for this cycle', null, 'starts later']);
  assert.equal(dueThisMonth({ ...q, cycle: 'monthly', trialEndsAt: '2026-01-20' }, '2026-01'), 'in trial');
  assert.equal(dueThisMonth({ ...q, status: 'suspended' }, '2026-01'), 'subscription suspended');
  // Review finding 7: cycles count from the first month after the trial
  const y = { id: 2, status: 'active', cycle: 'yearly', startDate: '2026-01-01', trialEndsAt: '2026-01-14', unitPrice: 40 };
  assert.deepEqual(['2026-01', '2026-02', '2026-03', '2027-01', '2027-02'].map(m => dueThisMonth(y, m)),
    ['in trial', null, 'not a billing month for this cycle', 'not a billing month for this cycle', null], 'first year billed in February 2026');
  assert.deepEqual(['2026-02', '2026-04', '2026-05'].map(m => dueThisMonth({ ...y, cycle: 'quarterly' }, m)), [null, 'not a billing month for this cycle', null]);
  assert.equal(dueThisMonth({ ...y, status: 'trial' }, '2026-01'), 'in trial');
  assert.equal(dueThisMonth({ ...y, status: 'trial' }, '2026-02'), 'trial ended: switch it to active or cancel it', 'a forgotten trial is named in the billing run');
  assert.equal(dueThisMonth({ ...q, endDate: '2026-03-31' }, '2026-04'), 'ended');
  const tenant = { id: 7, name: 'Co', vatNo: '300000000000003' };
  const { invoice } = invoiceFor({ tenant, sub: q, plans: [], activeDevices: 3, month: '2026-04' });
  assert.deepEqual([invoice.qty, invoice.unit, invoice.sub, invoice.vat, invoice.total, invoice.overLimit, invoice.einvoice, invoice.customerVat], [9, 40, 360, 54, 414, true, false, '300000000000003']);
  assert.equal(invoiceFor({ tenant, sub: { ...q, unitPrice: null, planId: 'x' }, plans: [{ id: 'y', price: 1 }], activeDevices: 1, month: '2026-01' }).skip, 'no price: set a unit price or a plan with a price');
  assert.equal(invoiceFor({ tenant, sub: q, plans: [], activeDevices: 0, month: '2026-01' }).skip, 'no active devices');
});
test('definitions: onboarding and SLA', () => {
  const tenant = { crNo: '1', vatNo: '3', members: [{ role: 'tenant_admin' }] };
  const o = onboarding({ tenant, sub: { status: 'trial' }, assets: [{}], devices: [{ status: 'active', traccarId: 1 }], lastUpdates: { 1: '2026-12-23T09:00:00Z' }, now: Date.parse('2026-12-23T10:00:00Z') });
  assert.deepEqual([o.done, o.total, o.complete], [6, 6, true]);
  const unknown = onboarding({ tenant: { members: [] }, sub: null, assets: [], devices: [], lastUpdates: null });
  assert.deepEqual([unknown.steps.reporting, unknown.done, unknown.complete], [null, 0, false]);
  const at = h => new Date(Date.parse('2026-12-01T00:00:00Z') + h * 3600000).toISOString(), now = Date.parse(at(100));
  const t = (priority, respondedH, closedH, status = 'closed') => ({ id: 'T', priority, createdAt: at(0), status, respondedAt: respondedH == null ? null : at(respondedH), closedAt: closedH == null ? null : at(closedH) });
  assert.deepEqual([ticketSla(t('urgent', 1, 20), SLA_DEFAULT, now).response, ticketSla(t('urgent', 1, 20), SLA_DEFAULT, now).resolve], ['met', 'met']);
  assert.deepEqual([ticketSla(t('urgent', 3, 30), SLA_DEFAULT, now).response, ticketSla(t('urgent', 3, 30), SLA_DEFAULT, now).resolve], ['breached', 'breached']);
  assert.equal(ticketSla(t('normal', null, 5), SLA_DEFAULT, now).response, null, 'closed by the customer before any response');
  assert.deepEqual([ticketSla(t('normal', null, null, 'open'), SLA_DEFAULT, Date.parse(at(1))).response, ticketSla(t('normal', null, null, 'open'), SLA_DEFAULT, now).resolve], ['pending', 'breached']);
  assert.deepEqual(slaSummary([{ response: 'met', resolve: 'met' }, { response: 'breached', resolve: 'pending', open: true }]), { tickets: 2, responseMet: 50, resolveMet: 100, breachedOpen: 1 });
  assert.throws(() => cleanSla({ urgent: { responseH: 10, resolveH: 5 } }));
});

async function suite(t, env) {
  const traccar = await startTraccar(), s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const [admin, a, b, disp] = await Promise.all([1, 2, 3, 5].map(s.login));
  const ok = async (cookie, path, body) => { const r = await s.call(path, { cookie, body }); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
  const acc = body => s.call('/api/accounts', { cookie: admin, body });
  const put = (cookie, ...changes) => s.call('/api/store', { cookie, body: { op: 'put', changes } });
  let coA, coB;

  await t.test('setup: two companies, devices, a plan and subscriptions', async () => {
    coA = (await ok(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co A', crNo: '1010101010', vatNo: '300000000000003' } })).id;
    coB = (await ok(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co B' } })).id;
    await ok(admin, '/api/tenants', { op: 'member', userId: 2, tenantId: coA, role: 'tenant_admin' });
    await ok(admin, '/api/tenants', { op: 'member', userId: 5, tenantId: coA, role: 'dispatcher' });
    await ok(admin, '/api/tenants', { op: 'member', userId: 3, tenantId: coB, role: 'tenant_admin' });
    await ok(admin, '/api/registry', { op: 'import', rows: [{ imei: '350000000000014' }, { imei: '350000000000022' }] });
    await ok(admin, '/api/registry', { op: 'link' });
    const truck = (await ok(a, '/api/registry', { op: 'saveAsset', asset: { name: 'Truck A1' } })).asset;
    for (const [to, extra] of [['assigned', { tenantId: coA }], ['installed', { assetId: truck.id }], ['active', {}]]) await ok(admin, '/api/registry', { op: 'move', deviceId: 1, to, ...extra });
    await ok(admin, '/api/registry', { op: 'move', deviceId: 2, to: 'assigned', tenantId: coB });
    assert.equal((await put(admin, { c: 'plans', r: [{ id: 'basic', name: 'Basic', price: 50 }] })).status, 200);
    // With no seller VAT number in the company settings the run issues nothing and says why (review finding 75)
    await ok(admin, '/api/accounts', { op: 'saveSubscription', subscription: { tenantId: coA, planId: 'basic', status: 'active', startDate: '2026-11-01', vehicleLimit: 1 } });
    assert.equal((await acc({ op: 'billIssue', month: '2026-11' })).json.lines.find(l => l.tenantId === coA).skip, 'seller VAT number missing');
    assert.equal((await put(admin, { c: 'settings', r: { sellerName: 'Baseera', vatNo: '300000000000003' } })).status, 200);
    assert.equal((await acc({ op: 'saveSubscription', subscription: { tenantId: coA, planId: 'basic', status: 'active', startDate: '2026-12-01' } })).status, 409, 'one live subscription per company');
    await ok(admin, '/api/accounts', { op: 'saveSubscription', subscription: { tenantId: coB, unitPrice: 45, status: 'trial', trialEndsAt: '2026-12-31', startDate: '2026-12-01' } });
    assert.equal((await acc({ op: 'saveSubscription', subscription: { tenantId: 999, status: 'active', startDate: '2026-12-01' } })).status, 400);
  });
  await t.test('billing run: preview changes nothing, issue is once per company and month', async () => {
    const p = (await acc({ op: 'billPreview', month: '2026-12' })).json;
    const lineA = p.lines.find(l => l.tenantId === coA), lineB = p.lines.find(l => l.tenantId === coB);
    assert.deepEqual([lineA.invoice.qty, lineA.invoice.unit, lineA.invoice.sub, lineA.invoice.vat, lineA.invoice.total, lineA.invoice.no], [1, 50, 50, 7.5, 57.5, undefined]);
    assert.equal(lineB.skip, 'in trial'); assert.match(p.note, /not ZATCA/);
    const i = (await acc({ op: 'billIssue', month: '2026-12' })).json;
    const no = i.lines.find(l => l.tenantId === coA).invoice.no;
    assert.match(no, /^INV-\d{4}-00001$/); assert.equal(i.total, 57.5);
    assert.equal((await acc({ op: 'billIssue', month: '2026-12' })).json.lines.find(l => l.tenantId === coA).skip, 'already invoiced');
    assert.equal((await acc({ op: 'billIssue', month: '13-2026' })).status, 400);
    const seen = (await s.call('/api/store', { cookie: a })).json.invoices;
    assert.deepEqual(seen.map(x => [x.no, x.customer, x.total, x.einvoice]), [[no, 'Co A', 57.5, false]], 'the company admin sees the invoice');
    assert.deepEqual((await s.call('/api/store', { cookie: b })).json.invoices, []);
    assert.equal((await put(admin, { c: 'invoices', r: { no, paid: true } })).status, 200);
  });
  await t.test('who may see and change accounts', async () => {
    assert.equal((await s.call('/api/accounts', { cookie: disp })).status, 403);
    assert.equal((await s.call('/api/accounts', { cookie: a, body: { op: 'billIssue', month: '2026-12' } })).status, 403);
    assert.equal((await s.call('/api/accounts')).status, 401);
    assert.equal((await s.call('/api/views?view=nope', { cookie: admin })).status, 404);
    assert.equal((await s.call('/api/views?view=accounts', { cookie: admin })).status, 200, 'the function the paths are rewritten to');
    const mine = (await s.call('/api/accounts', { cookie: a })).json;
    assert.deepEqual(mine.companies.map(c => c.name), ['Co A']); assert.equal(mine.totals, undefined);
    const c = mine.companies[0];
    assert.deepEqual([c.billableVehicles, c.overLimit, c.mrr, c.invoices.unpaid, c.onboarding.complete], [1, false, 50, 0, true]);
  });
  await t.test('support times feed the SLA', async () => {
    const ticket = { id: 'TK-1', name: 'A', subject: 'no signal', message: 'truck A1', priority: 'urgent', status: 'open', date: '2026-12-23' };
    assert.equal((await put(a, { c: 'tickets', r: ticket })).status, 200);
    let tk = (await s.call('/api/store', { cookie: admin })).json.tickets[0];
    assert.ok(tk.createdAt); assert.equal(tk.respondedAt, null);
    assert.equal((await put(a, { c: 'tickets', r: { ...ticket, status: 'progress' } })).status, 200);
    assert.equal((await s.call('/api/store', { cookie: admin })).json.tickets[0].respondedAt, null, 'the customer moving it is not a response');
    await put(admin, { c: 'tickets', r: { ...ticket, status: 'progress' } });
    await put(admin, { c: 'tickets', r: { ...ticket, status: 'closed' } });
    tk = (await s.call('/api/store', { cookie: admin })).json.tickets[0];
    assert.ok(tk.respondedAt && tk.closedAt);
    await put(a, { c: 'tickets', r: { ...ticket, status: 'open' } });
    assert.equal((await s.call('/api/store', { cookie: admin })).json.tickets[0].closedAt, null, 'reopened');
    const all = (await s.call('/api/accounts', { cookie: admin })).json, sup = all.companies.find(c => c.id === coA).support;
    assert.deepEqual([sup.open, sup.responseMet], [1, 100]);
    assert.equal((await acc({ op: 'saveSla', sla: { urgent: { responseH: 0 } } })).status, 400);
    await ok(admin, '/api/accounts', { op: 'saveSla', sla: { urgent: { responseH: 1, resolveH: 8 } } });
    assert.deepEqual((await s.call('/api/accounts', { cookie: admin })).json.sla.urgent, { responseH: 1, resolveH: 8 });
  });
  await t.test('the administrator sees every company and the totals', async () => {
    const r = (await s.call('/api/accounts', { cookie: admin })).json, cb = r.companies.find(c => c.id === coB);
    assert.deepEqual([r.totals.companies, r.totals.trials, r.totals.mrr, r.totals.arr, r.totals.billableVehicles, r.totals.onboardingIncomplete, r.totals.unpaidTotal], [2, 1, 50, 600, 1, 1, 0]);
    assert.deepEqual([cb.onboarding.steps.company, cb.onboarding.steps.devices, cb.onboarding.steps.reporting, cb.mrr], [false, false, false, 0]);
    assert.equal(r.traccarChecked, true);
  });
}
test('commercial: JSON file', t => suite(t, {}));
test('commercial: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  suite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_commercial_test') }));

// Review finding 6: with no price list saved nothing else held the billing run back, and three clicks at once issued a month up to three times.
test('billing run: three clicks at the same moment issue each month once', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async () => {
  const { default: pg } = await import('pg');
  const url = await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_billing_race_test');
  const traccar = await startTraccar(), s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, DATABASE_URL: url });
  const db = new pg.Client({ connectionString: url }); await db.connect();
  try {
    const admin = await s.login(1);
    const ok = async (path, body) => { const r = await s.call(path, { cookie: admin, body }); assert.equal(r.status, 200, path + ' ' + r.text); return r.json; };
    const imei = x => { let sum = 0; const d = x + '0'; for (let i = 0; i < 15; i++) { let v = +d[14 - i]; if (i % 2) { v *= 2; if (v > 9) v -= 9; } sum += v; } return x + ((10 - sum % 10) % 10); };
    const T = (await ok('/api/tenants', { op: 'save', tenant: { name: 'Co' } })).id;
    await ok('/api/store', { op: 'put', changes: [{ c: 'settings', r: { sellerName: 'Baseera', vatNo: '300000000000003' } }] });
    const asset = (await ok('/api/registry', { op: 'saveAsset', asset: { tenantId: T, name: 'T1' } })).asset;
    const dev = (await ok('/api/registry', { op: 'saveDevice', device: { imei: imei('35000000000011'), model: 'FMC130' } })).device;
    await ok('/api/registry', { op: 'move', deviceId: dev.id, to: 'assigned', tenantId: T });
    await ok('/api/registry', { op: 'move', deviceId: dev.id, to: 'installed', assetId: asset.id });
    await db.query('UPDATE devices SET traccar_id=1 WHERE id=$1', [dev.id]);
    await ok('/api/registry', { op: 'move', deviceId: dev.id, to: 'active' });
    await ok('/api/accounts', { op: 'saveSubscription', subscription: { tenantId: T, cycle: 'monthly', status: 'active', unitPrice: 100, startDate: '2026-01-01' } });
    const months = Array.from({ length: 12 }, (_, i) => `2027-${String(i + 1).padStart(2, '0')}`);
    for (const m of months) await Promise.all([1, 2, 3].map(() => ok('/api/accounts', { op: 'billIssue', month: m })));
    const twice = (await db.query("SELECT data->>'month' m FROM business_records WHERE collection='invoices' GROUP BY 1 HAVING count(*) > 1")).rows;
    assert.deepEqual(twice, [], 'no month billed more than once');
    assert.equal((await db.query("SELECT count(*)::int n FROM business_records WHERE collection='invoices'")).rows[0].n, 12);
  } finally { await db.end(); s.stop(); traccar.close(); }
});
