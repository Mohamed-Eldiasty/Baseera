// Request B (Dec 30): no screen says "simulation only" or "not available" in live. The dashboard's last 7 days, smart insights
// and the running cost read real data only (the tracking server's daily summary, the devices' last readings, work orders and
// document dates); screens that need hardware or a database table say plainly what they need. Fake data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { startTraccar, startBaseera } from './helpers.mjs';

const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
const between = (a, b) => { const i = app.indexOf(a); assert.ok(i > 0, a); const j = app.indexOf(b, i + a.length); assert.ok(j > i, b); return app.slice(i, j); };
const fnOf = name => { const at = app.indexOf('function ' + name + '('); assert.ok(at > 0, name); return app.slice(at, app.indexOf('\n', at)); };
const ymd = ms => { const d = new Date(ms); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const DAY = 864e5, noon = off => { const d = new Date(); d.setHours(12, 0, 0, 0); return new Date(d.getTime() - off * DAY).toISOString(); };

function ctxFor(extra = {}) {
  const units = [{ id: 'L1', devId: 1, name: 'Truck A1', last: Date.now(), live: { attributes: {} }, volt: 26.5 },
    { id: 'L2', devId: 2, name: 'Truck B1', last: Date.now() - 2 * DAY, live: { attributes: {} }, volt: 10.9 }];
  const ctx = { units, GEN: 1, S: { source: 'live', via: 'session', view: 'insights', fuelPrice: 2.33 }, EQ: { lv: 11.5 }, MTL: { gen: 1, wo: [] },
    DOCS: [], docState: () => 'ok', docDate: () => null, cuvHas: () => true, eqDtc: () => '', eqHeavy: () => false,
    T: (a, b) => b, num: (v, d) => (+v).toFixed(d || 0), fk: v => String(Math.round(v)), ymd, Date, Math, Object, Array, String, isFinite, ...extra };
  vm.createContext(ctx);
  vm.runInContext(between('var HD={', 'function hdAgain(') + '\n' + between('function insightsLive(', 'function rInsightsLive('), ctx);
  return ctx;
}
const daily = () => { const rows = []; for (let i = 0; i < 14; i++) {
  rows.push({ deviceId: 1, startTime: noon(i), distance: (i < 7 ? 100 : 50) * 1000, engineHours: 5 * 3600000, spentFuel: i < 7 ? 20 : 5 });
  rows.push({ deviceId: 2, startTime: noon(i), distance: 0, engineHours: 0, spentFuel: 0 }); } return rows; };

test('the last 7 days add up the daily summary by calendar day; a fuel reading of 0 is no reading', () => {
  const ctx = ctxFor(); ctx.HD.rows = daily(); ctx.HD.gen = 1;
  const A = ctx.hdAgg(0, 7), P = ctx.hdAgg(7, 7);
  assert.equal(A.days.length, 7); assert.equal(A.days[6], ymd(Date.now()), 'the last bar is today');
  assert.equal(Math.round(A.T.km), 700); assert.equal(Math.round(P.T.km), 350);
  assert.equal(A.T.fuel, 140); assert.equal(A.T.eng, 35); assert.ok(A.fuel);
  assert.equal(A.U[2].km, 0, 'Truck B1 travelled nothing');
  ctx.HD.rows = daily().map(r => ({ ...r, spentFuel: 0 }));
  assert.equal(ctx.hdAgg(0, 7).fuel, false, 'devices that send no fuel reading give no fuel figure');
  ctx.HD.rows = [{ deviceId: 1, distance: 9000 }, null];
  assert.equal(ctx.hdAgg(0, 7).T.km, 0, 'a row with no day is left out, not guessed');
});

test('smart insights in live list only what the data shows', () => {
  const opened = new Date(Date.now() - 10 * DAY).toISOString();
  const ctx = ctxFor({ eqDtc: l => l === ctxFor().units[0].live ? '' : '', MTL: { gen: 1, wo: [{ id: 'WO-7', deviceId: 1, status: 'open', opened }, { id: 'WO-8', deviceId: 1, status: 'closed', opened }] },
    DOCS: [['ins', 'تأمين', 'Insurance']], docState: d => d === 'soon' ? 'soon' : 'ok', docDate: u => u.devId === 1 ? 'soon' : null });
  ctx.units[0].live = { attributes: {}, x: 1 }; ctx.eqDtc = l => l.x ? 'P0300' : '';
  ctx.HD.rows = daily(); ctx.HD.gen = 1;
  const items = ctx.insightsLive(), t = items.map(x => x.t).join('\n'), d = items.map(x => x.d).join('\n');
  assert.match(t, /1 devices sent nothing for 24 hours/); assert.match(d, /Truck B1/);
  assert.match(t, /1 vehicles are sending fault codes now/); assert.match(d, /Truck A1: P0300/);
  assert.match(t, /1 vehicles have supply voltage below 11\.5 V/);
  assert.match(t, /1 work orders open for more than 7 days/); assert.match(d, /WO-7/); assert.doesNotMatch(d, /WO-8/);
  assert.match(t, /1 documents expired or expiring/);
  assert.match(t, /1 vehicles did not move in the last 7 days/);
  assert.match(t, /Distance this week is up 100%/);
  assert.match(t, /Fuel per 100 km went up 100%/, '20 L per 100 km against 10');
  assert.doesNotMatch(t + d, /sav|risk|%.*probab|SAR/i, 'no saving, risk or money estimate');
  const quiet = ctxFor(); quiet.units[1].last = Date.now(); quiet.units[1].volt = 12.6;
  assert.equal(quiet.insightsLive().length, 0, 'before the history loads, nothing is made up');
});

test('the running cost counts only fuel the device reported and the cost entered on work orders', () => {
  const html = {}, el = id => ({ set innerHTML(v) { html[id] = v; }, get innerHTML() { return html[id]; }, onchange: null, onclick: null });
  const els = {}, $ = sel => els[sel] || (els[sel] = el(sel));
  let resolve; const rep = new Promise(r => { resolve = r; });
  const ctx = ctxFor({ $, repGet: () => rep, mlLoad() {}, kpi: (i, v, l) => '<kpi ' + l + '=' + v + '>', sar: v => (+v).toFixed(2) + ' SAR', ic: () => '', esc: String, csv() {},
    rTco() { ctx.rTcoLive(); },
    MTL: { gen: 1, wo: [{ id: 'A', deviceId: 1, opened: new Date().toISOString(), cost: 400, downtimeH: 3 }, { id: 'B', deviceId: 2, opened: new Date().toISOString(), cost: null },
      { id: 'C', deviceId: 1, opened: new Date(Date.now() - 60 * DAY).toISOString(), cost: 999 }] } });
  ctx.S.view = 'tco';
  vm.runInContext(between('var TCL={', '\n/* ---------- Smart insights & predictive maintenance'), ctx);
  ctx.rTcoLive();
  assert.match(html['#v-tco'], /Loading/);
  resolve([{ deviceId: 1, distance: 1000000, engineHours: 20 * 3600000, spentFuel: 300 }, { deviceId: 2, distance: 50000, engineHours: 0, spentFuel: 0 }]);
  return rep.then(() => new Promise(r => setImmediate(r))).then(() => {
    const h = html['#v-tco'];
    assert.match(h, /<kpi Fuel cost=699\.00 SAR>/, '300 L × 2.33');
    assert.match(h, /<kpi Work order cost=400\.00 SAR>/, 'only work orders opened in the period, and only a cost someone entered');
    assert.match(h, /1 work orders have no cost entered/);
    assert.match(h, /<td><b>Truck B1<\/b><\/td><td>50\.0<\/td><td>0\.0<\/td><td>—<\/td><td>—<\/td>/, 'no fuel reading shows a dash, not 0');
    assert.match(h, /1\.10 SAR\/km/, '(699 + 400) / 1000 km');
    assert.match(h, /Purchase price, insurance, depreciation and tyres are not counted/);
    assert.doesNotMatch(h, /demo|simulat/i);
  });
});

test('no live screen points to the simulation any more', () => {
  const live = [between("function dWeek(", "\n"), fnOf('rInsights'), fnOf('rTco'), fnOf('rDriverApp'), between('function rTrips(', 'genTrips()'),
    between('function rCam(', 'var all=camEvents()'), between('function rCold(', 'if(CCsel'), between('function rColdLive(', '\nfunction rCold(')];
  for (const s of live) assert.doesNotMatch(s, /وضع المحاكاة|demo mode|simulation|غير متاح|not available/i, s.slice(0, 60));
  assert.match(app, /في الوضع المباشر يُضاف الجهاز من «تركيب الأجهزة»/);
  assert.match(app, /data-go="registry">'\+ic\('registry'\)/);
  assert.match(app, /if\(S\.source!=='demo'\)h\+='<div class="card"><h3>'\+T\('المستخدمون والصلاحيات'.*data-go="companies"/);
  assert.match(app, /وأوامر الجهاز عن بُعد موقوفة في المنصة\./);
  assert.match(app, /وغير مرتبطة بمنصة "تم" التابعة لـ "علم"/);
  assert.doesNotMatch(app, /"تم" التابعة لـ "علم" قريبًا/);
  assert.doesNotMatch(app, /الإضافة والتعديل متاحة في وضع المحاكاة فقط/);
  assert.doesNotMatch(app, /نموذج — يتطلب خادم مصادقة/);
});

test('cold chain in live shows the probe readings devices send, and leaves the device temperature out', () => {
  const html = {}, ctx = { units: [
    { name: 'Reefer 1', live: { attributes: { temp1: -18.4, humidity: 61, deviceTemp: 35 }, lastUpdate: new Date().toISOString() } },
    { name: 'Truck 2', live: { attributes: { deviceTemp: 41, power: 27 } } }, { name: 'Off', live: null }],
    $: s => ({ set innerHTML(v) { html[s] = v; } }), T: (a, b) => b, esc: String, num: (v, d) => (+v).toFixed(d || 0), fDT: () => 'now', Date, Object, isFinite };
  vm.createContext(ctx); vm.runInContext(between('var CCK=', '\nfunction rCold('), ctx);
  ctx.rColdLive(); const h = html['#v-cold'];
  assert.match(h, /Reefer 1/); assert.match(h, /temp1: -18\.4/); assert.match(h, /humidity: 61/);
  assert.doesNotMatch(h, /Truck 2|deviceTemp/);
  ctx.units.splice(0, 1); ctx.rColdLive();
  assert.match(html['#v-cold'], /No device sends a temperature probe reading yet/);
});

test('daily=true reaches the tracking server on the sign-in path and on the staff key path', async () => {
  const traccar = await startTraccar(), s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port });
  try {
    const cookie = await s.login(2), from = new Date(Date.now() - 14 * DAY).toISOString(), to = new Date().toISOString();
    const r = await s.call('/api/traccar?p=' + encodeURIComponent('/reports/summary') + '&deviceId=1&from=' + from + '&to=' + to + '&daily=true', { cookie });
    assert.equal(r.status, 200); assert.ok(r.json.length >= 14 && r.json.every(x => x.startTime && x.deviceId === 1));
    assert.ok(traccar.summaryQueries.some(q => /daily=true/.test(q)));
  } finally { s.stop(); traccar.close(); }

  const urls = []; const fake = http.createServer((q, r) => { urls.push(q.url); r.setHeader('Content-Type', 'application/json'); r.end('[]'); }).listen(0);
  await new Promise(r => fake.once('listening', r));
  const { default: handler } = await import('../api/fleet.js');
  const keep = { ...process.env };
  Object.assign(process.env, { TRACCAR_URL: 'http://127.0.0.1:' + fake.address().port, DASHBOARD_KEY: 'k', TRACCAR_TOKEN: 't' });
  try {
    const res = { setHeader() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    const range = '&from=' + new Date(Date.now() - 7 * DAY).toISOString() + '&to=' + new Date().toISOString();
    await handler({ method: 'GET', url: '/api/fleet?action=summary&deviceId=1&daily=true' + range, headers: { 'x-dashboard-key': 'k' } }, res);
    await handler({ method: 'GET', url: '/api/fleet?action=summary&deviceId=1' + range, headers: { 'x-dashboard-key': 'k' } }, res);
    const sum = urls.filter(u => u.startsWith('/api/reports/summary'));
    assert.equal(sum.length, 2); assert.match(sum[0], /daily=true/); assert.doesNotMatch(sum[1], /daily/);
  } finally { process.env = keep; fake.close(); }
});
