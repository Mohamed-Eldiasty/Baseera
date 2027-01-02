// Item 7: fault codes. 50 common generic OBD-II codes have an Arabic and English meaning, how urgent they are and a first
// step; any other code shows «غير معروف» with its number. A work order opened from a fault never doubles while one for the
// same vehicle and code is still open, in the platform and on the server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { DTC, dtcInfo } from '../api/_dtc.js';
import { startTraccar, startBaseera, freshDatabase } from './helpers.mjs';

test('50 codes, each with both meanings, how urgent it is and a first step', () => {
  const codes = Object.keys(DTC);
  assert.equal(codes.length, 50);
  for (const c of codes) {
    assert.match(c, /^P[0-9][0-9A-F]{3}$/, c);
    const [ar, en, sev, stepAr, stepEn] = DTC[c];
    assert.ok(/[\u0600-\u06FF]/.test(ar) && /[\u0600-\u06FF]/.test(stepAr), c + ' Arabic');
    assert.ok(en && stepEn && !/[\u0600-\u06FF]/.test(en + stepEn), c + ' English');
    assert.ok([1, 2, 3].includes(sev), c + ' severity');
  }
  for (const c of ['P0217', 'P0524', 'P0093']) assert.equal(DTC[c][2], 3, c + ' means stop now');
});

test('an unknown code shows «غير معروف» with its number', () => {
  assert.deepEqual(dtcInfo('p0217'), { code: 'P0217', known: true, ar: DTC.P0217[0], en: DTC.P0217[1], sev: 3, stepAr: DTC.P0217[3], stepEn: DTC.P0217[4] });
  const u = dtcInfo('P1234');
  assert.equal(u.known, false); assert.equal(u.ar, 'غير معروف'); assert.equal(u.code, 'P1234');
  assert.equal(dtcInfo('SPN 110 FMI 0').ar, 'غير معروف', 'J1939 codes are not guessed');
  assert.equal(dtcInfo('constructor').known, false);
});

const page = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
const piece = page.slice(page.indexOf('\nvar DTC='), page.indexOf('// A work order from a fault code'));
const woFn = page.slice(page.indexOf('function dtcWo('), page.indexOf('function dtcModal('));
const ctxFor = (lang, x = {}) => { const c = vm.createContext({ T: (a, e) => lang === 'ar' ? a : e, esc: s => String(s), ...x });
  vm.runInContext("function snFault(f){return f.code?String(f.code):'SPN '+f.spn+' FMI '+f.fmi}" + piece + woFn, c); return c; };

test('the platform keeps the same table as the data file', () => {
  const c = ctxFor('ar');
  assert.deepEqual(JSON.parse(JSON.stringify(c.DTC)), DTC);
});

test('the platform names each code in the language shown, and lists each code once', () => {
  const ar = ctxFor('ar'), en = ctxFor('en');
  assert.equal(ar.dtcInfo('P0524').name, DTC.P0524[0]); assert.equal(en.dtcInfo('P0524').step, DTC.P0524[4]);
  assert.equal(ar.dtcInfo('P1234').name, 'غير معروف'); assert.equal(en.dtcInfo('P1234').name, 'Unknown');
  assert.deepEqual([...ar.dtcList({ attributes: { dtcs: 'p0217, P0217;P1234' } })], ['P0217', 'P1234']);
  assert.deepEqual([...ar.dtcList({ faults: [{ standard: 'j1939', spn: 110, fmi: 0 }], attributes: { dtcs: 'P0300' } })], ['SPN 110 FMI 0']);
  assert.match(ar.dtcChip(ar.dtcInfo('P1234')), /st-nodata/); assert.match(ar.dtcChip(ar.dtcInfo('P0217')), /sv-crit/);
});

test('the work order button opens the open work order for that fault in place of a new one', async () => {
  const forms = [], run = async list => {
    const c = ctxFor('ar', { GEN: 1, stAll: () => Promise.resolve(list), toast: () => {}, closeModal: () => {}, mlWoForm: w => forms.push(w) });
    c.dtcWo({ devId: 1 }, 'p0217'); await new Promise(r => setTimeout(r, 0)); return forms.at(-1);
  };
  assert.equal((await run([{ id: 'WO-1', deviceId: 1, fault: 'P0217', status: 'open' }])).id, 'WO-1');
  const fresh = await run([{ id: 'WO-1', deviceId: 1, fault: 'P0217', status: 'closed' }, { id: 'WO-2', deviceId: 2, fault: 'P0217', status: 'open' }]);
  assert.equal(fresh.id, undefined); assert.equal(fresh.fault, 'P0217'); assert.match(fresh.desc, /P0217/);
});

async function suite(t, env) {
  const traccar = await startTraccar();
  const s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const a = await s.login(2);
  const put = r => s.call('/api/store', { cookie: a, body: { op: 'put', changes: [{ c: 'workOrders', r: { type: 'CM', status: 'open', opened: '2026-12-28T08:00:00.000Z', desc: 'x', deviceId: 1, ...r } }] } });
  const all = async () => (await s.call('/api/store', { cookie: a })).json.workOrders;
  await t.test('one open work order per vehicle and fault', async () => {
    assert.equal((await put({ id: 'WO-F1', fault: 'p0217' })).status, 200);
    const dup = await put({ id: 'WO-F2', fault: 'P0217' });
    assert.equal(dup.status, 409); assert.match(dup.json.error, /WO-F1/);
    assert.equal((await put({ id: 'WO-F3', fault: 'P0524' })).status, 200, 'another fault is fine');
    assert.equal((await put({ id: 'WO-F4', fault: 'SPN 110 FMI 0' })).status, 200, 'J1939 codes too');
    assert.equal((await put({ id: 'WO-F5', fault: 'xyz' })).status, 400);
    assert.equal((await put({ id: 'WO-F1', status: 'progress' })).status, 200, 'editing keeps the fault');
    assert.equal((await all()).find(w => w.id === 'WO-F1').fault, 'P0217');
    assert.equal((await put({ id: 'WO-F1', status: 'closed', closed: '2026-12-28T10:00:00.000Z' })).status, 200);
    assert.equal((await put({ id: 'WO-F2', fault: 'P0217' })).status, 200, 'after it is closed a new one may be opened');
    assert.equal((await put({ id: 'WO-F6' })).status, 200, 'a work order with no fault is unchanged');
    assert.equal('fault' in (await all()).find(w => w.id === 'WO-F6'), false);
  });
}
test('fault work orders: JSON file', t => suite(t, {}));
test('fault work orders: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  suite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_dtc_test') }));
