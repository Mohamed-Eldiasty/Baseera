// Companies, roles and the audit log.
// Run with: npm test   and   TEST_DATABASE_URL=postgres://... npm test   (creates and replaces a database named baseera_tenants_test)
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTraccar, startBaseera, freshDatabase } from './helpers.mjs';

const iso = '2026-12-01T08:00:00.000Z';
const wo = (id, deviceId) => ({ c: 'workOrders', r: { id, deviceId, type: 'CM', status: 'open', opened: iso, downtimeH: 1, cost: 10, desc: 'x' } });
const ticket = id => ({ c: 'tickets', r: { id, name: 'n', phone: '0500000000', subject: 's', message: 'm', priority: 'normal', status: 'open', date: iso } });

async function suite(t, env) {
  const traccar = await startTraccar(), s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const [admin, a, b, , disp, mech] = await Promise.all([1, 2, 3, 4, 5, 6].map(s.login));
  const tenants = (cookie, body) => s.call('/api/tenants', { cookie, body });
  const put = (cookie, ...changes) => s.call('/api/store', { cookie, body: { op: 'put', changes } });
  const get = async cookie => (await s.call('/api/store', { cookie })).json;
  const traccarWrite = (cookie, p) => s.call('/api/traccar?p=' + p, { cookie, method: 'POST', body: {} }).then(r => r.status);
  let co;

  await t.test('only the administrator creates companies and adds users', async () => {
    assert.equal((await tenants(a, { op: 'save', tenant: { name: 'X' } })).status, 403);
    const r = await tenants(admin, { op: 'save', tenant: { name: 'Company A Group', vatNo: '300000000000003' } }); assert.equal(r.status, 200); co = r.json.id;
    assert.equal((await tenants(admin, { op: 'save', tenant: { name: 'company a group' } })).status, 409, 'duplicate name');
    assert.equal((await tenants(admin, { op: 'save', tenant: { name: '' } })).status, 400);
    for (const [userId, role] of [[2, 'tenant_admin'], [5, 'dispatcher'], [6, 'maintenance_manager']]) assert.equal((await tenants(admin, { op: 'member', userId, tenantId: co, role })).status, 200);
    assert.equal((await tenants(admin, { op: 'member', userId: 1, tenantId: co, role: 'viewer' })).status, 400, 'administrator account');
    assert.equal((await tenants(admin, { op: 'member', userId: 3, tenantId: co, role: 'owner' })).status, 400, 'unknown role');
    assert.equal((await tenants(admin, { op: 'member', userId: 3, tenantId: 999, role: 'viewer' })).status, 404);
    const all = (await s.call('/api/tenants', { cookie: admin })).json;
    assert.deepEqual(all.tenants[0].members.map(m => m.userId).sort(), [2, 5, 6]); assert.ok(all.users.some(u => u.id === 3));
  });
  await t.test('company users see their own company; only its admin sees the members', async () => {
    const mine = (await s.call('/api/tenants', { cookie: a })).json; assert.equal(mine.role, 'tenant_admin'); assert.equal(mine.tenant.members.length, 3);
    const d = (await s.call('/api/tenants', { cookie: disp })).json; assert.equal(d.role, 'dispatcher'); assert.equal(d.tenant.name, 'Company A Group'); assert.equal(d.tenant.members, undefined);
    assert.deepEqual((await s.call('/api/tenants', { cookie: b })).json, { role: 'legacy', tenant: null });
  });
  await t.test('tickets are shared inside the company and nowhere else', async () => {
    assert.equal((await put(a, ticket('T-CO'))).status, 200);
    assert.deepEqual((await get(disp)).tickets.map(x => x.id), ['T-CO']);
    assert.equal((await put(mech, { ...ticket('T-CO'), r: { ...ticket('T-CO').r, status: 'progress' } })).status, 200, 'colleague updates it');
    assert.deepEqual((await get(b)).tickets, []);
    assert.equal((await put(b, ticket('T-CO'))).status, 403, 'other company');
  });
  await t.test('roles decide who edits maintenance records', async () => {
    assert.equal((await put(disp, wo('WO-D', 1))).status, 403, 'dispatcher');
    assert.equal((await put(mech, wo('WO-M', 1))).status, 200, 'maintenance manager');
    assert.equal((await put(mech, wo('WO-M2', 2))).status, 403, 'vehicle outside the account');
    assert.equal((await put(a, wo('WO-A', 1))).status, 200, 'company admin');
  });
  await t.test('invoices: the company admin sees the company invoices, other roles see none', async () => {
    assert.equal((await put(admin, { c: 'settings', r: { sellerName: 'Baseera', vatNo: '300000000000003' } })).status, 200);
    const v = await s.call('/api/store', { cookie: admin, body: { op: 'invoice', invoice: { customer: 'x', customerUserId: 2, month: '2026-12', plan: 'Pro', unit: 10, qty: 1, date: iso } } });
    assert.equal(v.status, 200);
    assert.deepEqual((await get(a)).invoices.map(x => x.no), [v.json.invoice.no]);
    assert.deepEqual((await get(disp)).invoices, []);
    assert.deepEqual((await get(b)).invoices, []);
  });
  await t.test('roles decide what each user may change in Traccar', async () => {
    assert.equal(await traccarWrite(disp, '/geofences'), 200); assert.equal(await traccarWrite(disp, '/maintenance'), 403);
    assert.equal(await traccarWrite(mech, '/maintenance'), 200); assert.equal(await traccarWrite(mech, '/geofences'), 403);
    assert.equal(await traccarWrite(a, '/devices'), 403, 'vehicles stay with Baseera');
  });
  await t.test('a suspended company is locked out', async () => {
    assert.equal((await tenants(admin, { op: 'save', tenant: { id: co, name: 'Company A Group', status: 'suspended' } })).status, 200);
    assert.equal((await s.call('/api/store', { cookie: disp })).status, 403);
    assert.equal(await traccarWrite(disp, '/geofences'), 403);
    assert.equal((await tenants(admin, { op: 'save', tenant: { id: co, name: 'Company A Group', status: 'active' } })).status, 200);
    assert.equal((await s.call('/api/store', { cookie: disp })).status, 200);
  });
  await t.test('a user taken out of the company reads and writes nothing (review finding 5)', async () => {
    assert.equal((await tenants(admin, { op: 'member', userId: 5, tenantId: null })).status, 200);
    for (const p of ['/api/store', '/api/vehicles', '/api/analytics?from=2026-01-01&to=2026-01-31', '/api/registry', '/api/traccar?p=/devices', '/api/traccar?p=/positions'])
      assert.equal((await s.call(p, { cookie: disp })).status, 403, p);
    assert.equal((await s.call('/api/traccar?p=/session', { cookie: disp })).status, 200, 'can still sign in and see why');
    assert.equal((await put(disp, wo('WO-D', 1))).status, 403, 'view only, not the wider rules of a single account');
    assert.equal(await traccarWrite(disp, '/geofences'), 403);
    assert.equal((await s.call('/api/tenants', { cookie: disp })).json.role, 'viewer');
    assert.deepEqual((await get(a)).tickets.map(x => x.id), ['T-CO'], 'the company keeps its ticket');
  });
  await t.test('the audit log shows company changes, to administrators only', async () => {
    assert.equal((await s.call('/api/audit', { cookie: a })).status, 403);
    const e = (await s.call('/api/audit?collection=memberships&record=5', { cookie: admin })).json.entries;
    assert.deepEqual(e.map(x => x.action), ['delete', 'create']); assert.equal(e[1].after.role, 'dispatcher'); assert.equal(e[0].actor, 1);
    assert.equal((await s.call('/api/audit?collection=nope', { cookie: admin })).status, 400);
  });
}
test('companies: JSON file', t => suite(t, {}));
test('companies: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  suite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_tenants_test') }));
