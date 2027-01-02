// The alert rules judged round the clock (api/_rules.js). Every device and reading here is MADE UP for the test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { judge, quiet, rulesOf, engineCheck, engineStateOf, recordOf, speedRuleOf, DEFAULT_RULES, FRESH_MS } from '../api/_rules.js';

const NOW = Date.parse('2027-01-02T08:00:00Z'), MIN = 60000;
const truck = { id: 901, name: 'Made-up truck', category: 'truck', lastUpdate: new Date(NOW).toISOString(), attributes: { engineSource: 'in1' } };
// A receiver position, speed in knots as the receiver sends it
const pos = (ago, { kmh = 0, in1, ign, power, fuel, temp1, valid = true } = {}) => ({ id: NOW - ago, deviceId: truck.id, valid, latitude: 26.4, longitude: 50.1,
  speed: kmh / 1.852, deviceTime: new Date(NOW - ago).toISOString(), attributes: { in1, ignition: ign, power, fuelLevel: fuel, temp1 } });
const R = (over = {}) => rulesOf({ ...DEFAULT_RULES, ...over });
const engine = { source: 'in1', onV: null };
// Runs a series of records through one state, each read as it arrives ("now" is the record's own time plus a few seconds)
function run(list, rules = R(), opt = {}) {
  const s = {}, out = [];
  for (const p of list) out.push(...judge(s, truck, p, rules, { engine, check: { sys: 24 }, ...opt, now: NOW - (NOW - Date.parse(p.deviceTime)) + 5000 }));
  return { s, out };
}

test('saved rules are cleaned: unknown keys dropped, values out of range fall back to the default', () => {
  const r = rulesOf({ idle: { on: false, v: 99999 }, overTruck: { v: 80 }, hack: { on: true }, lowVolt: { on: true, v24: 24.44, v12: 40 }, temp: { on: true, v: 'x' } });
  assert.equal(r.idle.on, false); assert.equal(r.idle.v, 10);
  assert.equal(r.overTruck.v, 80); assert.equal(r.overTruck.on, true);
  assert.equal('hack' in r, false);
  assert.deepEqual(r.lowVolt, { on: true, v12: null, v24: 24.4 });
  assert.equal(r.temp.v, null);
  assert.deepEqual(rulesOf(null), DEFAULT_RULES); assert.deepEqual(rulesOf([1]), DEFAULT_RULES);
});

test('speed rule by class, as on the alerts screen', () => {
  assert.equal(speedRuleOf('excavator'), 'overHeavy'); assert.equal(speedRuleOf('tanker'), 'overTruck'); assert.equal(speedRuleOf('car'), 'overLight');
  assert.equal(speedRuleOf(undefined), 'overLight');
});

test('overspeed: one alert per episode, the episode ends 5 km/h under the limit', () => {
  const { out } = run([pos(10 * MIN, { kmh: 95 }), pos(9 * MIN, { kmh: 100 }), pos(8 * MIN, { kmh: 88 }), pos(7 * MIN, { kmh: 96 }), pos(6 * MIN, { kmh: 80 }), pos(5 * MIN, { kmh: 97 })]);
  assert.deepEqual(out.map(a => a.type), ['ruleOverspeed', 'ruleOverspeed']);
  assert.equal(out[0].attributes.limitKmh, 90);
  assert.notEqual(out[0].id, out[1].id);
  assert.match(out[0].id, /^901:ruleOverspeed:\d+$/);
});

test('an invalid fix never raises a speed alert', () => {
  assert.equal(run([pos(MIN, { kmh: 160, valid: false })]).out.length, 0);
});

test('idle: engine running (in1 on, 27 V or more) and standing for the company minutes, once', () => {
  const list = [0, 2, 4, 6, 8, 10, 12, 14].map(m => pos((20 - m) * MIN, { in1: true, power: 27.9 }));
  const { out } = run(list);
  assert.deepEqual(out.map(a => a.type), ['ruleIdle']);
  assert.equal(out[0].attributes.minutes, 10);
});

test('idle: key on with the engine off (under 27 V), key off, or moving is not idle', () => {
  assert.equal(run([0, 5, 10, 15].map(m => pos((20 - m) * MIN, { in1: true, power: 25.1 }))).out.length, 0, 'key on, engine off');
  assert.equal(run([0, 5, 10, 15].map(m => pos((20 - m) * MIN, { in1: false, power: 27.75 }))).out.length, 0, 'just stopped, voltage still high');
  // cranking dips to 21 V for a moment; a short drive in the middle resets the count
  const l = [pos(19 * MIN, { in1: true, power: 28 }), pos(15 * MIN, { in1: true, power: 28, kmh: 20 }), pos(12 * MIN, { in1: true, power: 28 }), pos(4 * MIN, { in1: true, power: 28 })];
  assert.equal(run(l).out.length, 0, 'eight minutes after moving');
});

test('idle: a device with no key reading, or a 12 V vehicle with no line set, gets no alert, never a guess', () => {
  const list = [0, 5, 10, 15].map(m => pos((20 - m) * MIN, { power: 28 }));
  assert.equal(run(list).out.length, 0, 'no in1 reading');
  const s = {}; let n = 0;
  for (const p of [0, 5, 10, 15].map(m => pos((20 - m) * MIN, { in1: true, power: 14.2 })))
    n += judge(s, truck, p, R(), { engine, check: { sys: 12 }, now: Date.parse(p.deviceTime) + 5000 }).length;
  assert.equal(n, 0, '12 V without engineOnV');
  assert.equal(engineStateOf(recordOf(pos(0, { in1: true, power: 14.2 })), { source: 'in1', onV: 13.6 }, { sys: 12 }), 'idle', 'a line set on the device is used');
});

test('idle: with no signal set on the device, the one the records show to follow the key is used', () => {
  const recs = [];
  for (let i = 0; i < 30; i++) recs.push(recordOf(pos(i * MIN, { kmh: 60, in1: true, ign: true, power: 28 })));
  recs.push(recordOf(pos(40 * MIN, { in1: false, ign: true, power: 25 })));
  const c = engineCheck(recs);
  assert.deepEqual([c.src, c.sys], ['in1', 24]);
  assert.equal(engineStateOf(recordOf(pos(0, { in1: true, ign: true, power: 28 })), {}, c), 'idle');
  // ignition on all the time (the three trucks of Dec 30) and no in1: nothing follows the key
  const bad = []; for (let i = 0; i < 30; i++) bad.push(recordOf(pos(i * MIN, { kmh: 60, ign: true, power: 28 })));
  bad.push(recordOf(pos(40 * MIN, { ign: true, power: 25 })));
  assert.equal(engineCheck(bad).src, null);
  assert.equal(engineStateOf(recordOf(pos(0, { ign: true, power: 28 })), {}, engineCheck(bad)), 'unknown');
  assert.equal(engineCheck([]).why, 'few');
});

test('a late batch of old records is never judged, and an older record than one already judged is skipped', () => {
  const s = {};
  const old = [0, 5, 10, 15, 20].map(m => pos(FRESH_MS + (30 - m) * MIN, { in1: true, power: 28, kmh: m === 20 ? 150 : 0 }));
  let n = 0; for (const p of old) n += judge(s, truck, p, R(), { engine, check: { sys: 24 }, now: NOW }).length;
  assert.equal(n, 0);
  assert.ok(s.t > 0, 'kept as seen');
  assert.equal(judge(s, truck, pos(FRESH_MS + 40 * MIN, { kmh: 150 }), R(), { engine, now: NOW }).length, 0);
});

test('after a start with nothing remembered, what is already true is taken as sent and not sent again', () => {
  const s = {};
  assert.equal(judge(s, truck, pos(2 * MIN, { kmh: 130 }), R(), { engine, now: NOW, prime: true }).length, 0);
  assert.equal(judge(s, truck, pos(MIN, { kmh: 131 }), R(), { engine, now: NOW }).length, 0, 'same episode');
  assert.equal(judge(s, truck, pos(30000, { kmh: 60 }), R(), { engine, now: NOW }).length, 0);
  assert.equal(judge(s, truck, pos(10000, { kmh: 120 }), R(), { engine, now: NOW }).length, 1, 'a new episode');
});

test('rules switched off send nothing', () => {
  const rules = R({ overTruck: { on: false, v: 90 }, idle: { on: false, v: 10 } });
  assert.equal(run([pos(20 * MIN, { kmh: 140 }), ...[0, 5, 10, 15].map(m => pos((19 - m) * MIN, { in1: true, power: 28 }))], rules).out.length, 0);
});

test('low voltage: held 10 minutes under the company line for the system, off until a line is set', () => {
  const list = [0, 4, 8, 11].map(m => pos((20 - m) * MIN, { in1: false, power: 23.1 }));
  assert.equal(run(list).out.length, 0, 'off by default');
  const rules = R({ lowVolt: { on: true, v24: 24, v12: null } });
  const { out } = run(list, rules);
  assert.deepEqual(out.map(a => [a.type, a.attributes.lineV, a.attributes.system]), [['ruleLowVoltage', 24, 24]]);
  assert.equal(run([0, 4, 8, 11].map(m => pos((20 - m) * MIN, { power: 2 })), rules).out.length, 0, 'a cut supply is the device\'s own alarm');
  assert.equal(run([0, 4, 8, 11].map(m => pos((20 - m) * MIN, { power: 11.5 })), rules, { check: null }).out.length, 0, '12 V line not set (a 12 V vehicle)');
  assert.equal(run([pos(20 * MIN, { power: 23 }), pos(15 * MIN, { power: 21 }), pos(14 * MIN, { power: 27 }), pos(8 * MIN, { power: 23 })], rules).out.length, 0, 'a start dips it for a moment');
});

test('fuel: only where the device sends a level', () => {
  assert.deepEqual(run([pos(3 * MIN, { fuel: 12 }), pos(2 * MIN, { fuel: 11 }), pos(MIN, { fuel: 30 }), pos(30000, { fuel: 9 })]).out.map(a => a.type), ['ruleLowFuel', 'ruleLowFuel']);
  assert.equal(run([pos(3 * MIN, {}), pos(2 * MIN, {})]).out.length, 0);
});

test('temperature: sensor 1 over the limit for 5 minutes, off until a limit is set', () => {
  const list = [0, 2, 4, 6].map(m => pos((10 - m) * MIN, { temp1: 9.5 }));
  assert.equal(run(list).out.length, 0);
  assert.deepEqual(run(list, R({ temp: { on: true, v: 8 } })).out.map(a => [a.type, a.attributes.limit]), [['ruleTemp', 8]]);
  assert.equal(run([0, 2, 4, 6].map(m => pos((10 - m) * MIN, {})), R({ temp: { on: true, v: 8 } })).out.length, 0, 'no sensor, no alert');
});

test('silent device: once per silence, never for a device that never reported, held when most go quiet at once', () => {
  const dev = (id, agoMin) => ({ device: { id, lastUpdate: agoMin == null ? null : new Date(NOW - agoMin * MIN).toISOString() }, s: {}, rules: R() });
  const l = [dev(1, 45), dev(2, 5), dev(3, null)];
  const a = quiet(l, { now: NOW });
  assert.deepEqual(a.alerts.map(x => [x.type, x.deviceId]), [['ruleSilent', 1]]);
  assert.equal(quiet(l, { now: NOW + 10 * MIN }).alerts.length, 0, 'not again for the same silence');
  l[0].device.lastUpdate = new Date(NOW + 11 * MIN).toISOString();
  assert.equal(quiet(l, { now: NOW + 12 * MIN }).alerts.length, 0, 'spoke again');
  assert.equal(quiet(l, { now: NOW + 50 * MIN }).alerts.filter(x => x.deviceId === 1).length, 1, 'a new silence');
  const many = Array.from({ length: 12 }, (_, i) => dev(i + 1, i < 8 ? 40 : 2));
  const h = quiet(many, { now: NOW });
  assert.deepEqual([h.held, h.alerts.length], [true, 0]);
  assert.equal(many[0].s.quiet, undefined, 'nothing marked while held');
});
