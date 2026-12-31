// Shared business data for the platform. The caller is identified by their Traccar session (HttpOnly cookie).
//   GET  /api/store[?days=31]            -> what this user may see: records of the last `days` days plus everything still open,
//                                           newest first, within BUDGET bytes (invoices: a year). `more` names lists with older records, `next` where each goes on.
//   GET  /api/store?c=workOrders&before=CURSOR -> the next page of one collection, from `next` ("date|id"; loads only come this way)
//   POST {op:'put', changes:[{c, r}]}    -> create / update records
//   POST {op:'invoice', invoice}         -> issue an invoice (number assigned here)   [administrator]
//   POST {op:'import', data}             -> add records from a backup, never overwrites [administrator]
import { base, readBody, notifyLead, sessionHeaders } from './_lib.js';
import { amounts, riyadhYear } from './_money.js';
import { storeReady, transaction, whenOf, keyOf } from './_store.js';
import { problemOf, SENSORS } from './_calibration.js';
import { roleOf, canWrite, canSeeInvoices, companyOf, blockedBy, seesWholeCompany } from './_roles.js';

const FLEET = ['workOrders', 'inspections', 'installs', 'loads', 'calibrations'];     // visible to whoever can see the vehicle
const SINGLES = ['settings', 'plans', 'customerPlans'];      // administrator only
const MAX_CHANGES = 200, MAX_IMPORT = 5000;
// Vercel refuses an answer over 4.5 MB (review finding 2). Stay well under it, whatever the fleet size.
const BUDGET = 3_000_000, PAGE = 2000, DAYS = 31, MAX_DAYS = 366;
// What the screens read first: the order decides who keeps room when the budget runs out.
const SCREEN_LISTS = ['workOrders', 'tickets', 'invoices', 'installs', 'inspections', 'leads'];

class Bad extends Error { constructor(msg, code = 400) { super(msg); this.code = code; } }
const str = (v, n) => String(v ?? '').trim().slice(0, n);
const num = (v, min, max, d = 0) => { const x = Number(v); return Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : d; };
// A figure nobody entered stays empty (null), so reports can say it is missing instead of counting it as 0.
const opt = (v, min, max) => v === '' || v === null || v === undefined ? null : num(v, min, max, null);
// Finding 44: a figure that was typed and cannot be read is refused by its name, never saved as empty or cut to a limit.
const figure = (v, name) => { if (v === '' || v === null || v === undefined) return null;
  const x = typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(v) ? Number(v) : NaN;
  if (!Number.isFinite(x)) throw new Bad('calibration: ' + name + ' is not a number'); return x; };
const date = v => { const x = new Date(v); if (!v || isNaN(x)) throw new Bad('invalid date'); return x.toISOString(); };
const pick = (v, list) => { if (!list.includes(v)) throw new Bad('invalid value: ' + str(v, 30)); return v; };
const ident = v => { const s = String(v ?? ''); if (!/^[A-Za-z0-9-]{1,40}$/.test(s)) throw new Bad('invalid id'); return s; };
const intId = v => { const x = Number(v); if (!Number.isInteger(x) || x <= 0) throw new Bad('invalid vehicle'); return x; };
const pairs = v => (Array.isArray(v) ? v : []).slice(0, 40).map(x => [str(x?.[0], 80), !!x?.[1]]);

// Whitelist every field: these records are shown to other users.
// The fault code a work order was opened for (item 7): OBD-II as P0123, or J1939 as "SPN 110 FMI 0".
// Item 12: a work order's cost can be split into lines (parts, tyres, labour, other). With lines, the cost is their sum,
// worked out here, so the total always matches the lines.
const LINE_KINDS = ['part', 'tyre', 'labour', 'other'];
const costLines = v => (Array.isArray(v) ? v : []).slice(0, 40)
  .map(x => ({ kind: pick(x?.kind || 'other', LINE_KINDS), desc: str(x?.desc, 120), qty: num(x?.qty, 0, 1e4, 1), unit: num(x?.unit, 0, 1e7, 0) }))
  .filter(x => x.qty > 0 && x.unit > 0);
const linesCost = ls => Math.round(ls.reduce((a, x) => a + x.qty * x.unit, 0) * 100) / 100;
const faultCode = v => { const c = String(v).trim().toUpperCase().replace(/\s+/g, ' ');
  if (!/^[PCBU][0-9A-F]{4}$/.test(c) && !/^SPN \d{1,7} FMI \d{1,2}$/.test(c)) throw new Bad('كود العطل غير صالح'); return c; };
const CLEAN = {
  workOrders: r => ({ id: ident(r.id), deviceId: intId(r.deviceId), type: pick(r.type, ['PM', 'CM', 'BD', 'INS']), status: pick(r.status, ['open', 'progress', 'waiting', 'closed']),
    assignee: str(r.assignee, 120), opened: date(r.opened), closed: r.closed ? date(r.closed) : null, downtimeH: opt(r.downtimeH, 0, 1e5), cost: opt(r.cost, 0, 1e9), desc: str(r.desc, 4000),
    vehicle: str(r.vehicle, 120), // the vehicle's name when saved, shown once the vehicle is no longer in the list (review finding 76)
    ...(r.fault ? { fault: faultCode(r.fault) } : {}),
    ...(() => { const ls = costLines(r.lines); return ls.length ? { lines: ls, cost: linesCost(ls) } : {}; })() }),
  inspections: r => { const items = pairs(r.items); return { id: ident(r.id), deviceId: intId(r.deviceId), by: str(r.by, 120), date: date(r.date), items, fails: items.filter(x => !x[1]).length, notes: str(r.notes, 2000) }; },
  installs: r => ({ id: ident(r.id), deviceId: intId(r.deviceId), name: str(r.name, 120), date: date(r.date), done: num(r.done, 0, 100), photos: num(r.photos, 0, 1000),
    installer: str(r.installer, 120), receiver: str(r.receiver, 120), notes: str(r.notes, 2000), checklist: pairs(r.checklist) }),
  // One load or a day's loads of one vehicle. Tonnage comes from a weighbridge ticket or a manual entry, never from GPS.
  loads: r => ({ id: ident(r.id), deviceId: intId(r.deviceId), date: date(r.date), tonnage: opt(r.tonnage, 0, 1e4), trips: Math.round(num(r.trips ?? 1, 0, 1000)),
    source: pick(r.source || 'manual', ['manual', 'weighbridge', 'import']), ticketNo: str(r.ticketNo, 40), material: str(r.material, 80), notes: str(r.notes, 1000) }),
  // One weight calibration of one vehicle's sensor, entered by a person (see api/_calibration.js). A new calibration is a new
  // record, so the history stays; it is refused when it cannot give a weight, so a broken one is never saved. A saved one is
  // never changed, only cancelled (r.cancel, see calibrationChange), which the audit log records (findings 43, 46).
  calibrations: r => {
    if (r.cancel === true) return { id: ident(r.id), deviceId: intId(r.deviceId), cancel: true, cancelReason: str(r.cancelReason, 300) };
    const c = { id: ident(r.id), deviceId: intId(r.deviceId), sensor: pick(r.sensor || 'io9', SENSORS), date: date(r.date),
      emptyRaw: figure(r.emptyRaw, 'emptyRaw'), loadedRaw: figure(r.loadedRaw, 'loadedRaw'), knownLoadKg: figure(r.knownLoadKg, 'knownLoadKg'),
      tareKg: figure(r.tareKg, 'tareKg'), maxPayloadKg: figure(r.maxPayloadKg, 'maxPayloadKg'), maxGrossKg: figure(r.maxGrossKg, 'maxGrossKg'),
      ticketNo: str(r.ticketNo, 40), by: str(r.by, 120), notes: str(r.notes, 1000) };
    if (Date.parse(c.date) > Date.now() + 5 * 60000) throw new Bad('calibration: the date is in the future');
    const why = problemOf(c); if (why) throw new Bad('calibration: ' + why); return c; },
  tickets: r => ({ id: ident(r.id), name: str(r.name, 120), phone: str(r.phone, 60), device: str(r.device, 120), priority: pick(r.priority || 'normal', ['normal', 'high', 'urgent']),
    subject: str(r.subject, 160), message: str(r.message, 2000), status: pick(r.status || 'open', ['open', 'progress', 'closed']), date: date(r.date) }),
  settings: r => ({ sellerName: str(r.sellerName, 160), vatNo: str(r.vatNo, 15).replace(/\D/g, ''), crNo: str(r.crNo, 30), gpsHost: str(r.gpsHost, 200), apn: str(r.apn, 100),
    workHours: num(r.workHours, 1, 24, 10), lowVoltage: num(r.lowVoltage, 5, 30, 11.5) }),
  plans: r => { if (!Array.isArray(r) || !r.length || r.length > 20) throw new Bad('invalid plans'); return r.map(p => ({ id: ident(p?.id), name: str(p.name, 160), price: num(p.price, 0, 1e6) })); },
  customerPlans: r => Object.fromEntries(Object.entries(r && typeof r === 'object' ? r : {}).filter(([k]) => /^\d{1,10}$/.test(k)).slice(0, 5000).map(([k, v]) => [k, ident(v)]))
};
function cleanInvoice(v) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(v?.month)) throw new Bad('invalid month');
  const qty = intId(v.qty), unit = num(v.unit, 0, 1e6), { sub, vat, total } = amounts(unit, qty);
  if (!str(v.customer, 160)) throw new Bad('customer required');
  return { date: date(v.date || Date.now()), customer: str(v.customer, 160), customerVat: str(v.customerVat, 20), month: v.month, plan: str(v.plan, 160), unit, qty, sub, vat, total, paid: !!v.paid };
}

async function traccar(req, path) {
  const r = await fetch(base() + path, { headers: sessionHeaders(req), signal: AbortSignal.timeout(10000) });
  if ([400, 401, 404].includes(r.status)) throw new Bad('Unauthorized', 401);
  if (!r.ok) throw new Error('Tracking server ' + r.status);
  return r.json();
}
// Invoices are tied to the customer's account id: customers can rename themselves, so a name is not proof of ownership.
async function ownerFinder(req) {
  const users = (await traccar(req, '/users')).filter(u => !u.administrator);
  const byName = name => { const m = users.filter(u => u.name === name); return m.length === 1 ? m[0].id : null; };
  byName.id = id => users.find(u => u.id === id);
  return byName;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!base()) return res.status(503).json({ error: 'The tracking server is not configured' });
  if (!storeReady()) return res.status(503).json({ error: 'store-not-configured' });
  try {
    const headers = sessionHeaders(req);
    if (!headers.Cookie) throw new Bad('Unauthorized', 401);
    const me = await traccar(req, '/session');
    if (!me?.id) throw new Bad('Unauthorized', 401);
    const admin = !!me.administrator;
    let devices = admin ? null : await traccar(req, '/devices');
    const mine = admin ? null : new Set(devices.map(d => d.id));
    // The device as Traccar has it now, for the identity a calibration keeps (finding 46). Staff read the list only when needed.
    const deviceOf = async id => { devices ??= await traccar(req, '/devices'); return devices.find(d => d.id === id) ?? null; };
    // The user's company, if they belong to one: its members share tickets and invoices
    const m = admin ? null : await transaction(me.id, t => t.membership(me.id));
    const why = blockedBy(m); if (why) throw new Bad(why, 403);
    const who = { me, admin, mine, co: companyOf(m), role: roleOf(me, m), deviceOf };

    if (req.method === 'GET') return res.status(200).json(req.query?.c ? await readPage(who, req.query) : await readAll(who, req.query || {}));
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    if (!/^application\/json/i.test(req.headers['content-type'] || '')) throw new Bad('JSON only', 415);
    const b = await readBody(req);
    if (b.op === 'put') return res.status(200).json(await put(b.changes, who));
    if (!admin) throw new Bad('للمدير فقط', 403);
    if (b.op === 'invoice') return res.status(200).json(await issue(b.invoice, req, me));
    if (b.op === 'import') return res.status(200).json(await importAll(b.data, req, me));
    throw new Bad('unknown op');
  } catch (e) {
    if (e instanceof Bad) return res.status(e.code).json({ error: e.message });
    console.error('store:', e.code || '', e.message);
    if (e.code === '42P01') return res.status(502).json({ error: 'جداول قاعدة البيانات غير منشأة (شغّل db/migrations)' });
    return res.status(502).json({ error: 'تعذّر الوصول إلى قاعدة البيانات' });
  }
}

// Who may read which rows of a collection (null = this user may not read it at all)
function scopeFor(c, { me, admin, mine, co, role }) {
  if (admin) return undefined;
  // A company sees fleet records of its vehicles that are its own or have no company; never another company's,
  // even for a vehicle it now has (a tracker that moved between companies).
  if (FLEET.includes(c)) return { devices: [...mine], within: co?.tenantId ?? null, wide: !!co && seesWholeCompany(role) };
  if (c === 'invoices' && !canSeeInvoices(role)) return null;
  if (c === 'leads') return null;
  return co ? { tenant: co.tenantId, owners: co.members } : { owner: me.id };
}
// Adds records while they fit in the budget; returns how many did not fit.
function fill(list, room) {
  const out = []; let used = 0;
  for (const r of list) { const n = JSON.stringify(r).length + 1; if (used + n > room.left) break; out.push(r); used += n; }
  room.left -= used;
  return out;
}

// Where the next page of a list starts: the (date, id) of the last record sent, as "date|id" (review finding 25: the server
// says where to go on, so an old record that is still open no longer moves the start).
const cursor = r => whenOf(r) + '|' + keyOf(r);
function parseCursor(v) {
  const [when, id = ''] = String(v).split('|');
  if (!/^[0-9TZ:.+-]{0,40}$/.test(when) || !/^[A-Za-z0-9-]{0,40}$/.test(id)) throw new Bad('invalid before');
  return { when, id };
}
// Invoices are few: the first answer has a year of them (review finding 24)
const INVOICE_DAYS = 366;

const readAll = (who, q) => transaction(who.me.id, async t => {
  const days = Math.min(MAX_DAYS, Math.max(1, Math.round(Number(q.days)) || DAYS));
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const out = { window: { days, since } }, more = {}, next = {}, room = { left: BUDGET };
  for (const k of SINGLES) out[k] = await t.get('config', k);
  if (!who.admin) { const p = out.customerPlans?.[who.me.id]; out.customerPlans = p ? { [who.me.id]: p } : {}; }
  room.left -= JSON.stringify(out).length;
  for (const c of SCREEN_LISTS) {
    const scope = scopeFor(c, who);
    if (scope === null) { out[c] = []; continue; }
    const from = c === 'invoices' ? new Date(Date.now() - Math.max(days, INVOICE_DAYS) * 864e5).toISOString() : since;
    const got = await t.all(c, scope, { since: from, limit: PAGE + 1 });
    out[c] = fill(got.slice(0, PAGE), room);
    // Review finding 24: `more` also says when older closed records exist, not only when this page was cut short
    if (got.length > out[c].length) {
      const last = out[c].filter(r => !isOpenRecord(r)).pop();
      more[c] = true; next[c] = last ? cursor(last) : null; // null: page from the newest
    } else if ((await t.all(c, scope, { before: { when: from, id: '' }, closed: true, limit: 1 })).length) {
      more[c] = true; next[c] = from + '|';
    }
  }
  out.loads = []; // loads are many and no screen lists them: analytics reads them on the server, the loads screen pages them
  out.calibrations = []; // the vehicles route applies them; the calibration screen and the backup page them
  if (Object.keys(more).length) { out.more = more; out.next = next; }
  return out;
});

// One page of one collection, newest first, older than `before` ("date|id" from `next`; a bare date also works), or the newest.
const readPage = (who, q) => transaction(who.me.id, async t => {
  const c = String(q.c);
  if (![...SCREEN_LISTS, 'loads', 'calibrations'].includes(c)) throw new Bad('unknown collection');
  const scope = scopeFor(c, who);
  if (scope === null) return { c, records: [], more: false, next: null };
  const before = q.before ? parseCursor(q.before) : null;
  const got = await t.all(c, scope, { before, limit: PAGE + 1 });
  const records = fill(got.slice(0, PAGE), { left: BUDGET }), more = got.length > records.length;
  return { c, records, more, next: more && records.length ? cursor(records.at(-1)) : null };
});
const isOpenRecord = r => ['open', 'progress', 'waiting'].includes(r.status) || r.paid === false;

async function put(changes, { me, admin, mine, co, role, deviceOf }) {
  if (!Array.isArray(changes) || !changes.length || changes.length > MAX_CHANGES) throw new Bad('invalid changes');
  const list = changes.map(x => {
    const c = x?.c;
    if (c === 'invoices') return { c, r: { no: ident(x.r?.no), paid: !!x.r?.paid } };
    if (!Object.hasOwn(CLEAN, c)) throw new Bad('unknown collection');
    if (!x.r) throw new Bad('missing record');
    return { c, r: CLEAN[c](x.r), forUser: c === 'tickets' && admin && Number.isInteger(x.r.userId) ? x.r.userId : null };
  });
  const fresh = [], own = co?.tenantId ?? null;
  await transaction(me.id, async t => {
    const registry = new Map(); // Traccar device id -> the company that has it in the device registry
    const companyOfDevice = async deviceId => {
      if (!registry.has(deviceId)) registry.set(deviceId, (await t.rows('devices', { traccarId: deviceId }))[0]?.tenantId ?? null);
      return registry.get(deviceId);
    };
    // Review finding 119: the open-fault locks of all the changes are taken first, in one fixed order, so two saves that
    // send the same faults in opposite orders wait for each other instead of each holding one lock the other needs.
    const faultKeys = new Set();
    for (const { c, r } of list) {
      if (c !== 'workOrders' || r.status === 'closed') continue;
      const prev = await t.get(c, r.id), fault = prev ? prev.fault : r.fault;
      if (fault) faultKeys.add('wo-fault:' + r.deviceId + ':' + String(fault).toUpperCase());
    }
    for (const key of [...faultKeys].sort()) await t.lock(key);
    for (const { c, r: given, forUser } of list) {
      let r = given;
      const single = SINGLES.includes(c);
      if (!admin && (single || c === 'invoices')) throw new Bad('للمدير فقط', 403);
      const prev = single ? await t.get('config', c) : await t.get(c, r.no || r.id);
      if (c === 'calibrations' && prev && r.deviceId !== prev.deviceId) throw new Bad('calibration: another vehicle');
      if (!admin) {
        if (!canWrite(role, c)) throw new Bad(role === 'viewer' ? 'حسابك للمشاهدة فقط' : 'صلاحيتك لا تسمح بهذا التعديل', 403);
        if (c === 'tickets') { // a ticket belongs to its author, or to the author's company
          if (prev && prev.userId !== me.id && !(co && (prev.tenantId === co.tenantId || co.members.includes(prev.userId)))) throw new Bad('غير مصرّح', 403); }
        else { // a company may still close or correct its own record after the vehicle's device has left it
          const kept = FLEET.includes(c) && seesWholeCompany(role) && prev && own != null && r.deviceId === prev.deviceId && await t.tenantOf(c, r.id) === own;
          if (!kept && (!mine.has(r.deviceId) || (prev && !mine.has(prev.deviceId)))) throw new Bad('غير مصرّح', 403);
        }
      }
      // Fleet records stay with the company they were made for: another company may not read or overwrite them.
      let fleetTenant = null;
      if (FLEET.includes(c)) {
        const before = prev ? await t.tenantOf(c, r.id) : null, device = await companyOfDevice(r.deviceId);
        // Finding 87: a calibration is saved only for a vehicle registered to a company, so its trips and tickets stay with
        // that company and the next one to get the device starts with none. Cancelling an old one is still allowed.
        if (c === 'calibrations' && !prev && device == null) throw new Bad('سجّل المركبة لشركة في سجل الأجهزة قبل معايرة الوزن', 409);
        if (!admin && before != null && before !== own) throw new Bad('غير موجود', 404);
        if (!admin && device != null && device !== own) throw new Bad('المركبة مسجلة لشركة أخرى', 403);
        fleetTenant = before ?? device ?? own;
      }
      const tenant = own;
      if (single) await t.set('config', c, r, {}, prev);
      else if (c === 'invoices') { // an issued invoice is fixed: only its payment status can change
        if (!prev) throw new Bad('invoice not found', 404);
        await t.set(c, r.no, { ...prev, paid: r.paid }, { owner: prev.customerUserId }, prev);
      } else if (c === 'tickets') {
        r.userId = prev ? prev.userId ?? null : forUser ?? me.id; if (!prev) fresh.push(r);
        r.tenantId = prev ? prev.tenantId ?? null : forUser ? (await t.membership(forUser))?.tenantId ?? null : tenant;
        // Support times for the SLA, set by the server only: created, first staff response, closed (cleared when reopened).
        const now = new Date().toISOString();
        r.createdAt = prev ? prev.createdAt ?? prev.date ?? null : now;
        r.respondedAt = prev?.respondedAt ?? (admin && prev && r.status !== 'open' ? now : null);
        r.closedAt = r.status === 'closed' ? prev?.closedAt ?? now : null;
        await t.set(c, r.id, r, { owner: r.userId, tenant: r.tenantId }, prev);
      } else {
        if (c === 'calibrations') r = await calibrationChange(prev, r, me, deviceOf);
        if (c === 'workOrders') { // a work order keeps the fault it was opened for, and one fault gets one open work order
          if (prev?.fault) r = { ...r, fault: prev.fault }; else if (prev) { const { fault, ...rest } = r; r = rest; }
          if (r.fault && r.status !== 'closed') {
            // finding 100: two saves at once for the same vehicle and code look for an open one one after the other
            // (the lock was taken above, with the others, in a fixed order: finding 119)
            const open = (await t.all('workOrders', { devices: [r.deviceId], within: fleetTenant }))
              .find(w => w.id !== r.id && w.deviceId === r.deviceId && w.fault === r.fault && w.status !== 'closed');
            if (open) throw new Bad('يوجد أمر عمل مفتوح لهذا العطل: ' + open.id, 409);
          }
        }
        await t.set(c, r.id, r, { device: r.deviceId, tenant: fleetTenant }, prev);
      }
    }
  });
  for (const x of fresh) await notifyLead({ ...x, type: 'support', message: (x.device ? `[${x.device}] ` : '') + x.message });
  return { ok: true };
}

// A new calibration keeps the device's identity and who saved it; a saved one can only be cancelled, once (findings 43, 46).
async function calibrationChange(prev, r, me, deviceOf) {
  const now = new Date().toISOString(), who = str(me.name || me.email, 120);
  if (prev) {
    if (!r.cancel) throw new Bad('calibration: a saved calibration is not changed; save a new one or cancel this one');
    if (prev.cancelledAt) throw new Bad('calibration: already cancelled');
    return { ...prev, cancelledAt: now, cancelledBy: who, cancelReason: r.cancelReason };
  }
  if (r.cancel) throw new Bad('calibration: nothing to cancel', 404);
  const d = await deviceOf(r.deviceId);
  if (!d?.uniqueId) throw new Bad('calibration: device not found', 404);
  return { ...r, uniqueId: str(d.uniqueId, 40), deviceName: str(d.name, 120), savedBy: who, savedAt: now, cancelledAt: null };
}
// What a backup keeps of a calibration beyond what a person enters: the device identity, who saved it, and its cancellation.
const CAL_KEPT = ['uniqueId', 'deviceName', 'savedBy', 'savedAt', 'cancelledAt', 'cancelledBy', 'cancelReason'];
const keptOf = x => Object.fromEntries(CAL_KEPT.filter(k => typeof x?.[k] === 'string').map(k => [k, str(x[k], 300)]));

// Review finding 94: a customer known by name only is the same customer whatever the spaces or letter case
const nameKey = n => String(n ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
async function issue(input, req, me) {
  const v = { ...cleanInvoice(input), paid: false };
  const find = await ownerFinder(req);
  if (input.customerUserId != null) { // chosen from the customer list: the account decides the name
    const u = find.id(input.customerUserId); if (!u) throw new Bad('حساب العميل غير موجود');
    v.customerUserId = u.id; v.customer = str(u.name, 160);
  } else v.customerUserId = find(v.customer);
  return transaction(me.id, async t => { // number and invoice are stored together: no gaps, no duplicates
    // Review finding 75. A tax invoice needs the seller's VAT number, and one customer gets one invoice a month unless the
    // administrator confirms another (again: true). The lock makes two presses at the same moment wait for each other.
    if (!/^\d{15}$/.test((await t.get('config', 'settings'))?.vatNo || '')) throw new Bad('سجّل الرقم الضريبي للمنشأة (15 رقمًا) في إعدادات الشركة قبل إصدار فاتورة ضريبية', 400);
    await t.lock('invoice-issue');
    const tenantOf = v.customerUserId ? (await t.membership(v.customerUserId))?.tenantId ?? null : null;
    const same = (await t.all('invoices', tenantOf != null ? { tenant: tenantOf, owners: [v.customerUserId] } : v.customerUserId ? { owner: v.customerUserId } : undefined))
      .find(i => i.month === v.month && (tenantOf != null || v.customerUserId ? true : i.customerUserId == null && nameKey(i.customer) === nameKey(v.customer)));
    if (same && input.again !== true) throw new Bad(`صدرت فاتورة لهذا العميل عن شهر ${v.month}: ${same.no}`, 409);
    for (;;) {
      const inv = { no: 'INV-' + riyadhYear() + '-' + String(await t.next('invoice')).padStart(5, '0'), ...v };
      const tenant = tenantOf;
      if (await t.add('invoices', inv.no, inv, { owner: inv.customerUserId, tenant })) return { ok: true, invoice: inv };
    }
  });
}

async function importAll(d, req, me) {
  if (!d || typeof d !== 'object') throw new Bad('invalid backup');
  const list = []; let invalid = 0, maxNo = 0;
  for (const c of [...FLEET, 'tickets']) for (const x of Array.isArray(d[c]) ? d[c] : []) {
    try { let r = CLEAN[c](x || {}); if (c === 'tickets') r.userId = Number.isInteger(x.userId) ? x.userId : null;
      if (c === 'calibrations') { if (r.cancel) throw new Bad('not a calibration'); r = { ...r, ...keptOf(x) }; }
      list.push([c, r.id, r, c === 'tickets' ? { owner: r.userId } : { device: r.deviceId }]); } catch { invalid++; }
  }
  const invoices = Array.isArray(d.invoices) ? d.invoices : [], find = invoices.length ? await ownerFinder(req) : null;
  for (const x of invoices) {
    try { const no = ident(x?.no), r = { no, ...cleanInvoice(x) }; r.customerUserId = Number.isInteger(x.customerUserId) && find.id(x.customerUserId) ? x.customerUserId : find(r.customer); // the backup's customer id when that customer exists, else by name
      for (const k of ['sub', 'vat', 'total']) r[k] = num(x[k], 0, 1e10, r[k]); // keep the amounts exactly as they were issued
      list.push(['invoices', no, r, { owner: r.customerUserId }]); maxNo = Math.max(maxNo, +(no.match(/^INV-\d{4}-(\d{1,9})$/)?.[1] || 0)); } catch { invalid++; }
  }
  if (list.length > MAX_IMPORT) throw new Bad('too many records', 413);
  const config = [];
  for (const k of SINGLES) if (d[k]) { try { config.push([k, CLEAN[k](d[k])]); } catch { invalid++; } }
  return transaction(me.id, async t => {
    let added = 0; const registry = new Map();
    for (const [c, id, r, meta] of list) {
      if (meta.device) { // a restored fleet record belongs to the company that has the vehicle in the registry
        if (!registry.has(meta.device)) registry.set(meta.device, (await t.rows('devices', { traccarId: meta.device }))[0]?.tenantId ?? null);
        meta.tenant = registry.get(meta.device);
      }
      if (await t.add(c, id, r, meta, 'import')) added++;
    }
    for (const [k, r] of config) await t.add('config', k, r, {}, 'import');
    if (maxNo) await t.raise('invoice', maxNo);
    return { ok: true, added, skipped: list.length - added, invalid };
  });
}
