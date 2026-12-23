// Who is calling: the Traccar user behind the HttpOnly session cookie. Shared by the company and audit routes.
import { base, sessionHeaders } from './_lib.js';

export class Bad extends Error { constructor(msg, code = 400) { super(msg); this.code = code; } }

export async function traccarGet(req, path) {
  const r = await fetch(base() + path, { headers: sessionHeaders(req), signal: AbortSignal.timeout(10000) });
  if ([400, 401, 404].includes(r.status)) throw new Bad('Unauthorized', 401);
  if (!r.ok) throw new Error('Traccar ' + r.status);
  return r.json();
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
