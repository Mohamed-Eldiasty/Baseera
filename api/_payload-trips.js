// Load and unload trips from a calibrated weight sensor. Pure functions: every input is passed in, nothing is read here.
//
// The weight comes only from a calibration a person saved (api/_calibration.js). Without a usable one there are no
// trips and no tonnes: the result says calibration_required and carries no number.
//
// How a trip is found:
//   1. Readings taken while the vehicle moves are left out of the weight: road bumps shake the sensor. They still count
//      for the distance.
//   2. The vehicle's stops are runs of readings at STOP_KMH or less. A stop needs MIN_STOP_READINGS weighed readings to
//      settle a weight. A short stop (fewer than twice that) gives one settled weight, the median of all its readings; a
//      longer one gives two, the median of at least MIN_STOP_READINGS readings at each end. A median ignores a single
//      spike from engine vibration or a door being shut (finding 85).
//   3. Those settled weights, in time order, drive two states. Empty: the weight rising THRESHOLD above the lowest empty
//      weight is a load. Loaded: until the first drop, the weight carried is the latest settled weight, so a load put on in
//      several goes, or at several places, counts whole (finding 84). The first fall of THRESHOLD or more starts the
//      unloading; each lower settled weight after it adds to what was delivered, and the trip is complete when the weight
//      is back within THRESHOLD of the empty weight it started from. A rise of THRESHOLD after a partial unload is a new
//      load: the first trip ends with what it delivered, and the second starts from what was left on board.
//   THRESHOLD is a fifth of the calibration's known load and at least 500 kg, so sensor noise never makes a trip.
//   4. A change first seen at the start of a stop happened before it, while the stop before had too few readings (the
//      driver left within a minute, finding 86). The load or unload is then put at that earlier stop and marked as
//      estimated; with no such stop its place, time and distance are unknown, never made up.
// A trip is counted in the totals only when both its load and its unload were seen in the period. One still loaded at the
// end of the period, or unloaded without its load in the period, is listed apart and not counted. A trip whose load is
// above what the vehicle can carry, or that moved no distance, is listed with `review` and not counted either: a loose
// sensor cable reads as a heavy load (finding 85).
import { problemOf, deviceProblem } from './_calibration.js';

export const STOP_KMH = 3;              // at or below this the vehicle is standing
export const MIN_STOP_READINGS = 3;     // fewer readings in a stop are not enough to settle a weight
export const SETTLE_READINGS = 5;       // at most this many readings at each end of a stop make its settled weight
export const GAP_MINUTES = 30;          // a silence longer than this splits a stop
export const MIN_THRESHOLD_KG = 500;
export const MIN_TRIP_KM = 0.5;
export const CREEP_KM = 1;              // moving less than this between two stops is creeping on at the same place         // a trip shorter than this moved nothing: it is listed for review, not counted
export const MAX_TRIPS = 2000;

const finite = v => typeof v === 'number' && Number.isFinite(v);
const placeOf = s => ({ lat: finite(s.lat) ? s.lat : null, lon: finite(s.lon) ? s.lon : null });
const r0 = v => Math.round(v), r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100;
const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
export const thresholdKg = cal => Math.max(MIN_THRESHOLD_KG, 0.2 * cal.knownLoadKg);
// The heaviest load counted without a review: the vehicle's payload limit from the calibration with a fifth on top for an
// ordinary overload, or one and a half times the known load when no limit was entered.
export function reviewAboveKg(cal) {
  const cap = cal.maxPayloadKg ?? (cal.maxGrossKg != null && cal.tareKg != null ? cal.maxGrossKg - cal.tareKg : null);
  return cap != null ? 1.2 * cap : 1.5 * cal.knownLoadKg;
}

const R = 6371.0088;
export function km(a, b) {
  const rad = x => x * Math.PI / 180, dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Distance driven between two times: the device's own odometer (Traccar's totalDistance) when both ends have it,
// else the straight lines between the GPS points in between.
function distance(samples, from, to) {
  const s = samples.filter(x => x.t >= from && x.t <= to);
  if (!s.length) return 0;
  const a = s[0].odoKm, b = s[s.length - 1].odoKm;
  if (finite(a) && finite(b) && b >= a) return b - a;
  let d = 0, last = null;
  for (const x of s) { if (finite(x.lat) && finite(x.lon)) { if (last) d += km(last, x); last = x; } }
  return d;
}

// The local day of a time, for a fixed offset in minutes (Saudi Arabia is UTC+3 all year).
export const dayOf = (t, offsetMin = 180) => new Date(t + offsetMin * 60000).toISOString().slice(0, 10);

// samples: [{ t: ms, lat, lon, kmh, raw, odoKm }] in any order; raw is the sensor reading the calibration reads.
// Returns { status, ... }:
//   calibration_required [problem]      no usable calibration: no trips, no number
//   no_readings                         calibrated, but no stop in the period had enough sensor readings
//   ok                                  trips, partial trips, days and totals
export function tripsFrom(samples, cal, { device, offsetMin = 180 } = {}) {
  const problem = problemOf(cal) || (cal && deviceProblem(cal, device));
  if (problem) return cal ? { status: 'calibration_required', problem } : { status: 'calibration_required' };
  const span = cal.loadedRaw - cal.emptyRaw, kgOf = raw => (raw - cal.emptyRaw) * cal.knownLoadKg / span;
  const TH = thresholdKg(cal), lo = -0.05 * cal.knownLoadKg, hi = 3 * cal.knownLoadKg;
  const all = (samples || []).filter(x => finite(x?.t)).sort((a, b) => a.t - b.t);
  let outOfRange = 0;

  // Stops, each with its weighed readings
  const stops = []; let cur = null;
  for (const x of all) {
    const standing = finite(x.kmh) && x.kmh <= STOP_KMH;
    if (!standing || (cur && x.t - cur.last > GAP_MINUTES * 60000)) { if (cur) stops.push(cur); cur = null; }
    if (!standing) continue;
    if (!cur) cur = { from: x.t, last: x.t, lat: x.lat, lon: x.lon, w: [] };
    cur.last = x.t;
    if (!finite(cur.lat) && finite(x.lat)) { cur.lat = x.lat; cur.lon = x.lon; }
    if (finite(x.raw)) {
      const kg = kgOf(x.raw);
      if (kg < lo || kg > hi) outOfRange++; else cur.w.push({ t: x.t, kg });
    }
  }
  if (cur) stops.push(cur);

  // Settled weights: one for a short stop, two for a longer one (finding 85)
  const levels = [];
  stops.forEach((s, si) => {
    const n = s.w.length, kg = s.w.map(x => x.kg);
    if (n < MIN_STOP_READINGS) return;
    const place = placeOf(s), head = median(kg.slice(0, MIN_STOP_READINGS)), at = { place, stopFrom: s.from, stopTo: s.last, si, head };
    if (n < 2 * MIN_STOP_READINGS) { levels.push({ ...at, t: s.from, kg: median(kg), first: true, single: true }); return; }
    const k = Math.max(MIN_STOP_READINGS, Math.min(SETTLE_READINGS, Math.floor(n / 3)));
    const start = median(kg.slice(0, k)), end = median(kg.slice(-k));
    const mid = (start + end) / 2, rising = end > start;
    // When the weight crossed half way between the two, inside this stop
    const cross = s.w.find(x => rising ? x.kg >= mid : x.kg <= mid)?.t ?? s.from;
    levels.push({ ...at, t: s.from, kg: start, first: true });
    levels.push({ ...at, t: Math.abs(end - start) >= TH ? cross : s.last, kg: end, first: false });
  });
  if (!levels.length) return { status: 'no_readings', thresholdKg: r0(TH), outOfRange };
  levels.forEach((L, i) => { L.prevKg = levels[i - 1]?.kg ?? L.kg; L.prevSi = levels[i - 1]?.si ?? -1; });

  // Where and when the change first seen at L happened (finding 86): inside L's stop, or before it when the stop
  // already started changed. Before it, the change was at the stop before when that one had too few readings to settle a
  // weight (estimated), or at the stop of the settled weight before when the vehicle only crept on from it (less than
  // CREEP_KM, a truck moved forward under the loader or tipping as it rolls). Otherwise it is unknown, never made up.
  const whereOf = L => {
    const before = L.first && (!L.single || Math.abs(L.head - L.prevKg) >= TH);
    if (!before) return { t: L.t, place: L.place, from: L.stopFrom, to: L.stopTo };
    const p = stops[L.si - 1];
    if (p && L.si - 1 > L.prevSi) return { t: p.from, place: placeOf(p), from: p.from, to: p.last, estimated: true };
    if (p && L.si - 1 === L.prevSi && distance(all, p.last, L.stopFrom) < CREEP_KM) return { t: p.last, place: placeOf(p), from: p.from, to: p.last };
    return { t: null, place: null, from: null, to: null, estimated: true };
  };
  const above = reviewAboveKg(cal), iso = t => t == null ? null : new Date(t).toISOString();

  const trips = [], partial = [];
  let loaded = false, base = levels[0].kg, trip = null;
  // Ton-km is the weight on board over each stretch driven, so a load put on in two places, or dropped in two, counts
  // each stretch with what it really carried.
  const begin = (L, startKg, emptyKg, legs = []) => {
    const load = whereOf(L); trip = { load, startKg, emptyKg, carried: L.kg, low: null, legFrom: load.to, legs };
    // Loaded at an earlier stop than the one it was first seen loaded at: it carried this weight from there
    if (load.to != null && load.to < L.stopFrom) { legs.push({ from: load.to, to: L.stopFrom, kg: L.kg - emptyKg }); trip.legFrom = L.stopTo; }
    loaded = true;
  };
  const close = U => {
    const l = trip.load, u = whereOf(U), delivered = trip.carried - U.kg;
    const kmDriven = l.to != null && u.from != null ? distance(all, l.to, u.from) : null;
    const tkm = kmDriven == null ? null : trip.legs.filter(g => g.from < u.from).reduce((a, g) => a + Math.max(0, g.kg) / 1000 * distance(all, g.from, Math.min(g.to, u.from)), 0);
    const review = [];
    if (trip.carried - trip.emptyKg > above) review.push('above_limit');
    if (kmDriven != null && kmDriven < MIN_TRIP_KM) review.push('no_distance');
    const estimated = [l.estimated && 'load', u.estimated && 'unload'].filter(Boolean);
    trips.push({
      loadAt: iso(l.t), loadPlace: l.place, unloadAt: iso(u.t), unloadPlace: u.place,
      loadedKg: r0(trip.carried - trip.startKg), deliveredKg: r0(delivered),
      km: kmDriven == null ? null : r1(kmDriven), tonKm: tkm == null ? null : r1(tkm),
      day: dayOf(u.t ?? U.t, offsetMin), ...(estimated.length ? { estimated } : {}), ...(review.length ? { review } : {}),
    });
  };
  for (const L of levels) {
    if (!loaded) {
      if (L.kg - base >= TH) begin(L, base, base);
      else if (L.prevKg - L.kg >= TH) {
        // Weight fell while no load was seen: the vehicle was loaded before the period started.
        const u = whereOf(L);
        partial.push({ kind: 'unload_without_load', unloadAt: iso(u.t), unloadPlace: u.place, droppedKg: r0(L.prevKg - L.kg) });
        base = L.kg;
      } else base = Math.min(base, L.kg);
    } else {
      if (L.first && trip.legFrom != null) { trip.legs.push({ from: trip.legFrom, to: L.stopFrom, kg: L.prevKg - trip.emptyKg }); trip.legFrom = L.stopTo; }
      if (!trip.low) {
        // Loading, or on the road: what it carries is the latest settled weight, until the first drop
        if (trip.carried - L.kg >= TH) trip.low = L; else trip.carried = L.kg;
      } else if (L.kg - trip.low.kg >= TH) {
        // Loaded again after a partial unload: the first trip delivered what came off, the new one starts from what stayed
        // What stayed on board after the drop is driven on to the new load: those stretches go with the new trip
        const empty = trip.emptyKg, kept = trip.low.kg, rest = trip.legs.filter(g => g.from >= trip.low.stopFrom);
        close(trip.low); begin(L, kept, empty, rest);
      } else if (L.kg < trip.low.kg) trip.low = L;
      if (trip.low && trip.low.kg - trip.emptyKg < TH) { close(trip.low); loaded = false; trip = null; base = L.kg; }
    }
    if (trips.length >= MAX_TRIPS) break;
  }
  if (loaded && trip) partial.push({ kind: 'still_loaded', loadAt: iso(trip.load.t), loadPlace: trip.load.place, loadedKg: r0(trip.carried - trip.startKg),
    ...(trip.low ? { deliveredKg: r0(trip.carried - trip.low.kg) } : {}) });

  // Only trips that need no review count in the days and the totals
  const counted = trips.filter(t => !t.review);
  const byDay = new Map();
  for (const t of counted) {
    const d = byDay.get(t.day) || { day: t.day, trips: 0, tonnes: 0, tonKm: 0 };
    d.trips++; d.tonnes += t.deliveredKg / 1000; d.tonKm += t.tonKm ?? 0; byDay.set(t.day, d);
  }
  const days = [...byDay.values()].sort((a, b) => a.day < b.day ? -1 : 1).map(d => ({ ...d, tonnes: r2(d.tonnes), tonKm: r1(d.tonKm) }));
  const tonnes = r2(counted.reduce((s, t) => s + t.deliveredKg, 0) / 1000), tonKm = r1(counted.reduce((s, t) => s + (t.tonKm ?? 0), 0));
  return { status: 'ok', thresholdKg: r0(TH), reviewAboveKg: r0(above), outOfRange, truncated: trips.length >= MAX_TRIPS, trips, partial, days,
    totals: { trips: counted.length, tonnes, tonKm, review: trips.length - counted.length, noDistance: counted.filter(t => t.km == null).length } };
}

// The sensor's tonnes beside the weighbridge tickets recorded for the same vehicle, day by day. Only loads with the
// source 'weighbridge' and a tonnage count. difference% = (sensor - ticket) / ticket x 100. This is a check for the
// company's own use; it is not an accuracy figure for the sensor.
export function againstTickets(days, loads) {
  const map = new Map((days || []).map(d => [d.day, { day: d.day, sensorTonnes: d.tonnes, sensorTrips: d.trips, ticketTonnes: null, ticketTrips: 0, tickets: [] }]));
  for (const l of loads || []) {
    if (l.source !== 'weighbridge' || !finite(+l.tonnage) || l.tonnage === null || l.tonnage === '') continue;
    const day = String(l.date || '').slice(0, 10);
    const row = map.get(day) || { day, sensorTonnes: 0, sensorTrips: 0, ticketTonnes: null, ticketTrips: 0, tickets: [] };
    row.ticketTonnes = r2((row.ticketTonnes || 0) + +l.tonnage); row.ticketTrips += Number(l.trips) || 0;
    if (l.ticketNo) row.tickets.push(String(l.ticketNo));
    map.set(day, row);
  }
  return [...map.values()].sort((a, b) => a.day < b.day ? -1 : 1)
    .map(r => ({ ...r, differencePct: r.ticketTonnes ? r1((r.sensorTonnes - r.ticketTonnes) / r.ticketTonnes * 100) : null }));
}

// Maintenance cost per tonne delivered, from the cost recorded on work orders opened in the period. Null when no cost
// was recorded or no tonne was delivered.
export function costPerTonne(workOrders, period, tonnes) {
  const w = (workOrders || []).filter(x => { const t = Date.parse(x.opened); return t >= period.fromMs && t < period.toMs && x.cost != null && x.cost !== '' && finite(+x.cost); });
  if (!w.length || !(tonnes > 0)) return null;
  const cost = w.reduce((s, x) => s + +x.cost, 0);
  return { cost: r2(cost), workOrders: w.length, perTonne: r2(cost / tonnes) };
}
