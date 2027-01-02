// Alert rules judged round the clock, with nobody's screen open (gap 17 of the comparison workbook, Jan 2027).
// The company sets its rules in the platform (the alerts screen); they are kept on the server per company
// (collection 'config', id 'alertRules:<company>', api/_view-alertrules.js). scripts/rules-worker.mjs runs beside the
// receiver, reads every device's newest record, judges it here and sends each alert once to /api/events-hook, which keeps it in
// the company's alert log and sends it to the alert's WhatsApp numbers. This file only decides: it reads and sends nothing.
//
// What is judged, and when an alert goes out (once per episode; the episode ends as written):
//   ruleOverspeed   a valid, fresh fix faster than the company's limit for the vehicle's class; ends under the limit less 5 km/h
//   ruleIdle        engine running and standing for the company's minutes (the idle rule of Dec 31, below); ends when it moves,
//                   the key goes off or the engine state is not known
//   ruleSilent      no record from the device for the company's minutes; ends with the next record. Never for a device that never
//                   sent anything, and none at all when most devices go quiet together (the fault is then on our side)
//   ruleLowVoltage  the vehicle's supply under the company's line for its system (12 V or 24 V) for 10 minutes; ends 0.3 V above it
//   ruleLowFuel     a fuel level the device really sends, under the company's percent; ends 5 points above it
//   ruleTemp        sensor 1 temperature (temp1) over the company's limit for 5 minutes; ends 1 °C under it
// Geofences are not judged here: the receiver already works them out from the areas drawn in the platform and sends
// geofenceEnter and geofenceExit to /api/events-hook, which keeps the company's switch and each area's enter and exit boxes.
//
// Idle and stopped (tracking-platform/sensors/idle-vs-stop.md, Dec 31, 2026): the key is the signal a person set on the device
// (engineSource), otherwise the one the vehicle's own records show to follow the key (engineCheck, as in app.html). Key on and the
// supply at or over the line = idle; key on under the line = key on, engine off; key off = stopped. The line is the one set on
// the device (engineOnV), otherwise 27 V on a 24 V vehicle. A 12 V vehicle has no measured line yet, so it gets no idle alert
// until a person sets one. A reading that is missing is never guessed: no state, no alert.
//
// Old records: a record older than FRESH_MS when it is read (a device sending a stored batch after a dead zone) is never judged,
// so a late batch or a restart never sends an old alert again.

// Kept by the platform (api/events-hook.js) in collection 'config': when the service last asked for the rules (it counts as
// running for 30 minutes after), and which devices its receiver account could not read at its last check.
export const WORKER_KEY = 'rulesWorker', WORKER_FRESH_MS = 30 * 60000, READER_KEY = 'rulesReader';
// The service's own receiver account, made by its install script: read-only, no commands. The only account devices are linked to.
export const READER_EMAIL = 'rules-reader@localhost';
export const FRESH_MS = 10 * 60000;
export const MOVING_KMH = 3;
const LOW_V_MS = 10 * 60000, TEMP_MS = 5 * 60000, QUIET_SHARE = 0.5, QUIET_MIN_DEVICES = 10;

export const DEFAULT_RULES = {
  overLight: { on: true, v: 120 }, overTruck: { on: true, v: 90 }, overHeavy: { on: true, v: 30 },
  idle: { on: true, v: 10 }, offline: { on: true, v: 30 }, lowfuel: { on: true, v: 15 }, geo: { on: true },
  lowVolt: { on: false, v12: null, v24: null }, temp: { on: false, v: null },
};
// Allowed values: what the alerts screen lets a person type. Anything else keeps the default.
const RANGE = { overLight: [1, 250], overTruck: [1, 250], overHeavy: [1, 250], idle: [1, 1440], offline: [5, 10080], lowfuel: [1, 99],
  v12: [8, 15], v24: [16, 32], temp: [-40, 150] };
const inRange = (x, [lo, hi]) => typeof x === 'number' && isFinite(x) && x >= lo && x <= hi;

/* A company's saved rules, cleaned: every rule present, each value in range or the default. Unknown keys are dropped. */
export function rulesOf(saved) {
  const out = structuredClone(DEFAULT_RULES), s = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  for (const k of Object.keys(out)) {
    const v = s[k];
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
    out[k].on = v.on === true || (v.on !== false && out[k].on);
    if (k === 'lowVolt') { for (const x of ['v12', 'v24']) out[k][x] = inRange(v[x], RANGE[x]) ? Math.round(v[x] * 10) / 10 : null; }
    else if (k === 'temp') out[k].v = inRange(v.v, RANGE.temp) ? Math.round(v.v * 10) / 10 : null;
    else if ('v' in out[k] && inRange(v.v, RANGE[k])) out[k].v = Math.round(v.v);
  }
  return out;
}

// The speed rule for a vehicle's class, as on the alerts screen: heavy equipment, trucks and buses, everything else
const HEAVY = ['excavator', 'loader', 'dumper'], BIG = ['truck', 'tanker', 'bus', 'reefer'];
export const speedRuleOf = category => HEAVY.includes(category) ? 'overHeavy' : BIG.includes(category) ? 'overTruck' : 'overLight';

/* Which signal follows the key, from the vehicle's own records {t, kmh, valid, ign, in1, v}, the same test as app.html engCheck:
   at least 20 records faster than 10 km/h with the signal known, the signal off in at most 2% of them, and off in at least one
   standing record; input 1 first, then the ignition reading. sys is the vehicle's system from its highest supply reading. */
export function engineCheck(points) {
  const P = Array.isArray(points) ? points : [];
  let mx = 0; for (const p of P) if (p.v != null && p.v > mx) mx = p.v;
  const o = { src: null, sys: mx >= 20 ? 24 : mx >= 9 ? 12 : null, n: 0, why: '' };
  const mv = P.filter(p => p.valid && p.kmh > 10); o.n = mv.length;
  if (mv.length < 20) { o.why = 'few'; return o; }
  for (const [src, k] of [['in1', 'in1'], ['ignition', 'ign']]) {
    const kn = mv.filter(p => typeof p[k] === 'boolean');
    if (kn.length < 20 || kn.filter(p => p[k] === false).length > kn.length * 0.02) continue;
    if (!P.some(p => !(p.valid && p.kmh > MOVING_KMH) && p[k] === false)) continue;
    o.src = src; return o;
  }
  o.why = 'none'; return o;
}

/* The engine state of one record: moving, idle, keyon (key on, engine off), stopped, or unknown.
   engine: {source, onV} set on the device (api/_tracking.js engineFrom); check: engineCheck's answer for the vehicle or null. */
export function engineStateOf(p, engine = {}, check = null) {
  if (!p) return 'unknown';
  if (p.valid && p.kmh > MOVING_KMH) return 'moving';
  const src = engine?.source ? (engine.source === 'none' ? null : engine.source) : check?.src || null;
  const key = src === 'in1' ? (typeof p.in1 === 'boolean' ? p.in1 : null) : src === 'ignition' ? (typeof p.ign === 'boolean' ? p.ign : null) : null;
  if (key === false) return 'stopped';
  if (key !== true || p.v == null) return 'unknown';
  const line = engine?.onV || (check?.sys === 24 || (!check?.sys && p.v >= 18) ? 27 : null);
  if (line == null) return 'unknown';
  return p.v >= line ? 'idle' : 'keyon';
}

// The vehicle's system for the low-voltage line: from the engine check, otherwise from this reading (18 V or more = 24 V,
// under 15 V = 12 V; between says nothing).
const systemOf = (check, v) => check?.sys || (v == null ? null : v >= 18 ? 24 : v < 15 ? 12 : null);

/* One record of a device, in the form judged here, from a receiver position (speed in knots, as the receiver sends it) */
export function recordOf(pos) {
  if (!pos) return null;
  const a = pos.attributes || {}, n = x => typeof x === 'number' && isFinite(x) ? x : null;
  const valid = pos.valid !== false && n(pos.latitude) != null && n(pos.longitude) != null && !(pos.latitude === 0 && pos.longitude === 0);
  const t = Date.parse(pos.deviceTime || pos.fixTime || '') || null;
  return { id: pos.id ?? null, t, valid, kmh: n(pos.speed) == null ? 0 : Math.round(pos.speed * 1.852 * 10) / 10,
    lat: valid ? pos.latitude : null, lon: valid ? pos.longitude : null,
    ign: typeof a.ignition === 'boolean' ? a.ignition : null, in1: typeof a.in1 === 'boolean' ? a.in1 : null,
    v: n(a.power), fuel: n(a.fuelLevel) != null && a.fuelLevel >= 0 && a.fuelLevel <= 100 ? a.fuelLevel : null,
    temp: n(a.temp1) != null && a.temp1 > -60 && a.temp1 < 200 ? a.temp1 : null };
}

// An alert's id is the device, the rule and when the episode began, so the same episode is kept and sent once however often it is posted
const alert = (device, type, start, r, attributes, time = r ? r.t : start) => ({ type, deviceId: device.id, id: `${device.id}:${type}:${start}`,
  time, attributes, record: r });

/* Judges one device's newest record against its company's rules. s is the device's saved state (changed in place); prime is
   true on the first look after a start with no saved state, when whatever is already true is taken as sent, never sent again.
   Returns the alerts to send. */
export function judge(s, device, pos, rules, { now = Date.now(), check = null, engine = {}, prime = false } = {}) {
  const out = [], r = recordOf(pos);
  if (!r || r.t == null || r.t > now + 120000) return out;
  if (s.t != null && r.t <= s.t) return out;           // nothing new, or an older record than one already judged
  s.t = r.t;
  if (now - r.t > FRESH_MS) return out;                // a late batch: kept as seen, never judged
  const send = a => { if (!prime) out.push(a); };

  // speed, on a valid fix only
  const sr = rules[speedRuleOf(device.category)];
  if (r.valid && sr.on && r.kmh > sr.v) { if (!s.over) { s.over = r.t; send(alert(device, 'ruleOverspeed', r.t, r, { speedKmh: r.kmh, limitKmh: sr.v })); } }
  else if (!r.valid || r.kmh < sr.v - 5) s.over = null;

  // idle with the engine running
  const st = engineStateOf(r, engine, check);
  if (st === 'idle') {
    if (!s.idle) s.idle = { from: r.t, sent: false };
    if (rules.idle.on && !s.idle.sent && r.t - s.idle.from >= rules.idle.v * 60000) {
      s.idle.sent = true; send(alert(device, 'ruleIdle', s.idle.from, r, { minutes: Math.round((r.t - s.idle.from) / 60000), volts: r.v }));
    }
  } else s.idle = null;

  // low supply voltage, held 10 minutes (a start dips it for seconds). Under 5 V is the supply cut, which the device reports itself.
  const sys = systemOf(check, r.v), line = sys === 24 ? rules.lowVolt.v24 : sys === 12 ? rules.lowVolt.v12 : null;
  if (rules.lowVolt.on && line != null && r.v != null && r.v >= 5 && r.v < line) {
    if (!s.volt) s.volt = { from: r.t, sent: false };
    if (!s.volt.sent && r.t - s.volt.from >= LOW_V_MS) { s.volt.sent = true; send(alert(device, 'ruleLowVoltage', s.volt.from, r, { volts: r.v, lineV: line, system: sys })); }
  } else if (!s.volt || r.v == null || line == null || r.v >= line + 0.3 || r.v < 5) s.volt = null;

  // fuel level, only where the device sends one
  if (rules.lowfuel.on && r.fuel != null && r.fuel < rules.lowfuel.v) {
    if (!s.fuel) { s.fuel = r.t; send(alert(device, 'ruleLowFuel', r.t, r, { percent: r.fuel, limit: rules.lowfuel.v })); }
  } else if (r.fuel == null || r.fuel > rules.lowfuel.v + 5) s.fuel = null;

  // temperature sensor 1, held 5 minutes
  if (rules.temp.on && rules.temp.v != null && r.temp != null && r.temp > rules.temp.v) {
    if (!s.temp) s.temp = { from: r.t, sent: false };
    if (!s.temp.sent && r.t - s.temp.from >= TEMP_MS) { s.temp.sent = true; send(alert(device, 'ruleTemp', s.temp.from, r, { celsius: r.temp, limit: rules.temp.v })); }
  } else if (!s.temp || r.temp == null || r.temp < (rules.temp.v ?? 0) - 1) s.temp = null;
  return out;
}

/* Devices that went quiet: no record for the company's minutes. list: [{device, s, rules}] for every device judged.
   Returns {alerts, held}: held is true when most devices went quiet at once (our receiver or its network, not the vehicles),
   and then nothing is sent and nothing is marked, so the devices that are really quiet are alerted once it passes. */
export function quiet(list, { now = Date.now(), prime = false } = {}) {
  const due = [];
  let known = 0;
  for (const { device, s, rules } of list) {
    const last = Date.parse(device.lastUpdate || '') || null;
    if (last == null) continue;                          // never sent anything: not a quiet device
    known++;
    if (s.quiet != null && s.quiet !== last) s.quiet = null; // it spoke since
    if (rules.offline.on && now - last >= rules.offline.v * 60000 && s.quiet !== last) due.push({ device, s, last, rules });
  }
  if (known >= QUIET_MIN_DEVICES && due.length > known * QUIET_SHARE) return { alerts: [], held: true };
  const alerts = [];
  for (const { device, s, last } of due) {
    s.quiet = last;
    if (!prime) alerts.push(alert(device, 'ruleSilent', last, null, { minutes: Math.round((now - last) / 60000), lastRecord: new Date(last).toISOString() }, now));
  }
  return { alerts, held: false };
}
