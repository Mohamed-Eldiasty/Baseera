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
// A work order with no downtime hours entered makes availability and MTBF unknown (null), and a failure with no hours
// makes MTTR unknown. They are counted in missingHours and failuresWithoutHours, never taken as 0.
const known = v => v !== null && v !== undefined && v !== '' && Number.isFinite(+v);
export function reliability(workOrders, period, basisH) {
  const w = workOrders.filter(x => inPeriod(x.opened, period));
  const fails = w.filter(x => x.type === 'BD' || x.type === 'CM');
  const hours = list => list.reduce((s, x) => s + (known(x.downtimeH) ? +x.downtimeH : 0), 0);
  const missingHours = w.filter(x => !known(x.downtimeH)).length, failuresWithoutHours = fails.filter(x => !known(x.downtimeH)).length;
  const repairDownH = hours(fails), plannedDownH = hours(w.filter(x => x.type === 'PM' || x.type === 'INS'));
  const downH = Math.min(basisH, repairDownH + plannedDownH), upH = missingHours ? null : basisH - downH;
  return {
    workOrders: w.length, failures: fails.length, repairDownH: r1(repairDownH), plannedDownH: r1(plannedDownH),
    missingHours, failuresWithoutHours, failuresWithHours: fails.length - failuresWithoutHours,
    availability: basisH && upH !== null ? r1(upH / basisH * 100) : null,
    mtbfH: fails.length && upH !== null ? r1(upH / fails.length) : null,
    mttrH: fails.length && !failuresWithoutHours ? r1(repairDownH / fails.length) : null,
    cost: r2(w.reduce((s, x) => s + (known(x.cost) ? +x.cost : 0), 0)), missingCost: w.filter(x => !known(x.cost)).length,
    openWorkOrders: w.filter(x => x.status !== 'closed').length,
    reason: missingHours ? `downtime hours missing on ${missingHours} work order(s)` : null,
    upH, // kept for fleet totals, removed before sending
  };
}

// Item 12: what a vehicle cost in the period, from the work orders opened in it.
//   parts, tyres, labour, other  from the cost lines of work orders that have them
//   unsplit                      the cost of work orders entered as one figure, with no lines
//   missingCost                  work orders with no cost at all: counted, never taken as 0
//   per100Km, perEngineHour      against the distance and engine hours in Traccar's report, only when there is enough of
//                                either (over 100 km, over 1 hour) and no work order is missing its cost
//   ofValue                      the cost as a share of the vehicle's current value, only when the company entered one
// The figures inform a decision to repair or sell; the screen makes no decision.
export const COST_KINDS = ['part', 'tyre', 'labour', 'other'];
export function costOf(workOrders, period, util, value) {
  const w = workOrders.filter(x => inPeriod(x.opened, period)), by = { part: 0, tyre: 0, labour: 0, other: 0 };
  let unsplit = 0, missingCost = 0;
  for (const x of w) {
    if (Array.isArray(x.lines) && x.lines.length) for (const l of x.lines) by[COST_KINDS.includes(l.kind) ? l.kind : 'other'] += (+l.qty || 0) * (+l.unit || 0);
    else if (known(x.cost)) unsplit += +x.cost;
    else missingCost++;
  }
  const total = by.part + by.tyre + by.labour + by.other + unsplit, km = util?.distanceKm, h = util?.engineHours;
  const v = known(value) && +value > 0 ? +value : null;
  return {
    workOrders: w.length, total: r2(total), parts: r2(by.part), tyres: r2(by.tyre), labour: r2(by.labour), other: r2(by.other), unsplit: r2(unsplit), missingCost,
    per100Km: !missingCost && km > 100 ? r2(total / km * 100) : null,
    perEngineHour: !missingCost && h > 1 ? r2(total / h) : null,
    value: v, ofValue: v && !missingCost ? r1(total / v * 100) : null,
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
    fuelSource: fuel === null ? null : 'fuel level drop',
    fuelPer100Km: fuel !== null && km > 10 ? r1(fuel / km * 100) : null,
    fuelPerHour: fuel !== null && engineH > 0.5 ? r1(fuel / engineH) : null,
    // 0 with distance: the receiver sent no top speed (periods over a day are worked out from the first and last records)
    maxSpeedKmh: Number.isFinite(summary.maxSpeed) && (summary.maxSpeed > 0 || !(km > 0)) ? r1(summary.maxSpeed * 1.852) : null,
    reason,
  };
}

// Productivity % = actual tonnage / target tonnage x 100, target = target per day x days in the period.
// Tonnage comes from load records (weighbridge or manual), never from GPS. With no load records in the period,
// or a record with no tonnage, the percent is unknown (null), not 0.
export function productivity(loads, period, targetPerDay, days) {
  const l = loads.filter(x => inPeriod(x.date, period));
  const loadsWithoutTonnage = l.filter(x => !known(x.tonnage)).length;
  const tonnage = l.reduce((s, x) => s + (known(x.tonnage) ? +x.tonnage : 0), 0), trips = l.reduce((s, x) => s + (+x.trips || 0), 0);
  const target = targetPerDay ? targetPerDay * days : null, complete = l.length > 0 && !loadsWithoutTonnage;
  return {
    loads: l.length, loadsWithoutTonnage,
    tonnage: l.length ? r2(tonnage) : null, trips, tonnagePerTrip: trips && complete ? r2(tonnage / trips) : null,
    targetTonnage: target === null ? null : r2(target),
    percent: target && complete ? r1(tonnage / target * 100) : null,
    reason: !target ? 'no tonnage target for this vehicle' : !l.length ? 'no load records in the period'
      : loadsWithoutTonnage ? `tonnage missing on ${loadsWithoutTonnage} load record(s)` : null,
  };
}

// Engine state from the latest position (normalized by api/_tracking.js).
export function engineState(position, coolantMax) {
  const s = position?.signals || {};
  const ok = k => s[k] && s[k].quality === 'ok' ? s[k].value : null;
  const coolant = ok('coolantTemp');
  return {
    engineHours: ok('engineHours'), coolantTemp: coolant, overheating: coolant !== null && !s.coolantTemp.unconfirmed && coolant > coolantMax, // finding 108: no alarm on an unconfirmed reading
    faults: position?.faults || [], badSignals: Object.keys(s).filter(k => s[k].quality !== 'ok'),
    reported: Object.keys(s),
  };
}

// Fleet totals: ratios of sums, so a big vehicle and a small one weigh by their hours and targets.
// Each ratio uses only the vehicles whose figure is known, and says how many that is.
export function fleetTotals(rows) {
  const sum = (f, list = rows) => list.reduce((s, r) => s + (f(r) || 0), 0);
  const withHoursAll = rows.filter(r => r.reliability.upH !== null && r.reliability.upH !== undefined);
  const basis = sum(r => r.basisHours, withHoursAll), up = sum(r => r.reliability.upH, withHoursAll);
  const failures = sum(r => r.reliability.failures), failsKnown = sum(r => r.reliability.failures, withHoursAll);
  const mttrRows = rows.filter(r => !r.reliability.failuresWithoutHours), mttrFails = sum(r => r.reliability.failures, mttrRows);
  const withHours = rows.filter(r => r.utilization.engineHours !== null), withTarget = rows.filter(r => r.productivity.targetTonnage && r.productivity.percent !== null);
  return {
    vehicles: rows.length,
    availability: basis ? r1(up / basis * 100) : null,
    vehiclesWithDowntimeHours: withHoursAll.length,
    failures, failuresWithoutHours: sum(r => r.reliability.failuresWithoutHours),
    mtbfH: failsKnown ? r1(up / failsKnown) : null,
    mttrH: mttrFails ? r1(sum(r => r.reliability.repairDownH, mttrRows) / mttrFails) : null,
    maintenanceCost: r2(sum(r => r.reliability.cost)), workOrdersWithoutCost: sum(r => r.reliability.missingCost),
    utilization: withHours.length ? r1(sum(r => r.utilization.engineHours, withHours) / sum(r => r.basisHours, withHours) * 100) : null,
    vehiclesWithEngineHours: withHours.length,
    tonnage: r2(sum(r => r.productivity.tonnage)),
    productivity: withTarget.length ? r1(sum(r => r.productivity.tonnage, withTarget) / sum(r => r.productivity.targetTonnage, withTarget) * 100) : null,
    vehiclesWithTarget: withTarget.length,
    overheating: rows.filter(r => r.engine.overheating).length,
    withFaults: rows.filter(r => r.engine.faults.length).length,
  };
}
