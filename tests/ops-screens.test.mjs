// The operations screens (assets/platform-ops.js): analytics, loads, accounts, readiness and the audit log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const src = await readFile(new URL('../assets/platform-ops.js', import.meta.url), 'utf8');
function load(B) {
  const ctx = { B: { esc: s => String(s), srv: async () => ({}), state: { devices: [] }, ...B }, V: {}, location: {}, document: {} };
  vm.runInNewContext(src, ctx);
  return ctx;
}

test('the loads screen reads every page of the period from the server, not the local copy (loads are not in the store lists)', async () => {
  const pages = {
    '': { records: [{ id: 'a', date: '2026-12-20' }, { id: 'b', date: '2026-12-10' }], more: true, next: '2026-12-10|b' },
    '2026-12-10|b': { records: [{ id: 'c', date: '2026-12-05' }, { id: 'd', date: '2026-11-20' }], more: true, next: '2026-11-20|d' },
  };
  const asked = [];
  const { B } = load({ demo: false, store: { remote: true, data: {}, async request(body, qs) {
    asked.push(qs); const at = new URLSearchParams(qs.slice(1)).get('before') || ''; return pages[at]; } } });
  const got = await B.periodLoads({ from: '2026-12-01', to: '2026-12-25' });
  assert.deepEqual([...got.list.map(l => l.id)], ['a', 'b', 'c']);
  assert.equal(got.cut, false);
  assert.deepEqual(asked, ['?c=loads', '?c=loads&before=2026-12-10%7Cb'], 'stops once a page reaches past the start of the period');
});

test('the loads screen says when the period has too many loads to show them all', async () => {
  let n = 0;
  const { B } = load({ demo: false, store: { remote: true, data: {}, async request() { n++; return { records: [{ id: 'x' + n, date: '2026-12-20' }], more: true, next: '2026-12-20|x' + n }; } } });
  const got = await B.periodLoads({ from: '2026-12-01', to: '2026-12-25' });
  assert.equal(got.cut, true); assert.equal(n, 40);
});

test('the loads screen saves through the server and never into the local copy, and shows missing tonnage as missing', () => {
  const tab = src.slice(src.indexOf('async function loadsTab'), src.indexOf('Subscriptions and support SLA'));
  assert.match(tab, /op: 'put', changes: \[\{ c: 'loads', r \}\]/);
  assert.doesNotMatch(tab, /store\.data\.loads|B\.scoped\('loads'\)/);
  assert.match(tab, /known\(l\.tonnage\) \? B\.n\(l\.tonnage, 2\) : MISSING\(\)/);
});

test('in Demo Mode the analytics follow the server rules: no hours means unknown, never 100%', async () => {
  const devices = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }];
  const now = new Date(), from = new Date(now - 10 * 864e5).toISOString(), to = new Date(+now + 864e5).toISOString();
  const { B } = load({ demo: true, state: { devices, all: devices }, store: { data: { workOrders: [
    { id: 'w1', deviceId: 1, type: 'BD', opened: now.toISOString(), downtimeH: '' },
    { id: 'w2', deviceId: 2, type: 'BD', opened: now.toISOString(), downtimeH: 5, cost: 100 }] } } });
  const r = await B.srv('analytics', { query: { from, to } });
  const v1 = r.vehicles.find(v => v.deviceId === 1).reliability, v2 = r.vehicles.find(v => v.deviceId === 2).reliability;
  assert.equal(v1.availability, null); assert.equal(v1.mttrH, null);
  assert.ok(v2.availability > 0 && v2.availability < 100); assert.equal(v2.mttrH, 5);
  assert.equal(r.fleet.vehiclesWithDowntimeHours, 1);
});

test('each operations screen is in the menu, with the server\'s own access rules', async () => {
  const app = await readFile(new URL('../assets/platform-app.js', import.meta.url), 'utf8');
  for (const k of ['analytics', 'accounts', 'readiness', 'audit']) { assert.match(app, new RegExp(`\\['${k}', `)); assert.match(src, new RegExp(`V\\.${k} = `)); }
  assert.match(app, /n\[0\] !== 'audit' \|\| B\.isAdmin\(\)/);
  assert.match(app, /n\[0\] !== 'readiness' \|\| B\.isAdmin\(\) \|\| \['tenant_admin', 'fleet_manager'\]/);
});

test('with a server, the maintenance reliability tab uses the server figures (every work order, not only those loaded)', async () => {
  const views = await readFile(new URL('../assets/platform-views.js', import.meta.url), 'utf8');
  assert.match(views, /b\.dataset\.t === 'rel' && V\.reliabilityPanel && \(B\.store\.remote \|\| B\.demo\)/);
});

test('the subscription cycles on the screen are the ones the server accepts (review finding 32)', async () => {
  const { CYCLES } = await import('../api/_commercial.js');
  const shown = src.match(/const CYCLE_AR = \{([^}]*)\}/)[1].match(/(\w+):/g).map(k => k.slice(0, -1));
  assert.deepEqual(shown.sort(), Object.keys(CYCLES).sort());
  assert.doesNotMatch(src, /'annual'/, 'the demo data uses the same words');
});

test('report dates stay the days that were picked, in Riyadh time too (review finding 33)', async () => {
  const { execFileSync } = await import('node:child_process');
  const code = src.slice(src.indexOf('  // A date as the user'), src.indexOf('  // The reliability table'));
  assert.ok(code.includes('function range'));
  const run = js => JSON.parse(execFileSync(process.execPath, ['-e', code + ';console.log(JSON.stringify(' + js + '))'], { env: { ...process.env, TZ: 'Asia/Riyadh' } }).toString());
  assert.deepEqual(run('(()=>{let p={from:"2026-12-01",to:"2026-12-24"};const seen=[];for(let i=0;i<3;i++){p=range(p);seen.push(p)}return seen})()'),
    [1, 2, 3].map(() => ({ from: '2026-12-01', to: '2026-12-24', end: '2026-12-25' })), 'three presses of Show keep the same days');
  assert.deepEqual(run('range({from:"2026-12-01",to:"2026-12-31"})'), { from: '2026-12-01', to: '2026-12-31', end: '2027-01-01' }, 'the period runs to the end of the last picked day');
  assert.equal(run('day(new Date("2026-12-24T22:30:00Z"))'), '2026-12-25', '1:30 AM in Riyadh is already the 25th');
});
