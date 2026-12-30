// Trip plans against what happened (comparison item 13).
//   GET  ?date=YYYY-MM-DD   -> the company's plans whose first stop falls on that day (Riyadh time), each with every stop
//                              reached or not, when, how long it stayed and how late (rules: api/_trips.js)
//   POST {op:'save', trip:{id?, deviceId, ref?, stops:[{name, lat, lon, radiusM?, planned?}]}}  -> add or change a plan
//   POST {op:'cancel', id}  -> cancel a plan (it stays in the list, marked cancelled)
//                              [company admin, fleet manager, dispatcher]
// What happened comes only from the vehicle's own positions, read with the user's own Traccar session, so a company only
// ever sees its own vehicles. Plans are stored per company in business_records (collection 'trips', db/migrations/012).
// Proof of delivery (a name, a signature or a photo from the driver's phone) is not here: it waits on a decision on the
// driver's phone and on keeping customers' names and signatures.
import { randomBytes } from 'node:crypto';
import { base, readBody } from './_lib.js';
import { storeReady, transaction } from './_store.js';
import { Bad, fail, traccarRead } from './_auth.js';
import { blockedBy, roleOf } from './_roles.js';
import { MAX_RADIUS_M, MAX_STOPS, MIN_RADIUS_M, matchPlan, windowOf } from './_trips.js';

const EDITORS = ['tenant_admin', 'fleet_manager', 'dispatcher'], RIYADH = 3 * 3600000, DAY = 86400000, MAX_PLANS = 300, MAX_BACK = 92;
const str = (v, n) => String(v ?? '').trim().slice(0, n);
const dayOk = v => /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v)) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;

async function who(req) {
  const me = await traccarRead(req, '/session');
  if (!me?.id) throw new Bad('Unauthorized', 401);
  let co = null;
  if (!me.administrator && storeReady()) {
    try { co = await transaction(me.id, t => t.membership(me.id)); }
    catch (e) { if (e.code !== '42P01') throw e; }
    const why = blockedBy(co); if (why) throw new Bad(why, 403);
  }
  return { me, role: roleOf(me, co), own: co?.tenantId ?? null };
}

export function cleanPlan(p, devices) {
  const deviceId = Number(p?.deviceId);
  if (!Number.isInteger(deviceId) || !devices.includes(deviceId)) throw new Bad('اختر مركبة من مركباتك');
  const stops = Array.isArray(p?.stops) ? p.stops : [];
  if (stops.length < 1 || stops.length > MAX_STOPS) throw new Bad(`من محطة واحدة حتى ${MAX_STOPS} محطة`);
  let last = -Infinity;
  const out = stops.map((s, i) => {
    const name = str(s?.name, 120), lat = Number(s?.lat), lon = Number(s?.lon);
    if (!name) throw new Bad(`اكتب اسم المحطة ${i + 1}`);
    if (s?.lat === '' || s?.lon === '' || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0))
      throw new Bad(`موقع المحطة ${i + 1} غير صالح`);
    const radiusM = s?.radiusM == null || s.radiusM === '' ? null : Number(s.radiusM);
    if (radiusM != null && !(radiusM >= MIN_RADIUS_M && radiusM <= MAX_RADIUS_M)) throw new Bad(`نصف القطر من ${MIN_RADIUS_M} إلى ${MAX_RADIUS_M} متر`);
    let planned = null;
    if (s?.planned != null && s.planned !== '') {
      const t = Date.parse(s.planned); if (!Number.isFinite(t)) throw new Bad(`وقت المحطة ${i + 1} غير صالح`);
      if (t < last) throw new Bad('أوقات المحطات يجب أن تكون بالترتيب');
      last = t; planned = new Date(t).toISOString();
    }
    return { name, lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6, radiusM, planned };
  });
  if (!out.some(s => s.planned)) throw new Bad('ضع وقتًا مخططًا لمحطة واحدة على الأقل');
  return { deviceId, ref: str(p?.ref, 60), stops: out };
}

async function save(req, res, { me, role, own }) {
  if (!storeReady()) throw new Bad('store-not-configured', 503);
  if (me.administrator || own == null) throw new Bad('خطط الرحلات تُسجّل من حساب الشركة', 403);
  if (!EDITORS.includes(role)) throw new Bad(role === 'viewer' ? 'حسابك للمشاهدة فقط' : 'صلاحيتك لا تسمح بهذا التعديل', 403);
  const b = await readBody(req);
  if (b?.op !== 'save' && b?.op !== 'cancel') throw new Bad('unknown op');
  const idIn = b.op === 'cancel' ? b.id : b.trip?.id;
  const id = idIn == null ? 'TRP-' + randomBytes(9).toString('hex') : str(idIn, 40);
  if (!/^TRP-[0-9a-f]{18}$/.test(id) || (b.op === 'cancel' && idIn == null)) throw new Bad('invalid id');
  const plan = b.op === 'save' ? cleanPlan(b.trip, (await traccarRead(req, '/devices')).map(d => d.id)) : null;
  const out = await transaction(me.id, async t => {
    const prev = idIn == null ? null : await t.get('trips', id);
    if (idIn != null && (!prev || await t.tenantOf('trips', id) !== own)) throw new Bad('غير موجود', 404);
    if (!prev && (await t.all('trips', { tenant: own, owners: [] })).length >= 20000) throw new Bad('عدد الخطط وصل للحد الأقصى', 409);
    const r = plan ? { id, ...plan, cancelled: false, tenantId: own, createdAt: prev?.createdAt ?? new Date().toISOString(), date: new Date().toISOString() }
      : { ...prev, cancelled: true, date: new Date().toISOString() };
    await t.set('trips', id, r, { tenant: own }, prev);
    return r;
  }).catch(e => { if (e.code === '23514') throw new Bad('جدول الرحلات غير منشأ (شغّل db/migrations 012)', 502); throw e; });
  return res.status(200).json({ ok: true, trip: out });
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!base()) return res.status(503).json({ error: 'The tracking server is not configured' });
  try {
    const w = await who(req);
    if (req.method === 'POST') return await save(req, res, w);
    if (req.method !== 'GET') throw new Bad('Method not allowed', 405);
    const { me, role, own } = w, now = Date.now(), today = new Date(now + RIYADH).toISOString().slice(0, 10);
    const day = req.query?.date ? String(req.query.date) : today;
    if (!dayOk(day)) throw new Bad('invalid date');
    if (Date.parse(day) - Date.parse(today) > 31 * DAY || Date.parse(today) - Date.parse(day) > MAX_BACK * DAY) throw new Bad(`حتى ${MAX_BACK} يومًا للخلف و31 يومًا للأمام`);
    const start = Date.parse(day) - RIYADH, end = start + DAY;
    const canEdit = !me.administrator && own != null && EDITORS.includes(role);
    if (!storeReady()) return res.status(200).json({ day, canEdit: false, trips: [], notes: ['store not configured: no trip plans'] });
    const devices = await traccarRead(req, '/devices'), ids = devices.map(d => d.id), names = new Map(devices.map(d => [d.id, d.name]));
    let all = [];
    try { all = await transaction(me.id, t => t.all('trips', me.administrator ? undefined : own == null ? { owner: -1 } : { tenant: own, owners: [] })); }
    catch (e) { if (e.code !== '23514' && e.code !== '42P01') throw e; return res.status(200).json({ day, canEdit: false, trips: [], notes: ['trip plans not set up (run db/migrations 012)'] }); }
    // only plans on vehicles this account sees now, whose first planned time is in the day
    const mine = all.filter(p => ids.includes(p.deviceId)).filter(p => { const w0 = windowOf(p); return w0 && w0.from + 2 * 3600000 >= start && w0.from + 2 * 3600000 < end; })
      .sort((a, b) => windowOf(a).from - windowOf(b).from).slice(0, MAX_PLANS);
    const route = new Map(); let partial = false;
    for (const d of [...new Set(mine.filter(p => !p.cancelled).map(p => p.deviceId))]) {
      const ws = mine.filter(p => p.deviceId === d && !p.cancelled).map(windowOf), from = Math.min(...ws.map(x => x.from)), to = Math.min(now, Math.max(...ws.map(x => x.to)));
      if (to <= from) { route.set(d, []); continue; }
      const q = new URLSearchParams({ deviceId: d, from: new Date(from).toISOString(), to: new Date(to).toISOString() });
      try { const got = await traccarRead(req, '/reports/route?' + q); route.set(d, Array.isArray(got) ? got.filter(p => p.deviceId === d) : []); }
      catch (e) { if (e.code === 401) throw e; partial = true; route.set(d, null); }
    }
    const trips = mine.map(p => {
      const w0 = windowOf(p), pos = route.get(p.deviceId), b0 = { id: p.id, ref: p.ref, deviceId: p.deviceId, vehicle: names.get(p.deviceId) ?? null, cancelled: !!p.cancelled,
        stops: p.stops.map(({ name, lat, lon, radiusM, planned }) => ({ name, lat, lon, radiusM, planned })) };
      if (p.cancelled) return b0;
      if (pos == null) return { ...b0, failed: true };
      const m = matchPlan(p, pos.filter(x => { const t = Date.parse(x.fixTime); return t >= w0.from && t <= w0.to; }), now);
      return { ...b0, ...m, stops: b0.stops.map((s, i) => ({ ...s, ...m.stops[i] })) };
    });
    return res.status(200).json({ day, canEdit, partial, trips, rules: { radiusM: 300, lateMin: 15, beforeH: 2, afterH: 6 } });
  } catch (e) { return fail(res, e, 'trips'); }
}
