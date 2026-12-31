// Maintenance and fleet analytics for the signed-in user's vehicles.
//   GET ?from=ISO&to=ISO[&deviceId=1,2]
// Returns per vehicle: reliability (availability, MTBF, MTTR from work orders), utilization and fuel (Traccar summary),
// productivity (tonnage from load records vs the vehicle's target), engine state (latest position), cost split into parts,
// tyres, labour and other with cost per km and per engine hour and against the vehicle's value (item 12), plus fleet totals.
//   POST {op:'value', assetId, value}  -> the vehicle's current value in SAR, empty to clear  [company admin, fleet manager]
//                                         Kept per company in business_records (collection 'config', id 'assetValues:<company>').
// Definitions are in api/_analytics.js and docs/BASEERA_ARCHITECTURE.md.
import { base, readBody } from './_lib.js';
import { storeReady, transaction } from './_store.js';
import { Bad, fail, traccarRead } from './_auth.js';
import { positionFrom, attributeMap } from './_tracking.js';
import { basisHours, reliability, utilization, productivity, engineState, fleetTotals, costOf } from './_analytics.js';
import { blockedBy, roleOf, seesWholeCompany } from './_roles.js';

const MAX_DAYS = 366, SUMMARY_DAYS = 92, BATCH = 100, VALUE_EDITORS = ['tenant_admin', 'fleet_manager'];
const valuesKey = tenant => 'assetValues:' + tenant;
const coolantMax = () => Number(process.env.ENGINE_COOLANT_MAX) || 105;

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!base()) return res.status(503).json({ error: 'The tracking server is not configured' });
  try {
    if (req.method === 'POST') return await saveValue(req, res);
    if (req.method !== 'GET') throw new Bad('Method not allowed', 405);
    const q = req.query || {};
    const from = new Date(q.from), to = new Date(q.to);
    if (isNaN(from) || isNaN(to) || to <= from) throw new Bad('invalid date range');
    if (to - from > MAX_DAYS * 86400000) throw new Bad(`المدة القصوى ${MAX_DAYS} يوم`);
    const period = { from: from.toISOString(), to: to.toISOString(), fromMs: from.getTime(), toMs: to.getTime() };
    const days = (period.toMs - period.fromMs) / 86400000;

    const me = await traccarRead(req, '/session');
    if (!me?.id) throw new Bad('Unauthorized', 401);
    let devices = await traccarRead(req, '/devices');
    if (q.deviceId) {
      const want = new Set(String(q.deviceId).split(',').map(Number));
      if ([...want].some(x => !Number.isInteger(x) || x <= 0) || want.size > 2000) throw new Bad('invalid deviceId');
      devices = devices.filter(d => want.has(d.id));
    }
    const ids = devices.map(d => d.id), notes = [];

    // Work orders, loads and vehicle targets from the store
    let workOrders = [], loads = [], targets = new Map(), values = new Map(), canValue = false, store = storeReady();
    if (!store) notes.push('store not configured: no reliability or productivity');
    else {
      await transaction(me.id, async t => {
        // A company counts only its own records (or records of no company), never those of a vehicle's earlier company
        let scope = { devices: ids };
        if (!me.administrator) {
          const m = await t.membership(me.id);
          const why = blockedBy(m); if (why) throw new Bad(why, 403);
          scope = { devices: ids, within: m?.tenantId ?? null, wide: !!m?.tenantId && seesWholeCompany(roleOf(me, m)) };
          canValue = !!m?.tenantId && VALUE_EDITORS.includes(roleOf(me, m));
        }
        workOrders = await t.all('workOrders', scope);
        loads = await t.all('loads', scope);
        try {
          const assets = new Map((await t.rows('assets')).map(a => [a.id, a]));
          for (const d of await t.rows('devices'))
            if (d.traccarId && d.assetId && ['installed', 'active'].includes(d.status) && assets.has(d.assetId)) targets.set(d.traccarId, assets.get(d.assetId));
        } catch (e) { if (e.code !== '42P01' && e.code !== '42703') throw e; notes.push('vehicle register not set up (run db/migrations 004 and 005): no targets'); throw new Rollback(); }
        // Item 12: each vehicle's current value, from its own company's list
        const tenants = me.administrator ? new Set([...targets.values()].map(a => a.tenantId).filter(x => x != null))
          : new Set([(await t.membership(me.id))?.tenantId].filter(x => x != null));
        for (const c of tenants) for (const [k, x] of Object.entries((await t.get('config', valuesKey(c)))?.values || {})) values.set(c + ':' + k, x.value);
      }).catch(e => { if (!(e instanceof Rollback)) throw e; });
    }

    // Engine hours, distance and fuel from Traccar, in batches so the address stays short
    const summaries = new Map(); let partial = false;
    if (days > SUMMARY_DAYS) notes.push(`utilization only for periods up to ${SUMMARY_DAYS} days`);
    else for (let i = 0; i < ids.length; i += BATCH) {
      const p = new URLSearchParams(); ids.slice(i, i + BATCH).forEach(x => p.append('deviceId', x)); p.set('from', period.from); p.set('to', period.to);
      try { for (const s of await traccarRead(req, '/reports/summary?' + p)) summaries.set(s.deviceId, s); }
      catch (e) { if (e.code === 401) throw e; partial = true; }
    }
    let positions = [];
    try { positions = await traccarRead(req, '/positions'); } catch (e) { if (e.code === 401) throw e; partial = true; }
    const lastPos = new Map(positions.map(p => [p.deviceId, p])), extra = attributeMap();

    const rows = devices.map(d => {
      const asset = targets.get(d.id) || null, basis = basisHours(days, asset?.plannedHoursPerDay);
      const mineW = workOrders.filter(w => w.deviceId === d.id);
      const rel = store ? reliability(mineW, period, basis.hours) : null;
      const util = days > SUMMARY_DAYS ? utilization(null, basis.hours) : utilization(summaries.get(d.id), basis.hours);
      return {
        deviceId: d.id, name: d.name, assetId: asset?.id ?? null, basis: basis.basis, basisHours: basis.hours,
        reliability: rel || { failures: 0, failuresWithoutHours: 0, missingHours: 0, missingCost: 0, repairDownH: 0, cost: 0, upH: null, availability: null, mtbfH: null, mttrH: null },
        utilization: util,
        cost: store ? costOf(mineW, period, util, asset ? values.get(asset.tenantId + ':' + asset.id) : null) : null,
        productivity: productivity(loads.filter(l => l.deviceId === d.id), period, asset?.targetTonnagePerDay, days),
        engine: engineState(positionFrom(lastPos.get(d.id), extra, d.model), coolantMax()),
      };
    });
    const fleet = fleetTotals(rows);
    rows.forEach(r => delete r.reliability.upH);
    return res.status(200).json({ period: { from: period.from, to: period.to, days: Math.round(days * 100) / 100 }, partial, notes, fleet, vehicles: rows, canEditValue: canValue });
  } catch (e) { return fail(res, e, 'analytics'); }
}
class Rollback extends Error {}

// Item 12: a vehicle's current value, set by its own company's admin or fleet manager, for cost against value.
async function saveValue(req, res) {
  if (!storeReady()) throw new Bad('store-not-configured', 503);
  const me = await traccarRead(req, '/session');
  if (!me?.id) throw new Bad('Unauthorized', 401);
  const b = await readBody(req);
  if (b?.op !== 'value') throw new Bad('unknown op');
  const assetId = Number(b.assetId);
  if (!Number.isInteger(assetId) || assetId <= 0) throw new Bad('invalid asset');
  const v = b.value === '' || b.value === null || b.value === undefined ? null : typeof b.value === 'number' || /^\s*\d+(\.\d+)?\s*$/.test(String(b.value)) ? Number(b.value) : NaN;
  if (v !== null && !(v > 0 && v <= 1e9)) throw new Bad('قيمة المركبة رقم أكبر من صفر حتى مليار ريال');
  const saved = await transaction(me.id, async t => {
    if (me.administrator) throw new Bad('قيمة المركبة تُحدد من حساب الشركة', 403);
    const m = await t.membership(me.id), why = blockedBy(m); if (why) throw new Bad(why, 403);
    if (!m?.tenantId) throw new Bad('قيمة المركبة تُحدد من حساب الشركة', 403);
    const role = roleOf(me, m);
    if (!VALUE_EDITORS.includes(role)) throw new Bad(role === 'viewer' ? 'حسابك للمشاهدة فقط' : 'صلاحيتك لا تسمح بهذا التعديل', 403);
    let mine;
    try { mine = (await t.rows('assets', { tenantId: m.tenantId })).some(a => a.id === assetId); }
    catch (e) { if (e.code === '42P01' || e.code === '42703') throw new Bad('سجل المركبات غير مُعدّ على قاعدة البيانات', 503); throw e; }
    if (!mine) throw new Bad('المركبة ليست في سجل شركتك', 404);
    const id = valuesKey(m.tenantId), prev = await t.get('config', id), list = { ...(prev?.values || {}) };
    if (v === null) delete list[assetId]; else list[assetId] = { value: v, date: new Date().toISOString(), by: me.id };
    await t.set('config', id, { id, values: list, date: new Date().toISOString() }, { tenant: m.tenantId }, prev);
    return v;
  });
  return res.status(200).json({ ok: true, assetId, value: saved });
}
