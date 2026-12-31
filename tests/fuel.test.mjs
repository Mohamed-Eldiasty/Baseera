// Comparison item 11: refuels and suspected fuel drains in one day, from the readings the device sent. Litres when the
// device sends litres, otherwise percent; nothing is turned into litres by guess. A fall while driving is fuel used, not a
// drain; one jumpy reading is not an event; a change while the device was silent is shown and marked. A company only
// sees its own vehicles, and a vehicle that sends no fuel reading shows no events.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fuelSeries, fuelEvents, smooth } from '../api/_fuel.js';
import { dayOf } from '../api/_view-equipment.js';
import { startTraccar, startBaseera, freshDatabase } from './helpers.mjs';

const T0 = Date.parse('2026-12-27T21:00:00.000Z');
const at = (min, attrs, { speed = 0, motion, lat = 24.7, lon = 46.7, dev } = {}) => ({ ...(dev ? { deviceId: dev } : {}),
  fixTime: new Date(T0 + min * 60000).toISOString(), speed, latitude: lat, longitude: lon,
  attributes: { ...(motion === undefined ? {} : { motion }), ...attrs } });
// one reading a minute; level(m) gives the value at minute m
const run = (from, to, level, key = 'fuel', opts = {}) => Array.from({ length: to - from + 1 }, (_, i) => at(from + i, { [key]: level(from + i) }, opts(from + i)));
const still = () => ({ motion: false }), moving = () => ({ motion: true, speed: 30 });
const kinds = r => r.events.map(e => e.kind + ':' + e.amount).join(' ');

test('litres when the device sends litres, percent when it sends only the level, nothing otherwise', () => {
  assert.equal(fuelSeries([at(0, { fuel: 120 }), at(1, { fuelLevel: 40 })]).unit, 'L');
  assert.equal(fuelSeries([at(0, { fuelLevel: 40 }), at(1, { fuelLevel: 41 })]).unit, '%');
  const none = fuelSeries([at(0, { ignition: true }), at(1, { fuelLevel: 140 })]);
  assert.equal(none.unit, null, 'a level above 100% is out of range and not used'); assert.equal(none.points.length, 0);
  assert.equal(fuelEvents(none).events.length, 0);
  assert.equal(smooth([50, 50, 90, 50, 50]).join(), '50,50,50,50,50', 'one jumpy reading is smoothed away');
});

test('a refuel and a drain while standing still are found, with amount, levels and place', () => {
  const pos = run(0, 120, m => m < 30 ? 100 : m < 35 ? 100 + (m - 29) * 40 : m < 80 ? 300 : 260, 'fuel', still);
  const r = fuelEvents(fuelSeries(pos));
  assert.equal(kinds(r), 'refuel:200 drain:-40');
  const [f, d] = r.events;
  assert.equal(f.before, 100); assert.equal(f.after, 300); assert.equal(f.unit, 'L'); assert.equal(f.lat, 24.7);
  assert.equal(d.acrossGap, false);
});

test('a fall while driving is fuel used, not a drain; a passing jump is not an event', () => {
  const driving = run(0, 60, m => 300 - m, 'fuel', moving);
  assert.equal(fuelEvents(fuelSeries(driving)).events.length, 0);
  const jump = run(0, 30, m => m === 10 || m === 11 ? 330 : 300, 'fuel', still);
  assert.equal(fuelEvents(fuelSeries(jump)).events.length, 0, 'two readings up and straight back');
  const small = run(0, 60, m => m < 30 ? 300 : 290, 'fuel', still);
  assert.equal(fuelEvents(fuelSeries(small)).events.length, 0, '10 litres is under the threshold');
});

test('percent devices use 5%, and a change while the device was silent is marked', () => {
  // parked: one reading an hour; the level drops 12% between 02:00 and 03:00
  const pos = [0, 60, 120, 180, 240, 300].map(m => at(m, { fuelLevel: m <= 120 ? 60 : 48 }, { motion: false, lat: m === 120 ? 25 : 24 }));
  const r = fuelEvents(fuelSeries(pos));
  assert.equal(kinds(r), 'drain:-12');
  assert.equal(r.events[0].unit, '%');
  const gap = [0, 1, 2, 3, 200, 201, 202, 203].map(m => at(m, { fuelLevel: m < 100 ? 60 : 48 }, { motion: false, lat: m === 3 ? 25.5 : 24 }));
  const g = fuelEvents(fuelSeries(gap), { span: 240 });
  assert.equal(g.events[0].acrossGap, true); assert.equal(g.events[0].lat, 25.5, 'the last place before the silence');
  const last = [0, 1, 2, 3, 4].map(m => at(m, { fuelLevel: m < 4 ? 60 : 40 }, { motion: false }));
  assert.equal(fuelEvents(fuelSeries(last)).events.length, 0, 'no reading after it yet, so it is not shown');
});

async function suite(t, env) {
  const traccar = await startTraccar();
  const s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const [admin, a, b] = await Promise.all([1, 2, 3].map(s.login));
  const { day, start } = dayOf('');
  const p = (dev, min, attrs) => ({ deviceId: dev, fixTime: new Date(start + min * 60000).toISOString(), speed: 0, latitude: 24.7, longitude: 46.7, attributes: { motion: false, ...attrs } });
  traccar.route = [
    ...Array.from({ length: 40 }, (_, i) => p(1, 600 + i, { fuelLevel: i < 20 ? 30 : 70 })), // device 1 (FMC130): +40%
    ...Array.from({ length: 10 }, (_, i) => p(2, 600 + i, { ignition: true })), // device 2: no fuel reading
  ];
  const get = cookie => s.call('/api/fuel?date=' + day, { cookie });
  await t.test('each company sees its own vehicles; a device with no fuel reading shows none', async () => {
    const ra = (await get(a)).json;
    assert.deepEqual(ra.rows.map(r => r.deviceId).join(), '1');
    assert.equal(ra.rows[0].unit, '%'); assert.equal(kinds(ra.rows[0]), 'refuel:40');
    const rb = (await get(b)).json;
    assert.equal(rb.rows.map(r => r.deviceId).join(), '2');
    assert.equal(rb.rows[0].status, 'no-fuel-data'); assert.equal(rb.rows[0].events.length, 0);
    assert.equal((await get(admin)).json.rows.length, 2);
  });
  await t.test('only full past days', async () => {
    const today = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
    assert.equal((await s.call('/api/fuel?date=' + today, { cookie: a })).status, 400);
    assert.equal((await s.call('/api/fuel?date=' + day)).status, 401);
  });
  await t.test('a vehicle the server could not read shows no figures', async () => {
    traccar.routeBroken = true;
    const r = (await get(a)).json; traccar.routeBroken = false;
    assert.equal(r.partial, true); assert.equal(r.rows[0].status, 'failed'); assert.equal(r.rows[0].events.length, 0);
  });
}
test('fuel events: JSON file', t => suite(t, {}));
test('fuel events: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  suite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_fuel_test') }));

test('the fuel screen shows the day\'s events with amount, levels and place, and says when no device sends fuel', async () => {
  const { readFileSync } = await import('node:fs'), vm = await import('node:vm');
  const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
  const code = app.slice(app.indexOf('var FU={day:null'), app.indexOf('function fuCard('));
  const c = vm.createContext({ T: a => a, esc: x => String(x), num: (v, d) => String(Math.round(v * 10) / 10), fT: () => '10:00', near: () => 'الرياض', S: { via: 'session' }, GEN: 1, Date, Array });
  vm.runInContext(code, c);
  c.FU.j = { part: 0, parts: 1, size: 500, total: 3, rows: [
    { deviceId: 1, name: 'A1', status: 'ok', unit: 'L', events: [{ kind: 'drain', start: '2026-12-28T01:00:00Z', end: '2026-12-28T01:20:00Z', before: 300, after: 260, amount: -40, unit: 'L', lat: 24, lon: 46, acrossGap: true }] },
    { deviceId: 2, name: 'B1', status: 'no-fuel-data', unit: null, events: [] },
    { deviceId: 3, name: 'C1', status: 'failed', unit: null, events: [] }] };
  const h = c.fuBody();
  assert.match(h, /سحب مشتبه/); assert.match(h, /−40 لتر/); assert.match(h, /300 لتر ← 260 لتر/); assert.match(h, /الجهاز منقطع/);
  assert.match(h, /1 مركبة لم يرسل جهازها قراءة وقود/); assert.match(h, /تعذّرت قراءة 1 مركبة/);
  c.FU.j = { part: 0, parts: 1, rows: [{ deviceId: 2, name: 'B1', status: 'no-fuel-data', unit: null, events: [] }] };
  assert.match(c.fuBody(), /لا يرسل أي جهاز قراءة وقود/);
  assert.match(app, /h\+\(demoF\?'':fuCard\(\)\)/, 'the card is on the live fuel screen only');
});
