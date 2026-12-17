// Baseera - local server (Node.js 18+). Serves index.html and /api/fleet on your PC.
import http from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import handler from "./api/fleet.js";
const root = fileURLToPath(new URL(".", import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/api/fleet") { res.status = c => { res.statusCode = c; return res; }; res.json = o => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(o)); };
    try { return await handler(req, res); } catch { res.statusCode = 500; return res.end("{}"); } }
  if (url.pathname === "/" || url.pathname === "/index.html") { try { res.setHeader("Content-Type", "text/html; charset=utf-8"); return res.end(await readFile(join(root, "index.html"))); } catch { res.statusCode = 404; return res.end("index.html not found"); } }
  res.statusCode = 404; res.end("Not found");
}).listen(PORT, "127.0.0.1", () => console.log(`Baseera running: http://localhost:${PORT}/`));
