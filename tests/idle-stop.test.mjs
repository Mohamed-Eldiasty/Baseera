// Dec 31: idle against stopped. A standing vehicle is Idle only when the signal that carries its key is on and the supply
// voltage shows the engine running; the key on below the running line is its own state; the key off is Stopped; and when the
// key signal is not known the vehicle is Standing, never given a made-up state. Fake data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { startTraccar, startBaseera } from './helpers.mjs';
import { compactTrack, engineSeries, engineFrom, positionFrom } from '../api/_tracking.js';

const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
const between = (a, b) => { const i = app.indexOf(a); assert.ok(i > 0, a); const j = app.indexOf(b, i + a.length); assert.ok(j > i, b); return app.slice(i, j); };
const fnOf = name => { const at = app.indexOf('function ' + name + '('); assert.ok(at > 0, name); return app.slice(at, app.indexOf('\n', at)); };
const lineOf = start => { const at = app.indexOf(start); assert.ok(at > 0, start); return app.slice(at, app.indexOf('\n', at)); };
const ymd = ms => { const d = new Date(ms); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const MIN = 60000, H = 60 * MIN;

function engCtx(units = []) {
  const store = {}, byId = {}; units.forEach(u => { byId[u.id] = u; });
  const ctx = { units, byId, GEN: 1, S: { source: 'live', via: 'session', view: 'map' }, R: { offline: { v: 30 } }, geos: [],
    ls: (k, v) => (v === undefined ? store[k] ?? null : (store[k] = JSON.parse(JSON.stringify(v)))), cuvHas: () => true,
    T: (a, b) => b, num: (v, d) => (+v).toFixed(d || 0), esc: String, yn: (v, a, b) => (v == null ? '—' : v ? a : b),
    dur: m => Math.round(m) + ' min', fT: t => new Date(t).toISOString().slice(11, 16), fDT: t => new Date(t).toISOString(), ymd,
    dayStart: s => { const p = s.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]).getTime(); },
    refreshAll: () => {}, repGet: () => new Promise(() => {}), fetch: () => new Promise(() => {}), api: () => new Promise(() => {}), VEH: 'api/vehicles', atText: e => e.type, setTimeout: () => 1,
    hbars: items => items.map(i => i.l + '=' + i.v).join(';'), inGeo: (g, lat) => lat > g.min,
    Date, Math, Object, Array, String, JSON, isFinite, Infinity, Promise };
  vm.createContext(ctx);
  vm.runInContext([lineOf('var STN={'), lineOf('var SC={'), lineOf('var LSN={'), fnOf('st'), fnOf('cc'), fnOf('stOf'), fnOf('gpsLost'), fnOf('stName'), fnOf('liveState'),
    between('var ENG_SRCS=', '/* ---------- Sensors ---------- */')].join('\n'), ctx);
  return { ctx, store };
}
const unit = (id, live, extra = {}) => ({ id: 'L' + id, devId: id, name: 'Truck ' + id, last: Date.now(), lat: 26.4, lon: 50.1,
  live: { status: 'online', fixTime: new Date().toISOString(), lastUpdate: new Date().toISOString(), valid: true, lat: 26.4, lon: 50.1, speedKmh: 0, ...live }, ...extra });

// Two days of records like 391-30: the device's ignition reading on all the time, the key on input 1, a 24 V truck
function day391({ start = Date.now() - 30 * H, n = 60 } = {}) {
  const P = [];
  for (let i = 0; i < n; i++) P.push({ t: start + i * 2 * MIN, kmh: 55, valid: true, ign: true, in1: true, v: 28.3 }); // driving
  for (let i = 0; i < 10; i++) P.push({ t: start + (n + i) * 2 * MIN, kmh: 0, valid: true, ign: true, in1: true, v: 28.1 }); // idling
  for (let i = 0; i < 10; i++) P.push({ t: start + (n + 10 + i) * 2 * MIN, kmh: 0, valid: true, ign: true, in1: false, v: 25.4 }); // parked, key off
  return P;
}

test('the key signal is checked from the vehicle\'s own records: input 1, then the ignition reading, else not known', () => {
  const { ctx } = engCtx();
  const a = ctx.engCheck(day391());
  assert.equal(a.src, 'in1'); assert.equal(a.sys, 24); assert.equal(a.ignOn, true, 'the ignition reading is on in every record, parked ones included');
  const b = ctx.engCheck(day391().map(p => ({ ...p, ign: p.in1, in1: null })));
  assert.equal(b.src, 'ignition', 'a device whose own ignition reading follows the key');
  const c = ctx.engCheck(day391().map(p => ({ ...p, in1: true })));
  assert.equal(c.src, null); assert.equal(c.why, 'none', 'neither signal is ever off while parked: not known, never guessed');
  const d = ctx.engCheck(day391({ n: 10 }));
  assert.equal(d.why, 'few', '10 moving records are too few to check');
  const e = ctx.engCheck(day391().map((p, i) => ({ ...p, in1: p.kmh > 10 && i % 10 === 0 ? false : p.in1 })));
  assert.equal(e.src, null, 'input 1 off in 10% of the moving records does not carry the key');
  const f = ctx.engCheck(day391().map((p, i) => ({ ...p, in1: p.kmh > 10 && i === 3 ? false : p.in1 })));
  assert.equal(f.src, 'in1', 'one record off around a change is allowed');
  assert.equal(ctx.engCheck(day391().map(p => ({ ...p, v: p.v / 2 }))).sys, 12);
});

test('idle, key on, stopped and standing on the map, the list and the counts', () => {
  const U = [unit(1, { in1: true, ignition: true, power: 28.3 }), unit(2, { in1: true, ignition: true, power: 25.8 }), unit(3, { in1: false, ignition: true, power: 25.4 }),
    unit(4, { in1: true, ignition: true, power: 28.3 }), unit(5, { in1: true, ignition: true, power: 28.3, speedKmh: 40 })];
  const { ctx, store } = engCtx(U);
  const chk = { src: 'in1', sys: 24, n: 60, why: '', ignOn: true, at: Date.now() };
  ctx.ENG.gen = 1; ctx.ENG.chk = { 1: chk, 2: chk, 3: chk, 5: chk };
  assert.deepEqual(U.map(u => ctx.st(u)), ['idle', 'keyon', 'stopped', 'standing', 'moving']);
  assert.equal(ctx.stName('keyon'), 'Key on, engine off'); assert.equal(ctx.stName('standing'), 'Standing, engine not known');
  // what a person sets on the device wins over the check
  U[3].live.engine = { source: 'ignition', onV: null }; assert.equal(ctx.st(U[3]), 'idle');
  U[3].live.engine = { source: 'none', onV: null }; assert.equal(ctx.st(U[3]), 'standing', 'no key signal: engine state not known');
  U[1].live.engine = { source: 'in1', onV: 25.5 }; assert.equal(ctx.st(U[1]), 'idle', 'a running line set on the device');
  // a 12 V vehicle: its own line
  const v12 = unit(6, { in1: true, power: 13.9 }), k12 = { src: 'in1', sys: 12, at: Date.now() };
  ctx.byId.L6 = v12; ctx.ENG.chk[6] = k12; assert.equal(ctx.st(v12), 'idle'); v12.live.power = 12.6; assert.equal(ctx.st(v12), 'keyon');
  // a missing voltage, or a reading between 15 and 18 V with no known system, says nothing
  const nv = unit(7, { in1: true, power: null }); ctx.ENG.chk[7] = { src: 'in1', at: Date.now() }; assert.equal(ctx.st(nv), 'standing');
  nv.live.power = 16.5; assert.equal(ctx.st(nv), 'standing');
  // the GPS lost while the key is on by input 1 is No GPS fix; the device's ignition reading alone is not enough
  const g = unit(8, { in1: false, ignition: true, power: 25 , valid: false }); ctx.ENG.chk[8] = chk; assert.equal(ctx.liveState(g), 'stopped');
  g.live.in1 = true; assert.equal(ctx.liveState(g), 'nofix');
  // a check older than a week is done again
  ctx.ENG.chk[1] = { ...chk, at: Date.now() - 8 * 864e5 }; assert.equal(ctx.st(U[0]), 'standing'); assert.equal(store['dtp-engchk'], undefined);
});

test('the day as a bar: moving, idling, stopped and no data from today\'s records', () => {
  const u = unit(1, { in1: false, ignition: true, power: 25.4 }), { ctx } = engCtx([u]);
  ctx.ENG.gen = 1; ctx.ENG.chk = { 1: { src: 'in1', sys: 24, at: Date.now() } };
  const from = Date.now() - 6 * H, P = [
    { t: from, kmh: 0, valid: true, ign: true, in1: false, v: 25.3 },              // parked, key off
    { t: from + 60 * MIN, kmh: 50, valid: true, ign: true, in1: true, v: 28.4 },    // 1 h after: driving
    { t: from + 72 * MIN, kmh: 45, valid: true, ign: true, in1: true, v: 28.4 },
    { t: from + 84 * MIN, kmh: 0, valid: true, ign: true, in1: true, v: 28.2 },     // idling
    { t: from + 94 * MIN, kmh: 0, valid: true, ign: true, in1: true, v: 25.9 },     // key on, engine off
    { t: from + 99 * MIN, kmh: 0, valid: true, ign: true, in1: false, v: 25.5 },    // key off
    { t: from + 300 * MIN, kmh: 0, valid: true, ign: true, in1: false, v: 25.5 }];  // 201 min later: 70 min stopped, then no data
  const sg = ctx.engSegs(u, P, from, from + 360 * MIN), tot = {};
  sg.forEach(x => { tot[x.s] = (tot[x.s] || 0) + (x.b - x.a) / MIN; });
  assert.deepEqual([...sg.map(x => x.s)], ['stopped', 'moving', 'idle', 'keyon', 'stopped', 'nodata', 'stopped']);
  assert.deepEqual(tot, { stopped: 60 + 70 + 60, moving: 24, idle: 10, keyon: 5, nodata: 131 }, 'a moving record counts 15 minutes at most');
  // a device that is not connected now: after its last record, 70 minutes stopped at most, then no data
  u.live.status = 'offline';
  const s2 = ctx.engSegs(u, P, from, from + 480 * MIN); assert.deepEqual([...s2.slice(-2).map(x => [x.s, (x.b - x.a) / MIN])], [['stopped', 70], ['nodata', 110]]);
  // since when, for the list
  u.live.status = 'online'; u.live.in1 = false;
  const now = Date.now(); ctx.ENG.ser[1] = { at: now, P: [{ t: now - 50 * MIN, kmh: 40, valid: true, in1: true, v: 28 }, { t: now - 20 * MIN, kmh: 0, valid: true, in1: false, v: 25.5 }] };
  assert.match(ctx.engSinceTxt(u), /stopped for 20 min/);
  u.live.status = 'offline'; u.last = now - 3 * H; assert.match(ctx.engSinceTxt(u), /offline for 180 min/);
});

test('the vehicle card shows the engine row, the totals and today\'s alerts in time order', () => {
  const u = unit(1, { in1: true, ignition: true, power: 28.2 }), { ctx } = engCtx([u]);
  ctx.ENG.gen = 1; ctx.ENG.chk = { 1: { src: 'in1', sys: 24, at: Date.now() } };
  const now = Date.now();
  ctx.ENG.ser[1] = { at: now, P: [{ t: now - 30 * MIN, kmh: 30, valid: true, ign: true, in1: true, v: 28.4 }, { t: now - 20 * MIN, kmh: 30, valid: true, ign: true, in1: true, v: 28.4 }, { t: now - 10 * MIN, kmh: 0, valid: true, ign: true, in1: true, v: 28.2 }] };
  ctx.ENG.al[1] = { at: now, rows: [{ type: 'deviceOverspeed', eventTime: '2026-12-31T09:00:00Z' }, { type: 'alarm', eventTime: '2026-12-31T07:00:00Z' },
    { type: 'deviceStopped', eventTime: '2026-12-31T08:00:00Z' }, { type: 'ignitionOn', eventTime: '2026-12-31T06:00:00Z' }] };
  const t = ctx.engText(u);
  assert.match(t, /st-idle/); assert.match(t, /Key on by digital input 1 \(in1\) \(from a check of its records\)/); assert.match(t, /28\.2 V against the running line 27\.0 V/);
  const h = ctx.engDay(u);
  assert.match(h, /class="ebar"/); assert.match(h, /Moving <b>20 min<\/b>/); assert.match(h, /Idle <b>10 min<\/b>/);
  assert.match(h, /Today's alerts \(2\)/, 'motion events, and ignition events from a reading that does not carry the key, are left out');
  assert.ok(h.indexOf('>alarm<') < h.indexOf('>deviceOverspeed<'), 'oldest first');
  // not known: the card says why, and the bar says standing time is not split
  ctx.ENG.chk = { 1: { src: null, why: 'few', at: Date.now() } };
  assert.match(ctx.engText(u), /has not moved enough today and yesterday/);
  assert.match(ctx.engDay(u), /not told apart for this vehicle until its key signal is known/);
});

test('engine hours from the server are left out where the ignition reading does not carry the key; Baseera adds its own', () => {
  const U = [unit(1, {}), unit(2, {}), unit(3, {}), unit(4, {})], { ctx } = engCtx(U);
  ctx.ENG.gen = 1; ctx.ENG.chk = { 1: { v: 2, src: 'in1', ign: 'bad', at: Date.now() }, 2: { v: 2, src: 'ignition', ign: 'ok', at: Date.now() }, 3: { v: 2, src: null, why: 'few', ignOn: true, ign: 'bad', at: Date.now() } };
  assert.deepEqual([1, 2, 3, 4].map(ctx.engHrsBad), [true, false, true, false], 'not checked yet: the server figure stays, with its note');
  U[1].live.engine = { source: 'in1' }; assert.equal(ctx.engHrsBad(2), false, 'a device set to take the key from input 1 says nothing by itself about the ignition reading');
  U[3].live.engine = { source: 'none' }; assert.equal(ctx.engHrsBad(4), true, 'a device set as having no key signal');
  U[3].live.engine = {}; ctx.ENG.chk[4] = { src: 'in1', at: Date.now() }; assert.equal(ctx.engHrsBad(4), false, 'a check made before the ignition reading was judged says nothing');
  const now = Date.now(), pt = (m, kmh, in1, v) => ({ t: now - m * MIN, kmh, valid: true, in1, v });
  ctx.ENG.ser[1] = { at: now, P: [pt(40, 40, true, 28), pt(30, 40, true, 28), pt(20, 0, true, 28), pt(15, 0, true, 28), pt(10, 0, false, 25)] };
  const o = ctx.engOwnToday({ U: {} });
  if (new Date(now - 40 * MIN).getDate() === new Date(now).getDate()) assert.ok(Math.abs(o.h - 30 / 60) < 1e-3, 'moving 20 min and idling 10 min, not the 10 minutes stopped');
  assert.equal(o.n, 1); assert.equal(o.out, 1, 'vehicle 3 is left out and counted');
  // the daily summary drops those hours
  const hd = { rows: [{ deviceId: 1, startTime: new Date().toISOString(), distance: 1000, engineHours: 5 * H }, { deviceId: 4, startTime: new Date().toISOString(), distance: 0, engineHours: 2 * H }] };
  vm.runInContext('var HD=' + JSON.stringify(hd) + ';' + fnOf('hoursKnown') + '\n' + between('function hdAgg(', '\n// The tracking server sends'), ctx);
  const A = ctx.hdAgg(0, 1);
  assert.equal(A.T.eng, 2, 'Truck 1\'s 5 server hours are not counted; Truck 4\'s 2 hours are');
});

test('the rule "engine on and standing" counts only an engine known to run', () => {
  const u = unit(1, { in1: true, ignition: true, power: 25.8 }), { ctx } = engCtx([u]);
  ctx.ENG.gen = 1; ctx.ENG.chk = { 1: { src: 'in1', sys: 24, at: Date.now() } };
  vm.runInContext('function crGeo(){return null}\n' + between('function crMet(', '\nfunction '), ctx);
  const x = {}, r = { k: 'idle', v: 5 }, t0 = Date.now();
  assert.equal(ctx.crMet(r, u, t0, x), false, 'key on, engine off is not idling');
  u.live.power = 28.2; assert.equal(ctx.crMet(r, u, t0, x), false); assert.equal(ctx.crMet(r, u, t0 + 4 * MIN, x), false);
  assert.equal(ctx.crMet(r, u, t0 + 10 * MIN, x), false, 'two checks more than 5 minutes apart start the count again');
  assert.equal(ctx.crMet(r, u, t0 + 13 * MIN, x), false); assert.equal(ctx.crMet(r, u, t0 + 15 * MIN + 1, x), true, 'idling 5 minutes');
  assert.equal(ctx.crMet({ k: 'ign' }, u, t0 + 15 * MIN, {}), true, 'the key by input 1');
  ctx.ENG.chk = {}; assert.equal(ctx.crMet(r, u, t0 + 16 * MIN, x), null, 'key signal not known: the rule answers not known');
  assert.equal(ctx.crMet({ k: 'ign' }, u, t0 + 16 * MIN, {}), null);
});

test('the API sends the key signal setting, a compact engine series, and in1 with volts on route points', async t => {
  assert.deepEqual(engineFrom({ attributes: { engineSource: 'in1', engineOnV: '26.5' } }), { source: 'in1', onV: 26.5 });
  assert.deepEqual(engineFrom({ attributes: { engineSource: 'battery', engineOnV: 99 } }), { source: null, onV: null }, 'anything else is not read');
  const p = positionFrom({ valid: true, latitude: 26, longitude: 50, speed: 10, fixTime: '2026-12-31T05:00:00Z', deviceTime: '2026-12-31T05:00:01Z', attributes: { ignition: true, in1: false, power: 25.6 } });
  assert.deepEqual(compactTrack([p], 10).points[0].slice(5), [true, 0, 25.6]);
  const q = positionFrom({ valid: false, latitude: 26, longitude: 50, speed: 0, fixTime: '2026-12-30T05:00:00Z', deviceTime: '2026-12-31T06:00:00Z', attributes: { ignition: true } });
  assert.equal(compactTrack([q], 10).count, 0, 'a route keeps fixes only');
  assert.deepEqual(engineSeries([p, q], 10).points, [['2026-12-31T05:00:01Z', 18.5, 1, 1, 0, 25.6], ['2026-12-31T06:00:00Z', 0, 0, 1, null, null]], 'the series keeps every record, by the time the device sent it');
  const traccar = await startTraccar(), s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port });
  t.after(() => { s.stop(); traccar.close(); });
  const [a, b] = await Promise.all([2, 3].map(s.login));
  const one = await s.call('/api/vehicles?id=1', { cookie: a }); assert.equal(one.status, 200);
  assert.deepEqual(one.json.engine, { source: null, onV: null }, 'nothing set on the device: the page checks its records');
  const r = await s.call('/api/vehicles?id=1&engine=1&from=2026-12-21T00:00:00Z&to=2026-12-23T00:00:00Z', { cookie: a });
  assert.equal(r.status, 200); assert.deepEqual(r.json.fields, ['time', 'speedKmh', 'valid', 'ignition', 'in1', 'power']); assert.equal(r.json.count, 3);
  assert.deepEqual(r.json.points[0].slice(1), [50, 1, 1, null, null]);
  const other = await s.call('/api/vehicles?id=1&engine=1&from=2026-12-21T00:00:00Z&to=2026-12-23T00:00:00Z', { cookie: b });
  assert.equal(other.status, 404, 'another company\'s vehicle is not found');
});

test('the device form keeps the key signal and the running line, and clears them when left empty', () => {
  const dv = between('function dvFromForm(', ' o.attributes=a;return o}');
  const $ = sel => ({ value: vals[sel] }), vals = {}, run = (es, ev, a) => { vals['#dvEs'] = es; vals['#dvEv'] = ev;
    const c = { $, ENG_SRCS: ['in1', 'ignition', 'none'], T: (x, y) => y, isFinite, Math, a };
    vm.createContext(c); vm.runInContext(dv.match(/ var es=[^\n]*\n[^\n]*\n/)[0], c); return c.a; };
  assert.deepEqual(run('in1', '26.44', {}), { engineSource: 'in1', engineOnV: 26.4 });
  assert.deepEqual(run('', '', { engineSource: 'in1', engineOnV: 26.4, other: 1 }), { other: 1 }, 'left empty: both cleared');
  assert.throws(() => run('in1', '50', {}), /between 6 and 39 V/);
  assert.match(app, /<select id="dvEs">/);
});

test('the dashboard counts vehicles per site and how long devices have been out', () => {
  const now = Date.now(), U = [unit(1, {}, { lat: 30 }), unit(2, {}, { lat: 20 }), unit(3, {}, { lat: null }),
    unit(4, { status: 'offline' }, { last: now - 30 * MIN }), unit(5, { status: 'offline' }, { last: now - 3 * 864e5 }), unit(6, { fixTime: null, lastUpdate: null, status: 'offline' })];
  const { ctx } = engCtx(U);
  ctx.geos.push({ name: 'Dammam yard', min: 25 }, { name: 'Empty site', min: 99 });
  const h = ctx.dSites();
  assert.match(h, /Dammam yard=4/, 'vehicles 1, 4, 5 and 6 sit at 26.4 or 30; vehicle 2 at 20 is outside');
  assert.doesNotMatch(h, /Empty site/); assert.match(h, /Outside every geofence: 1 · No known position: 1/);
  const o = ctx.dOut();
  assert.match(o, /Under 1 hour=1;1 hour to 1 day=0;1 to 7 days=1;Over 7 days=0;Never sent anything=1/);
  assert.ok(o.indexOf('Truck 5') < o.indexOf('Truck 4'), 'the longest out first');
  ctx.geos.length = 0; assert.match(ctx.dSites(), /No geofences yet/);
});

// Dec 31 (review of 8ddfbea): the ignition reading is judged by itself, apart from which signal carries the key.
test('the ignition reading is judged by itself: right on a vehicle with input 1 wired, wrong until the server fix and right after it, or still wrong', () => {
  const U = [unit(1, {}), unit(2, {}), unit(3, {})], { ctx, store } = engCtx(U);
  ctx.ENG.gen = 1; ctx.ENG.chk = {};
  // 467-30: input 1 carries the key and the device's ignition reading follows it too
  const healthy = day391().map(p => ({ ...p, ign: p.in1 }));
  const a = ctx.engCheck(healthy);
  assert.equal(a.src, 'in1', 'input 1 is still chosen as the key');
  assert.equal(a.ign, 'ok', 'and the ignition reading is right, so the server hours stand');
  // 391-30: wrong until the server takes ignition from input 1, then 12 parked records that agree
  const fixAt = Date.now() - 2 * H;
  const fixed = day391({ start: Date.now() - 32 * H }).concat(Array.from({ length: 12 }, (_, i) => ({ t: fixAt + i * 5 * MIN, kmh: 0, valid: true, ign: false, in1: false, v: 25.2 })));
  const b = ctx.engCheck(fixed);
  assert.equal(b.ign, 'ok'); assert.ok(b.ignFrom > 0 && b.ignFrom < fixAt, 'right only from the time after the last wrong record');
  // 406-30 before the fix: still wrong
  const t0 = Date.now() - 30 * H, c = ctx.engCheck(day391({ start: t0 }));
  assert.equal(c.ign, 'bad'); assert.ok(c.ignBadTo > 0);
  // a few records around a change that differ do not make a healthy reading wrong
  const d = ctx.engCheck(healthy.map((p, i) => (i === 5 ? { ...p, ign: !p.in1 } : p)));
  assert.equal(d.ign, 'ok');

  const k = x => ({ v: 2, src: x.src, sys: x.sys, n: x.n, why: x.why, ignOn: x.ignOn, ign: x.ign, ignFrom: x.ignFrom, ignBadTo: x.ignBadTo, at: x.at });
  ctx.ENG.chk = { 1: k(a), 2: k(b), 3: k(c) };
  assert.deepEqual([1, 2, 3].map(ctx.engHrsBad), [false, false, true]);
  const yesterday = Date.now() - 30 * H, sinceFix = b.ignFrom + MIN;
  assert.equal(ctx.engHrsBadIn(1, yesterday), false, '467: the server hours stand for any period');
  assert.equal(ctx.engHrsBadIn(1, null), false, '467: its hours counter is not marked wrong');
  assert.equal(ctx.engHrsBadIn(2, yesterday), true, '391: a period that starts before the fix is still worked out from the records');
  assert.equal(ctx.engHrsBadIn(2, sinceFix), false, '391: a period that starts after the fix uses the server hours');
  assert.equal(ctx.engHrsBadIn(2, null), true, '391: its total hours counter stays marked wrong for good');
  assert.equal(store['dtp-engbad3'][2].ok, b.ignFrom);
  assert.equal(ctx.engHrsBadIn(3, sinceFix), true, '406 before its fix: wrong for every period');
  // the server's ignition events follow the same judgement
  assert.equal(ctx.engIgnAt(U[0], Date.now()), true, '467: its ignition events count');
  assert.equal(ctx.engIgnAt(U[1], yesterday), false, '391: an event from before the fix is left out');
  assert.equal(ctx.engIgnAt(U[1], sinceFix), true, '391: an event after the fix counts');
  assert.equal(ctx.engIgnAt(U[2], Date.now()), false, '406 before its fix: left out');
  // the same vehicle seen wrong first, then right after the fix: ok is the time after its last wrong record, not the check time
  const later = ctx.engCheck(day391({ start: t0 }).concat(Array.from({ length: 12 }, (_, i) => ({ t: fixAt + i * 5 * MIN, kmh: 0, valid: true, ign: false, in1: false, v: 25.2 }))));
  assert.equal(later.ign, 'ok'); assert.ok(later.ignBadTo >= c.ignBadTo, 'the same wrong records, seen again, now lasting until the next record');
  ctx.ENG.chk[3] = k(later);
  assert.equal(ctx.engHrsBadIn(3, later.ignFrom + MIN), false);
  assert.equal(store['dtp-engbad3'][3].ok, later.ignFrom);
  assert.equal(ctx.engHrsBadIn(3, c.ignBadTo - H), true);
  assert.equal(ctx.engHrsBadIn(3, null), true);
});

// Dec 31 review of #80, point 1: 467-30's ignition reading follows the key but lags input 1 by a second or two at each key
// change. The device sends a burst of records around each change, so the two differ in many records (more than 3% of them)
// and only about a minute in the day. It is judged by time: right. A reading that stays on with the key off is still wrong.
function day467({ start = Date.now() - 20 * H, changes = 40 } = {}) {
  const P = []; let t = start, on = false;
  for (let c = 0; c < changes; c++) {
    on = !on;
    P.push({ t, kmh: 0, valid: true, ign: !on, in1: on, v: on ? 28.2 : 25.3 }); // input 1 changed, the reading two seconds late
    t += 2000;
    for (let i = 0; i < 3; i++) { P.push({ t, kmh: 0, valid: true, ign: on, in1: on, v: on ? 28.2 : 25.3 }); t += 10000; } // the burst
    for (let i = 0; i < 6; i++) { P.push({ t, kmh: on ? 50 : 0, valid: true, ign: on, in1: on, v: on ? 28.2 : 25.3 }); t += 2 * MIN; }
  }
  return P;
}
test('467: a reading that lags input 1 by seconds at each key change is right, judged by time and not by the number of records', () => {
  const { ctx } = engCtx([unit(1, {})]);
  ctx.ENG.gen = 1; ctx.ENG.chk = {};
  const P = day467();
  const differ = P.filter(p => p.ign !== p.in1).length;
  assert.ok(differ / P.length > 0.03, 'more than 3% of the records differ, which the old count called wrong');
  const a = ctx.engCheck(P);
  assert.equal(a.src, 'in1'); assert.equal(a.ign, 'ok'); assert.ok(a.ignFrom == null, 'right for the whole period, not only after the last change');
  // the same truck with the reading stuck on while the key is off for hours: wrong
  const stuck = P.map(p => ({ ...p, ign: true }));
  assert.equal(ctx.engCheck(stuck).ign, 'bad');
  // a check saved before this change is asked again: the version moved on
  assert.match(app, /function engCheck\(P\)\{var o=\{v:3,/);
});

test('the dashboard names alerts as the alert log does, never a raw event name like ignitionOff', () => {
  const at = app.indexOf("var sv=(EVT[k]||[0,0,'info'])[2];return {l:"); assert.ok(at > 0);
  assert.match(app.slice(at, at + 120), /l:demo\?evName\(k\):atText\(\{type:k\}\)/);
  const { ctx } = engCtx([]);
  vm.runInContext(between('var ATEV={', 'function atOn(') + between('function atText(', 'function atUnits('), Object.assign(ctx, { T: (a, b) => a }));
  assert.equal(ctx.atText({ type: 'ignitionOff' }), 'إيقاف المحرك');
  assert.equal(ctx.atText({ type: 'ignitionOn' }), 'تشغيل المحرك');
});
