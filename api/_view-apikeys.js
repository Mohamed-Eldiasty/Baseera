// The read-only customer API (item 9) and the screen that manages its keys. Both are views of api/views.js (12-function limit).
//
// /api/keys   (company staff, signed in)
//   GET                                     -> the company's keys, never the key or its hash; canCreate for the company admin
//   POST {op:'create', name, scopes, days}  [company admin] -> { key } shown this once only
//   POST {op:'revoke', id}                  [company admin] -> the key stops at once (401 from then on); audited as every change
//
// /api/v1/<what>   (a customer's system, with "Authorization: Bearer bsk_...")
//   vehicles                               the company's vehicles                                       scope vehicles
//   positions                              the last position of each                                    scope positions
//   trips?deviceId=&from=&to=              one vehicle's trips, at most 7 days                          scope trips
//   alerts?from=&to=[&deviceId=][&type=]   stored events of the company's vehicles, at most 31 days     scope alerts
// Read only: there is no route that changes anything. A company's vehicles are those the device registry gives it; nothing of
// another company is ever read or returned. A revoked, expired or unknown key gets 401; a suspended company gets 403; more than
// PER_MINUTE requests a minute on one key get 429. Positions and trips are read on the server with a Traccar account kept in
// Vercel (TRACCAR_API_USER / TRACCAR_API_PASS): a read-only Traccar user linked to the customers' vehicles is enough and is the
// documented setting. The administrator account is used only when that user is not set, and never reaches the browser.
// Keys are kept in business_records as config records "apikey:<sha-256>", so no migration is needed.
import { createHash } from 'node:crypto';
import { adminAuth, base, readBody } from './_lib.js';
import { storeReady, transaction } from './_store.js';
import { Bad, fail, traccarRead } from './_auth.js';
import { blockedBy, roleOf } from './_roles.js';
import { SCOPES, DAYS, MAX_LIVE, PER_MINUTE, PREFIX, hashKey, newKey, live, cleanRequest, keyFrom, pub, KeyError } from './_apikeys.js';

const MAX_EVENTS = 2000, TRIP_DAYS = 7, EVENT_DAYS = 31, FAILS = 30, FAIL_WINDOW = 900;
const KNOTS = 1.852, r1 = v => Math.round(v * 10) / 10;
const ipOf = req => createHash('sha256').update('baseera|' + String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || 'local').split(',')[0].trim().slice(0, 60)).digest('hex').slice(0, 32);

function apiAuth() {
  const u = process.env.TRACCAR_API_USER, p = process.env.TRACCAR_API_PASS;
  return u && p ? 'Basic ' + Buffer.from(u + ':' + p).toString('base64') : adminAuth();
}
async function apiGet(path) {
  const a = apiAuth(); if (!a) throw new Bad('الربط غير مفعّل على الخادم', 503);
  const r = await fetch(base() + path, { headers: { Authorization: a, Accept: 'application/json' } });
  if (r.status === 401 || r.status === 403) throw new Bad('حساب القراءة على الخادم لا يرى هذه المركبات', 503);
  if (!r.ok) throw new Error('Traccar ' + path.split('?')[0] + ' -> ' + r.status);
  return r.json();
}
function span(q, maxDays) {
  const from = new Date(String(q.from ?? '')), to = new Date(String(q.to ?? ''));
  if (isNaN(from) || isNaN(to) || to <= from) throw new Bad('from and to must be ISO times, from before to');
  if (to - from > maxDays * 86400000) throw new Bad(`at most ${maxDays} days`);
  return { from: from.toISOString(), to: to.toISOString() };
}
const deviceIdOf = v => { const x = Number(v); if (!Number.isSafeInteger(x) || x <= 0) throw new Bad('invalid deviceId'); return x; };

/* ------------------------------ the customer API ------------------------------ */
export async function v1(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!base()) return res.status(503).json({ error: 'TRACCAR_URL is not configured' });
  if (!storeReady()) return res.status(503).json({ error: 'store-not-configured' });
  try {
    if (req.method !== 'GET') throw new Bad('Method not allowed', 405);
    const what = String(req.query?.r || '');
    if (!SCOPES.includes(what)) throw new Bad('Not found', 404);
    const key = keyFrom(req), now = Date.now();
    const ctx = await transaction(null, async t => {
      if (!key) { if (await t.hit('apikey-fail:' + ipOf(req), FAIL_WINDOW) > FAILS) throw new Bad('Too many requests', 429); return null; }
      const id = PREFIX + hashKey(key), k = await t.get('config', id), tenant = k ? await t.tenantOf('config', id) : null;
      if (!live(k, now) || tenant == null || k.tenantId !== tenant) {
        if (await t.hit('apikey-fail:' + ipOf(req), FAIL_WINDOW) > FAILS) throw new Bad('Too many requests', 429);
        return null;
      }
      if (await t.hit('apikey:' + k.id.slice(0, 32), 60) > PER_MINUTE) throw new Bad('Too many requests', 429);
      const [co] = await t.tenants(tenant);
      if (!co) return null;
      if (co.status === 'suspended') throw new Bad('Company account suspended', 403);
      const regs = (await t.rows('devices', { tenantId: tenant })).filter(d => d.traccarId);
      const assets = new Map((await t.rows('assets', { tenantId: tenant })).map(a => [a.id, a]));
      return { k, tenant, vehicles: new Map(regs.map(d => [d.traccarId, assets.get(d.assetId) || null])) };
    });
    if (!ctx) { res.setHeader('WWW-Authenticate', 'Bearer'); throw new Bad('Unauthorized', 401); }
    if (!ctx.k.scopes.includes(what)) throw new Bad('This key cannot read ' + what, 403);
    const q = req.query || {}, ids = [...ctx.vehicles.keys()];
    const mine = id => ctx.vehicles.has(id);

    if (what === 'vehicles') {
      // Every vehicle the registry gives the company is listed; one the reading account can't see comes with status unknown.
      const seen = new Map(ids.length ? (await apiGet('/devices')).filter(d => mine(d.id)).map(d => [d.id, d]) : []);
      return res.status(200).json({ vehicles: ids.map(id => { const a = ctx.vehicles.get(id), d = seen.get(id);
        return { id, name: d?.name ?? a?.name ?? null, plate: a?.plate ?? null, category: a?.category ?? d?.category ?? null,
          status: ['online', 'offline'].includes(d?.status) ? d.status : 'unknown', lastUpdate: d?.lastUpdate ?? null }; }) });
    }
    if (what === 'positions') {
      const list = ids.length ? (await apiGet('/positions')).filter(p => mine(p.deviceId)) : [];
      return res.status(200).json({ positions: list.map(p => { const fixed = p.valid !== false && Number.isFinite(p.latitude) && Number.isFinite(p.longitude) && !(p.latitude === 0 && p.longitude === 0);
        const a = p.attributes || {};
        return { deviceId: p.deviceId, time: p.fixTime ?? null, valid: fixed, latitude: fixed ? p.latitude : null, longitude: fixed ? p.longitude : null,
          speedKmh: Number.isFinite(p.speed) ? r1(p.speed * KNOTS) : null, course: Number.isFinite(p.course) ? p.course : null,
          ignition: typeof a.ignition === 'boolean' ? a.ignition : null }; }) });
    }
    if (what === 'trips') {
      const id = deviceIdOf(q.deviceId); if (!mine(id)) throw new Bad('Not found', 404);
      const w = span(q, TRIP_DAYS);
      const list = await apiGet(`/reports/trips?deviceId=${id}&from=${encodeURIComponent(w.from)}&to=${encodeURIComponent(w.to)}`);
      return res.status(200).json({ deviceId: id, ...w, trips: (Array.isArray(list) ? list : []).filter(x => x.deviceId === id).map(x => ({
        start: x.startTime ?? null, end: x.endTime ?? null, distanceKm: Number.isFinite(x.distance) ? r1(x.distance / 1000) : null,
        durationMin: Number.isFinite(x.duration) ? Math.round(x.duration / 60000) : null, maxSpeedKmh: Number.isFinite(x.maxSpeed) ? r1(x.maxSpeed * KNOTS) : null,
        averageSpeedKmh: Number.isFinite(x.averageSpeed) ? r1(x.averageSpeed * KNOTS) : null,
        startLat: x.startLat ?? null, startLon: x.startLon ?? null, endLat: x.endLat ?? null, endLon: x.endLon ?? null })) });
    }
    // alerts
    const w = span(q, EVENT_DAYS), type = q.type ? String(q.type) : null;
    if (type && !/^[A-Za-z]{1,40}$/.test(type)) throw new Bad('invalid type');
    let devs = ids; if (q.deviceId) { const id = deviceIdOf(q.deviceId); if (!mine(id)) throw new Bad('Not found', 404); devs = [id]; }
    const events = devs.length ? await transaction(null, t => t.events({ ...w, devices: devs, within: ctx.tenant, type, limit: MAX_EVENTS })) : [];
    return res.status(200).json({ ...w, truncated: events.length === MAX_EVENTS, alerts: events.map(e => ({ time: e.time, deviceId: e.deviceId, type: e.type,
      alarm: typeof e.data?.alarm === 'string' ? e.data.alarm.slice(0, 60) : null, latitude: e.latitude ?? null, longitude: e.longitude ?? null, speedKmh: e.speedKmh ?? null })) });
  } catch (e) { return fail(res, e, 'v1'); }
}

/* ------------------------------ key management ------------------------------ */
async function staff(req) {
  const me = await traccarRead(req, '/session');
  if (!me?.id) throw new Bad('Unauthorized', 401);
  const co = me.administrator ? null : await transaction(me.id, t => t.membership(me.id));
  const why = blockedBy(co); if (why) throw new Bad(why, 403);
  return { me, role: roleOf(me, co), own: co?.tenantId ?? null };
}
const companyKeys = (t, own) => t.all('config', { tenant: own, owners: [] }).then(l => l.filter(k => String(k.id).startsWith(PREFIX)));

export async function keys(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!base()) return res.status(503).json({ error: 'TRACCAR_URL is not configured' });
  if (!storeReady()) return res.status(503).json({ error: 'store-not-configured' });
  try {
    const b = req.method === 'POST' ? await readBody(req) : {};
    const { me, role, own } = await staff(req);
    if (req.method === 'GET') {
      if (own == null) return res.status(200).json({ keys: [], canCreate: false, scopes: SCOPES, days: DAYS });
      const list = await transaction(me.id, t => companyKeys(t, own));
      return res.status(200).json({ canCreate: role === 'tenant_admin', scopes: SCOPES, days: DAYS,
        keys: list.sort((a, c) => String(c.createdAt).localeCompare(String(a.createdAt))).map(k => ({ ...pub(k), active: live(k) })) });
    }
    if (req.method !== 'POST') throw new Bad('Method not allowed', 405);
    if (me.administrator || own == null) throw new Bad('مفاتيح الربط تُنشأ من حساب الشركة', 403);
    if (role !== 'tenant_admin') throw new Bad('مدير الشركة فقط يُنشئ مفاتيح الربط ويلغيها', 403);
    if (b?.op === 'create') {
      const v = cleanRequest(b), key = newKey(), id = PREFIX + hashKey(key), now = Date.now();
      const k = { id, name: v.name, scopes: v.scopes, hint: key.slice(0, 8) + '…', tenantId: own, createdBy: me.id,
        createdAt: new Date(now).toISOString(), expiresAt: new Date(now + v.days * 86400000).toISOString(), revokedAt: null };
      await transaction(me.id, async t => {
        if ((await companyKeys(t, own)).filter(x => live(x, now)).length >= MAX_LIVE) throw new Bad('عدد المفاتيح السارية وصل للحد الأقصى، ألغِ بعضها', 409);
        await t.set('config', id, k, { tenant: own });
      });
      return res.status(200).json({ ok: true, key, info: { ...pub(k), active: true } });
    }
    if (b?.op === 'revoke') {
      const short = typeof b.id === 'string' && /^[0-9a-f]{12}$/.test(b.id.replace(PREFIX, '')) ? b.id.replace(PREFIX, '') : null;
      if (!short) throw new Bad('invalid id');
      const out = await transaction(me.id, async t => {
        const prev = (await companyKeys(t, own)).find(k => k.id.slice(PREFIX.length, PREFIX.length + 12) === short);
        if (!prev || await t.tenantOf('config', prev.id) !== own) throw new Bad('غير موجود', 404);
        if (prev.revokedAt) return prev;
        const r = { ...prev, revokedAt: new Date().toISOString(), revokedBy: me.id };
        await t.set('config', prev.id, r, { tenant: own }, prev);
        return r;
      });
      return res.status(200).json({ ok: true, info: pub(out) });
    }
    throw new Bad('unknown op');
  } catch (e) { return fail(res, e instanceof KeyError ? new Bad(e.message) : e, 'keys'); }
}
