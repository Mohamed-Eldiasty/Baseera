// Shared helpers for Baseera API routes (files starting with _ are not exposed as routes on Vercel)
import { timingSafeEqual, createHash } from 'node:crypto';

const digest = s => createHash('sha256').update(String(s ?? '')).digest();
export const sameSecret = (a, b) => !!b && timingSafeEqual(digest(a), digest(b));

export function getCookie(req, name) {
  const m = (req.headers.cookie || '').match(new RegExp('(?:^|; )' + name + '=([^;]+)'));
  try { return m ? decodeURIComponent(m[1]) : ''; } catch { return ''; }
}
// Headers that identify the signed-in user to Traccar
export function sessionHeaders(req) {
  const sid = getCookie(req, 'bsr_sid');
  return { Accept: 'application/json', ...(/^[\w.\-]+$/.test(sid) ? { Cookie: 'JSESSIONID=' + sid } : {}) };
}

export function base() {
  const u = (process.env.TRACCAR_URL || '').replace(/\/+$/, '');
  return u ? u + '/api' : '';
}
// Review finding 97. The Basic header of a read-only Traccar account kept in Vercel (the tracking link's and the customer API's),
// or null when its user or its password is missing. There is no fallback to the administrator account: what is open to people
// outside the platform must not read with the account that sees and changes everything.
export function readerAuth(userVar, passVar) {
  const u = String(process.env[userVar] || '').trim(), p = String(process.env[passVar] || '');
  return u && p ? 'Basic ' + Buffer.from(u + ':' + p).toString('base64') : null;
}

export function adminAuth() {
  const u = process.env.TRACCAR_ADMIN_USER, p = process.env.TRACCAR_ADMIN_PASS;
  return u && p ? 'Basic ' + Buffer.from(u + ':' + p).toString('base64') : '';
}
export async function adminGet(path) {
  const r = await fetch(base() + path, { headers: { Authorization: adminAuth(), Accept: 'application/json' } });
  if (!r.ok) throw new Error('Tracking server ' + path + ' -> ' + r.status);
  return r.json();
}
export async function readBody(req) {
  if (req.body !== undefined) return typeof req.body === 'string' ? safeJson(req.body) : req.body;
  const chunks = []; for await (const c of req) chunks.push(c);
  return safeJson(Buffer.concat(chunks).toString('utf8'));
}
function safeJson(s) { try { return JSON.parse(s || '{}'); } catch { return {}; } }

export async function sendWhatsApp(to, text) {
  const token = process.env.WA_TOKEN, phoneId = process.env.WA_PHONE_ID;
  if (!token || !phoneId || !to) return false;
  const v = process.env.WA_API_VERSION || 'v20.0';
  const tpl = process.env.WA_TEMPLATE; // approved template with one body variable {{1}}
  const body = tpl
    ? { messaging_product: 'whatsapp', to, type: 'template',
        template: { name: tpl, language: { code: process.env.WA_TEMPLATE_LANG || 'ar' },
          components: [{ type: 'body', parameters: [{ type: 'text', text: text.slice(0, 1000) }] }] } }
    : { messaging_product: 'whatsapp', to, type: 'text', text: { body: text } };
  const r = await fetch(`https://graph.facebook.com/${v}/${phoneId}/messages`, {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body) });
  return r.ok;
}
export async function sendTelegram(text) {
  const t = process.env.TG_BOT_TOKEN, chat = process.env.TG_CHAT_ID;
  if (!t || !chat) return false;
  const r = await fetch(`https://api.telegram.org/bot${t}/sendMessage`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chat, text }) });
  return r.ok;
}
export async function postWebhook(url, data) {
  if (!url) return false;
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  return r.ok;
}

// Tells the owner about a new demo request / support ticket on every configured channel. Returns true if at least one accepted it.
export async function notifyLead(d) {
  const label = d.type === 'demo' ? 'طلب ديمو جديد' : 'تذكرة دعم جديدة';
  const txt = [`${label} ${d.id}`, `${d.name} | ${d.phone || d.email || ''}`, [d.company, d.units && d.units + ' وحدة', d.package, d.preferredDate].filter(Boolean).join(' | '),
    `${d.subject || ''} ${d.message || ''}`].map(s => s.trim()).filter(Boolean).join('\n');
  const r = await Promise.all([postWebhook(process.env.LEAD_WEBHOOK_URL, d), sendWhatsApp(process.env.OWNER_WHATSAPP, txt), sendTelegram(txt)]
    .map(p => p.catch(() => false)));
  return r.some(Boolean);
}
