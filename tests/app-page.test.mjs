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
  const code = app.slice(app.indexOf('/* Live device readings'), app.indexOf('function rSens(){'));
  const units = devices.map(d => ({ name: d.name, live: d, last: Date.parse(d.lastUpdate || d.fixTime) || 0, fixAt: Date.parse(d.fixTime) || 0 }));
  const ctx = { units, R: { offline: { v: 30 } }, T: (a, b) => b, Date, JSON, Object, String, isFinite, Number,
    esc: s => String(s ?? '').replace(/[<>&"]/g, ''), num: (v, d) => v == null ? '—' : Number(v).toFixed(d || 0), fDT: t => t ? 'T' : '—' };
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
  const u = d => ({ live: d, last: Date.parse(d.lastUpdate || d.fixTime) || 0, fixAt: Date.parse(d.fixTime) || 0 });
  const old = new Date(Date.now() - 2 * 3600e3).toISOString();
  assert.equal(state(u({ status: 'online', lastUpdate: fresh, fixTime: old, valid: true, lat: 24, lon: 46 })), 'nofix', 'connected now, last GPS fix two hours ago (review finding 37)');
  assert.equal(state(u({ status: 'online' })), 'nodata');
  assert.equal(state(u({ status: 'offline', fixTime: fresh, lat: 24, lon: 46 })), 'offline');
  assert.equal(state(u({ status: 'online', fixTime: new Date(Date.now() - 3600e3).toISOString(), lat: 24, lon: 46 })), 'offline', 'quiet for an hour');
  assert.equal(state(u({ status: 'online', fixTime: fresh, valid: false, lat: 24, lon: 46 })), 'nofix');
  assert.equal(state(u({ status: 'online', fixTime: fresh, lat: 0, lon: 0 })), 'nofix');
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
  assert.match(app, /var fix=d\.valid!==false&&d\.lat!=null&&d\.lon!=null&&!\(d\.lat===0&&d\.lon===0\);if\(fix\)\{u\.lat=d\.lat;u\.lon=d\.lon\}/);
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

test('live mode reads the signed-in company first and falls back to the staff key only when nobody is signed in', () => {
  const f = app.slice(app.indexOf('function liveRefresh(){'), app.indexOf('function whoAmI('));
  assert.match(f, /fetch\(VEH,\{credentials:'same-origin'/);
  assert.match(f, /if\(r\.status===401\)\{S\.via=null;S\.user=null;return keyRefresh\(\)\}/);
  assert.match(app, /var VEH='api\/vehicles',SESS='api\/traccar\?p=%2Fsession';/);
  assert.doesNotMatch(app.slice(app.indexOf('function signIn('), app.indexOf('function signOut(')), /sessionStorage|localStorage|ss\(/, 'the password is never kept');
});
