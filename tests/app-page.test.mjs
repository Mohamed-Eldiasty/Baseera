// The modern platform lives in its own page (app.html), which the site's platform tab loads in a frame.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { check } from '../scripts/check-syntax.mjs';

const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');

test('the site loads the modern platform from app.html, not from a copy kept inside index.html', () => {
  assert.equal(index.includes('id="dtp-src"'), false);
  assert.match(index, /fr\.src="\/app\.html"/);
  assert.match(app, /window\.DTP=\{setSource:/, 'the frame still offers the calls the site makes (source, theme, language, view)');
  assert.match(app, /var API='api\/fleet'/, 'live data still comes from /api/fleet, relative to the site root');
});

test('every script in the site parses (the same check CI runs)', async () => {
  assert.deepEqual(await check(), []);
});

// The live sensor table, run on its own with the platform's small helpers stubbed (English labels).
import vm from 'node:vm';
function sensorTable(devices) {
  const fn = name => { const at = app.indexOf('function ' + name + '('); return app.slice(at, app.indexOf('\n', at)); };
  const code = ['gpsLost', 'posAge', 'gpsMark', 'stOf', 'st'].map(fn).join('\n') + '\n' + app.slice(app.indexOf('/* Live device readings'), app.indexOf('function rSens(){'));
  const units = devices.map(d => ({ name: d.name, live: d, last: Date.parse(d.lastUpdate || d.fixTime) || 0, fixAt: Date.parse(d.fixTime) || 0, lat: d.lat ?? null, lon: d.lon ?? null, speed: d.speedKmh || 0, ign: d.ignition, dead: d.status !== 'online' }));
  const ctx = { units, R: { offline: { v: 30 } }, T: (a, b) => b, Date, JSON, Object, String, isFinite, Number,
    esc: s => String(s ?? '').replace(/[<>&"]/g, ''), num: (v, d) => v == null ? '—' : Number(v).toFixed(d || 0), fDT: t => t ? 'T' : '—', ago: () => 'ago' };
  vm.createContext(ctx); vm.runInContext(code + ';this.out=liveSensors();this.state=liveState;this.weight=liveWeight;', ctx);
  return ctx;
}
const fresh = new Date().toISOString();

test('live sensor table shows what the device sent, a dash for what it did not, and no weight', () => {
  const { out } = sensorTable([
    { id: 1, name: 'A', imei: '350000000000014', status: 'online', valid: true, lat: 24, lon: 46, speedKmh: 0, fixTime: fresh, ignition: true, motion: false, power: 27.61, battery: 4.08, io9: 2965, sensorVoltage: 2.965, in1: true, sat: 12, attributes: { io9: 2965, io999: 7 } },
    { id: 2, name: 'B', status: 'online', valid: false, lat: 0, lon: 0, fixTime: fresh, power: null, battery: null, io9: null, ignition: null, attributes: {} }]);
  assert.match(out, /2965 mV/); assert.match(out, /2\.965 V/); assert.match(out, /27\.61 V/); assert.match(out, /4\.08 V/);
  assert.match(out, /io999/, 'unknown attributes are listed');
  assert.equal((out.match(/Calibration Required/g) || []).length, 2, 'no weight without a calibration');
  assert.doesNotMatch(out, /\bkg\b|\btons?\b/i);
  const rowB = out.slice(out.indexOf('<tr data-dev="2"'));
  assert.doesNotMatch(rowB.slice(0, rowB.indexOf('</tr>')), /\d+(\.\d+)? (V|mV)/, 'nothing is shown for readings device B did not send');
});

test('live state tells no data, offline, no GPS fix, moving and stopped apart', () => {
  const { state } = sensorTable([]);
  const u = d => ({ live: d, last: Date.parse(d.lastUpdate || d.fixTime) || 0, fixAt: Date.parse(d.fixTime) || 0, lat: d.lat ?? null, lon: d.lon ?? null });
  const old = new Date(Date.now() - 2 * 3600e3).toISOString();
  // Finding 40: a vehicle parked with a good last fix stays stopped, with the age of its last known position beside it.
  assert.equal(state(u({ status: 'online', lastUpdate: fresh, fixTime: old, valid: true, lat: 24, lon: 46 })), 'stopped', 'connected now, last GPS fix two hours ago is a parked vehicle');
  assert.equal(state(u({ status: 'online' })), 'nodata');
  assert.equal(state(u({ status: 'offline', fixTime: fresh, lat: 24, lon: 46 })), 'offline');
  assert.equal(state(u({ status: 'online', fixTime: new Date(Date.now() - 3600e3).toISOString(), lat: 24, lon: 46 })), 'offline', 'quiet for an hour');
  assert.equal(state(u({ status: 'online', fixTime: fresh, valid: false, lat: 24, lon: 46 })), 'stopped', 'no fix now but a known position: stopped, marked No GPS fix (finding 40)');
  assert.equal(state(u({ status: 'online', fixTime: fresh, valid: false, lat: 24, lon: 46, ignition: true })), 'nofix', 'no fix with ignition on may be moving, so the state is not known');
  assert.equal(state(u({ status: 'online', fixTime: fresh, valid: false, lat: 24, lon: 46, speedKmh: 50 })), 'stopped', 'speed from a record with no fix is not movement');
  assert.equal(state({ ...u({ status: 'online', fixTime: fresh, lat: 0, lon: 0 }), lat: null, lon: null }), 'nofix', 'no position known at all');
  assert.equal(state(u({ status: 'online', fixTime: fresh, valid: true, lat: 24, lon: 46, speedKmh: 40 })), 'moving');
  assert.equal(state(u({ status: 'online', fixTime: fresh, valid: true, lat: 24, lon: 46, speedKmh: 0, ignition: true })), 'stopped', 'ignition on is not movement');
});

test('live data: ignition is never guessed from speed, and fuel percent comes from fuelLevel', () => {
  assert.match(app, /u\.ign=d\.ignition==null\?null:!!d\.ignition;/);
  assert.match(app, /u\.fuel=d\.fuelLevel!=null\?d\.fuelLevel:null;/);
});

test('the weight column sits right after io9, and shows a weight only from a saved calibration', () => {
  const { out, weight } = sensorTable([{ id: 1, name: 'A', status: 'online', fixTime: fresh, io9: 2965, attributes: {} }]);
  const heads = [...out.matchAll(/<th>([^<]*)<\/th>/g)].map(m => m[1]);
  assert.equal(heads[heads.indexOf('Analog input 1 (io9)') + 1], 'Weight');
  for (const w of [undefined, { status: 'calibration_required' }, { status: 'unavailable' }]) assert.match(weight(w), /Calibration Required/);
  assert.match(weight({ status: 'no_reading' }), /No reading/);
  assert.match(weight({ status: 'out_of_range', netKg: 99999 }), /out of range/); assert.doesNotMatch(weight({ status: 'out_of_range', netKg: 99999 }), /\d+ t/);
  const ok = weight({ status: 'ok', netKg: 19650, grossKg: 34650, overload: true });
  assert.match(ok, /19\.65 t/); assert.match(ok, /Gross <bdi dir="ltr">34\.65 t/); assert.match(ok, /Overload/);
  assert.doesNotMatch(weight({ status: 'ok', netKg: 1000, grossKg: null, overload: false }), /Gross|Overload/);
});

test('live data: connection comes from lastUpdate and the GPS fix age from fixTime; a 0,0 fix never moves a vehicle (review finding 37)', () => {
  assert.match(app, /u\.last=Date\.parse\(d\.lastUpdate\|\|d\.fixTime\)\|\|0;u\.fixAt=Date\.parse\(d\.fixTime\)\|\|0;/);
  assert.match(app, /var fix=d\.valid!==false&&d\.lat!=null&&d\.lon!=null&&!\(d\.lat===0&&d\.lon===0\),there=d\.lat!=null&&d\.lon!=null&&!\(d\.lat===0&&d\.lon===0\);/);
  assert.match(app, /if\(fix\)\{u\.lat=d\.lat;u\.lon=d\.lon;u\.posAt=Date\.parse\(d\.fixTime\)\|\|0;u\.posRec=recAt\}else if\(there&&\(u\.lat==null\|\|recAt>\(u\.posRec\|\|0\)\)\)\{u\.lat=d\.lat;u\.lon=d\.lon;u\.posAt=0;u\.posRec=recAt\}/);
  assert.match(app, /var s=stOf\(u\),ty=TYPES/, 'the vehicle panel shows the same state as the sensor screen');
  assert.match(app, /list\.map\(function\(u\)\{var s=stOf\(u\);/, 'so does the vehicle list');
});

test('the vehicle panel calls it ignition, never the engine running (review finding 38)', () => {
  assert.doesNotMatch(app, /T\('يعمل','On'\)/);
  assert.match(app, /\[T\('الإشعال','Ignition'\),u\.ign==null\?'—':\(u\.ign\?T\('مفعّل','On'\):T\('مطفأ','Off'\)\)\]/);
});

test('live fuel shows only what the devices sent: no consumption, tank size or litres worked out from a vehicle type (review finding 35)', () => {
  const at = app.indexOf('function rFuel(){'), f = app.slice(at, app.indexOf('function rMaint(', at));
  assert.match(f, /if\(!demoF\)return \{u:u,used:null,per:null,lvl:u\.fuel,lit:u\.fuelL!=null\?u\.fuelL:null,cap:null\};/);
  assert.match(f, /r\.cap==null\?'—':num\(r\.cap\)/);
  assert.match(f, /demoF\?num\(tot\)/);
});

// Small pieces of app.html run on their own, the way sensorTable does it.
const fnOf = name => { const at = app.indexOf('function ' + name + '('); assert.ok(at > 0, name); return app.slice(at, app.indexOf('\n', at)); };

test('a vehicle with no GPS fix keeps a place on the map, and a fix coming back in the same yard raises no geofence entry (review finding 39)', () => {
  const ctx = { R: { offline: { v: 30 }, geo: { on: true } }, Date, Math, events: [], addEv: (u, k) => ctx.events.push(k) };
  vm.createContext(ctx);
  vm.runInContext(['rad', 'hav', 'inPoly', 'inGeo', 'gpsLost', 'st', 'geoCheck'].map(fnOf).join('\n') +
    ';this.geoCheck=geoCheck;', ctx);
  const yard = { id: 'y', name: 'Yard', kind: 'c', lat: 24.7, lon: 46.7, r: 500, ain: true, aout: true };
  ctx.geos = [yard];
  const now = new Date().toISOString(), u = { last: Date.now(), speed: 0, ign: false, dead: false, inG: {}, lat: 24.7001, lon: 46.7001, posAt: 0,
    live: { status: 'online', fixTime: now, valid: false, lat: 24.7001, lon: 46.7001 } };
  ctx.units = [u];
  ctx.geoCheck();
  assert.equal(u.inG.y, true, 'the last known position only sets where the vehicle started');
  assert.deepEqual(ctx.events, []);
  u.live = { ...u.live, valid: true };
  ctx.geoCheck(); ctx.geoCheck();
  assert.deepEqual(ctx.events, [], 'the fix came back inside the yard: no entry');
  assert.equal(u.inG.y, true);
  assert.match(app, /T\('آخر موقع معروف','Last known location'\)/);
});

test('a page opened while the vehicle had no fix still sees it leave the yard, and no event comes from a position without a fix (review finding 58)', () => {
  const ctx = { R: { offline: { v: 30 }, geo: { on: true } }, Date, Math, events: [], addEv: (u, k) => ctx.events.push(k) };
  vm.createContext(ctx);
  vm.runInContext(['rad', 'hav', 'inPoly', 'inGeo', 'gpsLost', 'st', 'geoCheck'].map(fnOf).join('\n') + ';this.geoCheck=geoCheck;', ctx);
  ctx.geos = [{ id: 'y', name: 'Yard', kind: 'c', lat: 24.7, lon: 46.7, r: 500, ain: true, aout: true }];
  const now = new Date().toISOString(), u = { last: Date.now(), speed: 0, ign: false, dead: false, inG: {}, lat: 24.7001, lon: 46.7001, posAt: 0,
    live: { status: 'online', fixTime: now, valid: false } };
  ctx.units = [u];
  ctx.geoCheck();
  u.lat = 24.8; u.lon = 46.8; ctx.geoCheck();
  assert.deepEqual(ctx.events, [], 'no exit from a position the device sent without a fix');
  u.live = { ...u.live, valid: true, lat: 24.8, lon: 46.8 }; ctx.geoCheck();
  assert.deepEqual(ctx.events, ['geoOut'], 'the first fix outside the yard raises the exit');
  assert.match(app, /var recAt=Date\.parse\(d\.fixTime\|\|d\.lastUpdate\)\|\|0;/, 'a newer record without a fix moves the last known position');
});

test('No GPS fix is a mark beside the state with its own count and filter, not a state that hides the vehicle (review finding 40)', () => {
  const ctx = { R: { offline: { v: 30 } }, Date, S: { q: '', group: 'all', filter: 'nofix' }, DN: () => '' };
  vm.createContext(ctx);
  vm.runInContext(['gpsLost', 'st', 'counts', 'filtered'].map(fnOf).join('\n') + ';this.counts=counts;this.filtered=filtered;', ctx);
  const now = new Date().toISOString(), mk = (name, live, extra) => ({ name, last: Date.now(), speed: 0, ign: false, dead: live.status === 'offline', lat: 24, lon: 46, live: { status: 'online', fixTime: now, lat: 24, lon: 46, ...live }, ...extra });
  ctx.units = [mk('parked', { valid: false }), mk('fine', { valid: true }), mk('moving', { valid: true }, { speed: 40 }), mk('gone', { valid: false, status: 'offline' })];
  const c = ctx.counts();
  assert.deepEqual({ ...c }, { moving: 1, idle: 0, stopped: 2, offline: 1, nofix: 1 }, 'the parked one stays stopped and is also counted under No GPS fix; an offline one is offline');
  assert.deepEqual(ctx.filtered().map(u => u.name), ['parked']);
  assert.match(app, /\.concat\(S\.source==='live'\?\['nofix'\]:\[\]\)/, 'the filter chip shows in live mode');
});

test('simulated work orders and geofences never show in live mode, and only the exact samples are cleared from older browsers (review finding 52)', () => {
  const block = app.slice(app.indexOf('var DEF_GEO=['), app.indexOf("var plans=arr(ls(MK('dtp-plans')))"));
  const run = (source, saved) => {
    const store = new Map(Object.entries(saved).map(([k, v]) => [k, JSON.stringify(v)]));
    const ctx = { S: { source }, JSON, localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) } };
    vm.createContext(ctx);
    vm.runInContext(fnOf('ls') + '\n' + block + ";this.geos=geos;this.WOK=WOK;", ctx);
    return { ctx, store: Object.fromEntries([...store].map(([k, v]) => [k, JSON.parse(v)])) };
  };
  const sample = [
    { id: 'WO-1001', unit: 'u3', title: 'تغيير فحمات الفرامل الأمامية', pr: 'high', status: 'open', created: 1, cost: 850 },
    { id: 'WO-1002', unit: 'u9', title: 'فحص التكييف', pr: 'med', status: 'done', created: 2, cost: 300 },
    { id: 'WO-1003', unit: 'u19', title: 'تسريب هيدروليك في الذراع', pr: 'high', status: 'open', created: 3, cost: 2200 },
    { id: 'WO-1004', unit: 'u5', title: 'تغيير زيت وفلاتر', pr: 'low', status: 'done', created: 4, cost: 650 }];
  const mine = { id: 'WO-1005', unit: 'L1', title: 'Real job', pr: 'med', status: 'open', created: 5, cost: 120 };
  const lookalike = { ...sample[0], cost: 900 };
  const dammam = { id: 'g1', name: 'مستودع الدمام', kind: 'c', lat: 26.392, lon: 50.08, r: 1500, ain: true, aout: true };
  const myYard = { id: 'g9', name: 'Yard', kind: 'c', lat: 24, lon: 46, r: 300, ain: true, aout: true };
  const moved = { ...dammam, r: 900 };
  const { ctx, store } = run('live', { 'dtp-wo': [...sample, mine, lookalike], 'dtp-geo': [dammam, myYard, moved] });
  assert.deepEqual(store['dtp-wo'].map(w => w.id + ':' + w.cost), ['WO-1005:120', 'WO-1001:900'], 'the four samples go; a real order and a changed one stay');
  assert.deepEqual(store['dtp-geo'].map(g => g.id + ':' + g.r), ['g9:300', 'g1:900']);
  assert.equal(ctx.WOK(), 'dtp-wo'); assert.deepEqual(ctx.geos.map(g => g.id), ['g9', 'g1']);
  const fresh = run('live', {});
  assert.equal(fresh.ctx.geos.length, 0, 'live mode starts with no geofences of its own');
  const onlySamples = run('live', { 'dtp-wo': sample });
  assert.equal('dtp-wo' in onlySamples.store, false);
  const demo = run('demo', { 'dtp-wo': [mine] });
  assert.equal(demo.ctx.WOK(), 'dtp-demo-wo'); assert.equal(demo.ctx.geos.length, 5, 'the simulation has its sample geofences');
  assert.deepEqual(demo.store['dtp-wo'], [mine], 'the simulation never touches the real list');
  assert.match(app, /S\.source=s;saveSet\(\);wos=arr\(ls\(WOK\(\)\)\)\|\|\[\];geos=loadGeo\(\);/, 'switching source reloads both lists');
  assert.match(app, /;S\.filter='all';S\.sel=null;/, 'and the list filter goes back to All (review finding 57)');
  assert.doesNotMatch(app, /ls\('dtp-wo',/, 'nothing writes work orders to the real key directly');
});

test("the simulation's bills, rentals, plans, inspections, trips and integrations never show in live mode (review finding 55)", () => {
  const block = app.slice(app.indexOf('var DEF_GEO=['), app.indexOf("var plans=arr(ls(MK('dtp-plans')))"));
  const custAt = app.indexOf('var CUST=['), cust = app.slice(custAt, app.indexOf('\n', custAt));
  const billAt = app.indexOf("// Older versions generated the simulation's six customers"), bill = app.slice(billAt, app.indexOf("var BL=rec(ls(MK('dtp-bill')),['cust','inv']);", billAt));
  const run = (source, saved) => {
    const store = new Map(Object.entries(saved).map(([k, v]) => [k, JSON.stringify(v)]));
    const ctx = { S: { source }, JSON, localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) } };
    vm.createContext(ctx);
    vm.runInContext(fnOf('ls') + '\n' + fnOf('arr') + '\n' + fnOf('rec') + '\n' + block + '\n' + cust + '\n' + bill + ';this.MK=MK;', ctx);
    return { ctx, store: Object.fromEntries([...store].map(([k, v]) => [k, JSON.parse(v)])) };
  };
  const ctxCust = {}; vm.createContext(ctxCust); vm.runInContext(cust + ';this.CUST=CUST;', ctxCust);
  const genCust = ctxCust.CUST.slice(0, 6).map((c, i) => ({ id: 'C-' + (301 + i), ar: c[0], en: c[1], plan: 'ess', units: 9 }));
  const realCust = { id: 'C-401', ar: 'عميل', en: 'Real customer', plan: 'pro', units: 3 };
  const saved = {
    'dtp-bill': { cust: [...genCust, realCust], inv: [{ no: 'INV-1', cust: 'C-301', tot: 100 }, { no: 'INV-2', cust: 'C-401', tot: 50 }] },
    'dtp-rent': { list: [{ id: 'RA-7001', unit: 'u4' }, { id: 'RA-7007', unit: 'L2' }] },
    'dtp-trips': { day: '2026-12-24', list: [{ id: 'TR-5101', unit: 'u1' }] },
    'dtp-plans': [{ id: 'p1001', unit: 'u1' }, { id: 'p9', unit: 'L1' }],
    'dtp-svc': [{ unit: 'u2' }], 'dtp-insp': [{ unit: 'u3' }, { unit: 'L1' }] };
  const { ctx, store } = run('live', saved);
  assert.deepEqual(store['dtp-bill'], { cust: [realCust], inv: [{ no: 'INV-2', cust: 'C-401', tot: 50 }] }, 'only the six generated customers and their invoices go');
  assert.deepEqual(store['dtp-rent'].list.map(c => c.id), ['RA-7007']);
  assert.equal('dtp-trips' in store, false); assert.equal('dtp-svc' in store, false);
  assert.deepEqual(store['dtp-plans'].map(p => p.id), ['p9']); assert.deepEqual(store['dtp-insp'], [{ unit: 'L1' }]);
  assert.equal(ctx.MK('dtp-bill'), 'dtp-bill');
  const demo = run('demo', {});
  assert.equal(demo.ctx.MK('dtp-bill'), 'dtp-demo-bill'); assert.equal(demo.ctx.MK('dtp-int'), 'dtp-demo-int');
  const rest = app.slice(0, billAt) + app.slice(app.indexOf("var BL=rec(ls(MK('dtp-bill')),['cust','inv']);", billAt));
  for (const k of ['plans', 'svc', 'insp', 'rent', 'bill', 'int', 'trips'])
    assert.doesNotMatch(rest, new RegExp("ls\\('dtp-" + k + "',"), 'outside the one-time clean-up, nothing writes ' + k + ' to the live key directly');
  assert.match(app, /function genRent\(\)\{if\(RT&&RT\.list\)return;if\(S\.source!=='demo'\)\{RT=\{list:\[\]\};return\}/, 'no generated rentals in live mode');
  assert.match(app, /function genBill\(\)\{if\(BL&&BL\.cust\)return;if\(S\.source!=='demo'\)\{BL=\{cust:\[\],inv:\[\]\};return\}/, 'no generated customers in live mode');
  assert.match(app, /plans=arr\(ls\(MK\('dtp-plans'\)\)\);svcLog=arr\(ls\(MK\('dtp-svc'\)\)\)\|\|\[\];INSP=arr\(ls\(MK\('dtp-insp'\)\)\)\|\|\[\];TR=rec\(ls\(MK\('dtp-trips'\)\),\['list'\]\);RT=rec\(ls\(MK\('dtp-rent'\)\),\['list'\]\);BL=rec\(ls\(MK\('dtp-bill'\)\),\['cust','inv'\]\);IN=loadIN\(\);DOCX=rec\(ls\(MK\('dtp-docs'\)\)\)\|\|\{\};/, 'switching source reloads each list from its own key');
});

const lineAt = (marker, from = 0) => { const at = app.indexOf(marker, from); assert.ok(at >= 0, marker); return app.slice(at, app.indexOf('\n', at)); };

test('a saved value of the wrong shape is read as empty, so no single key stops the page opening (review finding 61)', () => {
  const ctx = { MK: k => k, ls: k => ctx.saved[k] ?? null, saved: {} };
  vm.createContext(ctx);
  vm.runInContext([fnOf('arr'), fnOf('rec'), fnOf('loadIN')].join('\n') + ';this.arr=arr;this.rec=rec;this.loadIN=loadIN;', ctx);
  assert.equal(ctx.arr('x'), null); assert.equal(ctx.arr({ a: 1 }), null);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.arr([{ id: 1 }, null, 'x', 3]))), [{ id: 1 }], 'only objects are kept from a list');
  assert.equal(ctx.rec([1, 2], ['list']), null); assert.equal(ctx.rec('x'), null);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.rec({ cust: 'x', inv: [{ no: 1 }, 5] }, ['cust', 'inv']))), { cust: [], inv: [{ no: 1 }] });
  for (const bad of ['x', 7, [1], { keys: 'x', hooks: null, con: [] }]) {
    ctx.saved = { 'dtp-int': bad };
    const v = ctx.loadIN();
    assert.ok(Array.isArray(v.keys) && Array.isArray(v.hooks) && v.con && !Array.isArray(v.con), JSON.stringify(bad));
  }
  for (const [name, marker] of [['plans', "var plans=arr(ls(MK('dtp-plans'))),wos=arr(ls(WOK()))||[],svcLog=arr(ls(MK('dtp-svc')))||[];"],
    ['assets', "var AS=rec(ls('dtp-assets'),['add'])||"], ['fx', "var FX=rec(ls('dtp-fx'))||{}"], ['insp', "var INSP=arr(ls(MK('dtp-insp')))||[];"],
    ['trips', "var TR=rec(ls(MK('dtp-trips')),['list']);"], ['rent', "var RT=rec(ls(MK('dtp-rent')),['list']);"], ['bill', "var BL=rec(ls(MK('dtp-bill')),['cust','inv']);"],
    ['docs', "var DOCX=rec(ls(MK('dtp-docs')))||{};"]])
    assert.ok(app.includes(marker), name + ' is checked for its shape when it loads');
  const billAt = app.indexOf("(function(){try{var v=ls('dtp-bill');");
  assert.ok(billAt > 0, 'the one-time bill clean-up runs inside try');
});

test('an old sample rental contract on a real device goes, and a real one with the same number stays (review finding 60)', () => {
  const store = new Map();
  const ctx = { JSON, localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) } };
  vm.createContext(ctx);
  vm.runInContext([fnOf('ls'), fnOf('dropSampleObj'), lineAt('var RENT_NAMES='), fnOf('isSampleRent'), lineAt("try{dropSampleObj('dtp-rent','list',isSampleRent)")].join('\n'), ctx);
  const saved = { list: [
    { id: 'RA-7001', unit: '1', cust: 'عبدالرحمن السالم', rate: 160 },
    { id: 'RA-7004', unit: '2', cust: 'Modern Construction Co.', rate: 220 },
    { id: 'RA-7002', unit: '1', cust: 'Abdulrahman Alsalem', rate: 160 },
    { id: 'RA-7003', unit: '2', cust: 'Real Customer', rate: 160 },
    { id: 'RA-7005', unit: '1', cust: 'هند العتيبي', rate: 300 }] };
  store.set('dtp-rent', JSON.stringify(saved));
  vm.runInContext([fnOf('ls'), fnOf('dropSampleObj'), lineAt('var RENT_NAMES='), fnOf('isSampleRent'), lineAt("try{dropSampleObj('dtp-rent','list',isSampleRent)")].join('\n'), ctx);
  assert.deepEqual(JSON.parse(store.get('dtp-rent')).list.map(c => c.id), ['RA-7002', 'RA-7003', 'RA-7005'],
    'a sample number with its own sample name and rate goes; a name on another number, another name or another rate stays');
  assert.match(fnOf('genRent'), /names=RENT_NAMES/, 'the simulation still uses the same six names');
});

test('resetting the simulation clears only the simulation, never live work (review finding 62)', () => {
  const line = lineAt("var rs=$('#sReset');");
  const keys = [...line.match(/\[('dtp-[^\]]+)\]\.forEach/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  assert.ok(keys.length >= 9);
  for (const k of keys) assert.match(k, /^dtp-demo-/, k + ' belongs to the simulation');
  for (const k of ['geo', 'plans', 'wo', 'svc', 'insp', 'rent', 'bill', 'trips', 'int']) assert.ok(keys.includes('dtp-demo-' + k), k);
  assert.match(line, /Live data is not touched/);
});

test('the compliance and Wasl screen invents no link state or document date for a real vehicle (review finding 59)', () => {
  const code = ['rng', 'hash', 'ymd', 'dayStart', 'docDate', 'docState', 'docOk', 'docChip', 'waslState'].map(fnOf).join('\n');
  const make = (source, DOCX = {}) => { const ctx = { S: { source }, DOCX, TYPES: { truck: {} }, T: (a, b) => b, Date, Math, String, Number, st: () => 'online' };
    vm.createContext(ctx); vm.runInContext(code + ';this.f={docDate,docState,docOk,docChip,waslState,dayStart};', ctx); return ctx.f; };
  const u = { id: '1', type: 'truck' };
  const live = make('live');
  for (const k of ['op', 'ins', 'mvpi']) assert.equal(live.docDate(u, k), null, k);
  assert.equal(live.waslState(u), 'none'); assert.equal(live.docState(null), 'none'); assert.equal(live.docOk(null), null);
  assert.match(live.docChip(null), /—/);
  const t = live.dayStart('2027-03-01');
  assert.equal(make('live', { '1|op': t }).docDate(u, 'op'), t, 'a date a person entered shows');
  const demo = make('demo');
  assert.equal(typeof demo.docDate(u, 'op'), 'number'); assert.notEqual(demo.waslState(u), 'none', 'the simulation keeps its samples');
  const w = fnOf('rWasl') + app.slice(app.indexOf('function rWasl('), app.indexOf('function waslCheck('));
  assert.match(w, /kpi\('wasl',!live&&req\.length\?/, 'no link rate in live mode');
  assert.match(w, /r\.dd\[d\[0\]\]==null\?'':ymd\(r\.dd\[d\[0\]\]\)/, 'the CSV leaves a missing date empty');
  assert.match(w, /else delete DOCX\[u\.id\+'\|'\+d\[0\]\]/, 'an empty date can be saved and removes it');
  assert.doesNotMatch(w, /أكمل جميع التواريخ/);
  const chk = fnOf('waslCheck');
  assert.match(chk, /S\.source!=='demo'\?\(u\.live&&u\.live\.weight/, 'in live mode the weight item comes from the live reading');
  assert.match(chk, /ok=ck\.filter\(function\(c\)\{return c\[1\]===true\}\)/, 'an unknown item never counts as passed');
});

test('the sensor screen shows when the device last reported, not when it last had a GPS fix', () => {
  assert.ok(app.includes("fDT(Date.parse(d.lastUpdate||d.fixTime)||0)"));
  assert.ok(!app.includes("fDT(Date.parse(d.fixTime||d.lastUpdate)||0)"));
});
