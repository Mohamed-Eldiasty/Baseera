// Jan 2027: dashboard and report drafts. The idle report, the top maintenance jobs and parts, the recipient per alert type,
// the company's own points for the driver score and the period view. Fake data only: nothing here is a reading of a real vehicle.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { alertTargets } from '../api/events-hook.js';

const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
const between = (a, b) => { const i = app.indexOf(a); assert.ok(i > 0, a); const j = app.indexOf(b, i + a.length); assert.ok(j > i, b); return app.slice(i, j); };
const lineOf = start => { const at = app.indexOf(start); assert.ok(at > 0, start); return app.slice(at, app.indexOf('\n', at)); };
const J = v => JSON.parse(JSON.stringify(v));
const MIN = 60000, H = 60 * MIN, T0 = Date.UTC(2027, 0, 1, 5);

function ctxOf(extra = {}) {
  const ctx = { REPS: {}, R: { idle: { v: 10 } }, S: { source: 'live', via: 'session' }, GEN: 1, T: (a, b) => b, num: (v, d) => (+v).toFixed(d || 0), dur: m => Math.round(m) + ' min',
    fDT: t => 'DT' + t, fD: t => 'D' + t, esc: String, near: (a, b) => 'near ' + a + ',' + b, MLWO: { PM: ['', 'Preventive'], CM: ['', 'Corrective'], BD: ['', 'Breakdown'], INS: ['', 'Inspection'] },
    MLLN: { part: ['', 'Part'], tyre: ['', 'Tyre'], labour: ['', 'Labour'], other: ['', 'Other'] }, Date, Math, Object, Array, String, Promise, isFinite, Error, ...extra };
  vm.createContext(ctx);
  vm.runInContext([between('// At most n at a time', '/* ---- Idle report'), between('/* ---- Idle report', '/* ---- Top maintenance'), between('/* ---- Top maintenance', 'function jobRep(')].join('\n'), ctx);
  return ctx;
}

test('the alert hook sends to the general numbers, the vehicle\'s numbers and the numbers for that alert type only', () => {
  const dev = { attributes: { alertWhatsapp: '966500000001, 966500000002', alertWhatsapp_deviceOverspeed: '966500000003,966500000001' } };
  assert.deepEqual([...alertTargets({ type: 'deviceOverspeed' }, dev, '966500000009')], ['966500000009', '966500000001', '966500000002', '966500000003']);
  assert.deepEqual([...alertTargets({ type: 'geofenceEnter' }, dev, '')], ['966500000001', '966500000002'], 'another type does not get the overspeed numbers');
  assert.deepEqual([...alertTargets({ type: 'x;y' }, { attributes: { 'alertWhatsapp_x;y': '1' } }, '')], [], 'only a plain type name is read');
  assert.deepEqual([...alertTargets({ type: 'alarm' }, null, undefined)], []);
});

test('the alerts screen keeps a number list per alert type on the device, and an empty list only removes a type\'s list', () => {
  assert.match(app, /function atWaKey\(ty\)\{[^}]*'alertWhatsapp_'\+ty/);
  assert.match(app, /var AT_WA_TYPES=\['deviceOverspeed','geofenceEnter','geofenceExit','deviceOffline','alarm','maintenance','deviceFuelDrop','ignitionOn','ignitionOff',\s*'ruleIdle','ruleLowVoltage','ruleLowFuel','ruleTemp'\]/);
  assert.match(app, /id="atWaT"/);
});

test('the driver score on the screens uses the company\'s points, and the defaults until they are read', () => {
  const ctx = { GEN: 2, Math }; vm.createContext(ctx);
  vm.runInContext(lineOf('var DRW=null;') + '\n' + lineOf('function drvScore('), ctx);
  assert.equal(vm.runInContext('drvScore(2,3)', ctx), 81, '5 and 3 by default');
  vm.runInContext('DRW={gen:2,ov:10,ha:0}', ctx); assert.equal(vm.runInContext('drvScore(2,3)', ctx), 80);
  vm.runInContext('DRW={gen:1,ov:10,ha:0}', ctx); assert.equal(vm.runInContext('drvScore(2,3)', ctx), 81, 'points read for another sign-in are not used');
  assert.match(app, /fetch\('api\/drivers\?weights=1'/, 'the vehicle driver report reads the points first');
});

test('idle counts only the spells where the engine runs and the vehicle stands, and names why a vehicle has no figure', () => {
  const ctx = ctxOf();
  const segs = [{ a: T0, b: T0 + 30 * MIN, s: 'moving' }, { a: T0 + 30 * MIN, b: T0 + 38 * MIN, s: 'idle' }, { a: T0 + 38 * MIN, b: T0 + 90 * MIN, s: 'idle' },
    { a: T0 + 90 * MIN, b: T0 + 3 * H, s: 'keyon' }, { a: T0 + 3 * H, b: T0 + 5 * H, s: 'stopped' }];
  const o = ctx.idleOf(segs, 10);
  assert.equal(o.ms, 60 * MIN, 'key on with the engine off and stopped are not idling');
  assert.equal(o.n, 1, 'the 8-minute spell is under the rule');
  assert.equal(o.long.a, T0 + 38 * MIN);
  const r = ctx.idleRows([{ name: 'A', o, place: 'Yard' }, { name: 'B', why: 'nokey' }, { name: 'C', o: { ms: 2 * H, n: 3, long: { a: T0, b: T0 + H } }, place: null }], 10);
  assert.deepEqual(J(r.rows.map(x => x[0])), ['C', 'A', 'B'], 'most idle first, no figure last');
  assert.deepEqual(J(r.rows[1]), ['A', '1.0', 1, '52 min', 'DT' + (T0 + 38 * MIN), 'Yard']);
  assert.equal(r.rows[0][5], 'Not known');
  assert.match(r.rows[2][5], /not known which signal carries the key/);
  assert.deepEqual(J(r.tot), ['Total', '3.0', 4, '', '', '']);
  assert.match(r.note, /No idle fuel is shown/);
});

test('the live idle report reads each vehicle\'s records and takes the place from the stops report', async () => {
  const want = [];
  const src = { 1: { src: 'in1' }, 2: { src: null } };
  const ctx = ctxOf({ engSrc: u => src[u.devId] ?? null, engWant: u => want.push(u.devId),
    engFetch: u => Promise.resolve(u.devId === 1 ? [{ t: T0 }] : []),
    engSegs: () => [{ a: T0, b: T0 + 20 * MIN, s: 'idle' }],
    repGet: (a, b) => { assert.equal(a, 'stops'); assert.equal(b.deviceId, '1,2,3'); return Promise.resolve([{ deviceId: 1, startTime: new Date(T0 - MIN).toISOString(), endTime: new Date(T0 + H).toISOString(), latitude: 26.4, longitude: 50.1 }]); } });
  const R0 = { days: ['2027-01-01'], from: T0 - H, to: T0 + 2 * H };
  const r = await ctx.idleLive(R0, [{ name: 'A', devId: 1 }, { name: 'B', devId: 2 }, { name: 'C', devId: 3 }, { name: 'D', devId: null }]);
  assert.deepEqual(J(r.rows.map(x => x[0])), ['A', 'B', 'C']);
  assert.equal(r.rows[0][5], 'near 26.4,50.1');
  assert.deepEqual(want, [3], 'a vehicle not checked yet is queued, not guessed');
  await assert.rejects(ctx.idleLive({ days: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], from: 0, to: 1 }, [{ devId: 1 }]), /up to 7 days/);
});

test('top jobs and parts group the period\'s work orders and never count a missing cost as zero', () => {
  const ctx = ctxOf({ byId: { L5: { id: 'L5', name: 'TRK-1' }, L6: { id: 'L6', name: 'TRK-2' } } });
  const L = [
    { name: 'TRK-1', job: ctx.woJob({ desc: 'Oil change\nsecond line' }), t: T0, down: 2, cost: 300, lines: [{ kind: 'part', desc: 'Oil filter', qty: 1, unit: 40 }, { kind: 'labour', desc: 'Fitter', qty: 2, unit: 50 }] },
    { name: 'TRK-2', job: ctx.woJob({ desc: 'oil change' }), t: T0 + H, down: null, cost: null, lines: [{ kind: 'part', desc: 'oil filter', qty: 2, unit: 40 }, { kind: 'tyre', desc: 'Tyre 315/80', qty: 2, unit: null }] },
    { name: 'TRK-2', job: ctx.woJob({ type: 'BD' }), t: T0, down: 5, cost: 900, lines: [] }];
  const j = ctx.jobRows(L);
  assert.deepEqual(J(j.rows[0]), ['Oil change', 2, 2, '2.0', '300', 'D' + (T0 + H)]);
  assert.deepEqual(J(j.rows[1]), ['Breakdown', 1, 1, '5.0', '900', 'D' + T0]);
  assert.match(j.note, /no cost: 1, with no downtime: 1\. They are not counted as zero/);
  const p = ctx.partRows(L);
  assert.deepEqual(J(p.rows), [['Oil filter', 'Part', 2, '3.0', 2, '120'], ['Tyre 315/80', 'Tyre', 1, '2.0', 1, '0']]);
  const inP = ctx.woIn([{ unit: 'L5', t: T0 }, { unit: 'L6', t: T0 - 2 * H }, { unit: 'L7', t: T0 }], { from: T0 - H, to: T0 + H }, [{ id: 'L5' }, { id: 'L6' }]);
  assert.deepEqual(J(inP.map(w => w.unit)), ['L5'], 'only the chosen vehicles and the orders opened in the period');
});

test('the new reports are in their groups, and the dashboard has the period view with its own print and the two new cards', () => {
  for (const k of ['idle', 'jobs', 'parts']) assert.match(app, new RegExp('REPS\\.' + k + '=\\['));
  assert.match(app, /if\(g\[3\]\.indexOf\('stops'\)>=0&&g\[3\]\.indexOf\('idle'\)<0\)g\[3\]\.push\('idle'\)/);
  assert.match(app, /var _dxDash=rDash;rDash=function\(full\)\{var r=_dxDash\.apply\(this,arguments\);dPerBox\(\);dX\(\);return r\}/);
  assert.match(app, /body\.per-print #v-dash>\*:not\(#dPer\)\{display:none!important\}/, 'the PDF holds the period view only');
  assert.match(app, /function repDays\(\)\{return repDaysOf\(\$\('#rF'\)\.value,\$\('#rTo'\)\.value\)\}/);
  assert.match(app, /<img src="icons\/favicon\.svg"[^>]*><b>Trackstations<\/b>/, 'the printed period view carries the logo and the name');
});

test('trips and tonnes per vehicle come from each truck\'s weight sensor and calibration, and a truck with no calibration gets no number', async () => {
  const asked = [];
  const answers = {
    1: { ok: true, j: { status: 'ok', totals: { trips: 4, tonnes: 88, tonKm: 1760 }, cost: { perTonne: 3.4 }, calibration: { date: '2026-12-20' } } },
    2: { ok: true, j: { status: 'calibration_required' } },
    3: { ok: true, j: { status: 'no_readings' } },
    4: { ok: false, j: { error: 'store-not-configured' } } };
  const ctx = ctxOf({ fetch: u => { const id = +/deviceId=(\d+)/.exec(u)[1]; asked.push(id); const a = answers[id]; return Promise.resolve({ ok: a.ok, json: () => Promise.resolve(a.j) }); } });
  vm.runInContext(between('/* ---- Trips and tonnes for the fleet', 'var _tnLive='), ctx);
  const R0 = { days: ['2027-01-01', '2027-01-02'], from: T0 - 2 * 86400000, to: T0 };
  const r = await ctx.tonLive(R0, [1, 2, 3, 4].map(i => ({ name: 'T' + i, devId: i })));
  assert.deepEqual(J(asked.sort()), [1, 2, 3, 4]);
  assert.deepEqual(J(r.rows[0]), ['T1', 4, '88.0', '22.0', '44.0', '1760', '3.40', 'D' + Date.parse('2026-12-20')]);
  assert.deepEqual(J(r.rows.slice(1).map(x => [x[0], x[2], x[7]])), [['T2', '—', 'Needs calibration with two weighbridge tickets'], ['T3', '—', 'No weight readings while standing'], ['T4', '—', 'The database is not set up yet']]);
  assert.deepEqual(J(r.tot), ['Total', 4, '88.0', '22.0', '44.0', '1760', '', 'Calibrated vehicles: 1']);
  await assert.rejects(ctx.tonLive(R0, Array.from({ length: 31 }, (_, i) => ({ devId: i + 1 }))), /30 vehicles or fewer/);
  assert.match(app, /REPS\.tonnes=\[/);
  assert.match(app, /demoRep=function\(type,R0,us\)\{if\(type==='tonnes'\)return \{H:\[T\('المركبة','Unit'\)\],rows:\[\]/, 'the simulation shows no made-up tonnes');
});
