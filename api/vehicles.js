// Vehicles in one normalized shape (see api/_tracking.js), for the signed-in user.
//   GET                                   every vehicle the user can see + counts by connection state
//   GET ?id=7                             one vehicle
//   GET ?id=7&from=ISO&to=ISO             its positions in that window (at most HISTORY_DAYS days, MAX_POINTS points)
//   GET ?events=1&from=ISO&to=ISO[&id=7][&type=alarm]   stored events (needs the store and migration 003)
// Traccar decides which vehicles a user sees; this route never widens that.
import { base, sessionHeaders } from './_lib.js';
import { storeReady, transaction } from './_store.js';
import { Bad, fail } from './_auth.js';
import { vehicleFrom, positionFrom, summaryOf, attributeMap } from './_tracking.js';

const HISTORY_DAYS = 7, MAX_POINTS = 20000, MAX_EVENTS = 2000;
// Seconds to wait for Traccar (TRACKING_TIMEOUT_SECONDS, 1 to 60, default 15).
const timeout = () => Math.min(60, Math.max(1, Number(process.env.TRACKING_TIMEOUT_SECONDS) || 15)) * 1000;

// Traccar call with clear errors: 401 when the session is gone, 504 when it is slow, 502 when it is down.
async function tc(req, path) {
  let r;
  try { r = await fetch(base() + path, { headers: sessionHeaders(req), signal: AbortSignal.timeout(timeout()) }); }
  catch (e) {
    if (e.name === 'TimeoutError') throw new Bad('خادم التتبع لا يرد الآن، حاول بعد قليل', 504);
    throw new Bad('تعذّر الوصول إلى خادم التتبع', 502);
  }
  if ([400, 401, 404].includes(r.status)) throw new Bad('Unauthorized', 401);
  if (r.status === 403) throw new Bad('غير مصرّح', 403);
  if (!r.ok) { console.error('vehicles: Traccar', path.split('?')[0], r.status); throw new Bad('خادم التتبع رجّع خطأ', 502); }
  try { return await r.json(); } catch { throw new Bad('ردّ غير مفهوم من خادم التتبع', 502); }
}

const idOf = v => { const x = Number(v); if (!Number.isInteger(x) || x <= 0) throw new Bad('invalid id'); return x; };
function span(q, maxDays) {
  const from = new Date(q.from), to = new Date(q.to);
  if (isNaN(from) || isNaN(to) || to <= from) throw new Bad('invalid date range');
  if (to - from > maxDays * 86400000) throw new Bad(`المدة القصوى ${maxDays} أيام`);
  return { from: from.toISOString(), to: to.toISOString() };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!base()) return res.status(503).json({ error: 'TRACCAR_URL is not configured' });
  try {
    if (req.method !== 'GET') throw new Bad('Method not allowed', 405);
    if (!sessionHeaders(req).Cookie) throw new Bad('Unauthorized', 401);
    const me = await tc(req, '/session');
    if (!me?.id) throw new Bad('Unauthorized', 401);
    if (!me.administrator && storeReady()) { // a suspended company sees nothing
      let co = null;
      try { co = await transaction(me.id, t => t.membership(me.id)); }
      catch (e) { if (e.code !== '42P01') console.error('vehicles: company not checked:', e.message); }
      if (co?.status === 'suspended') throw new Bad('حساب الشركة موقوف', 403);
    }
    const q = req.query || {}, extra = attributeMap(), now = Date.now();
    const devices = await tc(req, '/devices');

    if (q.events) {
      if (!storeReady()) throw new Bad('store-not-configured', 503);
      const w = span(q, 31), type = q.type ? String(q.type) : null;
      if (type && !/^[A-Za-z]{1,40}$/.test(type)) throw new Bad('invalid type');
      let ids = me.administrator ? undefined : devices.map(d => d.id);
      if (q.id) { const id = idOf(q.id); if (ids && !ids.includes(id)) throw new Bad('غير مصرّح', 403); ids = [id]; }
      const events = await transaction(me.id, t => t.events({ ...w, devices: ids, type, limit: MAX_EVENTS }));
      return res.status(200).json({ ...w, count: events.length, truncated: events.length === MAX_EVENTS, events });
    }

    if (q.id) {
      const id = idOf(q.id), d = devices.find(x => x.id === id);
      if (!d) throw new Bad('غير موجود', 404);
      if (q.from || q.to) {
        const w = span(q, HISTORY_DAYS);
        const raw = await tc(req, `/positions?deviceId=${id}&from=${encodeURIComponent(w.from)}&to=${encodeURIComponent(w.to)}`);
        const list = Array.isArray(raw) ? raw : [];
        const points = list.slice(0, MAX_POINTS).map(p => positionFrom(p, extra));
        return res.status(200).json({ id, ...w, count: points.length, truncated: list.length > MAX_POINTS, points });
      }
      const [p] = await tc(req, `/positions?id=${Number(d.positionId) || 0}`).catch(e => { if (e.code === 401) throw e; return []; });
      return res.status(200).json(vehicleFrom(d, d.positionId && p?.deviceId === id ? p : null, now, extra));
    }

    // Latest positions of all the user's vehicles. If Traccar fails here, vehicles still come back without positions.
    let positions = [], partial = false;
    try { positions = await tc(req, '/positions'); } catch (e) { if (e.code === 401) throw e; partial = true; }
    const byDevice = new Map((Array.isArray(positions) ? positions : []).map(p => [p.deviceId, p]));
    const vehicles = devices.map(d => vehicleFrom(d, byDevice.get(d.id), now, extra));
    return res.status(200).json({ updated: new Date(now).toISOString(), partial, summary: summaryOf(vehicles), vehicles });
  } catch (e) { return fail(res, e, 'vehicles'); }
}
