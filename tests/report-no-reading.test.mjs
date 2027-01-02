// Trial of #59 on Dec 30 (review): devices that send no fuel reading showed fuel 0 and a cost of 0, the driver report showed
// engine hours 0 and utilization 0 with no hours reading, and the first records before a satellite fix (0,0) read as a place
// "5,720 km from Riyadh". A reading that is missing shows a dash; 0,0 is no location. Fake data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
const between = (a, b) => { const i = app.indexOf(a); assert.ok(i > 0, a); const j = app.indexOf(b, i + a.length); assert.ok(j > i, b); return app.slice(i, j); };

// fix: what engHrsFix finds for the vehicles whose ignition reading does not follow the key (none by default)
function reports(rows, live = {}, fix = {}, get = null) {
  const ctx = { S: { shiftH: 10, fuelPrice: 2.33 }, byId: { L1: { name: 'With fuel', live: live[1] || {} }, L2: { name: 'No fuel sensor', live: live[2] || {} } },
    engHrsFix: (ids, from, to) => { ctx.asked = { ids, from, to }; return Promise.resolve(Object.fromEntries(Object.entries(fix).filter(([k]) => ids.includes(+k)))); },
    T: (a, b) => b, num: (v, d) => (+v).toFixed(d || 0), fDT: () => 't', dur: () => 'd', drvScore: () => 100, drvW: () => ({ ov: 5, ha: 3 }), atText: () => '',
    near: () => 'place', Promise, Object, Math, Date, String,
    repGet: get || (() => Promise.resolve(rows)) };
  vm.createContext(ctx);
  vm.runInContext(between('var ENG_OWN_DAYS=', 'function engHrsFix(') + between('function engHrsNote(', '\n// Every record between from and to') + '\n' + between('function repMx(', 'var IGN_NOTE=') + '\n' + between('function liveRep(', 'function showRepBase(') + '\n' + between('function drvRows(', '\n return {') + '\n return {H:H,rows:rows,tot:tot,note:note}}', ctx);
  return (type, base) => ctx.liveRep(type, base || { from: 0, to: Date.now(), days: [1, 2] }, [{ devId: 1 }, { devId: 2 }]);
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

// Dec 31 review of #80: on Dec 30 three test trucks showed 23.9 engine hours and 100% use, while their records show about 2 hours.
// Their ignition reading does not follow the key, so the server's hours are wrong: Baseera's own hours from the records, or a dash.
const BAD = [{ deviceId: 1, deviceName: 'Truck 391', distance: 60000, engineHours: 23.9 * 3600000, startHours: 1, endHours: 9e7, averageSpeed: 1.35 },
  { deviceId: 2, deviceName: 'Truck 406', distance: 0, engineHours: 23.9 * 3600000, startHours: 1, endHours: 9e7, averageSpeed: 0 }];

test('engine hours of a vehicle whose ignition does not follow the key are Baseera\'s own from its records, or a dash with the reason', async () => {
  const fix = { 1: { h: 2.05, why: 'own' }, 2: { h: null, why: 'long' } };
  const rep = reports(BAD, {}, fix);
  const sum = await rep('summary');
  assert.equal(sum.rows[0][2], '2.0', 'the hours worked out from the records, not 23.9');
  assert.equal(sum.rows[0][4], '29', 'the average speed is the distance over those hours');
  assert.deepEqual([sum.rows[1][2], sum.rows[1][4]], ['—', '—'], 'not known: a dash, never the server number');
  assert.match(sum.note, /Engine hours for With fuel: worked out from the vehicle's records/);
  assert.match(sum.note, /Engine hours for No fuel sensor: not known for this period/);
  const util = await rep('util');
  assert.deepEqual([...util.rows[0]].slice(2), ['2.0', '10']);
  assert.deepEqual([...util.rows[1]].slice(2), ['—', '—']);
  const drv = await rep('driver');
  assert.deepEqual([...drv.rows[1]].slice(2, 4), ['—', '—']);
  assert.deepEqual([...drv.tot].slice(2, 4), ['2.0', '10'], 'the total and the average leave the unknown vehicle out');
  assert.match(drv.note, /No fuel sensor: not known/);
  assert.ok(!/23\.9/.test(JSON.stringify([sum, util, drv])), 'the false hours show nowhere');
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

// Dec 31 review of #80, points 2 and 3: over a period longer than a day the tracking server answers from the first and last
// records only. It sends top speed 0 for a truck that drove, and engine hours 0 where the first record has no hours counter.
test('a week with no top speed from the server shows a dash and says why, never 0 km/h for a truck that drove', async () => {
  const period = [{ deviceId: 1, deviceName: 'Truck 467', distance: 820000, maxSpeed: 0, engineHours: 30 * 3600000, startHours: 1 },
    { deviceId: 2, deviceName: 'Parked', distance: 0, maxSpeed: 0, engineHours: 0, startHours: 0 }];
  const rep = reports(period, {}, {}, () => Promise.resolve(period));
  const sum = await rep('summary');
  assert.equal(sum.rows[0][3], '—', 'top speed of the truck that drove: a dash');
  assert.equal(sum.rows[1][3], '0', 'a vehicle that did not move keeps a real 0');
  assert.match(sum.note, /sent no top speed/);
  const trip = [{ deviceId: 1, deviceName: 'Truck 467', duration: 3600000, distance: 60000, maxSpeed: 0, startAddress: 'a', endAddress: 'b' }];
  const trips = await reports(trip, {}, {}, () => Promise.resolve(trip))('trips');
  assert.equal(trips.rows[0][5], '—'); assert.match(trips.note, /sent no top speed/);
  const drv = await rep('driver');
  assert.match(drv.note, /sent no top speed/);
  // a real top speed stays as it is, and no note
  const fast = reports([{ ...period[0], maxSpeed: 50 }], {}, {}, () => Promise.resolve([{ ...period[0], maxSpeed: 50 }]));
  const s2 = await fast('summary');
  assert.equal(s2.rows[0][3], String(Math.round(50 * 1.852)));
  assert.doesNotMatch(s2.note, /sent no top speed/);
});
test('engine hours over several days are the days added up, and days with distance and no counter are named, not counted', async () => {
  const period = [{ deviceId: 1, deviceName: 'Truck 467', distance: 820000, maxSpeed: 0, engineHours: 0, startHours: 0, endHours: 9e7 }];
  const daily = [
    { deviceId: 1, distance: 120000, engineHours: 0, startHours: 0, endHours: 5e7 }, // first day: no counter at its first record
    { deviceId: 1, distance: 300000, engineHours: 6 * 3600000, startHours: 5e7, endHours: 5e7 + 6 * 3600000 },
    { deviceId: 1, distance: 400000, engineHours: 7.5 * 3600000, startHours: 6e7, endHours: 6e7 + 7.5 * 3600000 },
    { deviceId: 1, distance: 0, engineHours: 0, startHours: 7e7, endHours: 7e7 } // a day parked: a real 0
  ];
  const rep = reports(period, {}, {}, (action, base) => Promise.resolve(base.daily ? daily : period));
  const sum = await rep('summary');
  assert.equal(sum.rows[0][2], '13.5', 'not the server\'s 0 for the week');
  assert.match(sum.note, /days added up/); assert.match(sum.note, /\(1\)/, 'the one day with distance and no reading is named');
  const util = await rep('util');
  assert.match(util.note, /days added up/);
  // one day or less: the daily summary is not asked for
  let asked = 0;
  const fresh = [{ ...period[0], endHours: 0 }]; delete fresh[0]._dh;
  const day = reports(fresh, {}, {}, (action, base) => { if (base.daily) asked++; return Promise.resolve(fresh); });
  const one = await day('summary', { from: Date.parse('2026-12-30T00:00:00Z'), to: Date.parse('2026-12-31T00:00:00Z'), days: [1] });
  assert.equal(asked, 0); assert.equal(one.rows[0][2], '—', 'a day the server has no hours for: a dash, not 0');
});
