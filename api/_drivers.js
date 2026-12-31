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
// Score (0 to 100) = 100 - (5 per overspeed event + 3 per harsh event (hard braking, hard acceleration, hard cornering))
// per 100 km driven, counted on that driver's trips only (review finding 103: 20 events in 800 km and 1 in 40 km are the
// same rate, so they get the same score). Only trips on vehicles whose device has sent both kinds of event are scored:
// a device that never sends overspeed or harsh events would otherwise make «no data» look like a perfect driver.
// There is no score:
//   - when none of the driver's trips is on such a vehicle ('no_data'), or
//   - with less than MIN_HOURS of driving or MIN_KM of distance on those trips ('too_little').
export const OVERSPEED_POINTS = 5, HARSH_POINTS = 3, MIN_HOURS = 1, MIN_KM = 20, PER_KM = 100;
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
export function scoreOf({ hours, km, overspeed, harsh, trips }) {
  if (!trips) return { score: null, why: 'no_data' };
  if (hours < MIN_HOURS || km < MIN_KM) return { score: null, why: 'too_little' };
  const points = (OVERSPEED_POINTS * overspeed + HARSH_POINTS * harsh) * PER_KM / km;
  return { score: Math.max(0, Math.round(100 - points)), why: null };
}

/* trips: Traccar trip report items {deviceId, startTime, endTime, distance (m), duration (ms), driverUniqueId, driverName}
   events: stored events {deviceId, type, time, data: {alarm}}
   companyOf(deviceId): the company whose driver list names the keys on that vehicle (null: none)
   driverOf(company, key, at): the saved driver {id, name} whose card span holds the time `at` (ms), or null
   sends: deviceId -> {overspeed, harsh}, what each device has sent (sendsFrom) */
export function driverReport({ trips, events, companyOf = () => null, driverOf = () => null, sends = new Map() }) {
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
    const s = scoreOf(r.scored);
    return { key: r.key, driverId: r.driverId, name: r.name, vehicles: [...r.vehicles], trips: r.trips, km: round(r.km), hours: round(r.hours, 2),
      overspeed: r.overspeed, harsh: r.harsh, score: s.score, noScore: s.why, scoredKm: round(r.scored.km), unscoredTrips: r.unscoredTrips };
  }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.km - a.km);
  return { drivers, noDriver: { ...none, km: round(none.km), hours: round(none.hours, 2) }, outsideTrips: outside,
    noData: [...new Set((trips || []).map(t => t.deviceId))].filter(d => Number.isInteger(d) && !scoredDevice(d)),
    rules: { overspeedPoints: OVERSPEED_POINTS, harshPoints: HARSH_POINTS, perKm: PER_KM, minHours: MIN_HOURS, minKm: MIN_KM } };
}

// A card's span: from (YYYY-MM-DD, from the start of that day in Riyadh) up to to (the end of that day), or open.
// A record saved before spans existed, with no start date, holds from the beginning.
const RIYADH = 3 * 3600000, DAY = 86400000;
export const spanOf = d => ({ from: d?.from ? Date.parse(d.from) - RIYADH : -Infinity, to: d?.to ? Date.parse(d.to) - RIYADH + DAY : Infinity });
export const spansMeet = (a, b) => { const x = spanOf(a), y = spanOf(b); return x.from < y.to && y.from < x.to; };
export const holds = (d, at) => { const s = spanOf(d); return at >= s.from && at < s.to; };
