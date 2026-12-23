// Public service status for status.html
// Vehicle counts are private business information: they are published only when STATUS_SHOW_DEVICES=true.
import { base, adminAuth } from './_lib.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=120');
  const B = base();
  const out = { checkedAt: new Date().toISOString(), website: 'up', gpsServer: 'unknown', latencyMs: null, devices: null };
  if (!B) return res.status(200).json({ ...out, gpsServer: 'not-configured' });
  const t = Date.now();
  try {
    const r = await fetch(B + '/server', { signal: AbortSignal.timeout(8000) });
    out.latencyMs = Date.now() - t;
    out.gpsServer = r.ok ? 'up' : 'degraded';
  } catch { out.gpsServer = 'down'; }
  if (out.gpsServer === 'up' && process.env.STATUS_SHOW_DEVICES === 'true' && adminAuth()) {
    try {
      const r = await fetch(B + '/devices', { headers: { Authorization: adminAuth() }, signal: AbortSignal.timeout(8000) });
      if (r.ok) {
        const d = await r.json();
        out.devices = { total: d.length, online: d.filter(x => x.status === 'online').length,
          offline: d.filter(x => x.status === 'offline').length };
      }
    } catch {}
  }
  res.status(200).json(out);
}
