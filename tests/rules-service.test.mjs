// The rules judged round the clock, end to end: each company's rules kept on the server, the rules service reading them,
// alerts kept once in the right company's log and sent once. Every company, device and reading here is MADE UP for the test;
// no real number is messaged (sending goes to the test's own webhook).
// Run with: npm test   and   TEST_DATABASE_URL=postgres://... npm test   (creates and replaces a database named baseera_rules_test)
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startTraccar, startBaseera, freshDatabase } from './helpers.mjs';

const MIN = 60000;

async function suite(t, env) {
  const traccar = await startTraccar(); traccar.hooks = [];
  const s = await startBaseera({ TRACCAR_URL: 'http://127.0.0.1:' + traccar.port, FORWARD_SECRET: 'fwd', ALERT_WEBHOOK: `http://127.0.0.1:${traccar.port}/hook`,
    TRACCAR_ADMIN_USER: 'admin@test', TRACCAR_ADMIN_PASS: 'pw-test-1', ...env });
  t.after(() => { s.stop(); traccar.close(); });
  const [admin, a, b, disp] = await Promise.all([1, 2, 3, 5].map(s.login));
  const json = async (cookie, path, body) => { const r = await s.call(path, { cookie, body }); assert.equal(r.status, 200, path + ' ' + JSON.stringify(r.json)); return r.json; };
  const reg = body => json(admin, '/api/registry', body);
  const hook = (body, q = '') => s.call('/api/events-hook?secret=fwd' + q, { body });
  const sent = () => traccar.hooks.length;
  const now = Date.now(), day = new Date(now - 86400000).toISOString(), to = new Date(now + 86400000).toISOString();
  const events = cookie => json(cookie, `/api/vehicles?events=1&from=${day}&to=${to}`);
  const rule = (id, type, deviceId, attributes = {}) => ({ source: 'rules', id, event: { type, deviceId, eventTime: new Date(now).toISOString(), attributes },
    device: { id: deviceId, name: 'Made-up truck ' + deviceId, attributes: {} }, position: null });
  let coA, coB;

  await t.test('two made-up companies, one made-up device each', async () => {
    coA = (await json(admin, '/api/tenants', { op: 'save', tenant: { name: 'Made-up Co A' } })).id;
    coB = (await json(admin, '/api/tenants', { op: 'save', tenant: { name: 'Made-up Co B' } })).id;
    for (const [userId, tenantId, role] of [[2, coA, 'tenant_admin'], [5, coA, 'dispatcher'], [3, coB, 'tenant_admin']])
      await json(admin, '/api/tenants', { op: 'member', userId, tenantId, role });
    for (const [imei, co, user, n] of [['350000000000014', coA, a, 1], ['350000000000022', coB, b, 2]]) {
      const dev = (await reg({ op: 'saveDevice', device: { imei, model: 'FMC130' } })).device.id;
      const sim = (await reg({ op: 'saveSim', sim: { iccid: '899660123456789012' + n, msisdn: '055000000' + n } })).sim.id;
      await reg({ op: 'attachSim', deviceId: dev, simId: sim });
      await reg({ op: 'link' });
      const asset = (await json(user, '/api/registry', { op: 'saveAsset', asset: { name: 'truck ' + n, plate: 'TST ' + n } })).asset;
      await reg({ op: 'move', deviceId: dev, to: 'assigned', tenantId: co });
      await reg({ op: 'move', deviceId: dev, to: 'installed', assetId: asset.id });
      await reg({ op: 'move', deviceId: dev, to: 'active' });
    }
  });

  await t.test('each company reads and saves only its own rules; only its admin or fleet manager saves', async () => {
    const mine = await json(a, '/api/alertrules');
    assert.deepEqual([mine.canEdit, mine.rules.idle.v, mine.saved], [true, 10, null]);
    assert.equal((await json(disp, '/api/alertrules')).canEdit, false);
    assert.equal((await s.call('/api/alertrules', { cookie: disp, body: { rules: { idle: { on: true, v: 1 } } } })).status, 403);
    const staff = await s.call('/api/alertrules', { cookie: admin });
    assert.deepEqual([staff.status, staff.json.staff, staff.json.rules], [200, true, undefined], 'platform staff have no company rules, only the service\'s state');
    assert.equal((await s.call('/api/alertrules', { cookie: admin, body: { rules: {} } })).status, 403);
    assert.equal((await s.call('/api/alertrules')).status, 401);
    assert.equal((await s.call('/api/alertrules', { cookie: a, body: { rules: [1] } })).status, 400);
    const r = await json(a, '/api/alertrules', { rules: { idle: { on: true, v: 5 }, lowVolt: { on: true, v24: 24 }, harsh: { on: true }, geo: { on: true } } });
    assert.deepEqual([r.rules.idle.v, r.rules.lowVolt.v24, 'harsh' in r.rules], [5, 24, false]);
    assert.equal((await json(b, '/api/alertrules')).rules.idle.v, 10, 'B does not see A\'s rules');
  });

  await t.test('the rules service needs the secret, and reads only companies with saved rules', async () => {
    assert.equal((await s.call('/api/events-hook?rules=1')).status, 401);
    assert.equal((await s.call('/api/events-hook?rules=1', { headers: { 'x-forward-secret': 'nope' } })).status, 401);
    const r = await s.call('/api/events-hook?rules=1&dry=1', { headers: { 'x-forward-secret': 'fwd' } });
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.json.companies), [String(coA)]);
    assert.deepEqual(r.json.devices, { 1: coA });
    assert.equal(r.json.companies[coA].idle.v, 5);
  });

  await t.test('while only a trial run reads the rules, the receiver\'s own offline alert is still sent', async () => {
    const n = sent();
    assert.equal((await hook({ event: { id: 7001, type: 'deviceOffline', deviceId: 1, eventTime: new Date(now).toISOString() }, device: { id: 1, name: 'x' } })).status, 200);
    assert.equal(sent(), n + 1);
  });

  await t.test('a rule alert is kept in its company\'s log and sent once, however often it is posted', async () => {
    const n = sent();
    const r1 = await hook(rule('1:ruleIdle:1700000000000', 'ruleIdle', 1, { minutes: 12, volts: 28.1 }));
    assert.equal(r1.status, 200); assert.equal(r1.json.ok, true);
    assert.equal(sent(), n + 1);
    assert.match(traccar.hooks.at(-1).text, /تشغيل المحرك والمركبة واقفة \(12 دقيقة\)/);
    const r2 = await hook(rule('1:ruleIdle:1700000000000', 'ruleIdle', 1, { minutes: 12 }));
    assert.deepEqual([r2.status, r2.json.duplicate], [200, true]);
    assert.equal(sent(), n + 1, 'not sent again');
    const ea = (await events(a)).events.filter(e => e.type === 'ruleIdle');
    assert.equal(ea.length, 1);
    assert.equal((await events(b)).events.filter(e => e.type === 'ruleIdle').length, 0, 'company B does not see it');
  });

  await t.test('a device whose company saved no rules gets no rule alert', async () => {
    const n = sent();
    const r = await hook(rule('2:ruleSilent:1700000000000', 'ruleSilent', 2, { minutes: 40 }));
    assert.deepEqual([r.status, r.json.skipped], [200, 'no company rules']);
    assert.equal(sent(), n);
    assert.equal((await events(b)).events.filter(e => e.type === 'ruleSilent').length, 0);
  });

  await t.test('rule types come only from the rules service, with a well-formed id', async () => {
    assert.equal((await hook({ event: { id: 5, type: 'ruleIdle', deviceId: 1 }, device: { id: 1 } })).status, 400);
    assert.equal((await hook({ ...rule('1:ruleIdle:1', 'alarm', 1) })).status, 400);
    assert.equal((await hook(rule('1:ruleIdle:<x>', 'ruleIdle', 1))).status, 400);
  });

  await t.test('once the service runs, the receiver\'s own offline and overspeed alerts are kept but not sent twice', async () => {
    assert.equal((await s.call('/api/events-hook?rules=1', { headers: { 'x-forward-secret': 'fwd' } })).status, 200);
    const n = sent();
    const r = await hook({ event: { id: 7002, type: 'deviceOffline', deviceId: 1, eventTime: new Date(now).toISOString() }, device: { id: 1, name: 'x' } });
    assert.deepEqual([r.status, r.json.why], [200, 'company rule']);
    assert.equal(sent(), n);
    assert.equal((await events(a)).events.filter(e => e.type === 'deviceOffline').length, 2, 'still in the log');
    // company B saved no rules: the receiver's own alert still goes out for its device
    await hook({ event: { id: 7003, type: 'deviceOffline', deviceId: 2, eventTime: new Date(now).toISOString() }, device: { id: 2, name: 'y' } });
    assert.equal(sent(), n + 1);
  });

  await t.test('a vehicle the service cannot read is linked to its read-only account, and what is not linked shows as a warning', async () => {
    const link = (missing, secret = 'fwd') => s.call('/api/events-hook?link=1', { body: { missing }, headers: { 'x-forward-secret': secret } });
    const reader = { id: 9, name: 'Rules service', email: 'rules-reader@localhost', password: 'pw-r', administrator: false, readonly: true, deviceReadonly: true, devices: [] };
    assert.equal((await link([1], 'nope')).status, 401);
    traccar.moreUsers = [{ ...reader, readonly: false }];
    let r = await link([1]);
    assert.deepEqual([r.status, r.json.linked, r.json.missing], [200, 0, [1]], 'never linked to an account that can change things');
    assert.match(r.json.error, /missing/);
    traccar.moreUsers = [reader]; traccar.failLink = [1];
    r = await link([1, 2, 999]);
    assert.deepEqual([r.json.linked, r.json.missing], [0, [1]], 'only vehicles of a company with rules, and 999 is not the platform\'s');
    assert.deepEqual([(await json(a, '/api/alertrules')).service, (await json(b, '/api/alertrules')).service.missing].map(x => x.missing ?? x), [1, 0]);
    assert.equal((await json(a, '/api/alertrules')).service.running, true);
    assert.equal((await json(admin, '/api/alertrules')).service.missing, 1, 'platform staff see it too');
    traccar.failLink = [];
    r = await link([1]);
    assert.deepEqual([r.json.linked, r.json.missing, reader.devices], [1, [], [1]]);
    assert.equal((await json(a, '/api/alertrules')).service.missing, 0, 'the warning goes once it is linked');
    reader.devices.length = 0;
  });

  await t.test('geofence: the company switch and each area\'s own boxes are kept', async () => {
    const gf = (id, type, attributes) => hook({ event: { id, type, deviceId: 1, eventTime: new Date(now).toISOString() }, device: { id: 1, name: 'x' }, geofence: { name: 'Made-up yard', attributes } });
    let n = sent();
    await gf(7101, 'geofenceEnter', {}); assert.equal(sent(), n + 1);
    await gf(7102, 'geofenceExit', { alertExit: false }); assert.equal(sent(), n + 1, 'area exit box off');
    await json(a, '/api/alertrules', { rules: { idle: { on: true, v: 5 }, geo: { on: false } } });
    n = sent(); await gf(7103, 'geofenceEnter', {}); assert.equal(sent(), n, 'company geofence alerts off');
  });

  await t.test('the rules service, end to end against a made-up receiver: an alert once, nothing old after a restart', async () => {
    const dev = { id: 1, name: 'Made-up truck 1', uniqueId: '350000000000014', category: 'truck', lastUpdate: null, attributes: { engineSource: 'in1' } };
    let at = 0, kmh = 0, hideOne = false;
    const fake = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://x');
      if (req.headers.authorization !== 'Basic ' + Buffer.from('reader:pw').toString('base64')) { res.writeHead(401); return res.end(); }
      dev.lastUpdate = new Date(at).toISOString();
      const p = { id: at, deviceId: 1, valid: true, latitude: 26.4, longitude: 50.1, speed: kmh / 1.852, deviceTime: new Date(at).toISOString(), attributes: { in1: true, power: 28.2 } };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      const other = { id: 2, name: 'B', category: 'truck', lastUpdate: new Date().toISOString(), attributes: {} };
      res.end(JSON.stringify(u.pathname === '/api/devices' ? (hideOne ? [other] : [dev, other]) : u.pathname === '/api/positions' ? (hideOne ? [] : [p]) : []));
    });
    await new Promise(r => fake.listen(0, '127.0.0.1', r)); t.after(() => fake.close());
    const once = dir => new Promise((ok, no) => {
      const p = spawn(process.execPath, [fileURLToPath(new URL('../scripts/rules-worker.mjs', import.meta.url))], { env: { PATH: process.env.PATH, ONCE: '1',
        RECEIVER_URL: 'http://127.0.0.1:' + fake.address().port, RECEIVER_USER: 'reader', RECEIVER_PASS: 'pw', SITE: s.url, FORWARD_SECRET: 'fwd', STATE_DIR: dir } });
      let out = ''; p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d);
      p.on('exit', c => c === 0 ? ok(out) : no(new Error(out)));
    });
    const dir = await mkdtemp(join(tmpdir(), 'rules-worker-')), n = sent();
    at = Date.now() - 9 * MIN; await once(dir);        // first look: standing with the engine running since 9 minutes ago
    assert.equal(sent(), n);
    at = Date.now() - 3 * MIN; let out = await once(dir);   // 6 minutes of idle, over the company's 5
    assert.equal(sent(), n + 1, out);
    assert.match(traccar.hooks.at(-1).text, /تشغيل المحرك والمركبة واقفة \(6 دقيقة\)/);
    at = Date.now() - MIN; await once(dir);            // the same idle: not again, also after the service restarts
    await once(dir);
    assert.equal(sent(), n + 1);
    assert.equal((await events(a)).events.filter(e => e.type === 'ruleIdle').length, 2, 'this one and the one posted by hand above');
    const st = JSON.parse(await readFile(join(dir, 'state.json'), 'utf8'));
    assert.ok(st.devices[1] && !st.devices[2], 'only devices of a company with rules are judged');
    // a fresh start with nothing remembered, in the middle of a speeding episode: taken as sent, not sent
    const dir2 = await mkdtemp(join(tmpdir(), 'rules-worker-'));
    at = Date.now() - 30000; kmh = 130; out = await once(dir2);
    assert.match(out, /taken as sent/);
    at = Date.now() - 10000; await once(dir2);
    assert.equal(sent(), n + 1, 'no old alert after a start');
    at = Date.now() - 5000; kmh = 50; await once(dir2);
    at = Date.now(); kmh = 120; await once(dir2);
    assert.equal(sent(), n + 2, 'a new episode is sent');
    assert.match(traccar.hooks.at(-1).text, /تجاوز حد السرعة \(120 كم\/س، الحد 90\)/);
    // a vehicle added from the platform that its receiver account cannot read yet: the platform links it, no step on the server
    hideOne = true; out = await once(dir2);
    assert.match(out, /vehicles this service could not read: 1 linked now: 1/);
    assert.deepEqual(traccar.moreUsers[0].devices, [1]);
    hideOne = false;
  });
}

test('rules service: JSON file', t => suite(t, {}));
test('rules service: PostgreSQL', { skip: !process.env.TEST_DATABASE_URL && 'TEST_DATABASE_URL not set' }, async t =>
  suite(t, { DATABASE_URL: await freshDatabase(process.env.TEST_DATABASE_URL, 'baseera_rules_test') }));
