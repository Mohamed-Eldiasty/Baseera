// Trip plans against what happened (comparison item 13). Pure functions, no I/O.
// A plan is a vehicle and its stops in order, each with a place, a radius and an optional planned time. What happened comes
// only from the vehicle's own Traccar positions: a stop is reached at the first valid position inside its radius after the
// previous stop was reached, and left at the first valid position outside it after that. Nothing is estimated: a stop with
// no position inside its radius is not reached, and when the vehicle sent nothing after a stop's time, whether it came is
// unknown. A vehicle still inside a stop reaches no later stop.
export const RADIUS_M = 300, MIN_RADIUS_M = 50, MAX_RADIUS_M = 5000, LATE_MIN = 15, MAX_STOPS = 20, BEFORE_H = 2, AFTER_H = 6;
const ms = t => { const x = Date.parse(t); return Number.isFinite(x) ? x : null; };
export function metres(a, b) {
  const R = 6371000, r = x => x * Math.PI / 180, dLat = r(b.lat - a.lat), dLon = r(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
// The window of positions a plan needs: from BEFORE_H before its first planned time to AFTER_H after its last.
export function windowOf(plan) {
  const t = plan.stops.map(s => ms(s.planned)).filter(x => x != null);
  return t.length ? { from: Math.min(...t) - BEFORE_H * 3600000, to: Math.max(...t) + AFTER_H * 3600000 } : null;
}
/* positions: [{latitude, longitude, fixTime, valid}] of the plan's vehicle in its window; now: ms
   -> stops with arrived, left, dwellMin, delayMin and state: 'on-time', 'late', 'early', 'reached' (no planned time),
   'waiting' (its time has not passed), 'not-reached' (the vehicle sent positions after its time but never came), or
   'unknown' (the vehicle sent nothing after its time, so whether it came is not known). */
export function matchPlan(plan, positions, now = Date.now()) {
  const pts = (positions || []).filter(p => p && p.valid !== false && Number.isFinite(+p.latitude) && Number.isFinite(+p.longitude) && ms(p.fixTime) != null)
    .map(p => ({ lat: +p.latitude, lon: +p.longitude, t: ms(p.fixTime) })).sort((a, b) => a.t - b.t);
  let i = 0; const lastFix = pts.length ? pts[pts.length - 1].t : null;
  const stops = plan.stops.map(s => {
    const planned = ms(s.planned), r = s.radiusM || RADIUS_M;
    let arrived = null, left = null, k = i;
    for (; k < pts.length; k++) if (metres(pts[k], s) <= r) { arrived = pts[k].t; break; }
    // a stop never reached leaves the search where it was, so a skipped stop does not hide the next one
    if (arrived != null) { i = pts.length; for (let j = k + 1; j < pts.length; j++) if (metres(pts[j], s) > r) { left = pts[j].t; i = j; break; } }
    const delayMin = arrived != null && planned != null ? Math.round((arrived - planned) / 60000) : null;
    const state = arrived != null ? delayMin == null ? 'reached' : delayMin > LATE_MIN ? 'late' : delayMin < -LATE_MIN ? 'early' : 'on-time'
      : planned == null || now <= planned + LATE_MIN * 60000 ? 'waiting' : lastFix != null && lastFix > planned + LATE_MIN * 60000 ? 'not-reached' : 'unknown';
    return { name: s.name, planned: s.planned ?? null, arrived: arrived == null ? null : new Date(arrived).toISOString(),
      left: left == null ? null : new Date(left).toISOString(), dwellMin: arrived != null && left != null ? Math.round((left - arrived) / 60000) : null, delayMin, state };
  });
  const late = stops.filter(s => s.state === 'late' || s.state === 'not-reached').length;
  return { stops, reached: stops.filter(s => s.arrived).length, late, done: stops.every(s => s.arrived) };
}
