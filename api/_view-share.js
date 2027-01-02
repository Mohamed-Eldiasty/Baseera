// Tracking links (item 5 of the comparison workbook): one vehicle, for 1 hour, 1 day or 3 days, shown to anyone with the link.
//   POST {op:'create', deviceId, hours: 1|24|72}  [company admin]  -> { token, id, expiresAt }  the token is shown this once only
//   GET                                             [company staff]  -> the company's links, without tokens
//   POST {op:'revoke', id}                          [company admin]  -> the link stops at once (audited, as every change)
//   POST {op:'view', t}                             [anyone]         -> { lat, lon, fixTime, lastUpdate, expiresAt } and nothing else
// The token is 32 random bytes. Only its SHA-256 is stored (as the record id), so a database copy opens no link, and it travels
// in the page's #fragment and a POST body, never in a URL the server or Vercel logs. The vehicle's place is read on the server
// with a read-only Traccar user (TRACCAR_SHARE_USER / PASS); without it no link is made or opened (review finding 97). A link
// dies when it expires, when it is revoked, when the vehicle leaves the company in the device registry, and while the company
// is suspended (finding 99); also when its maker leaves the company or the vehicle is set out of service (finding 115). Stored in business_records as 'shares' (db/migrations/011_shares.sql).
import { createHash, randomBytes } from 'node:crypto';
import { base, readBody, readerAuth } from './_lib.js';
import { storeReady, transaction } from './_store.js';
import { Bad, fail, traccarRead } from './_auth.js';
import { blockedBy, roleOf } from './_roles.js';

export const HOURS = [1, 24, 72];
// Limits (decided Dec 29, see fixes.md): one open page asks once a minute, 15 times in 15 minutes. VIEW_LIMIT counts one
// visitor's asks for one link, so people behind the same mobile network address no longer share one count across different
// links. MISS_LIMIT counts one visitor's asks for links that are wrong, revoked or over; past it the visitor is turned away
// before any lookup, so trying keys costs one read.
const VIEW_LIMIT = 120, MISS_LIMIT = 60, VIEW_WINDOW = 900, MAX_LIVE = 200;
export const hashOf = token => createHash('sha256').update('baseera-share|' + token).digest('hex');
const ipHash = req => createHash('sha256').update('baseera|' + String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || 'local').split(',')[0].trim().slice(0, 60)).digest('hex').slice(0, 32);
const viewKey = (req, id) => 'share-view:' + ipHash(req) + ':' + id.slice(0, 16), missKey = req => 'share-miss:' + ipHash(req);
const TOO_MANY = 'محاولات كثيرة، حاول بعد قليل';
const live = (s, now) => !s.revokedAt && Date.parse(s.expiresAt) > now;
const pub = s => ({ id: s.id, deviceId: s.deviceId, vehicle: s.vehicle, hours: s.hours, createdAt: s.createdAt, expiresAt: s.expiresAt, revokedAt: s.revokedAt ?? null, createdBy: s.createdBy });

async function view(req, res, b) {
  const t = typeof b.t === 'string' && /^[A-Za-z0-9_-]{43}$/.test(b.t) ? b.t : null;
  const gone = () => res.status(404).json({ error: 'الرابط غير صالح أو انتهت مدته' });
  if (!t) {
    const over = await transaction(null, async x => (await x.peek(missKey(req))) >= MISS_LIMIT || (await x.hit(missKey(req), VIEW_WINDOW), false));
    return over ? res.status(429).json({ error: TOO_MANY }) : gone();
  }
  const now = Date.now();
  const id = hashOf(t);
  const s = await transaction(null, async x => {
    if (await x.peek(missKey(req)) >= MISS_LIMIT) throw new Bad(TOO_MANY, 429);
    if (await x.hit(viewKey(req, id), VIEW_WINDOW) > VIEW_LIMIT) throw new Bad(TOO_MANY, 429);
    const s = await x.get('shares', id);
    if (!s || !live(s, now)) return null;
    // the vehicle must still be the company's in the registry, and the company must not be suspended (finding 99)
    const reg = (await x.rows('devices', { traccarId: s.deviceId })).find(d => d.tenantId != null);
    if (reg?.tenantId !== s.tenantId) return null;
    // Finding 115 (#60): the link also dies when the admin who made it leaves the company, or the vehicle is set out of service
    const m = await x.membership(s.createdBy);
    if (!m || m.former || m.tenantId !== s.tenantId) return null;
    if (reg.assetId && (await x.rows('assets', { tenantId: s.tenantId })).find(a => a.id === reg.assetId)?.status === 'inactive') return null;
    const [co] = await x.tenants(s.tenantId);
    return co && co.status !== 'suspended' ? s : null;
  });
  if (!s) { await transaction(null, x => x.hit(missKey(req), VIEW_WINDOW)); return gone(); }
  if (!shareAuth()) throw new Bad(NOT_SET, 503);
  let p, d;
  try {
    // Finding 98: Traccar leaves out, with no error, a vehicle the reading user is not linked to. Say so, never show an empty place.
    [d] = await shareGet('/devices?id=' + s.deviceId);
    if (!d || d.id !== s.deviceId) throw new Bad(NOT_LINKED, 503);
    [p] = await shareGet('/positions?deviceId=' + s.deviceId);
  } catch (e) { if (e instanceof Bad) throw e; console.error('share position:', e.message.split(' -> ')[1] || 'error'); throw new Bad('تعذّر قراءة موقع المركبة الآن', 502); }
  const fixed = p && p.valid !== false && Number.isFinite(p.latitude) && Number.isFinite(p.longitude) && !(p.latitude === 0 && p.longitude === 0);
  // Finding 112: the time of the place itself goes with it, so an old place is never shown as "now".
  return res.status(200).json({ lat: fixed ? p.latitude : null, lon: fixed ? p.longitude : null, fixTime: fixed ? p.fixTime ?? null : null,
    lastUpdate: d?.lastUpdate ?? p?.serverTime ?? null, expiresAt: s.expiresAt });
}

// The Traccar account that reads a shared vehicle's place, server-side only: a read-only Traccar user linked to the company
// vehicles that may be shared (TRACCAR_SHARE_USER / TRACCAR_SHARE_PASS). Without both, links are off (finding 97).
const NOT_SET = 'روابط التتبع غير مفعّلة: حساب القراءة غير مُعدّ على الخادم';
const NOT_LINKED = 'حساب القراءة على الخادم غير مربوط بهذه المركبة في خادم التتبع';
export const shareAuth = () => readerAuth('TRACCAR_SHARE_USER', 'TRACCAR_SHARE_PASS');
async function shareGet(path) {
  const a = shareAuth(); if (!a) throw new Bad(NOT_SET, 503);
  const r = await fetch(base() + path, { headers: { Authorization: a, Accept: 'application/json' } });
  if (r.status === 401) throw new Bad('حساب القراءة على الخادم مرفوض من خادم التتبع (راجع اسمه وكلمة السر)', 503);
  if (r.status === 403) throw new Bad(NOT_LINKED, 503);
  if (!r.ok) throw new Error('Tracking server ' + path + ' -> ' + r.status);
  return r.json();
}

async function staff(req) {
  const me = await traccarRead(req, '/session');
  if (!me?.id) throw new Bad('Unauthorized', 401);
  const co = me.administrator ? null : await transaction(me.id, t => t.membership(me.id));
  const why = blockedBy(co); if (why) throw new Bad(why, 403);
  return { me, role: roleOf(me, co), own: co?.tenantId ?? null };
}
const adminOnly = ({ me, role, own }) => {
  if (me.administrator || own == null) throw new Bad('روابط التتبع تُنشأ من حساب الشركة', 403);
  if (role !== 'tenant_admin') throw new Bad('مدير الشركة فقط يُنشئ روابط التتبع ويلغيها', 403);
};

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!base()) return res.status(503).json({ error: 'The tracking server is not configured' });
  if (!storeReady()) return res.status(503).json({ error: 'store-not-configured' });
  try {
    const b = req.method === 'POST' ? await readBody(req) : {};
    if (req.method === 'POST' && b?.op === 'view') return await view(req, res, b);
    const w = await staff(req), { me, own } = w;
    if (req.method === 'GET') {
      if (own == null && !me.administrator) return res.status(200).json({ links: [], canCreate: false });
      const [list, members] = await transaction(me.id, async t => [await t.all('shares', me.administrator ? undefined : { tenant: own, owners: [] }),
        me.administrator ? null : (await t.membership(me.id))?.members || []]);
      return res.status(200).json({ canCreate: !me.administrator && w.role === 'tenant_admin', ready: !!shareAuth(), hours: HOURS,
        links: list.sort((a, c) => String(c.createdAt).localeCompare(String(a.createdAt))).slice(0, 500).map(s => { const left = !!members && !members.includes(s.createdBy);
          return { ...pub(s), active: live(s, Date.now()) && !left, ...(left ? { makerLeft: true } : {}) }; }) });
    }
    if (req.method !== 'POST') throw new Bad('Method not allowed', 405);
    adminOnly(w);
    if (b?.op === 'create') {
      const deviceId = Number(b.deviceId), hours = Number(b.hours);
      if (!Number.isSafeInteger(deviceId) || deviceId <= 0) throw new Bad('invalid deviceId');
      if (!HOURS.includes(hours)) throw new Bad('المدة ساعة أو يوم أو 3 أيام');
      if (!shareAuth()) throw new Bad(NOT_SET, 503);
      const dev = (await traccarRead(req, '/devices')).find(d => d.id === deviceId);
      if (!dev) throw new Bad('المركبة غير موجودة في حسابك', 404);
      // Finding 98: the reading user must see this vehicle now, or the link would only ever say it can't refresh.
      const seen = await shareGet('/devices?id=' + deviceId).catch(e => { if (e instanceof Bad) throw e; throw new Bad('تعذّر التحقق من حساب القراءة الآن', 502); });
      if (!Array.isArray(seen) || !seen.some(d => d.id === deviceId)) throw new Bad(NOT_LINKED + '، اربطه بها أولًا', 409);
      const token = randomBytes(32).toString('base64url'), id = hashOf(token), now = Date.now();
      const s = { id, deviceId, vehicle: String(dev.name || '').slice(0, 120), hours, tenantId: own, createdBy: me.id,
        createdAt: new Date(now).toISOString(), expiresAt: new Date(now + hours * 3600000).toISOString(), revokedAt: null, date: new Date(now).toISOString() };
      await transaction(me.id, async t => {
        await t.lock('shares:' + own); // finding 100: two creates at once count one after the other
        const reg = (await t.rows('devices', { traccarId: deviceId })).find(d => d.tenantId != null);
        if (reg?.tenantId !== own) throw new Bad('هذه المركبة ليست مسجلة لشركتك في سجل الأجهزة', 409);
        const mine = await t.all('shares', { tenant: own, owners: [] });
        if (mine.filter(x => live(x, now)).length >= MAX_LIVE) throw new Bad('عدد الروابط السارية وصل للحد الأقصى، ألغِ بعضها', 409);
        await t.set('shares', id, s, { device: deviceId, tenant: own });
      }).catch(e => { if (e.code === '23514') throw new Bad('جدول الروابط غير منشأ (شغّل db/migrations 011)', 502); throw e; });
      return res.status(200).json({ ok: true, token, link: { ...pub(s), active: true } });
    }
    if (b?.op === 'revoke') {
      const id = typeof b.id === 'string' && /^[0-9a-f]{64}$/.test(b.id) ? b.id : null;
      if (!id) throw new Bad('invalid id');
      const out = await transaction(me.id, async t => {
        const prev = await t.get('shares', id);
        if (!prev || await t.tenantOf('shares', id) !== own) throw new Bad('غير موجود', 404);
        if (prev.revokedAt) return prev;
        const r = { ...prev, revokedAt: new Date().toISOString(), revokedBy: me.id };
        await t.set('shares', id, r, { device: prev.deviceId, tenant: own }, prev);
        return r;
      });
      return res.status(200).json({ ok: true, link: pub(out) });
    }
    throw new Bad('unknown op');
  } catch (e) { return fail(res, e, 'share'); }
}
