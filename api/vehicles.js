// Vehicles in one normalized shape (see api/_tracking.js), for the signed-in user.
//   GET                                   every vehicle the user can see + counts by connection state
//   GET ?id=7                             one vehicle
//   GET ?id=7&from=ISO&to=ISO             its route in that window (at most HISTORY_DAYS days): compact points
//                                         [time, lat, lon, km/h, course, ignition], thinned evenly to MAX_POINTS, first and last kept.
//                                         (review finding 2: full positions for a busy week were over Vercel's 4.5 MB limit)
//   GET ?id=7&from=ISO&to=ISO&detail=1    full positions with engine readings, at most MAX_DETAIL (the first ones; `truncated` says so)
//   GET ?id=7&from=ISO&to=ISO&engine=1    every record, fix or not, as [time, km/h, valid, ignition, in1, volts]: the
//                                         engine state over the day and the check of which signal follows the key
//   GET ?events=1&from=ISO&to=ISO[&id=7][&type=alarm]   stored events (needs the store and migration 003)
// Every vehicle carries `weight` (api/_calibration.js): calibration_required until a person calibrates its sensor,
// `unavailable` when the business store cannot be read. A weight is never worked out any other way.
// Traccar decides which vehicles a user sees; this route never widens that.
import { base, sessionHeaders } from './_lib.js';
import { storeReady, transaction } from './_store.js';
import { Bad, fail, traccarRead as tc } from './_auth.js';
import { vehicleFrom, positionFrom, summaryOf, attributeMap, compactTrack, engineSeries, withoutDriver } from './_tracking.js';
import { blockedBy, roleOf } from './_roles.js';
import { SEES } from './_view-drivers.js';
import { currentFor, weightFrom, readingOf } from './_calibration.js';

const HISTORY_DAYS = 7, MAX_POINTS = 20000, MAX_DETAIL = 3000, MAX_EVENTS = 2000; // 20,000 compact points are about 1.3 MB

const idOf = v => { const x = Number(v); if (!Number.isInteger(x) || x <= 0) throw new Bad('invalid id'); return x; };
function span(q, maxDays) {
  const from = new Date(q.from), to = new Date(q.to);
  if (isNaN(from) || isNaN(to) || to <= from) throw new Bad('invalid date range');
  if (to - from > maxDays * 86400000) throw new Bad(`المدة القصوى ${maxDays} أيام`);
  return { from: from.toISOString(), to: to.toISOString() };
}

// The calibrations in use for these vehicles, by vehicle. A company reads its own calibrations and those of no company.
// Only the newest usable one per vehicle and company is read (finding 46); a vehicle registered to a company uses only
// that company's calibration, so one saved before the vehicle had a company, or by its former company, is not used.
async function calibrationsFor(me, co, devices) {
  if (!storeReady()) return null;
  try {
    const scope = me.administrator ? undefined : { devices: devices.map(d => d.id), within: co?.tenantId ?? null, wide: false };
    const now = new Date().toISOString();
    const [list, registry] = await transaction(me.id, async t => [await t.latestPerDevice('calibrations', scope, now), await t.rows('devices')]);
    const companyOf = new Map(registry.filter(r => r.traccarId).map(r => [r.traccarId, r.tenantId ?? null]));
    // A calibration with no company on it (one an administrator saved for a vehicle in stock) is never used for the live
    // weight: it belongs to no customer, and the vehicle's company has not checked it.
    const owned = list.filter(c => c.tenantId != null);
    return new Map(devices.map(d => [d.id, currentFor(owned, d.id, { now, tenant: companyOf.get(d.id) ?? null })]));
  } catch (e) { console.error('vehicles: calibrations not read:', e.message); return null; }
}
const withWeight = (v, cals) => ({ ...v, weight: !cals ? { status: 'unavailable' }
  : (c => weightFrom(c, c ? readingOf(c.sensor, v.position) : undefined, { imei: v.imei, name: v.name }, v.position?.sentAt ?? null))(cals.get(v.id)) });

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!base()) return res.status(503).json({ error: 'The tracking server is not configured' });
  try {
    if (req.method !== 'GET') throw new Bad('Method not allowed', 405);
    if (!sessionHeaders(req).Cookie) throw new Bad('Unauthorized', 401);
    const me = await tc(req, '/session');
    if (!me?.id) throw new Bad('Unauthorized', 401);
    let co = null, known = !storeReady();
    if (!me.administrator && storeReady()) { // a suspended company sees nothing
      try { co = await transaction(me.id, t => t.membership(me.id)); known = true; }
      catch (e) { if (e.code !== '42P01') console.error('vehicles: company not checked:', e.message); }
      const why = blockedBy(co); if (why) throw new Bad(why, 403);
    }
    // finding 120: the driver's card number stays with the roles that see drivers; when the role cannot be read, it is hidden
    const hide = !me.administrator && (!known || !SEES.includes(roleOf(me, co)));
    const pos = (p, model) => { const x = positionFrom(p, extra, model); return hide ? withoutDriver(x) : x; };
    const veh = (d, p) => { const v = vehicleFrom(d, p, now, extra); return hide ? { ...v, position: withoutDriver(v.position) } : v; };
    const q = req.query || {}, extra = attributeMap(), now = Date.now();
    const devices = await tc(req, '/devices');

    if (q.events) {
      if (!storeReady()) throw new Bad('store-not-configured', 503);
      const w = span(q, 31), type = q.type ? String(q.type) : null;
      if (type && !/^[A-Za-z]{1,40}$/.test(type)) throw new Bad('invalid type');
      let ids = me.administrator ? undefined : devices.map(d => d.id);
      if (q.id) { const id = idOf(q.id); if (ids && !ids.includes(id)) throw new Bad('غير مصرّح', 403); ids = [id]; }
      // A company sees its own events and events of no company, never those of a vehicle's earlier company
      const scope = me.administrator ? {} : { within: co?.tenantId ?? null };
      const events = await transaction(me.id, t => t.events({ ...w, devices: ids, type, limit: MAX_EVENTS, ...scope }));
      return res.status(200).json({ ...w, count: events.length, truncated: events.length === MAX_EVENTS, events });
    }

    if (q.id) {
      const id = idOf(q.id), d = devices.find(x => x.id === id);
      if (!d) throw new Bad('غير موجود', 404);
      if (q.from || q.to) {
        const w = span(q, HISTORY_DAYS);
        const raw = await tc(req, `/positions?deviceId=${id}&from=${encodeURIComponent(w.from)}&to=${encodeURIComponent(w.to)}`);
        if (q.engine) return res.status(200).json({ id, ...w, ...engineSeries((Array.isArray(raw) ? raw : []).map(p => positionFrom(p, extra, d.model)), MAX_POINTS) });
        if (q.detail) {
          const all = Array.isArray(raw) ? raw : [], points = all.slice(0, MAX_DETAIL).map(p => pos(p, d.model));
          return res.status(200).json({ id, ...w, count: points.length, total: all.length, truncated: all.length > MAX_DETAIL, points });
        }
        return res.status(200).json({ id, ...w, ...compactTrack((Array.isArray(raw) ? raw : []).map(p => positionFrom(p, extra, d.model)), MAX_POINTS) });
      }
      const [p] = await tc(req, `/positions?id=${Number(d.positionId) || 0}`).catch(e => { if (e.code === 401) throw e; return []; });
      return res.status(200).json(withWeight(veh(d, d.positionId && p?.deviceId === id ? p : null), await calibrationsFor(me, co, [d])));
    }

    // Latest positions of all the user's vehicles. If Traccar fails here, vehicles still come back without positions.
    let positions = [], partial = false;
    try { positions = await tc(req, '/positions'); } catch (e) { if (e.code === 401) throw e; partial = true; }
    const byDevice = new Map((Array.isArray(positions) ? positions : []).map(p => [p.deviceId, p]));
    const cals = await calibrationsFor(me, co, devices);
    const vehicles = devices.map(d => withWeight(veh(d, byDevice.get(d.id)), cals));
    // account: whose vehicles these are, so a page keeps each account's local data apart (only the id, nothing else).
    return res.status(200).json({ updated: new Date(now).toISOString(), account: { id: me.id }, partial, summary: summaryOf(vehicles), vehicles });
  } catch (e) { return fail(res, e, 'vehicles'); }
}
