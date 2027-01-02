// Item 8: equipment use in one day. The day splits into running and moving, running and stopped, off and unknown, and
// always adds up to 24 hours; a device outage is unknown, never off; use is against a daily target per vehicle type, and
// a type with no target shows no percentage. A company only sees its own vehicles and keeps its own targets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { splitDay, useOf, cleanTargets, stateOf, GAP_ON_MIN, GAP_OFF_MIN } from '../api/_equipment.js';
import { dayOf } from '../api/_view-equipment.js';
import { startTraccar, startBaseera, freshDatabase } from './helpers.mjs';

const DAY = '2026-12-27T21:00:00.000Z'; // 28 Dec in Riyadh
const at = (min, ignition, motion, speed = 0) => ({ fixTime: new Date(Date.parse(DAY) + min * 60000).toISOString(), speed, attributes: { ignition, ...(motion === undefined ? {} : { motion }) } });
const sum = x => Math.round((x.moving + x.idle + x.standing + x.off + x.unknown) * 100) / 100;

test('a day with no positions is 24 hours unknown', () => {
  assert.deepEqual(splitDay([], DAY), { moving: 0, idle: 0, standing: 0, off: 0, unknown: 24 });
});

test('the state between two positions is the earlier one, and the day starts from the position before it', () => {
  const x = splitDay([at(-30, false, false), at(60, true, true), at(70, true, true), at(80, true, false), at(90, false, false)], DAY);
  // off 00:00-00:60 is cut at the 90-minute gap from -30 -> 60 minutes; moving 20 min; ignition on and stopped 10 min, with
  // no engine speed sent: standing, not idle (finding 102); off 90 min after the last
  assert.deepEqual(x, { moving: 0.33, idle: 0, standing: 0.17, off: 2.5, unknown: 21 });
  assert.equal(sum(x), 24);
});

test('a device outage is unknown, never off', () => {
  // engine off at 00:00, then nothing until 10:00: only the usual 90-minute gap is off
  const x = splitDay([at(0, false, false), at(600, false, false)], DAY);
  assert.equal(x.off, GAP_OFF_MIN / 60 * 2); assert.equal(x.unknown, 24 - x.off);
  // running and moving, then silence for an hour: 15 minutes moving, the rest unknown
  const y = splitDay([at(0, true, true), at(60, true, true)], DAY);
  assert.equal(y.moving, Math.round((GAP_ON_MIN + GAP_ON_MIN) / 60 * 100) / 100);
  assert.equal(sum(y), 24);
});

test('a position that does not say the ignition is unknown; speed decides moving when motion is not sent', () => {
  assert.equal(stateOf({ attributes: {} }), 'unknown');
  assert.equal(stateOf({ speed: 10, attributes: { ignition: true } }), 'moving');
  // Review finding 102: ignition alone is not proof the engine runs
  assert.equal(stateOf({ speed: 1, attributes: { ignition: true } }), 'standing');
  assert.equal(stateOf({ speed: 0, attributes: { ignition: true, rpm: 0 } }), 'standing');
  assert.equal(stateOf({ speed: 0, attributes: { ignition: true, rpm: 800 } }), 'idle');
  assert.equal(stateOf({ speed: 0, attributes: { ignition: true, engineLoad: 30 } }), 'idle');
  assert.equal(stateOf({ speed: 0, attributes: { ignition: true, io85: 900 } }, 'FMC130'), 'idle', 'the model\'s own io for engine speed');
  assert.equal(stateOf({ speed: 0, attributes: { ignition: true, io85: 0 } }, 'FMC130'), 'standing');
  assert.equal(stateOf({ speed: 0, attributes: { ignition: false, rpm: 800 } }), 'off');
  const x = splitDay([{ fixTime: DAY, attributes: {} }, { fixTime: at(10).fixTime, attributes: {} }], DAY);
  assert.equal(x.unknown, 24);
});

test('positions after the day do not count, and every day adds up to 24', () => {
  const list = []; for (let m = -60; m < 1500; m += 2) list.push(at(m, m % 300 < 200, m % 300 < 120));
  const x = splitDay(list, DAY);
  assert.equal(sum(x), 24); assert.ok(x.unknown < 0.1, JSON.stringify(x));
});

test('a type with no target shows no percentage, and targets are checked', () => {
  assert.equal(useOf({ moving: 4, idle: 1 }, null), null);
  assert.equal(useOf({ moving: 4, idle: 1 }, 10), 50);
  assert.deepEqual(cleanTargets({ truck: 10, excavator: '8.2', pony: 5, crane: '' }), { truck: 10, excavator: 8 });
  assert.throws(() => cleanTargets({ truck: 30 })); assert.throws(() => cleanTargets({ truck: 0 }));
});

test('only full past days, up to 31 days back', () => {
  const now = Date.parse('2026-12-28T12:00:00Z'); // 15:00 in Riyadh
  assert.deepEqual(dayOf('', now), { day: '2026-12-27', start: Date.parse('2026-12-26T21:00:00Z') });
  assert.throws(() => dayOf('2026-12-28', now), /أمس/);
  assert.throws(() => dayOf('2026-11-01', now));
  assert.throws(() => dayOf('27-12-2026', now));
});

async function suite(t, env) {
  const traccar = await startTraccar();
  const s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const [admin, a, b, viewer] = await Promise.all([1, 2, 3, 4].map(s.login));
  const ok = async (path, body) => { const r = await s.call(path, { cookie: admin, body }); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
  const { day, start } = dayOf('');
  const p = (dev, min, ig, mo) => ({ deviceId: dev, fixTime: new Date(start + min * 60000).toISOString(), speed: 0, attributes: { ignition: ig, motion: mo } });
  traccar.route = [p(1, 0, true, true), p(1, 10, true, true), p(1, 20, true, false), p(1, 30, false, false), p(2, 0, true, true)];
  const get = cookie => s.call('/api/equipment?date=' + day, { cookie });
  await t.test('each company sees its own vehicles, split into 24 hours', async () => {
    const coA = (await ok('/api/tenants', { op: 'save', tenant: { name: 'Co A' } })).id, coB = (await ok('/api/tenants', { op: 'save', tenant: { name: 'Co B' } })).id;
    await ok('/api/tenants', { op: 'member', userId: 2, tenantId: coA, role: 'tenant_admin' });
    await ok('/api/tenants', { op: 'member', userId: 4, tenantId: coA, role: 'viewer' });
    await ok('/api/tenants', { op: 'member', userId: 3, tenantId: coB, role: 'tenant_admin' });
    const ra = (await get(a)).json;
    assert.deepEqual(ra.rows.map(r => r.deviceId), [1]);
    assert.deepEqual(ra.rows[0].split, { moving: 0.33, idle: 0, standing: 0.17, off: 1.5, unknown: 22 });
    assert.equal(ra.rows[0].use, null, 'no target yet'); assert.equal(ra.canEdit, true);
    assert.deepEqual((await get(b)).json.rows.map(r => r.deviceId), [2]);
    assert.equal((await get(viewer)).json.canEdit, false);
  });
  await t.test('targets are per company, and only its admin or fleet manager sets them', async () => {
    const save = (cookie, targets) => s.call('/api/equipment', { cookie, body: { op: 'targets', targets } });
    assert.equal((await save(viewer, { other: 2 })).status, 403);
    assert.equal((await save(admin, { other: 2 })).status, 403, 'targets belong to a company');
    assert.equal((await save(a, { other: 99 })).status, 400);
    assert.equal((await save(a, { other: 2 })).status, 200);
    const ra = (await get(a)).json;
    assert.equal(ra.rows[0].target, 2); assert.equal(ra.rows[0].use, 17, '20 min moving of a 2-hour target; ignition on and standing is not use (102)'); assert.deepEqual(ra.targets, { other: 2 });
    assert.equal((await get(b)).json.rows[0].target, null, 'B keeps its own targets');
    assert.equal((await get(admin)).json.rows.length, 2);
  });
  await t.test('a vehicle the server could not read shows no figures', async () => {
    traccar.routeBroken = true;
    const r = (await get(a)).json; traccar.routeBroken = false;
    assert.equal(r.partial, true); assert.equal(r.rows[0].split, null);
  });
}
test('equipment use: JSON file', t => suite(t, {}));
test('equipment use: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  suite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_equip_test') }));

test('the screen shows hours, «بدون هدف» for a type with no target, and no percentage for it', async () => {
  const { readFileSync } = await import('node:fs'), vm = await import('node:vm');
  const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
  const code = app.slice(app.indexOf('var EU={day:null'), app.indexOf('function euTargets('));
  const c = vm.createContext({ T: a => a, esc: x => String(x), num: v => String(v), cuvHas: () => true, S: { via: 'session' }, GEN: 1, Date });
  vm.runInContext(code, c);
  c.EU.j = { rows: [{ deviceId: 1, name: 'A1', type: 'truck', target: null, use: null, split: { moving: 1, idle: 0.5, off: 2, unknown: 20.5 } },
    { deviceId: 2, name: 'B1', type: 'crane', target: 8, use: 19, split: { moving: 1, idle: 0.5, off: 2, unknown: 20.5 } },
    { deviceId: 3, name: 'C1', type: 'other', target: 8, use: null, split: null }] };
  const h = c.euBody();
  assert.match(h, /بدون هدف/); assert.match(h, /<b>19%<\/b>/); assert.match(h, /تعذّرت القراءة/);
  assert.equal((h.match(/%<\/b>/g) || []).length, 1, 'only the type with a target has a percentage');
  assert.match(app, /eqLive\(\)\+eqUse\(\)\+/, 'the card is on the live equipment screen');
});
