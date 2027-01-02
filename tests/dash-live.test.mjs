// The live dashboard's "Activity by hour" and "Alerts (24h)" come from the server's data, not from the open page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const app = fs.readFileSync(new URL('../app.html', import.meta.url), 'utf8');
const src = app.slice(app.indexOf('/* Live: the server\'s events of the last 24 hours by type'), app.indexOf('function dMid('));
// the one alert filter the vehicle card, the dashboard's list and its counter share (finding 144)
const line = name => app.slice(app.indexOf('function ' + name + '('), app.indexOf('\n', app.indexOf('function ' + name + '(')));
const alShownSrc = line('alShown') + '\n' + line('dshAlerts');

function ctx(extra) {
  const c = vm.createContext(Object.assign({
    Math, Date, Object, String,
    DSH: { rows: [] }, ENG: { ser: {}, busy: 0, q: [] },
    ENG_AL_SKIP: { deviceMoving: 1, deviceStopped: 1, deviceOnline: 1, deviceUnknown: 1, commandResult: 1 },
    cuvHas: () => true, byId: {}, units: [],
    engIgnAt: u => !!u && u.src === 'ignition', liveState: u => u.state || 'stopped',
    dayStart: () => extra.from, ymd: () => 'today',
  }, extra));
  vm.runInContext(alShownSrc + '\n' + src, c);
  return c;
}

test('alerts of the last 24 hours count the server events by type, without status changes or a wrong ignition reading', () => {
  const c = ctx({
    byId: { L1: { src: 'in1' }, L2: { src: 'ignition' } },
    DSH: { rows: [
      { deviceId: 1, type: 'ignitionOn' }, { deviceId: 1, type: 'ignitionOff' }, { deviceId: 1, type: 'overspeed' },
      { deviceId: 2, type: 'ignitionOn' }, { deviceId: 2, type: 'deviceOnline' }, { deviceId: 3, type: 'overspeed' }] },
    cuvHas: id => id !== 3,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(c.dAlLive())), { overspeed: 1, ignitionOn: 1 });
});

test('activity by hour adds up moving and idle time per hour over the connected vehicles with recent records', () => {
  const from = Date.now() - 3 * 36e5 - 30 * 60000; // three and a half hours ago
  const H = 36e5;
  const segs = {
    1: [{ s: 'moving', a: from + 0.5 * H, b: from + 1.5 * H }, { s: 'idle', a: from + 1.5 * H, b: from + 1.75 * H }, { s: 'stopped', a: from + 1.75 * H, b: from + 3 * H }],
    2: [{ s: 'moving', a: from + 2 * H, b: from + 2.5 * H }],
  };
  const c = ctx({
    from,
    units: [{ live: 1, devId: 1 }, { live: 1, devId: 2 }, { live: 1, devId: 3 }, { live: 1, devId: 4, state: 'offline' }],
    ENG: { ser: { 1: { P: [1], at: Date.now() }, 2: { P: [1], at: Date.now() }, 3: { P: [1], at: Date.now() - 31 * 60000 } }, busy: 0, q: [] },
    engSegs: u => segs[u.devId] || [{ s: 'moving', a: from, b: from + H }],
  });
  const A = JSON.parse(JSON.stringify(c.dActLive()));
  assert.equal(A.n, 2, 'only the vehicles whose records are loaded and recent');
  assert.equal(A.m, 3, 'out of the connected vehicles');
  assert.deepEqual(A.mv.slice(0, 5).map(v => v == null ? v : +v.toFixed(2)), [0.5, 0.5, 0.5, 0, null]);
  assert.deepEqual(A.id.slice(0, 5).map(v => v == null ? v : +v.toFixed(2)), [0, 0.25, 0, 0, null]);
  assert.equal(A.mv.length, 24);
});

test('the live dashboard no longer shows No data in place of its two server cards', () => {
  const d = app.slice(app.indexOf('function dMid('), app.indexOf('function dRest('));
  assert.doesNotMatch(d, /S\.source==='demo'\?lineChart\([^]*\):noData\(\)/);
  assert.match(d, /byT=dAlLive\(\)/);
  assert.match(d, /var A=dActLive\(\)/);
  assert.match(app, /if\(S\.view==='dash'\)\{dMid\(\);dLive\(\)\}/, 'the alerts card fills in once the events arrive');
  assert.match(d, /!demo&&!evb\.length\?'<div class="empty">'\+T\('لا توجد تنبيهات خلال 24 ساعة','No alerts in the last 24 hours'\)/, 'the server answered with no alerts: say so, not No data');
});

test('small fixes: the report note shows once, the doubled word is gone, and the browser does not fill the quick search', () => {
  assert.equal((app.match(/p\.textContent=r\.note/g) || []).length, 0, 'the note is written once, by the report itself');
  assert.match(app, /\(r\.note\?'<p class="small muted"/);
  assert.doesNotMatch(app, /[Tt]he the /);
  assert.match(app, /<input type="search" id="gq" name="trackstations-quick-search" autocomplete="off"[^>]* readonly /);
  assert.match(app, /\$\('#gq'\)\.addEventListener\('focus',function\(\)\{this\.removeAttribute\('readonly'\)\}\)/);
  assert.match(app, /if\(document\.activeElement!==this\)\{this\.value='';/);
});
