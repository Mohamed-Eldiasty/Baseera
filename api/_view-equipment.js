// Equipment use for one day (item 8).
//   GET  ?date=YYYY-MM-DD  -> for each vehicle the account sees: hours running and moving, running and stopped, off and
//                             unknown (always 24 in all), the company's target for its type and the use against it
//   POST {op:'targets', targets:{truck: 10, excavator: 8, ...}}  -> the company's daily hours target per type
//                             [company admin, fleet manager]
// The day is a full past day in Riyadh time (up to 31 days back), so every part is known or marked unknown. Rules for the
// split: api/_equipment.js. Positions are read with the user's own Traccar session, so a company only ever sees its
// own vehicles. Targets are kept per company in business_records (collection 'config', id 'hoursTargets:<company>').
import { base, readBody } from './_lib.js';
import { storeReady, transaction } from './_store.js';
import { Bad, fail, traccarRead } from './_auth.js';
import { blockedBy, roleOf } from './_roles.js';
import { DAY_MS, GAP_OFF_MAX, GAP_OFF_MIN, GAP_ON_MIN, cleanTargets, gapsOf, splitDay, typeOf, useOf } from './_equipment.js';

const EDITORS = ['tenant_admin', 'fleet_manager'], BATCH = 25, MAX_DEVICES = 500, MAX_BACK = 31, RIYADH = 3 * 3600000;
const keyOf = tenant => 'hoursTargets:' + tenant;

export async function who(req) {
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

// 'YYYY-MM-DD' -> the start of that day in Riyadh; only full past days.
export function dayOf(v, now = Date.now()) {
  const today = new Date(now + RIYADH).toISOString().slice(0, 10);
  const day = v == null || v === '' ? new Date(Date.parse(today) - DAY_MS).toISOString().slice(0, 10) : String(v);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || isNaN(Date.parse(day))) throw new Bad('invalid date');
  if (day >= today) throw new Bad('اختر يومًا انتهى (أمس أو قبله)');
  if (Date.parse(today) - Date.parse(day) > MAX_BACK * DAY_MS) throw new Bad(`حتى ${MAX_BACK} يومًا للخلف`);
  return { day, start: Date.parse(day) - RIYADH };
}

async function saveTargets(req, res, { me, role, own }) {
  if (!storeReady()) throw new Bad('store-not-configured', 503);
  if (me.administrator || own == null) throw new Bad('الأهداف تُحدد من حساب الشركة', 403);
  if (!EDITORS.includes(role)) throw new Bad(role === 'viewer' ? 'حسابك للمشاهدة فقط' : 'صلاحيتك لا تسمح بهذا التعديل', 403);
  const b = await readBody(req);
  if (b?.op !== 'targets') throw new Bad('unknown op');
  let targets; try { targets = cleanTargets(b.targets); } catch { throw new Bad('الهدف بين 0.5 و24 ساعة'); }
  await transaction(me.id, async t => {
    const id = keyOf(own), prev = await t.get('config', id);
    await t.set('config', id, { id, targets, date: new Date().toISOString() }, { tenant: own }, prev);
  });
  return res.status(200).json({ ok: true, targets });
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!base()) return res.status(503).json({ error: 'The tracking server is not configured' });
  try {
    const w = await who(req);
    if (req.method === 'POST') return await saveTargets(req, res, w);
    if (req.method !== 'GET') throw new Bad('Method not allowed', 405);
    const { me, role, own } = w, { day, start } = dayOf((req.query || {}).date);
    // Finding 115 (#63): a fleet over MAX_DEVICES is read in parts of MAX_DEVICES (?part=0, 1, …), one part per request
    const all = await traccarRead(req, '/devices'), parts = Math.max(1, Math.ceil(all.length / MAX_DEVICES));
    const part = Math.min(Math.max(0, Number.parseInt((req.query || {}).part, 10) || 0), parts - 1);
    const devices = all.slice(part * MAX_DEVICES, (part + 1) * MAX_DEVICES), ids = devices.map(d => d.id);
    const from = new Date(start - GAP_OFF_MAX * 60000).toISOString(), to = new Date(start + DAY_MS).toISOString();
    const byDevice = new Map(ids.map(id => [id, []])), failed = new Set();
    for (let i = 0; i < ids.length; i += BATCH) {
      const part = ids.slice(i, i + BATCH), p = new URLSearchParams();
      part.forEach(x => p.append('deviceId', x)); p.set('from', from); p.set('to', to);
      try { const got = await traccarRead(req, '/reports/route?' + p); if (Array.isArray(got)) got.forEach(x => byDevice.get(x.deviceId)?.push(x)); }
      catch (e) { if (e.code === 401) throw e; part.forEach(x => failed.add(x)); }
    }
    // Targets: the company's own; the platform admin sees each vehicle with its company's targets (from the registry)
    let targetsOf = () => ({}), mine = {};
    if (storeReady()) await transaction(me.id, async t => {
      if (!me.administrator) { mine = own == null ? {} : (await t.get('config', keyOf(own)))?.targets || {}; targetsOf = () => mine; return; }
      const reg = new Map((await t.rows('devices')).filter(r => r.traccarId).map(r => [r.traccarId, r.tenantId ?? null])), cache = new Map();
      for (const c of new Set(reg.values())) if (c != null) cache.set(c, (await t.get('config', keyOf(c)))?.targets || {});
      targetsOf = d => cache.get(reg.get(d)) || {};
    });
    const rows = devices.map(d => {
      const type = typeOf(d), target = targetsOf(d.id)[type] ?? null;
      if (failed.has(d.id)) return { deviceId: d.id, name: d.name, type, target, split: null, use: null };
      const split = splitDay(byDevice.get(d.id), start, d.model), gaps = gapsOf(byDevice.get(d.id), d.model);
      // finding 113: a device judged by its own reporting rhythm says so
      return { deviceId: d.id, name: d.name, type, target, split, use: useOf(split, target),
        gaps: gaps.on !== GAP_ON_MIN || gaps.off !== GAP_OFF_MIN ? gaps : null };
    });
    return res.status(200).json({ day, from: new Date(start).toISOString(), to, rows, partial: failed.size > 0, part, parts, size: MAX_DEVICES, total: all.length, truncated: false,
      targets: me.administrator ? null : mine, canEdit: !me.administrator && own != null && EDITORS.includes(role) && storeReady() });
  } catch (e) { return fail(res, e, 'equipment'); }
}
