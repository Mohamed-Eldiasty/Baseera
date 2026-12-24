// Review findings 24, 25 and 26: every record can be reached from the screens, page after page, and a backup holds them all.
// Runs the screens' own assets/platform-core.js (in a sandbox) against a real local server.
// Run with: npm test   and   TEST_DATABASE_URL=postgres://... npm test   (creates and replaces a database named baseera_pages_test)
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { startTraccar, startBaseera, freshDatabase } from './helpers.mjs';

const CORE = readFileSync(new URL('../assets/platform-core.js', import.meta.url), 'utf8'), DAY = 864e5;

async function suite(t, env) {
  const traccar = await startTraccar(), s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const admin = await s.login(1), now = Date.now(), iso = d => new Date(now - d * DAY).toISOString();
  const wo = (id, status, opened, closed) => ({ id, deviceId: 1, type: 'CM', status, opened: iso(opened), closed: closed == null ? null : iso(closed), downtimeH: 1, cost: 100, desc: 'x' });
  const imp = async data => { const r = await s.call('/api/store', { cookie: admin, body: { op: 'import', data } }); assert.equal(r.status, 200, r.text); };
  const screen = () => {
    const toasts = [], clicks = [], noStore = { getItem: () => null, setItem() {}, removeItem() {} };
    const w = { localStorage: noStore, sessionStorage: noStore, addEventListener() {}, location: { hash: '' }, setTimeout, clearTimeout, setInterval: () => 0, console, URL, Blob, URLSearchParams, Date, JSON, Math, Intl,
      document: { createElement: () => ({ click() { clicks.push(this.download); }, remove() {} }), body: { appendChild() {} }, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] },
      fetch: (p, o = {}) => fetch(s.url + p, { ...o, headers: { ...(o.headers || {}), Cookie: admin, Origin: s.url } }) };
    w.window = w; vm.createContext(w); vm.runInContext(CORE, w);
    w.B.toast = m => toasts.push(m); w.B.demo = false; w.B.state.user = { id: 1, administrator: true };
    let blob; w.URL = { createObjectURL: b => { blob = b; return 'blob:x'; } };
    return { B: w.B, toasts, clicks, backup: async () => JSON.parse(await blob.text()) };
  };
  const ids = (B, c) => new Set(B.store.data[c].map(x => x.no || x.id));

  await t.test('24: closed records older than the window are announced, load, and are in the backup', async () => {
    await imp({ workOrders: [wo('WO-A', 'closed', 45, 40), wo('WO-B', 'closed', 100, 95), wo('WO-NEW', 'closed', 3, 2)],
      invoices: [{ no: 'INV-2026-0001', date: iso(60), customer: 'Company A', customerUserId: 2, month: '2026-10', plan: 'p', unit: 50, qty: 2, sub: 100, vat: 15, total: 115, paid: true }],
      tickets: [{ id: 'T-1', name: 'x', subject: 's', message: 'm', status: 'closed', date: iso(50) }],
      installs: [{ id: 'I-1', deviceId: 1, name: 'Truck', date: iso(90), done: 8, photos: 0, checklist: [] }],
      loads: [{ id: 'L-1', deviceId: 1, date: iso(2), tonnage: 30, trips: 1 }, { id: 'L-2', deviceId: 1, date: iso(200), tonnage: 25, trips: 1 }],
      calibrations: [{ id: 'CAL-1', deviceId: 1, sensor: 'io9', date: iso(30), emptyRaw: 1000, loadedRaw: 3000, knownLoadKg: 20000 }] });
    const { B } = screen(); await B.store.init();
    assert.deepEqual([...ids(B, 'workOrders')], ['WO-NEW']);
    assert.equal(B.store.data.invoices.length, 1, 'a year of invoices comes in the first answer');
    assert.deepEqual(Object.keys(B.store.more).sort(), ['installs', 'tickets', 'workOrders'], 'the screens are told older records exist');
    assert.equal(await B.store.loadMore(), 4);
    assert.deepEqual(Object.keys(B.store.more), []);
    const fresh = screen(); await fresh.B.store.init(); await fresh.B.store.exportJson();
    assert.equal(fresh.clicks.length, 1);
    const b = await fresh.backup();
    assert.deepEqual([b.workOrders.length, b.tickets.length, b.installs.length, b.invoices.length], [3, 1, 1, 1], 'the backup loads every page first');
    assert.deepEqual(b.loads.map(x => x.id).sort(), ['L-1', 'L-2'], 'loads are in the backup too, though the server never sends them with the rest (review finding 30)');
    assert.deepEqual(b.calibrations.map(x => x.id), ['CAL-1'], 'so are weight calibrations');
    await fresh.B.store.exportJson();
    const again = await fresh.backup();
    assert.deepEqual([again.loads.length, again.calibrations.length], [2, 1], 'a second backup has no copies');
    const customer = await s.login(2);
    assert.equal((await s.call('/api/store', { cookie: customer })).json.invoices.length, 1, 'the customer sees its own invoice');
  });
  await t.test('25: an old record that is still open does not move where the next page starts', async () => {
    await imp({ workOrders: Array.from({ length: 2600 }, (_, i) => wo('WO-R' + i, 'closed', 25 * i / 2600 + .01, 25 * i / 2600 + .005))
      .concat(Array.from({ length: 400 }, (_, i) => wo('WO-P' + i, 'closed', 41 + i * .6, 40 + i * .6)), [wo('WO-OPEN', 'open', 400)]) });
    const { B } = screen(); await B.store.init();
    assert.ok(B.store.more.workOrders && typeof B.store.next.workOrders === 'string');
    for (let k = 0; k < 20 && B.store.more.workOrders; k++) await B.store.loadMore('workOrders');
    const have = ids(B, 'workOrders');
    assert.equal(Array.from({ length: 2600 }, (_, i) => 'WO-R' + i).filter(x => !have.has(x)).length, 0);
    assert.equal(Array.from({ length: 400 }, (_, i) => 'WO-P' + i).filter(x => !have.has(x)).length, 0);
    assert.ok(have.has('WO-OPEN'));
  });
  await t.test('26: records with the same time are not lost at a page border', async () => {
    const at = iso(1).slice(0, 10) + 'T00:00:00.000Z';
    await imp({ inspections: Array.from({ length: 5000 }, (_, i) => ({ id: 'IN-' + i, deviceId: 1, by: 'x', date: at, items: [['a', true]], notes: '' })) });
    const { B } = screen(); await B.store.init();
    for (let k = 0; k < 20 && B.store.more.inspections; k++) await B.store.loadMore('inspections');
    assert.equal(ids(B, 'inspections').size, 5000);
    const p = await s.call('/api/store?c=inspections&before=' + encodeURIComponent(at + '|IN-5'), { cookie: admin });
    assert.ok(p.json.records.length && p.json.records.every(x => x.date < at || x.id < 'IN-5'), 'a page starts strictly after (date, id)');
    assert.equal((await s.call('/api/store?c=inspections&before=' + encodeURIComponent('x|y'), { cookie: admin })).status, 400);
  });
}

test('pages: JSON file', t => suite(t, {}));
test('pages: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  suite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_pages_test') }));
