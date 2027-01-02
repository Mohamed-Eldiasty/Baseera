// Traccar "event.forward.url" target -> WhatsApp / Telegram / webhook alerts
import { readBody, sameSecret, sendWhatsApp, sendTelegram, postWebhook } from './_lib.js';
import { storeReady, transaction } from './_store.js';
import { eventFrom } from './_tracking.js';

const AR = {
  deviceOverspeed: 'تجاوز السرعة', geofenceEnter: 'دخول منطقة', geofenceExit: 'خروج من منطقة',
  ignitionOn: 'تشغيل المحرك', ignitionOff: 'إيقاف المحرك', deviceOffline: 'الجهاز غير متصل',
  deviceOnline: 'الجهاز متصل', deviceStopped: 'توقف', deviceMoving: 'بدأ الحركة', alarm: 'إنذار',
  maintenance: 'موعد صيانة', deviceFuelDrop: 'انخفاض مفاجئ في الوقود', driverChanged: 'تغيير السائق',
  commandResult: 'نتيجة أمر'
};
const ALARM_AR = { powerCut: 'فصل الكهرباء', tampering: 'عبث بالجهاز', sos: 'استغاثة SOS', lowBattery: 'بطارية ضعيفة',
  hardBraking: 'فرملة قوية', hardAcceleration: 'تسارع قوي', hardCornering: 'انعطاف حاد', powerOff: 'إطفاء الجهاز', jamming: 'تشويش' };

export default async function handler(req, res) {
  if (!process.env.FORWARD_SECRET) return res.status(503).json({ error: 'FORWARD_SECRET is not configured' });
  if (!sameSecret(req.query.secret, process.env.FORWARD_SECRET))
    return res.status(401).json({ error: 'bad secret' });
  const b = await readBody(req);
  const ev = b.event || {}, dev = b.device || {}, pos = b.position || {};
  // Every forwarded event is kept (normalized) when a store is set up. A store problem never stops the alert.
  let stored = null;
  const norm = eventFrom(b);
  if (norm && storeReady()) {
    try { // the event belongs to the company that has the device in the registry now
      stored = await transaction(null, async t => t.saveEvent({ ...norm, tenantId: (await t.rows('devices', { traccarId: norm.deviceId }))[0]?.tenantId ?? null }));
    }
    catch (e) { console.error('event not stored:', e.code || '', e.message); stored = false; }
  }
  const allowed = (process.env.ALERT_TYPES || 'deviceOverspeed,geofenceEnter,geofenceExit,deviceOffline,alarm,maintenance,deviceFuelDrop')
    .split(',').map(s => s.trim());
  if (!allowed.includes(ev.type)) return res.status(200).json({ skipped: ev.type, stored });

  let what = AR[ev.type] || ev.type;
  if (ev.type === 'alarm') what += ': ' + (ALARM_AR[ev.attributes?.alarm] || ev.attributes?.alarm || '');
  if (ev.type === 'deviceOverspeed' && ev.attributes?.speed) what += ` (${Math.round(ev.attributes.speed * 1.852)} كم/س)`;
  if (b.geofence?.name) what += ' — ' + b.geofence.name;
  if (b.maintenance?.name) what += ' — ' + b.maintenance.name;
  const time = new Date(ev.eventTime || Date.now()).toLocaleString('ar-SA-u-nu-latn', { timeZone: 'Asia/Riyadh' });
  const map = pos.latitude ? `\nhttps://maps.google.com/?q=${pos.latitude},${pos.longitude}` : '';
  const text = `🔔 Trackstations | ${what}\nالمركبة: ${dev.name || dev.uniqueId || '-'}\nالوقت: ${time}${map}`;

  const targets = new Set((process.env.WA_TO || '').split(',').map(s => s.trim()).filter(Boolean));
  if (dev.attributes?.alertWhatsapp) String(dev.attributes.alertWhatsapp).split(',').forEach(n => targets.add(n.trim()));
  const results = [];
  for (const t of targets) results.push(await sendWhatsApp(t, text).catch(() => false));
  results.push(await sendTelegram(text).catch(() => false));
  results.push(await postWebhook(process.env.ALERT_WEBHOOK, { text, event: ev.type, device: dev.name, time }).catch(() => false));
  res.status(200).json({ ok: true, sent: results.filter(Boolean).length, stored });
}
