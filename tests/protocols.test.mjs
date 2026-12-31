// The Devices and protocols screen (Dec 31 work order, item 3): every protocol the receiver decodes, searchable by maker,
// model, protocol and port, with how to point a device. Which ports are open on a server is never written in the repo:
// the screen says a protocol receives only when the account's own latest positions arrived on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
const src = readFileSync(new URL('../assets/protocols.js', import.meta.url), 'utf8');
const data = (() => { const w = {}; vm.runInNewContext(src, { window: w }); return JSON.parse(JSON.stringify(w.BASEERA_PROTOCOLS)); })();
const row = n => data.rows.find(r => r[0] === n);

test('the list holds the 269 protocols with their default ports and the known device models', () => {
  assert.equal(data.rows.length, 269);
  assert.equal(new Set(data.rows.map(r => r[0])).size, 269, 'each protocol once');
  data.rows.forEach(r => {
    assert.ok(Number.isInteger(r[1]) && r[1] >= 0, r[0]);
    assert.ok(['t', 'u', 'tu', 's'].includes(r[2]), r[0]);
    assert.ok([0, 1, 2].includes(r[3]), r[0]);
    assert.ok(Array.isArray(r[5]), r[0]);
  });
  assert.deepEqual(row('teltonika').slice(0, 4), ['teltonika', 5027, 'tu', 2]);
  assert.deepEqual(row('gt06').slice(0, 2), ['gt06', 5023]);
  assert.deepEqual(row('jt808').slice(0, 2), ['jt808', 5015]);
  assert.deepEqual(row('orbcomm').slice(0, 3), ['orbcomm', 0, 's'], 'the one protocol where the server connects out');
  assert.deepEqual(data.rows.filter(r => r[3] === 2).map(r => r[0]).sort(), ['gt06', 'jt808', 'teltonika'], 'only the three we tried');
  ['Teltonika FMC130', 'Teltonika FMC650', 'Jimi JC450'].forEach(m => assert.ok(data.rows.some(r => r[5].includes(m)), m));
  assert.ok(data.rows.reduce((n, r) => n + r[5].length, 0) > 2000);
});

test('no device name carries the tracking engine name, and the file says nothing about open ports', () => {
  data.rows.forEach(r => r[5].forEach(m => assert.doesNotMatch(m, /traccar/i, m)));
  assert.doesNotMatch(src, /port is open|open port|ports open|مفتوح/i);
});

test('the screen is on the menu, has its own section and renders by its id', () => {
  assert.match(app, /\['protocols','الأجهزة والبروتوكولات المدعومة','Supported devices and protocols'\]/);
  assert.match(app, /'driverapp','protocols'\]\.forEach\(addView\)/);
  assert.match(app, /case 'protocols':rProtocols\(full\);break;/);
  assert.match(app, /protocols:'<circle/);
  assert.match(app, /var still=\[[^\]]*'protocols'\]/, 'a refresh tick does not reload the catalogue');
});

// The search, filters and connect steps run in a small sandbox with the page helpers they need.
function sandbox() {
  const block = app.slice(app.indexOf('var PR={q:'), app.indexOf('function rProtocols('));
  const ctx = { S: { source: 'live', via: 'session', lang: 'ar' }, GEN: 1, T: (a, b) => b, num: String, esc: s => String(s).replace(/</g, '&lt;'),
    chipH: (c, t) => '<span class="chip ' + c + '">' + t + '</span>', fDT: t => new Date(t).toISOString(), ls: () => null, window: {} };
  vm.runInNewContext(block, ctx);
  return ctx;
}

test('searching finds a protocol by maker, model, protocol name or port', () => {
  const c = sandbox(), names = q => { c.PR.q = q; return c.prRows(data.rows, null).map(r => r[0]); };
  assert.ok(names('FMC130').includes('teltonika'));
  assert.ok(names('concox').includes('gt06'));
  assert.ok(names('queclink').includes('gl200'));
  assert.ok(names('5027').includes('teltonika'));
  assert.ok(names('h02').includes('h02'));
  assert.deepEqual(names('no such device zzz'), []);
  c.PR.q = ''; c.PR.tr = 'udp';
  assert.ok(c.prRows(data.rows, null).every(r => r[2].includes('u')));
  c.PR.tr = ''; c.PR.lv = 'tried';
  assert.equal(c.prRows(data.rows, null).length, 3);
});

test('a protocol shows as receiving only when the account\'s own positions arrived on it', () => {
  const c = sandbox(), now = Date.now();
  const lv = { by: { teltonika: { n: 4, last: now - 6e4, dev: {} }, gt06: { n: 1, last: now - 3 * 864e5, dev: {} } } };
  c.PR.q = ''; c.PR.tr = ''; c.PR.lv = 'recv';
  assert.deepEqual(c.prRows(data.rows, lv).map(r => r[0]).sort(), ['gt06', 'teltonika']);
  assert.match(c.prRecv(lv.by.teltonika), /Receiving now: 4 devices/);
  assert.match(c.prRecv(lv.by.gt06), /Last data /, 'old data is not called receiving');
  assert.equal(c.prRecv(undefined), '', 'no data says nothing either way about the port');
  c.PR.lv = '';
  const h = c.prList(data.rows, lv);
  assert.match(h, /Results: <b>269<\/b>/);
  assert.match(h, /id="prMore"/, 'a long list comes in pages');
});

test('the connect steps use the company server address and the protocol port, and say what was not tried', () => {
  const c = sandbox();
  const t = c.prHow(row('teltonika'), { host: 'gps.example.com', apn: 'jawalnet.com.sa' });
  assert.match(t, /gps\.example\.com/);
  assert.match(t, /setparam 2001:jawalnet\.com\.sa;2004:gps\.example\.com;2005:5027;2006:0/);
  assert.match(t, /Codec JSON is not read/);
  assert.match(t, /not with a real device/);
  const g = c.prHow(row('gt06'), { host: 'gps.example.com' });
  assert.match(g, /SERVER,1,gps\.example\.com,5023,0#/);
  const none = c.prHow(row('meitrack'), null);
  assert.match(none, /Not set yet/, 'no address in Settings is said plainly');
  assert.match(none, /5020/);
  assert.match(none, /Try it with a real device before any customer/);
  assert.match(c.prHow(row('orbcomm'), null), /no port/);
  const mi = c.prList(data.rows.filter(r => r[0] === 'gt06'), null);
  c.PR.q = 'vl863';
  assert.match(c.prList(data.rows, null), /GT06 or JT808\?/, 'the unconfirmed Jimi model says so');
  assert.ok(mi);
});
