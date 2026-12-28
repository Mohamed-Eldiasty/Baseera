// Equipment use for one day (item 8): each vehicle's 24 hours split into running and moving, running and stopped,
// engine off, and unknown. Pure functions; the data comes from api/_view-equipment.js.
//
// Rules (the screen states them too):
// - The state between two positions is the state of the earlier one: ignition on and moving, ignition on and stopped,
//   or ignition off. A position that does not say whether the ignition is on counts as unknown.
// - A device outage is never counted as off. A gap between two positions longer than the device's usual gap is
//   unknown: 15 minutes while the engine runs (devices report every minute or two then) and 90 minutes while it is
//   off (Teltonika devices report about once an hour when parked): only that usual gap after a position takes its state,
//   the rest of a longer gap is unknown. The same holds after the last position.
// - The four parts always add up to the 24 hours of the day; what no position covers is unknown.
// - Use = running hours (moving + stopped) against the company's daily target for that type of vehicle. A type with
//   no target shows no percentage.
export const GAP_ON_MIN = 15, GAP_OFF_MIN = 90, DAY_MS = 86400000;
const MOVING_KNOTS = 3; // about 5.5 km/h, when the device does not send `motion`

export function stateOf(p) {
  const a = p?.attributes || {};
  if (typeof a.ignition !== 'boolean') return 'unknown';
  if (!a.ignition) return 'off';
  const moving = typeof a.motion === 'boolean' ? a.motion : Number(p.speed) >= MOVING_KNOTS;
  return moving ? 'moving' : 'idle';
}

const timeOf = p => Date.parse(p?.fixTime || p?.deviceTime || p?.serverTime || '');

// positions: Traccar positions of one device (any order), from a little before the day to its end.
// Returns hours per part, rounded to 0.01; `unknown` takes the rounding, so the four always add up to 24.
export function splitDay(positions, dayStart) {
  const from = +new Date(dayStart), to = from + DAY_MS, ms = { moving: 0, idle: 0, off: 0 };
  const list = (positions || []).map(p => ({ t: timeOf(p), s: stateOf(p) })).filter(p => Number.isFinite(p.t) && p.t < to).sort((a, b) => a.t - b.t);
  for (let i = 0; i < list.length; i++) { // [this position, the next one or its usual gap, whichever comes first)
    const p = list[i];
    if (p.s === 'unknown') continue;
    const next = i + 1 < list.length ? list[i + 1].t : Infinity;
    const start = Math.max(p.t, from), end = Math.min(next, p.t + (p.s === 'off' ? GAP_OFF_MIN : GAP_ON_MIN) * 60000, to);
    if (end > start) ms[p.s] += end - start;
  }
  const h = v => Math.round(v / 36000) / 100;
  const out = { moving: h(ms.moving), idle: h(ms.idle), off: h(ms.off) };
  out.unknown = Math.round((24 - out.moving - out.idle - out.off) * 100) / 100;
  return out;
}

// Daily hours targets per vehicle type, as a company saves them: only known type names, 0.5 to 24 hours.
export const TYPES = ['truck', 'tanker', 'trailer', 'tractor', 'crane', 'excavator', 'loader', 'dumper', 'bus', 'van', 'pickup', 'car', 'other'];
export function cleanTargets(v) {
  const out = {};
  for (const [k, x] of Object.entries(v && typeof v === 'object' ? v : {})) {
    if (!TYPES.includes(k) || x === null || x === '') continue;
    const n = Number(x);
    if (!Number.isFinite(n) || n < 0.5 || n > 24) throw new Error('target ' + k);
    out[k] = Math.round(n * 2) / 2;
  }
  return out;
}

export const typeOf = d => TYPES.includes(d?.category) ? d.category : 'other';

export function useOf(split, target) {
  if (!target) return null;
  return Math.round((split.moving + split.idle) / target * 100);
}
