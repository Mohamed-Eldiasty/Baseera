// Refuels and suspected fuel drains for one day (comparison item 11).
//   GET ?date=YYYY-MM-DD&part=N  -> for each vehicle the account sees: the unit its device sends (litres or percent), how
//                                   many fuel readings it sent, and the refuels and suspected drains with time and place
// The day is a full past day in Riyadh time (up to 31 days back), as on the equipment screen. Positions are read with
// the user's own Traccar session, so a company only ever sees its own vehicles. The rules: api/_fuel.js. Nothing is
// made up: a vehicle whose device sends no fuel reading shows none.
import { base } from './_lib.js';
import { Bad, fail, traccarRead } from './_auth.js';
import { DAY_MS } from './_equipment.js';
import { dayOf, who } from './_view-equipment.js';
import { MAX_SPAN, GAP, fuelEvents, fuelSeries } from './_fuel.js';

const BATCH = 25, MAX_DEVICES = 500;

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!base()) return res.status(503).json({ error: 'The tracking server is not configured' });
  try {
    if (req.method !== 'GET') throw new Bad('Method not allowed', 405);
    await who(req);
    const { day, start } = dayOf((req.query || {}).date);
    const all = await traccarRead(req, '/devices'), parts = Math.max(1, Math.ceil(all.length / MAX_DEVICES));
    const part = Math.min(Math.max(0, Number.parseInt((req.query || {}).part, 10) || 0), parts - 1);
    const devices = all.slice(part * MAX_DEVICES, (part + 1) * MAX_DEVICES), ids = devices.map(d => d.id);
    // From a little before the day (a change that starts just after midnight needs its level before) to a little after
    // (the new level has to hold, and a parked device reports about once an hour).
    const from = new Date(start - MAX_SPAN * 60000).toISOString(), to = new Date(start + DAY_MS + GAP * 60000).toISOString();
    const byDevice = new Map(ids.map(id => [id, []])), failed = new Set();
    for (let i = 0; i < ids.length; i += BATCH) {
      const chunk = ids.slice(i, i + BATCH), p = new URLSearchParams();
      chunk.forEach(x => p.append('deviceId', x)); p.set('from', from); p.set('to', to);
      try { const got = await traccarRead(req, '/reports/route?' + p); if (Array.isArray(got)) got.forEach(x => byDevice.get(x.deviceId)?.push(x)); }
      catch (e) { if (e.code === 401) throw e; chunk.forEach(x => failed.add(x)); }
    }
    const rows = devices.map(d => {
      if (failed.has(d.id)) return { deviceId: d.id, name: d.name, status: 'failed', unit: null, readings: 0, events: [] };
      const series = fuelSeries(byDevice.get(d.id), d.model), got = fuelEvents(series);
      const events = got.events.filter(e => e.start >= start && e.start < start + DAY_MS)
        .map(e => ({ ...e, start: new Date(e.start).toISOString(), end: new Date(e.end).toISOString() }));
      return { deviceId: d.id, name: d.name, status: series.unit ? 'ok' : 'no-fuel-data', unit: series.unit, readings: got.readings, events };
    });
    return res.status(200).json({ day, from: new Date(start).toISOString(), to: new Date(start + DAY_MS).toISOString(), rows,
      partial: failed.size > 0, part, parts, size: MAX_DEVICES, total: all.length });
  } catch (e) { return fail(res, e, 'fuel'); }
}
