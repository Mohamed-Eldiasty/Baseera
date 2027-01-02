// The modern platform lives in its own page (app.html), which the site's platform tab loads in a frame.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { check } from '../scripts/check-syntax.mjs';

const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
// The engine module (Dec 31) that liveState and st use to tell idling from stopped, with what it needs stubbed.
const ENG_MOD = app.slice(app.indexOf('var ENG_SRCS='), app.indexOf('/* ---------- Sensors ---------- */'));
const engStubs = ctx => Object.assign(ctx, { GEN: 1, ls: () => null, byId: ctx.byId || {}, cuvHas: () => true, setTimeout: () => 1 });

test('the site loads the modern platform from app.html, not from a copy kept inside index.html', () => {
  assert.equal(index.includes('id="dtp-src"'), false);
  assert.match(index, /fr\.src="\/app\.html"/);
  assert.match(app, /window\.DTP=\{source:function\(\)\{return S\.source\},setSource:/, 'the frame still offers the calls the site makes (source, theme, language, view)');
  assert.match(app, /var API='api\/fleet'/, 'live data still comes from /api/fleet, relative to the site root');
});

test('every script in the site parses (the same check CI runs)', async () => {
  assert.deepEqual(await check(), []);
});

// The live sensor table, run on its own with the platform's small helpers stubbed (English labels).
import vm from 'node:vm';
function sensorTable(devices) {
  const fn = name => { const at = app.indexOf('function ' + name + '('); return app.slice(at, app.indexOf('\n', at)); };
  const code = ['gpsLost', 'posAge', 'gpsMark', 'stOf', 'st', 'kpi'].map(fn).join('\n') + '\n' + app.slice(app.indexOf('/* Live device readings'), app.indexOf('function rSens(){'));
  const units = devices.map(d => ({ name: d.name, live: d, last: Date.parse(d.lastUpdate || d.fixTime) || 0, fixAt: Date.parse(d.fixTime) || 0, lat: d.lat ?? null, lon: d.lon ?? null, speed: d.speedKmh || 0, ign: d.ignition, dead: d.status !== 'online' }));
  const ctx = { units, S: { via: devices.via }, R: { offline: { v: 30 } }, T: (a, b) => b, Date, JSON, Object, String, isFinite, Number,
    esc: s => String(s ?? '').replace(/[<>&"]/g, ''), num: (v, d) => v == null ? '—' : Number(v).toFixed(d || 0), fDT: t => t ? 'T' : '—', ago: () => 'ago', ic: () => '' };
  engStubs(ctx); vm.createContext(ctx); vm.runInContext(code + '\n' + ENG_MOD + ';this.out=liveSensors();this.state=liveState;this.weight=liveWeight;this.calNum=calNum;this.calCheck=calCheck;this.calPrecision=calPrecision;', ctx);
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
  // Dec 31: a standing vehicle whose key signal is not known is Standing, never given a made-up Idle or Stopped.
  const key = d => u({ ...d, engine: { source: 'ignition' } });
  assert.equal(state(u({ status: 'online', lastUpdate: fresh, fixTime: old, valid: true, lat: 24, lon: 46 })), 'standing', 'connected now, last GPS fix two hours ago is a parked vehicle, engine not known');
  assert.equal(state(key({ status: 'online', lastUpdate: fresh, fixTime: old, valid: true, lat: 24, lon: 46, ignition: false })), 'stopped', 'its key known off: Stopped');
  assert.equal(state(u({ status: 'online' })), 'nodata');
  assert.equal(state(u({ status: 'offline', fixTime: fresh, lat: 24, lon: 46 })), 'offline');
  assert.equal(state(u({ status: 'online', fixTime: new Date(Date.now() - 3600e3).toISOString(), lat: 24, lon: 46 })), 'offline', 'quiet for an hour');
  assert.equal(state(key({ status: 'online', fixTime: fresh, valid: false, lat: 24, lon: 46, ignition: false })), 'stopped', 'no fix now but a known position: stopped, marked No GPS fix (finding 40)');
  assert.equal(state(key({ status: 'online', fixTime: fresh, valid: false, lat: 24, lon: 46, ignition: true })), 'nofix', 'no fix with the key on may be moving, so the state is not known');
  assert.equal(state(u({ status: 'online', fixTime: fresh, valid: false, lat: 24, lon: 46, ignition: true })), 'standing', 'an ignition reading not known to follow the key says nothing');
  assert.equal(state(key({ status: 'online', fixTime: fresh, valid: false, lat: 24, lon: 46, speedKmh: 50, ignition: false })), 'stopped', 'speed from a record with no fix is not movement');
  assert.equal(state({ ...u({ status: 'online', fixTime: fresh, lat: 0, lon: 0 }), lat: null, lon: null }), 'nofix', 'no position known at all');
  assert.equal(state(u({ status: 'online', fixTime: fresh, valid: true, lat: 24, lon: 46, speedKmh: 40 })), 'moving');
  assert.equal(state(u({ status: 'online', fixTime: fresh, valid: true, lat: 24, lon: 46, speedKmh: 0, ignition: true })), 'standing', 'ignition on is not movement, nor a running engine');
  assert.equal(state(key({ status: 'online', fixTime: fresh, valid: true, lat: 24, lon: 46, speedKmh: 0, ignition: true, power: 28.3 })), 'idle', 'the key on and the alternator charging: Idle');
  assert.equal(state(key({ status: 'online', fixTime: fresh, valid: true, lat: 24, lon: 46, speedKmh: 0, ignition: true, power: 25.8 })), 'keyon', 'the key on below the running line: Key on, engine off');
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
  assert.deepEqual(JSON.parse(JSON.stringify(r)), [{ t: Date.parse('2026-12-24T08:00:00Z'), lat: 24.7, lon: 46.7, spd: 40, ign: true, in1: null, v: null }], 'the same shape the replay reads from the staff route');
  assert.match(app, /S\.via==='session'\?vehRoute\(u\.devId,/);
  assert.match(app, /window\.DTP=\{source:function\(\)\{return S\.source\},setSource:function\(s\)\{setSource\(s==='live'\?'live':'demo'\)\},/);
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
  const ctx = engStubs({ R: { offline: { v: 30 }, geo: { on: true } }, Date, Math, events: [], addEv: (u, k) => ctx.events.push(k) });
  vm.createContext(ctx);
  vm.runInContext(ENG_MOD + ['rad', 'hav', 'inPoly', 'inGeo', 'gpsLost', 'liveState', 'st', 'geoCheck'].map(fnOf).join('\n') +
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
  const ctx = engStubs({ R: { offline: { v: 30 }, geo: { on: true } }, Date, Math, events: [], addEv: (u, k) => ctx.events.push(k) });
  vm.createContext(ctx);
  vm.runInContext(ENG_MOD + ['rad', 'hav', 'inPoly', 'inGeo', 'gpsLost', 'liveState', 'st', 'geoCheck'].map(fnOf).join('\n') + ';this.geoCheck=geoCheck;', ctx);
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
  const ctx = engStubs({ R: { offline: { v: 30 } }, Date, S: { q: '', group: 'all', filter: 'nofix' }, DN: () => '' });
  vm.createContext(ctx);
  vm.runInContext(ENG_MOD + ['gpsLost', 'liveState', 'st', 'cc', 'counts', 'filtered'].map(fnOf).join('\n') + ';this.counts=counts;this.filtered=filtered;', ctx);
  const now = new Date().toISOString(), mk = (name, live, extra) => ({ name, last: Date.now(), speed: 0, ign: false, dead: live.status === 'offline', lat: 24, lon: 46, live: { status: 'online', fixTime: now, lat: 24, lon: 46, ...live }, ...extra });
  const off = { ignition: false, engine: { source: 'ignition' } };
  ctx.units = [mk('parked', { valid: false, ...off }), mk('fine', { valid: true, ...off }), mk('moving', { valid: true, speedKmh: 40 }, { speed: 40 }), mk('gone', { valid: false, status: 'offline' })];
  const c = ctx.counts();
  assert.deepEqual({ ...c }, { moving: 1, idle: 0, keyon: 0, standing: 0, stopped: 2, offline: 1, nofix: 1, nodata: 0, online: 3 }, 'the parked one stays stopped and is also counted under No GPS fix; an offline one is offline');
  assert.deepEqual(ctx.filtered().map(u => u.name), ['parked']);
  assert.match(app, /\(S\.source==='live'\?\['moving','idle','keyon','stopped','standing','offline','nofix','nodata'\]:SL\(\)\)/, 'the filter chip shows in live mode');
});

test('simulated work orders and geofences never show in live mode, and only the exact samples are cleared from older browsers (review finding 52)', () => {
  const block = app.slice(app.indexOf('var DEF_GEO=['), app.indexOf("var plans=arr(ls(MK('dtp-plans')))"));
  const run = (source, saved) => {
    const store = new Map(Object.entries(saved).map(([k, v]) => [k, JSON.stringify(v)]));
    const ctx = { S: { source }, PAGE_OWNER: 'staff', JSON, localStorage: { get length() { return store.size; }, key: i => [...store.keys()][i] ?? null, getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) } };
    vm.createContext(ctx);
    vm.runInContext(fnOf('lsKey') + '\n' + fnOf('ls') + '\n' + fnOf('arr') + '\n' + block + ";this.geos=geos;this.WOK=WOK;", ctx);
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
  assert.match(app, /S\.source=s;saveSet\(\);newGen\(\);wos=arr\(ls\(WOK\(\)\)\)\|\|\[\];geos=loadGeo\(\);/, 'switching source reloads both lists');
  assert.match(app, /;S\.filter='all';try\{location\.reload\(\);return\}/, 'and the list filter goes back to All (review finding 57)');
  assert.doesNotMatch(app, /ls\('dtp-wo',/, 'nothing writes work orders to the real key directly');
});

test("the simulation's bills, rentals, plans, inspections, trips and integrations never show in live mode (review finding 55)", () => {
  const block = app.slice(app.indexOf('var DEF_GEO=['), app.indexOf("var plans=arr(ls(MK('dtp-plans')))"));
  const custAt = app.indexOf('var CUST=['), cust = app.slice(custAt, app.indexOf('\n', custAt));
  const billAt = app.indexOf("// Older versions generated the simulation's six customers"), bill = app.slice(billAt, app.indexOf("var BL=rec(ls(MK('dtp-bill')),['cust','inv']);", billAt));
  const run = (source, saved, owner = 'u2') => {
    const store = new Map(Object.entries(saved).map(([k, v]) => [k, JSON.stringify(v)]));
    const ctx = { S: { source }, PAGE_OWNER: owner, JSON, localStorage: { get length() { return store.size; }, key: i => [...store.keys()][i] ?? null, getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) } };
    vm.createContext(ctx);
    vm.runInContext(fnOf('lsKey') + '\n' + fnOf('ls') + '\n' + fnOf('arr') + '\n' + fnOf('rec') + '\n' + block + '\n' + cust + '\n' + bill + ';this.MK=MK;this.ls=ls;', ctx);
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
  // Several accounts in one browser: each account's copy (k@u2, k@u3) is cleaned too, and only its samples go.
  const shared = run('live', { 'dtp-bill@u2': saved['dtp-bill'], 'dtp-bill@u3': { cust: genCust, inv: [{ no: 'INV-1', cust: 'C-301', tot: 100 }] },
    'dtp-rent@u3': saved['dtp-rent'], 'dtp-plans@u3': saved['dtp-plans'], 'dtp-insp@u2': saved['dtp-insp'], 'dtp-plans-x': [{ unit: 'u1' }] }, 'u3');
  assert.deepEqual(shared.store['dtp-bill@u2'].cust, [realCust], 'another account\'s copy is cleaned as well');
  assert.equal('dtp-bill@u3' in shared.store, false, 'a copy left with only samples goes');
  assert.deepEqual(shared.store['dtp-rent@u3'].list.map(c => c.id), ['RA-7007']);
  assert.deepEqual(shared.store['dtp-plans@u3'].map(p => p.id), ['p9']); assert.deepEqual(shared.store['dtp-insp@u2'], [{ unit: 'L1' }]);
  assert.deepEqual(shared.store['dtp-plans-x'], [{ unit: 'u1' }], 'a key that only starts with the same letters is left alone');
  assert.deepEqual(shared.ctx.ls('dtp-plans'), [{ id: 'p9', unit: 'L1' }], 'live mode reads the signed-in account\'s own copy');
  const demo = run('demo', {});
  assert.equal(demo.ctx.MK('dtp-bill'), 'dtp-demo-bill'); assert.equal(demo.ctx.MK('dtp-int'), 'dtp-demo-int');
  const rest = app.slice(0, billAt) + app.slice(app.indexOf("var BL=rec(ls(MK('dtp-bill')),['cust','inv']);", billAt));
  for (const k of ['plans', 'svc', 'insp', 'rent', 'bill', 'int', 'trips'])
    assert.doesNotMatch(rest, new RegExp("ls\\('dtp-" + k + "',"), 'outside the one-time clean-up, nothing writes ' + k + ' to the live key directly');
  assert.match(app, /function genRent\(\)\{if\(RT&&RT\.list\)return;if\(S\.source!=='demo'\)\{RT=\{list:\[\]\};return\}/, 'no generated rentals in live mode');
  assert.match(app, /function genBill\(\)\{if\(BL&&BL\.cust&&\(S\.source!=='demo'\|\|BL\.px===PXV\)\)return;if\(S\.source!=='demo'\)\{BL=\{cust:\[\],inv:\[\]\};return\}/, 'no generated customers in live mode');
  assert.match(app, /plans=arr\(ls\(MK\('dtp-plans'\)\)\);svcLog=arr\(ls\(MK\('dtp-svc'\)\)\)\|\|\[\];INSP=loadInsp\(\);TR=rec\(ls\(MK\('dtp-trips'\)\),\['list'\]\);RT=rec\(ls\(MK\('dtp-rent'\)\),\['list'\]\);BL=rec\(ls\(MK\('dtp-bill'\)\),\['cust','inv'\]\);IN=loadIN\(\);DOCX=rec\(ls\(MK\('dtp-docs'\)\)\)\|\|\{\};/, 'switching source reloads each list from its own key');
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
    ['assets', "var AS=rec(ls('dtp-assets'),['add'])||"], ['fx', "var FX=rec(ls('dtp-fx'))||{}"], ['insp', "function loadInsp(){return (arr(ls(MK('dtp-insp')))||[]).filter(function(x){return Array.isArray(x.fails)})}"],
    ['trips', "var TR=rec(ls(MK('dtp-trips')),['list']);"], ['rent', "var RT=rec(ls(MK('dtp-rent')),['list']);"], ['bill', "var BL=rec(ls(MK('dtp-bill')),['cust','inv']);"],
    ['docs', "var DOCX=rec(ls(MK('dtp-docs')))||{};"]])
    assert.ok(app.includes(marker), name + ' is checked for its shape when it loads');
  const billAt = app.indexOf("(function(){try{var gen={};CUST.slice(0,6)");
  assert.ok(billAt > 0, 'the one-time bill clean-up runs inside try');
});

test('an old sample rental contract on a real device goes, and a real one with the same number stays (review finding 60)', () => {
  const store = new Map();
  const ctx = { JSON, localStorage: { get length() { return store.size; }, key: i => [...store.keys()][i] ?? null, getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) } };
  vm.createContext(ctx);
  const code = [fnOf('rawKeys'), fnOf('rawGet'), fnOf('rawPut'), fnOf('dropSampleObj'), lineAt('var RENT_NAMES='), fnOf('isSampleRent'), lineAt("try{dropSampleObj('dtp-rent','list',isSampleRent)")].join('\n');
  const saved = { list: [
    { id: 'RA-7001', unit: '1', cust: 'عبدالرحمن السالم', rate: 160 },
    { id: 'RA-7004', unit: '2', cust: 'Modern Construction Co.', rate: 220 },
    { id: 'RA-7002', unit: '1', cust: 'Abdulrahman Alsalem', rate: 160 },
    { id: 'RA-7003', unit: '2', cust: 'Real Customer', rate: 160 },
    { id: 'RA-7005', unit: '1', cust: 'هند العتيبي', rate: 300 }] };
  store.set('dtp-rent', JSON.stringify(saved)); store.set('dtp-rent@u2', JSON.stringify(saved));
  vm.runInContext(code, ctx);
  for (const k of ['dtp-rent', 'dtp-rent@u2']) assert.deepEqual(JSON.parse(store.get(k)).list.map(c => c.id), ['RA-7002', 'RA-7003', 'RA-7005'],
    k + ': a sample number with its own sample name and rate goes; a name on another number, another name or another rate stays');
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

test('a signed-in customer reads reports from Traccar with their own session; the staff key keeps /api/fleet (review finding 63)', async () => {
  const at = app.indexOf('function repGet('), code = app.slice(at, app.indexOf('function liveRep(', at));
  const seen = [];
  const ctx = { S: { useKey: false }, T: (a, b) => b, URLSearchParams, encodeURIComponent, String, Array, Error, Promise, Object,
    api: p => { seen.push(['key', p]); return Promise.resolve([]); },
    fetch: (url, opt) => { seen.push(['session', url, opt.credentials]); return Promise.resolve(ctx.next()); } };
  vm.createContext(ctx); vm.runInContext(code + ';this.repGet=repGet;', ctx);
  const ok = body => ({ status: 200, ok: true, json: () => Promise.resolve(body) });
  ctx.next = () => ok([{ deviceId: 1 }]);
  const base = { deviceId: '1,2', from: '2026-12-24T00:00:00.000Z', to: '2026-12-25T00:00:00.000Z' };
  assert.equal(JSON.stringify(await ctx.repGet('summary', base)), '[{"deviceId":1}]');
  await ctx.repGet('events', Object.assign({ eventType: 'deviceOverspeed' }, base));
  const [s1, s2] = seen.map(x => x[1]);
  assert.equal(seen[0][0], 'session'); assert.equal(seen[0][2], 'same-origin');
  assert.equal(s1, 'api/traccar?p=%2Freports%2Fsummary&deviceId=1&deviceId=2&from=2026-12-24T00%3A00%3A00.000Z&to=2026-12-25T00%3A00%3A00.000Z');
  assert.match(s2, /^api\/traccar\?p=%2Freports%2Fevents&deviceId=1&deviceId=2&.*&type=deviceOverspeed$/, 'the event type goes as Traccar names it');
  ctx.next = () => ({ status: 401, ok: false, json: () => Promise.resolve({ error: 'Unauthorized' }) });
  await assert.rejects(ctx.repGet('trips', base), /session has ended/, 'an ended session says so, never "Invalid access key"');
  ctx.next = () => ({ status: 403, ok: false, json: () => Promise.resolve({ error: 'suspended' }) });
  await assert.rejects(ctx.repGet('stops', base), /suspended/, "the server's reason is shown, as for a suspended company");
  ctx.S.useKey = true; seen.length = 0;
  await ctx.repGet('stops', base);
  assert.equal(JSON.stringify(seen), JSON.stringify([['key', { action: 'stops', deviceId: '1,2', from: base.from, to: base.to }]]));
  assert.doesNotMatch(app.slice(app.indexOf('function liveRep('), app.indexOf('function liveRep(') + 4000), /api\(Object\.assign\(\{action:/, 'every report goes through repGet');
});

test('demo or live is kept per tab, and the site page checks it after every load it asked for (review finding 64)', () => {
  assert.match(app, /var S=Object\.assign\(\{\},DEF,ls\('dtp-set'\)\|\|\{\}\);\n[^\n]*\n\(function\(\)\{var m=ss\('dtp-src'\);if\(m==='live'\|\|m==='demo'\)S\.source=m\}\)\(\);/);
  assert.match(app, /ls\('dtp-set',o\);ss\('dtp-src',S\.source\)\}/, 'switching saves the mode for this tab');
  assert.doesNotMatch(index, /addEventListener\("load",applySub,\{once:true\}\)/);
  // The site's platform tab run on its own: the frame reloads itself, and the mode it asked for is checked after each load.
  const at = index.indexOf('  var pSub="fleet"'), code = index.slice(at, index.indexOf('  window.DTSITE=', at));
  let frameApp = null, onLoad = null; const asked = [];
  const fr = { addEventListener: (e, f, o) => { assert.equal(o, undefined); onLoad = f; }, set src(v) {} };
  const ctx = { $: q => (q === '#p-frame' ? fr : { textContent: '' }), $$: () => [], frameApi: () => frameApp };
  vm.createContext(ctx); vm.runInContext(code + ';this.setPlatform=setPlatform;', ctx);
  const page = src => ({ src, source: () => page.cur, setSource: s => { asked.push(s); } });
  ctx.setPlatform('fleet');          // the frame starts loading
  ctx.setPlatform('live');           // pressed before it finished: nothing to call yet
  page.cur = 'demo'; frameApp = page(); onLoad();
  assert.deepEqual(asked, ['live'], 'the first load gets the mode pressed last');
  page.cur = 'live'; onLoad();       // the platform reloaded in live mode
  page.cur = 'demo'; onLoad();       // later the customer picks the simulation inside the platform
  assert.deepEqual(asked, ['live'], 'once shown, a mode picked inside the platform is left alone');
  ctx.setPlatform('fleet');
  assert.deepEqual(asked, ['live'], 'already in the simulation: no reload');
});

test('a wrong staff key never turns the page to the staff copy, and a refused key takes it off (review finding 65)', async () => {
  const bad = () => { const e = new Error('Invalid access key'); e.status = 401; return Promise.reject(e); };
  const t = signInBlock({ key: 'wrong', keymode: '1', owner: 'u2' });
  t.ctx.api = bad;
  await t.ctx.liveRefresh();
  assert.notEqual(t.store.get('dtp-owner'), 'staff', 'the staff copy is not opened');
  assert.equal(t.store.get('dtp-owner'), 'none'); assert.equal(t.calls.reloads, 1, 'the page leaves the account it showed');
  const n = signInBlock({ key: 'wrong', keymode: '1', owner: 'none' });
  n.ctx.api = bad;
  await n.ctx.liveRefresh();
  assert.equal(n.calls.reloads, 0); assert.equal(n.store.get('dtp-owner'), 'none'); assert.match(n.ctx.S.connMsg, /Invalid access key/);
  const s = signInBlock({ key: 'old', keymode: '1', owner: 'staff' });
  s.ctx.units = [{ id: 'L9' }]; s.ctx.api = bad;
  await s.ctx.liveRefresh();
  assert.equal(s.store.get('dtp-owner'), 'none'); assert.equal(s.ctx.units.length, 0, 'a key that stops working takes the page off the staff copy');
  const g = signInBlock({ key: 'right', keymode: '1', owner: 'none' });
  await g.ctx.liveRefresh();
  assert.equal(g.store.get('dtp-owner'), 'staff'); assert.equal(g.calls.reloads, 1, 'a key that is accepted opens the staff copy');
  const dropped = signInBlock({ key: 'right', keymode: '1', owner: 'none' });
  dropped.ctx.api = () => Promise.reject(new Error('Server unreachable'));
  await dropped.ctx.liveRefresh();
  assert.equal(dropped.store.get('dtp-owner'), 'none', 'a key not yet checked opens nothing');
});

test('a sign-out the server never got says so and keeps the page as it is (review finding 66)', async () => {
  const t = signInBlock({ owner: 'u2' });
  t.ctx.units = [{ id: 'L1' }]; t.ctx.S.via = 'session';
  await assert.rejects(t.ctx.signOut(), /still signed in/);
  assert.equal(t.ctx.S.via, 'session'); assert.equal(t.calls.reloads, 0); assert.equal(t.store.get('dtp-owner'), 'u2');
  t.queue(t.reply(502, { error: 'Tracking server unreachable' }));
  await assert.rejects(t.ctx.signOut(), /still signed in/);
  t.queue(t.reply(204, null));
  await t.ctx.signOut();
  assert.equal(t.ctx.S.via, null); assert.equal(t.store.get('dtp-owner'), 'none'); assert.equal(t.calls.reloads, 1);
  const g = signInBlock({ owner: 'u2' });
  g.queue(g.reply(401, {}));
  await g.ctx.signOut();
  assert.equal(g.store.get('dtp-owner'), 'none', 'a session that had already ended counts as signed out');
  assert.match(app, /signOut\(\)\.then\(function\(\)\{rSettings\(\)\},function\(e\)\{ao\.disabled=false;toast\(e\.message,'warn'\)\}\)/);
});

// Weight calibration entry and the weight cell (review findings 42 to 46).
test('the weight cell says why there is no weight, greys an old reading and alerts far above the span', () => {
  const { weight } = sensorTable([]);
  assert.match(weight({ status: 'calibration_required', problem: 'the device IMEI changed: calibrate again' }), /Calibration Required.*IMEI changed/s);
  const old = weight({ status: 'old_reading', netKg: 20000, grossKg: 35000, overload: null, readAt: '2026-09-25T12:00:00Z' });
  assert.match(old, /20\.00 t/); assert.match(old, /Old reading/); assert.doesNotMatch(old, /Overload/);
  assert.match(weight({ status: 'out_of_range', above: true, overload: true }), /Overload.*above the calibrated range/s);
  const low = weight({ status: 'out_of_range', above: false, overload: null });
  assert.match(low, /out of range/); assert.doesNotMatch(low, /Overload/);
});

test('the calibration button shows only when signed in with an account', () => {
  const d = { id: 1, name: 'A', status: 'online', fixTime: fresh, attributes: {} };
  assert.doesNotMatch(sensorTable([d]).out, /data-cal=/);
  const list = [d]; list.via = 'session';
  assert.match(sensorTable(list).out, /data-cal="/);
});

test('the calibration form reads Arabic digits and separators, and refuses what the server refuses, by name', () => {
  const { calNum, calCheck, calPrecision } = sensorTable([]);
  assert.equal(calNum('25,000'), 25000); assert.equal(calNum('١٥٠٠٠'), 15000); assert.equal(calNum('۲۰٬۰۰۰'), 20000);
  assert.equal(calNum(''), null); assert.ok(Number.isNaN(calNum('20 t')));
  const ok = { date: '2026-12-20', emptyRaw: 1000, loadedRaw: 3000, knownLoadKg: 20000, tareKg: 15000, maxPayloadKg: 25000, maxGrossKg: null };
  assert.equal(calCheck(ok), '');
  assert.match(calCheck({ ...ok, maxPayloadKg: NaN }), /Maximum payload.*not a number/);
  assert.match(calCheck({ ...ok, loadedRaw: 1050 }), /at least 100/, 'finding 42');
  assert.match(calCheck({ ...ok, date: '2099-01-01' }), /later than now/, 'finding 43');
  assert.match(calCheck({ ...ok, knownLoadKg: 20 }), /at least 500/, 'finding 44: tonnes typed');
  assert.match(calCheck({ ...ok, tareKg: null, maxPayloadKg: null, maxGrossKg: 40000 }), /needs the empty vehicle weight/, 'finding 44');
  assert.match(calCheck({ ...ok, maxPayloadKg: 5000000 }), /larger than any road vehicle/, 'finding 44');
  assert.match(calCheck({ ...ok, knownLoadKg: 5000 }), /half the maximum payload/, 'finding 45');
  assert.match(calPrecision(ok), /1 mV ≈ .*10\.0 kg.*5 mV ≈ .*50 kg/s, 'finding 42: what the span is worth');
  assert.equal(calPrecision({ ...ok, loadedRaw: null }), '');
});

test('the Command Center shows the live states, and ignition on alone is never called Idle or Moving (master prompt, Dec 31)', () => {
  const ctx = engStubs({ R: { offline: { v: 30 } }, Date, S: { source: 'live', q: '', group: 'all', filter: 'all' }, DN: () => '' });
  vm.createContext(ctx);
  vm.runInContext(ENG_MOD + ['gpsLost', 'liveState', 'st', 'cc', 'counts', 'SL', 'filtered'].map(fnOf).join('\n') + ';this.counts=counts;this.filtered=filtered;this.st=st;this.SL=SL;', ctx);
  const now = new Date().toISOString(), old = new Date(Date.now() - 2 * 3600e3).toISOString();
  const mk = (name, live, extra) => { const u = { name, speed: 0, ign: false, lat: 24, lon: 46, live: { status: 'online', fixTime: now, lastUpdate: now, valid: true, lat: 24, lon: 46, ...live }, ...extra };
    u.last = Date.parse(u.live.lastUpdate || u.live.fixTime) || 0; return u; };
  ctx.units = [
    mk('driving', { speedKmh: 60 }, { speed: 60 }),
    mk('ignition on, parked', { ignition: true, speedKmh: 0 }, { ign: true }),
    mk('speed without a fix', { valid: false, speedKmh: 50 }, { speed: 50 }),
    mk('no position ever, ignition on', { valid: false, lat: null, lon: null, ignition: true }, { lat: null, lon: null }),
    mk('quiet for two hours', { lastUpdate: old, fixTime: old }),
    mk('never sent', { fixTime: null, lastUpdate: null }, { lat: null, lon: null }),
    mk('engine running, key on input 1', { in1: true, power: 28.3, engine: { source: 'in1' } }),
    mk('key off on input 1', { in1: false, ignition: true, power: 25.4, engine: { source: 'in1' } }),
  ];
  const c = ctx.counts();
  assert.equal(JSON.stringify(c), JSON.stringify({ moving: 1, idle: 1, keyon: 0, standing: 3, stopped: 1, offline: 1, nofix: 2, nodata: 1, online: 6 }));
  assert.equal(ctx.st(ctx.units[1]), 'standing', 'ignition on is not the engine running: never Idle, and Standing while the key signal is not known');
  assert.equal(ctx.st(ctx.units[2]), 'standing', 'speed from a record with no fix is not movement');
  assert.equal(ctx.st(ctx.units[7]), 'stopped', 'the device says ignition on, input 1 says the key is off: Stopped');
  assert.equal(c.online, c.moving + c.idle + c.keyon + c.stopped + c.standing, 'every connected device is in one state');
  assert.equal(c.online + c.offline + c.nodata, ctx.units.length, 'each device is in exactly one of Online, Offline and No data');
  assert.equal(JSON.stringify([...ctx.SL()]), JSON.stringify(['moving', 'idle', 'keyon', 'stopped', 'standing', 'offline', 'nodata']), 'live mode tells idling, key on and stopped apart, and says when it cannot');
  ctx.S.filter = 'nodata'; assert.equal(JSON.stringify(ctx.filtered().map(u => u.name)), '["never sent"]');
  ctx.S.filter = 'offline'; assert.equal(JSON.stringify(ctx.filtered().map(u => u.name)), '["quiet for two hours"]');
  ctx.S.filter = 'nofix'; assert.equal(JSON.stringify(ctx.filtered().map(u => u.name)), '["speed without a fix","no position ever, ignition on"]');
  ctx.S.source = 'demo';
  assert.equal(JSON.stringify([...ctx.SL()]), JSON.stringify(['moving', 'idle', 'stopped', 'offline']), 'the simulation keeps Idle');
  const top = app.slice(app.indexOf('function dTop('), app.indexOf('function dWeek('));
  for (const k of ['c.online', 'c.moving', 'c.stopped', 'c.offline', 'c.nofix', 'c.nodata']) assert.ok(top.includes(k), k + ' is on the live dashboard');
  assert.match(top, /\(demo\?kpi\('route',c\.moving/, 'the simulation keeps its own row');
});

test('the live refresh pauses while the tab is hidden and runs once when it shows again', async () => {
  const { runInNewContext } = await import('node:vm');
  const code = app.match(/function restartLive\(\)\{[\s\S]*?\ndocument\.addEventListener\('visibilitychange'[^\n]*/)[0];
  const ticks = [], calls = [], listeners = {};
  const ctx = { S: { source: 'live', refresh: 15 }, liveTimer: null, liveRefresh: () => calls.push(ctx.document.hidden), units: [], GEN: 1,
    document: { hidden: false, addEventListener: (k, f) => { listeners[k] = f; } },
    setInterval: f => { ticks.push(f); return ticks.length; }, clearInterval: () => {} };
  runInNewContext(code + ';restartLive()', ctx);
  ticks.at(-1)(); assert.deepEqual(calls, [false], 'a visible tab refreshes on the timer');
  ctx.document.hidden = true; ticks.at(-1)(); listeners.visibilitychange();
  assert.deepEqual(calls, [false], 'a hidden tab sends nothing');
  ctx.document.hidden = false; listeners.visibilitychange();
  assert.deepEqual(calls, [false, false], 'showing the tab refreshes once at once');
  ctx.S.source = 'demo'; ctx.document.hidden = false; listeners.visibilitychange();
  assert.equal(calls.length, 2, 'demo mode never calls the server');
});

// Review finding 109: an overspeed that began and ended while the tab was hidden is read back from the route on return.
test('109: on return, an overspeed that happened while the tab was hidden is listed with its time and place, once', async () => {
  const { runInNewContext } = await import('node:vm');
  const code = app.match(/function restartLive\(\)\{[\s\S]*?\ndocument\.addEventListener\('visibilitychange'[^\n]*/)[0];
  const listeners = {}, added = [], notes = [], asked = [], t0 = Date.parse('2026-12-29T00:00:00Z');
  const at = (m, kmh, id = 1) => ({ deviceId: id, fixTime: new Date(t0 + m * 60000).toISOString(), speed: kmh / 1.852, latitude: 26 + m / 1000, longitude: 50 });
  const route = [at(1, 60), at(2, 110), at(3, 125), at(4, 70), // one run that ended: 125 at its top
    at(1, 50, 2), at(5, 120, 2)];                                // still going on at the end: left to the live refresh
  const u1 = { id: 'L1', devId: 1, overF: false }, u2 = { id: 'L2', devId: 2, overF: false };
  const ctx = { S: { source: 'live', refresh: 15, via: 'session', sound: true }, liveTimer: null, liveRefresh: () => {}, GEN: 1, units: [u1, u2], events: [],
    document: { hidden: false, addEventListener: (k, f) => { listeners[k] = f; } }, setInterval: () => 1, clearInterval: () => {},
    limitFor: () => 100, ruleOn: () => true, num: String, T: a => a, beep: () => notes.push('beep'), refreshAll: () => {}, toast: m => notes.push(m),
    addEv: (u, type, data, quiet, t) => { const e = { unit: u.id, type, data, quiet, t }; added.push(e); return e; },
    repGet: (action, base) => { asked.push([action, base.deviceId, base.from]); return Promise.resolve(route); }, Date: class extends Date {} };
  runInNewContext(code, ctx);
  ctx.Date.now = () => t0; ctx.document.hidden = true; listeners.visibilitychange();
  ctx.Date.now = () => t0 + 10 * 60000; ctx.document.hidden = false; listeners.visibilitychange();
  await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(asked, [['route', '1,2', new Date(t0).toISOString()]], 'one route read for the hidden time');
  assert.equal(added.length, 1, JSON.stringify(added));
  assert.deepEqual([added[0].unit, added[0].type, added[0].data.v, added[0].quiet, added[0].t, added[0].lat], ['L1', 'overspeed', 125, true, t0 + 2 * 60000, 26.002]);
  assert.equal(notes.length, 2, 'one notice and one sound'); assert.equal(notes[1], 'beep');
  // a short hide (under one refresh) reads nothing
  asked.length = 0; ctx.Date.now = () => t0 + 20 * 60000; ctx.document.hidden = true; listeners.visibilitychange();
  ctx.Date.now = () => t0 + 20 * 60000 + 5000; ctx.document.hidden = false; listeners.visibilitychange();
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(asked, []);
});

// Item 3: the live drivers screen shows the server's report as it is: no score where the server gave none, time with no
// driver on its own row, and the add button only for an account that may edit. Demo mode keeps its own list.
test('live drivers: a blank score keeps its reason, no-driver time has its own row, and editing is only for editors', async () => {
  const block = app.slice(app.indexOf('/* Live drivers (item 3)'), app.indexOf('/* ---------- Fuel ---------- */'));
  const report = canEdit => ({ period: {}, partial: false, truncated: false, notes: [], canEdit, rules: { overspeedPoints: 5, harshPoints: 3, minHours: 1, minKm: 20 },
    drivers: [{ key: 'AA01', name: 'Ali', vehicles: [1], trips: 2, km: 120, hours: 2, overspeed: 1, harsh: 1, score: 92, noScore: null },
      { key: 'BB02', name: null, vehicles: [9], trips: 1, km: 5, hours: 0.5, overspeed: 0, harsh: 0, score: null, noScore: 'too_little' }],
    noDriver: { trips: 1, km: 60, hours: 1, overspeed: 1, harsh: 0 }, outsideTrips: { overspeed: 0, harsh: 0 }, list: [{ id: 'DRV-1', name: 'Ali', key: 'AA01', notes: '', active: true }] });
  const run = async canEdit => {
    const el = { innerHTML: '' }, calls = [];
    const ctx = { GEN: 1, byId: { 1: { name: 'Truck A1' } }, T: (a, b) => b, esc: s => String(s ?? ''), num: (v, d) => Number(v).toFixed(d || 0), kpi: (i, v, l) => '[' + l + ':' + v + ']', scoreCol: () => 'c',
      $: q => q === '#v-drivers' ? el : null, $$: () => [], Promise, Error, String, Object, Math, Date, encodeURIComponent, JSON,
      fetch: url => { calls.push(url); return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(report(canEdit)) }); } };
    vm.createContext(ctx); vm.runInContext(block, ctx);
    ctx.drvLive(true); await new Promise(r => setTimeout(r, 0));
    ctx.drvLive(false); ctx.drvLive(false);
    return { html: el.innerHTML, calls };
  };
  const ed = await run(true), ro = await run(false);
  assert.equal(ed.calls.length, 1, 'the 15-second refresh never fetches the drivers again');
  assert.match(ed.calls[0], /^api\/drivers\?from=.+&to=.+/);
  assert.match(ed.html, /No driver<\/b>/);
  assert.match(ed.html, /No score: too little driving/);
  assert.match(ed.html, /Unregistered card/);
  assert.match(ed.html, />92</);
  assert.match(ed.html, /Truck A1/);
  assert.match(ed.html, /\[Avg\. score:92\]/, 'the average counts only drivers with a score');
  assert.match(ed.html, /id="dvAdd"/); assert.doesNotMatch(ro.html, /id="dvAdd"|data-dve/);
  assert.match(app, /function rDrivers\(full\)\{if\(anOn\(\)\)\{drvLive\(full\);return\}var d=drvStats\(\);/, 'demo mode keeps its own list');
});

// The menu: six short sections, and every screen in the page keeps exactly one place in it, so old #links still work.
test('the menu has six sections and every screen once', () => {
  const at = app.indexOf('NAV.length=0;'), block = app.slice(at, app.indexOf('.forEach(function(n){NAV.push(n)});', at));
  const entries = [...block.matchAll(/\['(\w+)','([^']*)','([^']*)'/g)].map(m => m[1]);
  const secs = entries.filter(x => x === 'sec').length, ids = entries.filter(x => x !== 'sec');
  assert.equal(secs, 6);
  assert.equal(new Set(ids).size, ids.length, 'no screen twice');
  const views = new Set([...app.matchAll(/<section class="view[^"]*" id="v-(\w+)"/g)].map(m => m[1]));
  const added = app.match(/\[([^\]]*)\]\.forEach\(addView\)/)[1].match(/'(\w+)'/g).map(x => x.slice(1, -1));
  added.forEach(v => views.add(v));
  assert.deepEqual([...views].filter(v => !ids.includes(v)), [], 'every screen has a place in the menu');
  assert.deepEqual(ids.filter(v => !views.has(v)), [], 'every menu entry opens a screen');
  let run = 0, most = 0; entries.forEach(x => { run = x === 'sec' ? 0 : run + 1; most = Math.max(most, run); });
  assert.ok(most <= 8, 'no section longer than eight screens');
  assert.match(app, /\.nav button\{white-space:normal/, 'long names wrap instead of being cut');
  assert.match(app, /\.side\{overflow-x:hidden\}/, 'no sideways scroll in the menu');
});

// Phone: a menu button opens the six named sections as a sheet, in place of a row of unnamed icons.
test('the phone menu opens the six sections from a button and closes after a pick', () => {
  assert.match(app, /<button class="ib mnb" type="button" id="mnBtn" aria-label="Menu" aria-expanded="false" aria-controls="side">/);
  assert.match(app, /<aside class="side" id="side" aria-label="Navigation">/);
  assert.match(app, /<div class="mback" id="mBack"><\/div>/);
  assert.match(app, /\.mnb\{display:none\}/, 'no menu button on a wide screen');
  const at = app.indexOf('/* Phone: the menu opens from a button'), css = app.slice(at, app.indexOf('@media(max-width:460px)', at));
  assert.ok(at > 0 && at > app.indexOf('.gh,.sec,.sfoot'), 'the phone block comes after the icon strip rules, so it wins');
  for (const r of ['.nav .gh{display:flex}', '.nav .grp.shut .items{display:none}', '.app.mopen .side{transform:none;visibility:visible', '[dir=rtl] .side{transform:translateX(105%)}'])
    assert.ok(css.includes(r), r);
  const js = app.slice(app.indexOf('function mnOpen('), app.indexOf('mnOpen(false);\n'));
  assert.match(js, /navReveal\(S\.view\)/, 'the open menu shows the current screen\'s section');
  assert.match(js, /e\.key==='Escape'/);
  assert.match(js, /var _mnGo=go;go=function\(v\)\{mnOpen\(false\)/, 'a pick closes the menu');
  assert.match(js, /innerWidth>860/, 'a wider window closes it');
});

test('the tracking server admin card keeps groups, drivers, distance and hours on the tracking server, for administrators only', () => {
  const at = app.indexOf('/* ---------- Tracking-server admin from Baseera'), js = app.slice(at, app.indexOf('/* ================= Jan 2027: dashboard and report drafts', at));
  assert.ok(at > 0, 'the block is there');
  assert.match(js, /function saLoad\(full\)\{if\(!dvEdOn\(\)\)return null;/, 'only a signed-in system administrator loads it');
  assert.match(js, /function saCard\(\)\{[^]*?if\(!v\|\|!ed\|\|!dvEdOn\(\)\)return;/, 'only a signed-in system administrator sees it');
  for (const p of ["trJson('/groups',{method:'POST'", "trJson('/groups/'+g.id,{method:'PUT'", "trJson('/groups/'+g.id,{method:'DELETE'}",
    "trJson('/drivers',{method:'POST'", "trJson('/drivers/'+r.id,{method:'PUT'", "trJson('/drivers/'+r.id,{method:'DELETE'}",
    "trJson('/permissions',{method:on?'POST':'DELETE',body:{deviceId:id,driverId:r.id}})", "trJson('/devices/'+id+'/accumulators',{method:'PUT',body:body})"])
    assert.ok(js.includes(p), p);
  assert.doesNotMatch(js, /api\/store|fetch\(/, 'nothing here needs the company database');
  assert.match(js, /if\(!d\.positionId\)return Promise\.reject/, 'distance and hours wait for the first position, as the server refuses them before it');
  assert.match(js, /body\.totalDistance=Math\.round\(kn\*1000\)/, 'km to metres');
  assert.match(js, /body\.hours=Math\.round\(hn\*3600000\)/, 'hours to milliseconds');
  assert.match(js, /\/\^\[A-Za-z0-9_-\]\{1,64\}\$\/\.test\(u\)/, 'a driver card number is plain letters and digits');
  assert.match(js, /x\.uniqueId===u&&\(!r\|\|x\.id!==r\.id\)/, 'two drivers never share a card number');
  assert.match(js, /ids\.length>60\)return d/, 'driver links are read one vehicle at a time only for a small fleet');
});

test('the setup text can use a server address kept in this browser, and the company settings win', () => {
  const js = app.slice(app.indexOf('function saHost('), app.indexOf('function saDevOpts('));
  assert.match(js, /\(ed\.settings&&ed\.settings\.gpsHost\)\)return;/, 'an address in the company settings is never replaced');
  assert.match(js, /ls\('dtp-gpshost'\)/);
  assert.match(app, /function saHostOk\(h\)\{return \/\^\[A-Za-z0-9\]\(\[A-Za-z0-9\.-\]\{0,251\}\[A-Za-z0-9\]\)\?\$\/\.test\(h\)\}/, 'a host name or IP, nothing that could break the setparam line');
  assert.match(app, /!\/\^\[A-Za-z0-9\._-\]\{1,64\}\$\/\.test\(ap\)/, 'the APN cannot carry ; or : into the setparam line');
});

test('reports download every position of one vehicle from the tracking server, with readings left empty when the device sent none', () => {
  const js = app.slice(app.indexOf('function saPosRows('), app.indexOf('var _saRep=rReports;'));
  assert.match(js, /if\(!u\|\|!u\.devId\)\{m\.textContent=T\('اختر مركبة واحدة/, 'one vehicle at a time');
  assert.match(js, /r=repDays\(\)/, 'the same 31-day limit as the reports');
  assert.match(js, /trJson\('\/reports\/route'/, 'JSON, so it works when Excel reports are off on the tracking server');
  assert.match(js, /v=function\(x\)\{return x==null\|\|x===''\?'':x\}/, 'a missing reading stays empty, never 0');
  assert.match(js, /p\.speed\*1\.852/, 'knots to km/h');
  assert.match(app, /var _saRep=rReports;rReports=function\(\)\{[^]*?S\.source==='live'&&S\.via==='session'/, 'the buttons show only when signed in on live data');
});

test('the device form offers the tracking server groups and saves the pick', () => {
  assert.match(app, /var _saForm=dvForm;dvForm=function\(d,ed\)\{[^]*?<select id="dvG"><option value="0">/);
  assert.match(app, /var _saFrom=dvFromForm;dvFromForm=function\(old,ed\)\{var o=_saFrom\.apply\(this,arguments\),g=\$\('#dvG'\);if\(g\)o\.groupId=\+g\.value\|\|0;return o\}/);
});

// Findings 131 to 137 (the tracking server admin of #74), run in a small fake page
function saSandbox(calls, replies) {
  const els = {};
  const el = (id) => (els[id] = els[id] || { id, value: '', textContent: '', innerHTML: '', className: '', disabled: false, onclick: null, onchange: null, oninput: null });
  const ctx = {
    GEN: 1, S: { source: 'live', via: 'session' }, SRV: {}, SA: {}, byId: {}, console,
    T: (a) => a, esc: (s) => String(s), num: (n) => String(Math.round(n * 10) / 10), toast() {}, ls: () => null,
    ymd: (t) => new Date(t).toISOString().slice(0, 10), dayStart: (s) => Date.parse(s + 'T00:00:00Z'),
    $: (q) => el(q.replace(/^#/, '')), $$: () => [],
    coBox(title, body, save) { ctx.box = { title, body, save }; },
    trJson(path, o) { calls.push([path, o || {}]); const r = replies(path, o || {}); return r instanceof Error ? Promise.reject(r) : Promise.resolve(r); },
    csv(name, h, rows) { ctx.out = { name, h, rows }; }, xlsxOut(name, h, rows) { ctx.out = { name, h, rows }; },
  };
  ctx.els = els;
  return ctx;
}

test('finding 131: the counter box shows the current reading, warns of the jump, and saves only on a second press that names both numbers', async () => {
  const calls = [];
  const ctx = saSandbox(calls, (p) => (p === '/positions' ? [{ attributes: { totalDistance: 124000000, hours: 3600000 * 1500 } }] : {}));
  const code = app.slice(app.indexOf('function saDevOpts('), app.indexOf('var _saForm=dvForm;'));
  vm.createContext(ctx);
  vm.runInContext(code + ';this.saWire=saWire;this.saDevOpts=saDevOpts;', ctx);
  const ed = { raw: { 7: { id: 7, name: 'Truck 391', uniqueId: '35', positionId: 99 }, 8: { id: 8, name: 'Truck 406', uniqueId: '36' } } };
  assert.match(ctx.saDevOpts(ed, null, true), /^<option value="">اختر مركبة<\/option>/, 'finding 134: no vehicle is chosen until the user picks one');
  assert.doesNotMatch(ctx.saDevOpts(ed), /^<option value="">/, 'the plain list keeps no blank option');
  ctx.saWire({ groups: [], drivers: [], links: {} }, ed);
  ctx.els.saAcc.onclick();
  assert.match(ctx.box.body, /لا يمكن التراجع عنه/, 'the warning says it cannot be undone');
  assert.match(ctx.box.body, /<select id="saAV"><option value="">/, 'the box opens with no vehicle chosen');
  ctx.els.saAV.value = '';
  await assert.rejects(ctx.box.save(), /اختر مركبة/);
  ctx.els.saAV.value = '7'; ctx.els.saAV.onchange.call(ctx.els.saAV);
  ctx.els.saAK.value = '125000';
  // Saving before the reading has come back is refused
  await assert.rejects(ctx.box.save(), /انتظر حتى تظهر القراءة الحالية/);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1))), ['/positions', { q: 'id=99' }], 'the reading comes from the last position the device sent');
  assert.match(ctx.els.saACur.innerHTML, /124000.*كم.*1500.*س/, 'the current distance and hours are shown');
  // First press: nothing is sent, the box names the vehicle and both numbers
  await assert.rejects(ctx.box.save(), (e) => e.message === '');
  assert.equal(calls.filter((c) => c[0].includes('accumulators')).length, 0, 'the first press sends nothing');
  assert.match(ctx.els.saAOk.innerHTML, /Truck 391/);
  assert.match(ctx.els.saAOk.innerHTML, /124000 كم إلى 125000 كم \(قفزة 1000 كم\)/);
  assert.equal(ctx.els.mO.textContent, 'تأكيد الضبط');
  // Changing a number asks again
  ctx.els.saAK.value = '126000'; ctx.els.saAK.oninput();
  assert.equal(ctx.els.saAOk.textContent, '');
  await assert.rejects(ctx.box.save(), (e) => e.message === '');
  assert.equal(calls.filter((c) => c[0].includes('accumulators')).length, 0);
  await ctx.box.save();
  const put = calls.find((c) => c[0] === '/devices/7/accumulators');
  assert.deepEqual(JSON.parse(JSON.stringify(put[1])), { method: 'PUT', body: { deviceId: 7, totalDistance: 126000000 } }, 'the second press sends the numbers shown');
  // A vehicle that has sent nothing yet says so and cannot be set
  ctx.els.saAV.value = '8'; ctx.els.saAV.onchange.call(ctx.els.saAV);
  assert.match(ctx.els.saACur.textContent, /لم يرسل أي موقع بعد/);
});

test('findings 132 and 133: positions download one day per request, for exactly the days chosen, and a failed day is named', async () => {
  const calls = [];
  let fail = null;
  const ctx = saSandbox(calls, (p, o) => (fail && o.q.includes(fail) ? new Error('too large') : [{ fixTime: o.q.match(/from=([^&]+)/)[1], latitude: 24, longitude: 46, speed: 0, attributes: {} }]));
  ctx.byId = { L1: { devId: 5, name: '391' } };
  ctx.repDays = () => ({ days: ['2026-12-01', '2026-12-02', '2026-12-03'], from: Date.parse('2026-12-01T00:00:00Z'), to: Date.parse('2026-12-04T00:00:00Z') });
  vm.createContext(ctx);
  vm.runInContext(app.slice(app.indexOf('function saPosRows('), app.indexOf('var _saRep=rReports;')) + ';this.saPos=saPos;', ctx);
  ctx.els.rU = { value: 'L1' }; ctx.els.rMsg = { style: {}, textContent: '' };
  ctx.saPos('csv');
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  const qs = calls.map((c) => decodeURIComponent(c[1].q));
  assert.equal(qs.length, 3, 'one request per day');
  assert.match(qs[0], /from=2026-12-01T00:00:00.000Z&to=2026-12-02T00:00:00.000Z/);
  assert.match(qs[2], /from=2026-12-03T00:00:00.000Z&to=2026-12-04T00:00:00.000Z/, 'the last day ends where the range ends, with no extra day');
  assert.equal(ctx.out.rows.length, 3, 'the days are joined into one file');
  assert.match(ctx.out.h[0], /بتوقيت المتصفح/, 'finding 137: the time column says whose clock it is');
  calls.length = 0; ctx.out = null;
  fail = 'from=' + encodeURIComponent('2026-12-02T00:00:00.000Z');
  ctx.saPos('csv');
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  assert.equal(ctx.out, null, 'nothing half-downloaded is saved');
  assert.match(ctx.els.rMsg.textContent, /2026-12-02/, 'the day that failed is named');
});

test('findings 135 to 137: driver links count every admin\'s links, wait for the device list, and the drivers screen says where drivers are kept', () => {
  assert.match(app, /trJson\('\/drivers',\{q:'all=true&deviceId='\+id\}\)/, 'a link made by another admin is listed too');
  assert.match(app, /d\.noEd=!ed;/, 'the list knows when it was read before the device list');
  assert.match(app, /if\(D&&D\.noEd&&D\.drivers\.length&&!SA\.loading\)\{SA\.at=0;saLoad\(true\)\}/, 'and reads the links again once the device list is there');
  assert.match(app, /D\.noEd\?T\('جارِ التحميل…','Loading…'\):T\('أسطول كبير، لا تُعرض'/, '"Large fleet" only for a large fleet');
  assert.match(app, /أو من شاشة الأجهزة، إدارة خادم التتبع/, 'the empty drivers screen says where the registered drivers are');
});
