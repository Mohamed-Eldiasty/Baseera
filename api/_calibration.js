// Weight from an analog sensor reading, per vehicle. Nothing here guesses: without a valid calibration there is no weight.
//
// A calibration is two readings of the vehicle's own sensor, taken by a person:
//   emptyRaw     the raw reading with the body empty
//   loadedRaw    the raw reading with a known load on board (from a weighbridge ticket)
//   knownLoadKg  that known load
// Payload is then (raw - emptyRaw) x knownLoadKg / (loadedRaw - emptyRaw), a straight line through the two points.
// tareKg (the empty vehicle's weight) gives the gross weight, and maxPayloadKg or maxGrossKg the overload alert.
// The raw value is what the device sends: for Teltonika analog input 1 (IO 9) that is millivolts.

import { analogInput1Mv, staleMinutes } from './_tracking.js';
export const SENSORS = ['io9'];            // attributes a calibration may read; more are added when a device needs them
const MAX_RAW = 65535;                     // IO 9 is 2 bytes unsigned
// Review finding 42: two readings close together turn sensor noise into tonnes. 100 mV apart is the least we accept;
// the screen shows what 1 mV is worth for the calibration being entered.
export const MIN_SPAN = 100;
export const MIN_KNOWN_KG = 500;           // finding 44: a known load in tonnes (20 for 20 t) is refused
export const MAX_KG = 200000;              // no road vehicle weighs more; a bigger figure is a typing mistake (finding 44)

const finite = v => typeof v === 'number' && Number.isFinite(v);
const round = (v, d = 0) => Math.round(v * 10 ** d) / 10 ** d;

// Why a calibration cannot be used, or null when it can. The same rules apply when it is saved.
export function problemOf(c) {
  if (!c) return 'missing';
  if (!SENSORS.includes(c.sensor)) return 'unknown sensor';
  if (![c.emptyRaw, c.loadedRaw].every(v => finite(v) && v >= 0 && v <= MAX_RAW)) return 'readings out of range';
  if (!finite(c.knownLoadKg) || c.knownLoadKg <= 0) return 'known load must be above zero';
  if (Math.abs(c.loadedRaw - c.emptyRaw) < 1) return 'the two readings are the same';
  if (Math.abs(c.loadedRaw - c.emptyRaw) < MIN_SPAN) return 'the two readings must be at least ' + MIN_SPAN + ' apart';
  if (c.knownLoadKg < MIN_KNOWN_KG) return 'known load must be at least ' + MIN_KNOWN_KG + ' kg';
  for (const k of ['knownLoadKg', 'tareKg', 'maxPayloadKg', 'maxGrossKg']) {
    if (c[k] != null && !(finite(c[k]) && c[k] > 0)) return k + ' must be above zero';
    if (c[k] != null && c[k] > MAX_KG) return k + ' must be at most ' + MAX_KG + ' kg';
  }
  // Finding 44: a gross limit needs the empty weight, or the overload alert could never fire.
  if (c.maxGrossKg != null && c.tareKg == null) return 'maxGrossKg needs tareKg';
  if (c.maxGrossKg != null && c.maxGrossKg <= c.tareKg) return 'maxGrossKg must be above tareKg';
  // Finding 45: a light known load leaves most of the payload outside the calibrated span.
  const cap = payloadCap(c);
  if (cap != null && c.knownLoadKg < cap / 2) return 'known load must be at least half the maximum payload';
  return null;
}
const payloadCap = c => c.maxPayloadKg ?? (c.maxGrossKg != null && c.tareKg != null ? c.maxGrossKg - c.tareKg : null);

// Why a saved calibration no longer fits the device it was made for (finding 46): Traccar now shows another IMEI or
// another name for that device id, so the sensor may be in another vehicle. Moving a device is done in the registry.
export function deviceProblem(c, device) {
  if (!device) return null;
  if (!c.uniqueId) return 'saved without the device identity: calibrate again';
  if (c.uniqueId !== device.imei) return 'the device IMEI changed: calibrate again';
  if (c.deviceName != null && c.deviceName !== device.name) return 'the device was renamed: calibrate again';
  return null;
}

// The calibration in use for one vehicle: the newest by date (then id) among that vehicle's records that is not
// cancelled and not dated in the future (finding 43). With `tenant` (the company the vehicle is registered to), only
// that company's calibrations count, so one made before the vehicle had a company stays behind (finding 46).
export function currentFor(list, deviceId, { now = new Date().toISOString(), tenant } = {}) {
  let best = null;
  for (const c of list || []) {
    if (c.deviceId !== deviceId || c.cancelledAt || !(c.date <= now)) continue;
    if (tenant != null && (c.tenantId ?? null) !== tenant) continue;
    if (!best || c.date > best.date || (c.date === best.date && c.id > best.id)) best = c;
  }
  return best;
}

// The weight for one reading. Always says why when there is no weight.
//   { status: 'calibration_required' }                 no calibration, or one that cannot be used (with `problem`)
//   { status: 'no_reading', calibrationId }            calibrated, but the device sent no value for the sensor
//   { status: 'ok' | 'out_of_range' | 'old_reading', netKg, grossKg, overload, raw, calibrationId, calibratedAt[, readAt] }
// out_of_range: the reading is well below empty or far above the calibrated span, so the number is shown but not trusted.
// `above` says which: far above the span is reported as an overload when the vehicle has a limit (finding 45), since the
// known load is at least half the limit, so three times it is past the limit.
// `device` ({ imei, name } as Traccar has them now) is checked against the device the calibration was made for.
// `readAt` is when the device sent the reading. Older than the stale limit of the other sensors (finding 46), the
// status is 'old_reading': the numbers stay for reference, the overload alert is left empty.
export function weightFrom(cal, raw, device, readAt, now = Date.now()) {
  const problem = problemOf(cal) || (cal && deviceProblem(cal, device));
  if (problem) return cal ? { status: 'calibration_required', problem, calibrationId: cal.id ?? null } : { status: 'calibration_required' };
  if (!finite(raw)) return { status: 'no_reading', calibrationId: cal.id, sensor: cal.sensor };
  const span = cal.loadedRaw - cal.emptyRaw, net = (raw - cal.emptyRaw) * cal.knownLoadKg / span;
  const gross = cal.tareKg != null ? net + cal.tareKg : null;
  const above = net > 3 * cal.knownLoadKg, wild = above || net < -0.05 * cal.knownLoadKg;
  const hasLimit = cal.maxPayloadKg != null || cal.maxGrossKg != null;
  const overload = wild ? (above && hasLimit ? true : null) : (cal.maxPayloadKg != null && net > cal.maxPayloadKg) || (cal.maxGrossKg != null && gross != null && gross > cal.maxGrossKg);
  const out = { status: wild ? 'out_of_range' : 'ok', sensor: cal.sensor, raw, netKg: round(net), grossKg: gross == null ? null : round(gross),
    overload: overload == null ? null : !!overload, calibrationId: cal.id, calibratedAt: cal.date };
  if (wild) out.above = above;
  if (readAt != null) {
    out.readAt = readAt;
    const t = Date.parse(readAt);
    if (!Number.isFinite(t) || now - t > staleMinutes() * 60000) { out.status = 'old_reading'; out.overload = null; }
  }
  return out;
}

// The reading a calibration reads, from a normalized position (api/_tracking.js) or raw Traccar attributes.
// io9 is analog input 1 in millivolts, also when Traccar sends it as adc1 in volts (a device with its model set, finding 41).
export const readingOf = (sensor, position) => {
  const a = position?.raw ?? position?.attributes;
  if (sensor === 'io9') return analogInput1Mv(a || {})?.raw;
  const v = a?.[sensor];
  return typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(+v) ? +v : undefined;
};
