// Vercel Cron (1st of each month): previous-month summary per customer -> REPORT_WEBHOOK_URL (e.g. Power Automate sends the email)
import { adminGet, sameSecret, postWebhook } from './_lib.js';
import { previousRiyadhMonth } from './_money.js';

export default async function handler(req, res) {
  if (!process.env.CRON_SECRET) return res.status(503).json({ error: 'CRON_SECRET is not configured' });
  if (!sameSecret(req.headers.authorization, `Bearer ${process.env.CRON_SECRET}`))
    return res.status(401).end();
  if (!process.env.REPORT_WEBHOOK_URL) return res.status(200).json({ skipped: 'REPORT_WEBHOOK_URL not set' });
  const { from, to, month } = previousRiyadhMonth(); // the month by Riyadh time, not UTC (review finding 15)
  const users = (await adminGet('/users')).filter(u => !u.administrator && !u.disabled);
  let sent = 0;
  for (const u of users) {
    const devices = await adminGet('/devices?userId=' + u.id);
    if (!devices.length) continue;
    const q = devices.map(d => 'deviceId=' + d.id).join('&');
    const sum = await adminGet(`/reports/summary?${q}&from=${from.toISOString()}&to=${to.toISOString()}`);
    // Over a month the receiver answers from the first and last records only: it sends no top speed (0), and 0 engine
    // hours where the first record has no hours counter. Never 0 for a vehicle that moved: null, and the note says why.
    const rows = sum.map(s => {
      const moved = (s.distance || 0) > 0;
      return {
        vehicle: s.deviceName, distanceKm: Math.round((s.distance || 0) / 1000),
        engineHours: (s.engineHours || 0) > 0 || !moved ? Math.round((s.engineHours || 0) / 3600000 * 10) / 10 : null,
        maxSpeedKmh: (s.maxSpeed || 0) > 0 || !moved ? Math.round((s.maxSpeed || 0) * 1.852) : null,
        fuelL: Math.round((s.spentFuel || 0) * 10) / 10
      };
    });
    const note = rows.some(r => r.maxSpeedKmh === null || r.engineHours === null)
      ? 'Empty top speed or engine hours: the tracking server did not send them for the month.' : undefined;
    if (await postWebhook(process.env.REPORT_WEBHOOK_URL, { month, customer: u.name, email: u.email, rows, note }).catch(() => false)) sent++;
  }
  res.status(200).json({ ok: true, month, customers: sent });
}
