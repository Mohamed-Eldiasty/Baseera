// Review findings 61 (rest), 67, 68 and 69 on e0e2558: each checked by running the page's own code with stand-ins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const fn = (src, name) => { const at = src.indexOf('function ' + name + '('); assert.ok(at > 0, name); return src.slice(at, src.indexOf('\n', at)); };
const J = x => JSON.stringify(x);

test('67: reports ask Traccar 50 vehicles at a time and join every answer in order, so a fleet over 50 is complete', async () => {
  const at = app.indexOf('function repGet(action,base){'), src = app.slice(at, app.indexOf('function repGet1(', at));
  const calls = [], ctx = { repGet1: (a, b) => { calls.push(b.deviceId.split(',').length); return Promise.resolve(b.deviceId.split(',').map(Number)); } };
  vm.createContext(ctx); vm.runInContext(src, ctx);
  const ids = Array.from({ length: 120 }, (_, i) => i + 1);
  const rows = await ctx.repGet('summary', { deviceId: ids.join(','), from: 'a', to: 'b' });
  assert.equal(J(calls.sort((a, b) => b - a)), J([50, 50, 20]));
  assert.equal(J(Array.from(rows)), J(ids), 'every vehicle, in order');
  calls.length = 0; await ctx.repGet('trips', { deviceId: '1,2,3' }); assert.equal(J(calls), J([3]), 'a small fleet is one request');
  const live = fn(app, 'liveRep');
  assert.doesNotMatch(live, /slice\(0,50\)/, 'no vehicles cut off');
  assert.match(readFileSync(new URL('../api/fleet.js', import.meta.url), 'utf8'), /const MAX_DEVICES = 50;/, 'the server keeps its limit per request');
});

test('69: a new rental contract takes the highest number in use plus one, never a number another contract has', () => {
  const ctx = { RT: { list: [] } }; vm.createContext(ctx); vm.runInContext(fn(app, 'nextRa'), ctx);
  assert.equal(ctx.nextRa(), 'RA-7001');
  ctx.RT.list = [{ id: 'RA-7007' }, { id: 'RA-7002' }]; assert.equal(ctx.nextRa(), 'RA-7008', 'two contracts, one numbered 7007');
  ctx.RT.list = [{ id: 'RA-7003' }, null, { id: 'bad' }]; assert.equal(ctx.nextRa(), 'RA-7004');
  assert.doesNotMatch(app, /'RA-'\+\(7001\+RT\.list\.length\)/);
});

test('68: with storage blocked, the platform is asked once per click, then the page stops and says so instead of reloading', () => {
  const at = index.indexOf('  var pSub="fleet"'), src = index.slice(at, index.indexOf('  window.DTSITE='));
  const el = { textContent: '', hidden: true }, tabs = [{ dataset: { p: 'fleet' }, classList: { toggle() {} }, setAttribute() {} }, { dataset: { p: 'live' }, classList: { toggle() {} }, setAttribute() {} }];
  let shown = 'demo', asks = 0, onload = null;
  const frame = { addEventListener: (_, f) => { onload = f; }, src: '' };
  const api = { source: () => shown, setSource: () => { asks++; }, go() {} }; // blocked storage: the mode never changes
  const ctx = { $: s => s === '#p-frame' ? frame : el, $$: () => tabs, frameApi: () => api }; vm.createContext(ctx); vm.runInContext(src + ';this.setPlatform=setPlatform;', ctx);
  ctx.setPlatform('live'); onload(); onload(); onload(); onload();
  assert.equal(asks, 1, 'asked once, then stopped');
  assert.equal(el.hidden, false, 'the note shows');
  assert.equal(el.textContent, 'Trackstations · المنصة', 'the title matches the demo the frame still shows');
  shown = 'live'; asks = 0; ctx.setPlatform('live'); assert.equal(asks, 0); assert.equal(el.hidden, true, 'a working switch clears the note');
  assert.match(index, /id="p-nostore" role="alert" hidden/);
});

test('61: broken saved geofences, inspections and alert rules are dropped instead of stopping the page', () => {
  const store = {}, ctx = { S: { source: 'live' }, DEF_GEO: [{ id: 'd' }], GEOK: () => 'g', MK: k => k, ls: k => store[k] };
  vm.createContext(ctx);
  vm.runInContext([fn(app, 'arr'), fn(app, 'okGeo'), fn(app, 'loadGeo'), fn(app, 'loadInsp')].join('\n'), ctx);
  store.g = { not: 'a list' }; assert.equal(J(ctx.loadGeo()), '[]');
  store.g = [null, 5, { kind: 'c', lat: 1, lon: 2, r: 100 }, { kind: 'c', lat: 'x' }, { kind: 'p', pts: [[1, 2], [3, 4], [5, 6]] }, { kind: 'p', pts: null }];
  assert.equal(ctx.loadGeo().length, 2);
  delete store.g; assert.equal(J(ctx.loadGeo()), '[]', 'live with nothing saved: no sample geofences');
  store['dtp-insp'] = [null, {}, { t: 1, fails: [] }]; assert.equal(ctx.loadInsp().length, 1);
  const r0 = app.indexOf('var R={'), rsrc = app.slice(r0, app.indexOf('function saveRules', r0));
  for (const saved of [null, [1], { idle: null, harsh: 5, overLight: { on: false, v: 'x' }, drain: { v: 33 } }]) {
    const c = { ls: () => saved }; vm.createContext(c); vm.runInContext(rsrc + ';this.R=R;', c);
    assert.equal(typeof c.R.idle.on, 'boolean'); assert.equal(c.R.harsh.on, true);
    if (saved && !Array.isArray(saved)) { assert.equal(J(c.R.overLight), J({ on: false, v: 120 })); assert.equal(J(c.R.drain), J({ on: true, v: 33 })); assert.equal(c.R.harsh.v, undefined); }
  }
});

test('the platform administrator\'s account line says every vehicle is shown', () => {
  assert.match(app, /S\.user&&S\.user\.admin\?T\('حساب إدارة المنصة: تظهر كل المركبات\.'/);
});
