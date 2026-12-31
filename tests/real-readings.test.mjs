// Findings on real devices after PR #72 (Dec 29): a value Traccar did not send must not show as 0, and the pages say
// where engine hours and idling come from (the device's ignition signal), since a device can take it from battery voltage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');

function helpers() {
  const i = app.indexOf('var engH=function(r)'), j = app.indexOf('};', app.indexOf('avgS=function(r)', i)) + 2;
  assert.ok(i > 0 && j > i, 'the summary helpers are in the page');
  const ctx = { kn: 1.852, fx: {} };
  vm.runInNewContext(app.match(/function engHrsRow\(r,fx\)\{[^\n]*\n/)[0] + app.slice(i, j) + ';this.engH=engH;this.avgS=avgS;', ctx);
  return ctx;
}

test('summary: engine hours with no hours reading in the period are unknown, not 0', () => {
  const { engH } = helpers();
  assert.equal(engH({ engineHours: 0, startHours: 0, endHours: 0 }), null, 'Traccar sends 0 when the device has no hours readings');
  assert.equal(engH({}), null);
  assert.equal(engH({ engineHours: 0, startHours: 6271000, endHours: 6271000 }), 0, 'a reading that did not move is a real 0');
  assert.equal(engH({ engineHours: 7200000, startHours: 1, endHours: 7200001 }), 2);
});

test('summary: average speed missing, or 0 over a distance driven, is unknown', () => {
  const { avgS } = helpers();
  assert.equal(avgS({ distance: 2000 }), null);
  assert.equal(avgS({ averageSpeed: 0, distance: 2000 }), null, '0 km/h over 2 km cannot be right');
  assert.equal(avgS({ averageSpeed: 0, distance: 0 }), 0, 'standing all period is a real 0');
  assert.equal(Math.round(avgS({ averageSpeed: 10, distance: 5000 })), 19, 'knots to km/h');
});

test('summary and utilization show "—" for unknown values and say where engine hours come from', () => {
  const r = app.slice(app.indexOf("if(type==='summary'||type==='util'||type==='fuel')"), app.indexOf("if(type==='trips')return repGet"));
  assert.match(r, /engH\(r\)==null\?'—':num\(engH\(r\),1\)/);
  assert.match(r, /avgS\(r\)==null\?'—':num\(avgS\(r\)\)/);
  assert.match(r, /e==null\?'—':num\(e,1\),e==null\?'—':num\(Math\.min\(100,e\/av\*100\)\)/, 'utilization of an unknown is unknown');
  assert.doesNotMatch(r, /\(r\.engineHours\|\|0\)\/3600000,1\)/, 'no engine hours turned into 0');
  assert.match(r, /return \{H:H,rows:rows,note:note\}/);
  assert.equal((r.match(/note=T\('ساعات المحرك تأتي من إشارة الإشعال في الجهاز، ما لم يُذكر غير ذلك تحت التقرير\.'/g) || []).length, 2);
  assert.equal((r.match(/engHrsNote\(fx\)/g) || []).length, 2, 'a vehicle whose hours Baseera worked out or left out is named under the report');
});

test('replay says idling can be part of the stops, and where the engine state comes from', () => {
  const b = app.slice(app.indexOf("$('#rpSide').innerHTML='<div class=\"stat4\">"), app.indexOf('rpDraw();}', app.indexOf("$('#rpSide').innerHTML='<div class=\"stat4\">")));
  assert.match(b, /T\('الخمول هو وقت الوقوف والمحرك يعمل، وقد يكون جزءًا من التوقفات تحت\. '/);
  assert.match(b, /إشارة الإشعال في الجهاز/);
});

test('the odometer is the device\'s own reading, never the GPS distance Traccar adds up on the server', async () => {
  const fleet = readFileSync(new URL('../api/fleet.js', import.meta.url), 'utf8');
  assert.doesNotMatch(fleet, /totalDistance !== null\s*\?\s*roundOrNull\(totalDistance/, 'the API does not fall back to totalDistance');
  assert.match(app, /odometerKm:nOr\(a\.odometer\)!=null\?Math\.round\(a\.odometer\/1000\):null,/);
  assert.doesNotMatch(app, /Math\.round\(a\.totalDistance\/1000\)/, 'the signed-in path does not fall back either');
  // a device with only totalDistance (6,140 km after a jump from 0,0) has no odometer, so km maintenance asks for one
  assert.match(app, /if\(b==='km'&&u\.odo==null\)return T\('لا يتوفر عداد لهذه المركبة'/);
});

test('the equipment readings say where engine hours come from', () => {
  const e = app.slice(app.indexOf('function eqLive(){'), app.indexOf('function eqLive(){') + 3000);
  assert.match(e, /An empty cell means the device did not send it\.'\)\+' '\+T\('ساعات المحرك والخمول تُحسب من إشارة الإشعال في الجهاز\./);
});
