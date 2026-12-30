// Trial of #59 on Dec 30 (review): devices that send no fuel reading showed fuel 0 and a cost of 0, the driver report showed
// engine hours 0 and utilization 0 with no hours reading, and the first records before a satellite fix (0,0) read as a place
// "5,720 km from Riyadh". A reading that is missing shows a dash; 0,0 is no location. Fake data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
const between = (a, b) => { const i = app.indexOf(a); assert.ok(i > 0, a); const j = app.indexOf(b, i + a.length); assert.ok(j > i, b); return app.slice(i, j); };

function reports(rows, live = {}) {
  const ctx = { S: { shiftH: 10, fuelPrice: 2.33 }, byId: { L1: { live: live[1] || {} }, L2: { live: live[2] || {} } },
    T: (a, b) => b, num: (v, d) => (+v).toFixed(d || 0), fDT: () => 't', dur: () => 'd', drvScore: () => 100, atText: () => '',
    near: () => 'place', Promise, Object, Math, Date, String,
    repGet: () => Promise.resolve(rows) };
  vm.createContext(ctx);
  vm.runInContext(between('function liveRep(', 'function showRepBase(') + '\n' + between('function drvRows(', '\n return {') + '\n return {H:H,rows:rows,tot:tot,note:note}}', ctx);
  return (type) => ctx.liveRep(type, { from: 0, to: Date.now(), days: [1, 2] }, [{ devId: 1 }, { devId: 2 }]);
}
const ROWS = [{ deviceId: 1, deviceName: 'With fuel', distance: 100000, spentFuel: 30, engineHours: 2 * 3600000, endHours: 9e6 },
  { deviceId: 2, deviceName: 'No fuel sensor', distance: 40000, spentFuel: 0, engineHours: 0, startHours: 0, endHours: 0 }];

test('no fuel reading shows a dash in the summary and the fuel report, not 0 litres and 0 SAR', async () => {
  const rep = reports(ROWS);
  const sum = await rep('summary');
  assert.deepEqual([...sum.rows[0]].slice(-1), ['30.0']);
  assert.deepEqual([...sum.rows[1]].slice(-1), ['—']);
  const fuel = await rep('fuel');
  assert.deepEqual([...fuel.rows[0]].slice(2), ['30.0', '70']);
  assert.deepEqual([...fuel.rows[1]].slice(2), ['—', '—']);
});

test('a real 0 stays 0 when the device does send fuel', async () => {
  const rep = reports(ROWS, { 2: { fuelLevel: 55 } });
  const fuel = await rep('fuel');
  assert.deepEqual([...fuel.rows[1]].slice(2), ['0.0', '0']);
});

test('the driver report shows no engine hours, utilization or fuel without a reading, and the total skips them', async () => {
  const rep = reports(ROWS);
  const r = await rep('driver');
  assert.deepEqual([...r.rows[0]].slice(2, 4), ['2.0', '10']);
  assert.deepEqual([...r.rows[1]].slice(2, 4), ['—', '—']);
  assert.equal(r.rows[1][6], '—', 'no fuel reading');
  assert.deepEqual([...r.tot].slice(2, 4), ['2.0', '10'], 'the total counts only vehicles with an hours reading');
});

test('0,0 is no location yet: never a place, never on the replay map', () => {
  const ctx = { T: (a, b) => b, num: v => String(Math.round(v)), PLACES: [['الرياض', 'Riyadh', 24.7136, 46.6753]], isFinite,
    hav: (a, b, c, d) => Math.hypot(a - c, b - d) * 111 };
  vm.createContext(ctx);
  vm.runInContext(between('function noFixAt(', '\nvar ROUTES=') + '\n' + between('function rpClean(', '\n'), ctx);
  assert.equal(ctx.near(0, 0), 'No location fix yet');
  assert.equal(ctx.near(null, null), '—');
  assert.match(ctx.near(24.72, 46.68), /Riyadh/);
  const P = ctx.rpClean([{ t: 2, lat: 24.7, lon: 46.7 }, { t: 1, lat: 0, lon: 0 }, { t: 3, lat: 0, lon: 46.7 }]);
  assert.deepEqual(P.map(p => p.t), [2, 3], 'the 0,0 record is dropped; a real point on a zero line stays');
  assert.match(app, /rp\.pts=pts\.filter\(function\(x\)\{return !noFixAt\(x\.lat,x\.lon\)&&isFinite\(x\.t\)\}\)/);
});
