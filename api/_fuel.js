// Refuels and suspected drains from the fuel readings a device sent (comparison item 11). Pure functions; the data comes
// from api/_view-fuel.js.
//
// Rules (the screen states them too):
// - Only real readings count. The amount is in litres when the device sends litres in the tank (fuelVolume, e.g. io84
//   on an FMC650 or `fuel` from Traccar); otherwise in percent of the tank (fuelLevel). Nothing is turned from percent
//   into litres, because the tank size is not known. A device that sends neither has no fuel events, and says so.
// - Readings out of their physical range are not used. Each reading is smoothed with the middle value (the median) of
//   it and its two neighbours on each side, so one jumpy reading (fuel sloshing on a slope) is not an event.
// - A refuel is a rise, a suspected drain a fall, of at least MIN_L litres or MIN_PCT percent, reached within
//   MAX_SPAN minutes, while the vehicle stands still (not moving at the start, at the end and in at least 80% of the
//   readings in between). A fall while driving is fuel being used, and is never called a drain.
// - The new level has to hold: the readings in the HOLD minutes after it (or, when the device sends less often, the
//   next reading within GAP minutes) stay within half the threshold. Otherwise it was a passing jump, not fuel going in
//   or out. A change with no reading after it yet is not shown.
// - When the device was silent for more than GAP minutes inside the change, the change happened while it sent nothing:
//   it is still shown, marked so, at the last place the device reported before the silence.
// - A suspected drain is only a reading of the fuel sensor. It is not proof of theft: it says when and where to look.
import { signalsFrom } from './_tracking.js';

export const MIN_L = 15, MIN_PCT = 5, MAX_SPAN = 60, HOLD = 10, GAP = 120, STILL_KNOTS = 3, STILL_SHARE = 0.8;
const MIN = 60000;

const r1 = x => Math.round(x * 10) / 10;
const stillOf = p => {
  const a = p?.attributes || {};
  if (typeof a.motion === 'boolean') return !a.motion;
  return !(Number(p?.speed) >= STILL_KNOTS);
};

// Positions -> the fuel readings, in time order: {t, v, lat, lon, still}. Litres when the device sent litres in any
// reading of the period, else percent. unit null when it sent neither.
export function fuelSeries(positions = [], model = null, extra = undefined) {
  const pts = [];
  for (const p of positions) {
    const t = Date.parse(p?.fixTime || p?.deviceTime || '');
    if (!Number.isFinite(t)) continue;
    const s = signalsFrom(p.attributes || {}, null, extra, model);
    const ok = k => s[k] && s[k].quality === 'ok' ? s[k].value : null;
    pts.push({ t, L: ok('fuelVolume'), pct: ok('fuelLevel'), lat: p.latitude ?? null, lon: p.longitude ?? null, still: stillOf(p) });
  }
  pts.sort((a, b) => a.t - b.t);
  const unit = pts.some(x => x.L !== null) ? 'L' : pts.some(x => x.pct !== null) ? '%' : null;
  const key = unit === 'L' ? 'L' : 'pct';
  return { unit, points: unit ? pts.filter(x => x[key] !== null).map(x => ({ t: x.t, v: x[key], lat: x.lat, lon: x.lon, still: x.still })) : [] };
}

// The median of each reading and its two neighbours on each side.
export function smooth(values) {
  return values.map((_, i) => {
    const w = values.slice(Math.max(0, i - 2), i + 3).slice().sort((a, b) => a - b);
    return w[(w.length - 1) >> 1];
  });
}

// The fuel series -> {events, readings}. Each event: kind 'refuel' or 'drain', start and end (ms), before, after and
// amount (signed, in the series unit), where it stood (lat, lon) and acrossGap when the device was silent during it.
export function fuelEvents({ unit, points } = {}, opts = {}) {
  const thr = opts.min ?? (unit === 'L' ? MIN_L : MIN_PCT), span = (opts.span ?? MAX_SPAN) * MIN, hold = (opts.hold ?? HOLD) * MIN;
  const gap = (opts.gap ?? GAP) * MIN, events = [];
  if (!unit || points.length < 3) return { events, readings: points.length };
  const s = smooth(points.map(p => p.v));
  let i = 0;
  while (i < points.length - 1) {
    let end = -1, dir = 0;
    for (let j = i + 1; j < points.length && points[j].t - points[i].t <= span; j++) {
      const d = s[j] - s[i];
      if (Math.abs(d) >= thr) { end = j; dir = Math.sign(d); break; }
    }
    if (end < 0) { i++; continue; }
    // carry on while it keeps going the same way within the span (a refuel often comes in over several readings)
    while (end + 1 < points.length && points[end + 1].t - points[i].t <= span && (s[end + 1] - s[end]) * dir > 0) end++;
    // the change starts at the last reading still at the old level, not at the reading the search started from
    let a = i;
    for (let k = i; k < end; k++) if (Math.abs(s[k] - s[i]) <= thr / 4) a = k;
    const run = points.slice(a, end + 1), stillShare = run.filter(p => p.still).length / run.length;
    const still = points[a].still && points[end].still && stillShare >= STILL_SHARE;
    // the readings HOLD minutes after it; a parked device may send only one an hour, so then the next one (within GAP)
    let after = points.slice(end + 1).filter(p => p.t - points[end].t <= hold);
    if (!after.length && end + 1 < points.length && points[end + 1].t - points[end].t <= gap) after = [points[end + 1]];
    const holds = after.length > 0 && after.every((p, k) => Math.abs(s[end + 1 + k] - s[end]) <= thr / 2);
    if (!still || !holds) { i++; continue; }
    let acrossGap = false, at = points[a];
    for (let k = a + 1; k <= end; k++) if (points[k].t - points[k - 1].t > gap) { acrossGap = true; at = points[k - 1]; }
    events.push({ kind: dir > 0 ? 'refuel' : 'drain', start: points[a].t, end: points[end].t, before: r1(s[a]), after: r1(s[end]),
      amount: r1(s[end] - s[a]), unit, lat: at.lat, lon: at.lon, acrossGap });
    i = end;
  }
  return { events, readings: points.length };
}
