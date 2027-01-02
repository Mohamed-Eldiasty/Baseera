// A tiny stand-in for Traccar + a throw-away Baseera server.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const USERS = [
  { id: 1, name: 'Admin', email: 'admin@test', password: 'pw-test-1', administrator: true, devices: [1, 2] },
  { id: 2, name: 'Company A', email: 'a@test', password: 'pw-test-2', administrator: false, devices: [1] },
  { id: 3, name: 'Company B', email: 'b@test', password: 'pw-test-3', administrator: false, devices: [2] },
  { id: 4, name: 'Viewer A', email: 'v@test', password: 'pw-test-4', administrator: false, readonly: true, devices: [1] },
  { id: 5, name: 'Dispatcher A', email: 'd@test', password: 'pw-test-5', administrator: false, devices: [1] },
  { id: 6, name: 'Mechanic A', email: 'm@test', password: 'pw-test-6', administrator: false, devices: [1] }];
export const DEVICES = [{ id: 1, name: 'Truck A1', uniqueId: '350000000000014', status: 'online', positionId: 11, model: 'FMC130', attributes: { customer: 'Company A' } },
  { id: 2, name: 'Truck B1', uniqueId: '350000000000022', status: 'offline', positionId: 12, lastUpdate: '2026-01-01T00:00:00.000Z', attributes: { customer: 'Company B' } }];
// Truck A1 reports engine data (knots, metres and milliseconds as Traccar does); Truck B1 has no GPS fix and nothing from the engine.
export const POSITIONS = [
  { id: 11, deviceId: 1, valid: true, latitude: 26.42, longitude: 50.09, speed: 27, course: 90, fixTime: '2026-12-23T10:00:00.000Z',
    attributes: { ignition: true, motion: true, sat: 12, rpm: 1450, hours: 3600000 * 1250.5, engineLoad: 61, coolantTemp: 88, fuel: 140, power: 27.6, odometer: 152345000, io89: 47, io4135: 412, io9: 2965, dtcs: 'P0300, P0171 junk' } },
  { id: 12, deviceId: 2, valid: false, latitude: 0, longitude: 0, speed: 0, fixTime: '2026-01-01T00:00:00.000Z', attributes: { ignition: false, power: 0 } }];
export const TRIPS = [
  { deviceId: 1, startTime: '2026-12-22T05:00:00.000Z', endTime: '2026-12-22T06:00:00.000Z', distance: 42300, duration: 3600000, maxSpeed: 43.2, averageSpeed: 22.8, startLat: 26.4, startLon: 50.1, endLat: 26.6, endLon: 50.0 },
  { deviceId: 1, startTime: '2026-12-22T09:00:00.000Z', endTime: '2026-12-22T09:30:00.000Z', distance: 15000, duration: 1800000, maxSpeed: 30, averageSpeed: 16, startLat: 26.6, startLon: 50.0, endLat: 26.4, endLon: 50.1 }];
const HISTORY = [0, 1, 2].map(i => ({ ...POSITIONS[0], id: 100 + i, fixTime: `2026-12-22T0${i}:00:00.000Z`, attributes: { ignition: true, rpm: 1000 + i } }));

const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(s.address().port)));
// Each fake Traccar starts from the same devices and permissions, since tests may add or change devices
const INITIAL = { devices: structuredClone(DEVICES), users: USERS.map(u => [...u.devices]) };
export async function startTraccar() {
  DEVICES.splice(0, DEVICES.length, ...structuredClone(INITIAL.devices)); USERS.forEach((u, i) => { if (INITIAL.users[i]) u.devices = [...INITIAL.users[i]]; });
  const seen = [], pub = ({ password, devices, ...u }) => u;
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const u = new URL(req.url, 'http://x'); seen.push(req.method + ' ' + u.pathname);
    const send = (c, o, h = {}) => { res.writeHead(c, { 'Content-Type': 'application/json', ...h }); res.end(JSON.stringify(o)); };
    const basic = Buffer.from((req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString();
    // server.moreUsers: accounts a test adds for itself (the rules service's read-only account), on top of USERS
    const everyone = [...USERS, ...(server.moreUsers || [])];
    const me = everyone.find(x => 'sess' + x.id + '.node0' === (req.headers.cookie || '').match(/JSESSIONID=([^;]+)/)?.[1] || x.email + ':' + x.password === basic);
    if (u.pathname === '/hook') { server.hooks.push(JSON.parse(body)); return send(200, {}); }
    // Linking a device to an account a test added (server.moreUsers), administrators only: 204, or 400 for an unknown
    // device or one in server.failLink. Links to USERS keep the plain answer below, so no test changes another's USERS.
    const link = u.pathname === '/api/permissions' && req.method === 'POST' && /"userId"/.test(body) ? JSON.parse(body) : null;
    const who = link && (server.moreUsers || []).find(x => x.id === link.userId);
    if (who) {
      const b = link;
      if (!me?.administrator) return send(403, {});
      if (!DEVICES.some(d => d.id === b.deviceId) || server.failLink?.includes(b.deviceId)) return send(400, {});
      if (who.devices.includes(b.deviceId)) { res.writeHead(204); return res.end(); }
      who.devices.push(b.deviceId); res.writeHead(204); return res.end();
    }
    if (u.pathname === '/api/session') {
      if (req.method === 'POST') { const f = new URLSearchParams(body), x = USERS.find(x => x.email === f.get('email') && x.password === f.get('password'));
        return x ? send(200, pub(x), { 'Set-Cookie': `JSESSIONID=sess${x.id}.node0; Path=/` }) : send(401, {}); }
      return me ? send(200, pub(me)) : send(404, {});
    }
    if (u.pathname === '/api/server') return send(200, { version: 'test' });
    if (!me) return send(401, {});
    if (u.pathname === '/api/devices' && server.devicesBroken) return send(500, {});
    // Device changes (administrators only), as Traccar does: a new device is linked to the administrator who made it
    const devId = +(u.pathname.match(/^\/api\/devices\/(\d+)$/)?.[1] || 0);
    if ((u.pathname === '/api/devices' && req.method === 'POST') || (devId && req.method === 'PUT')) {
      if (!me.administrator || server.devicesReadOnly) return send(400, {});
      const v = JSON.parse(body || '{}');
      if (DEVICES.some(d => d.uniqueId === v.uniqueId && d.id !== devId)) return send(400, {});
      if (req.method === 'POST' && server.failCreate > 0) { server.failCreate--; return send(500, {}); }
      if (devId) { const d = DEVICES.find(x => x.id === devId); if (!d) return send(404, {}); Object.assign(d, v, { id: devId }); return send(200, d); }
      const d = { ...v, id: Math.max(...DEVICES.map(x => x.id)) + 1, status: 'offline' }; DEVICES.push(d); me.devices.push(d.id); return send(200, d);
    }
    if (u.pathname === '/api/devices') { const want = +u.searchParams.get('id');
      // As the real server: ?id= answers only with devices linked to the account, even for an administrator; all=true without ids gives every device
      const every = me.administrator && !want && u.searchParams.get('all') === 'true';
      return send(200, DEVICES.filter(d => (every || me.devices.includes(d.id)) && (!want || d.id === want)).map(d => ({ lastUpdate: new Date().toISOString(), ...d }))); }
    if (u.pathname === '/api/reports/summary') { // Truck A1: 100 h, 2,000 km, 300 L over the period; Truck B1: moved but no engine hours, no fuel
      const want = u.searchParams.getAll('deviceId').map(Number).filter(d => me.devices.includes(d));
      server.summaryQueries = (server.summaryQueries || []).concat(u.search);
      // daily=true: one row per vehicle per day, as the real server. Truck A1 drove 100 km a day in the last 7 days and 50 km a
      // day the 7 days before, with 15 L and 5 h a day; Truck B1 sent days with nothing travelled and no fuel reading (0).
      if (u.searchParams.get('daily') === 'true') {
        const rows = [], to = Date.parse(u.searchParams.get('to')), from = Date.parse(u.searchParams.get('from'));
        for (let t = from; t < to; t += 864e5) {
          const start = new Date(t + 3600000).toISOString(), recent = to - t <= 7 * 864e5;
          for (const d of want) rows.push(d === 1 ? { deviceId: 1, startTime: start, distance: (recent ? 100 : 50) * 1000, engineHours: 5 * 3600000, spentFuel: 15 }
            : { deviceId: d, startTime: start, distance: 0, engineHours: 0, spentFuel: 0 });
        }
        return send(200, rows);
      }
      return send(200, want.map(d => d === 1 ? { deviceId: 1, engineHours: 100 * 3600000, distance: 2000000, spentFuel: 300, maxSpeed: 54 }
        : { deviceId: d, engineHours: 0, distance: 50000, spentFuel: 0, maxSpeed: 40 }));
    }
    if (u.pathname === '/api/reports/trips') { // set server.trips in a test; each trip only for an account linked to its vehicle
      const want = u.searchParams.getAll('deviceId').map(Number).filter(d => me.devices.includes(d)), from = u.searchParams.get('from'), to = u.searchParams.get('to');
      return send(200, (server.trips || []).filter(t => want.includes(t.deviceId) && t.startTime < to && t.endTime > from));
    }
    if (u.pathname === '/api/positions') {
      if (server.slow) await new Promise(r => setTimeout(r, server.slow));
      if (server.broken) return send(500, {});
      const q = u.searchParams, dev = +q.get('deviceId');
      // Without a period, as Traccar: the latest position of that device
      if (dev && !q.get('from')) return me.devices.includes(dev) ? send(200, POSITIONS.filter(p => p.deviceId === dev)) : send(403, {});
      if (dev) return me.devices.includes(dev) ? send(200, (server.history || HISTORY).filter(p => p.fixTime >= q.get('from') && p.fixTime < q.get('to'))) : send(403, {});
      const mine = POSITIONS.filter(p => me.devices.includes(p.deviceId));
      return send(200, q.get('id') ? mine.filter(p => p.id === +q.get('id')) : mine);
    }
    if (u.pathname === '/api/reports/route') { // server.route: positions to answer with, only of the account's devices and the period
      const want = u.searchParams.getAll('deviceId').map(Number).filter(d => me.devices.includes(d)), q = u.searchParams;
      if (server.routeBroken) return send(500, {});
      return send(200, (server.route || []).filter(p => want.includes(p.deviceId) && p.fixTime >= q.get('from') && p.fixTime < q.get('to')));
    }
    if (u.pathname === '/api/users') return send(200, me.administrator ? everyone.map(pub) : [pub(me)]);
    if (u.pathname === '/api/statistics') { res.writeHead(400, { 'Content-Type': 'text/plain' }); return res.end('java.lang.SecurityException: Administrator access required\n\tat org.traccar.X'); }
    send(200, []);
  });
  server.hooks = []; server.seen = seen; server.port = await listen(server); return server;
}
export async function startBaseera(env) {
  const probe = http.createServer(), port = await listen(probe); await new Promise(r => probe.close(r));
  const dir = await mkdtemp(join(tmpdir(), 'baseera-'));
  const p = spawn(process.execPath, [fileURLToPath(new URL('../local-server.mjs', import.meta.url))],
    { env: { PATH: process.env.PATH, PORT: port, BASEERA_STORE_FILE: join(dir, 'store.json'), ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  p.log = ''; p.stderr.on('data', d => p.log += d);
  await new Promise((ok, no) => { p.stdout.once('data', ok); p.once('exit', () => no(new Error('server stopped: ' + p.log))); });
  const url = 'http://127.0.0.1:' + port;
  const call = async (path, { cookie, body, method, headers } = {}) => {
    const r = await fetch(url + path, { method: method || (body ? 'POST' : 'GET'), body: body && JSON.stringify(body), headers: { ...(body && { 'Content-Type': 'application/json' }), ...(cookie && { cookie }), ...headers } });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
    return { status: r.status, json, text, headers: r.headers };
  };
  const login = async id => { const u = USERS.find(x => x.id === id); const r = await call('/api/traccar?p=/session', { body: { email: u.email, password: u.password } }); return r.headers.get('set-cookie').split(';')[0]; };
  return { url, call, login, log: () => p.log, stop: () => p.kill() };
}

// Every migration in order, as one SQL text
export async function migrations() {
  const dir = new URL('../db/migrations/', import.meta.url);
  return (await Promise.all((await readdir(dir)).filter(f => f.endsWith('.sql')).sort().map(f => readFile(new URL(f, dir), 'utf8')))).join('\n');
}
// A separate, empty PostgreSQL database for one test file, so test files can run at the same time
export async function freshDatabase(url, name) {
  const { default: pg } = await import('pg');
  const admin = new pg.Client({ connectionString: url }); await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${name}`); await admin.query(`CREATE DATABASE ${name}`); await admin.end();
  const u = new URL(url); u.pathname = '/' + name;
  const c = new pg.Client({ connectionString: u.toString() }); await c.connect(); await c.query(await migrations()); await c.end();
  return u.toString();
}

// Registers Traccar device 1 (IMEI 350000000000014) to a company in the device registry, as the Baseera team does before a
// company may calibrate its weight sensor (review finding 87). `json` is the test's checked call, `admin` the staff cookie.
export async function registerDevice1(json, admin, tenantId) {
  const reg = body => json(admin, '/api/registry', body);
  const dev = (await reg({ op: 'saveDevice', device: { imei: '350000000000014', model: 'FMC130' } })).device.id;
  await reg({ op: 'link' });
  await reg({ op: 'move', deviceId: dev, to: 'assigned', tenantId });
  return dev;
}
