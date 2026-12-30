// A tracking device that moves from one company to another must not take the first company's data with it.
// Repeats the move step by step and checks every route a company user can reach.
// Run with: npm test   and   TEST_DATABASE_URL=postgres://... npm test   (creates and replaces a database named baseera_isolation_test)
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTraccar, startBaseera, freshDatabase, USERS, DEVICES, POSITIONS } from './helpers.mjs';

async function suite(t, env) {
  const traccar = await startTraccar();
  const s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, FORWARD_SECRET: 'fwd', ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const [admin, a, b, disp] = await Promise.all([1, 2, 3, 5].map(s.login));
  const json = async (cookie, path, body) => { const r = await s.call(path, { cookie, body }); assert.equal(r.status, 200, path + ' ' + JSON.stringify(r.json)); return r.json; };
  const reg = (cookie, body) => json(cookie, '/api/registry', body);
  const put = (cookie, changes) => s.call('/api/store', { cookie, body: { op: 'put', changes } });
  const store = cookie => json(cookie, '/api/store');
  const day = '2026-12-23', wo = (id, deviceId, cost) => ({ c: 'workOrders', r: { id, deviceId, type: 'BD', status: 'closed', opened: day + 'T06:00:00Z', closed: day + 'T08:00:00Z', downtimeH: 2, cost, desc: 'secret repair note ' + id } });
  const event = (id, deviceId) => ({ event: { id, type: 'alarm', deviceId, eventTime: day + 'T09:0' + id + ':00Z', attributes: { alarm: 'sos' } }, device: { id: deviceId, name: 'x' }, position: { ...POSITIONS[0], deviceId } });
  const events = cookie => json(cookie, `/api/vehicles?events=1&from=${day}T00:00:00Z&to=2026-12-24T00:00:00Z`);
  let coA, coB, dev, truckA, truckB, newTraccarId;

  await t.test('company A has a device in its truck, with records and events', async () => {
    coA = (await json(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co A' } })).id;
    coB = (await json(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co B' } })).id;
    for (const [userId, tenantId, role] of [[2, coA, 'tenant_admin'], [5, coA, 'dispatcher'], [3, coB, 'tenant_admin']])
      await json(admin, '/api/tenants', { op: 'member', userId, tenantId, role });
    dev = (await reg(admin, { op: 'saveDevice', device: { imei: '350000000000014', model: 'FMC130' } })).device.id;
    const sim = (await reg(admin, { op: 'saveSim', sim: { iccid: '8996601234567890123', msisdn: '0550000000' } })).sim.id;
    await reg(admin, { op: 'attachSim', deviceId: dev, simId: sim });
    await reg(admin, { op: 'link' });
    truckA = (await reg(a, { op: 'saveAsset', asset: { name: 'A truck', plate: 'AAA 1111' } })).asset;
    await reg(admin, { op: 'move', deviceId: dev, to: 'assigned', tenantId: coA });
    await reg(admin, { op: 'move', deviceId: dev, to: 'installed', assetId: truckA.id, note: 'internal: A pays late' });
    await reg(admin, { op: 'move', deviceId: dev, to: 'active' });
    assert.equal((await put(a, [wo('WO-A1', 1, 900), { c: 'loads', r: { id: 'L-A1', deviceId: 1, date: day, tonnage: 30 } },
      { c: 'inspections', r: { id: 'I-A1', deviceId: 1, by: 'A', date: day, items: [['brakes', false]] } }])).status, 200);
    assert.equal((await put(admin, [wo('WO-ADM', 1, 50)])).status, 200, 'staff record for A\'s truck');
    await s.call('/api/events-hook?secret=fwd', { body: event(1, 1) });
    const mine = await store(a);
    assert.deepEqual(mine.workOrders.map(x => x.id).sort(), ['WO-A1', 'WO-ADM']);
    assert.equal((await events(a)).events.length, 1);
  });

  await t.test('if Traccar refuses the archive, the device does not move', async () => {
    traccar.devicesReadOnly = true;
    const r = await s.call('/api/registry', { cookie: admin, body: { op: 'move', deviceId: dev, to: 'in_stock' } });
    traccar.devicesReadOnly = false;
    assert.equal(r.status, 502);
    const d = (await json(admin, '/api/registry')).devices.find(x => x.id === dev);
    assert.deepEqual([d.status, d.tenantId, d.traccarId], ['active', coA, 1]);
  });

  // Review finding 1أ: a device that Traccar does not have stops the move, rather than moving with A's history still on it
  await t.test('a device that Traccar does not have is not moved', async () => {
    const i = DEVICES.findIndex(d => d.id === 1), [gone] = DEVICES.splice(i, 1);
    const r = await s.call('/api/registry', { cookie: admin, body: { op: 'move', deviceId: dev, to: 'in_stock' } });
    DEVICES.splice(i, 0, gone);
    assert.equal(r.status, 409); assert.match(r.json.error, /غير موجود/);
    const d = (await json(admin, '/api/registry')).devices.find(x => x.id === dev);
    assert.deepEqual([d.status, d.tenantId, d.traccarId], ['active', coA, 1]);
  });

  // Review finding 1ب: Traccar renames the old device and then fails to make the new one
  await t.test('if the new Traccar device cannot be made, the old one gets its IMEI back and the move can be tried again', async () => {
    traccar.failCreate = 1;
    const r = await s.call('/api/registry', { cookie: admin, body: { op: 'move', deviceId: dev, to: 'in_stock' } });
    assert.equal(traccar.failCreate, 0, 'the create was tried'); assert.notEqual(r.status, 200);
    const old = DEVICES.find(d => d.id === 1);
    assert.deepEqual([old.uniqueId, old.name], ['350000000000014', 'Truck A1'], 'the IMEI still has its Traccar device');
    const d = (await json(admin, '/api/registry')).devices.find(x => x.id === dev);
    assert.deepEqual([d.status, d.tenantId, d.traccarId], ['active', coA, 1]);
  });

  await t.test('leaving A keeps A\'s Traccar history as an archive and gives the IMEI a new Traccar device', async () => {
    // Review finding 1أ: the administrator account is not linked to the device in Traccar (added by someone else, or imported)
    USERS[0].devices = USERS[0].devices.filter(x => x !== 1);
    const before = traccar.seen.length;
    const moved = (await reg(admin, { op: 'move', deviceId: dev, to: 'in_stock', note: 'back from A' })).device;
    newTraccarId = moved.traccarId;
    assert.ok(newTraccarId && newTraccarId !== 1);
    const calls = traccar.seen.slice(before);
    assert.ok(calls.includes('PUT /api/devices/1') && calls.includes('POST /api/devices'), calls.join(', '));
    assert.match(DEVICES.find(d => d.id === 1).uniqueId, /^350000000000014-archived-\d{12}$/);
    const fresh = DEVICES.find(d => d.id === newTraccarId);
    assert.equal(fresh.uniqueId, '350000000000014');
    assert.equal(fresh.name, 'Truck A1', 'the new device keeps the name the company knows (review finding 22)');
    assert.equal(DEVICES.filter(d => d.uniqueId.startsWith('350000000000014')).length, 2, 'one archive, one new device: nothing archived twice');
    assert.equal(fresh.attributes, undefined, 'no alert numbers or customer tags carried over');
    assert.ok(!USERS[1].devices.includes(newTraccarId), 'company A has no access to the new Traccar device');
  });

  await t.test('company B gets the device; even with Traccar access to the old id it sees nothing of A', async () => {
    await reg(admin, { op: 'move', deviceId: dev, to: 'assigned', tenantId: coB });
    truckB = (await reg(b, { op: 'saveAsset', asset: { name: 'B truck', plate: 'BBB 2222' } })).asset;
    await reg(admin, { op: 'move', deviceId: dev, to: 'installed', assetId: truckB.id });
    USERS[2].devices = [2, 1, newTraccarId]; // a staff mistake in Traccar: B also given A's old device
    USERS[1].devices = [1];
    await s.call('/api/events-hook?secret=fwd', { body: event(2, newTraccarId) });

    const mine = await store(b);
    for (const c of ['workOrders', 'inspections', 'loads']) assert.deepEqual(mine[c], [], c);
    const h = await json(b, '/api/registry?history=' + dev);
    assert.ok(h.history.length > 0 && h.history.every(x => x.tenantId === coB), 'only B\'s own steps');
    assert.ok(h.history.every(x => !('note' in x)), 'no staff notes');
    assert.equal(JSON.stringify(h).includes('8996601234567890123'), false, 'no ICCID');
    assert.deepEqual((await events(b)).events.map(e => e.deviceId), [newTraccarId], 'only its own events');
    const an = await json(b, `/api/analytics?from=${day}T00:00:00Z&to=2026-12-24T00:00:00Z`);
    const old = an.vehicles.find(v => v.deviceId === 1);
    assert.deepEqual([old.reliability.failures, old.reliability.cost, old.productivity.tonnage ?? 0], [0, 0, 0]);
  });

  await t.test('company B cannot overwrite or take A\'s records', async () => {
    assert.equal((await put(b, [wo('WO-A1', 1, 1)])).status, 404);
    assert.equal((await put(b, [{ ...wo('WO-ADM', newTraccarId, 1) }])).status, 404, 'not by pointing it at its own vehicle either');
    assert.equal((await put(b, [wo('WO-B1', newTraccarId, 300)])).status, 200);
  });

  await t.test('company A still sees and edits its own records; never B\'s', async () => {
    const mine = await store(a);
    assert.deepEqual(mine.workOrders.map(x => x.id).sort(), ['WO-A1', 'WO-ADM']);
    assert.equal(mine.workOrders.find(x => x.id === 'WO-A1').cost, 900, 'unchanged');
    assert.equal((await put(a, [wo('WO-A1', 1, 950)])).status, 200);
    assert.ok([403, 404].includes((await put(a, [wo('WO-B1', 1, 1)])).status), 'B\'s record id');
    assert.equal((await store(b)).workOrders.find(x => x.id === 'WO-B1').cost, 300, 'B\'s record unchanged');
    assert.deepEqual((await events(a)).events.map(e => e.deviceId), [1]);
  });

  await t.test('company A keeps its records even once its Traccar access to the old device ends', async () => {
    USERS[1].devices = [];
    const mine = await store(a);
    assert.deepEqual(mine.workOrders.map(x => x.id).sort(), ['WO-A1', 'WO-ADM']);
    assert.deepEqual((await json(a, '/api/store?c=loads')).records.map(x => x.id), ['L-A1'], 'loads come by page');
    assert.equal((await put(a, [{ ...wo('WO-A1', 1, 960), r: { ...wo('WO-A1', 1, 960).r, desc: 'closed after the contract' } }])).status, 200, 'can still close it');
    assert.equal((await put(a, [wo('WO-A2', 1, 1)])).status, 403, 'no new records for a vehicle it no longer tracks');
    USERS[1].devices = [1];
  });
  await t.test('a member taken out of the company reads and writes nothing', async () => {
    await json(admin, '/api/tenants', { op: 'member', userId: 5, tenantId: null });
    assert.equal((await put(disp, [{ c: 'loads', r: { id: 'L-X', deviceId: 1, date: day, tonnage: 1 } }])).status, 403);
    assert.equal((await s.call('/api/store', { cookie: disp })).status, 403);
    assert.equal((await s.call('/api/traccar?p=/positions', { cookie: disp })).status, 403, 'no live view through links left in Traccar');
    assert.equal((await s.call('/api/traccar?p=/geofences', { cookie: disp, body: { name: 'x', area: 'CIRCLE (1 1, 10)' } })).status, 403);
    assert.equal((await s.call('/api/registry', { cookie: disp })).status, 403);
    await json(admin, '/api/tenants', { op: 'member', userId: 5, tenantId: coA, role: 'dispatcher' });
    assert.equal((await put(disp, [{ c: 'loads', r: { id: 'L-X', deviceId: 1, date: day, tonnage: 1 } }])).status, 200, 'back in: dispatcher again');
  });

  await t.test('links in bulk cannot reach other users', async () => {
    const r = await s.call('/api/traccar?p=/permissions/bulk', { cookie: a, body: [{ userId: 3, deviceId: 1 }] });
    assert.equal(r.status, 403);
    assert.equal((await s.call('/api/traccar?p=/permissions/bulk', { cookie: a, body: [{ managedUserId: 3 }] })).status, 403);
  });

  await t.test('a suspended company reads nothing, through any route', async () => {
    await json(admin, '/api/tenants', { op: 'save', tenant: { id: coB, name: 'Co B', status: 'suspended' } });
    for (const p of ['/devices', '/positions', '/reports/route?deviceId=1&from=2026-12-01T00:00:00Z&to=2026-12-24T00:00:00Z', '/events'])
      assert.equal((await s.call('/api/traccar?p=' + p.replace('?', '&'), { cookie: b })).status, 403, p);
    for (const p of ['/api/store', '/api/vehicles', '/api/registry', `/api/analytics?from=${day}T00:00:00Z&to=2026-12-24T00:00:00Z`])
      assert.equal((await s.call(p, { cookie: b })).status, 403, p);
    assert.equal((await s.call('/api/traccar?p=/session', { cookie: b })).status, 200, 'can still see who is signed in');
    assert.equal((await s.call('/api/traccar?p=/positions', { cookie: a })).status, 200, 'other companies are not affected');
  });
}

// Review findings 21 and 23: a member linked to some vehicles reads and changes only those; an event sent while a device was in stock
// shows to no company.
async function limited(t, env) {
  const traccar = await startTraccar();
  const s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, FORWARD_SECRET: 'fwd', ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const [admin, a, b, mech] = await Promise.all([1, 2, 3, 6].map(s.login));
  const json = async (cookie, path, body) => { const r = await s.call(path, { cookie, body }); assert.equal(r.status, 200, path + ' ' + JSON.stringify(r.json)); return r.json; };
  const reg = body => json(admin, '/api/registry', body), put = (cookie, changes) => s.call('/api/store', { cookie, body: { op: 'put', changes } });
  const wo = (id, deviceId, desc = id) => ({ c: 'workOrders', r: { id, deviceId, type: 'BD', status: 'open', opened: new Date().toISOString(), desc, cost: 900 } });
  const ids = async (cookie, path = '/api/store') => (await json(cookie, path)).workOrders.map(x => x.id).sort();
  const coA = (await json(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co A' } })).id, coB = (await json(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co B' } })).id;
  for (const [userId, tenantId, role] of [[2, coA, 'tenant_admin'], [6, coA, 'maintenance_manager'], [3, coB, 'tenant_admin']]) await json(admin, '/api/tenants', { op: 'member', userId, tenantId, role });
  const devs = [];
  for (const imei of ['350000000000014', '350000000000022']) {
    const d = (await reg({ op: 'saveDevice', device: { imei, model: 'FMC130' } })).device.id; await reg({ op: 'link' });
    const asset = (await reg({ op: 'saveAsset', asset: { tenantId: coA, name: 'truck ' + imei.slice(-3) } })).asset.id;
    await reg({ op: 'move', deviceId: d, to: 'assigned', tenantId: coA }); await reg({ op: 'move', deviceId: d, to: 'installed', assetId: asset }); devs.push(d);
  }
  USERS[1].devices = [1, 2]; USERS[5].devices = [1];

  await t.test('a member linked to one vehicle reads only its records', async () => {
    assert.equal((await put(a, [wo('WO-1', 1), wo('WO-2', 2, 'cost of the other branch')])).status, 200);
    assert.deepEqual(await ids(a), ['WO-1', 'WO-2']);
    assert.deepEqual(await ids(mech), ['WO-1']);
    assert.deepEqual((await json(mech, '/api/store?c=workOrders')).records.map(x => x.id), ['WO-1'], 'paging follows the same rule');
  });
  await t.test('and changes only its records', async () => {
    assert.equal((await put(mech, [wo('WO-2', 2, 'changed by the limited user')])).status, 403);
    assert.equal((await put(mech, [wo('WO-1', 1, 'closed by the mechanic')])).status, 200);
    assert.equal((await json(a, '/api/store')).workOrders.find(x => x.id === 'WO-2').desc, 'cost of the other branch');
  });
  await t.test('the company administrator keeps the records of a device that left; the limited member does not get them', async () => {
    await reg({ op: 'move', deviceId: devs[1], to: 'in_stock' });
    USERS[1].devices = [1]; USERS[5].devices = [1, 2]; // A's administrator no longer linked to the archive; the mechanic linked to it by mistake
    assert.deepEqual(await ids(a), ['WO-1', 'WO-2']);
    assert.equal((await put(a, [wo('WO-2', 2, 'closed after the device left')])).status, 200, 'the administrator can still close it');
    USERS[5].devices = [1];
    assert.deepEqual(await ids(mech), ['WO-1']);
  });
  await t.test('an event sent while the device was in stock shows to no company', async () => {
    const t2 = (await json(admin, '/api/registry')).devices.find(x => x.id === devs[1]).traccarId, at = new Date().toISOString();
    assert.ok(t2 && t2 !== 2);
    const ev = { event: { id: 77, deviceId: t2, type: 'alarm', eventTime: at, attributes: { alarm: 'sos' } }, device: { id: t2, name: 'x' }, position: { deviceId: t2, latitude: 26.4, longitude: 50.1, fixTime: at } };
    assert.equal((await s.call('/api/events-hook?secret=fwd', { body: ev })).status, 200);
    await reg({ op: 'move', deviceId: devs[1], to: 'assigned', tenantId: coB }); USERS[2].devices = [2, t2];
    const span = `from=${new Date(Date.now() - 36e5).toISOString()}&to=${new Date(Date.now() + 36e5).toISOString()}`;
    assert.equal((await json(b, '/api/vehicles?events=1&' + span)).events.length, 0, 'company B does not see it');
    USERS[1].devices = [1, t2];
    assert.equal((await json(a, '/api/vehicles?events=1&' + span)).events.length, 0, 'nor company A');
    assert.equal((await json(admin, '/api/vehicles?events=1&' + span)).events.length, 1, 'staff do');
  });
}

// Review finding 11: replacing a broken device keeps the vehicle's history with the vehicle.
async function replaced(t, env) {
  const traccar = await startTraccar();
  const s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const [admin, a] = await Promise.all([1, 2].map(s.login));
  const json = async (cookie, path, body) => { const r = await s.call(path, { cookie, body }); assert.equal(r.status, 200, path + ' ' + JSON.stringify(r.json)); return r.json; };
  const reg = body => json(admin, '/api/registry', body);
  const coA = (await json(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co A' } })).id;
  await json(admin, '/api/tenants', { op: 'member', userId: 2, tenantId: coA, role: 'tenant_admin' });
  const ids = [];
  for (const imei of ['350000000000014', '350000000000022', '350000000000030']) ids.push((await reg({ op: 'saveDevice', device: { imei, model: 'FMC130' } })).device.id);
  await reg({ op: 'link' });
  const truck = (await reg({ op: 'saveAsset', asset: { tenantId: coA, name: 'Truck A1' } })).asset.id;
  for (const [to, x] of [['assigned', { tenantId: coA }], ['installed', { assetId: truck }], ['active', {}]]) await reg({ op: 'move', deviceId: ids[0], to, ...x });
  await reg({ op: 'move', deviceId: ids[1], to: 'assigned', tenantId: coA });
  const at = new Date().toISOString();
  await json(a, '/api/store', { op: 'put', changes: [
    { c: 'workOrders', r: { id: 'WO-1', deviceId: 1, type: 'BD', status: 'closed', opened: at, downtimeH: 75, cost: 900, desc: 'gearbox' } },
    { c: 'loads', r: { id: 'L-1', deviceId: 1, date: at, tonnage: 40, trips: 1, source: 'weighbridge', ticketNo: 'T1' } }] });

  await t.test('a replacement with no Traccar device is refused, so the history is not left behind', async () => {
    const r = await s.call('/api/registry', { cookie: admin, body: { op: 'replace', oldId: ids[0], newId: ids[2] } });
    assert.equal(r.status, 409); assert.match(r.json.error, /خادم التتبع/);
  });
  await t.test('after the replacement the vehicle keeps its breakdown, cost and loads', async () => {
    const r = await reg({ op: 'replace', oldId: ids[0], newId: ids[1], note: 'no GPS' });
    assert.deepEqual([r.device.assetId, r.device.traccarId], [truck, 2]);
    USERS[1].devices = [1, 2]; // staff link the company's users to the new device
    const store = await json(a, '/api/store');
    const loads = (await json(a, '/api/store?c=loads')).records;
    assert.deepEqual([store.workOrders.map(w => [w.id, w.deviceId]), loads.map(l => [l.id, l.deviceId])], [[['WO-1', 2]], [['L-1', 2]]]);
    const span = `from=${new Date(Date.now() - 864e5).toISOString()}&to=${new Date(Date.now() + 864e5).toISOString()}`;
    const v = (await json(a, '/api/analytics?' + span)).vehicles.find(x => x.deviceId === 2);
    assert.deepEqual([v.reliability.failures, v.reliability.cost, v.reliability.repairDownH, v.productivity.tonnage], [1, 900, 75, 40]);
    const old = (await json(a, '/api/analytics?' + span)).vehicles.find(x => x.deviceId === 1);
    assert.equal(old?.reliability.failures ?? 0, 0, 'nothing stays on the old device');
    const h = (await json(admin, '/api/registry?history=' + ids[1])).history;
    assert.match(h[0].note, /نُقل 2 سجل/);
    const audit = (await json(admin, '/api/audit?collection=workOrders')).entries;
    assert.ok(audit.some(e => e.action === 'update' && e.after?.deviceId === 2), 'the move is in the audit log');
  });
}

test('replacement keeps the vehicle history: JSON file', t => replaced(t, {}));
test('replacement keeps the vehicle history: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  replaced(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_replace_test') }));
test('isolation: JSON file', t => suite(t, {}));
test('limited members: JSON file', t => limited(t, {}));
test('limited members: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  limited(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_limited_test') }));
test('isolation: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  suite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_isolation_test') }));
