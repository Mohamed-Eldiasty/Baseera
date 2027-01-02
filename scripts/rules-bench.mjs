#!/usr/bin/env node
// What the rules service uses with many vehicles: a SIMULATION with MADE-UP devices on this machine (Linux, reads /proc).
// A made-up receiver answers for N vehicles (every one idle with the engine running, half of them speeding, a tenth silent)
// and a made-up platform keeps the rules for one company and counts the alerts. Nothing real is read or sent.
//   node scripts/rules-bench.mjs 800 1600        -> per size: CPU per pass, peak memory, state file size, alerts
// Every vehicle stands with the engine running for the first minute (idle rule set to 1 minute), so every pass after it posts alerts.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, stat } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const sizes = process.argv.slice(2).map(Number).filter(n => n > 0);
const PASSES = Number(process.env.BENCH_PASSES) || 24, POLL = 5, TICK = 100; // USER_HZ, 100 on Linux

async function run(n) {
  const start = Date.now();
  const devices = Array.from({ length: n }, (_, i) => ({ id: i + 1, name: 'Made-up ' + (i + 1), uniqueId: String(350000000000000 + i), category: 'truck',
    attributes: { engineSource: 'in1' }, lastUpdate: null }));
  const recv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'), now = Date.now();
    for (const d of devices) d.lastUpdate = new Date(d.id % 10 === 0 ? start - 40 * 60000 : now - 2000).toISOString();
    const body = u.pathname === '/api/devices' ? devices : u.pathname === '/api/positions' && !u.searchParams.get('from')
      ? devices.map(d => ({ id: now + d.id, deviceId: d.id, valid: true, latitude: 24 + d.id / 1e4, longitude: 46, speed: d.id % 2 ? 0 : 110 / 1.852,
        deviceTime: new Date(now - 2000).toISOString(), attributes: { in1: true, power: 28, fuelLevel: 40 } }))
      : [];
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body));
  });
  let alerts = 0;
  const site = http.createServer(async (req, res) => {
    let b = ''; for await (const c of req) b += c;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (req.method === 'GET') return res.end(JSON.stringify({ companies: { 1: { overLight: { on: true, v: 120 }, overTruck: { on: true, v: 90 }, overHeavy: { on: true, v: 30 },
      idle: { on: true, v: 1 }, offline: { on: true, v: 30 }, lowfuel: { on: true, v: 15 }, geo: { on: true }, lowVolt: { on: true, v12: 11.5, v24: 24 }, temp: { on: false, v: null } } },
      devices: Object.fromEntries(devices.map(d => [d.id, 1])) }));
    alerts++; res.end('{"ok":true,"sent":0}');
  });
  await Promise.all([recv, site].map(x => new Promise(r => x.listen(0, '127.0.0.1', r))));
  const dir = await mkdtemp(join(tmpdir(), 'rules-bench-'));
  const p = spawn(process.execPath, [fileURLToPath(new URL('./rules-worker.mjs', import.meta.url))], { env: { PATH: process.env.PATH,
    RECEIVER_URL: 'http://127.0.0.1:' + recv.address().port, SITE: 'http://127.0.0.1:' + site.address().port, FORWARD_SECRET: 'bench', STATE_DIR: dir,
    POLL_SECONDS: String(POLL), CHECKS_PER_POLL: '3', VERBOSE: '1' }, stdio: ['ignore', 'pipe', 'inherit'] });
  let passes = 0, slowest = 0; p.stdout.on('data', d => { for (const m of String(d).matchAll(/ pass (\{.*\})/g)) { passes++; slowest = Math.max(slowest, JSON.parse(m[1]).ms); } if (process.env.BENCH_LOG) process.stdout.write(d); });
  let peak = 0;
  const cpu = () => { const f = readFileSync(`/proc/${p.pid}/stat`, 'utf8').split(') ')[1].split(' '); return (Number(f[11]) + Number(f[12])) / TICK; };
  const t0 = Date.now(), c0 = await new Promise(r => setTimeout(() => r(cpu()), 300));
  while (Date.now() - t0 < PASSES * POLL * 1000) {
    await new Promise(r => setTimeout(r, 500));
    const m = /VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${p.pid}/status`, 'utf8')); if (m) peak = Math.max(peak, Number(m[1]));
  }
  const used = cpu() - c0;
  p.kill('SIGTERM'); await new Promise(r => p.on('exit', r));
  recv.close(); site.close();
  const size = (await stat(join(dir, 'state.json')).catch(() => ({ size: 0 }))).size;
  return { vehicles: n, passes, slowestPassMs: slowest, cpuSecondsPerPass: +(used / passes).toFixed(3), cpuShareAt20s: +(used / passes / 20 * 100).toFixed(1) + '%',
    peakMemoryMB: +(peak / 1024).toFixed(1), stateFileKB: +(size / 1024).toFixed(1), alertsPosted: alerts };
}

for (const n of sizes.length ? sizes : [800, 1600]) console.log(JSON.stringify(await run(n)));
