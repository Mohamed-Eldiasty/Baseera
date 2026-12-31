// Load and unload trips from a calibrated weight sensor (api/_payload-trips.js and GET /api/payload).
// Synthetic readings only: a seeded generator with engine vibration, road bumps and spikes. No real vehicle data.
// Run with: npm test   and   TEST_DATABASE_URL=postgres://... npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { tripsFrom, againstTickets, costPerTonne, thresholdKg, dayOf } from '../api/_payload-trips.js';
import { startTraccar, startBaseera, freshDatabase, registerDevice1 } from './helpers.mjs';

const IMEI = '350000000000014';
const CAL = { id: 'CAL-1', deviceId: 1, sensor: 'io9', date: '2026-12-20', emptyRaw: 1000, loadedRaw: 3000, knownLoadKg: 20000, uniqueId: IMEI, deviceName: 'Truck A1' };
const DEVICE = { imei: IMEI, name: 'Truck A1' };
const mvPerKg = 2000 / 20000;

// A seeded random number generator, so every run sees the same noise
function rng(seed) { let s = seed >>> 0; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32; }

// A day of readings every 30 s. Each trip: stand empty, load at the quarry, drive with bumps (and a short stop at a
// traffic light), unload at the site, drive back empty.
function day({ date = '2026-12-22', trips = 3, loadKg = 20000, seed = 1, startHour = 3 } = {}) {
  const r = rng(seed), out = []; let t = Date.parse(`${date}T0${startHour}:00:00Z`), lat = 24.7, lon = 46.7;
  const kgRaw = kg => CAL.emptyRaw + kg * mvPerKg;
  const vib = (mv) => (r() - 0.5) * 2 * mv;                // +- mv
  const push = (kmh, kg, noise, move = 0) => {
    let raw = kgRaw(kg) + vib(noise);
    if (kmh > 3 && r() < 0.03) raw += 2500 * (r() < 0.5 ? 1 : -1);   // a pothole: a spike of 25 t either way
    out.push({ t, lat, lon, kmh, raw: Math.round(raw) }); t += 30000; lat += move;
  };
  const stand = (min, kgFrom, kgTo, noise = 15) => { const n = min * 2; for (let i = 0; i < n; i++) push(0, kgFrom + (kgTo - kgFrom) * Math.min(1, i / Math.max(1, n - 1)), noise); };
  const ramp = (min, a, b) => { const n = min * 2; for (let i = 0; i < n; i++) push(1, a + (b - a) * i / (n - 1), 60); };
  const drive = (min, kg) => { for (let i = 0; i < min * 2; i++) push(55 + r() * 20, kg, 400, 0.004); };
  for (let i = 0; i < trips; i++) {
    stand(10, 0, 0);                    // waiting, empty
    ramp(12, 0, loadKg);                // the loader fills the body
    stand(5, loadKg, loadKg);
    drive(25, loadKg);
    stand(1.5, loadKg, loadKg, 80);     // three readings at a light, engine running
    drive(20, loadKg);
    stand(4, loadKg, loadKg);
    ramp(3, loadKg, 0);                 // tipping
    stand(6, 0, 0);
    drive(40, 0);
  }
  return out;
}

test('no usable calibration gives no trips and no number', () => {
  for (const [cal, why] of [[null, undefined], [{ ...CAL, loadedRaw: 1050 }, 'the two readings must be at least 100 apart'], [{ ...CAL, uniqueId: '999' }, 'the device IMEI changed: calibrate again']]) {
    const r = tripsFrom(day(), cal, { device: DEVICE });
    assert.equal(r.status, 'calibration_required');
    assert.equal(r.problem, why);
    for (const k of ['trips', 'days', 'totals', 'tonnes']) assert.ok(!(k in r), k);
  }
});

test('trips are counted right through vibration, potholes and a stop at a light', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const r = tripsFrom(day({ trips: 3, seed }), CAL, { device: DEVICE });
    assert.equal(r.status, 'ok');
    assert.equal(r.trips.length, 3, 'seed ' + seed);
    assert.deepEqual(r.partial, []);
    for (const t of r.trips) {
      assert.ok(Math.abs(t.deliveredKg - 20000) < 300, 'delivered ' + t.deliveredKg);
      assert.ok(t.km > 35 && t.km < 45, 'km ' + t.km);
      assert.ok(Date.parse(t.unloadAt) > Date.parse(t.loadAt));
      assert.ok(t.loadPlace.lat != null && t.unloadPlace.lat > t.loadPlace.lat);
    }
    assert.equal(r.days.length, 1);
    assert.equal(r.totals.trips, 3);
    assert.ok(Math.abs(r.totals.tonnes - 60) < 1);
    assert.ok(Math.abs(r.totals.tonKm - r.trips.reduce((s, t) => s + t.tonKm, 0)) < 0.5);
  }
});

test('a half load and a full load are both trips; a wobble below the threshold is not', () => {
  const r = tripsFrom(day({ trips: 2, loadKg: 10000 }), CAL, { device: DEVICE });
  assert.equal(r.trips.length, 2);
  assert.equal(thresholdKg(CAL), 4000);
  const small = tripsFrom(day({ trips: 2, loadKg: 3000 }), CAL, { device: DEVICE });
  assert.equal(small.trips.length, 0, 'a 3 t change is under the 4 t threshold');
});

test('a period that ends loaded, or starts loaded, keeps that trip apart and out of the totals', () => {
  const all = day({ trips: 2 }), cutEnd = all.slice(0, all.length - 140), cutStart = all.slice(70);
  const a = tripsFrom(cutEnd, CAL, { device: DEVICE });
  assert.equal(a.trips.length, 1); assert.equal(a.partial[0].kind, 'still_loaded'); assert.equal(a.totals.trips, 1);
  const b = tripsFrom(cutStart, CAL, { device: DEVICE });
  assert.equal(b.trips.length, 1); assert.equal(b.partial[0].kind, 'unload_without_load'); assert.equal(b.totals.trips, 1);
});

test('readings far outside the calibrated range are counted and left out', () => {
  const s = day({ trips: 1 }); s[5].raw = 65000; s[6].raw = 0;
  const r = tripsFrom(s, CAL, { device: DEVICE });
  assert.equal(r.trips.length, 1); assert.equal(r.outOfRange, 2);
});

test('only movement, or no sensor value, gives no_readings, never a zero', () => {
  const moving = day({ trips: 1 }).map(x => ({ ...x, kmh: 60 }));
  assert.equal(tripsFrom(moving, CAL, { device: DEVICE }).status, 'no_readings');
  const silent = day({ trips: 1 }).map(x => ({ ...x, raw: undefined }));
  assert.equal(tripsFrom(silent, CAL, { device: DEVICE }).status, 'no_readings');
});

// A day built from steps, one reading every 30 s: ['stop', readings, kgFrom, kgTo, { last, first, raw }] stands still
// (the weight changes in the middle of the stop),
// ['go', readings, kg] drives about 0.45 km a reading, ['creep', readings, kg] rolls on at 5 km/h without getting
// anywhere, ['gap', minutes] sends nothing. Light noise only.
function steps(list, seed = 9) {
  const r = rng(seed), out = []; let t = Date.parse('2026-12-22T04:00:00Z'), lat = 24.7;
  const raw = kg => Math.round(CAL.emptyRaw + kg * mvPerKg + (r() - 0.5) * 20);
  for (const [kind, n, a, b, o = {}] of list) {
    if (kind === 'gap') { t += n * 60000; continue; }
    for (let i = 0; i < n; i++) {
      // A stop changes weight in its middle part and stands settled at both ends
      const go = kind === 'go' || kind === 'creep', f = n < 2 ? 1 : Math.min(1, Math.max(0, (i / (n - 1) - 0.3) / 0.4)), kg = go ? a : a + (b - a) * f;
      let mv = o.raw ?? raw(kg);
      if (o.last && i === n - 1) mv += o.last * mvPerKg;
      if (o.first && i === 0) mv += o.first * mvPerKg;
      const drives = kind === 'go';
      out.push({ t, lat, lon: 46.7, kmh: drives ? 55 : go ? 5 : 0, raw: mv }); t += 30000; if (drives) lat += 0.004;
    }
  }
  return out;
}
const sum = r => [r.totals.trips, Math.round(r.totals.tonnes)];

test('review finding 84: a load put on in several goes, or dropped in several, counts whole', () => {
  const E = ['stop', 20, 0, 0], go = (kg, n = 60) => ['go', n, kg];
  const cases = [
    ['two buckets with a creep between', [E, ['stop', 16, 0, 10000], ['go', 1, 10000], ['stop', 24, 10000, 20000], go(20000), ['stop', 8, 20000, 20000], ['stop', 20, 20000, 0], E], [1, 20]],
    ['loaded at two places', [E, ['stop', 20, 0, 10000], go(10000, 20), ['stop', 20, 10000, 20000], go(20000), ['stop', 20, 20000, 0], E], [1, 20]],
    ['five plus five plus ten', [E, ['stop', 20, 0, 5000], go(5000, 10), ['stop', 20, 5000, 10000], go(10000, 10), ['stop', 20, 10000, 20000], go(20000), ['stop', 20, 20000, 0], E], [1, 20]],
    ['dropped at two places', [E, ['stop', 20, 0, 20000], go(20000), ['stop', 20, 20000, 10000], go(10000, 20), ['stop', 20, 10000, 0], E], [1, 20]],
    ['four drops of 5 t', [E, ['stop', 20, 0, 20000], go(20000, 20), ['stop', 20, 20000, 15000], go(15000, 20), ['stop', 20, 15000, 10000], go(10000, 20), ['stop', 20, 10000, 5000], go(5000, 20), ['stop', 20, 5000, 0], E], [1, 20]],
    ['15 t dropped, 5 kept, loaded back to 20, all dropped', [E, ['stop', 20, 0, 20000], go(20000), ['stop', 20, 20000, 5000], go(5000), ['stop', 20, 5000, 20000], go(20000), ['stop', 20, 20000, 0], E], [2, 35]],
  ];
  for (const [name, list, want] of cases) {
    const r = tripsFrom(steps(list), CAL, { device: DEVICE });
    assert.deepEqual(sum(r), want, name);
    assert.deepEqual(r.partial, [], name);
  }
  // Ton-km follows the weight on board: 10 t for the first stretch of 20 readings, 20 t for the next 60
  const two = tripsFrom(steps(cases[1][1]), CAL, { device: DEVICE }).trips[0], legKm = 0.004 * 111.2;
  assert.ok(Math.abs(two.tonKm - (10 * 20 + 20 * 60) * legKm) < 0.03 * two.tonKm, 'ton-km ' + two.tonKm);
  const back = tripsFrom(steps(cases[5][1]), CAL, { device: DEVICE }).trips;
  assert.deepEqual(back.map(t => Math.round(t.deliveredKg / 1000)), [15, 20]);
  assert.deepEqual(back.map(t => Math.round(t.loadedKg / 1000)), [20, 15], 'the second load started from the 5 t kept on board');
});

test('review finding 85: one odd reading, or a loose cable, makes no trip', () => {
  const E = ['stop', 20, 0, 0], go = ['go', 40, 0];
  const quiet = [
    ['a 2 minute stop whose last reading is 6 t high', [E, go, ['stop', 4, 0, 0, { last: 6000 }], go, E]],
    ['a 4 minute stop whose last reading is 9 t high', [E, go, ['stop', 8, 0, 0, { last: 9000 }], go, E]],
    ['a stop whose first reading is 20 t high', [E, go, ['stop', 20, 0, 0, { first: 20000 }], go, E]],
    ['a stop of 3 readings, one of them 20 t high', [E, go, ['stop', 3, 0, 0, { first: 20000 }], go, E]],
  ];
  for (const [name, list] of quiet) assert.deepEqual(sum(tripsFrom(steps(list), CAL, { device: DEVICE })), [0, 0], name);
  // A loose cable reads 5000 mV, 40 t on this calibration: listed for review, never counted
  const loose = tripsFrom(steps([E, go, ['stop', 20, 0, 0, { raw: 5000 }], go, E]), CAL, { device: DEVICE });
  assert.deepEqual(sum(loose), [0, 0]);
  assert.equal(loose.trips.length, 1); assert.deepEqual(loose.trips[0].review, ['above_limit']); assert.equal(loose.totals.review, 1);
  assert.equal(loose.reviewAboveKg, 30000, 'one and a half times the known load when no limit was entered');
  const limited = tripsFrom(steps([E, ['stop', 20, 0, 24000], go, ['stop', 20, 24000, 0], E]), { ...CAL, maxPayloadKg: 22000 }, { device: DEVICE });
  assert.deepEqual(sum(limited), [1, 24], 'an ordinary overload of 24 t on a 22 t vehicle still counts');
  // Loaded and tipped without moving: listed for review, not counted
  const still = tripsFrom(steps([E, ['stop', 20, 0, 20000], ['creep', 2, 20000], ['stop', 20, 20000, 0], E]), CAL, { device: DEVICE });
  assert.deepEqual(sum(still), [0, 0]); assert.deepEqual(still.trips[0].review, ['no_distance']);
});

test('review finding 86: a truck that leaves a minute after starting is loaded where it stood, not where it unloads', () => {
  const s = steps([['stop', 4, 0, 0], ['gap', 40], ['stop', 2, 20000, 20000], ['go', 100, 20000], ['stop', 20, 20000, 20000], ['stop', 20, 20000, 0]]);
  const r = tripsFrom(s, CAL, { device: DEVICE }), t = r.trips[0];
  assert.equal(r.totals.trips, 1);
  assert.equal(t.loadAt, new Date(s[4].t).toISOString(), 'when the truck was first seen loaded');
  assert.equal(t.loadPlace.lat, s[4].lat);
  assert.deepEqual(t.estimated, ['load']);
  assert.ok(Math.abs(t.km - 100 * 0.004 * 111.2) < 1, 'km ' + t.km);
  assert.ok(t.tonKm > 800, 't.km ' + t.tonKm);
  // With no stop at all before the weight is seen up, the load place is not known and no distance is made up
  const blind = tripsFrom(steps([['stop', 20, 0, 0], ['go', 100, 20000], ['stop', 20, 20000, 20000], ['go', 40, 20000], ['stop', 20, 20000, 0]]), CAL, { device: DEVICE }).trips[0];
  assert.deepEqual([blind.loadAt, blind.loadPlace, blind.km, blind.tonKm], [null, null, null, null]);
  assert.equal(Math.round(blind.deliveredKg / 1000), 20, 'the tonnes are still right');
});

test('days are local Saudi days, and two days give two rows', () => {
  assert.equal(dayOf(Date.parse('2026-12-22T22:30:00Z')), '2026-12-23');
  const r = tripsFrom([...day({ date: '2026-12-22', trips: 2 }), ...day({ date: '2026-12-23', trips: 3, seed: 9 })], CAL, { device: DEVICE });
  assert.deepEqual(r.days.map(d => [d.day, d.trips]), [['2026-12-22', 2], ['2026-12-23', 3]]);
});

test('the sensor tonnes sit beside the weighbridge tickets of the same day with the difference', () => {
  const rows = againstTickets([{ day: '2026-12-22', trips: 3, tonnes: 60 }, { day: '2026-12-23', trips: 1, tonnes: 20 }],
    [{ date: '2026-12-22', tonnage: 62.5, trips: 3, source: 'weighbridge', ticketNo: 'T1' }, { date: '2026-12-22', tonnage: 5, source: 'manual' },
     { date: '2026-12-24', tonnage: 20, trips: 1, source: 'weighbridge' }]);
  assert.deepEqual(rows.map(r => [r.day, r.sensorTonnes, r.ticketTonnes, r.differencePct]),
    [['2026-12-22', 60, 62.5, -4], ['2026-12-23', 20, null, null], ['2026-12-24', 0, 20, -100]]);
});

test('cost per tonne only when a cost was recorded', () => {
  const p = { fromMs: Date.parse('2026-12-22'), toMs: Date.parse('2026-12-24') };
  assert.equal(costPerTonne([{ opened: '2026-12-22', cost: null }], p, 60), null);
  assert.equal(costPerTonne([{ opened: '2026-12-22', cost: 600 }], p, 0), null);
  assert.deepEqual(costPerTonne([{ opened: '2026-12-22', cost: 600 }, { opened: '2026-12-25', cost: 999 }], p, 60), { cost: 600, workOrders: 1, perTonne: 10 });
});

// Through the server: the same synthetic day as Traccar history for Truck A1
async function suite(t, env) {
  const traccar = await startTraccar(), s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, ...env });
  t.after(() => { s.stop(); traccar.close(); });
  traccar.history = day({ trips: 3 }).map((x, i) => ({ id: 1000 + i, deviceId: 1, valid: true, latitude: x.lat, longitude: x.lon,
    speed: x.kmh / 1.852, fixTime: new Date(x.t).toISOString(), attributes: { io9: x.raw } }));
  const [admin, a, b] = await Promise.all([1, 2, 3].map(s.login));
  const json = async (cookie, path, body) => { const r = await s.call(path, { cookie, body }); assert.equal(r.status, 200, path + ' ' + JSON.stringify(r.json)); return r.json; };
  const Q = '/api/payload?deviceId=1&from=2026-12-22T00:00:00.000Z&to=2026-12-23T00:00:00.000Z';

  await t.test('without a calibration the answer is calibration_required, with no number', async () => {
    const coA = (await json(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co A' } })).id;
    const coB = (await json(admin, '/api/tenants', { op: 'save', tenant: { name: 'Co B' } })).id;
    await json(admin, '/api/tenants', { op: 'member', userId: 2, tenantId: coA, role: 'tenant_admin' });
    await json(admin, '/api/tenants', { op: 'member', userId: 3, tenantId: coB, role: 'tenant_admin' });
    await registerDevice1(json, admin, coA);   // finding 87: only a registered vehicle can be calibrated
    const r = await json(a, Q);
    assert.equal(r.status, 'calibration_required');
    assert.ok(!('trips' in r) && !('totals' in r));
  });

  await t.test('with a calibration: three trips, and a weighbridge ticket beside them', async () => {
    const { uniqueId, deviceName, ...cal } = CAL;
    assert.equal((await s.call('/api/store', { cookie: a, body: { op: 'put', changes: [{ c: 'calibrations', r: cal }] } })).status, 200);
    assert.equal((await s.call('/api/store', { cookie: a, body: { op: 'put', changes: [{ c: 'loads', r: { id: 'LD-1', deviceId: 1, date: '2026-12-22', tonnage: 61, trips: 3, source: 'weighbridge', ticketNo: 'T-9' } }] } })).status, 200);
    // Finding 88: a ticket of the day before the period does not show beside it
    assert.equal((await s.call('/api/store', { cookie: a, body: { op: 'put', changes: [{ c: 'loads', r: { id: 'LD-0', deviceId: 1, date: '2026-12-21', tonnage: 40, trips: 2, source: 'weighbridge', ticketNo: 'T-8' } }] } })).status, 200);
    const r = await json(a, Q);
    assert.equal(r.status, 'ok', JSON.stringify(r).slice(0, 300));
    assert.equal(r.totals.trips, 3);
    assert.equal(r.calibration.id, 'CAL-1');
    assert.equal(r.tickets[0].ticketTonnes, 61);
    assert.ok(r.tickets[0].differencePct != null && Math.abs(r.tickets[0].differencePct) < 3);
    assert.deepEqual(r.tickets.map(x => x.day), ['2026-12-22'], 'not the 21st');
    assert.equal(r.thresholdKg, 4000);
  });

  await t.test('review finding 87: a vehicle not registered to a company shows no trips', async () => {
    const r = await json(b, '/api/payload?deviceId=2&from=2026-12-22T00:00:00.000Z&to=2026-12-23T00:00:00.000Z');
    assert.equal(r.status, 'calibration_required'); assert.ok(!('trips' in r));
  });

  await t.test('another company gets nothing for this vehicle; bad input is refused', async () => {
    assert.equal((await s.call(Q, { cookie: b })).status, 404);
    assert.equal((await s.call('/api/payload?deviceId=1&from=2026-12-01T00:00:00Z&to=2026-12-22T00:00:00Z', { cookie: a })).status, 400, 'over 7 days');
    assert.equal((await s.call('/api/payload?deviceId=x&from=2026-12-22T00:00:00Z&to=2026-12-23T00:00:00Z', { cookie: a })).status, 400);
    assert.equal((await s.call(Q)).status, 401);
  });

  await t.test('a period that ends before the calibration has none', async () => {
    const r = await json(a, '/api/payload?deviceId=1&from=2026-12-10T00:00:00.000Z&to=2026-12-11T00:00:00.000Z');
    assert.equal(r.status, 'calibration_required');
  });
}

test('payload view: JSON file', t => suite(t, {}));
test('payload view: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  suite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_payload_test') }));

test('the screen asks for calibration and shows no number without one, and exports beside the tickets', async () => {
  const { readFileSync } = await import('node:fs');
  const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
  const block = app.slice(app.indexOf("if(r.status==='calibration_required')return h+"), app.indexOf("if(r.status==='no_readings')"));
  assert.match(block, /T\('تحتاج معايرة','Calibration Required'\)/);
  assert.doesNotMatch(block, /num\(|\.tonnes|tonKm/, 'no figure on the calibration_required screen');
  assert.match(app, /fetch\('api\/payload\?deviceId='/);
  assert.match(app, /xlsxOut\('weighbridge-'\+nm,ptTicketHead\(\),ptTicketRows\(PT\.r\)\)/);
  assert.match(app, /ليس نسبة دقة معتمدة للحساس/);
});

test('review findings 85, 86 and 88: the trips screen marks trips to review and unknown places, and says the threshold', async () => {
  const { readFileSync } = await import('node:fs'), vm = await import('node:vm');
  const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
  const code = app.slice(app.indexOf('function ptTime(v)'), app.indexOf('function ptTicketHead()'));
  const ctx = { T: a => a, fDT: t => new Date(t).toISOString() }; vm.createContext(ctx); vm.runInContext(code, ctx);
  const trips = [{ loadAt: null, loadPlace: null, unloadAt: '2026-12-22T08:00:00Z', unloadPlace: { lat: 24.8, lon: 46.7 }, deliveredKg: 20000, km: null, tonKm: null, estimated: ['load'] },
    { loadAt: '2026-12-22T05:00:00Z', loadPlace: { lat: 24.7, lon: 46.7 }, unloadAt: '2026-12-22T06:00:00Z', unloadPlace: { lat: 24.8, lon: 46.7 }, deliveredKg: 42000, km: 20, tonKm: 840, review: ['above_limit'] }];
  const rows = ctx.ptTripRows({ trips });
  assert.equal(ctx.ptTripHead().length, rows[0].length);
  assert.deepEqual([rows[0][0], rows[0][5], rows[0][6], rows[0][7]], ['', '', '', 'مكان التحميل غير معروف'], 'no made-up time or distance');
  assert.equal(rows[1][7], 'للمراجعة: أثقل مما تحمله المركبة');
  const screen = app.slice(app.indexOf('function ptH(p)'), app.indexOf('function ptBind(p)'));
  assert.match(screen, /tt\.review\?/); assert.match(screen, /r\.thresholdKg/); assert.match(screen, /t\.km==null\?'—'/);
});

