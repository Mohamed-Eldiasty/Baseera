// Comparison item 14: driving hours per driver card, from Traccar trips. Work periods, continuous driving and the rest
// before each period; flags at internal default limits. An internal report, never an official document or tachograph.
import test from 'node:test';
import assert from 'node:assert/strict';
import { drivingHours } from '../api/_drivers.js';
import { startTraccar, startBaseera, freshDatabase } from './helpers.mjs';

const H = 3600000, T0 = Date.parse('2026-12-20T05:00:00Z');
const at = h => new Date(T0 + h * H).toISOString();
const trip = (deviceId, fromH, toH, key) => ({ deviceId, startTime: at(fromH), endTime: at(toH), distance: 1000, ...(key !== undefined && { driverUniqueId: key }) });

test('work periods, continuous driving and rest, with flags at the default limits', () => {
  const r = drivingHours({ trips: [
    trip(1, 0, 2, 'aa01'), trip(1, 2.25, 5, 'AA01'), trip(1, 6, 8, 'AA01'),      // one period: a 15-minute stop does not break driving
    trip(1, 16, 18, 'AA01'), trip(2, 16.5, 17.5, 'AA01'),                          // 8 hours of rest; a second vehicle at the same time counts once
    trip(1, 30, 31, 'AA01'),                                                       // 12 hours of rest
    trip(3, 0, 4, 'BB02'), trip(3, 4.5, 8.5, 'BB02'), trip(3, 9, 10.5, 'BB02'), trip(3, 11, 14, 'BB02'),
    trip(1, 40, 50, null),                                                         // no card: no one's
  ], driverOf: (c, k) => k === 'AA01' ? { id: 'D1', name: 'Ali' } : null });
  assert.equal(r.drivers.map(d => d.key).join(), 'AA01,BB02');
  const [ali, bb] = r.drivers;
  assert.equal([ali.name, ali.periods.length, ali.drivingH, ali.maxDrivingH, ali.longestStretchH, ali.shortestRestH, ali.flagged].join(), 'Ali,3,9.75,6.75,4.75,8,2');
  assert.equal(ali.periods.map(p => p.over.join('+') || '-').join(), 'stretch,rest,-');
  assert.equal(ali.periods.map(p => p.restBeforeH).join(), ',8,12', 'the rest before the first period is unknown');
  assert.equal(ali.periods[1].vehicles.join(), '1,2'); assert.equal(ali.periods[1].drivingH, 2);
  assert.equal(ali.periods.map(p => p.day).join(), '2026-12-20,2026-12-21,2026-12-21', 'the day in Riyadh time');
  assert.equal([bb.name, bb.drivingH, bb.longestStretchH, bb.periods[0].spanH, bb.periods[0].over.join('+')].join(), ',12.5,4,14,driving+span');
  assert.equal(r.rules.minRestH, 11);
});

async function suite(t, env) {
  const traccar = await startTraccar(), s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const [admin, a, b, viewer] = await Promise.all([1, 2, 3, 4].map(s.login));
  const json = async (cookie, path, body) => { const r = await s.call(path, { cookie, body }); assert.equal(r.status, 200, path + ' ' + JSON.stringify(r.json)); return r.json; };
  const span = `?from=${at(-24)}&to=${at(24)}`;
  await t.test('setup', async () => {
    const coA = (await json(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co A' } })).id, coB = (await json(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co B' } })).id;
    for (const [userId, tenantId, role] of [[2, coA, 'tenant_admin'], [4, coA, 'viewer'], [3, coB, 'tenant_admin']]) await json(admin, '/api/tenants', { op: 'member', userId, tenantId, role });
    await json(a, '/api/drivers', { op: 'save', driver: { name: 'Ali Hassan', key: 'AA01', from: '2026-12-01' } });
    traccar.trips = [trip(1, 0, 5, 'AA01'), trip(1, 13, 15, 'AA01'), trip(1, 16, 17, null), trip(2, 0, 3, 'AA01')];
  });
  await t.test('the company sees its drivers\' hours, from its own vehicles only', async () => {
    const r = await json(a, '/api/drivers' + span), d = r.hours.drivers;
    assert.equal(d.length, 1); assert.equal([d[0].name, d[0].drivingH, d[0].periods.length, d[0].flagged].join(), 'Ali Hassan,7,2,2');
    assert.equal(d[0].periods.map(p => p.over.join('+')).join(), 'stretch,rest');
    assert.ok(!JSON.stringify(r.hours).includes('"deviceId":2'));
  });
  await t.test('another company and a viewer do not see them', async () => {
    const r = await json(b, '/api/drivers' + span);
    assert.equal(r.hours.drivers.length, 1); assert.equal(r.hours.drivers[0].name, null, 'B\'s vehicle, no driver of B\'s holds that card');
    assert.ok(!JSON.stringify(r).includes('Ali'));
    assert.equal((await s.call('/api/drivers' + span, { cookie: viewer })).status, 403);
  });
}
test('driving hours: JSON file', t => suite(t, {}));
test('driving hours: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  suite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_hours_test') }));

test('the driving hours card is on the drivers screen', async () => {
  const { readFileSync } = await import('node:fs'), vm = await import('node:vm');
  const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
  assert.match(app, /h\+='<\/div>'\+dhCard\(r\)\+'<div class="card"><h3>'\+T\('قائمة السائقين'/);
  const code = app.slice(app.indexOf('var DHOVER='), app.indexOf('function drvWire('));
  const c = vm.createContext({ T: a => a, esc: x => String(x), num: v => String(v), chipH: (k, x) => '<' + k + ':' + x + '>', fDT: () => 'T', drvVeh: v => v.join('،'), DV: { open: 'D1|AA01' } });
  vm.runInContext(code, c);
  const r = { hours: { rules: { restSplitH: 7, breakMin: 30, maxStretchH: 4.5, maxDrivingH: 9, maxSpanH: 13, minRestH: 11 }, drivers: [{ key: 'AA01', driverId: 'D1', name: 'Ali', drivingH: 7, maxDrivingH: 5, longestStretchH: 5, shortestRestH: 8, flagged: 2,
    periods: [{ day: '2026-12-20', start: at(0), end: at(5), drivingH: 5, longestStretchH: 5, spanH: 5, restBeforeH: null, vehicles: [1], over: ['stretch'] }, { day: '2026-12-20', start: at(13), end: at(15), drivingH: 2, longestStretchH: 2, spanH: 2, restBeforeH: 8, vehicles: [1], over: ['rest'] }] }] } };
  const h = c.dhCard(r);
  assert.match(h, /ليس سجل تاكوجراف ولا مستندًا رسميًا/); assert.match(h, /<sv-warn:قيادة متصلة طويلة>/); assert.match(h, /<sv-warn:راحة قصيرة قبلها>/); assert.match(h, /غير معروفة/);
  assert.equal(c.dhCard({}), ''); assert.match(c.dhCard({ hours: { rules: {}, drivers: [] } }), /لا رحلات ببطاقة سائق/);
  c.DV.r = r; assert.equal(c.dhSheet().rows.length, 2);
});
