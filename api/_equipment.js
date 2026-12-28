// Equipment use for one day (item 8): each vehicle's 24 hours split into running and moving, running and stopped,
// ignition on and standing, engine off, and unknown. Pure functions; the data comes from api/_view-equipment.js.
//
// Rules (the screen states them too):
// - The state between two positions is the state of the earlier one: ignition on and moving, running and stopped,
//   ignition on and standing, or ignition off. A position that does not say whether the ignition is on counts as unknown.
// - Ignition on is not proof that the engine runs (review finding 102). A vehicle standing with the ignition on counts as
//   running only when the device sends engine rpm (or engine load) above 0. With rpm 0, or no engine reading at all,
//   it is «ignition on, standing» and stays out of the use figure.
// - A device outage is never counted as off. A gap between two positions longer than the device's usual gap is
//   unknown: only that usual gap after a position takes its state, the rest of a longer gap is unknown. The same holds
//   after the last position. The usual gap is at least 15 minutes while the ignition is on (devices report every minute
//   or two then) and 90 minutes while it is off (Teltonika devices report about once an hour when parked by default).
//   A device set to report less often is judged by its own rhythm (review finding 113): when it sent at least
//   GAP_SAMPLES gaps of one kind in the period read, its usual gap is 1.5 times the middle one (the median), up to
//   30 minutes on and 6 hours off. So a truck parked with a 4-hour setting is off, not 15 hours unknown, while a
//   single long silence is still unknown.
// - The four parts always add up to the 24 hours of the day; what no position covers is unknown.
// - Use = running hours (moving + running and stopped) against the company's daily target for that type of vehicle. A type with
//   no target shows no percentage.
import { signalsFrom } from './_tracking.js';

export const GAP_ON_MIN = 15, GAP_OFF_MIN = 90, DAY_MS = 86400000;
export const GAP_ON_MAX = 30, GAP_OFF_MAX = 360, GAP_SAMPLES = 4;
const MOVING_KNOTS = 3; // about 5.5 km/h, when the device does not send `motion`

// Whether the engine turns, from what the device sent: true, false, or null when it sent no engine reading.
// Readings out of their physical range are not used.
export function engineRuns(a = {}, model = null, extra = undefined) {
  const s = signalsFrom(a, null, extra, model), ok = k => s[k] && s[k].quality === 'ok' ? s[k].value : null;
  const rpm = ok('engineRpm'), load = ok('engineLoad');
  if (rpm === null && load === null) return null;
  return (rpm ?? 0) > 0 || (load ?? 0) > 0;
}

export function stateOf(p, model = null, extra = undefined) {
  const a = p?.attributes || {};
  if (typeof a.ignition !== 'boolean') return 'unknown';
  if (!a.ignition) return 'off';
  const moving = typeof a.motion === 'boolean' ? a.motion : Number(p.speed) >= MOVING_KNOTS;
  if (moving) return 'moving';
  return engineRuns(a, model, extra) ? 'idle' : 'standing';
}

const timeOf = p => Date.parse(p?.fixTime || p?.deviceTime || p?.serverTime || '');

// The device's usual gap, in minutes, with the ignition on and off, from its own positions (sorted, with states):
// gaps between two positions of the same kind (both off, or both on). Fewer than GAP_SAMPLES of a kind keeps the default.
export function usualGaps(list) {
  const on = [], off = [];
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1].s, b = list[i].s, m = (list[i].t - list[i - 1].t) / 60000;
    if (a === 'unknown' || b === 'unknown' || !(m > 0)) continue;
    if (a === 'off' && b === 'off') off.push(m); else if (a !== 'off' && b !== 'off') on.push(m);
  }
  const mid = v => { const x = [...v].sort((p, q) => p - q), k = x.length >> 1; return x.length % 2 ? x[k] : (x[k - 1] + x[k]) / 2; };
  const pick = (v, low, high) => v.length < GAP_SAMPLES ? low : Math.round(Math.min(high, Math.max(low, mid(v) * 1.5)));
  return { on: pick(on, GAP_ON_MIN, GAP_ON_MAX), off: pick(off, GAP_OFF_MIN, GAP_OFF_MAX) };
}

// positions: Traccar positions of one device (any order), from GAP_OFF_MAX before the day to its end.
// Returns hours per part, rounded to 0.01; `unknown` takes the rounding, so the five always add up to 24.
export function splitDay(positions, dayStart, model = null, extra = undefined) {
  const from = +new Date(dayStart), to = from + DAY_MS, ms = { moving: 0, idle: 0, standing: 0, off: 0 };
  const list = (positions || []).map(p => ({ t: timeOf(p), s: stateOf(p, model, extra) })).filter(p => Number.isFinite(p.t) && p.t < to).sort((a, b) => a.t - b.t);
  const gaps = usualGaps(list);
  for (let i = 0; i < list.length; i++) { // [this position, the next one or its usual gap, whichever comes first)
    const p = list[i];
    if (p.s === 'unknown') continue;
    const next = i + 1 < list.length ? list[i + 1].t : Infinity;
    const start = Math.max(p.t, from), end = Math.min(next, p.t + (p.s === 'off' ? gaps.off : gaps.on) * 60000, to);
    if (end > start) ms[p.s] += end - start;
  }
  const h = v => Math.round(v / 36000) / 100;
  const out = { moving: h(ms.moving), idle: h(ms.idle), standing: h(ms.standing), off: h(ms.off) };
  out.unknown = Math.round((24 - out.moving - out.idle - out.standing - out.off) * 100) / 100;
  return out;
}
const listOf = (positions, model, extra) => (positions || []).map(p => ({ t: timeOf(p), s: stateOf(p, model, extra) }))
  .filter(p => Number.isFinite(p.t)).sort((a, b) => a.t - b.t);
// The usual gaps used for one device, in minutes, so the screen can say them (finding 113).
export const gapsOf = (positions, model = null, extra = undefined) => usualGaps(listOf(positions, model, extra));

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
