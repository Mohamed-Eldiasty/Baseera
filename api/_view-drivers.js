// Drivers: the company's driver list and each driver's behaviour over a period (item 3 of the comparison workbook).
//   GET  ?from=ISO&to=ISO                 -> drivers with trips, distance, hours, overspeed and harsh events and a score,
//                                            time with no driver, and the saved driver list
//                                            and driving hours per card: work periods, stretches and rests (item 14)
//   POST {op:'save', driver:{id?, name, key, from?, to?, notes?, active?}}  -> add or change a driver [company admin, dispatcher]
//   GET  ?weights=1                       -> only the points the company's scores use (rules)
//   POST {op:'weights', weights:{overspeed, harsh}}  -> the company's points per event, whole numbers 0 to 20
//                                            [company admin, fleet manager]; {weights:null} goes back to the defaults
// A driver is a name and the key the vehicle reads (iButton / RFID, Traccar's driverUniqueId), with the days the card is
// theirs (review finding 104). Nothing else is kept: no ID number, no birth date, no phone.
// Who sees drivers' names and scores: the platform admin, the company admin and the dispatcher (DEFAULT until Mohamed
// decides, review finding 104). Other company roles get 403. Drivers are stored per company in business_records (collection 'drivers',
// db/migrations/010_drivers.sql); a company only ever reads and changes its own. Rules for the score: api/_drivers.js.
import { randomBytes } from 'node:crypto';
import { base, readBody } from './_lib.js';
import { storeReady, transaction } from './_store.js';
import { Bad, fail, traccarRead } from './_auth.js';
import { blockedBy, roleOf } from './_roles.js';
import { driverReport, drivingHours, holds, keyOf, sendsFrom, spansMeet, weightOk } from './_drivers.js';

const MAX_DAYS = 31, BATCH = 100, MAX_EVENTS = 20000, MAX_DRIVERS = 5000, SENDS_DAYS = 180;
// Who sees drivers' names and scores (review finding 104). Mohamed decided on Dec 29, 2026 that the fleet manager
// sees and edits them too, beside the company admin and the dispatcher.
export const SEES = ['super_admin', 'legacy', 'tenant_admin', 'fleet_manager', 'dispatcher'];
const EDITORS = ['tenant_admin', 'fleet_manager', 'dispatcher'];
// Who sets the score's points: a company policy, so the company admin and the fleet manager only
const WEIGHT_EDITORS = ['tenant_admin', 'fleet_manager'];
const weightsKey = c => 'driverWeights:' + c;
const str = (v, n) => String(v ?? '').trim().slice(0, n);
const today = () => new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
// finding 115: a real calendar day only (2026-02-31 is refused, not read as March 3)
const dayOk = v => /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v)) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;

// Only these fields are kept, whatever else is sent. A new card starts today unless a start day is given; save() lets the
// company's first card for a key cover the past too (finding 115), so trips before it was typed in still count for the driver.
function cleanDriver(d, prev) {
  const name = str(d?.name, 120), key = keyOf(d?.key);
  if (!name) throw new Bad('اكتب اسم السائق');
  if (!key) throw new Bad('رقم بطاقة السائق غير صالح (حروف إنجليزية وأرقام فقط، حتى 40)');
  const from = d?.from == null || d.from === '' ? prev ? prev.from ?? null : today() : str(d.from, 10);
  const to = d?.to == null || d.to === '' ? null : str(d.to, 10);
  if (from != null && !dayOk(from)) throw new Bad('تاريخ بداية البطاقة غير صالح');
  if (to != null && !dayOk(to)) throw new Bad('تاريخ نهاية البطاقة غير صالح');
  if (from != null && to != null && to < from) throw new Bad('تاريخ نهاية البطاقة قبل بدايتها');
  return { name, key, from, to, notes: str(d?.notes, 300), active: d?.active !== false };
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
  if (b?.op === 'weights') return weights(res, { me, role, own }, b);
  if (b?.op !== 'save') throw new Bad('unknown op');
  const id = b.driver?.id == null ? 'DRV-' + randomBytes(9).toString('hex') : str(b.driver.id, 40);
  if (!/^DRV-[0-9a-f]{18}$/.test(id)) throw new Bad('invalid id');
  const out = await transaction(me.id, async t => {
    // finding 104: two saves at once for the same company read the list one after the other, so a card is never given twice
    await t.lock('drivers:' + own);
    const prev = b.driver?.id == null ? null : await t.get('drivers', id);
    if (b.driver?.id != null && (!prev || await t.tenantOf('drivers', id) !== own)) throw new Bad('غير موجود', 404);
    const d = cleanDriver(b.driver, prev);
    const mine = await t.all('drivers', { tenant: own, owners: [] });
    if (!prev && (b.driver?.from == null || b.driver.from === '') && !mine.some(x => x.key === d.key)) d.from = null;
    if (d.active && mine.some(x => x.id !== id && x.active !== false && x.key === d.key && spansMeet(x, d)))
      throw new Bad('هذه البطاقة مسجلة لسائق آخر في شركتك في نفس الفترة. ضع تاريخ نهاية لبطاقته أولًا', 409);
    if (!prev && mine.length >= MAX_DRIVERS) throw new Bad('عدد السائقين وصل للحد الأقصى', 409);
    const r = { id, ...d, tenantId: own, createdAt: prev?.createdAt ?? new Date().toISOString(), date: prev?.date ?? new Date().toISOString() };
    await t.set('drivers', id, r, { tenant: own }, prev);
    return r;
  }).catch(e => { if (e.code === '23514') throw new Bad('جدول السائقين غير منشأ (شغّل db/migrations 010)', 502); throw e; });
  return res.status(200).json({ ok: true, driver: out });
}

async function weights(res, { me, role, own }, b) {
  if (!WEIGHT_EDITORS.includes(role)) throw new Bad('نقاط درجة السائق يحددها مدير حساب الشركة أو مدير الأسطول', 403);
  const w = b.weights;
  if (w != null && (!weightOk(w.overspeed) || !weightOk(w.harsh))) throw new Bad('النقاط أرقام صحيحة من 0 إلى 20');
  const out = w == null ? null : { overspeed: Number(w.overspeed), harsh: Number(w.harsh) };
  await transaction(me.id, async t => {
    const id = weightsKey(own), prev = await t.get('config', id);
    await t.set('config', id, { id, weights: out, date: new Date().toISOString(), by: me.id }, { tenant: own }, prev);
  });
  return res.status(200).json({ ok: true, weights: out });
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!base()) return res.status(503).json({ error: 'The tracking server is not configured' });
  try {
    const w = await who(req);
    if (!SEES.includes(w.role)) throw new Bad('أسماء السائقين ودرجاتهم يراها مدير حساب الشركة ومدير الأسطول ومنسق التشغيل فقط', 403);
    if (req.method === 'POST') return await save(req, res, w);
    if (req.method !== 'GET') throw new Bad('Method not allowed', 405);
    const { me, role, own } = w, q = req.query || {};
    // ?weights=1: only the points per event the company's scores use, for the driver behaviour report (no trips read)
    if (q.weights === '1') {
      let pts = null;
      if (storeReady() && !me.administrator && own != null) pts = await transaction(me.id, async t => (await t.get('config', weightsKey(own)))?.weights ?? null);
      const { rules } = driverReport({ trips: [], events: [], weights: pts });
      return res.status(200).json({ rules, canWeigh: !me.administrator && own != null && WEIGHT_EDITORS.includes(role) });
    }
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

    let events = [], sends = new Map(), list = [], companyOf = () => own, truncated = false, pts = null;
    if (!storeReady()) notes.push('store not configured: no driver names and no scores');
    else if (ids.length) await transaction(me.id, async t => {
      // A company counts only its own events and those of no company, never a vehicle's earlier company (as /api/vehicles)
      const scope = me.administrator ? {} : { within: own };
      const span = { ...period, devices: ids, ...scope };
      // finding 103: which vehicles have ever sent overspeed and harsh events (in the days events are kept)
      sends = sendsFrom(await t.eventKinds({ from: new Date(to - SENDS_DAYS * 86400000).toISOString(), to: period.to, devices: ids, ...scope }));
      for (const type of ['deviceOverspeed', 'alarm']) {
        const got = await t.events({ ...span, type, limit: MAX_EVENTS });
        if (got.length === MAX_EVENTS) truncated = true;
        events.push(...got);
      }
      // the company's own points per event; the platform admin, who sees every company, scores with the defaults
      if (!me.administrator && own != null) pts = (await t.get('config', weightsKey(own)))?.weights ?? null;
      try { list = await t.all('drivers', me.administrator ? undefined : own == null ? { owner: -1 } : { tenant: own, owners: [] }); }
      catch (e) { if (e.code !== '23514' && e.code !== '42P01') throw e; notes.push('driver list not set up (run db/migrations 010)'); }
      if (me.administrator) {
        const reg = new Map((await t.rows('devices')).filter(r => r.traccarId).map(r => [r.traccarId, r.tenantId ?? null]));
        companyOf = d => reg.get(d) ?? null;
      }
    });
    const byKey = new Map();
    for (const d of list) { const k = (d.tenantId ?? '-') + '|' + d.key; (byKey.get(k) ?? byKey.set(k, []).get(k)).push(d); }
    // The driver whose card span holds the trip's start; an active card first
    const driverOf = (c, k, at) => { const all = (byKey.get((c ?? '-') + '|' + k) || []).filter(d => holds(d, at));
      return all.find(d => d.active !== false) ?? all[0] ?? null; };
    const report = driverReport({ trips, events, sends, companyOf, driverOf, weights: pts });
    // item 14: driving hours per card, from the same trips (an internal report, not an official document)
    const hours = drivingHours({ trips, companyOf, driverOf });
    return res.status(200).json({ period, partial, truncated, notes, canEdit: !me.administrator && own != null && EDITORS.includes(role),
      canWeigh: !me.administrator && own != null && WEIGHT_EDITORS.includes(role), ...report, hours,
      list: list.map(({ id, name, key, from: f, to: u, notes: n, active, tenantId }) => ({ id, name, key, from: f ?? null, to: u ?? null, notes: n, active: active !== false, ...(me.administrator && { tenantId }) })) });
  } catch (e) { return fail(res, e, 'drivers'); }
}
