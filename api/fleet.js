// Baseera - secure read-only proxy to Traccar (Vercel Serverless Function / local server)
// Env vars: TRACCAR_URL (e.g. http://localhost:8082), TRACCAR_TOKEN (Traccar API token), DASHBOARD_KEY (your own secret)
import { sameSecret } from "./_lib.js";
const REPORTS = { route: "route", trips: "trips", stops: "stops", summary: "summary", events: "events" };
const MAX_DAYS = 31;
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const { TRACCAR_URL, TRACCAR_TOKEN, DASHBOARD_KEY } = process.env;
  if (!TRACCAR_URL || !TRACCAR_TOKEN || !DASHBOARD_KEY) return res.status(500).json({ error: "Server not configured" });
  if (req.method && req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  if (!sameSecret(req.headers["x-dashboard-key"], DASHBOARD_KEY)) return res.status(401).json({ error: "Unauthorized" });
  const q = new URL(req.url, "http://localhost").searchParams;
  const action = q.get("action") || "devices";
  const base = TRACCAR_URL.replace(/\/+$/, "") + "/api";
  const opts = { headers: { Authorization: "Bearer " + TRACCAR_TOKEN, Accept: "application/json" } };
  try {
    if (action === "devices") {
      const [dR, pR] = await Promise.all([fetch(base + "/devices", opts), fetch(base + "/positions", opts)]);
      if (!dR.ok || !pR.ok) return res.status(502).json({ error: "Traccar error", devices: dR.status, positions: pR.status });
      const devices = await dR.json(), positions = await pR.json();
      const byId = Object.fromEntries(positions.map(p => [p.deviceId, p]));
      const units = devices.map(d => { const p = byId[d.id] || {}, a = p.attributes || {};
        return { id: d.id, name: d.name, imei: d.uniqueId, status: d.status, lastUpdate: d.lastUpdate, category: d.category || null, model: d.model || null, phone: d.phone || null,
          lat: p.latitude ?? null, lon: p.longitude ?? null, speedKmh: p.speed != null ? Math.round(p.speed * 1.852) : null, course: p.course ?? null, fixTime: p.fixTime ?? null, address: p.address ?? null,
          ignition: a.ignition ?? null, motion: a.motion ?? null, power: a.power ?? null, battery: a.battery ?? null, fuelLevel: a.fuelLevel ?? null, fuelLitres: a.fuel ?? null, sat: a.sat ?? null, rssi: a.rssi ?? null, driver: a.driverUniqueId ?? null,
          odometerKm: a.odometer != null ? Math.round(a.odometer / 1000) : (a.totalDistance != null ? Math.round(a.totalDistance / 1000) : null), hours: a.hours != null ? Math.round(a.hours / 3600000) : null }; });
      return res.status(200).json({ updated: new Date().toISOString(), count: units.length, units });
    }
    if (!REPORTS[action]) return res.status(400).json({ error: "Unknown action" });
    const ids = (q.get("deviceId") || "").split(",").map(s => s.trim()).filter(Boolean);
    if (!ids.length || ids.length > 50 || ids.some(i => !/^\d{1,10}$/.test(i))) return res.status(400).json({ error: "Invalid deviceId" });
    const from = new Date(q.get("from")), to = new Date(q.get("to"));
    if (isNaN(from) || isNaN(to) || to <= from || (to - from) > MAX_DAYS * 86400000) return res.status(400).json({ error: "Invalid date range" });
    if (action === "route" && ids.length !== 1) return res.status(400).json({ error: "Route needs one deviceId" });
    const p = new URLSearchParams(); ids.forEach(i => p.append("deviceId", i)); p.set("from", from.toISOString()); p.set("to", to.toISOString());
    const et = q.get("eventType"); if (action === "events" && et) { if (!/^[a-zA-Z]{1,40}$/.test(et)) return res.status(400).json({ error: "Invalid eventType" }); p.set("type", et); }
    const r = await fetch(`${base}/reports/${REPORTS[action]}?${p}`, opts);
    if (!r.ok) return res.status(502).json({ error: "Traccar error", status: r.status });
    const data = await r.json();
    if (action === "route") { const points = data.slice(0, 20000).map(x => ({ time: x.fixTime, lat: x.latitude, lon: x.longitude, course: x.course, speedKmh: x.speed != null ? Math.round(x.speed * 1.852) : 0, ignition: x.attributes ? (x.attributes.ignition ?? null) : null })); return res.status(200).json({ count: points.length, points }); }
    return res.status(200).json(data);
  } catch (e) { return res.status(502).json({ error: "Cannot reach Traccar" }); }
}
