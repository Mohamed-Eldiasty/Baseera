// Phase 5: vehicles and equipment, devices, SIM cards and the device lifecycle.
// Run with: npm test   and   TEST_DATABASE_URL=postgres://... npm test   (creates and replaces a database named baseera_registry_test)
import test from 'node:test';
import assert from 'node:assert/strict';
import { luhn, imeiProblem, iccidProblem, looksRounded, transition } from '../api/_registry.js';
import { startTraccar, startBaseera, freshDatabase } from './helpers.mjs';

test('registry rules: IMEI and ICCID checks, lifecycle steps', () => {
  assert.equal(luhn('490154203237518'), true);
  assert.equal(imeiProblem('490154203237518'), null);
  assert.match(imeiProblem('490154203237519'), /التحقق/);
  assert.match(imeiProblem('4901542032'), /15/);
  assert.equal(iccidProblem('8996601234567890123F'), null);
  assert.ok(iccidProblem('1234'));
  const d = { status: 'in_stock', tenantId: null, assetId: null };
  assert.throws(() => transition(d, 'active'), e => e.code === 409);
  assert.throws(() => transition(d, 'replaced'), /الاستبدال/);
  assert.throws(() => transition(d, 'assigned'), /الشركة/);
  assert.deepEqual(transition(d, 'assigned', { tenantId: 4 }).patch, { status: 'assigned', tenantId: 4, assetId: null });
  const on = { status: 'active', tenantId: 4, assetId: 9, traccarId: 1 };
  assert.deepEqual(transition(on, 'in_stock'), { patch: { status: 'in_stock', tenantId: null, assetId: null }, action: 'remove' });
  assert.throws(() => transition({ status: 'installed', tenantId: 4, assetId: 9 }, 'active'), /خادم التتبع/);
  assert.throws(() => transition({ status: 'assigned', tenantId: 4 }, 'installed', { asset: { id: 1, tenantId: 5, status: 'active' } }), /شركة/);
});

async function suite(t, env) {
  const traccar = await startTraccar(), s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const [admin, a, b, viewer, disp] = await Promise.all([1, 2, 3, 4, 5].map(s.login));
  const reg = (cookie, body) => s.call('/api/registry', { cookie, body });
  const ok = async (cookie, body) => { const r = await reg(cookie, body); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
  const list = async cookie => (await s.call('/api/registry', { cookie })).json;
  let coA, coB, devA, devB, devC, truckA, truckB;

  await t.test('setup: two companies', async () => {
    coA = (await s.call('/api/tenants', { cookie: admin, body: { op: 'save', tenant: { name: 'Co A' } } })).json.id;
    coB = (await s.call('/api/tenants', { cookie: admin, body: { op: 'save', tenant: { name: 'Co B' } } })).json.id;
    for (const [userId, tenantId, role] of [[2, coA, 'tenant_admin'], [4, coA, 'viewer'], [5, coA, 'dispatcher'], [3, coB, 'fleet_manager']])
      assert.equal((await s.call('/api/tenants', { cookie: admin, body: { op: 'member', userId, tenantId, role } })).status, 200);
  });
  await t.test('import adds devices and SIMs, lists wrong IMEIs, skips repeats', async () => {
    assert.equal((await s.call('/api/registry')).status, 401);
    assert.equal((await reg(a, { op: 'import', rows: [{ imei: '350000000000030' }] })).status, 403);
    const r = await ok(admin, { op: 'import', rows: [
      { imei: '350000000000014', model: 'FMC130' }, { imei: '3500 0000 0000 022', model: 'FMC130' },
      { imei: '350000000000030', model: 'FMC130', iccid: '89966012345678901234', msisdn: '0570000000', operator: 'STC', holder: 'Provider' },
      { imei: '350000000000015' }, { imei: '350000000000014' }, { imei: '12345' }] });
    assert.deepEqual([r.added, r.skipped, r.simsAdded], [3, 1, 1]);
    assert.deepEqual(r.problems.map(p => p.row), [5, 7]);
    const all = await list(admin);
    [devA, devB, devC] = all.devices.map(d => d.id);
    assert.deepEqual(all.devices.map(d => d.status), ['in_stock', 'in_stock', 'in_stock']);
    assert.equal(all.devices[2].simId, all.sims[0].id);
    assert.deepEqual(all.next.in_stock, ['assigned', 'faulty', 'retired'], 'the screens offer only allowed lifecycle steps');
    assert.equal((await reg(admin, { op: 'saveDevice', device: { imei: '350000000000030' } })).status, 409);
    assert.deepEqual(r.warnings, [], 'no warning for real SIM numbers');
  });
  await t.test('link matches Traccar devices by IMEI and changes nothing in Traccar', async () => {
    const before = traccar.seen.length, r = await ok(admin, { op: 'link' });
    assert.deepEqual([r.linked, r.notInTraccar, r.notInRegistry], [2, 1, 0]);
    assert.ok(!traccar.seen.slice(before).some(x => !x.startsWith('GET') && x !== 'POST /api/session'), 'only reads');
    assert.deepEqual((await list(admin)).devices.map(d => d.traccarId), [1, 2, null]);
  });
  await t.test('company admins and fleet managers add their own vehicles only', async () => {
    truckA = (await ok(a, { op: 'saveAsset', asset: { name: 'Truck A1', plate: 'ABC 1234', tenantId: coB } })).asset;
    assert.equal(truckA.tenantId, coA, 'company forced to the user\'s own');
    truckB = (await ok(b, { op: 'saveAsset', asset: { name: 'Truck B1', kind: 'vehicle' } })).asset;
    assert.equal((await reg(disp, { op: 'saveAsset', asset: { name: 'x' } })).status, 403);
    assert.equal((await reg(viewer, { op: 'saveAsset', asset: { name: 'x' } })).status, 403);
    assert.equal((await reg(b, { op: 'saveAsset', asset: { id: truckA.id, name: 'mine now' } })).status, 404);
    assert.equal((await reg(a, { op: 'saveAsset', asset: { name: 'x', year: 1800 } })).status, 400);
  });
  await t.test('lifecycle: assign, install, activate; wrong steps are refused', async () => {
    assert.equal((await reg(admin, { op: 'move', deviceId: devA, to: 'active' })).status, 409);
    assert.equal((await reg(a, { op: 'move', deviceId: devA, to: 'assigned', tenantId: coA })).status, 403);
    await ok(admin, { op: 'move', deviceId: devA, to: 'assigned', tenantId: coA });
    assert.equal((await reg(admin, { op: 'move', deviceId: devA, to: 'installed', assetId: truckB.id })).status, 400, 'other company\'s vehicle');
    await ok(admin, { op: 'move', deviceId: devA, to: 'installed', assetId: truckA.id, note: 'fitted at Dammam workshop' });
    const act = await ok(admin, { op: 'move', deviceId: devA, to: 'active' });
    assert.deepEqual([act.device.status, act.device.assetId, act.device.tenantId], ['active', truckA.id, coA]);
    await ok(admin, { op: 'move', deviceId: devC, to: 'assigned', tenantId: coB });
    await ok(admin, { op: 'move', deviceId: devC, to: 'installed', assetId: truckB.id });
    assert.equal((await reg(admin, { op: 'move', deviceId: devC, to: 'active' })).status, 400, 'not linked to Traccar');
    assert.equal((await reg(b, { op: 'saveAsset', asset: { id: truckB.id, name: 'Truck B1' } })).status, 200);
  });
  await t.test('replacement moves the vehicle and the SIM to the new device and records both', async () => {
    assert.equal((await reg(admin, { op: 'replace', oldId: devB, newId: devA })).status, 409, 'old one is not in a vehicle');
    const r = await ok(admin, { op: 'replace', oldId: devC, newId: devB, note: 'no GPS' });
    assert.deepEqual([r.old.status, r.old.assetId, r.old.simId], ['replaced', null, null]);
    assert.deepEqual([r.device.status, r.device.assetId, r.device.tenantId, r.device.simId > 0], ['installed', truckB.id, coB, true]);
    const h = (await s.call('/api/registry?history=' + devC, { cookie: admin })).json.history;
    assert.deepEqual(h.map(x => x.action), ['replace', 'install', 'status', 'create']);
    assert.match(h[0].note, /350000000000022/);
  });
  await t.test('each company sees only its own vehicles and devices, and no SIM details', async () => {
    const mine = await list(a);
    assert.deepEqual([mine.assets.map(x => x.name), mine.devices.map(d => d.id), mine.sims], [['Truck A1'], [devA], []]);
    assert.equal('simId' in mine.devices[0], false);
    assert.deepEqual((await list(b)).devices.map(d => d.id), [devB]);
    assert.equal((await s.call('/api/registry?history=' + devA, { cookie: b })).status, 404);
    assert.equal((await s.call('/api/registry?history=' + devA, { cookie: viewer })).status, 200);
  });
  await t.test('a vehicle with a device in it cannot move to another company', async () => {
    assert.equal((await reg(admin, { op: 'saveAsset', asset: { id: truckA.id, name: 'Truck A1', tenantId: coB } })).status, 409);
    await ok(admin, { op: 'move', deviceId: devA, to: 'in_stock', note: 'removed' });
    assert.equal((await ok(admin, { op: 'saveAsset', asset: { id: truckA.id, name: 'Truck A1', tenantId: coB } })).asset.tenantId, coB);
  });
  await t.test('every registry change is in the audit log', async () => {
    const e = (await s.call('/api/audit?collection=devices', { cookie: admin })).json.entries;
    assert.ok(e.length >= 8); assert.ok(e.every(x => x.collection === 'devices'));
  });
  await t.test('a SIM number that ends in four zeros is imported with a warning (review finding 9)', async () => {
    const r = await ok(admin, { op: 'import', rows: [{ imei: '350000000000048', iccid: '8996601234567890000' }] });
    assert.equal(r.added, 1);
    assert.deepEqual(r.warnings.map(w => [w.row, w.iccid]), [[2, '8996601234567890000']]);
    assert.match(r.warnings[0].reason, /4 أصفار/);
  });
}
test('registry: JSON file', t => suite(t, {}));
test('registry: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  suite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_registry_test') }));

// Review finding 22: a slip of the status list must not archive a working device. The move dialog shows what leaving a company
// does and sends nothing until it is ticked. (The browser rule mirrors leaves() in api/registry.js.)
test('the move dialog asks before a device leaves its company', async () => {
  const { readFile } = await import('node:fs/promises');
  const ui = await readFile(new URL('../assets/platform-company.js', import.meta.url), 'utf8');
  assert.match(ui, /id="mv-w"[^>]*hidden><input type="checkbox" name="ack">[^<]*يُؤرشف سجله في خادم التتبع/);
  assert.match(ui, /if \(leaving\(\) && !f\.get\('ack'\)\) \{[^}]*return true; \}/, 'nothing is sent without the tick');
  assert.match(ui, /to === 'in_stock' \|\| to === 'retired' \|\| \(to === 'assigned' && t !== d\.tenantId\)/);
});

// Review finding 9: Excel rounds numbers longer than 15 digits; such a cell is refused with a message, never saved wrong
test('a SIM number rounded by Excel is refused with a message', async () => {
  const { readFile } = await import('node:fs/promises');
  const core = await readFile(new URL('../assets/platform-core.js', import.meta.url), 'utf8');
  const B = {}; new Function('B', core.match(/^B\.sheetCell = .*$/m)[0])(B);
  assert.equal(B.sheetCell(8996601234567890123), '~8996601234567890000', 'a 19-digit number cell is marked');
  assert.equal(B.sheetCell(862272087177566), 862272087177566, 'a 15-digit IMEI is kept');
  assert.equal(B.sheetCell('8996601234567890123'), '8996601234567890123', 'a text cell is kept');
  assert.match(iccidProblem(B.sheetCell(8996601234567890123)), /خلّي العمود نص/);
  assert.match(iccidProblem('8.99660E+18'), /خلّي العمود نص/);
  assert.match(imeiProblem('~3500000000000140'), /خلّي العمود نص/);
  assert.equal(iccidProblem('8996609824113528250'), null, 'a real 19-digit ICCID with no check digit is still accepted');
  assert.match(core, /sheet_to_json\([^)]*\)\.map\(r => Object\.fromEntries\(Object\.entries\(r\)\.map\(\(\[k, v\]\) => \[k, B\.sheetCell\(v\)\]\)\)\)/, 'every Excel cell goes through it');
});

// Review finding 9, the rest: the old "install devices" bulk import saves straight to Traccar, so it checks ICCIDs in the browser
test('the install screen checks SIM numbers the same way as the registry', async () => {
  const { readFile } = await import('node:fs/promises');
  const core = await readFile(new URL('../assets/platform-core.js', import.meta.url), 'utf8'), views = await readFile(new URL('../assets/platform-views.js', import.meta.url), 'utf8');
  const B = {}; new Function('B', core.match(/^B\.iccidProblem = [\s\S]*?\n(?=B\.iccidLooksRounded)/m)[0] + core.match(/^B\.iccidLooksRounded = .*$/m)[0] + core.match(/^B\.sheetCell = .*$/m)[0])(B);
  for (const v of ['8996609824113528250', '89966012345678901234', '8996 6098 2411 3528 250', '~8996601234567890000', '8.99660E+18', '1234', '8896601234567890123', '8996601234567890123F'])
    assert.equal(!!B.iccidProblem(v), !!iccidProblem(v), 'same answer as the server for ' + v);
  assert.match(B.iccidProblem(B.sheetCell(8996601234567890123)), /خلّي العمود نص/);
  for (const v of ['8996601234567890000', '8996609824113528250', '89966098241135200'])
    assert.equal(B.iccidLooksRounded(v), looksRounded(v), 'same warning as the server for ' + v);
  assert.equal(looksRounded('8996601234567890000'), true);
  const onboard = views.slice(views.indexOf("$('#ob-file').onchange"), views.indexOf("/* ---------- SIM management"));
  assert.match(onboard, /B\.iccidProblem\(iccid\)/, 'each row\'s ICCID is checked before it can be imported');
  assert.match(onboard, /else if \(ip\) bad\.push/, 'a wrong ICCID refuses the row');
  assert.match(onboard, /B\.iccidLooksRounded/, 'a number ending in zeros is warned about');
  assert.doesNotMatch(onboard, /simIccid: String\(r\.iccid/, 'the raw cell is no longer saved');
});

test('the registry import shows the warning for SIM numbers ending in zeros', async () => {
  const { readFile } = await import('node:fs/promises');
  const ui = await readFile(new URL('../assets/platform-company.js', import.meta.url), 'utf8');
  assert.match(ui, /x\.warnings\?\.length \?/);
  assert.match(ui, /4 أصفار/);
});
