// Drivers: the company's driver list and each driver's behaviour over a period (item 3 of the comparison workbook).
//   GET  ?from=ISO&to=ISO                 -> drivers with trips, distance, hours, overspeed and harsh events and a score,
//                                            time with no driver, and the saved driver list
//   POST {op:'save', driver:{id?, name, key, notes?, active?}}  -> add or change a driver [company admin, fleet manager]
// A driver is a name and the key the vehicle reads (iButton / RFID, Traccar's driverUniqueId). Nothing else is kept:
// no ID number, no birth date, no phone. Drivers are stored per company in business_records (collection 'drivers',
// db/migrations/010_drivers.sql); a company only ever reads and changes its own. Rules for the score: api/_drivers.js.
import { randomBytes } from 'node:crypto';
import { base, readBody } from './_lib.js';
import { storeReady, transaction } from './_store.js';
import { Bad, fail, traccarRead } from './_auth.js';
import { blockedBy, roleOf } from './_roles.js';
import { driverReport, keyOf } from './_drivers.js';

const MAX_DAYS = 31, BATCH = 100, MAX_EVENTS = 20000, MAX_DRIVERS = 5000;
const EDITORS = ['tenant_admin', 'fleet_manager'];
const str = (v, n) => String(v ?? '').trim().slice(0, n);

// Only these fields are kept, whatever else is sent.
function cleanDriver(d) {
  const name = str(d?.name, 120), key = keyOf(d?.key);
  if (!name) throw new Bad('اكتب اسم السائق');
  if (!key) throw new Bad('رقم بطاقة السائق غير صالح (حروف إنجليزية وأرقام فقط، حتى 40)');
  return { name, key, notes: str(d?.notes, 300), active: d?.active !== false };
}

async function who(req) {
  const me = await traccarRead(req, '/session');
  if (!me?.id) throw new Bad('Unauthorized', 401);
  let co = null;
  if (!me.administrator && storeReady()) {
    try { co = await transaction(me.id, t => t.membership(me.id)); }
    catch (e) { if (e.code !== '42P01') throw e; }
    const why = blockedBy(co); if (why) throw new Bad(why, 403);
  }
  return { me, co, role: roleOf(me, co), own: co?.tenantId ?? null };
}

async function save(req, res, { me, role, own }) {
  if (!storeReady()) throw new Bad('store-not-configured', 503);
  if (me.administrator || own == null) throw new Bad('السائقون يُسجّلون من حساب الشركة', 403);
  if (!EDITORS.includes(role)) throw new Bad(role === 'viewer' ? 'حسابك للمشاهدة فقط' : 'صلاحيتك لا تسمح بهذا التعديل', 403);
  const b = await readBody(req);
  if (b?.op !== 'save') throw new Bad('unknown op');
  const d = cleanDriver(b.driver);
  const id = b.driver?.id == null ? 'DRV-' + randomBytes(9).toString('hex') : str(b.driver.id, 40);
  if (!/^DRV-[0-9a-f]{18}$/.test(id)) throw new Bad('invalid id');
  const out = await transaction(me.id, async t => {
    const prev = b.driver?.id == null ? null : await t.get('drivers', id);
    if (b.driver?.id != null && (!prev || await t.tenantOf('drivers', id) !== own)) throw new Bad('غير موجود', 404);
    const mine = await t.all('drivers', { tenant: own, owners: [] });
    if (d.active && mine.some(x => x.id !== id && x.active !== false && x.key === d.key)) throw new Bad('هذه البطاقة مسجلة لسائق آخر في شركتك', 409);
    if (!prev && mine.length >= MAX_DRIVERS) throw new Bad('عدد السائقين وصل للحد الأقصى', 409);
    const r = { id, ...d, tenantId: own, createdAt: prev?.createdAt ?? new Date().toISOString(), date: prev?.date ?? new Date().toISOString() };
    await t.set('drivers', id, r, { tenant: own }, prev);
    return r;
  }).catch(e => { if (e.code === '23514') throw new Bad('جدول السائقين غير منشأ (شغّل db/migrations 010)', 502); throw e; });
  return res.status(200).json({ ok: true, driver: out });
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!base()) return res.status(503).json({ error: 'TRACCAR_URL is not configured' });
  try {
    const w = await who(req);
    if (req.method === 'POST') return await save(req, res, w);
    if (req.method !== 'GET') throw new Bad('Method not allowed', 405);
    const { me, role, own } = w, q = req.query || {};
    const from = new Date(q.from), to = new Date(q.to);
    if (isNaN(from) || isNaN(to) || to <= from) throw new Bad('invalid date range');
    if (to - from > MAX_DAYS * 86400000) throw new Bad(`المدة القصوى ${MAX_DAYS} يوم`);
    const period = { from: from.toISOString(), to: to.toISOString() }, notes = [];

    const devices = await traccarRead(req, '/devices'), ids = devices.map(d => d.id);
    const trips = []; let partial = false;
    for (let i = 0; i < ids.length; i += BATCH) {
      const p = new URLSearchParams(); ids.slice(i, i + BATCH).forEach(x => p.append('deviceId', x)); p.set('from', period.from); p.set('to', period.to);
      try { const got = await traccarRead(req, '/reports/trips?' + p); if (Array.isArray(got)) trips.push(...got.filter(t => ids.includes(t.deviceId))); }
      catch (e) { if (e.code === 401) throw e; partial = true; }
    }

    let events = [], eventsStored = false, list = [], companyOf = () => own, truncated = false;
    if (!storeReady()) notes.push('store not configured: no driver names and no scores');
    else if (ids.length) await transaction(me.id, async t => {
      // A company counts only its own events and those of no company, never a vehicle's earlier company (as /api/vehicles)
      const scope = me.administrator ? {} : { within: own };
      const span = { ...period, devices: ids, ...scope };
      eventsStored = (await t.events({ ...span, limit: 1 })).length > 0;
      for (const type of ['deviceOverspeed', 'alarm']) {
        const got = await t.events({ ...span, type, limit: MAX_EVENTS });
        if (got.length === MAX_EVENTS) truncated = true;
        events.push(...got);
      }
      try { list = await t.all('drivers', me.administrator ? undefined : own == null ? { owner: -1 } : { tenant: own, owners: [] }); }
      catch (e) { if (e.code !== '23514' && e.code !== '42P01') throw e; notes.push('driver list not set up (run db/migrations 010)'); }
      if (me.administrator) {
        const reg = new Map((await t.rows('devices')).filter(r => r.traccarId).map(r => [r.traccarId, r.tenantId ?? null]));
        companyOf = d => reg.get(d) ?? null;
      }
    });
    if (!eventsStored && trips.length) notes.push('no events stored for these vehicles in this period: no scores');
    const byKey = new Map();
    for (const d of list) { const k = (d.tenantId ?? '-') + '|' + d.key; if (!byKey.has(k) || d.active !== false) byKey.set(k, d); }
    const report = driverReport({ trips, events, eventsStored, companyOf, driverOf: (c, k) => byKey.get((c ?? '-') + '|' + k) ?? null });
    return res.status(200).json({ period, partial, truncated, notes, canEdit: !me.administrator && own != null && EDITORS.includes(role), ...report,
      list: list.map(({ id, name, key, notes: n, active, tenantId }) => ({ id, name, key, notes: n, active: active !== false, ...(me.administrator && { tenantId }) })) });
  } catch (e) { return fail(res, e, 'drivers'); }
}
