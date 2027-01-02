// Baseera - local server (Node.js 18+). Serves the whole site, the platform and every /api route on your PC.
import http from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL(".", import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
process.env.BASEERA_LOCAL = "1";
process.env.BASEERA_STORE_FILE ||= join(root, "data", "baseera-store.json"); // business data on this PC

const ROUTES = ["audit", "events-hook", "fleet", "lead", "monthly-report", "status", "store", "tenants", "registry", "traccar", "vehicles", "views"];
const api = Object.fromEntries(await Promise.all(ROUTES.map(async n => ["/api/" + n, (await import(`./api/${n}.js`)).default])));
// Same rewrites as vercel.json: these paths are served by api/views.js
for (const v of ["analytics", "accounts", "readiness", "payload", "drivers", "share", "equipment", "trips", "fuel", "keys", "alertrules", "v1/vehicles", "v1/positions", "v1/trips", "v1/alerts"]) api["/api/" + v] = api["/api/views"];
const TYPES = { ".txt": "text/plain; charset=utf-8", ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json" };
// Only site files are served: pages and scripts in the main folder, plus /assets and /icons
const PUBLIC = /^\/(?:(?:assets|icons)\/)?[A-Za-z0-9_-]+\.(?:html|js|css|png|svg|ico|webmanifest|txt)$/;
const MAX_BODY = 5 * 1024 * 1024;

async function callApi(handler, req, res, url) {
  req.query = {};
  for (const k of new Set(url.searchParams.keys())) { const v = url.searchParams.getAll(k); req.query[k] = v.length > 1 ? v : v[0]; }
  res.status = c => { res.statusCode = c; return res; };
  res.json = o => { res.setHeader("Content-Type", "application/json; charset=utf-8"); res.end(JSON.stringify(o)); };
  res.send = b => res.end(b);
  if (!["GET", "HEAD"].includes(req.method)) {
    const parts = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > MAX_BODY) return res.status(413).json({ error: "body too large" }); parts.push(c); }
    const text = Buffer.concat(parts).toString("utf8");
    if (text && /json/i.test(req.headers["content-type"] || "")) { try { req.body = JSON.parse(text); } catch { return res.status(400).json({ error: "invalid JSON" }); } }
    else req.body = text;
  }
  await handler(req, res);
}

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (Object.hasOwn(api, url.pathname)) return await callApi(api[url.pathname], req, res, url);
    const path = url.pathname === "/" ? "/index.html" : url.pathname;
    if (PUBLIC.test(path)) {
      try { const file = await readFile(join(root, path)); res.setHeader("Content-Type", TYPES[extname(path)]); res.setHeader("Cache-Control", "no-cache"); return res.end(file); } catch {}
    }
    // Same as Vercel: an unknown page gets 404.html with status 404
    res.statusCode = 404;
    try { res.setHeader("Content-Type", TYPES[".html"]); return res.end(await readFile(join(root, "404.html"))); } catch { res.end("Not found"); }
  } catch (e) { console.error(e); if (!res.headersSent) res.statusCode = 500; res.end("{}"); }
}).listen(PORT, "127.0.0.1", () => console.log(`Trackstations:  http://localhost:${PORT}/\nPlatform: http://localhost:${PORT}/platform.html`));
