// Traccar "event.forward.url" target -> WhatsApp / Telegram / webhook alerts
// Also the rules service beside the receiver (scripts/rules-worker.mjs, api/_rules.js), with the same secret:
//   GET  ?rules=1                  -> {companies: {id: rules}, devices: {receiver id: company}} for the companies that saved
//                                     their alert rules on the server and are not suspended; marks the service as running
//                                     (not with &dry=1: a trial run that sends nothing leaves the receiver's own alerts on)
//   POST {source:'rules', id, event, device, position}   -> one alert of a company rule: kept once by its id, sent once
//   POST ?link=1 {missing:[receiver ids]} -> the devices of those companies that the service's read-only receiver account
//                                     cannot see yet: linked to that account with the platform's administrator account, so a
//                                     vehicle added from the platform gets the rules with no step on the server. What could not
//                                     be linked is kept and shown as a warning on the alerts screen.
// The secret comes as ?secret= (the receiver's forward address) or in the x-forward-secret header (the rules service).
import { readBody, sameSecret, sendWhatsApp, sendTelegram, postWebhook, base, adminAuth, adminGet } from './_lib.js';
import { storeReady, transaction } from './_store.js';
import { eventFrom } from './_tracking.js';
import { alarmName } from './_alarms.js';
import { rulesOf, WORKER_KEY, WORKER_FRESH_MS, READER_KEY, READER_EMAIL } from './_rules.js';
import { rulesKey } from './_view-alertrules.js';

// The rules service asks for the rules every 10 minutes (RULES_REFRESH_MIN); it counts as running for 30 minutes after.
// The mark is written at most every 5 minutes, so the service keeps no database awake between its asks.
const WORKER_MARK_MS = 5 * 60000, LINK_MAX = 500;
const RULE_TYPES = ['ruleOverspeed', 'ruleIdle', 'ruleSilent', 'ruleLowVoltage', 'ruleLowFuel', 'ruleTemp'];
// Receiver events that a company's own rule replaces while the rules service runs, so one happening is one message
const REPLACED = { deviceOverspeed: 'ruleOverspeed', deviceOffline: 'ruleSilent' };

const AR = {
  deviceOverspeed: 'تجاوز السرعة', geofenceEnter: 'دخول منطقة', geofenceExit: 'خروج من منطقة',
  ignitionOn: 'تشغيل المحرك', ignitionOff: 'إيقاف المحرك', deviceOffline: 'الجهاز غير متصل',
  deviceOnline: 'الجهاز متصل', deviceStopped: 'توقف', deviceMoving: 'بدأ الحركة', alarm: 'إنذار',
  maintenance: 'موعد صيانة', deviceFuelDrop: 'انخفاض مفاجئ في الوقود', driverChanged: 'تغيير السائق',
  commandResult: 'نتيجة أمر',
  ruleOverspeed: 'تجاوز حد السرعة', ruleIdle: 'تشغيل المحرك والمركبة واقفة', ruleSilent: 'الجهاز لم يرسل بيانات',
  ruleLowVoltage: 'انخفاض جهد بطارية المركبة', ruleLowFuel: 'انخفاض مستوى الوقود', ruleTemp: 'ارتفاع الحرارة'
};
const n1 = v => Math.round(v * 10) / 10;
// The details of a company rule's alert, in the message
function ruleDetail(type, a = {}) {
  if (type === 'ruleOverspeed' && a.speedKmh != null) return ` (${Math.round(a.speedKmh)} كم/س، الحد ${a.limitKmh})`;
  if (type === 'ruleIdle' && a.minutes != null) return ` (${a.minutes} دقيقة)`;
  if (type === 'ruleSilent' && a.minutes != null) return ` (منذ ${a.minutes} دقيقة)`;
  if (type === 'ruleLowVoltage' && a.volts != null) return ` (${n1(a.volts)} فولت، الحد ${a.lineV})`;
  if (type === 'ruleLowFuel' && a.percent != null) return ` (${Math.round(a.percent)}%، الحد ${a.limit}%)`;
  if (type === 'ruleTemp' && a.celsius != null) return ` (${n1(a.celsius)}°م، الحد ${a.limit}°م)`;
  return '';
}

// What the rules service needs: each company's saved rules and which company each device is in now
async function rulesFor(res, dry) {
  if (!storeReady()) return res.status(503).json({ error: 'store-not-configured' });
  const out = await transaction(null, async t => {
    const blocked = new Set((await t.tenants()).filter(x => x.status === 'suspended').map(x => x.id));
    const companies = {};
    for (const r of await t.all('config')) {
      const m = /^alertRules:(\d+)$/.exec(r?.id || ''), id = m && Number(m[1]);
      if (id && r.rules && !blocked.has(id)) companies[id] = rulesOf(r.rules);
    }
    const devices = {};
    for (const d of await t.rows('devices')) if (d.traccarId != null && d.tenantId != null && companies[d.tenantId]) devices[d.traccarId] = d.tenantId;
    const prev = await t.get('config', WORKER_KEY), seen = new Date().toISOString();
    if (!dry && (!prev?.seen || Date.now() - Date.parse(prev.seen) >= WORKER_MARK_MS)) await t.set('config', WORKER_KEY, { id: WORKER_KEY, seen }, {}, prev);
    return { at: seen, companies, devices };
  });
  return res.status(200).json(out);
}
// Links the devices the service cannot see to its read-only account, and keeps what is still not readable
async function linkReader(res, body) {
  if (!storeReady()) return res.status(503).json({ error: 'store-not-configured' });
  const asked = [...new Set((Array.isArray(body?.missing) ? body.missing : []).map(Number).filter(n => Number.isInteger(n) && n > 0))].slice(0, LINK_MAX);
  // Only devices the platform itself lists in a company that saved rules: never an id the caller made up
  const known = await transaction(null, async t => {
    const withRules = new Set((await t.all('config')).map(r => /^alertRules:(\d+)$/.exec(r?.id || '')).filter(Boolean).map(m => Number(m[1])));
    return new Set((await t.rows('devices')).filter(d => d.traccarId != null && withRules.has(d.tenantId)).map(d => Number(d.traccarId)));
  });
  const want = asked.filter(id => known.has(id));
  let missing = want, error = null;
  if (want.length && !(base() && adminAuth())) error = 'no administrator account for the tracking server';
  else if (want.length) {
    try {
      const reader = (await adminGet('/users')).find(u => String(u?.email || '').toLowerCase() === READER_EMAIL && u.readonly && u.deviceReadonly && !u.administrator);
      if (!reader) error = 'the rules service account is missing on the tracking server';
      else {
        missing = [];
        for (const deviceId of want) {
          const r = await fetch(base() + '/permissions', { method: 'POST', headers: { Authorization: adminAuth(), 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: reader.id, deviceId }) }).catch(() => null);
          if (!r?.ok) missing.push(deviceId);
        }
        if (missing.length) error = 'some devices could not be linked';
      }
    } catch (e) { error = 'the tracking server did not answer'; console.error('rules reader not linked:', e.message); }
  }
  const at = new Date().toISOString(), linked = want.length - missing.length;
  await transaction(null, async t => {
    const prev = await t.get('config', READER_KEY);
    // written when what it says changes, so a check every 10 minutes keeps no database busy
    if (!prev || JSON.stringify(prev.missing) !== JSON.stringify(missing) || prev.error !== error) await t.set('config', READER_KEY, { id: READER_KEY, missing, error, at }, {}, prev);
  });
  return res.status(200).json({ linked, missing, error });
}
// Whether a company saved rules on the server and the rules service has asked for them lately
async function ruleOf(t, tenantId) {
  if (tenantId == null) return null;
  const w = await t.get('config', WORKER_KEY);
  const r = await t.get('config', rulesKey(tenantId));
  return { running: !!w?.seen && Date.now() - Date.parse(w.seen) < WORKER_FRESH_MS, rules: r?.rules ? rulesOf(r.rules) : null };
}


// Who gets an event on WhatsApp: WA_TO, the device's alertWhatsapp (every alert), and the device's alertWhatsapp_<type>
// for that type only (a recipient per alert type, set from the alerts screen). Each number once.
// A company rule that replaces a receiver event goes to the numbers set for that event too (the alerts screen's list)
const SAME_NUMBERS = { ruleOverspeed: 'deviceOverspeed', ruleSilent: 'deviceOffline' };
export function alertTargets(ev, dev, waTo = process.env.WA_TO) {
  const targets = new Set(), add = v => String(v ?? '').split(',').map(n => n.trim()).filter(Boolean).forEach(n => targets.add(n));
  add(waTo); add(dev?.attributes?.alertWhatsapp);
  if (/^[A-Za-z]{1,40}$/.test(ev?.type || '')) add(dev?.attributes?.['alertWhatsapp_' + ev.type]);
  if (SAME_NUMBERS[ev?.type]) add(dev?.attributes?.['alertWhatsapp_' + SAME_NUMBERS[ev.type]]);
  return targets;
}

export default async function handler(req, res) {
  if (!process.env.FORWARD_SECRET) return res.status(503).json({ error: 'FORWARD_SECRET is not configured' });
  const given = req.query.secret ?? req.headers?.['x-forward-secret'];
  if (!sameSecret(given, process.env.FORWARD_SECRET))
    return res.status(401).json({ error: 'bad secret' });
  if (req.method === 'GET' && req.query.rules === '1') {
    try { return await rulesFor(res, req.query.dry === '1'); } catch (e) { console.error('rules not read:', e.code || '', e.message); return res.status(502).json({ error: 'rules not read' }); }
  }
  const b = await readBody(req);
  if (req.method === 'POST' && req.query.link === '1') {
    try { return await linkReader(res, b); } catch (e) { console.error('rules reader check not kept:', e.message); return res.status(502).json({ error: 'not kept' }); }
  }
  const ev = b.event || {}, dev = b.device || {}, pos = b.position || {};
  const fromRules = b.source === 'rules';
  // A company rule's alert comes only from the rules service, with its own id; the receiver's events never use these types
  if (fromRules !== RULE_TYPES.includes(ev.type)) return res.status(400).json({ error: 'bad event type' });
  if (fromRules && !/^\d{1,15}:rule[A-Za-z]{1,20}:\d{1,15}$/.test(String(b.id || ''))) return res.status(400).json({ error: 'bad rule id' });
  // Every forwarded event is kept (normalized) when a store is set up. A store problem never stops the alert.
  let stored = null, company, mute = null;
  const norm = eventFrom(b);
  if (norm && fromRules) { norm.source = 'rules'; norm.sourceId = String(b.id); norm.data = { ...norm.data, rule: ev.attributes || {} }; }
  if (norm && storeReady()) {
    try { // the event belongs to the company that has the device in the registry now
      stored = await transaction(null, async t => {
        const tenantId = (await t.rows('devices', { traccarId: norm.deviceId }))[0]?.tenantId ?? null;
        company = await ruleOf(t, tenantId).catch(() => null);
        if (fromRules && !company?.rules) return 'nocompany'; // the device left the company, or the company took its rules off
        return t.saveEvent({ ...norm, tenantId });
      });
    }
    catch (e) { console.error('event not stored:', e.code || '', e.message); stored = fromRules ? 'error' : false; }
  }
  if (stored === 'error') return res.status(503).json({ error: 'not stored' }); // the rules service posts it again later
  // Kept already (the same rule episode posted again after a restart or a lost answer): never sent twice
  if (fromRules && stored === false && norm) return res.status(200).json({ duplicate: true, stored });
  if (fromRules && stored === 'nocompany') return res.status(200).json({ skipped: 'no company rules', stored: false });
  if (fromRules && stored === null) return res.status(503).json({ error: 'store-not-configured' }); // no store: no way to send it only once
  const r = company?.rules;
  if (r && company.running && REPLACED[ev.type]) mute = 'company rule';
  if (r && !r.geo.on && /^geofence(Enter|Exit)$/.test(ev.type)) mute = 'geofence alerts off';
  // each area's own boxes on the alerts screen (api/traccar.js keeps them as alertEnter and alertExit on the area)
  const ga = b.geofence?.attributes || {};
  if ((ev.type === 'geofenceEnter' && ga.alertEnter === false) || (ev.type === 'geofenceExit' && ga.alertExit === false)) mute = 'area alert off';
  if (mute) return res.status(200).json({ skipped: ev.type, why: mute, stored });
  const allowed = (process.env.ALERT_TYPES || 'deviceOverspeed,geofenceEnter,geofenceExit,deviceOffline,alarm,maintenance,deviceFuelDrop')
    .split(',').map(s => s.trim()).concat(RULE_TYPES);
  if (!allowed.includes(ev.type)) return res.status(200).json({ skipped: ev.type, stored });

  let what = AR[ev.type] || ev.type;
  if (fromRules) what += ruleDetail(ev.type, ev.attributes);
  if (ev.type === 'alarm') what += ': ' + (alarmName(ev.attributes?.alarm) || 'غير محدد');
  if (ev.type === 'deviceOverspeed' && ev.attributes?.speed) what += ` (${Math.round(ev.attributes.speed * 1.852)} كم/س)`;
  if (b.geofence?.name) what += ' — ' + b.geofence.name;
  if (b.maintenance?.name) what += ' — ' + b.maintenance.name;
  const time = new Date(ev.eventTime || Date.now()).toLocaleString('ar-SA-u-nu-latn', { timeZone: 'Asia/Riyadh' });
  const map = pos.latitude ? `\nhttps://maps.google.com/?q=${pos.latitude},${pos.longitude}` : '';
  const text = `🔔 Trackstations | ${what}\nالمركبة: ${dev.name || dev.uniqueId || '-'}\nالوقت: ${time}${map}`;

  const targets = alertTargets(ev, dev);
  const results = [];
  for (const t of targets) results.push(await sendWhatsApp(t, text).catch(() => false));
  results.push(await sendTelegram(text).catch(() => false));
  results.push(await postWebhook(process.env.ALERT_WEBHOOK, { text, event: ev.type, device: dev.name, time }).catch(() => false));
  res.status(200).json({ ok: true, sent: results.filter(Boolean).length, stored });
}
