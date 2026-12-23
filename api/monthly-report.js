// Vercel Cron (1st of each month): previous-month summary per customer -> REPORT_WEBHOOK_URL (e.g. Power Automate sends the email)
import { adminGet, sameSecret, postWebhook } from './_lib.js';

export default async function handler(req, res) {
  if (!process.env.CRON_SECRET) return res.status(503).json({ error: 'CRON_SECRET is not configured' });
  if (!sameSecret(req.headers.authorization, `Bearer ${process.env.CRON_SECRET}`))
    return res.status(401).end();
  if (!process.env.REPORT_WEBHOOK_URL) return res.status(200).json({ skipped: 'REPORT_WEBHOOK_URL not set' });
  const now = new Date();
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const month = from.toISOString().slice(0, 7);
  const users = (await adminGet('/users')).filter(u => !u.administrator && !u.disabled);
  let sent = 0;
  for (const u of users) {
    const devices = await adminGet('/devices?userId=' + u.id);
    if (!devices.length) continue;
    const q = devices.map(d => 'deviceId=' + d.id).join('&');
    const sum = await adminGet(`/reports/summary?${q}&from=${from.toISOString()}&to=${to.toISOString()}`);
    const rows = sum.map(s => ({
      vehicle: s.deviceName, distanceKm: Math.round((s.distance || 0) / 1000),
      engineHours: Math.round((s.engineHours || 0) / 3600000 * 10) / 10,
      maxSpeedKmh: Math.round((s.maxSpeed || 0) * 1.852), fuelL: Math.round((s.spentFuel || 0) * 10) / 10
    }));
    if (await postWebhook(process.env.REPORT_WEBHOOK_URL, { month, customer: u.name, email: u.email, rows }).catch(() => false)) sent++;
  }
  res.status(200).json({ ok: true, month, customers: sent });
}
