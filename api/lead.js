// Demo requests + support tickets -> saved in the shared store + webhook / WhatsApp / Telegram to the owner.
// Replies "ok" only when the request was really saved or delivered.
import { randomBytes, createHash } from 'node:crypto';
import { readBody, notifyLead } from './_lib.js';
import { storeReady, transaction } from './_store.js';

const clean = (v, n = 300) => String(v ?? '').replace(/[<>]/g, '').trim().slice(0, n);

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const b = await readBody(req);
  const type = b.type === 'support' ? 'support' : 'demo';
  const data = {
    type, createdAt: new Date().toISOString(),
    name: clean(b.name, 120), phone: clean(b.phone, 30), email: clean(b.email, 120),
    company: clean(b.company, 120), units: clean(b.units, 20), fleetType: clean(b.fleetType, 60),
    subject: clean(b.subject, 160), priority: clean(b.priority, 20), message: clean(b.message, 2000),
    package: clean(b.package, 80), preferredDate: clean(b.preferredDate, 20), page: clean(b.page, 200)
  };
  if (!data.name || !(data.phone || data.email)) return res.status(400).json({ error: 'name and phone/email required' });
  if (data.phone && !/^(\+?966|0)?5\d{8}$/.test(data.phone.replace(/[\s-]/g, '')) && type === 'demo')
    return res.status(400).json({ error: 'invalid Saudi mobile number' });

  const id = (type === 'demo' ? 'D-' : 'T-') + Date.now().toString(36).toUpperCase() + randomBytes(2).toString('hex').toUpperCase();
  data.id = id;
  let saved = false;
  if (storeReady()) {
    try {
      // Public endpoint: at most 20 saved requests per visitor per hour
      const ip = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || 'local').split(',')[0].trim().slice(0, 60);
      const key = 'lead:' + createHash('sha256').update('baseera|' + ip).digest('hex').slice(0, 32); // the address itself is never stored
      const rec = type === 'demo' ? { ...data, status: 'new' }
        : { id, name: data.name, phone: data.phone || data.email, device: '', priority: ['high', 'urgent'].includes(data.priority) ? data.priority : 'normal',
            subject: data.subject || 'تذكرة من الموقع', message: data.message, status: 'open', date: data.createdAt, userId: null };
      const ok = await transaction(null, async t => (await t.hit(key, 3600)) <= 20 && t.add(type === 'demo' ? 'leads' : 'tickets', id, rec));
      if (!ok) return res.status(429).json({ error: 'too many requests' });
      saved = true;
    } catch (e) { console.error('lead not saved:', e.message); }
  }
  const delivered = await notifyLead(data);
  if (saved && type === 'demo') await transaction(null, async t => { const r = await t.get('leads', id); await t.set('leads', id, { ...r, delivered }, {}, r); })
    .catch(e => console.error('lead status not saved:', e.message));
  if (!saved && !delivered) {
    console.error('lead lost: no working channel (set LEAD_WEBHOOK_URL, WhatsApp, Telegram or the store)');
    return res.status(503).json({ error: 'not delivered' });
  }
  res.status(200).json({ ok: true, id, saved, delivered });
}
