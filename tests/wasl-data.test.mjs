// Wasl vehicle data (draft): plate letters in the registry, and the screen's list of the Wasl fields we hold or miss.
// Baseera is not linked to Wasl; nothing here talks to Wasl. Run with: npm test   and   TEST_DATABASE_URL=postgres://... npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { cleanAsset, PLATE_LETTERS } from '../api/_registry.js';
import { startTraccar, startBaseera, freshDatabase } from './helpers.mjs';

test('plate letters: one Saudi plate letter each, kept as typed', () => {
  const a = cleanAsset({ name: 'x', plateLetterRight: 'أ', plateLetterMiddle: 'هـ', plateLetterLeft: ' ب ' });
  assert.deepEqual([a.plateLetterRight, a.plateLetterMiddle, a.plateLetterLeft], ['أ', 'هـ', 'ب']);
  assert.deepEqual([cleanAsset({ name: 'x' }).plateLetterRight, cleanAsset({ name: 'x', plateLetterLeft: '' }).plateLetterLeft], [null, null]);
  for (const bad of ['ث', 'A', '1', 'اب', 'ج']) assert.throws(() => cleanAsset({ name: 'x', plateLetterMiddle: bad }), /حرف اللوحة/, bad);
  assert.equal(PLATE_LETTERS.length, 20, '17 letters plus three other spellings');
});

// The screen's Wasl block, run on its own with small stand-ins for the page helpers.
const app = await readFile(new URL('../app.html', import.meta.url), 'utf8');
const block = app.slice(app.indexOf('// ---------- Wasl vehicle data'), app.indexOf('\n/* ---------- Rental'));
function load({ source = 'live', registry = null, fetchPages = null } = {}) {
  const asked = [];
  const ctx = { S: { source }, T: a => a, esc: s => String(s), num: n => String(n), chipH: (c, t) => '[' + t + ']', srvGate: () => '', rgDemo: () => registry,
    srvLoad: () => ({ data: registry }), openModal() {}, closeModal() {}, go() {}, $: () => null, asked,
    fetch: async url => { asked.push(url); const at = new URL(url, 'http://x/').searchParams.get('before') || ''; return { ok: true, json: async () => fetchPages[at] }; } };
  vm.createContext(ctx);
  vm.runInContext(block + ';this.waslFields=waslFields;this.wCalRec=wCalRec;this.wCalTable=wCalTable;this.wChip=wChip;', ctx);
  return ctx;
}
const full = { role: 'super_admin',
  assets: [{ id: 7, plate: '1234', plateType: 'نقل خاص', plateLetterRight: 'أ', plateLetterMiddle: 'ب', plateLetterLeft: 'ح', sequenceNo: '123456789' }],
  devices: [{ id: 3, imei: '350000000000014', traccarId: 11, assetId: 7, simId: 5 }], sims: [{ id: 5, operator: 'STC', msisdn: '966500000000' }] };
const truck = (weight, category = 'truck') => ({ id: 'v11', devId: 11, imei: '350000000000014', live: { category, weight } });

test('Wasl fields: complete, missing, hidden for a company, and the weight only where it applies', () => {
  const inUse = { status: 'ok', calibrationId: 'cal-2', sensor: 'io9' };
  let x = load({ registry: full }).waslFields(truck(inUse));
  assert.deepEqual(Array.from(x.missing, m => m.l), []);
  assert.equal(x.f.find(f => f.l === 'مصدر الوزن والمدخل').v, 'تناظري، الدخل 1 (AIN1)');
  assert.equal(x.f.find(f => f.l === 'مشغّل الشريحة').v, 'STC');

  const noLetters = { ...full, assets: [{ ...full.assets[0], plateLetterMiddle: null, plateLetterLeft: null, sequenceNo: null }] };
  x = load({ registry: noLetters }).waslFields(truck({ status: 'calibration_required' }));
  assert.deepEqual(Array.from(x.missing, m => m.l), ['حرف اللوحة (الوسط)', 'حرف اللوحة (اليسار)', 'الرقم التسلسلي', 'مصدر الوزن والمدخل', 'معايرة الوزن']);

  // A car with no calibration: the weight is not asked for. A company user does not see SIM details, so they are not counted.
  x = load({ registry: { ...full, role: 'tenant_admin', sims: [] } }).waslFields(truck(null, 'car'));
  assert.deepEqual(Array.from(x.missing, m => m.l), []);
  assert.deepEqual(Array.from(x.f.filter(f => f.s === 'hidden'), f => f.l), ['مشغّل الشريحة', 'رقم شريحة البيانات']);
  assert.equal(x.f.find(f => f.l === 'معايرة الوزن').s, 'na');

  // Not in the registry: every registry fact is missing, nothing is filled in from elsewhere.
  x = load({ registry: { ...full, devices: [] } }).waslFields({ id: 'v9', devId: 99, imei: '359999999999999', live: { category: 'truck', weight: null } });
  assert.equal(x.L.d, null);
  assert.equal(x.missing.length, 11);
  assert.ok(x.f.every(f => f.v == null));

  // The simulation has no saved calibrations, so a truck there shows the calibration as missing.
  x = load({ source: 'demo', registry: full }).waslFields({ id: 'u1', imei: '350000000000014', type: 'truck' });
  assert.equal(x.f.find(f => f.l === 'معايرة الوزن').s, 'missing');
  // Registry not loaded yet: no verdict.
  assert.equal(load({ registry: null }).waslFields(truck(null)), null);
  assert.match(load({ registry: null }).wChip(null), /—/);
});

test('the calibration in use is found across pages, and its table makes up no point', async () => {
  const c = { id: 'cal-2', date: '2026-12-20T08:00:00Z', ticketNo: 'T-55', emptyRaw: 3100, loadedRaw: 6900, knownLoadKg: 12000, maxPayloadKg: 20000, tareKg: null };
  const ctx = load({ registry: full, fetchPages: { '': { records: [{ id: 'cal-9' }], more: true, next: '2026-12-25|cal-9' }, '2026-12-25|cal-9': { records: [c], more: false } } });
  assert.equal(await ctx.wCalRec('cal-2'), c);
  assert.deepEqual(Array.from(ctx.asked), ['api/store?c=calibrations', 'api/store?c=calibrations&before=2026-12-25%7Ccal-9']);
  const h = ctx.wCalTable(c);
  assert.match(h, /3100 mV/); assert.match(h, /6900 mV/); assert.match(h, /12000 kg/);
  assert.match(h, /Not recorded|غير مسجلة/, 'the optional half point is shown as not recorded');
  assert.match(h, /أقل من أقصى حمولة/, 'a known load below the maximum payload is not passed off as the full load');
  assert.match(h, /الوزن الإجمالي يحتاج وزن المركبة فارغة/, 'no gross weight without the empty vehicle weight');
  assert.doesNotMatch(h, /\d+ kg<\/bdi><\/td><\/tr><\/tbody>/, 'the gross column of the loaded point is empty without a tare');
  assert.match(ctx.wCalTable({ ...c, tareKg: 9000, maxPayloadKg: null }), /21000 kg/);
});

async function suite(t, env) {
  const traccar = await startTraccar(), s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const [admin, a, b] = await Promise.all([1, 2, 3].map(s.login));
  const ok = async (cookie, path, body) => { const r = await s.call(path, { cookie, body }); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
  let id;
  await t.test('setup', async () => {
    const coA = (await ok(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co A' } })).id;
    const coB = (await ok(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co B' } })).id;
    await ok(admin, '/api/tenants', { op: 'member', userId: 2, tenantId: coA, role: 'tenant_admin' });
    await ok(admin, '/api/tenants', { op: 'member', userId: 3, tenantId: coB, role: 'fleet_manager' });
  });
  await t.test('a company saves and reads its plate letters; a wrong letter is refused', async () => {
    id = (await ok(a, '/api/registry', { op: 'saveAsset', asset: { name: 'Truck A1', plate: '1234', plateLetterRight: 'أ', plateLetterMiddle: 'ب', plateLetterLeft: 'هـ' } })).asset.id;
    const got = (await ok(a, '/api/registry')).assets.find(x => x.id === id);
    assert.deepEqual([got.plateLetterRight, got.plateLetterMiddle, got.plateLetterLeft], ['أ', 'ب', 'هـ']);
    const r = await s.call('/api/registry', { cookie: a, body: { op: 'saveAsset', asset: { id, name: 'Truck A1', plateLetterLeft: 'Z' } } });
    assert.equal(r.status, 400);
    assert.equal((await ok(a, '/api/registry')).assets.find(x => x.id === id).plateLetterLeft, 'هـ', 'the refused save changed nothing');
  });
  await t.test('another company neither sees nor changes them', async () => {
    assert.ok(!(await ok(b, '/api/registry')).assets.some(x => x.id === id));
    const r = await s.call('/api/registry', { cookie: b, body: { op: 'saveAsset', asset: { id, name: 'Mine', plateLetterLeft: 'ب' } } });
    assert.notEqual(r.status, 200);
    assert.equal((await ok(admin, '/api/registry')).assets.find(x => x.id === id).plateLetterLeft, 'هـ');
  });
}
test('wasl data: JSON file', t => suite(t, {}));
test('wasl data: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  suite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_wasl_test') }));
