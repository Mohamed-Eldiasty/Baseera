// Ideas taken from Jimi Tracksolid Pro (tracking-platform/competitors/jimi-tracksolid-pro.md), built in Baseera's own look:
// grouped reports with usage reports, replay over several days and vehicles, vehicles in a drawn area, and customer rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');

test('reports come in groups with a search, and the usage reports are in the picker', () => {
  const groups = app.slice(app.indexOf('var REPG='), app.indexOf('];', app.indexOf('var REPG=')));
  ['unused', 'lowuse', 'attend', 'util'].forEach(k => assert.match(groups, new RegExp("'" + k + "'"), k));
  assert.match(app, /id="rQ"/, 'a search box over the reports');
  assert.match(app, /حضور السائق باسمه يحتاج قائمة السائق/, 'attendance says it is per vehicle until the drivers list is live');
});

test('replay takes a date range of up to 7 days and up to 4 vehicles', () => {
  assert.match(app, /RP_MAXD=7/);
  assert.equal(app.match(/var RP_COL=\[([^\]]*)\]/)[1].split(',').length, 4);
  assert.match(app, /id="rpD2"/);
});

test('the live map can list the vehicles inside a drawn area, now and stopped there', () => {
  assert.match(app, /id="tArea"/);
  assert.match(app, /id="apanel"/);
  assert.match(app, /التوقفات داخل المنطقة كما يحسبها تقرير التوقفات/, 'the stopped list says where its numbers come from');
});

test('the built-in alert rule switches answer a click (each switch is a label around its box)', () => {
  assert.match(app, /<div class="rule"><label class="sw"><input type="checkbox" data-rule="/);
  assert.match(app, /<label class="sw"><input type="checkbox" id="rSound"/);
  assert.doesNotMatch(app, /<div class="rule"><span class="sw">/);
});

// The rules block runs in a small sandbox with the page's helpers it needs.
function rulesSandbox(opts = {}) {
  const block = app.slice(app.indexOf('/* ---------- Customer rules (Jimi item 2)'), app.indexOf('/* ---------- Overrides ---------- */'));
  const store = {}, fired = [], now = { t: opts.now ?? Date.parse('2026-12-29T09:00:00') };
  const ctx = {
    EVT: {}, BKEYS: [], S: { toasts: false, sound: false, source: 'demo' }, units: opts.units || [], byId: {}, geos: opts.geos || [], GROUPS: { transport: ['النقل', 'Transport'] },
    T: a => a, esc: s => String(s ?? ''), num: v => String(v), clamp: (v, a, b) => { v = Number(v); return !isFinite(v) ? a : Math.min(b, Math.max(a, v)); },
    lsKey: k => k, lsRaw: k => (k in store ? store[k] : null), ls: (k, v) => { store[k] = JSON.stringify(v); },
    MK: k => (ctx.S.source === 'demo' ? k.replace('dtp-', 'dtp-demo-') : k),
    st: u => (u.off ? 'offline' : u.speed > 3 ? 'moving' : u.run ? 'idle' : 'stopped'), gpsLost: () => false,
    inGeo: (g, lat) => lat >= g.lat0 && lat <= g.lat1,
    addEv: (u, type, data) => { const e = { unit: u.id, type, data }; fired.push(e); return e; },
    toast: () => {}, beep: () => {}, evText: () => 'base', geoCheck: () => {}, rAlerts: () => {}, $: () => null, $$: () => [], ic: () => '',
    Date: class extends Date { constructor(...a) { super(...(a.length ? a : [now.t])); } static now() { return now.t; } },
    JSON, Math, Number, String, Array, Object, isFinite, console
  };
  vm.createContext(ctx); vm.runInContext(block, ctx);
  return { ctx, store, fired, now, save: list => { store[ctx.MK('dtp-crules')] = JSON.stringify(list); } };
}
const rule = (o = {}) => ({ id: 'r1', name: 'Fast', on: true, k: 'speed', v: 80, sev: 'warn', q: 30, sc: { k: 'all', v: '' }, win: null, ...o });

test('rules: a broken saved copy keeps only well-formed rules, at most 30, with values in range', () => {
  const { ctx } = rulesSandbox();
  const many = Array.from({ length: 40 }, (_, i) => rule({ id: 'x' + i }));
  assert.equal(ctx.crClean(many).length, 30);
  const out = ctx.crClean([{ id: 1 }, rule({ id: 'a', k: 'nope' }), 'z', rule({ id: 'b', v: 'x' }), rule({ id: 'c', name: '' }), rule({ id: 'd', v: 9999 }),
    rule({ id: 'e', win: { a: 600, b: 600 } }), rule({ id: 'f', k: 'geoIn', g: '' }), rule({ id: 'd' })]);
  assert.deepEqual(Array.from(out, r => r.id), ['d', 'e']);
  assert.equal(out[0].v, 300, 'speed is kept within 1 to 300');
  assert.equal(out[1].win, null, 'a window that starts and ends at the same minute is dropped');
  assert.equal(ctx.crClean(null).length, 0);
});

test('rules: a time window can run past midnight', () => {
  const { ctx } = rulesSandbox();
  const r = rule({ win: { a: 22 * 60, b: 5 * 60 } });
  const at = h => Date.parse('2026-12-29T00:00:00') + h * 3600e3;
  assert.equal(ctx.crInWin(r, at(23)), true);
  assert.equal(ctx.crInWin(r, at(3)), true);
  assert.equal(ctx.crInWin(r, at(12)), false);
});

test('rules: the first look only sets where a vehicle stands, then a rule fires on the change, once per quiet period', () => {
  const u = { id: 'u1', speed: 50 };
  const sb = rulesSandbox({ units: [u] });
  sb.save([rule()]);
  sb.ctx.crCheck(); assert.equal(sb.fired.length, 0, 'first look');
  u.speed = 90; sb.ctx.crCheck(); assert.equal(sb.fired.length, 1);
  assert.deepEqual([sb.fired[0].type, sb.fired[0].data.v, sb.fired[0].data.lim, sb.fired[0].sev], ['rule', 90, 80, 'warn']);
  u.speed = 50; sb.ctx.crCheck(); u.speed = 95; sb.now.t += 10 * 60000; sb.ctx.crCheck();
  assert.equal(sb.fired.length, 1, 'inside the 30-minute quiet period');
  u.speed = 50; sb.ctx.crCheck(); u.speed = 95; sb.now.t += 25 * 60000; sb.ctx.crCheck();
  assert.equal(sb.fired.length, 2, 'after the quiet period');
});

test('rules: nothing fires outside the time window, for a switched-off rule, for other vehicles, or without the reading', () => {
  const a = { id: 'a', speed: 0, group: 'transport' }, b = { id: 'b', speed: 0 }, c = { id: 'c', speed: 0, fuel: null };
  const sb = rulesSandbox({ units: [a, b, c], now: Date.parse('2026-12-29T12:00:00') });
  sb.save([rule({ id: 'night', win: { a: 22 * 60, b: 5 * 60 } }), rule({ id: 'off', on: false }), rule({ id: 'grp', sc: { k: 'group', v: 'transport' } }),
    rule({ id: 'fuel', k: 'fuel', v: 20 })]);
  sb.ctx.crCheck(); a.speed = b.speed = c.speed = 100; sb.ctx.crCheck();
  assert.deepEqual(sb.fired.map(e => e.unit + ':' + e.data.n), ['a:Fast'], 'only the group rule fires, for its own vehicle');
  // the night rule fires when its window opens while the vehicle is still fast
  sb.now.t = Date.parse('2026-12-29T22:01:00'); sb.ctx.crCheck();
  assert.equal(sb.fired.filter(e => e.unit === 'b').length, 1);
});

test('rules: geofence enter, engine on and no connection', () => {
  const u = { id: 'u', speed: 0, lat: 0, lon: 0, ign: false, last: Date.parse('2026-12-29T09:00:00') };
  const sb = rulesSandbox({ units: [u], geos: [{ id: 'g1', name: 'Yard', lat0: 1, lat1: 2 }] });
  sb.save([rule({ id: 'in', k: 'geoIn', g: 'g1', name: 'Yard in' }), rule({ id: 'ig', k: 'ign', name: 'Start' }), rule({ id: 'of', k: 'offline', v: 30, name: 'Gone' })]);
  sb.ctx.crCheck(); u.lat = 1.5; u.ign = true; sb.ctx.crCheck();
  assert.deepEqual(sb.fired.map(e => e.data.n).sort(), ['Start', 'Yard in']);
  assert.equal(sb.fired.find(e => e.data.n === 'Yard in').data.g, 'Yard');
  u.off = true; sb.now.t += 10 * 60000; sb.ctx.crCheck(); assert.equal(sb.fired.length, 2, 'not yet 30 minutes');
  sb.now.t += 25 * 60000; sb.ctx.crCheck(); assert.equal(sb.fired.length, 3);
});

test('rules: e-mail and device commands are shown but cannot be chosen, and the page says where rules run', () => {
  const block = app.slice(app.indexOf('/* ---------- Customer rules (Jimi item 2)'), app.indexOf('/* ---------- Overrides ---------- */'));
  assert.equal((block.match(/name="crAct" disabled/g) || []).length, 2);
  assert.match(block, /موقوف في المنصة/);
  assert.match(block, /طالما الصفحة مفتوحة/);
  assert.doesNotMatch(block, /api\(|fetch\(|sendCmd|command\(/, 'a rule never sends anything to a device or the server');
  assert.match(block, /BKEYS\.push\('dtp-crules'\)/, 'rules are in the backup file');
});

// Review findings 122 to 129 on #72.
test('rules made in the simulation keep their own saved copy (126)', () => {
  const sb = rulesSandbox();
  sb.save([rule()]);
  assert.ok('dtp-demo-crules' in sb.store && !('dtp-crules' in sb.store));
  assert.equal(sb.ctx.crList().length, 1);
  sb.ctx.S.source = 'live';
  assert.equal(sb.ctx.crList().length, 0, 'the live vehicles do not get the simulation rule');
  assert.match(app, /'dtp-demo-docs','dtp-demo-crules'\]/, 'the simulation reset clears its rules too');
});

test('rules: "engine on and standing" starts counting again after a gap or a lost connection (125)', () => {
  const u = { id: 'u', speed: 0, ign: true, live: true, run: true }; // live: idling only when the engine is known to run (Dec 31)
  const sb = rulesSandbox({ units: [u] });
  sb.save([rule({ k: 'idle', v: 15, name: 'Idle' })]);
  sb.ctx.crCheck();
  sb.now.t += 60 * 60000; sb.ctx.crCheck();
  assert.equal(sb.fired.length, 0, 'an hour unseen (the computer slept) is not counted as standing');
  for (let i = 0; i < 16; i++) { sb.now.t += 60000; sb.ctx.crCheck(); }
  assert.equal(sb.fired.length, 1, 'fires after 15 minutes that were seen');
  const v = { id: 'v', speed: 0, ign: true, live: true, run: true };
  const sb2 = rulesSandbox({ units: [v] });
  sb2.save([rule({ k: 'idle', v: 15, name: 'Idle' })]);
  for (let i = 0; i < 10; i++) { sb2.now.t += 60000; sb2.ctx.crCheck(); }
  v.off = true; sb2.now.t += 60000; sb2.ctx.crCheck(); v.off = false;
  for (let i = 0; i < 10; i++) { sb2.now.t += 60000; sb2.ctx.crCheck(); }
  assert.equal(sb2.fired.length, 0, 'the minutes before the vehicle dropped off are not added to those after');
});

function usageSandbox() {
  const block = app.slice(app.indexOf('/* Usage reports:'), app.indexOf('var _useLive=liveRep'));
  const store = {};
  const ctx = { REPS: {}, T: a => a, num: (v, d) => (v == null || !isFinite(v) ? '—' : String(Number(v).toFixed(d || 0))), fDT: t => 'D' + t, fT: t => new Date(t).toISOString().slice(11, 16),
    ymd: t => new Date(t).toISOString().slice(0, 10), lsRaw: (k, v) => (v === undefined ? store[k] ?? null : (store[k] = v)), Object, String, Math, isFinite, parseFloat };
  vm.createContext(ctx); vm.runInContext(block, ctx);
  return { ctx, store };
}

test('unused vehicles: a silent device is "no data", not 0 km, and missing engine hours show as a dash (122)', () => {
  const { ctx } = usageSandbox();
  const R0 = { days: ['2026-12-28', '2026-12-29'] };
  const list = [{ name: 'Parked', km: 0.2, eng: 0 }, { name: 'Silent', km: null, eng: null, nodata: true, last: 5 }, { name: 'NoHours', km: 0, eng: null }, { name: 'Moved', km: 40, eng: 3 }];
  const r = ctx.useRows('unused', R0, list);
  assert.deepEqual(Array.from(r.rows, x => x[0]), ['Parked', 'NoHours', 'Silent'], 'real unused first, then unknown hours, then no data');
  const silent = r.rows.find(x => x[0] === 'Silent');
  assert.deepEqual(Array.from(silent.slice(1, 3)), ['—', '—'], 'no distance or hours are written for a device that sent nothing');
  assert.match(silent[4], /لا توجد بيانات من الجهاز/);
  assert.equal(r.rows.find(x => x[0] === 'NoHours')[2], '—');
  const low = ctx.useRows('lowuse', R0, list.concat([{ name: 'Slow', km: 10, eng: null }, { name: 'Ran', km: 0.5, eng: 2 }]));
  assert.deepEqual(Array.from(low.rows, x => x[0]), ['Slow', 'Ran'], 'no-data and unused vehicles are never low use');
  assert.equal(low.rows[0][3], '—');
  const live = app.slice(app.indexOf('var _useLive=liveRep'), app.indexOf('var _useDemo=demoRep'));
  assert.match(live, /nodata:true/);
  assert.match(live, /eng:engHrsRow\(r,fx\)/, 'hours are unknown when Traccar has no hour counter for the device, and Baseera\'s own where the ignition does not follow the key');
  assert.match(app, /function engHrsRow\(r,fx\)\{var f=fx&&fx\[r\.deviceId\];if\(f\)return f\.h;if\(r\._dh!=null\)return r\._dh;return \(\+r\.startHours\|\|0\)>0/);
});

test('the low-use limit is kept per account (127)', () => {
  const { ctx, store } = usageSandbox();
  store['dtp-lowkm'] = '77';
  assert.equal(ctx.lowKm(), 77);
  assert.doesNotMatch(app, /'dt-lowkm'/);
});

test('attendance shows the date of a last movement on a later day (129)', () => {
  const { ctx } = usageSandbox();
  const a = Date.parse('2026-12-28T22:00:00Z'), b = Date.parse('2026-12-29T01:30:00Z');
  const r = ctx.attendRows([{ name: 'T1', a, b, km: 12 }]);
  assert.equal(r.rows[0][1], '2026-12-28');
  assert.equal(r.rows[0][3], '01:30 (2026-12-29)');
});

test('replay with the staff key asks one day at a time and says when a day is cut at the points limit (123)', async () => {
  const block = app.slice(app.indexOf('function rpFetch('), app.indexOf('function rpClean('));
  const calls = [];
  const ctx = { S: { source: 'live', via: 'key' }, T: a => a, num: v => String(v), fDT: t => new Date(t).toISOString(),
    api: q => { calls.push([q.from, q.to]); const n = calls.length === 2 ? 20000 : 3; const t0 = Date.parse(q.from);
      return Promise.resolve({ points: Array.from({ length: n }, (_, i) => ({ time: new Date(t0 + i * 1000).toISOString(), lat: 1, lon: 2, speedKmh: 0 })) }); },
    Promise, Date, Math, isFinite };
  vm.createContext(ctx); vm.runInContext(block, ctx);
  const from = Date.parse('2026-12-23T00:00:00Z');
  const P = await ctx.rpFetch({ devId: 7 }, from, from + 3 * 86400000);
  assert.equal(calls.length, 3, 'one request per day');
  assert.equal(P.length, 20006);
  assert.equal(P.cut, from + 86400000 + 19999 * 1000, 'the cut is where the full day stops');
  assert.match(ctx.rpCutMsg(P.cut), /المسار ناقص/);
  assert.equal(ctx.rpCutMsg(null), '');
});

test('removing a compared vehicle recolours its dot (124) and the area list follows the refresh (128)', () => {
  assert.match(app, /function rpRecolor\(\)\{[^}]*querySelector\('\.rdot'\)/);
  assert.match(app, /var _areaRefresh=refreshAll;refreshAll=function/);
});
