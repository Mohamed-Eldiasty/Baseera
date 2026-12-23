// Maintenance and fleet analytics. Pure functions: every input is passed in, nothing is read here.
// Every figure says where it came from. When the data is not there the figure is null, with a reason,
// never a zero or an estimate.

const r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100;
const inPeriod = (iso, p) => { const t = new Date(iso).getTime(); return t >= p.fromMs && t < p.toMs; };

// Hours a vehicle is meant to be available in the period: planned hours per day if set, else 24.
export function basisHours(days, plannedHoursPerDay) {
  return { hours: r2(days * (plannedHoursPerDay || 24)), basis: plannedHoursPerDay ? 'planned' : 'calendar' };
}

// Reliability from work orders opened in the period.
//   failures      work orders of type BD (breakdown) or CM (corrective)
//   availability  (basis hours - downtime) / basis hours; downtime counts every work order type, capped at the basis
//   MTBF          uptime / failures          MTTR   repair downtime (BD + CM) / failures
export function reliability(workOrders, period, basisH) {
  const w = workOrders.filter(x => inPeriod(x.opened, period));
  const fails = w.filter(x => x.type === 'BD' || x.type === 'CM');
  const repairDownH = fails.reduce((s, x) => s + (+x.downtimeH || 0), 0);
  const plannedDownH = w.filter(x => x.type === 'PM' || x.type === 'INS').reduce((s, x) => s + (+x.downtimeH || 0), 0);
  const downH = Math.min(basisH, repairDownH + plannedDownH), upH = basisH - downH;
  return {
    workOrders: w.length, failures: fails.length, repairDownH: r1(repairDownH), plannedDownH: r1(plannedDownH),
    availability: basisH ? r1(upH / basisH * 100) : null,
    mtbfH: fails.length ? r1(upH / fails.length) : null, mttrH: fails.length ? r1(repairDownH / fails.length) : null,
    cost: r2(w.reduce((s, x) => s + (+x.cost || 0), 0)), openWorkOrders: w.filter(x => x.status !== 'closed').length,
    upH, // kept for fleet totals, removed before sending
  };
}

// Utilization and fuel from Traccar's summary report for the period.
// Traccar gives engineHours in ms, distance in m, spentFuel in litres (from the fuel level falling, so a refuel makes it wrong).
export function utilization(summary, basisH) {
  if (!summary) return { engineHours: null, distanceKm: null, utilization: null, fuelL: null, fuelPer100Km: null, fuelPerHour: null, reason: 'no report' };
  const km = Number.isFinite(summary.distance) ? r1(summary.distance / 1000) : null;
  let engineH = Number.isFinite(summary.engineHours) ? summary.engineHours / 3600000 : null, reason = null;
  // 0 engine hours while the vehicle moved means the device sends no ignition or hours, not that the engine was off
  if (engineH === 0 && km > 1) { engineH = null; reason = 'engine hours not reported'; }
  const fuel = Number.isFinite(summary.spentFuel) && summary.spentFuel > 0 ? summary.spentFuel : null;
  return {
    engineHours: engineH === null ? null : r1(engineH),
    distanceKm: km,
    utilization: engineH === null || !basisH ? null : r1(engineH / basisH * 100),
    fuelL: fuel === null ? null : r1(fuel),
    fuelSource: fuel === null ? null : 'fuel level drop (Traccar)',
    fuelPer100Km: fuel !== null && km > 10 ? r1(fuel / km * 100) : null,
    fuelPerHour: fuel !== null && engineH > 0.5 ? r1(fuel / engineH) : null,
    maxSpeedKmh: Number.isFinite(summary.maxSpeed) ? r1(summary.maxSpeed * 1.852) : null,
    reason,
  };
}

// Productivity % = actual tonnage / target tonnage x 100, target = target per day x days in the period.
// Tonnage comes from load records (weighbridge or manual), never from GPS.
export function productivity(loads, period, targetPerDay, days) {
  const l = loads.filter(x => inPeriod(x.date, period));
  const tonnage = l.reduce((s, x) => s + (+x.tonnage || 0), 0), trips = l.reduce((s, x) => s + (+x.trips || 0), 0);
  const target = targetPerDay ? targetPerDay * days : null;
  return {
    tonnage: r2(tonnage), trips, tonnagePerTrip: trips ? r2(tonnage / trips) : null,
    targetTonnage: target === null ? null : r2(target),
    percent: target ? r1(tonnage / target * 100) : null,
    reason: target ? null : 'no tonnage target for this vehicle',
  };
}

// Engine state from the latest position (normalized by api/_tracking.js).
export function engineState(position, coolantMax) {
  const s = position?.signals || {};
  const ok = k => s[k] && s[k].quality === 'ok' ? s[k].value : null;
  const coolant = ok('coolantTemp');
  return {
    engineHours: ok('engineHours'), coolantTemp: coolant, overheating: coolant !== null && coolant > coolantMax,
    faults: position?.faults || [], badSignals: Object.keys(s).filter(k => s[k].quality !== 'ok'),
    reported: Object.keys(s),
  };
}

// Fleet totals: ratios of sums, so a big vehicle and a small one weigh by their hours and targets.
export function fleetTotals(rows) {
  const sum = (f, list = rows) => list.reduce((s, r) => s + (f(r) || 0), 0);
  const basis = sum(r => r.basisHours), failures = sum(r => r.reliability.failures), up = sum(r => r.reliability.upH);
  const withHours = rows.filter(r => r.utilization.engineHours !== null), withTarget = rows.filter(r => r.productivity.targetTonnage);
  return {
    vehicles: rows.length,
    availability: basis ? r1(up / basis * 100) : null,
    failures, mtbfH: failures ? r1(up / failures) : null,
    mttrH: failures ? r1(sum(r => r.reliability.repairDownH) / failures) : null,
    maintenanceCost: r2(sum(r => r.reliability.cost)),
    utilization: withHours.length ? r1(sum(r => r.utilization.engineHours, withHours) / sum(r => r.basisHours, withHours) * 100) : null,
    vehiclesWithEngineHours: withHours.length,
    tonnage: r2(sum(r => r.productivity.tonnage)),
    productivity: withTarget.length ? r1(sum(r => r.productivity.tonnage, withTarget) / sum(r => r.productivity.targetTonnage, withTarget) * 100) : null,
    vehiclesWithTarget: withTarget.length,
    overheating: rows.filter(r => r.engine.overheating).length,
    withFaults: rows.filter(r => r.engine.faults.length).length,
  };
}
