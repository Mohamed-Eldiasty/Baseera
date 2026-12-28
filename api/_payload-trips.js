// Load and unload trips from a calibrated weight sensor. Pure functions: every input is passed in, nothing is read here.
//
// The weight comes only from a calibration a person saved (api/_calibration.js). Without a usable one there are no
// trips and no tonnes: the result says calibration_required and carries no number.
//
// How a trip is found:
//   1. Readings taken while the vehicle moves are left out of the weight: road bumps shake the sensor. They still count
//      for the distance.
//   2. The vehicle's stops are runs of readings at STOP_KMH or less. Each stop with at least MIN_STOP_READINGS readings
//      gives two settled weights: the median of its first readings and the median of its last ones. A median ignores a
//      single spike from engine vibration or a door being shut.
//   3. Those settled weights, in time order, drive two states. Empty: the weight rising THRESHOLD above the lowest empty
//      weight is a load, and the weight carried is the median of the settled weights until the unload. Loaded: the weight falling THRESHOLD below the highest loaded weight and back to within THRESHOLD
//      of the empty weight it started from is an unload, and the trip is complete.
//   THRESHOLD is a fifth of the calibration's known load and at least 500 kg, so sensor noise never makes a trip.
// A trip is counted in the totals only when both its load and its unload were seen in the period. One still loaded at the
// end of the period, or unloaded without its load in the period, is listed apart and not counted.
import { problemOf, deviceProblem } from './_calibration.js';

export const STOP_KMH = 3;              // at or below this the vehicle is standing
export const MIN_STOP_READINGS = 3;     // fewer readings in a stop are not enough to settle a weight
export const SETTLE_READINGS = 5;       // at most this many readings at each end of a stop make its settled weight
export const GAP_MINUTES = 30;          // a silence longer than this splits a stop
export const MIN_THRESHOLD_KG = 500;
export const MAX_TRIPS = 2000;

const finite = v => typeof v === 'number' && Number.isFinite(v);
const r0 = v => Math.round(v), r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100;
const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
export const thresholdKg = cal => Math.max(MIN_THRESHOLD_KG, 0.2 * cal.knownLoadKg);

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

  // Two settled weights per stop that has enough readings
  const levels = [];
  for (const s of stops) {
    if (s.w.length < MIN_STOP_READINGS) continue;
    const k = Math.max(1, Math.min(SETTLE_READINGS, Math.floor(s.w.length / 3)));
    const start = median(s.w.slice(0, k).map(x => x.kg)), end = median(s.w.slice(-k).map(x => x.kg));
    const mid = (start + end) / 2, rising = end > start;
    // When the weight crossed half way between the two, inside this stop
    const cross = s.w.find(x => rising ? x.kg >= mid : x.kg <= mid)?.t ?? s.from;
    const place = { lat: finite(s.lat) ? s.lat : null, lon: finite(s.lon) ? s.lon : null };
    levels.push({ t: s.from, kg: start, place, stopFrom: s.from, stopTo: s.last });
    levels.push({ t: Math.abs(end - start) >= TH ? cross : s.last, kg: end, place, stopFrom: s.from, stopTo: s.last });
  }
  if (!levels.length) return { status: 'no_readings', thresholdKg: r0(TH), outOfRange };

  const trips = [], partial = [];
  let loaded = false, base = levels[0].kg, peak = 0, trip = null, prev = levels[0].kg;
  for (const L of levels) {
    if (!loaded) {
      if (L.kg - base >= TH) {
        loaded = true; peak = L.kg;
        trip = { loadAt: L.t, loadPlace: L.place, emptyKg: base, leftAt: L.stopTo, held: [L.kg] };
      } else if (prev - L.kg >= TH) {
        // Weight fell while no load was seen: the vehicle was loaded before the period started.
        partial.push({ kind: 'unload_without_load', unloadAt: L.t, unloadPlace: L.place, droppedKg: r0(prev - L.kg) });
        base = L.kg;
      } else base = Math.min(base, L.kg);
    } else {
      if (L.kg > peak) peak = L.kg;
      if (peak - L.kg >= TH && L.kg - trip.emptyKg < TH) {
        // The weight carried is the median of the settled weights while loaded, so one noisy short stop does not set it
        const carried = median(trip.held), unloadAt = L.t, kmDriven = distance(all, trip.leftAt, L.stopFrom), delivered = carried - L.kg;
        trips.push({
          loadAt: new Date(trip.loadAt).toISOString(), loadPlace: trip.loadPlace,
          unloadAt: new Date(unloadAt).toISOString(), unloadPlace: L.place,
          loadedKg: r0(carried - trip.emptyKg), deliveredKg: r0(delivered), km: r1(kmDriven), tonKm: r1(delivered / 1000 * kmDriven),
          day: dayOf(unloadAt, offsetMin),
        });
        loaded = false; trip = null; base = L.kg;
        if (trips.length >= MAX_TRIPS) break;
      } else trip.held.push(L.kg);
    }
    prev = L.kg;
  }
  if (loaded && trip) partial.push({ kind: 'still_loaded', loadAt: new Date(trip.loadAt).toISOString(), loadPlace: trip.loadPlace, loadedKg: r0(median(trip.held) - trip.emptyKg) });

  const byDay = new Map();
  for (const t of trips) {
    const d = byDay.get(t.day) || { day: t.day, trips: 0, tonnes: 0, tonKm: 0 };
    d.trips++; d.tonnes += t.deliveredKg / 1000; d.tonKm += t.tonKm; byDay.set(t.day, d);
  }
  const days = [...byDay.values()].sort((a, b) => a.day < b.day ? -1 : 1).map(d => ({ ...d, tonnes: r2(d.tonnes), tonKm: r1(d.tonKm) }));
  const tonnes = r2(trips.reduce((s, t) => s + t.deliveredKg, 0) / 1000), tonKm = r1(trips.reduce((s, t) => s + t.tonKm, 0));
  return { status: 'ok', thresholdKg: r0(TH), outOfRange, truncated: trips.length >= MAX_TRIPS, trips, partial, days, totals: { trips: trips.length, tonnes, tonKm } };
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
