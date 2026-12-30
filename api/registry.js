// Fleet registry: vehicles and equipment, tracking devices, SIM cards, and the device lifecycle.
//   GET                          administrator: everything; company user: their company's vehicles and devices (no SIM details)
//   GET ?history=<deviceId>      the device's lifecycle steps
//   POST {op:'saveAsset', asset}                          administrator, or tenant_admin / fleet_manager for their own company
//   POST {op:'saveDevice', device} / {op:'saveSim', sim}  administrator: inventory facts (create, or edit with id)
//   POST {op:'move', deviceId, to, tenantId?, assetId?, note?}       administrator: one lifecycle step
//   POST {op:'replace', oldId, newId, moveSim?, note?}               administrator: swap a device in a vehicle
//   POST {op:'attachSim', deviceId, simId|null}                       administrator
//   POST {op:'import', rows:[{imei, model, serial, iccid, msisdn, operator, apn, holder}], status?}   administrator
//   POST {op:'link'}             administrator: match registry devices to Traccar devices by IMEI (reads Traccar only)
// When a device leaves a company (back to stock, retired or swapped out), its Traccar device is kept for that company as an
// archive and the IMEI gets a new, empty Traccar device: see archiveInTraccar.
import { base, readBody } from './_lib.js';
import { storeReady, transaction } from './_store.js';
import { roleOf, companyOf, blockedBy } from './_roles.js';
import { Bad, whoAmI, traccarGet, traccarRead, traccarSend, fail } from './_auth.js';
import { id, cleanAsset, cleanDevice, cleanSim, transition, imeiProblem, iccidProblem, looksRounded, LOOKS_ROUNDED, ON_ASSET, STATUS_AR, NEXT, clean } from './_registry.js';

const MAX_IMPORT = 3000;
const ASSET_EDITORS = ['super_admin', 'tenant_admin', 'fleet_manager'];
// What a company user may see of a device
const forCompany = d => ({ id: d.id, imei: d.imei, model: d.model, status: d.status, assetId: d.assetId, traccarId: d.traccarId, warrantyUntil: d.warrantyUntil });

const DUPLICATE = { imei: 'IMEI مسجّل لجهاز آخر', iccid: 'ICCID مسجّل لشريحة أخرى', sim_id: 'الشريحة مركّبة في جهاز آخر', traccar_id: 'جهاز خادم التتبع مربوط بجهاز آخر' };
function duplicate(e) {
  if (e.code !== '23505') return e;
  const k = Object.keys(DUPLICATE).find(k => String(e.constraint || '').includes(k));
  return k ? new Bad(DUPLICATE[k], 409) : e;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!base()) return res.status(503).json({ error: 'The tracking server is not configured' });
  if (!storeReady()) return res.status(503).json({ error: 'store-not-configured' });
  try {
    const me = await whoAmI(req);
    const admin = !!me.administrator;
    const m = admin ? null : await transaction(me.id, t => t.membership(me.id));
    const why = blockedBy(m); if (why) throw new Bad(why, 403);
    const role = roleOf(me, m), co = companyOf(m);

    if (req.method === 'GET') {
      const q = req.query || {};
      if (q.history) {
        const deviceId = id(q.history);
        return res.status(200).json(await transaction(me.id, async t => {
          const d = await t.row('devices', deviceId);
          if (!d || (!admin && (!co || d.tenantId !== co.tenantId))) throw new Bad('غير موجود', 404);
          const steps = await t.rows('device_history', { deviceId });
          // A company sees only the steps taken while it had the device, without staff notes (they can name SIMs or other companies)
          return { device: admin ? d : forCompany(d), history: admin ? steps : steps.filter(h => h.tenantId === co.tenantId).map(({ note, ...h }) => h) };
        }));
      }
      if (admin) return res.status(200).json(await transaction(me.id, async t => ({ role, assets: await t.rows('assets'), devices: await t.rows('devices'), sims: await t.rows('sims'), statuses: STATUS_AR, next: NEXT })));
      if (!co) return res.status(200).json({ role, assets: [], devices: [], sims: [], statuses: STATUS_AR });
      return res.status(200).json(await transaction(me.id, async t => ({ role,
        assets: await t.rows('assets', { tenantId: co.tenantId }),
        devices: (await t.rows('devices', { tenantId: co.tenantId })).map(forCompany), sims: [], statuses: STATUS_AR })));
    }

    if (req.method !== 'POST') throw new Bad('Method not allowed', 405);
    if (!/^application\/json/i.test(req.headers['content-type'] || '')) throw new Bad('JSON only', 415);
    const b = await readBody(req);
    if (b.op === 'saveAsset') return res.status(200).json(await saveAsset(b.asset, me, co, role));
    if (!admin) throw new Bad('للمدير فقط', 403);
    const ops = { saveDevice, saveSim, move, replace, attachSim, import: importRows, link };
    if (!Object.hasOwn(ops, b.op)) throw new Bad('unknown op');
    return res.status(200).json(await ops[b.op](b, me, req));
  } catch (e) { return fail(res, duplicate(e), 'registry'); }
}

async function saveAsset(input, me, co, role) {
  if (!ASSET_EDITORS.includes(role)) throw new Bad(role === 'viewer' ? 'حسابك للمشاهدة فقط' : 'صلاحيتك لا تسمح بهذا التعديل', 403);
  const v = cleanAsset(input || {}), assetId = clean.optId(input?.id);
  return transaction(me.id, async t => {
    let tenantId;
    if (role === 'super_admin') { tenantId = clean.optId(input?.tenantId); if (tenantId && !(await t.tenants(tenantId)).length) throw new Bad('الشركة غير موجودة'); }
    else tenantId = co.tenantId;
    if (!assetId) return { ok: true, asset: await t.insert('assets', { ...v, tenantId }) };
    const prev = await t.row('assets', assetId);
    if (!prev || (role !== 'super_admin' && prev.tenantId !== co.tenantId)) throw new Bad('غير موجود', 404);
    if (prev.tenantId !== tenantId && (await t.rows('devices', { assetId })).some(d => ON_ASSET.includes(d.status)))
      throw new Bad('فك الأجهزة المركّبة قبل نقل المركبة لشركة أخرى', 409);
    return { ok: true, asset: await t.update('assets', assetId, { ...v, tenantId }) };
  });
}

async function saveDevice({ device: v = {} }, me) {
  const deviceId = clean.optId(v.id);
  return transaction(me.id, async t => {
    if (!deviceId) {
      const d = await t.insert('devices', { ...cleanDevice(v, true), status: v.status === 'purchased' ? 'purchased' : 'in_stock' });
      await history(t, me, d, 'create', null, d.status, 'أُضيف للمخزون');
      return { ok: true, device: d };
    }
    const d = await t.update('devices', deviceId, cleanDevice(v, false)); if (!d) throw new Bad('غير موجود', 404);
    return { ok: true, device: d };
  });
}

async function saveSim({ sim: v = {} }, me) {
  const simId = clean.optId(v.id);
  return transaction(me.id, async t => {
    if (!simId) return { ok: true, sim: await t.insert('sims', cleanSim(v, true)) };
    const s = await t.update('sims', simId, cleanSim(v, false)); if (!s) throw new Bad('غير موجود', 404);
    return { ok: true, sim: s };
  });
}

const history = (t, me, d, action, from, to, note) =>
  t.insert('device_history', { deviceId: d.id, actorUserId: me.id, action, fromStatus: from, toStatus: to, tenantId: d.tenantId ?? null, assetId: d.assetId ?? null, note: note || null });

// A device that leaves a company must not take that company's tracking history to the next one. Traccar keeps positions,
// trips, events and reports per Traccar device, so the company's Traccar device stays as it is (its users keep seeing their
// own history) with the unique id changed so it gets no new data, and the IMEI gets a new Traccar device with no history,
// no groups, no alert numbers and no users. Retired devices get no new Traccar device.
// Returns the new Traccar device id (null when retired) and a note for the device history.
// Review finding 1أ: Traccar answers /devices?id= only with devices linked to the signed-in account, even for an administrator,
// so the device is found in the whole list (all=true). A device that cannot be found stops the move with a message.
// Review finding 1ب: the IMEI comes from the registry, a device already archived is not archived again, and when the new
// device cannot be made the old one gets its unique id and name back, so the IMEI is never left without a Traccar device.
const ARCHIVED = /-archived-\d{12}$/, ARCHIVE_NAME = / \(أرشيف \d{4}-\d{2}-\d{2}\)$/;
async function archiveInTraccar(req, d, again) {
  const all = await traccarRead(req, '/devices?all=true');
  const old = all.find(x => x.id === d.traccarId);
  if (!old) throw new Bad(`الجهاز رقم ${d.traccarId} غير موجود في خادم التتبع، فلم يُنقل الجهاز حتى لا يصل سجل الشركة الحالية لغيرها. راجع الجهاز في خادم التتبع ثم أعد المحاولة`, 409);
  const imei = String(d.imei || old.uniqueId).replace(ARCHIVED, ''), name = String(old.name || imei).replace(ARCHIVE_NAME, '');
  const day = new Date().toISOString().slice(0, 10), stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 12);
  const before = { uniqueId: old.uniqueId, name: old.name };
  if (!ARCHIVED.test(old.uniqueId)) await traccarSend(req, 'PUT', `/devices/${old.id}`, { ...old, uniqueId: `${imei}-archived-${stamp}`, name: `${name} (أرشيف ${day})` });
  if (!again) return { traccarId: null, note: `أُرشف الجهاز رقم ${old.id} في خادم التتبع للشركة السابقة` };
  // A device made for this IMEI by an earlier try whose registry save failed is used, not made twice
  const made = all.find(x => x.id !== old.id && x.uniqueId === imei);
  let fresh = made;
  if (!fresh) try {
    fresh = await traccarSend(req, 'POST', '/devices', { name, uniqueId: imei, phone: old.phone || null, model: old.model || null, category: old.category || null });
  } catch (e) {
    if (!ARCHIVED.test(before.uniqueId)) await traccarSend(req, 'PUT', `/devices/${old.id}`, { ...old, ...before })
      .catch(x => console.error('registry: could not give the archived Traccar device its IMEI back', old.id, x.message));
    throw e;
  }
  return { traccarId: fresh.id, note: `أُرشف الجهاز رقم ${old.id} في خادم التتبع للشركة السابقة، والجهاز يرسل الآن إلى ${fresh.id}` };
}
const leaves = (d, patch) => d.tenantId != null && 'tenantId' in patch && patch.tenantId !== d.tenantId && d.traccarId != null;
const withNote = (...x) => x.filter(Boolean).join(' — ') || null;

async function move(b, me, req) {
  const deviceId = id(b.deviceId, 'device'), note = clean.str(b.note, 500);
  return transaction(me.id, async t => {
    const d = await t.row('devices', deviceId); if (!d) throw new Bad('غير موجود', 404);
    const ctx = {};
    if (b.to === 'assigned') { ctx.tenantId = clean.optId(b.tenantId); if (ctx.tenantId && !(await t.tenants(ctx.tenantId)).length) throw new Bad('الشركة غير موجودة'); }
    if (b.to === 'installed') { const a = clean.optId(b.assetId); ctx.asset = a && await t.row('assets', a); if (a && !ctx.asset) throw new Bad('المركبة غير موجودة'); }
    const { patch, action } = transition(d, b.to, ctx);
    let archived = null;
    if (leaves(d, patch)) { archived = await archiveInTraccar(req, d, b.to !== 'retired'); patch.traccarId = archived.traccarId; }
    const after = await t.update('devices', deviceId, patch).catch(e => { if (archived) console.error('registry: Traccar archived but registry not saved', d.id, d.traccarId, archived.traccarId); throw e; });
    await history(t, me, action === 'remove' ? d : after, action, d.status, after.status, withNote(note, archived?.note));
    return { ok: true, device: after };
  });
}

// Records that belong to the vehicle, not to the device in it (installs stay with the device they were for)
const VEHICLE_RECORDS = ['workOrders', 'inspections', 'loads'];
async function replace(b, me, req) {
  const oldId = id(b.oldId, 'device'), newId = id(b.newId, 'device'), note = clean.str(b.note, 500);
  if (oldId === newId) throw new Bad('اختر جهازًا بديلًا مختلفًا');
  return transaction(me.id, async t => {
    const o = await t.row('devices', oldId), n = await t.row('devices', newId);
    if (!o || !n) throw new Bad('غير موجود', 404);
    if (!ON_ASSET.includes(o.status) || !o.assetId) throw new Bad('الجهاز القديم مش مركّب في مركبة', 409);
    if (!['in_stock', 'assigned'].includes(n.status) || (n.tenantId && n.tenantId !== o.tenantId)) throw new Bad('الجهاز البديل لازم يكون في المخزون أو مخصص لنفس الشركة', 409);
    // Review finding 11: the vehicle's records follow the vehicle to the new device, so its new Traccar device is needed first
    if (o.traccarId != null && n.traccarId == null) throw new Bad('اربط الجهاز البديل بجهاز في خادم التتبع أولًا، عشان سجل صيانة المركبة ينتقل معاه', 409);
    const sim = b.moveSim !== false && o.simId && !n.simId ? o.simId : null;
    const patch = { status: 'replaced', assetId: null, tenantId: null, ...(sim ? { simId: null } : {}) };
    const archived = leaves(o, patch) ? await archiveInTraccar(req, o, true) : null;
    if (archived) patch.traccarId = archived.traccarId;
    const freed = await t.update('devices', oldId, patch);
    await history(t, me, o, 'replace', o.status, 'replaced', withNote(`استُبدل بـ ${n.imei}`, note, archived?.note));
    const put = await t.update('devices', newId, { status: 'installed', tenantId: o.tenantId, assetId: o.assetId, ...(sim ? { simId: sim } : {}) });
    const moved = o.traccarId != null && o.tenantId != null ? await t.moveRecords(VEHICLE_RECORDS, o.traccarId, n.traccarId, o.tenantId) : 0;
    await history(t, me, put, 'install', n.status, 'installed', `بدل ${o.imei}${sim ? '، ونُقلت الشريحة' : ''}${moved ? `، ونُقل ${moved} سجل (صيانة وفحص وحمولات)` : ''}${note ? ' — ' + note : ''}`);
    return { ok: true, old: freed, device: put };
  });
}

async function attachSim(b, me) {
  const deviceId = id(b.deviceId, 'device'), simId = clean.optId(b.simId);
  return transaction(me.id, async t => {
    const d = await t.row('devices', deviceId); if (!d) throw new Bad('غير موجود', 404);
    if (d.status === 'retired') throw new Bad('الجهاز خارج الخدمة', 409);
    const s = simId && await t.row('sims', simId); if (simId && !s) throw new Bad('الشريحة غير موجودة');
    if (s?.status === 'cancelled') throw new Bad('الشريحة ملغاة', 409);
    const after = await t.update('devices', deviceId, { simId });
    await history(t, me, after, 'sim', d.status, d.status, simId ? 'شريحة ' + s.iccid : 'فُكّت الشريحة');
    return { ok: true, device: after };
  });
}

// Adds devices (and their SIMs) from a sheet. Existing IMEIs are skipped, wrong ones are listed and not added.
async function importRows(b, me) {
  const rows = Array.isArray(b.rows) ? b.rows : [];
  if (!rows.length) throw new Bad('الملف فاضي');
  if (rows.length > MAX_IMPORT) throw new Bad('too many rows', 413);
  const status = b.status === 'purchased' ? 'purchased' : 'in_stock';
  const problems = [], ok = [], warnings = [];
  rows.forEach((r, i) => {
    const p = imeiProblem(r?.imei) || (r?.iccid ? iccidProblem(r.iccid) : null);
    if (p) { problems.push({ row: i + 2, imei: String(r?.imei ?? '').slice(0, 20), reason: p }); return; }
    try { ok.push({ row: i + 2, device: cleanDevice(r, true), sim: r.iccid ? cleanSim({ ...r, status: 'active' }, true) : null });
      if (r.iccid && looksRounded(r.iccid)) warnings.push({ row: i + 2, imei: String(r.imei).slice(0, 20), iccid: String(r.iccid).slice(0, 24), reason: LOOKS_ROUNDED }); }
    catch (e) { problems.push({ row: i + 2, imei: String(r.imei).slice(0, 20), reason: e.message }); }
  });
  return transaction(me.id, async t => {
    const known = new Set((await t.rows('devices')).map(d => d.imei)), sims = new Map((await t.rows('sims')).map(s => [s.iccid, s]));
    const used = new Set((await t.rows('devices')).map(d => d.simId).filter(Boolean));
    let added = 0, skipped = 0, simsAdded = 0;
    for (const x of ok) {
      if (known.has(x.device.imei)) { skipped++; continue; }
      known.add(x.device.imei);
      let simId = null;
      if (x.sim) {
        let s = sims.get(x.sim.iccid);
        if (!s) { s = await t.insert('sims', x.sim); sims.set(s.iccid, s); simsAdded++; }
        if (!used.has(s.id)) { simId = s.id; used.add(s.id); }
        else problems.push({ row: x.row, imei: x.device.imei, reason: 'الشريحة مسجلة في جهاز آخر، أُضيف الجهاز بدونها' });
      }
      const d = await t.insert('devices', { ...x.device, status, simId });
      await history(t, me, d, 'create', null, status, 'استيراد');
      added++;
    }
    return { ok: true, added, skipped, simsAdded, problems, warnings };
  });
}

// Fills traccarId where a Traccar device has the same IMEI. Never creates or changes anything in Traccar.
async function link(b, me, req) {
  const tr = await traccarGet(req, '/devices?all=true'); // all=true: every device, not only the administrator's own
  const byImei = new Map(tr.map(x => [String(x.uniqueId), x.id]));
  return transaction(me.id, async t => {
    const list = await t.rows('devices'), linkedIds = new Set(list.map(d => d.traccarId).filter(Boolean));
    let linked = 0;
    for (const d of list) {
      const tid = byImei.get(d.imei);
      if (!d.traccarId && tid && !linkedIds.has(tid)) { await t.update('devices', d.id, { traccarId: tid }); linkedIds.add(tid); linked++; }
    }
    const inRegistry = new Set(list.map(d => d.imei));
    const notInRegistry = tr.filter(x => !inRegistry.has(String(x.uniqueId))).map(x => ({ traccarId: x.id, name: x.name, imei: x.uniqueId }));
    return { ok: true, linked, notInTraccar: list.filter(d => !byImei.has(d.imei)).length, notInRegistry: notInRegistry.length, firstNotInRegistry: notInRegistry.slice(0, 50) };
  });
}
