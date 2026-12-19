// Secure proxy: browser -> /api/traccar?p=/devices -> Traccar server.
// Login keeps the Traccar session in an HttpOnly cookie (never readable by page scripts).
import { base } from './_lib.js';

const ALLOWED = ['/session', '/server', '/devices', '/positions', '/reports', '/events', '/geofences',
  '/notifications', '/maintenance', '/users', '/permissions', '/groups', '/drivers', '/commands',
  '/attributes', '/statistics', '/calendars'];

function getCookie(req, name) {
  const m = (req.headers.cookie || '').match(new RegExp('(?:^|; )' + name + '=([^;]+)'));
  return m ? decodeURIComponent(m[1]) : '';
}

export default async function handler(req, res) {
  const B = base();
  if (!B) return res.status(503).json({ error: 'TRACCAR_URL is not configured on Vercel' });

  const p = String(req.query.p || '');
  if (!ALLOWED.some(a => p === a || p.startsWith(a + '/') || p.startsWith(a + '?'))) {
    return res.status(400).json({ error: 'path not allowed' });
  }
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(req.query)) {
    if (k === 'p') continue;
    (Array.isArray(v) ? v : [v]).forEach(x => qs.append(k, x));
  }
  const url = B + p + (qs.toString() ? '?' + qs : '');
  const headers = { Accept: req.headers.accept || 'application/json' };
  const sid = getCookie(req, 'bsr_sid');
  if (sid) headers.Cookie = 'JSESSIONID=' + sid;

  let body;
  if (!['GET', 'HEAD'].includes(req.method)) {
    if (p === '/session' && req.method === 'POST') {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams({ email: req.body?.email || '', password: req.body?.password || '' }).toString();
    } else if (req.body !== undefined && req.body !== '') {
      headers['Content-Type'] = 'application/json';
      body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    }
  }

  let r;
  try { r = await fetch(url, { method: req.method, headers, body }); }
  catch (e) { return res.status(502).json({ error: 'Traccar server unreachable' }); }

  if (p === '/session' && req.method === 'POST' && r.ok) {
    const raw = (r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get('set-cookie') || '']).join(';');
    const m = raw.match(/JSESSIONID=([^;]+)/);
    if (m) res.setHeader('Set-Cookie', `bsr_sid=${m[1]}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`);
  }
  if (p === '/session' && req.method === 'DELETE') {
    res.setHeader('Set-Cookie', 'bsr_sid=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0');
  }

  res.status(r.status);
  const ct = r.headers.get('content-type'); if (ct) res.setHeader('Content-Type', ct);
  const cd = r.headers.get('content-disposition'); if (cd) res.setHeader('Content-Disposition', cd);
  res.setHeader('Cache-Control', 'no-store');
  res.send(Buffer.from(await r.arrayBuffer()));
}
