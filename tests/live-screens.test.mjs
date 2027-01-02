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
    engHrsBadIn: id => (extra.badHours || []).includes(id), engHrsNote: fx => 'Engine hours for ' + Object.keys(fx).join(',') + ': not known (' + Object.values(fx).map(f => f.why).join(',') + ').',
    T: (a, b) => b, num: (v, d) => (+v).toFixed(d || 0), fk: v => String(Math.round(v)), ymd, Date, Math, Object, Array, String, isFinite, ...extra };
  vm.createContext(ctx);
  vm.runInContext(between('var HD={', 'function hdAgain(') + '\n' + between('function insightsLive(', 'function rInsightsLive('), ctx);
  return ctx;
}
// 15 days, today included: Truck A1 100 km a day for today and the last 7 full days, 50 km a day for the 7 before them
const daily = () => { const rows = []; for (let i = 0; i < 16; i++) {
  rows.push({ deviceId: 1, startTime: noon(i), distance: (i < 8 ? 100 : 50) * 1000, engineHours: 5 * 3600000, spentFuel: i < 8 ? 20 : 5 });
  rows.push({ deviceId: 2, startTime: noon(i), distance: 0, engineHours: 0, startHours: 0, endHours: 0, spentFuel: 0 }); } return rows; };

test('the last 7 days add up the daily summary by calendar day; a fuel reading of 0 is no reading', () => {
  const ctx = ctxFor(); ctx.HD.rows = daily(); ctx.HD.gen = 1;
  const A = ctx.hdAgg(0, 7), P = ctx.hdAgg(8, 7);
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
  assert.match(t, /1 vehicles have low supply voltage \(below 23 V on 24 V, below 11\.5 V on 12 V\)/);
  assert.match(t, /1 work orders open for more than 7 days/); assert.match(d, /WO-7/); assert.doesNotMatch(d, /WO-8/);
  assert.match(t, /1 documents expired or expiring/);
  assert.match(t, /1 vehicles did not move in the last 7 days/);
  assert.match(t, /Distance in the last 7 full days is up 100%/); assert.match(d, /700 km against 350 km in the 7 days before, for 1 vehicles/);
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
    assert.match(h, /<td><b>Truck B1<\/b><\/td><td>50\.0<\/td><td>—<\/td><td>—<\/td><td>—<\/td>/, 'no fuel or hours reading shows a dash, not 0');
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

// Review of #78 on the trial data (Dec 30): his FMC130s send startHours, endHours and engineHours all 0.
test('engine hours show a dash when no device sent an hours reading, and the total counts only vehicles with one', () => {
  const ctx = ctxFor(); ctx.HD.rows = daily().map(r => ({ ...r, engineHours: 0, startHours: 0, endHours: 0 })); ctx.HD.gen = 1;
  const A = ctx.hdAgg(0, 7);
  assert.equal(A.eng, false); assert.equal(A.T.eng, 0); assert.equal(A.U[1].en, 0);
  const html = {}; Object.assign(ctx, { hdAgain() {}, barChart: () => '<chart>', ic: () => '', dayStart: d => Date.parse(d), WD: Array.from({ length: 7 }, () => ['d', 'd']) });
  vm.runInContext(between('function dWeekLive(', '\n/* Smart insights, live'), ctx);
  Object.assign(ctx.HD, { at: Date.now(), n: 2, loading: false });
  const el = { set innerHTML(v) { html.w = v; } };
  ctx.dWeekLive(el);
  assert.match(html.w, /Engine h<\/small><b>—<\/b>/, 'unknown, not 0');
  assert.match(html.w, /If the device takes ignition from the battery voltage, the engine can show as on while the vehicle is parked/);
  ctx.HD.rows = daily().map(r => r.deviceId === 2 ? r : { ...r, engineHours: 0, startHours: 0, endHours: 0 }).concat([{ deviceId: 1, startTime: noon(0), distance: 0, startHours: 3600000, endHours: 7200000, engineHours: 3600000 }]);
  const B = ctx.hdAgg(0, 7);
  assert.equal(B.eng, true); assert.equal(B.T.eng, 1, 'only the one row with an hours reading'); assert.equal(B.U[2].en, 0);
});

test('the running cost is a dash when nothing is known, and says which part a total covers', () => {
  const html = {}, el = id => ({ set innerHTML(v) { html[id] = v; }, get innerHTML() { return html[id]; }, onchange: null, onclick: null });
  const els = {}, $ = sel => els[sel] || (els[sel] = el(sel));
  const run = (rows, wo) => { let resolve; const rep = new Promise(r => { resolve = r; });
    const ctx = ctxFor({ $, repGet: () => rep, mlLoad() {}, kpi: (i, v, l) => '<kpi ' + l + '=' + v + '>', sar: v => (+v).toFixed(2) + ' SAR', ic: () => '', esc: String, csv() {},
      rTco() { ctx.rTcoLive(); }, MTL: { gen: 1, wo } });
    ctx.S.view = 'tco';
    vm.runInContext(between('var TCL={', '\n/* ---------- Smart insights & predictive maintenance'), ctx);
    ctx.rTcoLive(); resolve(rows);
    return rep.then(() => new Promise(r => setImmediate(r))).then(() => html['#v-tco']); };
  const now = new Date().toISOString(), none = [{ deviceId: 1, distance: 400000, engineHours: 0, spentFuel: 0 }, { deviceId: 2, distance: 0, engineHours: 0, spentFuel: 0 }];
  return run(none, [{ id: 'A', deviceId: 1, opened: now, cost: null }]).then(h => {
    assert.match(h, /<kpi Running cost=—>/, 'no fuel reading and no cost entered: not 0 SAR');
    assert.match(h, /<kpi Fuel cost=—>/); assert.match(h, /<kpi Work order cost=—>/);
    assert.doesNotMatch(h, /0\.00 SAR/);
    assert.match(h, /<td><b>Truck A1<\/b><\/td><td>400\.0<\/td><td>—<\/td><td>—<\/td><td>—<\/td><td>1<\/td><td>—<\/td><td>—<\/td><td><b>—<\/b><\/td><td>—<\/td>/);
    assert.match(h, /There is no fuel reading and no cost entered on work orders, so the running cost is not known/);
    assert.match(h, /Engine hours show only when the device sends them/);
    return run(none, [{ id: 'A', deviceId: 1, opened: now, cost: 250 }]);
  }).then(h => {
    assert.match(h, /<kpi Running cost \(work orders only\)=250\.00 SAR>/);
    assert.match(h, /<b>250\.00 SAR<\/b><div class="small muted">work orders only<\/div>/);
    assert.match(h, /0\.63 SAR\/km/, '250 / 400 km');
    return run([{ deviceId: 1, distance: 400000, engineHours: 0, spentFuel: 100 }], []);
  }).then(h => {
    assert.match(h, /<kpi Running cost \(fuel only\)=233\.00 SAR>/);
    assert.match(h, /fuel only<\/div>/);
  });
});

test('a vehicle that sent nothing in the period is not listed as not moving, and a road vehicle goes by distance alone', () => {
  const ctx = ctxFor(); ctx.units.push({ id: 'L3', devId: 3, name: '497-30-test', last: null, live: null, volt: null });
  ctx.HD.rows = daily().map(r => r.deviceId === 2 ? { ...r, engineHours: 6 * 3600000 } : r); ctx.HD.gen = 1;
  let items = ctx.insightsLive(), still = items.find(x => /did not move/.test(x.t));
  assert.match(still.t, /^1 vehicles/); assert.equal(still.d, 'Truck B1', 'ignition read on all week while parked: still listed');
  assert.match(items.find(x => /sent nothing for 24 hours/.test(x.t)).d, /497-30-test/, 'the silent device is in the first item only');
  ctx.eqHeavy = u => u.devId === 2; items = ctx.insightsLive();
  assert.ok(!items.some(x => /did not move/.test(x.t)), 'a machine with known engine hours worked');
  ctx.units[1].last = Date.now() - 9 * DAY; ctx.eqHeavy = () => false; items = ctx.insightsLive();
  assert.ok(!items.some(x => /did not move/.test(x.t)), 'silent for 9 days: only the 24-hour item');
});

test('the week comparison uses the last 7 full days against the 7 before, for vehicles with data in both', () => {
  const ctx = ctxFor(); ctx.units.push({ id: 'L3', devId: 3, name: 'New truck', last: Date.now(), live: { attributes: {} }, volt: 26 });
  const rows = daily();
  rows.push({ deviceId: 1, startTime: noon(0), distance: 5000 * 1000, engineHours: 0, spentFuel: 900 });
  for (let i = 1; i <= 7; i++) rows.push({ deviceId: 3, startTime: noon(i), distance: 900 * 1000, engineHours: 0, spentFuel: 300 });
  ctx.HD.rows = rows; ctx.HD.gen = 1;
  const W = ctx.hdWeeks(ctx.units);
  assert.equal(W.n, 1, 'the new truck has no week before, and Truck B1 did not move'); assert.equal(Math.round(W.a), 700); assert.equal(Math.round(W.p), 350);
  assert.equal(W.af, 140); assert.equal(W.pf, 35);
  const t = ctx.insightsLive().map(x => x.t + ' ' + x.d).join('\n');
  assert.match(t, /Distance in the last 7 full days is up 100%/, "today's part day and the new truck change nothing");
  assert.match(t, /20\.0 L\/100 km in the last 7 full days against 10\.0 before, for 1 vehicles that send fuel/);
});

test('low supply voltage follows the 24 V and 12 V rule unless the company set its own limit', () => {
  const ctx = ctxFor(); ctx.HD.gen = 0;
  ctx.units[0].volt = 22.4; ctx.units[1].volt = 12.2; ctx.units[1].last = Date.now();
  let lo = ctx.insightsLive().find(x => /supply voltage/.test(x.t));
  assert.match(lo.t, /^1 vehicles have low supply voltage/); assert.equal(lo.d, 'Truck A1 22.4 V', '22.4 V on a 24 V system is low, 12.2 V on 12 V is not');
  ctx.units[0].volt = 27.9; assert.ok(!ctx.insightsLive().some(x => /supply voltage/.test(x.t)), 'a 24 V vehicle at 27.9 V is not low against an 11.5 V default');
  ctx.EQ = { lvSet: true, lv: 12.5 }; lo = ctx.insightsLive().find(x => /supply voltage/.test(x.t));
  assert.match(lo.t, /^1 vehicles have supply voltage below 12\.5 V/); assert.equal(lo.d, 'Truck B1 12.2 V');
  const set = v => { const c = { S: { via: 'session', view: 'x' }, EQ: { gen: -1, lv: null }, GEN: 1, stGet: () => Promise.resolve({ settings: { lowVoltage: v } }) };
    vm.createContext(c); vm.runInContext(fnOf('eqLv'), c); c.eqLv(); return new Promise(r => setImmediate(r)).then(() => c.EQ); };
  return set(12.5).then(E => { assert.equal(E.lvSet, true); assert.equal(E.lv, 12.5);
    return set(null); }).then(E => { assert.equal(E.lvSet, false, 'no company limit: the 24 V and 12 V rule'); });
});

// Dec 31 trial of #78 with his sign-in: today's figures came out as dashes in live, and running cost showed no engine hours
const fnBlock = name => { const at = app.indexOf('function ' + name + '('); assert.ok(at > 0, name); return app.slice(at, app.indexOf('\nfunction ', at + 10)); };
function dashCtx(rows) {
  const html = {}, ctx = ctxFor({ $: s => ({ set innerHTML(v) { html[s] = v; } }), kpi: (i, v, l) => '<kpi ' + l + '=' + v + '>', counts: () => ({}), unack: () => 0, faults: () => [],
    SC: {}, stName: s => s, TYPES: { device: { cons: 30 } }, esc: String });
  ctx.S.view = 'dash'; ctx.S.shiftH = 10;
  vm.runInContext(fnBlock('dTop'), ctx);
  ctx.hdLoad = () => {}; ctx.hdAgain = () => {}; ctx.engOwnToday = () => ({ h: 0, n: 0, out: 0 });
  if (rows) Object.assign(ctx.HD, { rows, gen: 1, at: Date.now(), n: 2, loading: false });
  return { ctx, html };
}

test('the dashboard shows today\'s distance, hours, utilisation and fuel from the daily summary in live', () => {
  const { ctx, html } = dashCtx(daily());
  ctx.dTop();
  const h = html['#dTop'];
  assert.match(h, /<kpi Distance today=100 km>/, 'Truck A1 100 km today, Truck B1 none');
  assert.match(h, /<kpi Engine hours today=5\.0 h>/);
  assert.match(h, /<kpi Utilization=50%>/, '5 h against a 10 h shift, for the one vehicle that sent hours');
  assert.match(h, /<kpi Fuel used=20 L>/); assert.doesNotMatch(h, /est\./, 'reported fuel, not an estimate');
  assert.match(h, /<kpi Fuel cost today=47 SAR>/, '20 L × 2.33');
  assert.match(h, /from 1 vehicles that sent an hours reading/); assert.match(h, /engine can show as on while the vehicle is parked/);
  assert.equal(ctx.units[0].distToday, undefined, 'the unit is not written to, so no screen turns it into estimated fuel or a driver score');
});

test('today\'s hours, utilisation and fuel stay dashes in live when no device sent them, and distance waits for the summary', () => {
  const { ctx, html } = dashCtx(null);
  ctx.dTop();
  assert.match(html['#dTop'], /<kpi Distance today=—>/); assert.match(html['#dTop'], /Loading today's figures/);
  ctx.HD.err = 'timeout'; ctx.HD.gen = 1; ctx.dTop();
  assert.match(html['#dTop'], /Could not load today's figures: timeout/);
  const z = dashCtx(daily().map(r => ({ ...r, engineHours: 0, startHours: 0, endHours: 0, spentFuel: 0 })));
  z.ctx.dTop();
  const h = z.html['#dTop'];
  assert.match(h, /<kpi Distance today=100 km>/);
  for (const k of ['Engine hours today', 'Utilization', 'Fuel used', 'Fuel cost today']) assert.match(h, new RegExp('<kpi ' + k + '=—>'), k);
  assert.match(h, /Fuel shows only when a device sends a fuel reading/);
});

test('the daily summary is asked for a few vehicles at a time, so one answer stays small for a large fleet', async () => {
  const calls = [], ctx = ctxFor({ repGet: (k, q) => { calls.push(q); return Promise.resolve(q.deviceId.split(',').map(id => ({ deviceId: +id }))); } });
  const ids = Array.from({ length: 800 }, (_, i) => i + 1);
  const rows = await ctx.repDaily(ids, 'a', 'b', 30);
  assert.equal(calls.length, 8, '100 vehicles × 30 days = 3,000 rows per answer');
  assert.ok(calls.every(q => q.daily === true && q.from === 'a' && q.to === 'b'));
  assert.equal(rows.length, 800); assert.equal(new Set(rows.map(r => r.deviceId)).size, 800);
  calls.length = 0; await ctx.repDaily([1, 2], 'a', 'b', 15); assert.equal(calls.length, 1);
});

test('running cost adds engine hours up day by day, and says when some days had no hours reading', () => {
  const html = {}, el = id => ({ set innerHTML(v) { html[id] = v; }, get innerHTML() { return html[id]; }, onchange: null, onclick: null });
  const els = {}, $ = sel => els[sel] || (els[sel] = el(sel));
  const asked = [];
  const days = [{ deviceId: 1, distance: 100000, engineHours: 5 * 3600000, spentFuel: 20 }, { deviceId: 1, distance: 80000, engineHours: 4 * 3600000, spentFuel: 0 },
    { deviceId: 1, distance: 60000, engineHours: 0, startHours: 0, endHours: 0 }, { deviceId: 2, distance: 0, engineHours: 0 }];
  let resolve; const rep = new Promise(r => { resolve = r; });
  const ctx = ctxFor({ $, repGet: (k, q) => { asked.push(q); return rep; }, mlLoad() {}, kpi: (i, v, l) => '<kpi ' + l + '=' + v + '>', sar: v => (+v).toFixed(2) + ' SAR', ic: () => '', esc: String, csv() {},
    rTco() { ctx.rTcoLive(); }, MTL: { gen: 1, wo: [] } });
  ctx.S.view = 'tco';
  vm.runInContext(between('var TCL={', '\n/* ---------- Smart insights & predictive maintenance'), ctx);
  ctx.rTcoLive();
  assert.equal(asked[0].daily, true, '30 days come day by day');
  resolve(days);
  return rep.then(() => new Promise(r => setImmediate(r))).then(() => {
    const h = html['#v-tco'];
    assert.match(h, /Truck A1<\/b><\/td><td>240\.0<\/td><td>9\.0<\/td>/, 'Truck A1: 5 h + 4 h, the day with no reading left out; distance over all 3 days');
    assert.match(h, /1 vehicles have days when they moved without an hours reading/);
    assert.match(h, /<kpi Fuel cost=46\.60 SAR>/, '20 L × 2.33, a 0 reading is no reading');
    ctx.TCL.key = ''; ctx.TCL.days = 365; asked.length = 0; ctx.rTcoLive();
    assert.equal(asked[0].daily, undefined, '365 days: one row per vehicle');
  });
});

test('running cost leaves out the engine hours of a vehicle whose ignition reading does not follow the key, and says why', () => {
  const html = {}, el = id => ({ set innerHTML(v) { html[id] = v; }, get innerHTML() { return html[id]; }, onchange: null, onclick: null });
  const els = {}, $ = sel => els[sel] || (els[sel] = el(sel));
  let resolve; const rep = new Promise(r => { resolve = r; });
  const ctx = ctxFor({ $, repGet: () => rep, mlLoad() {}, kpi: (i, v, l) => '<kpi ' + l + '=' + v + '>', sar: v => (+v).toFixed(2) + ' SAR', ic: () => '', esc: String, csv() {},
    rTco() { ctx.rTcoLive(); }, MTL: { gen: 1, wo: [] }, badHours: [1] });
  ctx.S.view = 'tco';
  vm.runInContext(between('var TCL={', '\n/* ---------- Smart insights & predictive maintenance'), ctx);
  ctx.rTcoLive();
  resolve([{ deviceId: 1, distance: 100000, engineHours: 23.9 * 3600000, startHours: 1, endHours: 9e7 }, { deviceId: 2, distance: 50000, engineHours: 3 * 3600000, startHours: 1, endHours: 9e7 }]);
  return rep.then(() => new Promise(r => setImmediate(r))).then(() => {
    const h = html['#v-tco'];
    assert.match(h, /Truck A1<\/b><\/td><td>100\.0<\/td><td>—<\/td>/, 'the 23.9 h from the wrong ignition reading are not shown');
    assert.match(h, /Truck B1<\/b><\/td><td>50\.0<\/td><td>3\.0<\/td>/);
    assert.match(h, /Engine hours for 1: not known \(long\)/);
  });
});

test('texts no longer send him to the tracking server for things done in Baseera or on the device', () => {
  for (const s of ['اربط السائقين في خادم التتبع', 'قراءة CAN مضبوطة في خادم التتبع', 'ضبط إرسال DTC في خادم التتبع', 'من شاشة الأجهزة أو في خادم التتبع',
    'تُضاف من بيانات الجهاز في خادم التتبع', 'الحسابات نفسها تُنشأ في خادم التتبع', 'كما سُجّلت على كل جهاز في خادم التتبع', 'راجع قائمة الأجهزة المدعومة في خادم التتبع'])
    assert.ok(!app.includes(s), s);
  assert.ok(app.includes("'customers','العملاء'"), 'the customers screen the companies text names exists');
  assert.ok(app.includes("'devices','حالة الأجهزة'") && app.includes("'onboard','تركيب الأجهزة'"), 'the device screens the SIM text names exist');
});
