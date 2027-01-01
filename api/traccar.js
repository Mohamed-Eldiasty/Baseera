// Secure proxy: browser -> /api/traccar?p=/devices -> Traccar server.
// Login keeps the Traccar session in an HttpOnly cookie (never readable by page scripts).
import { createHash } from 'node:crypto';
import { base, sessionHeaders } from './_lib.js';
import { storeReady, transaction } from './_store.js';
import { roleOf, canChangeTraccar, blockedBy } from './_roles.js';
import { SEES } from './_view-drivers.js';
import { DRIVER_ATTRIBUTES } from './_tracking.js';

const ALLOWED = ['/session', '/server', '/devices', '/positions', '/reports', '/events', '/geofences',
  '/notifications', '/maintenance', '/users', '/permissions', '/groups', '/drivers', '/commands',
  '/attributes', '/statistics', '/calendars'];

const SECURE = process.env.BASEERA_LOCAL ? '' : ' Secure;'; // local server runs on http://localhost
// How long the browser keeps a sign-in. SESSION_DAYS on Vercel changes it (1 to 30).
const SESSION_SECONDS = Math.round(Math.min(30, Math.max(1, Number(process.env.SESSION_DAYS) || 7)) * 86400);
// Sign-in attempts allowed per visitor address in SIGNIN_WINDOW seconds (needs the shared store; without it there is no limit).
const SIGNIN_LIMIT = 20, SIGNIN_WINDOW = 900;
const visitor = req => 'signin:' + createHash('sha256').update('baseera|' + String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || 'local').split(',')[0].trim().slice(0, 60)).digest('hex').slice(0, 32);
// Attempts allowed on one account in the same window, from any number of addresses (review finding 18).
// Someone who knows the email can hold that account's sign-in for 15 minutes; that is the price of stopping guessing from many addresses.
const ACCOUNT_LIMIT = 10;
const account = email => 'signin-acct:' + createHash('sha256').update('baseera|' + String(email || '').trim().toLowerCase().slice(0, 200)).digest('hex').slice(0, 32);
// true when this visitor may try to sign in again, and this account may be tried again. If the store fails, signing in still works.
async function signinAllowed(req, email) {
  if (!storeReady()) return true;
  try {
    return await transaction(null, async t => {
      const byVisitor = await t.hit(visitor(req), SIGNIN_WINDOW), byAccount = email ? await t.hit(account(email), SIGNIN_WINDOW) : 0;
      return byVisitor <= SIGNIN_LIMIT && byAccount <= ACCOUNT_LIMIT;
    });
  } catch (e) { console.error('sign-in limit not checked:', e.message); return true; }
}

const parse = s => { try { return JSON.parse(s); } catch { return null; } };
// The signed-in Traccar user, undefined if there is none, null if Traccar cannot be reached
async function whoIs(B, req) {
  try { const r = await fetch(B + '/session', { headers: sessionHeaders(req), signal: AbortSignal.timeout(10000) }); return r.ok ? await r.json() : undefined; }
  catch { return null; }
}

// Traccar's permission fields (Permission.java: the owner and the owned object of a link)
// Review finding 117: a trip, a position or an event can carry the driver's card number (driverUniqueId) and, when the
// driver is set up in Traccar itself, the driver's name. Only the roles that see drivers on the drivers screen (SEES in
// api/_view-drivers.js, the one list for both) get them from here; for any other role they are taken out of the answer.
const DRIVER_PATHS = ['/reports', '/positions', '/events'];
// finding 120: also the raw elements a card number arrives in (the one list, api/_tracking.js)
const DRIVER_KEYS = DRIVER_ATTRIBUTES;
const carriesDrivers = p => DRIVER_PATHS.some(a => p === a || p.startsWith(a + '/'));
function dropDrivers(v) {
  if (Array.isArray(v)) return v.map(dropDrivers);
  if (!v || typeof v !== 'object') return v;
  const out = {};
  for (const [k, x] of Object.entries(v)) if (!DRIVER_KEYS.includes(k)) out[k] = k === 'attributes' || Array.isArray(x) ? dropDrivers(x) : x;
  return out;
}

const LINK_FIELDS = ['userId', 'deviceId', 'groupId', 'geofenceId', 'notificationId', 'calendarId', 'attributeId', 'driverId',
  'managedUserId', 'commandId', 'maintenanceId', 'orderId', 'reportId'];

export default async function handler(req, res) {
  const B = base();
  if (!B) return res.status(503).json({ error: 'The tracking server is not configured' });

  const p = String(req.query.p || '');
  // Plain segments only: no "..", "%2e", "?", "\\" or "//", so the path can never climb out of the allowed list
  if (!/^(\/[A-Za-z0-9_-]+)+$/.test(p) || !ALLOWED.some(a => p === a || p.startsWith(a + '/'))) {
    return res.status(400).json({ error: 'path not allowed' });
  }
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(req.query)) {
    if (k === 'p') continue;
    (Array.isArray(v) ? v : [v]).forEach(x => qs.append(k, x));
  }
  // A suspended company reads nothing through here either (positions, reports, events), as in the other routes.
  // If the store cannot be reached the read goes through: suspension is a business hold, and Traccar still limits what each user sees.
  let hideDrivers = false;
  if (['GET', 'HEAD'].includes(req.method) && p !== '/session' && p !== '/server' && (storeReady() || carriesDrivers(p) || p.startsWith('/drivers'))) {
    const me = await whoIs(B, req);
    if (me === null) return res.status(502).json({ error: 'Tracking server unreachable' });
    if (!me) return res.status(401).json({ error: 'Unauthorized' });
    if (!me.administrator) {
      let co = null, known = !storeReady();
      if (storeReady()) {
        try { co = await transaction(me.id, t => t.membership(me.id)); known = true; }
        catch (e) { console.error('suspension not checked:', e.message); }
        const why = blockedBy(co);
        if (why) return res.status(403).json({ error: why });
      }
      // finding 117: when the role cannot be read, drivers stay hidden
      hideDrivers = !known || !SEES.includes(roleOf(me, co));
      if (hideDrivers && (p === '/drivers' || p.startsWith('/drivers/')))
        return res.status(403).json({ error: 'أسماء السائقين ودرجاتهم يراها مدير حساب الشركة ومدير الأسطول ومنسق التشغيل فقط' });
    }
  }
  // Baseera runs the accounts and vehicles; customers can only change their own areas, alerts and maintenance plans.
  if (!['GET', 'HEAD'].includes(req.method) && p !== '/session') {
    const me = await whoIs(B, req);
    if (me === null) return res.status(502).json({ error: 'Tracking server unreachable' });
    if (!me) return res.status(401).json({ error: 'Unauthorized' });
    if (!me.administrator) {
      let co = null; // company role, when companies are set up
      if (storeReady()) {
        try { co = await transaction(me.id, t => t.membership(me.id)); }
        catch (e) { console.error('role not checked:', e.message); return res.status(503).json({ error: 'تعذّر التحقق من الصلاحية، حاول لاحقًا' }); }
      }
      const body = typeof req.body === 'string' ? parse(req.body) : req.body;
      const list = Array.isArray(body) ? body : [body];
      // Links (one or in bulk) may connect the user's own vehicles to areas, alerts and maintenance plans, never to other users
      const link = p === '/permissions' || p.startsWith('/permissions/');
      const allowed = co?.status !== 'suspended' && canChangeTraccar(roleOf(me, co), p)
        && (!link || list.every(x => x && typeof x === 'object' && !('userId' in x) && !('managedUserId' in x)));
      if (!allowed) return res.status(403).json({ error: 'غير مصرّح — تواصل مع إدارة Track Station' });
    }
  }
  // Review finding 96: Traccar (6.13 on) takes a link's field names in any case, so "UserId" would pass the guards below.
  // A link may carry only Traccar's own field names, exactly as spelt.
  if ((p === '/permissions' || p.startsWith('/permissions/')) && req.method !== 'GET') {
    const body = typeof req.body === 'string' ? parse(req.body) : req.body;
    const list = Array.isArray(body) ? body : [body];
    if (list.some(x => x && typeof x === 'object' && Object.keys(x).some(k => !LINK_FIELDS.includes(k))))
      return res.status(400).json({ error: 'حقل غير معروف في طلب الربط' });
  }
  // Review finding 74: staff may not link a device that the registry gives to a company to someone outside that company.
  // The registry move archives the old record and starts a new one; a plain link would show the new customer the old trips.
  // Review finding 93: the same guard for /permissions/bulk, and for ids sent as text ("3"), which Traccar also accepts.
  if (req.method === 'POST' && (p === '/permissions' || p === '/permissions/bulk') && storeReady()) {
    const body = typeof req.body === 'string' ? parse(req.body) : req.body;
    const items = (Array.isArray(body) ? body : [body]).filter(x => x && typeof x === 'object' && 'userId' in x && 'deviceId' in x);
    const asId = v => typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d{1,15}\s*$/.test(v) ? Number(v) : NaN;
    if (items.some(x => !Number.isSafeInteger(asId(x.userId)) || !Number.isSafeInteger(asId(x.deviceId))))
      return res.status(400).json({ error: 'invalid userId or deviceId' });
    const pairs = items.map(x => ({ userId: asId(x.userId), deviceId: asId(x.deviceId) }));
    if (pairs.length) {
      let clash;
      try {
        clash = await transaction(null, async t => {
          for (const x of pairs) {
            const reg = (await t.rows('devices', { traccarId: x.deviceId })).find(d => d.tenantId != null);
            if (reg && ((await t.membership(x.userId))?.tenantId ?? null) !== reg.tenantId) return true;
          }
          return false;
        });
      } catch (e) { console.error('registry not checked:', e.message); return res.status(503).json({ error: 'تعذّر التحقق من سجل الأجهزة، حاول لاحقًا' }); }
      if (clash) return res.status(409).json({ error: 'هذا الجهاز مسجل لشركة في سجل الأجهزة. انقله من سجل الأجهزة: يؤرشف سجله القديم ويبدأ سجلًا جديدًا للشركة الجديدة.' });
    }
  }
  const url = B + p + (qs.toString() ? '?' + qs : '');
  const headers = { ...sessionHeaders(req), Accept: req.headers.accept || 'application/json' };

  let body;
  if (!['GET', 'HEAD'].includes(req.method)) {
    if (p === '/session' && req.method === 'POST') {
      if (!await signinAllowed(req, req.body?.email)) { res.setHeader('Retry-After', String(SIGNIN_WINDOW)); return res.status(429).json({ error: 'محاولات دخول كثيرة. حاول بعد ربع ساعة' }); }
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams({ email: req.body?.email || '', password: req.body?.password || '' }).toString();
    } else if (req.body !== undefined && req.body !== '') {
      headers['Content-Type'] = 'application/json';
      body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    }
  }

  let r;
  try { r = await fetch(url, { method: req.method, headers, body }); }
  catch (e) { return res.status(502).json({ error: 'Tracking server unreachable' }); }

  if (p === '/session' && req.method === 'POST' && r.ok) {
    const raw = (r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get('set-cookie') || '']).join(';');
    const m = raw.match(/JSESSIONID=([^;]+)/);
    if (m) res.setHeader('Set-Cookie', `bsr_sid=${m[1]}; Path=/; HttpOnly;${SECURE} SameSite=Lax; Max-Age=${SESSION_SECONDS}`);
  }
  if (p === '/session' && req.method === 'DELETE') {
    res.setHeader('Set-Cookie', `bsr_sid=; Path=/; HttpOnly;${SECURE} SameSite=Lax; Max-Age=0`);
  }

  if (!r.ok) { // Traccar answers errors with internal Java details: keep them in the server log
    const why = (await r.text().catch(() => '')).split('\n')[0].slice(0, 300);
    const denied = /SecurityException/.test(why), dup = /unique|duplicate/i.test(why);
    if (r.status !== 401 && r.status !== 404) console.error('traccar', req.method, p, r.status, why);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(denied ? 403 : r.status).json({ error: r.status === 401 ? 'Unauthorized' : denied ? 'غير مصرّح' : dup ? 'القيمة مسجّلة مسبقًا (البريد أو IMEI)' : 'رفض خادم التتبع الطلب (' + r.status + ')' });
  }
  if (hideDrivers && carriesDrivers(p)) { // finding 117
    res.setHeader('Cache-Control', 'no-store');
    if (!/json/i.test(r.headers.get('content-type') || '')) return res.status(403).json({ error: 'غير مصرّح' });
    const text = await r.text();
    let data; try { data = JSON.parse(text); } catch { return res.status(502).json({ error: 'Invalid tracking server response' }); }
    return res.status(r.status).json(dropDrivers(data));
  }
  res.status(r.status);
  const ct = r.headers.get('content-type'); if (ct) res.setHeader('Content-Type', ct);
  const cd = r.headers.get('content-disposition'); if (cd) res.setHeader('Content-Disposition', cd);
  res.setHeader('Cache-Control', 'no-store');
  res.send(Buffer.from(await r.arrayBuffer()));
}
