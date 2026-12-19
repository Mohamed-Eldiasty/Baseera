// Demo requests + support tickets -> your webhook (Power Automate / Make / Zapier) + optional WhatsApp to owner
import { readBody, postWebhook, sendWhatsApp, sendTelegram } from './_lib.js';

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
    page: clean(b.page, 200)
  };
  if (!data.name || !(data.phone || data.email)) return res.status(400).json({ error: 'name and phone/email required' });
  if (data.phone && !/^(\+?966|0)?5\d{8}$/.test(data.phone.replace(/[\s-]/g, '')) && type === 'demo')
    return res.status(400).json({ error: 'invalid Saudi mobile number' });

  const id = (type === 'demo' ? 'D-' : 'T-') + Date.now().toString(36).toUpperCase();
  data.id = id;
  const sent = await postWebhook(process.env.LEAD_WEBHOOK_URL, data).catch(() => false);
  const label = type === 'demo' ? 'طلب ديمو جديد' : 'تذكرة دعم جديدة';
  const txt = `${label} ${id}\n${data.name} | ${data.phone || data.email}\n${data.company} ${data.units ? '| ' + data.units + ' وحدة' : ''}\n${data.subject || ''} ${data.message}`.trim();
  await sendWhatsApp(process.env.OWNER_WHATSAPP, txt).catch(() => false);
  await sendTelegram(txt).catch(() => false);
  res.status(200).json({ ok: true, id, delivered: sent });
}
