// Who is calling: the Traccar user behind the HttpOnly session cookie. Shared by the company and audit routes.
import { base, sessionHeaders } from './_lib.js';

export class Bad extends Error { constructor(msg, code = 400) { super(msg); this.code = code; } }

export async function traccarGet(req, path) {
  const r = await fetch(base() + path, { headers: sessionHeaders(req), signal: AbortSignal.timeout(10000) });
  if ([400, 401, 404].includes(r.status)) throw new Bad('Unauthorized', 401);
  if (!r.ok) throw new Error('Tracking server ' + r.status);
  return r.json();
}
// Seconds to wait for Traccar (TRACKING_TIMEOUT_SECONDS, 1 to 60, default 15).
const timeout = () => Math.min(60, Math.max(1, Number(process.env.TRACKING_TIMEOUT_SECONDS) || 15)) * 1000;

// Traccar call with clear errors: 401 when the session is gone, 504 when it is slow, 502 when it is down.
export async function traccarRead(req, path) {
  let r;
  try { r = await fetch(base() + path, { headers: sessionHeaders(req), signal: AbortSignal.timeout(timeout()) }); }
  catch (e) {
    if (e.name === 'TimeoutError') throw new Bad('خادم التتبع لا يرد الآن، حاول بعد قليل', 504);
    throw new Bad('تعذّر الوصول إلى خادم التتبع', 502);
  }
  if ([400, 401, 404].includes(r.status)) throw new Bad('Unauthorized', 401);
  if (r.status === 403) throw new Bad('غير مصرّح', 403);
  if (!r.ok) { console.error('Traccar', path.split('?')[0], r.status); throw new Bad('خادم التتبع رجّع خطأ', 502); }
  try { return await r.json(); } catch { throw new Bad('ردّ غير مفهوم من خادم التتبع', 502); }
}

// Traccar change (POST or PUT with a JSON body), same errors as traccarRead. Used only with an administrator's session.
export async function traccarSend(req, method, path, body) {
  let r;
  try { r = await fetch(base() + path, { method, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout()),
    headers: { ...sessionHeaders(req), 'Content-Type': 'application/json', Accept: 'application/json' } }); }
  catch (e) {
    if (e.name === 'TimeoutError') throw new Bad('خادم التتبع لا يرد الآن، حاول بعد قليل', 504);
    throw new Bad('تعذّر الوصول إلى خادم التتبع', 502);
  }
  if (r.status === 401) throw new Bad('Unauthorized', 401);
  if (!r.ok) {
    console.error('Traccar', method, path.split('?')[0], r.status, (await r.text().catch(() => '')).split('\n')[0].slice(0, 200));
    throw new Bad('خادم التتبع رفض التعديل (' + r.status + ')', 502);
  }
  try { return await r.json(); } catch { throw new Bad('ردّ غير مفهوم من خادم التتبع', 502); }
}

export async function whoAmI(req) {
  if (!sessionHeaders(req).Cookie) throw new Bad('Unauthorized', 401);
  const me = await traccarGet(req, '/session');
  if (!me?.id) throw new Bad('Unauthorized', 401);
  return me;
}
// Sends Bad errors as they are; anything else is logged and hidden from the browser.
export function fail(res, e, where) {
  if (e instanceof Bad) return res.status(e.code).json({ error: e.message });
  console.error(where + ':', e.code || '', e.message);
  if (e.code === '42P01' || e.code === '42703') return res.status(502).json({ error: 'جداول قاعدة البيانات غير محدثة (شغّل db/migrations)' });
  if (e.code === '23505') return res.status(409).json({ error: 'الاسم مسجّل مسبقًا' });
  return res.status(502).json({ error: 'تعذّر الوصول إلى قاعدة البيانات' });
}
