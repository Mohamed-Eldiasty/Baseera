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
  assert.match(app, /if\(fix\)\{u\.lat=d\.lat;u\.lon=d\.lon;u\.posAt=Date\.parse\(d\.fixTime\)\|\|0\}else if\(u\.lat==null&&there\)\{u\.lat=d\.lat;u\.lon=d\.lon;u\.posAt=0\}/);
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

// The sign-in block of app.html run on its own, with fetch, the key route and the page around it stubbed.
function signInBlock({ key = '', keymode = null, owner = null } = {}) {
  const code = app.slice(app.indexOf('/* One sign-in.'), app.indexOf('function mergeLive('));
  const store = new Map(Object.entries({ 'dtp-keymode': keymode, 'dtp-owner': owner, 'dtp-key': key || null }).filter(([, v]) => v != null));
  const calls = { fetch: [], keyApi: 0, merged: [], reloads: 0, went: [] };
  let next = [];
  const ctx = {
    S: { source: 'live', key, view: 'map' }, PAGE_OWNER: owner, Date, JSON, Promise, Error, String, Number, isFinite, encodeURIComponent,
    ss: (k, v) => { if (v === undefined) return store.get(k) ?? null; if (v === null) store.delete(k); else store.set(k, v); },
    T: (a, b) => b, go: v => calls.went.push(v), units: [], byId: {}, events: [],
    clearMap() {}, refreshAll() {}, badgeSrc() {}, rSettings() {}, geoCheck() {},
    location: { reload: () => { calls.reloads++; } },
    mergeLive: list => { calls.merged.push(list.map(d => d.name)); ctx.units = list.map(d => ({ id: 'L' + d.id })); },
    api: () => { calls.keyApi++; return Promise.resolve({ units: [{ id: 9, name: 'EVERY-COMPANY' }] }); },
    fetch: (url, opt) => { calls.fetch.push(url + ' ' + ((opt && opt.method) || 'GET')); const f = next.shift(); return f ? f(url, opt) : Promise.reject(new TypeError('Failed to fetch')); },
  };
  vm.createContext(ctx);
  vm.runInContext(code + ';this.liveRefresh=liveRefresh;this.signIn=signIn;this.signOut=signOut;this.newGen=newGen;this.vehRoute=vehRoute;', ctx);
  const reply = (status, body) => () => Promise.resolve({ status, ok: status >= 200 && status < 300, json: () => Promise.resolve(body) });
  return { ctx, calls, store, queue: f => next.push(f), reply };
}
const alpha = { account: { id: 2 }, vehicles: [{ id: 1, name: 'ALPHA-1', connection: 'online' }] };

test('a signed-in account never falls back to the staff key: not on a dropped request, not when its session ends (review finding 47)', async () => {
  const t = signInBlock({ key: 'staff-key', owner: 'u2' });
  t.queue(t.reply(200, alpha));
  await t.ctx.liveRefresh();
  assert.deepEqual(t.calls.merged, [['ALPHA-1']]);
  await t.ctx.liveRefresh();   // the network drops this one
  assert.equal(t.calls.keyApi, 0, 'the key is not used');
  assert.equal(t.ctx.units.length, 1, 'the last readings of this account stay on screen');
  assert.match(t.ctx.S.connMsg, /Server unreachable/);
  t.queue(t.reply(401, {}));
  await t.ctx.liveRefresh();   // the session ended on the server
  assert.equal(t.calls.keyApi, 0, 'still not the key');
  assert.equal(t.ctx.units.length, 0, 'the vehicles are cleared');
  assert.equal(t.calls.reloads, 1, 'the page reloads under nobody, so nothing of the account stays in memory');
  assert.equal(t.store.get('dtp-owner'), 'none');
  const k = signInBlock({ key: 'staff-key', keymode: '1', owner: 'staff' });
  await k.ctx.liveRefresh();
  assert.equal(k.calls.keyApi, 1, 'the key is used once staff chose it');
  assert.deepEqual(k.calls.fetch, [], 'and then the account route is not asked');
});

test('signing in clears the staff key from the tab and never keeps the password', async () => {
  const t = signInBlock({ key: 'staff-key', keymode: '1', owner: 'staff' });
  t.queue(t.reply(200, { id: 3, name: 'B', email: 'b@sample.test' }));
  await t.ctx.signIn('b@sample.test', 'pw-sample');
  assert.equal(t.ctx.S.key, ''); assert.equal(t.store.has('dtp-key'), false); assert.equal(t.store.has('dtp-keymode'), false);
  assert.equal([...t.store.values()].some(v => String(v).includes('pw-sample')), false, 'the password is never kept');
  assert.doesNotMatch(app.slice(app.indexOf('function signIn('), app.indexOf('function signOut(')), /localStorage|sessionStorage|ss\([^)]*password/);
});

test('a late reply for the previous account, or for live mode after switching to the simulation, is thrown away (review findings 48 and 56)', async () => {
  const t = signInBlock({ owner: 'u2' });
  let release; t.queue(() => new Promise(r => { release = r; }));
  const pending = t.ctx.liveRefresh();
  t.ctx.newGen();   // someone signs out or in while Alpha's reply is on its way
  release({ status: 200, ok: true, json: () => Promise.resolve(alpha) });
  await pending;
  assert.deepEqual(t.calls.merged, [], "Alpha's vehicles never reach the next account");
  const k = signInBlock({ key: 'staff-key', keymode: '1', owner: 'staff' });
  let done; k.ctx.api = () => new Promise(r => { done = r; });
  const p2 = k.ctx.liveRefresh(); k.ctx.newGen(); done({ units: [{ id: 9, name: 'EVERY-COMPANY' }] }); await p2;
  assert.deepEqual(k.calls.merged, [], 'the same for a late reply on the staff key');
  const d = signInBlock({ owner: 'u2' });
  let back; d.queue(() => new Promise(r => { back = r; }));
  const p3 = d.ctx.liveRefresh(); d.ctx.S.source = 'demo';   // back to the simulation before the reply lands
  back({ status: 200, ok: true, json: () => Promise.resolve(alpha) }); await p3;
  assert.deepEqual(d.calls.merged, [], 'a late live reply never lands in the simulation (review finding 56)');
  assert.match(app, /S\.source=s;saveSet\(\);newGen\(\);/, 'switching source starts a new generation');
});

test('another account signing in from a second tab reloads this tab under that account (review finding 53)', async () => {
  const t = signInBlock({ owner: 'u2' });
  t.queue(t.reply(200, { account: { id: 3 }, vehicles: [{ id: 5, name: 'BRAVO-1' }] }));
  await t.ctx.liveRefresh();
  assert.equal(t.calls.reloads, 1); assert.deepEqual(t.calls.merged, [], 'nothing of the other account is shown under this one');
  assert.equal(t.store.get('dtp-owner'), 'u3');
  const n = signInBlock({ owner: 'u2' });
  n.queue(n.reply(200, { vehicles: [{ id: 5, name: 'X' }] }));
  await n.ctx.liveRefresh();
  assert.deepEqual(n.calls.merged, [], 'a reply that does not say whose it is is not shown');
});

test('a signed-in account reads a route from api/vehicles, and the live screen does not jump to Settings (review findings 50 and 51)', async () => {
  const t = signInBlock({ owner: 'u2' });
  t.queue(t.reply(200, { points: [['2026-12-24T08:00:00Z', 24.7, 46.7, 40, 90, true]] }));
  const r = await t.ctx.vehRoute(7, Date.parse('2026-12-24T00:00:00Z'), Date.parse('2026-12-25T00:00:00Z'));
  assert.equal(t.calls.fetch[0], 'api/vehicles?id=7&from=2026-12-24T00%3A00%3A00.000Z&to=2026-12-25T00%3A00%3A00.000Z GET');
  assert.deepEqual(JSON.parse(JSON.stringify(r)), [{ t: Date.parse('2026-12-24T08:00:00Z'), lat: 24.7, lon: 46.7, spd: 40, ign: true }], 'the same shape the replay reads from the staff route');
  assert.match(app, /S\.via==='session'\?vehRoute\(u\.devId,/);
  assert.match(app, /window\.DTP=\{setSource:function\(s\)\{setSource\(s==='live'\?'live':'demo'\)\},/);
  const none = signInBlock({ owner: 'none' });
  none.queue(none.reply(401, {}));
  await none.ctx.liveRefresh();
  assert.deepEqual(none.calls.went, ['settings'], 'Settings opens only when nobody is signed in and the server said so');
});

test('work saved in this browser belongs to the account reading it; the staff key keeps what was saved before accounts (review finding 49)', () => {
  const run = (owner, source = 'live') => { const ctx = { S: { source }, PAGE_OWNER: owner }; vm.createContext(ctx); vm.runInContext(fnOf('lsKey') + ';this.k=lsKey;', ctx); return ctx.k; };
  assert.equal(run('u2')('dtp-wo'), 'dtp-wo@u2'); assert.equal(run('u3')('dtp-insp'), 'dtp-insp@u3');
  assert.equal(run('staff')('dtp-wo'), 'dtp-wo', 'the key reads the work saved before accounts existed, so none of it is lost');
  assert.equal(run(null)('dtp-geo'), 'dtp-geo@none', 'nobody signed in reads nothing of anyone');
  assert.equal(run('u2')('dtp-set'), 'dtp-set'); assert.equal(run('u2')('dt-lang'), 'dt-lang');
  assert.equal(run('u2', 'demo')('dtp-demo-wo'), 'dtp-demo-wo');
  for (const f of ['ls', 'lsRaw']) assert.match(fnOf(f), /k=lsKey\(k\)/, f + ' goes through lsKey');
  assert.match(app, /function dropLive\(\)\{units=\[\];byId=\{\};events=\[\];/, 'alerts go with the vehicles');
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
  assert.equal(u.inG.y, undefined, 'no geofence state is taken from a position without a fix');
  u.live = { ...u.live, valid: true };
  ctx.geoCheck(); ctx.geoCheck();
  assert.deepEqual(ctx.events, [], 'the fix came back inside the yard: no entry');
  assert.equal(u.inG.y, true);
  assert.match(app, /else if\(u\.lat==null&&there\)\{u\.lat=d\.lat;u\.lon=d\.lon;u\.posAt=0\}/, 'the first record without a fix still places the vehicle, never at 0,0');
  assert.match(app, /T\('آخر موقع معروف','Last known location'\)/);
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
  const block = app.slice(app.indexOf('var DEF_GEO=['), app.indexOf("var plans=ls('dtp-plans')"));
  const run = (source, saved) => {
    const store = new Map(Object.entries(saved).map(([k, v]) => [k, JSON.stringify(v)]));
    const ctx = { S: { source }, PAGE_OWNER: 'staff', JSON, localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) } };
    vm.createContext(ctx);
    vm.runInContext(fnOf('lsKey') + '\n' + fnOf('ls') + '\n' + block + ";this.geos=geos;this.WOK=WOK;", ctx);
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
  assert.match(app, /S\.source=s;saveSet\(\);newGen\(\);wos=ls\(WOK\(\)\)\|\|\[\];geos=loadGeo\(\);/, 'switching source reloads both lists');
  assert.doesNotMatch(app, /ls\('dtp-wo',/, 'nothing writes work orders to the real key directly');
});
