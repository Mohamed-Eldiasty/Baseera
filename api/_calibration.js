// Weight from an analog sensor reading, per vehicle. Nothing here guesses: without a valid calibration there is no weight.
//
// A calibration is two readings of the vehicle's own sensor, taken by a person:
//   emptyRaw     the raw reading with the body empty
//   loadedRaw    the raw reading with a known load on board (from a weighbridge ticket)
//   knownLoadKg  that known load
// Payload is then (raw - emptyRaw) x knownLoadKg / (loadedRaw - emptyRaw), a straight line through the two points.
// tareKg (the empty vehicle's weight) gives the gross weight, and maxPayloadKg or maxGrossKg the overload alert.
// The raw value is what the device sends: for Teltonika analog input 1 (IO 9) that is millivolts.

import { analogInput1Mv } from './_tracking.js';
export const SENSORS = ['io9'];            // attributes a calibration may read; more are added when a device needs them
const MAX_RAW = 65535;                     // IO 9 is 2 bytes unsigned

const finite = v => typeof v === 'number' && Number.isFinite(v);
const round = (v, d = 0) => Math.round(v * 10 ** d) / 10 ** d;

// Why a calibration cannot be used, or null when it can. The same rules apply when it is saved.
export function problemOf(c) {
  if (!c) return 'missing';
  if (!SENSORS.includes(c.sensor)) return 'unknown sensor';
  if (![c.emptyRaw, c.loadedRaw].every(v => finite(v) && v >= 0 && v <= MAX_RAW)) return 'readings out of range';
  if (!finite(c.knownLoadKg) || c.knownLoadKg <= 0) return 'known load must be above zero';
  if (Math.abs(c.loadedRaw - c.emptyRaw) < 1) return 'the two readings are the same';
  for (const k of ['tareKg', 'maxPayloadKg', 'maxGrossKg']) if (c[k] != null && !(finite(c[k]) && c[k] > 0)) return k + ' must be above zero';
  return null;
}

// The calibration in use for one vehicle: the newest by date (then id) among that vehicle's records.
export function currentFor(list, deviceId) {
  let best = null;
  for (const c of list || []) if (c.deviceId === deviceId && (!best || c.date > best.date || (c.date === best.date && c.id > best.id))) best = c;
  return best;
}

// The weight for one reading. Always says why when there is no weight.
//   { status: 'calibration_required' }                 no calibration, or one that cannot be used (with `problem`)
//   { status: 'no_reading', calibrationId }            calibrated, but the device sent no value for the sensor
//   { status: 'ok' | 'out_of_range', netKg, grossKg, overload, raw, calibrationId, calibratedAt }
// out_of_range: the reading is well below empty or far above the calibrated span, so the number is shown but not trusted.
export function weightFrom(cal, raw) {
  const problem = problemOf(cal);
  if (problem) return cal ? { status: 'calibration_required', problem, calibrationId: cal.id ?? null } : { status: 'calibration_required' };
  if (!finite(raw)) return { status: 'no_reading', calibrationId: cal.id, sensor: cal.sensor };
  const span = cal.loadedRaw - cal.emptyRaw, net = (raw - cal.emptyRaw) * cal.knownLoadKg / span;
  const gross = cal.tareKg != null ? net + cal.tareKg : null;
  const wild = net < -0.05 * cal.knownLoadKg || net > 3 * cal.knownLoadKg;
  const overload = wild ? null : (cal.maxPayloadKg != null && net > cal.maxPayloadKg) || (cal.maxGrossKg != null && gross != null && gross > cal.maxGrossKg);
  return { status: wild ? 'out_of_range' : 'ok', sensor: cal.sensor, raw, netKg: round(net), grossKg: gross == null ? null : round(gross),
    overload: overload == null ? null : !!overload, calibrationId: cal.id, calibratedAt: cal.date };
}

// The reading a calibration reads, from a normalized position (api/_tracking.js) or raw Traccar attributes.
// io9 is analog input 1 in millivolts, also when Traccar sends it as adc1 in volts (a device with its model set, finding 41).
export const readingOf = (sensor, position) => {
  const a = position?.raw ?? position?.attributes;
  if (sensor === 'io9') return analogInput1Mv(a || {})?.raw;
  const v = a?.[sensor];
  return typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(+v) ? +v : undefined;
};
