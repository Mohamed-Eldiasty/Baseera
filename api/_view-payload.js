// Load and unload trips of one vehicle from its calibrated weight sensor (api/_payload-trips.js).
//   GET ?deviceId=7&from=ISO&to=ISO        at most MAX_DAYS days
// Returns { status, calibration, trips, partial, days, totals, tickets, cost, ... }.
// With no usable calibration the answer is { status: 'calibration_required' } and no number: positions are not even read.
// The calibration used is the one in force at the end of the period, for the company the vehicle is registered to,
// the same rule as api/vehicles.js. Traccar decides which vehicles a user sees; this view never widens that.
// A vehicle not registered to a company has no trips (finding 87): whoever gets its device next must not see the trips,
// places and weighbridge ticket of the one before.
import { base, sessionHeaders } from './_lib.js';
import { storeReady, transaction } from './_store.js';
import { Bad, fail, traccarRead } from './_auth.js';
import { positionFrom, attributeMap } from './_tracking.js';
import { currentFor, readingOf } from './_calibration.js';
import { tripsFrom, againstTickets, costPerTonne, dayOf } from './_payload-trips.js';
import { blockedBy } from './_roles.js';

export const MAX_DAYS = 7;

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!base()) return res.status(503).json({ error: 'The tracking server is not configured' });
  try {
    if (req.method !== 'GET') throw new Bad('Method not allowed', 405);
    if (!sessionHeaders(req).Cookie) throw new Bad('Unauthorized', 401);
    const q = req.query || {};
    const id = Number(q.deviceId);
    if (!Number.isInteger(id) || id <= 0) throw new Bad('invalid deviceId');
    const from = new Date(q.from), to = new Date(q.to);
    if (isNaN(from) || isNaN(to) || to <= from) throw new Bad('invalid date range');
    if (to - from > MAX_DAYS * 86400000) throw new Bad(`المدة القصوى ${MAX_DAYS} أيام`);
    const period = { from: from.toISOString(), to: to.toISOString(), fromMs: from.getTime(), toMs: to.getTime() };

    const me = await traccarRead(req, '/session');
    if (!me?.id) throw new Bad('Unauthorized', 401);
    if (!storeReady()) throw new Bad('store-not-configured', 503);   // calibrations live in the store
    const devices = await traccarRead(req, '/devices'), d = devices.find(x => x.id === id);
    if (!d) throw new Bad('غير موجود', 404);

    let co = null, cal = null, loads = [], workOrders = [];
    await transaction(me.id, async t => {
      if (!me.administrator) { co = await t.membership(me.id); const why = blockedBy(co); if (why) throw new Bad(why, 403); }
      const scope = me.administrator ? { devices: [id] } : { devices: [id], within: co?.tenantId ?? null };
      const list = await t.latestPerDevice('calibrations', scope, period.to);
      const wide = { devices: [id], ...(me.administrator ? {} : { within: co?.tenantId ?? null, wide: false }) };
      loads = (await t.all('loads', wide)).filter(l => l.deviceId === id);
      workOrders = (await t.all('workOrders', wide)).filter(w => w.deviceId === id);
      // Last, because a missing register table ends the transaction (migration 004 not run): then no company is known
      let tenant = null;
      try { tenant = (await t.rows('devices')).find(r => r.traccarId === id)?.tenantId ?? null; }
      catch (e) { if (e.code !== '42P01' && e.code !== '42703') throw e; }
      cal = tenant == null ? null : currentFor(list, id, { now: period.to, tenant });
    });

    const head = { deviceId: id, name: d.name, period: { from: period.from, to: period.to } };
    const device = { imei: d.uniqueId, name: d.name };
    if (!cal) return res.status(200).json({ ...head, status: 'calibration_required' });
    const pre = tripsFrom([], cal, { device });
    if (pre.status === 'calibration_required') return res.status(200).json({ ...head, ...pre, calibrationId: cal.id ?? null });

    const raw = await traccarRead(req, `/positions?deviceId=${id}&from=${encodeURIComponent(period.from)}&to=${encodeURIComponent(period.to)}`);
    const extra = attributeMap();
    const samples = (Array.isArray(raw) ? raw : []).map(p => {
      const x = positionFrom(p, extra), t = Date.parse(x.sentAt || x.time);
      return { t, lat: x.latitude, lon: x.longitude, kmh: x.speedKmh, raw: readingOf(cal.sensor, x), odoKm: x.gpsDistanceKm };
    });
    const r = tripsFrom(samples, cal, { device });
    const calibration = { id: cal.id ?? null, date: cal.date, ticketNo: cal.ticketNo ?? null, knownLoadKg: cal.knownLoadKg };
    if (r.status !== 'ok') return res.status(200).json({ ...head, ...r, calibration, readings: samples.length });
    // Tickets of the local days the period covers (finding 88: not the day before it)
    const first = dayOf(period.fromMs), last = dayOf(period.toMs - 1);
    const inPeriod = loads.filter(l => { const d = String(l.date || '').slice(0, 10); return d >= first && d <= last; });
    return res.status(200).json({ ...head, ...r, calibration, readings: samples.length,
      tickets: againstTickets(r.days, inPeriod), cost: costPerTonne(workOrders, period, r.totals.tonnes) });
  } catch (e) { return fail(res, e, 'payload'); }
}
