// Finding 142 (review of #80, Jan 2, 2027): repDaily was declared twice in app.html's main script. Function declarations are
// hoisted, so the later one won and the summary, utilisation and driver reports called the wrong one: the daily summary was
// never asked for and hours over several days stayed "—". The report tests slice single functions out of the page, so they
// could not see it. These tests work on the whole main script as the browser runs it. Fake data only; nothing leaves this machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
const at = app.indexOf('<script>/* Baseera Platform'), start = app.indexOf('>', at) + 1, end = app.indexOf('</script>', start);
const core = app.slice(start, end);
const lineOf = i => app.slice(0, start + i).split('\n').length;

// Every function declaration becomes a let of the same name. V8 then refuses two in one scope, and only in one scope:
// the same name inside two different functions stays allowed, as it is in the page.
const DECL = /(^|[;{}\n]\s*)function\s+([A-Za-z_$][\w$]*)\s*\(/g;
function sameScopeDuplicate(code) {
  const conv = code.replace(DECL, (m, pre, name) => pre + 'let ' + name + '=function ' + name + '(');
  try { new vm.Script(conv); return null } catch (e) {
    const m = /Identifier '([^']+)' has already been declared/.exec(e.message);
    if (!m) throw e;
    return m[1];
  }
}

test('the check itself sees a name declared twice in one scope, and not the same name in two functions', () => {
  assert.equal(sameScopeDuplicate('(function(){function a(){return 1}\nfunction b(){}\nfunction a(){return 2}})();'), 'a');
  assert.equal(sameScopeDuplicate('(function(){function a(){function done(){}}\nfunction b(){function done(){}}})();'), null);
  assert.ok((core.match(DECL) || []).length > 300, 'the main script was found and read');
});

test('no function is declared twice in the same scope of the main script', () => {
  const name = sameScopeDuplicate(core);
  if (name) {
    const where = [...core.matchAll(new RegExp('(^|[;{}\\n]\\s*)function\\s+' + name.replace(/\$/g, '\\$') + '\\s*\\(', 'g'))].map(m => lineOf(m.index + m[1].length));
    assert.fail('function ' + name + ' is declared more than once in one scope (app.html lines ' + where.join(', ') + '); the later one wins');
  }
});

// The whole main script, run with stand-ins for the browser, the way the page runs it. It hands back the functions the
// page really ends up with after hoisting, and every request it sends.
function page() {
  const close = core.lastIndexOf('})();');
  const code = core.slice(0, close) + ';globalThis.__page={liveRep:liveRep,S:S,dshAlerts:dshAlerts,dAlLive:dAlLive,rows:function(r){DSH.rows=r},unit:function(u){byId[\'L\'+u.devId]=u}};' + core.slice(close);
  const any = () => { const f = function () { return p }; const p = new Proxy(f, {
    get(t, k) { if (k === Symbol.toPrimitive) return () => ''; if (k === 'then') return undefined; if (k === 'length') return 0; return p },
    set() { return true }, apply() { return p }, construct() { return p }, has() { return true } }); return p };
  const store = {}, reqs = [];
  const answer = json => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(json), text: () => Promise.resolve(JSON.stringify(json)), headers: { get: () => null } });
  const ctx = { console, Promise, Object, Math, Date, String, Number, Array, JSON, RegExp, Error, URLSearchParams, URL, Symbol, Map, Set, isNaN, parseFloat, parseInt, encodeURIComponent, decodeURIComponent,
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, requestAnimationFrame: () => 0,
    localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v) }, removeItem: k => { delete store[k] } },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: any(), history: any(), L: any(), navigator: { language: 'ar', userAgent: 'node' },
    location: { hash: '', search: '', pathname: '/app.html', href: 'http://test/app.html', origin: 'http://test' },
    matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }), addEventListener() {}, removeEventListener() {},
    fetch: url => { url = String(url); reqs.push(url); return answer(/daily=true/.test(url) ? [] : url.includes('/reports/') ? [{ deviceId: 1, deviceName: 'T1', distance: 1000, engineHours: 0, startHours: 0, endHours: 0 }] : []) } };
  ctx.window = ctx; ctx.self = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  assert.ok(ctx.__page && typeof ctx.__page.liveRep === 'function', 'the main script ran to its end');
  ctx.__page.S.useKey = false;
  return { P: ctx.__page, reqs };
}
const DAY = 864e5, T0 = Date.parse('2026-12-28T21:00:00Z');
const daily = reqs => reqs.filter(u => u.includes(encodeURIComponent('/reports/summary')) && /daily=true/.test(u));

for (const type of ['summary', 'util', 'driver']) test('the ' + type + ' report over three days asks the server for the daily summary', async () => {
  const { P, reqs } = page(); reqs.length = 0;
  await P.liveRep(type, { from: T0, to: T0 + 3 * DAY, days: [1, 2, 3] }, [{ devId: 1 }, { devId: 2 }]);
  assert.equal(daily(reqs).length, 1, 'one daily request went out: ' + reqs.join(' '));
  assert.match(daily(reqs)[0], /deviceId=1&deviceId=2/);
});

test('over one day the daily summary is not asked for, and the fuel report never asks for it', async () => {
  const { P, reqs } = page(); reqs.length = 0;
  await P.liveRep('summary', { from: T0, to: T0 + DAY, days: [1] }, [{ devId: 1 }]);
  await P.liveRep('fuel', { from: T0, to: T0 + 3 * DAY, days: [1, 2, 3] }, [{ devId: 1 }]);
  assert.equal(daily(reqs).length, 0, reqs.join(' '));
  assert.ok(reqs.some(u => u.includes(encodeURIComponent('/reports/summary'))), 'the period summary itself was asked for');
});

// Finding 138: the replay's «إلى (اختياري)» box opened on today's date in a fresh page and by a link, where live opens it empty.
test('the replay\'s "to (optional)" date opens empty and keeps its latest date of today', () => {
  assert.doesNotMatch(core, /\$\('#rpD2'\)\.value=ymd\(|\.value=\$\('#rpD2'\)\.value=ymd\(/, 'nothing fills it with today');
  assert.match(core, /\$\('#rpD'\)\.value=ymd\(Date\.now\(\)\);\$\('#rpD2'\)\.value='';\$\('#rpD'\)\.max=\$\('#rpD2'\)\.max=ymd\(Date\.now\(\)\)/);
});

// Finding 144: the dashboard's «آخر التنبيهات (24 ساعة)» listed status events and ignition events of vehicles whose
// ignition reading does not follow the key, which its counter left out. Both now come from one filter.
test('the dashboard\'s alert list and its counter come from one filter', () => {
  const { P } = page();
  P.unit({ devId: 1, name: 'Key right', live: { engine: { source: 'ignition' } } });
  P.unit({ devId: 2, name: 'Key always on', live: { engine: { source: 'none' } } });
  const t = '2026-12-31T08:00:00Z';
  P.rows([{ deviceId: 1, type: 'ignitionOn', eventTime: t }, { deviceId: 2, type: 'ignitionOn', eventTime: t },
    { deviceId: 2, type: 'deviceOverspeed', eventTime: t }, { deviceId: 1, type: 'deviceOnline', eventTime: t }, { deviceId: 1, type: 'deviceMoving', eventTime: t }]);
  assert.deepEqual(P.dshAlerts().map(e => e.deviceId + ':' + e.type), ['1:ignitionOn', '2:deviceOverspeed']);
  assert.deepEqual({ ...P.dAlLive() }, { ignitionOn: 1, deviceOverspeed: 1 });
  assert.match(core, /var ev=dshAlerts\(\),hl=dshHealth\(\)/, 'the list takes its first 8 from the same filtered rows');
});
