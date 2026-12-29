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
    st: u => (u.off ? 'offline' : u.speed > 3 ? 'moving' : 'stopped'), gpsLost: () => false,
    inGeo: (g, lat) => lat >= g.lat0 && lat <= g.lat1,
    addEv: (u, type, data) => { const e = { unit: u.id, type, data }; fired.push(e); return e; },
    toast: () => {}, beep: () => {}, evText: () => 'base', geoCheck: () => {}, rAlerts: () => {}, $: () => null, $$: () => [], ic: () => '',
    Date: class extends Date { constructor(...a) { super(...(a.length ? a : [now.t])); } static now() { return now.t; } },
    JSON, Math, Number, String, Array, Object, isFinite, console
  };
  vm.createContext(ctx); vm.runInContext(block, ctx);
  return { ctx, store, fired, now, save: list => { store['dtp-crules'] = JSON.stringify(list); } };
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
  assert.match(block, /مقفل في النسخة التجريبية/);
  assert.match(block, /طالما الصفحة مفتوحة/);
  assert.doesNotMatch(block, /api\(|fetch\(|sendCmd|command\(/, 'a rule never sends anything to a device or the server');
  assert.match(block, /BKEYS\.push\('dtp-crules'\)/, 'rules are in the backup file');
});
