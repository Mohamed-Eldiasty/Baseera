// Driver behaviour from Traccar trips and the stored tracking events. Pure functions, no I/O.
//
// Who drove: Traccar's trips report gives each trip the driverUniqueId of its first position. Traccar's Teltonika decoder
// fills driverUniqueId from the iButton / RFID reader (IO 78), so a key that is read once at the start of a trip names
// the driver of the whole trip. A trip with no key is "no driver": its time and distance are shown on their own and are
// never given to anyone.
//
// A card (key) belongs to a driver for a span: from its start date, and up to its end date when it has one (review
// finding 104). A trip goes to the driver whose card span holds the trip's start, so a card handed to a new driver
// never moves the old driver's trips and events to the new one. A trip outside every span is shown under the key alone.
//
// Score (0 to 100) = 100 - (5 per overspeed event + 3 per harsh event, or the company's own points, (hard braking, hard acceleration, hard cornering))
// per 100 km driven, counted on that driver's trips only (review finding 103: 20 events in 800 km and 1 in 40 km are the
// same rate, so they get the same score). Only trips on vehicles whose device has sent both kinds of event are scored:
// a device that never sends overspeed or harsh events would otherwise make «no data» look like a perfect driver.
// There is no score:
//   - when none of the driver's trips is on such a vehicle ('no_data'), or
//   - with less than MIN_HOURS of driving or MIN_KM of distance on those trips ('too_little').
export const OVERSPEED_POINTS = 5, HARSH_POINTS = 3, MIN_HOURS = 1, MIN_KM = 20, PER_KM = 100, WEIGHT_MAX = 20;
// A company can set its own points per overspeed and per harsh event (whole numbers 0 to WEIGHT_MAX), saved per company
// (collection 'config', id 'driverWeights:<company>'); anything else falls back to the defaults above.
const whole = v => typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d{1,3}\s*$/.test(v) ? Number(v) : NaN;
export const weightOk = v => { const x = whole(v); return Number.isInteger(x) && x >= 0 && x <= WEIGHT_MAX; };
export function weightsOf(w) {
  return { overspeed: weightOk(w?.overspeed) ? whole(w.overspeed) : OVERSPEED_POINTS, harsh: weightOk(w?.harsh) ? whole(w.harsh) : HARSH_POINTS };
}
export const HARSH_ALARMS = ['hardBraking', 'hardAcceleration', 'hardCornering'];

const ms = t => { const x = Date.parse(t); return Number.isFinite(x) ? x : null; };
const round = (x, n = 1) => Math.round(x * 10 ** n) / 10 ** n;
// A key as Traccar sends it: hex from the Teltonika iButton, or any short id set by hand. Never a person's ID number.
export const keyOf = v => { const s = String(v ?? '').trim(); return /^[A-Za-z0-9_-]{1,40}$/.test(s) && !/^0+$/.test(s) ? s.toUpperCase() : null; };

// What a device has sent, from stored event kinds [{deviceId, type, alarm}]: deviceId -> {overspeed, harsh}.
export function sendsFrom(kinds) {
  const out = new Map();
  for (const k of kinds || []) {
    const x = out.get(k.deviceId) ?? out.set(k.deviceId, { overspeed: false, harsh: false }).get(k.deviceId);
    if (k.type === 'deviceOverspeed') x.overspeed = true;
    if (k.type === 'alarm' && HARSH_ALARMS.includes(k.alarm)) x.harsh = true;
  }
  return out;
}

// The driver's figures on scored trips only -> the score, or none with the reason.
export function scoreOf({ hours, km, overspeed, harsh, trips }, weights) {
  if (!trips) return { score: null, why: 'no_data' };
  if (hours < MIN_HOURS || km < MIN_KM) return { score: null, why: 'too_little' };
  const w = weightsOf(weights), points = (w.overspeed * overspeed + w.harsh * harsh) * PER_KM / km;
  return { score: Math.max(0, Math.round(100 - points)), why: null };
}

/* trips: Traccar trip report items {deviceId, startTime, endTime, distance (m), duration (ms), driverUniqueId, driverName}
   events: stored events {deviceId, type, time, data: {alarm}}
   companyOf(deviceId): the company whose driver list names the keys on that vehicle (null: none)
   driverOf(company, key, at): the saved driver {id, name} whose card span holds the time `at` (ms), or null
   sends: deviceId -> {overspeed, harsh}, what each device has sent (sendsFrom) */
export function driverReport({ trips, events, companyOf = () => null, driverOf = () => null, sends = new Map(), weights = null }) {
  const w = weightsOf(weights);
  const rows = new Map(), none = { trips: 0, km: 0, hours: 0, overspeed: 0, harsh: 0 }, outside = { overspeed: 0, harsh: 0 };
  const byDevice = new Map(), blank = () => ({ trips: 0, km: 0, hours: 0, overspeed: 0, harsh: 0 });
  const scoredDevice = d => { const s = sends.get(d); return !!(s && s.overspeed && s.harsh); };
  for (const t of trips || []) {
    const from = ms(t.startTime), to = ms(t.endTime);
    if (from == null || to == null || to < from || !Number.isInteger(t.deviceId)) continue;
    const key = keyOf(t.driverUniqueId), company = companyOf(t.deviceId), km = (Number(t.distance) || 0) / 1000, h = (to - from) / 3600000;
    let row = none, scored = null;
    if (key) {
      const d = driverOf(company, key, from), id = (company ?? '-') + '|' + key + '|' + (d?.id ?? '-');
      if (!rows.has(id)) rows.set(id, { key, driverId: d?.id ?? null, name: d?.name ?? null, vehicles: new Set(), ...blank(), scored: blank(), unscoredTrips: 0 });
      row = rows.get(id); row.vehicles.add(t.deviceId);
      if (scoredDevice(t.deviceId)) { scored = row.scored; scored.trips++; scored.km += km; scored.hours += h; } else row.unscoredTrips++;
    }
    row.trips++; row.km += km; row.hours += h;
    (byDevice.get(t.deviceId) ?? byDevice.set(t.deviceId, []).get(t.deviceId)).push({ from, to, row, scored });
  }
  for (const e of events || []) {
    const kind = e.type === 'deviceOverspeed' ? 'overspeed' : e.type === 'alarm' && HARSH_ALARMS.includes(e.data?.alarm) ? 'harsh' : null;
    if (!kind) continue;
    const at = ms(e.time), hit = at == null ? null : (byDevice.get(e.deviceId) || []).find(x => at >= x.from && at <= x.to);
    if (hit) { hit.row[kind]++; if (hit.scored) hit.scored[kind]++; } else outside[kind]++;
  }
  const drivers = [...rows.values()].map(r => {
    const s = scoreOf(r.scored, w);
    return { key: r.key, driverId: r.driverId, name: r.name, vehicles: [...r.vehicles], trips: r.trips, km: round(r.km), hours: round(r.hours, 2),
      overspeed: r.overspeed, harsh: r.harsh, score: s.score, noScore: s.why, scoredKm: round(r.scored.km), unscoredTrips: r.unscoredTrips };
  }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.km - a.km);
  return { drivers, noDriver: { ...none, km: round(none.km), hours: round(none.hours, 2) }, outsideTrips: outside,
    noData: [...new Set((trips || []).map(t => t.deviceId))].filter(d => Number.isInteger(d) && !scoredDevice(d)),
    rules: { overspeedPoints: w.overspeed, harshPoints: w.harsh, custom: w.overspeed !== OVERSPEED_POINTS || w.harsh !== HARSH_POINTS,
      defaults: { overspeedPoints: OVERSPEED_POINTS, harshPoints: HARSH_POINTS }, weightMax: WEIGHT_MAX, perKm: PER_KM, minHours: MIN_HOURS, minKm: MIN_KM } };
}

// A card's span: from (YYYY-MM-DD, from the start of that day in Riyadh) up to to (the end of that day), or open.
// A record saved before spans existed, with no start date, holds from the beginning.
const RIYADH = 3 * 3600000, DAY = 86400000;
export const spanOf = d => ({ from: d?.from ? Date.parse(d.from) - RIYADH : -Infinity, to: d?.to ? Date.parse(d.to) - RIYADH + DAY : Infinity });
export const spansMeet = (a, b) => { const x = spanOf(a), y = spanOf(b); return x.from < y.to && y.from < x.to; };
export const holds = (d, at) => { const s = spanOf(d); return at >= s.from && at < s.to; };

// Driving hours (comparison item 14): for each registered card, its work periods from Traccar trips. An internal report to
// follow drivers' rest; it is not a tachograph record and not an official document, and its limits are internal defaults
// (close to the European rules for truck drivers), not a Saudi legal limit.
//   - A stretch is trips with gaps shorter than BREAK_MIN between them; its driving time is the trips' time only.
//   - A work period is stretches with gaps shorter than REST_SPLIT_H between them; the gap before it is its rest.
//   - A period is flagged when a stretch passes MAX_STRETCH_H, its driving passes MAX_DRIVING_H, its span (first start to
//     last end) passes MAX_SPAN_H, or the rest before it is shorter than MIN_REST_H. The rest before the first period in the
//     report is unknown (the trips before the report were not read), so it is never flagged.
// Trips with no card are no one's. Two trips of one card that overlap (two vehicles at once) are counted once.
export const BREAK_MIN = 30, REST_SPLIT_H = 7, MAX_STRETCH_H = 4.5, MAX_DRIVING_H = 9, MAX_SPAN_H = 13, MIN_REST_H = 11;
const HOUR = 3600000, dayOfMs = x => new Date(x + RIYADH).toISOString().slice(0, 10);
export function drivingHours({ trips, companyOf = () => null, driverOf = () => null }) {
  const by = new Map();
  for (const t of trips || []) {
    const from = ms(t.startTime), to = ms(t.endTime), key = keyOf(t.driverUniqueId);
    if (from == null || to == null || to < from || !Number.isInteger(t.deviceId) || !key) continue;
    const company = companyOf(t.deviceId), d = driverOf(company, key, from), id = (company ?? '-') + '|' + key + '|' + (d?.id ?? '-');
    if (!by.has(id)) by.set(id, { key, driverId: d?.id ?? null, name: d?.name ?? null, trips: [] });
    by.get(id).trips.push({ from, to, deviceId: t.deviceId });
  }
  const out = [];
  for (const r of by.values()) {
    const ts = r.trips.sort((a, b) => a.from - b.from), periods = [];
    let p = null, s = null, end = -Infinity;
    for (const t of ts) {
      const from = Math.max(t.from, end), to = Math.max(t.to, end);
      if (p && from - end < REST_SPLIT_H * HOUR) {
        if (from - end >= BREAK_MIN * 60000) { s = { driving: 0 }; p.stretches.push(s); }
      } else {
        p = { start: t.from, rest: Number.isFinite(end) ? from - end : null, driving: 0, vehicles: new Set(), stretches: [] };
        s = { driving: 0 }; p.stretches.push(s); periods.push(p);
      }
      s.driving += to - from; p.driving += to - from; p.end = to; p.vehicles.add(t.deviceId); end = to;
    }
    const rows = periods.map(x => {
      const longest = Math.max(...x.stretches.map(y => y.driving)), over = [];
      if (longest > MAX_STRETCH_H * HOUR) over.push('stretch');
      if (x.driving > MAX_DRIVING_H * HOUR) over.push('driving');
      if (x.end - x.start > MAX_SPAN_H * HOUR) over.push('span');
      if (x.rest != null && x.rest < MIN_REST_H * HOUR) over.push('rest');
      return { day: dayOfMs(x.start), start: new Date(x.start).toISOString(), end: new Date(x.end).toISOString(), drivingH: round(x.driving / HOUR, 2),
        longestStretchH: round(longest / HOUR, 2), spanH: round((x.end - x.start) / HOUR, 2), restBeforeH: x.rest == null ? null : round(x.rest / HOUR, 1),
        vehicles: [...x.vehicles], over };
    });
    const rests = rows.map(x => x.restBeforeH).filter(x => x != null);
    out.push({ key: r.key, driverId: r.driverId, name: r.name, periods: rows, drivingH: round(rows.reduce((a, x) => a + x.drivingH, 0), 2),
      maxDrivingH: Math.max(...rows.map(x => x.drivingH)), longestStretchH: Math.max(...rows.map(x => x.longestStretchH)),
      shortestRestH: rests.length ? Math.min(...rests) : null, flagged: rows.filter(x => x.over.length).length });
  }
  return { drivers: out.sort((a, b) => b.flagged - a.flagged || b.drivingH - a.drivingH),
    rules: { breakMin: BREAK_MIN, restSplitH: REST_SPLIT_H, maxStretchH: MAX_STRETCH_H, maxDrivingH: MAX_DRIVING_H, maxSpanH: MAX_SPAN_H, minRestH: MIN_REST_H } };
}
