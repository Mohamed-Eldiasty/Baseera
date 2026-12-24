// A tiny stand-in for Traccar + a throw-away Baseera server.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const USERS = [
  { id: 1, name: 'Admin', email: 'admin@test', password: 'pw-test-1', administrator: true, devices: [1, 2] },
  { id: 2, name: 'Company A', email: 'a@test', password: 'pw-test-2', administrator: false, devices: [1] },
  { id: 3, name: 'Company B', email: 'b@test', password: 'pw-test-3', administrator: false, devices: [2] },
  { id: 4, name: 'Viewer A', email: 'v@test', password: 'pw-test-4', administrator: false, readonly: true, devices: [1] }];
const DEVICES = [{ id: 1, name: 'Truck A1', uniqueId: '350000000000001', status: 'online', attributes: { customer: 'Company A' } },
  { id: 2, name: 'Truck B1', uniqueId: '350000000000002', status: 'offline', attributes: { customer: 'Company B' } }];

const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(s.address().port)));
export async function startTraccar() {
  const seen = [], pub = ({ password, devices, ...u }) => u;
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const u = new URL(req.url, 'http://x'); seen.push(req.method + ' ' + u.pathname);
    const send = (c, o, h = {}) => { res.writeHead(c, { 'Content-Type': 'application/json', ...h }); res.end(JSON.stringify(o)); };
    const basic = Buffer.from((req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString();
    const me = USERS.find(x => 'sess' + x.id + '.node0' === (req.headers.cookie || '').match(/JSESSIONID=([^;]+)/)?.[1] || x.email + ':' + x.password === basic);
    if (u.pathname === '/hook') { server.hooks.push(JSON.parse(body)); return send(200, {}); }
    if (u.pathname === '/api/session') {
      if (req.method === 'POST') { const f = new URLSearchParams(body), x = USERS.find(x => x.email === f.get('email') && x.password === f.get('password'));
        return x ? send(200, pub(x), { 'Set-Cookie': `JSESSIONID=sess${x.id}.node0; Path=/` }) : send(401, {}); }
      return me ? send(200, pub(me)) : send(404, {});
    }
    if (u.pathname === '/api/server') return send(200, { version: 'test' });
    if (!me) return send(401, {});
    if (u.pathname === '/api/devices') return send(200, DEVICES.filter(d => me.devices.includes(d.id)));
    if (u.pathname === '/api/users') return send(200, me.administrator ? USERS.map(pub) : [pub(me)]);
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
