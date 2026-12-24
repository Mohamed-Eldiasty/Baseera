// Review finding 2: answers must stay under Vercel's 4.5 MB limit however many records a fleet builds up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startTraccar, startBaseera, freshDatabase } from './helpers.mjs';
import { compactTrack } from '../api/_tracking.js';

const LIMIT = 4.5e6, DAY = 864e5;
const items = Array.from({ length: 12 }, (_, i) => ['Check item number ' + i + ' with a long enough label', i % 5 !== 0]);
const inspection = (n, when) => ({ id: 'IN-' + n, deviceId: 1 + (n % 2), by: 'Inspector name', date: new Date(when).toISOString(), items, notes: 'note '.repeat(20) });

async function suite(t, env) {
  const traccar = await startTraccar(), s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const [admin, a] = await Promise.all([1, 2].map(s.login));
  const now = Date.now();

  await t.test('setup: 9,000 inspections in the last 20 days, plus old open and closed work orders and loads', async () => {
    for (let k = 0; k < 2; k++) {
      const inspections = Array.from({ length: 4500 }, (_, i) => inspection(k * 4500 + i, now - ((k * 4500 + i) % 20) * DAY - i * 1000));
      const r = await s.call('/api/store', { cookie: admin, body: { op: 'import', data: { inspections } } });
      assert.equal(r.status, 200, r.text);
    }
    const old = '2025-01-10T08:00:00.000Z';
    const workOrders = [{ id: 'WO-OLD-OPEN', deviceId: 1, type: 'CM', status: 'open', opened: old, desc: 'still open' },
      { id: 'WO-OLD-DONE', deviceId: 1, type: 'CM', status: 'closed', opened: old, closed: old, desc: 'done long ago' }];
    const loads = [{ id: 'L-1', deviceId: 1, date: new Date(now).toISOString(), tonnage: 20 }];
    assert.equal((await s.call('/api/store', { cookie: admin, body: { op: 'import', data: { workOrders, loads } } })).status, 200);
  });

  await t.test('the main answer stays under the limit and says what was cut short', async () => {
    const r = await s.call('/api/store', { cookie: admin });
    assert.equal(r.status, 200);
    assert.ok(r.text.length < LIMIT, `answer is ${r.text.length} bytes`);
    assert.ok(r.text.length < 3.2e6, 'within the budget');
    assert.equal(r.json.more?.inspections, true);
    assert.ok(r.json.inspections.length > 1000 && r.json.inspections.length < 9000);
    assert.deepEqual(r.json.workOrders.map(x => x.id), ['WO-OLD-OPEN'], 'old open work stays in view, old closed work waits for its page');
    assert.deepEqual(r.json.loads, [], 'loads are not sent with the screens');
    assert.equal(r.json.window.days, 31);
    const newest = r.json.inspections.map(x => x.date).sort().at(-1);
    assert.ok(newest >= new Date(now - DAY).toISOString(), 'the newest records come first');
  });

  await t.test('older records come by page, each page under the limit', async () => {
    const first = (await s.call('/api/store', { cookie: admin })).json.inspections;
    const oldest = first.map(x => x.date).sort()[0];
    const p = await s.call('/api/store?c=inspections&before=' + encodeURIComponent(oldest), { cookie: admin });
    assert.equal(p.status, 200);
    assert.ok(p.text.length < LIMIT);
    assert.ok(p.json.records.length > 0 && p.json.records.every(x => x.date < oldest));
    const done = await s.call('/api/store?c=workOrders&before=2026-01-01T00:00:00Z', { cookie: admin });
    assert.ok(done.json.records.some(x => x.id === 'WO-OLD-DONE'));
    assert.deepEqual((await s.call('/api/store?c=loads', { cookie: a })).json.records.map(x => x.id), ['L-1']);
    assert.equal((await s.call('/api/store?c=nope', { cookie: a })).status, 400);
    assert.deepEqual((await s.call('/api/store?c=leads', { cookie: a })).json.records, [], 'leads stay with staff');
  });

  await t.test('a longer window is allowed up to a year', async () => {
    const r = await s.call('/api/store?days=9999', { cookie: admin });
    assert.equal(r.json.window.days, 366);
    assert.ok(r.json.workOrders.some(x => x.id === 'WO-OLD-OPEN'));
  });
}

test('answer size: JSON file', t => suite(t, {}));
test('answer size: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  suite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_size_test') }));

test('a week of positions every 5 seconds fits in one answer', () => {
  const pos = i => ({ time: new Date(Date.UTC(2026, 11, 1) + i * 5000).toISOString(), valid: true, latitude: 26.4207123 + i / 1e6, longitude: 50.0888123, speedKmh: 51, course: 91, ignition: true });
  const list = Array.from({ length: 7 * 7200 }, (_, i) => pos(i));
  list.push({ ...pos(1), valid: false });
  const r = compactTrack(list, 20000);
  assert.equal(r.total, 7 * 7200);
  assert.ok(r.count <= 20001 && r.thinned);
  assert.equal(r.points[0][0], list[0].time);
  assert.equal(r.points.at(-1)[0], list[7 * 7200 - 1].time, 'the last fix is kept');
  assert.ok(JSON.stringify(r).length < 1.6e6);
});
