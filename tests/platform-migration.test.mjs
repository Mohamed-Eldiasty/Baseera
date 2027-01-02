// Moving the old platform (platform.html) into the unified one (app.html): SIM cards, links between the two, the migration map.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { simFrom, vehicleFrom } from '../api/_tracking.js';
import { ROLES, canChangeTraccar } from '../api/_roles.js';

const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const legacy = readFileSync(new URL('../assets/platform-app.js', import.meta.url), 'utf8');
const doc = readFileSync(new URL('../docs/platform-migration.md', import.meta.url), 'utf8');
const fnOf = name => { const at = app.indexOf('function ' + name + '('); assert.ok(at > 0, name); return app.slice(at, app.indexOf('\n', at)); };
const J = x => JSON.stringify(x);

test('SIM facts come from the device in Traccar as entered, and nothing is made up when they are missing', () => {
  assert.equal(J(simFrom({ phone: ' 0570000000 ', attributes: { simOperator: 'Sample operator', simIccid: 8996600000000000012, simRenewal: '2027-12-31' } })),
    J({ phone: '0570000000', operator: 'Sample operator', iccid: '8996600000000000000', renewal: '2027-12-31' }));
  assert.equal(J(simFrom({ attributes: { simOperator: { x: 1 }, simIccid: '', simRenewal: '   ' } })), J({ phone: null, operator: null, iccid: null, renewal: null }));
  assert.equal(J(simFrom(null)), J({ phone: null, operator: null, iccid: null, renewal: null }));
  assert.equal(simFrom({ phone: 'x'.repeat(200) }).phone.length, 40, 'long text is cut');
  const v = vehicleFrom({ id: 1, name: 'Sample 1', status: 'online', phone: '0500', attributes: { simOperator: 'Op' } }, null);
  assert.equal(J(v.sim), J({ phone: '0500', operator: 'Op', iccid: null, renewal: null }), 'api/vehicles carries the SIM facts');
  assert.match(readFileSync(new URL('../api/fleet.js', import.meta.url), 'utf8'), /phone: device\.phone \|\| null,\n    sim: simFrom\(device\),/, 'and so does /api/fleet');
});

test('the SIM cards screen shows live SIM facts as recorded, sorts by renewal, and labels the simulation', () => {
  const ctx = { Date, units: [], ymd: d => new Date(d).toISOString().slice(0, 10) };
  vm.createContext(ctx);
  vm.runInContext(app.slice(app.indexOf('function simDays('), app.indexOf('function rSims(')) + ';this.simRows=simRows;this.simDays=simDays;', ctx);
  const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  ctx.units = [
    { name: 'B', live: { sim: { phone: '0501', operator: 'Op A', iccid: null, renewal: day(90) } } },
    { name: 'A', live: { sim: { phone: null, operator: null, iccid: null, renewal: null } } },
    { name: 'C', live: { sim: { phone: '0503', operator: 'Op B', iccid: '8996', renewal: day(-3) } } },
    { name: 'D', live: {} },
  ];
  const rows = ctx.simRows();
  assert.equal(J(rows.map(r => r.u.name)), J(['C', 'B', 'A', 'D']), 'expired first, then by renewal, then the ones with no date by name');
  assert.equal(J(rows.map(r => r.days == null ? null : Math.sign(r.days))), J([-1, 1, null, null]));
  assert.equal(J([rows[2].op, rows[2].iccid, rows[2].ren, rows[2].phone]), J([null, null, null, null]), 'a live device with nothing recorded shows nothing');
  assert.equal(ctx.simDays('not a date'), null);
  ctx.units = [{ name: 'S1', sim: '+966500000000' }, { name: 'S2', sim: '+966500000001' }];
  const sim = ctx.simRows();
  assert.equal(sim.every(r => r.op && r.ren), true, 'the simulation has sample operators and dates');
  const r0 = app.indexOf('function rSims('), r = app.slice(r0, app.indexOf('/* ---------- Overrides', r0));
  assert.match(r, /S\.source==='live'\?T\('كما سُجّلت في بيانات كل جهاز','As recorded in each device\\'s details'\):T\('بيانات محاكاة','Simulated data'\)/);
  assert.match(r, /csv\('sims'/, 'the list exports');
  assert.match(app, /phone:v\.sim&&v\.sim\.phone\|\|'',sim:v\.sim\|\|null,/, 'a signed-in account reads the same SIM facts');
  assert.equal((app.match(/\['sims','تجديد شرائح SIM','SIM renewals'\]/g) || []).length, 1, 'the screen is in the menu once, named apart from the registry\'s SIM tab');
  assert.match(app, /<section class="view" id="v-sims"><\/section>/);
  assert.match(app, /case 'sims':rSims\(\);break;/);
});

test('a link names a screen of the unified platform, and the old platform links each screen it shares to the same screen there', () => {
  assert.match(index, /function route\(\)\{var h=location\.hash\.replace\("#",""\)\.split\("\/"\);show\(h\[0\]\|\|"home",h\[1\],h\[2\]\)\}/);
  assert.match(index, /var PV=\/\^\[a-z\]\{2,12\}\$\/;/, 'only a plain screen name is passed on');
  assert.match(index, /fr\.src="\/app\.html"\+\(view\?"#"\+view:""\)/);
  assert.match(index, /if\(view&&a&&a\.go\)a\.go\(view\);applySub\(\)/, 'the screen is opened before a mode switch reloads the platform');
  const ctx = { B: { demo: false } }; vm.createContext(ctx);
  const m = legacy.slice(legacy.indexOf('  const MODERN = {'), legacy.indexOf('  function modernNote('));
  vm.runInContext(m, ctx);
  assert.equal(ctx.B.modernLink('sims'), '/#platform/live/sims');
  assert.equal(ctx.B.modernLink('history'), '/#platform/live/replay');
  assert.equal(ctx.B.modernLink('onboard'), '/#platform/live/onboard');
  assert.equal(ctx.B.modernLink('no-such-screen'), null, 'a screen with no counterpart gets no link');
  ctx.B.demo = true; assert.equal(ctx.B.modernLink('dash'), '/#platform/fleet/dash', 'the old demo opens the simulation');
  const added = (app.match(/\[([^\]]*)\]\.forEach\(addView\)/) || [])[1] || '';
  for (const v of new Set([...m.slice(0, m.indexOf('};')).matchAll(/: '([a-z]+)'/g)].map(x => x[1]))) assert.ok(app.includes('id="v-' + v + '"') || added.includes("'" + v + "'"), v + ' exists in the unified platform');
  assert.match(legacy, /await V\[k\]\(el, params\); moreBar\(el, k\); modernNote\(el, k\);/);
});

test('the migration map lists every old screen and redirects none before it is moved', () => {
  const nav = [...legacy.matchAll(/\['([a-z]+)', '[^']+', '[^']+'\]/g)].map(x => x[1]);
  assert.equal(nav.length, 22);
  for (const k of nav) assert.match(doc, new RegExp('\\(`' + k + '`\\)'), k);
  assert.match(doc, /Every old screen is now Moved, so\n  every old link, and `\/platform\.html` with no screen, opens the unified platform/);
  assert.equal([...legacy.matchAll(/location\.(replace|href\s*=)/g)].length, 1, 'the old platform sends away only from a Moved screen (see the old links test)');
});

test('device health reads only what the device last sent, and the screen is reachable from both platforms', () => {
  const ctx = { Date, T: (a, b) => a, TN: () => 'شاحنة', TYPES: { truck: { ar: 'شاحنة', en: 'Truck' } }, state: {} };
  vm.createContext(ctx);
  vm.runInContext('function cc(u){return u.s};var' + app.match(/ ALARMS=\{[^\n]*\};\n/)[0] + app.match(/var ALARM_INFO=[^\n]*\n/)[0] + app.match(/function alarmName\(c\)\{[^\n]*\n/)[0] + app.slice(app.indexOf('function devHealth('), app.indexOf('var dQ=')) + ';this.devHealth=devHealth;this.devCat=devCat;', ctx);
  const now = Date.now(), H = u => ctx.devHealth(u).map(x => x[1]);
  assert.equal(J(H({ s: 'stopped', last: now, volt: 12.6, sat: 9, live: { attributes: {} } })), J([]), 'a healthy device has no tags');
  assert.equal(J(H({ s: 'nodata', last: 0, volt: null, sat: null, live: { attributes: {} } })), J(['لم يرسل أي بيانات']), 'nothing else is said about a device that never sent');
  assert.equal(J(H({ s: 'offline', last: now - 2 * 864e5, volt: 12.4, sat: 2, live: {} })), J(['لا بيانات منذ أكثر من 24 ساعة']), 'satellites of an offline device are old news');
  assert.equal(J(H({ s: 'offline', last: now - 3600e3, live: {} })), J(['غير متصل حاليًا']));
  assert.equal(J(H({ s: 'moving', last: now, volt: 11.2, sat: 3, live: { attributes: { alarm: 'powerCut', dtcs: 'P0101' } } })),
    J(['جهد منخفض 11.2 V', 'إشارة GPS ضعيفة (3 أقمار)', 'إنذار: فصل الكهرباء', 'أكواد أعطال: P0101']));
  assert.equal(J(H({ s: 'moving', last: now, volt: 24.8, live: {} })), J([]), 'a 24 V system at 24.8 V is fine');
  assert.equal(J(H({ s: 'moving', last: now, volt: 22.1, live: {} })), J(['جهد منخفض 22.1 V']));
  assert.equal(J(H({ s: 'moving', last: now, live: { attributes: { alarm: 'somethingNew' } } })), J(['إنذار: somethingNew']), 'an unknown alarm is shown by its own name');
  assert.equal(ctx.devCat({ live: { category: 'truck' } }), 'شاحنة');
  assert.equal(ctx.devCat({ live: { category: 'default' } }), '—');
  assert.equal(ctx.devCat({ live: {} }), '—');
  const r0 = app.indexOf('function rDevices('), r = app.slice(r0, app.indexOf('/* ---------- Overrides', r0));
  assert.match(r, /live\?T\('من آخر ما أرسله كل جهاز إلى خادم التتبع','From what each device last sent to the tracking server'\):T\('بيانات محاكاة','Simulated data'\)/);
  assert.match(r, /csv\('devices'/);
  assert.equal((app.match(/\['devices','حالة الأجهزة','Device health'\]/g) || []).length, 2, 'the screen is in both navigation lists');
  assert.match(app, /<section class="view" id="v-devices"><\/section>/);
  assert.match(app, /case 'devices':rDevices\(full\);break;/);
  const ctx2 = { B: { demo: false } }; vm.createContext(ctx2);
  vm.runInContext(legacy.slice(legacy.indexOf('  const MODERN = {'), legacy.indexOf('  function modernNote(')), ctx2);
  assert.equal(ctx2.B.modernLink('devices'), '/#platform/live/devices');
  assert.match(doc, /\| Devices \(`devices`\) \| `devices` \| Moved \|/);
});

test('the readiness and change log screens read the server as the signed-in account, never with the key, and keep the no-regulator note', () => {
  const r0 = app.indexOf('var SRV={};'), r = app.slice(r0, app.indexOf('/* ---------- Overrides', r0));
  assert.match(r, /if\(S\.source!=='live'\|\|S\.via!=='session'\)\{SRV\[k\]=\{gen:GEN\};return SRV\[k\]\}/, 'nothing is fetched without a signed-in account');
  assert.match(r, /fetch\(path,\{credentials:'same-origin',cache:'no-store'/);
  assert.doesNotMatch(r, /x-dashboard-key|S\.key/, 'the access key is never sent');
  assert.match(r, /if\(g!==GEN\|\|SRV\[k\]!==me\)return;/, 'a reply for an account that signed out is dropped');
  assert.match(r, /srvLoad\('ready','api\/readiness',full\)/);
  assert.match(r, /'api\/audit\?limit=200'/);
  assert.match(r, /لا يوجد ربط مع أي جهة تنظيمية حتى الآن/, 'the readiness page says no regulator is connected');
  assert.match(r, /T\('بيانات محاكاة','Simulated data'\)/, 'the demo report is labelled');
  assert.doesNotMatch(r, /متوافق|معتمد من|compliant|certified/i, 'no compliance claims');
  for (const v of ['ready', 'audit']) { assert.match(app, new RegExp('<section class="view" id="v-' + v + '"></section>')); assert.match(app, new RegExp("case '" + v + "':r" + (v === 'ready' ? 'Ready' : 'Audit') + '\\(full\\);break;')); }
  for (const n of [/\['ready','اكتمال بيانات التسجيل','Registration data check'\]/g, /\['audit','سجل التغييرات','Change log'\]/g]) assert.equal((app.match(n) || []).length, 2, 'in both navigation lists');
  assert.match(app, /var still=\['ready','audit',/, 'a refresh tick does not fetch again');
  const ctx = { B: { demo: false } }; vm.createContext(ctx);
  vm.runInContext(legacy.slice(legacy.indexOf('  const MODERN = {'), legacy.indexOf('  function modernNote(')), ctx);
  assert.equal(ctx.B.modernLink('readiness'), '/#platform/live/ready');
  assert.equal(ctx.B.modernLink('audit'), '/#platform/live/audit');
  assert.match(doc, /\| Regulatory readiness \(`readiness`\) \| `ready`[^|]*\| Moved \|/);
  assert.match(doc, /\| Change log \(`audit`\) \| `audit` \| Moved \|/);
});

test('support tickets go to the company store as the signed-in account, and the simulation keeps them in the browser', () => {
  const r0 = app.indexOf('var TKP='), r = app.slice(r0, app.indexOf('\nvar COR=', r0) > 0 ? app.indexOf('\nvar COR=', r0) : app.indexOf('/* ---------- Overrides', r0));
  assert.match(r, /if\(live&&S\.via!=='session'\)\{\$\('#v-support'\)\.innerHTML=srvGate\(\{\}\);return\}/, 'the key alone shows a note and fetches nothing');
  assert.doesNotMatch(r, /x-dashboard-key|S\.key/, 'the access key is never sent');
  assert.match(r, /fetch\('api\/store',\{method:'POST',credentials:'same-origin'/);
  assert.match(r, /JSON\.stringify\(\{op:'put',changes:changes\}\)/);
  assert.match(r, /'api\/store\?c=tickets'\+\(more&&TK\.next\?'&before='\+encodeURIComponent\(TK\.next\):''\)/, 'older tickets are paged with the server cursor');
  assert.match(r, /if\(g!==GEN\)return;TK\.loading=false;/, 'a reply for an account that signed out is dropped');
  assert.match(r, /if\(!more&&S\.user&&S\.user\.admin\)fetch\('api\/store\?c=leads'/, 'website requests are asked for only by an administrator');
  assert.match(r, /if\(demo\)\{var D=arr\(ls\(MK\('dtp-tickets'\)\)\)/, 'the simulation keeps tickets in this browser');
  assert.match(r, /لا تصل لفريق الدعم/, 'the simulation says the ticket reaches nobody');
  assert.doesNotMatch(r, /createdAt:|respondedAt|closedAt/, 'support times are left to the server');
  // Only a system administrator, signed in, may name the customer the ticket is for; the server takes userId only from one
  assert.equal([...r.matchAll(/userId/g)].length, 2, 'userId appears only in the customer-devices lookup and the administrator\'s record');
  assert.match(r, /function tkAdmin\(\)\{return S\.source==='live'&&S\.via==='session'&&!!\(S\.user&&S\.user\.admin\)\}/);
  assert.match(r, /cu=adm&&fd\.get\('cu'\)\?\+fd\.get\('cu'\):null/);
  assert.match(r, /rec=cu\?Object\.assign\(\{\},t,\{userId:cu\}\):t/);
  assert.match(r, /filter\(function\(u\)\{return !u\.administrator&&!u\.disabled\}\)/, 'only customer accounts are offered');
  // The old screen's fallback when the company store is not set up
  assert.match(r, /if\(err\.message!=='store-not-configured'\)\{/);
  assert.match(r, /fetch\('api\/lead',\{method:'POST'/); assert.match(r, /type:'support'/);
  assert.match(r, /لكنها لن تظهر في القائمة لأن قاعدة بيانات الشركات غير مُعدّة/, 'the fallback says the ticket will not show in the list');
  assert.match(app, /<section class="view" id="v-support"><\/section>/);
  assert.match(app, /case 'support':rSupport\(full\);break;/);
  assert.match(app, /var still=\['ready','audit','support',/);
  assert.equal((app.match(/\['support','الدعم الفني','Support'\]/g) || []).length, 2, 'the screen is in both navigation lists');
  const ctx = { B: { demo: false } }; vm.createContext(ctx);
  vm.runInContext(legacy.slice(legacy.indexOf('  const MODERN = {'), legacy.indexOf('  function modernNote(')), ctx);
  assert.equal(ctx.B.modernLink('support'), '/#platform/live/support');
  assert.match(doc, /\| Support \(`support`\) \| `support` \| Moved \|/);
});

test('companies and users read and save /api/tenants as the signed-in account only, and the simulation stays on the page', () => {
  const r0 = app.indexOf('var COR='), r = app.slice(r0, app.indexOf('/* ---------- Overrides', r0));
  assert.match(r, /srvLoad\('companies','api\/tenants',full\)/, 'reads go through the session-only loader');
  assert.match(r, /fetch\('api\/tenants',\{method:'POST',credentials:'same-origin'/);
  assert.doesNotMatch(r, /x-dashboard-key|S\.key/, 'the access key is never sent');
  assert.match(r, /if\(S\.source==='demo'\)\{var d=coDemo\(\);/, 'the simulation never calls the server');
  assert.match(r, /بيانات محاكاة: الشركات هنا مبنية من مجموعات الأسطول التجريبي/);
  assert.match(r, /if\(r\.role!=='super_admin'\)/, 'a company user sees only their company');
  assert.match(r, /\{op:'member',userId:u\.id,tenantId:tid,role:tid\?\$\('#coR'\)\.value:undefined\}/);
  assert.match(r, /var COROLES=\['tenant_admin','fleet_manager','maintenance_manager','dispatcher','viewer'\]/, 'the same roles as the server');
  assert.equal(r.match(/var COROLES=(\[[^\]]*\])/)[1].replace(/'/g, '"'), JSON.stringify(ROLES), 'the role list matches the server');
  assert.match(app, /<section class="view" id="v-companies"><\/section>/);
  assert.match(app, /case 'companies':rCompanies\(full\);break;/);
  assert.match(app, /var still=\['ready','audit','support','companies',/);
  assert.equal((app.match(/\['companies','الشركات والمستخدمون','Companies and users'\]/g) || []).length, 2);
  const ctx = { B: { demo: false } }; vm.createContext(ctx);
  vm.runInContext(legacy.slice(legacy.indexOf('  const MODERN = {'), legacy.indexOf('  function modernNote(')), ctx);
  assert.equal(ctx.B.modernLink('companies'), '/#platform/live/companies');
  assert.match(doc, /\| Companies and users \(`companies`\) \| `companies` \| Moved \|/);
});

test('the registry reads and saves as the signed-in account only, keeps SIM cards for administrators, and has the old screen\'s device actions', () => {
  const r0 = app.indexOf('var RGS='), r = app.slice(r0, app.indexOf('/* ---------- Overrides', r0));
  assert.match(r, /srvLoad\('registry','api\/registry',full\)/);
  assert.match(r, /fetch\('api\/registry',\{method:'POST',credentials:'same-origin'/);
  assert.doesNotMatch(r, /x-dashboard-key|S\.key/, 'the access key is never sent');
  assert.match(r, /rgPost\(\{op:'saveAsset',asset:asset\}\)/);
  for (const op of ['move', 'replace', 'attachSim', 'import', 'link']) assert.match(r, new RegExp(`\\{op:'${op}'`), op + ' is in the new screen');
  assert.doesNotMatch(r, /op:'(saveDevice|saveSim)'/, 'devices and SIM cards are still added by import only, as before');
  assert.match(r, /act=admin&&!demo&&RG\.tab==='devices'/, 'device actions only for system administrators on live data');
  assert.match(r, /if\(act\)rgWire\(r,tenants,tName\)/);
  // Review finding 22: leaving a company archives the Traccar record, so it needs the same tick as in the old screen
  assert.match(r, /if\(rgLeaving\(d,to,tn\)&&!\$\('#rgAkC'\)\.checked\)return Promise\.reject/);
  assert.match(r, /var ak=\$\('#rgAkC'\);if\(ak&&!ak\.checked\)return Promise\.reject/, 'a swap out of a company asks for the same tick');
  const rv = { T: (a) => a, esc: String }; vm.createContext(rv);
  vm.runInContext(r.slice(r.indexOf('var RGON='), r.indexOf('function rgWire(')), rv);
  const dev = { tenantId: 5, traccarId: 7 };
  assert.equal(rv.rgLeaving(dev, 'in_stock', null), true); assert.equal(rv.rgLeaving(dev, 'retired', null), true);
  assert.equal(rv.rgLeaving(dev, 'assigned', 6), true); assert.equal(rv.rgLeaving(dev, 'assigned', 5), false);
  assert.equal(rv.rgLeaving(dev, 'faulty', null), false); assert.equal(rv.rgLeaving({ tenantId: 5, traccarId: null }, 'in_stock', null), false);
  assert.equal(rv.rgLeaving({ tenantId: null, traccarId: 7 }, 'in_stock', null), false);
  assert.equal(JSON.stringify(rv.rgRows([{ ' IMEI ': ' 356307042441013 ', Model: 'FMC130', SN: 'S1', ICCID: '8996600000000000001', SIM: '0550', 'المشغل': 'STC', APN: 'a', Holder: 'h' }, { Model: 'x' }])),
    JSON.stringify([{ imei: '356307042441013', model: 'FMC130', serial: 'S1', iccid: '8996600000000000001', msisdn: '0550', operator: 'STC', apn: 'a', holder: 'h' }]), 'the same columns as the old import; rows with no IMEI are left out');
  assert.equal(JSON.stringify(rv.RGON), JSON.stringify(['installed', 'active', 'faulty']), 'swap only for devices in a vehicle, as the server');
  assert.match(r, /xlsxOut\('registry',rgH\(\),rgR\(\)\)/, 'Excel export');
  assert.match(r, /concat\(admin\?\[\['sims'/, 'SIM cards only for system administrators');
  assert.match(r, /\['super_admin','tenant_admin','fleet_manager'\]\.indexOf\(r\.role\)>=0/, 'the same vehicle editors as the server');
  assert.match(r, /if\(S\.source==='demo'\)\{var d=rgDemo\(\)/, 'the simulation never calls the server');
  assert.match(r, /بيانات محاكاة: السجل هنا مبني من الأسطول التجريبي/);
  assert.doesNotMatch(r, /platform\.html#registry/, 'nothing is left in the old screen');
  const reg = readFileSync(new URL('../api/_registry.js', import.meta.url), 'utf8');
  const server = reg.match(/export const STATUS_AR = \{([^}]*)\}/)[1].match(/[a-z_]+(?=:)/g);
  assert.deepEqual(Object.keys(JSON.parse('{' + r.match(/var RGS=\{([^;]*)\};/)[1].replace(/([a-z_]+):\[/g, '"$1":[').replace(/'/g, '"') + '}')), server, 'the same device statuses as the server');
  assert.match(app, /<section class="view" id="v-registry"><\/section>/);
  assert.match(app, /case 'registry':rRegistry\(full\);break;/);
  assert.match(app, /var still=\['ready','audit','support','companies','registry',/);
  assert.equal((app.match(/\['registry','سجل الأجهزة والمركبات','Device and vehicle registry'\]/g) || []).length, 2);
  const ctx = { B: { demo: false } }; vm.createContext(ctx);
  vm.runInContext(legacy.slice(legacy.indexOf('  const MODERN = {'), legacy.indexOf('  function modernNote(')), ctx);
  assert.equal(ctx.B.modernLink('registry'), '/#platform/live/registry');
  assert.equal(JSON.stringify(rv.RGON), reg.match(/export const ON_ASSET = (\[[^\]]*\])/)[1].replace(/'/g, '"').replace(/\s/g, ''), 'the same in-vehicle statuses as the server');
  assert.match(doc, /\| Device and vehicle registry \(`registry`\) \| `registry` \| Moved \|/);
});

test('company accounts read and save as the signed-in account only, use the server\'s subscription values, and run the monthly billing', () => {
  const r0 = app.indexOf('var ACS='), r = app.slice(r0, app.indexOf('/* ---------- Overrides', r0));
  assert.match(r, /srvLoad\('accounts','api\/accounts',full\)/);
  assert.match(r, /fetch\('api\/accounts',\{method:'POST',credentials:'same-origin'/);
  assert.doesNotMatch(r, /x-dashboard-key|S\.key/, 'the access key is never sent');
  assert.match(r, /op:'saveSubscription'/); assert.match(r, /op:'saveSla'/);
  assert.match(r, /acPost\(\{op:'billPreview',month:month\}\)/);
  assert.match(r, /acPost\(\{op:'billIssue',month:month,tenantIds:ids\}\)/, 'issues only the companies the preview showed');
  assert.match(r, /if\(canEdit\)h\+=.*id="acBi" disabled/, 'the billing run is for administrators in live mode, and issue waits for a preview');
  assert.match(r, /canEdit=admin&&!demo/, 'only administrators edit, and never in the simulation');
  assert.match(r, /if\(S\.source==='demo'\)|demo\?\{data:acDemo\(\)\}/, 'the simulation never calls the server');
  assert.match(r, /بيانات محاكاة: الشركات هنا مبنية من مجموعات الأسطول التجريبي بلا اشتراكات ولا فواتير/);
  assert.match(r, /وليست فواتير إلكترونية مربوطة بمنصة فاتورة \(ZATCA\)/, 'no e-invoicing claim');
  assert.doesNotMatch(r, /platform\.html#accounts/, 'nothing is left in the old screen');
  const com = readFileSync(new URL('../api/_commercial.js', import.meta.url), 'utf8');
  const keys = v => Object.keys(Function('return {' + r.match(new RegExp('var ' + v + '=\\{([^;]*)\\};'))[1] + '}')());
  assert.deepEqual(keys('ACS'), JSON.parse(com.match(/SUB_STATUSES = (\[[^\]]*\])/)[1].replace(/'/g, '"')), 'the same subscription statuses as the server');
  assert.deepEqual(keys('ACY'), Object.keys(Function('return ' + com.match(/CYCLES = (\{[^}]*\})/)[1])()), 'the same billing cycles as the server');
  assert.match(app, /<section class="view" id="v-accounts"><\/section>/);
  assert.match(app, /case 'accounts':rAccounts\(full\);break;/);
  assert.match(app, /var still=\['ready','audit','support','companies','registry','accounts',/);
  assert.equal((app.match(/\['accounts','حسابات الشركات ومستوى الخدمة','Company accounts and service levels'\]/g) || []).length, 2);
  const ctx = { B: { demo: false } }; vm.createContext(ctx);
  vm.runInContext(legacy.slice(legacy.indexOf('  const MODERN = {'), legacy.indexOf('  function modernNote(')), ctx);
  assert.equal(ctx.B.modernLink('accounts'), '/#platform/live/accounts');
  assert.match(doc, /\| Company accounts and service levels \(`accounts`\) \| `accounts` \| Moved \|/);
});

test('the billing run names every reason the server gives for skipping a company, and shows the server\'s amounts', () => {
  const r0 = app.indexOf('var ACS='), r = app.slice(r0, app.indexOf('function rAccounts(', r0));
  const com = readFileSync(new URL('../api/_commercial.js', import.meta.url), 'utf8'), view = readFileSync(new URL('../api/_view-accounts.js', import.meta.url), 'utf8');
  const reasons = [...(com + view).matchAll(/(?:skip: |return )'([a-z][^']*)'/g)].map(m => m[1]).filter(x => !/^\w+$/.test(x) || ['ended'].includes(x));
  const ctx = { T: (a, b) => a, esc: x => String(x), num: (v, d) => d ? Number(v).toFixed(d) : String(v), GEN: 1, BLPLANS: [] }; vm.createContext(ctx);
  vm.runInContext(r, ctx);
  for (const k of reasons) assert.ok(ctx.ACSK[k] || /^subscription /.test(k), 'reason has words: ' + k);
  assert.ok(reasons.includes('no active devices') && reasons.includes('already invoiced') && reasons.includes('in trial'));
  assert.equal(ctx.acSkip({ skip: 'subscription past_due' }), 'الاشتراك متأخر السداد');
  assert.equal(ctx.acSkip({ skip: 'already invoiced', no: 'INV-2026-00007' }), 'صدرت فاتورة هذا الشهر (INV-2026-00007)');
  assert.equal(ctx.acSkip({ skip: 'something new' }), 'something new', 'an unknown reason is shown as the server wrote it');
  const out = ctx.acBillTable({ month: '2026-12', total: 103.5, lines: [{ name: 'A', invoice: { vehicles: 2, months: 1, sub: 90, vat: 13.5, total: 103.5, overLimit: true } }, { name: 'B', skip: 'no subscription' }] }, false);
  assert.match(out, /<td><b>103\.50<\/b><\/td>/); assert.match(out, /فوق حد المركبات/); assert.match(out, /لا يوجد اشتراك/); assert.match(out, /1 فاتورة ستصدر بإجمالي 103\.50/);
  assert.match(ctx.acBillTable({ lines: [{ name: 'B', skip: 'in trial' }] }, false), /لا توجد فواتير للإصدار لهذا الشهر/);
});

test('customers are kept in Traccar by a system administrator only, as the signed-in account, with the old screen\'s lock and links', () => {
  const r0 = app.indexOf('var CUPL='), r = app.slice(r0, app.indexOf('function rAccounts(', r0));
  assert.ok(r0 > 0);
  assert.doesNotMatch(r, /x-dashboard-key|S\.key/, 'the access key is never sent');
  assert.match(r, /fetch\('api\/traccar\?p='\+encodeURIComponent\(path\)/);
  assert.match(r, /credentials:'same-origin'/);
  assert.match(r, /if\(S\.source!=='live'\|\|S\.via!=='session'\)return SRV\.customers=\{gen:GEN\}/, 'needs a signed-in account');
  assert.match(r, /if\(!\(S\.user&&S\.user\.admin\)\)return SRV\.customers=\{gen:GEN,err:/, 'system administrators only');
  const load = r.slice(r.indexOf('function cuLoad('), r.indexOf('var CUDEMO='));
  assert.doesNotMatch(load, /method:/, 'opening the page changes nothing in Traccar (the old screen linked loose vehicles on load)');
  assert.match(r, /canEdit=!demo/); assert.match(r, /demo\?\{data:cuDemo\(\)\}/, 'the simulation never calls the server');
  assert.match(r, /بيانات محاكاة: العملاء هنا مبنيون من مجموعات الأسطول التجريبي للعرض فقط/);
  // The same lock as the old screen
  const lock = Function('return ' + r.match(/var CULOCK=(\{[^}]*\})/)[1])();
  const old = readFileSync(new URL('../assets/platform-views.js', import.meta.url), 'utf8');
  assert.deepEqual(lock, Function('return ' + old.match(/const LOCK = (\{[^}]*\})/)[1])());
  const ctx = {}; vm.createContext(ctx); vm.runInContext(r.match(/function cuLocked\(u\)\{[^}]*\}/)[0], ctx);
  assert.equal(ctx.cuLocked({ deviceReadonly: true, userLimit: 0 }), true);
  assert.equal(ctx.cuLocked({ readonly: true }), true);
  assert.equal(ctx.cuLocked({ deviceReadonly: false }), false);
  assert.equal(ctx.cuLocked({ deviceReadonly: true, userLimit: 5 }), false);
  // Writes: users, links and the customer label on a vehicle, and the plan map in the store
  const writes = [...r.matchAll(/trJson\('([^']*)'[^)]*method:([^,}]*)/g)].map(m => m[1] + ' ' + m[2]);
  for (const w of writes) assert.match(w, /^\/(users|permissions|devices)\b/, w);
  assert.match(r, /\{op:'put',changes:\[\{c:'customerPlans',r:m\}\]\}/);
  assert.match(r, /if\(d\.users\.some\(function\(u\)\{return u\.name===name&&u\.id!==id\}\)\)throw new Error\(T\('يوجد عميل بنفس الاسم'/);
  assert.match(r, /made\?Promise\.resolve\(made\)/, 'a second press after a partial failure does not create the account twice');
  for (const role of [...ROLES, null]) for (const path of ['/users', '/users/2'])
    assert.equal(canChangeTraccar(role, path), false, 'only a Traccar administrator changes accounts: ' + role + ' ' + path);
  assert.match(app, /<section class="view" id="v-customers"><\/section>/);
  assert.match(app, /case 'customers':rCustomers\(full\);break;/);
  assert.match(app, /'accounts','customers',('onboard',)?'reports'/);
  assert.equal((app.match(/\['customers','العملاء','Customers'\]/g) || []).length, 2);
  const c2 = { B: { demo: false } }; vm.createContext(c2);
  vm.runInContext(legacy.slice(legacy.indexOf('  const MODERN = {'), legacy.indexOf('  function modernNote(')), c2);
  assert.equal(c2.B.modernLink('customers'), '/#platform/live/customers');
  assert.match(doc, /\| Customers \(`customers`\) \| `customers` \| Moved \|/);
});

test('device editing is for a signed-in system administrator, keeps the old screen\'s checks, and the setup text is for copying only', () => {
  const r0 = app.indexOf('var DVCATS='), r = app.slice(r0, app.indexOf('function rDevices(', r0));
  assert.ok(r0 > 0);
  assert.doesNotMatch(r, /x-dashboard-key|S\.key/, 'the access key is never sent');
  assert.match(r, /function dvEdOn\(\)\{return S\.source==='live'&&S\.via==='session'&&!!\(S\.user&&S\.user\.admin\)\}/);
  assert.match(r, /if\(!dvEdOn\(\)\)return null/);
  const writes = [...r.matchAll(/trJson\('([^']*)'[^)]*method:([^,}]*)/g)].map(m => m[1] + ' ' + m[2]);
  assert.ok(writes.length >= 3); for (const w of writes) assert.match(w, /^\/(devices|permissions)\b/, w);
  assert.match(r, /IMEI مسجل مسبقًا/); assert.match(r, /\^\\d\{10,20\}\$/);
  // The same ICCID rule as the old screen and the registry
  const ctx = { T: (a, b) => a }; vm.createContext(ctx); vm.runInContext(r.match(/function iccidProblem\(v\)\{[\s\S]*?\n function|function iccidProblem\(v\)\{[^\n]*\n[^\n]*\}/)[0].replace(/\n function$/, ''), ctx);
  const core = readFileSync(new URL('../assets/platform-core.js', import.meta.url), 'utf8'), B = {};
  vm.runInNewContext(core.match(/B\.iccidProblem = [^\n]*\n[^\n]*\n/)[0], { B });
  for (const v of ['89966000000000000123', '8996600000000000', '~8.99E+19', '8.9966E+19', '8996 6000 0000 0000 012F', '12345678901234567890', ''])
    assert.equal(ctx.iccidProblem(v) === null, B.iccidProblem(v) === null, v);
  // Setup text: only to copy, from the company settings, never sent to the device
  const s = { T: (a, b) => a, esc: x => String(x) }; vm.createContext(s); vm.runInContext(r.match(/function dvSms\([^]*?\n(?=function )/)[0], s);
  assert.match(s.dvSms({ model: 'FMC130', uniqueId: '350000000000014' }, { gpsHost: 'gps.sample.test', apn: 'sample.apn' }), /  setparam 2001:sample\.apn;2004:gps\.sample\.test;2005:5027;2006:0/);
  assert.match(s.dvSms({ model: 'VL863' }, { gpsHost: 'gps.sample.test' }), /SERVER,1,gps\.sample\.test,5023,0#/);
  assert.match(s.dvSms({ model: 'FMC130' }, {}), /عنوان خادم التتبع غير مسجل/, 'no setup text without a server address');
  assert.match(s.dvSms({ model: 'FMC130' }, null), /عنوان خادم التتبع غير مسجل/);
  assert.match(r, /والمنصة لا ترسل شيئًا للجهاز/);
  assert.match(r, /ولا يمكن التراجع/, 'deleting says it removes the history for good');
  assert.match(doc, /\| Devices \(`devices`\) \| `devices` \| Moved \| Device list, health checks, search, export \(CSV and Excel, every Excel cell kept as text\), edit, delete, SMS setup text, the customer column/);
});

test('the install screen is for a signed-in system administrator, keeps the old checks, and records the install', () => {
  const r0 = app.indexOf('var OBCHECK='), r = app.slice(r0, app.indexOf('function rDevices(', r0));
  assert.ok(r0 > 0);
  assert.doesNotMatch(r, /x-dashboard-key|S\.key/, 'the access key is never sent');
  assert.match(r, /if\(S\.source!=='live'\|\|S\.via!=='session'\)return SRV\.onboard=\{gen:GEN\}/);
  assert.match(r, /if\(!\(S\.user&&S\.user\.admin\)\)return SRV\.onboard=\{gen:GEN,err:/);
  for (const m of r.matchAll(/trJson\('([^']*)'/g)) assert.match(m[1], /^\/(devices|positions|users)$/, m[1]);
  assert.match(r, /\{op:'put',changes:\[\{c:'installs',r:r\}\]\}/, 'the install record goes to the shared store');
  // The checklist is the old screen's, item for item
  const views = readFileSync(new URL('../assets/platform-views.js', import.meta.url), 'utf8');
  const old = vm.runInNewContext('(' + views.match(/const CHECK = (\[[^\]]*\])/)[1] + ')');
  const ctx = {}; vm.createContext(ctx); vm.runInContext(r.match(/var OBCHECK=[^;]*;/)[0].replace('var OBCHECK', 'globalThis.OBCHECK'), ctx);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.OBCHECK.map(x => x[0]))), JSON.parse(JSON.stringify(old)));
  // The import checks: the same as the old screen, with an IMEI of 10 to 20 digits
  const c = { T: (a, b) => a, DVCATS: [['truck', 'شاحنة', 'Truck'], ['default', 'أخرى', 'Other']] }; vm.createContext(c);
  vm.runInContext(app.match(/function iccidProblem\(v\)\{[^\n]*\n[^\n]*\}/)[0], c);
  for (const f of ['obCell', 'obCsv', 'obCheck', 'obDevice']) vm.runInContext(r.match(new RegExp('function ' + f + '\\([^]*?\\n(?=function |var )'))[0], c);
  const rows = c.obCsv('\ufeffname,imei,iccid,category,customer\n"Unit, A",350000000000101,89966000000000000201,truck,Co\nDup,350000000000014,,,\n,350000000000127,,,\nShort,1234,,,\nBad,350000000000135,8996600000000000,,\nZeros,350000000000143,89966000000000000000,x,\nAgain,350000000000101,,,\n');
  assert.equal(rows[0].name, 'Unit, A', 'a quoted comma stays in its cell');
  const k = c.obCheck(rows, { 1: { uniqueId: '350000000000014' } });
  assert.equal(JSON.stringify(k.ok.map(x => x.name)), JSON.stringify(['Unit, A', 'Zeros']));
  assert.equal(k.bad.length, 5); assert.match(k.bad.join('|'), /سطر 3: IMEI مكرر 350000000000014/); assert.match(k.bad.join('|'), /سطر 8: IMEI مكرر 350000000000101/);
  assert.match(k.bad.join('|'), /يجب أن يبدأ ICCID بـ 89/); assert.equal(JSON.stringify(k.warn), JSON.stringify(['سطر 7: 89966000000000000000']));
  assert.equal(c.obCell(89966000000000000000), '~89966000000000000000', 'a long number Excel rounded is marked');
  assert.match(c.iccidProblem(c.obCell(89966000000000000000)), /اتقرّب في Excel/);
  const d = c.obDevice(k.ok[1]); assert.equal([d.category, d.attributes.assetType, d.uniqueId].join('|'), 'default|أخرى|350000000000143');
  assert.equal(c.obDevice(k.ok[0]).attributes.customer, 'Co');
  assert.match(r, /الصور تبقى على جهازك ولا تُرفع، ويُسجَّل عددها فقط/, 'the screen says the photos are not uploaded');
  assert.match(r, /if\(!made\)\{try\{o=dvFromForm\(\{\},ed\)/, 'a second press after a failed step does not register the device twice');
  assert.match(app, /\['devices','حالة الأجهزة','Device health'\],\['onboard','تركيب الأجهزة','Install devices'\]/);
  assert.match(app, /case 'onboard':rOnboard\(full\);break;/); assert.match(app, /id="v-onboard"/);
  assert.match(doc, /\| Install a device \(`onboard`\) \| `onboard` \| Moved \|/);
});

test('settings: company and server settings for a signed-in system administrator, and the server backup as the signed-in account', () => {
  const r0 = app.indexOf('var SETF='), r = app.slice(r0, app.indexOf('/* ---------- Backup / restore ---------- */', r0));
  assert.ok(r0 > 0);
  assert.match(r, /if\(!g\|\|S\.source!=='live'\|\|S\.via!=='session'\)return;var adm=!!\(S\.user&&S\.user\.admin\)/, 'live, signed in; the access key alone gets nothing');
  assert.doesNotMatch(r, /x-dashboard-key|S\.key/, 'the access key is never sent');
  assert.match(r, /if\(adm\)\{var c=document\.createElement/, 'company settings only for a system administrator');
  assert.match(r, /stPost\(\[\{c:'settings',r:r\}\]\)/);
  // The same fields as the old screen and the server's settings record
  const store = readFileSync(new URL('../api/store.js', import.meta.url), 'utf8');
  const server = store.match(/settings: r => \(\{([\s\S]*?)\}\),/)[1].match(/(\w+):/g).map(x => x.slice(0, -1));
  const screen = [...r.match(/var SETF=\[([\s\S]*?)\];/)[1].matchAll(/\['(\w+)'/g)].map(m => m[1]).concat(['workHours', 'lowVoltage']);
  assert.equal(JSON.stringify(screen.slice().sort()), JSON.stringify(server.slice().sort()));
  const ctx = { T: a => a }; vm.createContext(ctx); vm.runInContext(r.slice(r.indexOf('function setCheck('), r.indexOf('function stGet(')), ctx);
  assert.equal(ctx.setCheck({ vatNo: '', gpsHost: 'gps.sample.test', workHours: 10, lowVoltage: 11.5 }).length, 0);
  assert.equal(ctx.setCheck({ vatNo: '123', gpsHost: 'https://gps.sample.test/', workHours: 0, lowVoltage: 40 }).length, 4);
  assert.match(r, /لا يغيّر أي جهاز ولا إعدادات خادم التتبع/, 'saving changes no device and no Traccar setting');
  // Backup pages every list the server serves, loads and calibrations included (review finding 30)
  assert.match(r, /var SETBK=\['workOrders','tickets','invoices','installs','inspections','leads','loads','calibrations'\]/);
  assert.match(r, /stGet\('\?c='\+c\+\(before\?'&before='\+encodeURIComponent\(before\):''\)\)/);
  assert.match(r, /x\.more&&x\.next\?page\(c,x\.next,acc,n\+1\):acc/);
  // Restore and moving old browser records: administrators only, after a confirmation, and only adding (op import)
  assert.match(r, /\(adm\?'<label class="btn" style="cursor:pointer">'/);
  assert.equal([...r.matchAll(/JSON\.stringify\(\{op:'import',data:/g)].length, 2);
  assert.equal([...r.matchAll(/confirmBox\(/g)].length, 2);
  assert.match(r, /localStorage\.getItem\('bsr_data_v1'\)/); assert.match(r, /localStorage\.setItem\('bsr_data_v1_moved'/);
  assert.match(app, /\$\('#v-settings'\)\.innerHTML=h;addBackup\(\);addServer\(\);addPhone\(\);/);
  assert.match(doc, /\| Settings \(`settings`\) \| `settings` \| Moved \|/);
});

test('one customer view: an administrator signed in narrows the vehicles and records the page shows, as the old customer picker did', () => {
  const r0 = app.indexOf('var CUV='), r = app.slice(r0, app.indexOf('function fromVehicle(v){', r0));
  assert.ok(r0 > 0);
  assert.match(r, /function cuvOn\(\)\{return S\.source==='live'&&S\.via==='session'&&!!\(S\.user&&S\.user\.admin\)\}/, 'live, signed in, system administrator');
  assert.doesNotMatch(r, /method:|POST|PUT|DELETE/, 'it only reads');
  assert.match(app, /var sc=cuvScope\(\(j\.vehicles\|\|\[\]\)\.map\(fromVehicle\)\);if\(sc\)liveDone\(sc\)/, 'nothing is shown from a list not narrowed yet');
  assert.match(app, /:cuvRecs\(TK\.list,'user'\)/); assert.match(app, /cuvRecs\(ed\.installs\|\|\[\],'device'\)/);
  assert.equal([...app.matchAll(/ss\('dtp-cust',null\)/g)].length >= 4, true, 'cleared on sign-in, sign-out, a non-admin account and a lost customer');
  const ctx = { S: { source: 'live', via: 'session', user: { admin: true } }, CUV: null, _v: null, ss: () => ctx._v };
  vm.createContext(ctx); vm.runInContext(r.slice(r.indexOf('var CUV='), r.indexOf('function cuvLoad(')) + r.slice(r.indexOf('function cuvHas('), r.indexOf('function cuvScope(')) + r.slice(r.indexOf('function cuvRecs('), r.indexOf('function cuvName(')), ctx);
  ctx.CUV.ids = { 2: { 1: 1, 2: 1 }, 3: { 3: 1 } };
  const ids = c => [1, 2, 3, 4].filter(i => ctx.cuvHas(i, c));
  assert.equal(JSON.stringify(ids(2)), '[1,2]'); assert.equal(JSON.stringify(ids(3)), '[3]'); assert.equal(JSON.stringify(ids('none')), '[4]'); assert.equal(JSON.stringify(ids(null)), '[1,2,3,4]'); assert.equal(JSON.stringify(ids(9)), '[]');
  const tk = [{ id: 'a', userId: 2 }, { id: 'b', userId: 9 }, { id: 'c', userId: null }, { id: 'd', userId: 3 }];
  ctx._v = '2'; assert.equal(ctx.cuvRecs(tk, 'user').map(t => t.id).join(), 'a');
  ctx._v = 'none'; assert.equal(ctx.cuvRecs(tk, 'user').map(t => t.id).join(), 'b,c');
  ctx._v = '3'; assert.equal(ctx.cuvRecs([{ deviceId: 3 }, { deviceId: 1 }, {}], 'device').length, 1);
  ctx.S.user.admin = false; assert.equal(ctx.cuvRecs(tk, 'user').length, 4, 'not narrowed for anyone else');
  assert.match(doc, /customer picker/);
});

test('equipment: each machine with the readings its device sent, and a work order from its fault codes', () => {
  const e0 = app.indexOf('var EQHV='), e = app.slice(e0, app.indexOf('function rEquip(', e0));
  assert.ok(e0 > 0);
  assert.match(e, /var EQHV=\['truck','tractor','crane','excavator','trailer','loader','dumper','tanker'\]/, 'the old screen\'s heavy types and more');
  assert.match(e, /return units\.filter\(function\(u\)\{return u\.live&&u\.devId!=null&&cuvHas\(u\.devId\)&&eqHeavy\(u\)\}\)/, 'follows the customer picker');
  assert.match(e, /'<\/td><td>'\+hrsCell\(u\)\+'<\/td><td>'/, 'a reading not sent stays empty, and a wrong counter says so');
  assert.match(app, /function hrsTxt\(u,sfx\)\{return u\.hours==null\?\(u\.hrsBad\?T\('غير صحيح','Wrong'\):'—'\):num\(u\.hours\)\+\(sfx\|\|''\)\}/);
  assert.match(e, /d\.power<lv\?'sv-crit'/);
  assert.match(e, /EQ\.lvSet=v>=5&&v<=30;EQ\.lv=EQ\.lvSet\?v:11\.5/, 'the company\'s low voltage limit, as the settings form shows it');
  assert.match(e, /data-eqdtc="'\+u\.devId\+'"/, 'each machine with fault codes opens their meanings (item 7, tests/dtc.test.mjs)');
  assert.match(app, /mlWoForm\(\{deviceId:u\.devId,type:'CM',fault:i\.code,/, 'a work order from a fault code');
  assert.match(e, /var wo=S\.via==='session'|wo=S\.via==='session'/, 'work orders need an account signed in');
  assert.match(app, /function mlWoForm\(w,after\)/);
  assert.match(app, /var l=c==='workOrders'\?MTL\.wo:MTL\.ins;if\(l\)\{/, 'saving before the maintenance screen was opened');
  assert.match(app, /S\.view==='equip'&&S\.source==='live'&&\$\('#eqLive'\)&&EQ\.k!==eqKey\(\)/);
  const ctx = { T: (a) => a, num: (v) => String(v) }; vm.createContext(ctx);
  vm.runInContext(e.slice(e.indexOf('function eqFuel('), e.indexOf('function eqSheet(')), ctx);
  assert.equal(vm.runInContext("eqFuel({fuelLevel:45,fuelLitres:null})", ctx), '45%');
  assert.equal(vm.runInContext("eqFuel({fuelLevel:null,fuelLitres:120})", ctx), '120 لتر');
  assert.equal(vm.runInContext("eqFuel({fuelLevel:null,fuelLitres:null})", ctx), '—');
  assert.equal(vm.runInContext("eqDtc({attributes:{dtcs:' P0217 '}})+'|'+eqDtc({attributes:{}})", ctx), 'P0217|');
  assert.match(doc, /\| Heavy equipment \(`equipment`\) \| `equip` \| Moved \|/);
});

test('route history: a period of up to seven days, says when the route was thinned, and old links name the vehicle', () => {
  assert.match(app, /<input type="date" id="rpD2">/);
  // The period and the vehicles to compare come from PR #72's replay; the seven-day limit and the thinning note stay.
  const r = app.slice(app.indexOf('var _rpLoad1=rpLoad;'), app.indexOf('var _rpBuild1=rpBuild;'));
  assert.match(app, /RP_MAXD=7;/);
  assert.match(r, /if\(\(b-a\)\/86400000\+1>RP_MAXD\)\{msg\.textContent=T\('الحد الأقصى للإعادة 7 أيام','Replay is limited to 7 days'\);return\}/);
  assert.match(r, /if\(b<a\)/);
  assert.match(r, /to=Math\.min\(b\+86400000,Date\.now\(\)\)/);
  assert.match(r, /rpThinMsg\(all\[0\]&&all\[0\]\.thin\)/, 'a period says when the first vehicle\'s route was thinned');
  assert.match(app, /function rpThinMsg\(th\)\{return th\?T\(' \(المسار فيه ',' \(the route has '\)/);
  assert.match(app, /rpCutMsg\(pts\.cut\)\+rpThinMsg\(pts\.thin\)/, 'one day says it too');
  assert.match(app, /P\.thin=j\.thinned\?\{total:j\.total,count:j\.count\}:null;if\(j\.thinned===undefined&&a\.length>=RP_KEYMAX\)/, 'a route the server thinned is not called cut short');
  assert.match(app, /if\(j\.thinned\)a\.thin=\{total:j\.total,count:j\.count\}/, 'the signed-in route says when it was thinned');
  assert.match(app, /sessionStorage\.getItem\('bsr_replay'\)/);
  assert.match(legacy, /if \(k === 'history' && MOVED\.includes\(k\)\) \{ const d = new URLSearchParams\(qs \|\| ''\)\.get\('d'\); if \(d && \/\^\\d\{1,10\}\$\/\.test\(d\)\) try \{ sessionStorage\.setItem\('bsr_replay', d\); \} catch \{\} \}/);
  assert.match(doc, /\| Route history \(`history`\) \| `replay` \| Moved \|/);
  assert.match(doc, /\| Live map \(`map`\) \| `map` \| Moved \|/);
});

test('dashboard: the old dashboard\'s live cards, from Traccar and the server, never the simulation\'s', () => {
  const d0 = app.indexOf('var DSH='), d = app.slice(d0, app.indexOf('function rDash(full){', d0));
  assert.ok(d0 > 0);
  assert.match(app, /dTop\(\);dWeek\(\);dMid\(\);if\(S\.source==='live'\)dLive\(\);else dRest\(\);updMini\(\);/, 'live mode no longer shows the local alerts, plans and driver scores');
  assert.match(d, /repGet\('events',\{deviceId:k,from:from\.toISOString\(\),to:to\.toISOString\(\)\}\)/, 'alerts from Traccar, 24 hours');
  assert.match(d, /new Date\(to-864e5\)/);
  assert.match(d, /filter\(function\(e\)\{return cuvHas\(e\.deviceId\)&&alShown\(e,byId\['L'\+e\.deviceId\]\)\}\)/, 'follows the customer picker, and the one alert filter (finding 144)');
  assert.match(d, /devHealth\(u\)/, 'the same checks as the device health screen');
  assert.match(d, /r\.days!=null&&r\.days<=30/);
  assert.match(d, /cuvRecs\(MTL\.wo,'device'\)\.filter\(function\(w\)\{return w\.status!=='closed'\}\)/);
  assert.match(d, /cuvRecs\(TK\.list,'user'\)\.filter\(function\(t\)\{return t\.status!=='closed'\}\)/);
  assert.match(d, /if\(!ses\)wk=/, 'the access key does not read work orders or tickets');
  assert.doesNotMatch(d, /events\.slice|plans|drvStats/, 'nothing from the simulation');
  assert.match(doc, /\| Dashboard \(`dash`\) \| `dash` \| Moved \|/);
});

test('vehicles: the old vehicles screen\'s counts, engine signals and fault codes on the sensor screen, for both ways in', () => {
  const s0 = app.indexOf('var SNSIG='), s = app.slice(s0, app.indexOf('function liveSensors(', s0));
  assert.ok(s0 > 0);
  assert.match(s, /coolantTemp:\['حرارة سائل التبريد','Coolant temperature'\]/);
  assert.match(s, /bad=x\.quality!=='ok'/, 'out of range is marked, never hidden');
  assert.match(app, /h=snKpis\(L\)\+h;/);
  assert.match(app, /signals:p\.signals\|\|null,faults:Array\.isArray\(p\.faults\)\?p\.faults:null,connection:v\.connection\|\|null/);
  const fleet = readFileSync(new URL('../api/fleet.js', import.meta.url), 'utf8');
  assert.match(fleet, /signals: signalsFrom\(a, p\.fixTime \?\? null\),\s*faults: faultsFrom\(a\),\s*connection: connectionOf\(device\),/);
  const ctx = { T: (a) => a, num: (v) => String(v), esc: (v) => String(v), kpi: (i, v, l) => l + '=' + v + ';' }; vm.createContext(ctx);
  vm.runInContext(s, ctx);
  assert.equal(vm.runInContext("snFault({code:'P0217'})+'|'+snFault({spn:110,fmi:0})", ctx), 'P0217|SPN 110 FMI 0');
  const sig = vm.runInContext("snSig({signals:{coolantTemp:{value:250,unit:'°C',quality:'out_of_range'},engineRpm:{value:900,unit:'rpm',quality:'ok'}}})", ctx);
  assert.match(sig, /sv-crit.*حرارة سائل التبريد: <bdi dir="ltr">250 °C/);
  assert.doesNotMatch(sig.split('</span>')[1], /sv-crit/);
  assert.equal(vm.runInContext("snSig({})", ctx), '');
  assert.equal(vm.runInContext("snKpis([{live:{connection:'online',signals:{engineRpm:{quality:'ok'}},faults:[{code:'P0217'}]}},{live:{connection:'stale',signals:{coolantTemp:{quality:'out_of_range'}}}},{live:{status:'offline',lastUpdate:'x'}},{live:{}}])", ctx).replace(/<[^>]+>/g, ''),
    'متصل=1;متأخر=1;غير متصل أو لم يتصل=2;يرسل بيانات محرك=2;عليها أكواد أعطال=1;قراءة خارج النطاق=1;');
  assert.match(doc, /\| Vehicles and engine readings \(`vehicles`\) \| `sens` \| Moved \|/);
});

test('reports: the old fleet report as Driver behaviour, the live alert log from Traccar, the vehicle list follows the picker', () => {
  assert.match(app, /driver:\['سلوك القيادة \(تقرير الأسطول\)','Driver behaviour \(fleet report\)'\]/);
  assert.match(app, /var p=S\.source==='demo'\|\|type==='maint'\|\|type==='insp'\?Promise\.resolve\(demoRep/, 'live alerts are no longer this browser\'s own list');
  assert.match(app, /if\(type==='alerts'\)return repGet\('events',base\)/);
  assert.match(app, /repGet\('events',Object\.assign\(\{eventType:'deviceOverspeed'\},base\)\)\.then\(function\(a\)\{return a\},function\(\)\{return null\}\)/);
  assert.match(app, /else if\(S\.view==='reports'\)repSync\(\);/, 'the vehicle list follows the picker');
  const s0 = app.indexOf('var DRW=null;'), src = app.slice(s0, app.indexOf('return {H:H,rows:rows,tot:tot,note:note}}', s0) + 41);
  const ctx = { T: (a) => a, S: { shiftH: 10 }, num: (v, d) => String(d ? Math.round(v * 10) / 10 : Math.round(v)) }; vm.createContext(ctx);
  vm.runInContext(src, ctx);
  assert.equal(vm.runInContext('drvScore(1,1)', ctx), 92);
  assert.equal(vm.runInContext('drvScore(30,0)', ctx), 0, 'never below zero');
  const R = "({days:['a','b']})", V = "[{name:'A',km:100,eng:4,mx:54,avg:27,fuel:null,ov:2,ha:1},{name:'B',km:50,eng:2,mx:40,avg:null,fuel:5,ov:0,ha:0}]";
  assert.equal(vm.runInContext('JSON.stringify(drvRows(' + R + ',' + V + ').rows)', ctx), JSON.stringify([['A', '100', '4', '20', '54', '27', '—', 2, 1, 87], ['B', '50', '2', '10', '40', '—', '5', 0, 0, 100]]));
  assert.equal(vm.runInContext('JSON.stringify(drvRows(' + R + ',' + V + ').tot)', ctx), JSON.stringify(['الإجمالي', '150', '6', '15', '', '', '5', 2, 1, '94']));
  const noEv = vm.runInContext('drvRows(' + R + ',' + V + ',true)', ctx);
  assert.deepEqual([noEv.rows[0][7], noEv.rows[0][8], noEv.rows[0][9], noEv.tot[9]], ['—', '—', '—', '—'], 'no events read, no score, not a perfect one');
  assert.match(noEv.note, /فلا تظهر الدرجة/);
  assert.match(doc, /\| Reports \(`reports`\) \| `reports` \| Moved \|/);
});

test('analytics and loads: productivity, reliability and loads from the server for a signed-in account, as the old screen', () => {
  const r0 = app.indexOf('var AN2={'), r = app.slice(r0, app.indexOf('function rMaint(', r0));
  assert.ok(r0 > 0);
  assert.match(r, /function anOn\(\)\{return S\.source==='live'&&S\.via==='session'\}/);
  assert.match(r, /fetch\('api\/analytics\?from='\+encodeURIComponent\(p\.fromD\.toISOString\(\)\)\+'&to='\+encodeURIComponent\(p\.endD\.toISOString\(\)\)/, 'the period to the day after the last one picked');
  assert.match(r, /stGet\('\?c=loads'\+\(at\?'&before='\+encodeURIComponent\(at\):''\)\)/, 'loads are paged, newest first');
  assert.match(r, /stPost\(\[\{c:'loads',r:r\}\]\)/);
  assert.match(r, /return \(\(AN2\.r&&AN2\.r\.vehicles\)\|\|\[\]\)\.filter\(function\(v\)\{return cuvHas\(v\.deviceId\)\}\)/, 'rows follow the customer picker');
  assert.match(r, /\(AN2\.loads\|\|\[\]\)\.filter\(function\(l\)\{return cuvHas\(l\.deviceId\)\}\)/);
  assert.match(r, /never worked out from GPS/, 'loads are entered, not inferred');
  assert.match(app, /h\+=relBlock\(r,T\('من أوامر العمل المفتوحة في الفترة/, 'reliability is the maintenance table, for the period');
  assert.match(app, /else h\+=relBlock\(L\.r,T\('من أوامر العمل المفتوحة في آخر 30 يوم\.'/);
  assert.match(app, /h:200\}\)\+'<\/div><\/div><div id="anSrv"><\/div>';anRender\(\);return\}/, 'the live snapshot stays and the server part follows it');
  assert.match(app, /S\.view==='analytics'&&S\.source==='live'&&\$\('#anSrv'\)&&AN2\.uk!==atKey\(\)\)rAnalytics\(\)/, 'redrawn when the vehicles in view change');
  // Dates as the user's own calendar: both picked days counted, 30 days with today by default
  const ctx = { AN2: { from: '2026-12-01', to: '2026-12-10' } }; vm.createContext(ctx);
  vm.runInContext(r.slice(r.indexOf('function anDay('), r.indexOf('var ANNOTE=')), ctx);
  assert.equal(vm.runInContext('JSON.stringify([anRange().from,anRange().to,anRange().end])', ctx), '["2026-12-01","2026-12-10","2026-12-11"]');
  vm.runInContext("AN2.from='';AN2.to=''", ctx);
  assert.equal(vm.runInContext('Math.round((anRange().endD-anRange().fromD)/864e5)', ctx), 30);
  const t1 = { T: (a) => a }; vm.createContext(t1);
  vm.runInContext(r.slice(r.indexOf('var ANNOTE='), r.indexOf('function anOn(')), t1);
  assert.equal(vm.runInContext("anReason('tonnage missing on 3 loads')", t1), '3 حمولة بدون وزن');
  assert.equal(vm.runInContext("anNote('utilization only for periods up to 31 days')", t1), 'نسبة الاستغلال تُحسب لفترات حتى 31 يومًا فقط');
  assert.match(doc, /\| Analytics and loads \(`analytics`\) \| `analytics` \| Moved \|/);
});

test('alerts: the Traccar event history, server rules, speed limit and customer WhatsApp numbers, as the old screen', () => {
  const r0 = app.indexOf('var AT={'), r = app.slice(r0, app.indexOf('function rAlerts(', r0));
  assert.ok(r0 > 0);
  assert.match(r, /function atOn\(\)\{return S\.source==='live'&&S\.via==='session'\}/, 'only for an account signed in');
  assert.match(r, /function atUnits\(\)\{return units\.filter\(function\(u\)\{return u\.devId!=null&&cuvHas\(u\.devId\)\}\)\}/, 'the vehicles in view, by their Traccar id');
  assert.match(r, /repGet\('events',\{deviceId:ids\.join\(','\),from:from\.toISOString\(\),to:to\.toISOString\(\)\}\)/);
  assert.match(r, /\.filter\(function\(e\)\{return cuvHas\(e\.deviceId\)\}\)/, 'rows follow the customer picker');
  assert.match(r, /body:\{type:k,always:true,notificators:'web',attributes:k==='alarm'\?\{alarms:'powerCut,tampering,sos,hardBraking,hardAcceleration,lowBattery'\}:\{\}\}/, 'the same rule bodies as the old screen');
  assert.match(r, /adm\?'<hr><h3>'/, 'speed limit and WhatsApp for a system administrator only');
  assert.match(r, /trJson\('\/devices',\{q:'id='\+id\}\)\.then\(function\(l\)\{var d=Array\.isArray\(l\)\?l\[0\]:null;if\(!d\|\|d\.id!==id\)throw/, 'the device is read just before it is written');
  assert.match(r, /trJson\('\/devices\/'\+id,\{method:'PUT',body:Object\.assign\(\{\},d,\{attributes:a\}\)\}\)/);
  assert.match(r, /a\.speedLimit=kmh\/1\.852/, 'Traccar keeps the limit in knots');
  assert.match(r, /a\[key\]=ns\.join\(','\)/, 'the attribute the alert hook on the server reads');
  assert.match(r, /function atWaKey\(ty\)\{return ty&&AT_WA_TYPES\.indexOf\(ty\)>=0\?'alertWhatsapp_'\+ty:'alertWhatsapp'\}/, 'alertWhatsapp for every type, alertWhatsapp_<type> for one');
  assert.match(readFileSync(new URL('../api/events-hook.js', import.meta.url), 'utf8'), /dev\??\.attributes\?\.alertWhatsapp/);
  // The event text, as the old screen
  const ctx = { T: (a) => a, num: n => String(Math.round(n)), geos: [{ tid: 30, name: 'Yard' }] }; vm.createContext(ctx);
  vm.runInContext(r.slice(r.indexOf('var ATEV='), r.indexOf('function atOn(')) + r.slice(r.indexOf('function atText('), r.indexOf('function atUnits(')), ctx);
  assert.equal(vm.runInContext("atText({type:'deviceOverspeed',attributes:{speed:70}})", ctx), 'تجاوز السرعة (130 كم/س)');
  assert.equal(vm.runInContext("atText({type:'alarm',attributes:{alarm:'powerCut'}})", ctx), 'إنذار: فصل الكهرباء');
  assert.equal(vm.runInContext("atText({type:'geofenceEnter',geofenceId:30,attributes:{}})", ctx), 'دخول منطقة — Yard');
  assert.equal(vm.runInContext("atText({type:'somethingNew',attributes:{}})", ctx), 'somethingNew', 'an unknown type is shown as it came');
  const a0 = app.indexOf('function rAlerts(full){'), a = app.slice(a0, a0 + 600);
  assert.match(a, /if\(!full&&\$\('#alTr'\)&&!AT\.loading&&\(AT\.gen!==GEN\|\|AT\.key!==atKey\(\)/, 'reloads when the vehicles in view change');
  assert.match(app, /'\+T\('قواعد هذه الصفحة تعمل وهي مفتوحة فقط\./, 'the page rules say they work only while it is open');
  assert.match(doc, /\| Alerts \(`alerts`\) \| `alerts` \| Moved \|/);
});

test('geofences: read from and saved in Traccar for a signed-in account, as the old screen; the browser list for the key alone', () => {
  const r0 = app.indexOf('var GTR='), r = app.slice(r0, app.indexOf('function initGeo(', r0));
  assert.ok(r0 > 0);
  assert.match(r, /function geoLive\(\)\{return S\.source==='live'&&S\.via==='session'\}/);
  assert.match(r, /trJson\('\/geofences'\)/);
  assert.match(r, /trJson\('\/geofences',\{method:'POST',body:gtrBody\(g,null\)\}\)/);
  assert.match(r, /trJson\('\/permissions',\{method:'POST',body:\{deviceId:id,geofenceId:tid\}\}\)/);
  assert.match(r, /u\.devId!=null&&cuvHas\(u\.devId\)/, 'only the vehicles in view, by their Traccar id');
  assert.match(app, /trJson\('\/geofences\/'\+z\.tid,\{method:'DELETE'\}\)/);
  assert.match(app, /trJson\('\/geofences\/'\+g\.tid,\{method:'PUT',body:gtrBody\(g,g\.raw\)\}\)/);
  assert.match(app, /S\.lastSync=Date\.now\(\);gtrSync\(\);geoCheck\(\);/, 'entry and exit checks run on the Traccar list');
  assert.match(app, /SAMPLE_IN_LIVE\[S\.view\]&&!\(S\.view==='geo'&&geoLive\(\)\)/, 'the sample notice stays for the browser list only');
  // Traccar's text form both ways: latitude first, ring closed, the closing point dropped when read
  const ctx = { okGeo: g => g.kind === 'c' ? isFinite(g.lat) && isFinite(g.lon) && isFinite(g.r) : Array.isArray(g.pts) && g.pts.length > 2 };
  vm.createContext(ctx);
  vm.runInContext(r.slice(r.indexOf('function gtrParse('), r.indexOf('function gtrLocal(')), ctx);
  assert.equal(vm.runInContext("gtrWkt({kind:'c',lat:24.7,lon:46.6,r:900.4})", ctx), 'CIRCLE (24.700000 46.600000, 900)');
  assert.equal(vm.runInContext("gtrWkt({kind:'p',pts:[[1,2],[3,4],[5,6]]})", ctx), 'POLYGON((1.000000 2.000000, 3.000000 4.000000, 5.000000 6.000000, 1.000000 2.000000))');
  assert.equal(vm.runInContext("JSON.stringify(gtrParse({id:7,name:'A',area:'POLYGON((1 2, 3 4, 5 6, 1 2))'}).pts)", ctx), '[[1,2],[3,4],[5,6]]');
  assert.equal(vm.runInContext("gtrParse({id:8,name:'B',area:'CIRCLE (24.7 46.6, 900)',attributes:{alertExit:false}}).aout", ctx), false);
  assert.equal(vm.runInContext("gtrParse({id:9,name:'C',area:'LINESTRING (1 2, 3 4)'})", ctx), null, 'another shape is not drawn');
  // Moving the browser list asks first and keeps whatever did not save
  assert.match(app, /if\(t\.id==='gMove'&&GTR\.on&&!GTR\.busy\)\{var lst=gtrLocal\(\);if\(lst\.length\)confirmBox\(/);
  assert.match(app, /ls\('dtp-geo',left\)/);
});

test('maintenance: work orders, inspections, Traccar plans and reliability for a signed-in account, as the old screen', () => {
  const r0 = app.indexOf('var MTL='), r = app.slice(r0, app.indexOf('function rMaint(full){', r0));
  assert.ok(r0 > 0);
  assert.match(app, /function rMaint\(full\)\{if\(S\.source==='live'&&!mlBrowserOnly\(\)\)\{rMaintLive\(full\);return\}/, 'live mode never shows the sample records');
  // Review finding 72: with no database or with the key alone, live falls back to this browser's records, said in words, never samples
  assert.match(app, /function mlBrowserOnly\(\)\{return S\.source==='live'&&\(S\.via!=='session'\|\|\(MTL\.gen===GEN&&!!MTL\.noStore\)\)\}/);
  // The access key alone never reaches the server lists: it gets this browser's screen with a note (review finding 72)
  assert.match(app, /if\(S\.source==='live'&&!mlBrowserOnly\(\)\)\{rMaintLive/, 'the access key alone gets nothing');
  assert.ok([...app.matchAll(/mlOldNote\(\)/g)].length >= 4);
  assert.doesNotMatch(r, /x-dashboard-key|S\.key/, 'the access key is never sent');
  assert.doesNotMatch(app.match(/var SAMPLE_IN_LIVE=\{[^}]*\}/)[0], /maint:/);
  // The store's own lists, every page, saved one record at a time as the server takes them
  assert.match(r, /Promise\.all\(\[stAll\('workOrders'\),stAll\('inspections'\)\]\)/);
  assert.match(r, /stPost\(\[\{c:c,r:r\}\]\)/);
  assert.match(r, /deviceId:\+f\.get\('d'\)/); assert.match(r, /value="'\+u\.devId\+'"/, 'the Traccar device id, never the page id');
  // Preventive plans: read and saved in Traccar as the account, linked by permission
  assert.match(r, /trJson\('\/maintenance',\{q:'deviceId='\+u\.devId\}\)/);
  assert.match(r, /trJson\('\/maintenance',\{method:'POST'/);
  assert.match(r, /trJson\('\/permissions',\{method:'POST',body:\{deviceId:id,maintenanceId:m\.id\}\}\)/);
  // Next due as the old screen: 1180 h with a 250 h plan from 0 is due at 1250 h, 70 h left
  const f = r.match(/var next=(cur<m\.start\?m\.start:m\.start\+m\.period\*\(Math\.floor\(\(cur-m\.start\)\/m\.period\)\+1\)),left=next-cur/);
  assert.ok(f); const ctx = {}; vm.createContext(ctx);
  assert.equal(vm.runInContext('var cur=1180,m={start:0,period:250};' + f[1], ctx), 1250);
  assert.equal(vm.runInContext('var cur=10,m={start:100,period:250};' + f[1], ctx), 100);
  // Reliability from the server; a missing value is shown as missing, never zero; narrowed by the customer picker
  assert.match(r, /fetch\('api\/analytics\?from='/);
  assert.match(r, /cuvHas\(v\.deviceId\)/); assert.match(r, /cuvRecs\(/);
  assert.match(r, /function mlUnits\(\)\{return units\.filter\(function\(u\)\{return u\.devId!=null&&cuvHas\(u\.devId\)\}\)\}/);
  // A failed inspection offers a corrective work order and asks first
  assert.match(r, /if\(fails\.length\)confirmBox\(/);
  // A live refresh does not wipe an inspection being filled in or an open form
  assert.match(app, /!\(S\.view==='maint'&&S\.source==='live'&&\(mlTab==='ins'\|\|\$\('#modal'\)\.classList\.contains\('on'\)\)\)/);
});

test('billing: invoices and plans from the company store for a signed-in account, as the old screen', () => {
  const r0 = app.indexOf('var BLV='), r = app.slice(r0, app.indexOf('function rBilling(full){', r0));
  assert.ok(r0 > 0);
  assert.match(app, /function rBilling\(full\)\{if\(S\.source==='live'\)\{rBillingLive\(full\);return\}genBill\(\);/, 'live mode never shows the sample records');
  assert.match(r, /if\(S\.via!=='session'\)\{el\.innerHTML=/, 'the access key alone gets nothing');
  assert.doesNotMatch(r, /x-dashboard-key|S\.key/, 'the access key is never sent');
  // Writes are for a system administrator only, and only the ones the server takes: plans, payment status, op invoice
  assert.match(r, /if\(!adm\)return;/);
  assert.match(r, /stPost\(\[\{c:'invoices',r:\{no:v\.no,paid:!v\.paid\}\}\]\)/);
  assert.match(r, /stPost\(\[\{c:'plans',r:pl\}\]\)/);
  assert.match(r, /JSON\.stringify\(\{op:'invoice',invoice:v\}\)/);
  assert.match(r, /customerUserId:cu\.id/, 'the customer account decides the name on the server');
  // Issuing asks first; a second invoice for the same customer and month asks again (review finding 75)
  assert.equal([...r.matchAll(/confirmBox\(/g)].length, 2, 'issuing asks first');
  assert.match(r, /if\(again===true\)v\.again=true;/);
  // Every invoice the server keeps, page by page; narrowed by the customer picker on the account id, never the name
  assert.match(r, /stAll\('invoices'\)/); assert.match(r, /x\.more&&x\.next\?page\(x\.next,acc,n\+1\):acc/);
  assert.match(r, /cuvRecs\(d\.invoices,'inv'\)/); assert.match(app, /var u=by==='inv'\?r\.customerUserId:r\.userId;/);
  // The quote works in halalas as the server does: 2 devices at 45.50 is 91.00 + 13.65 VAT
  const ctx = {}; vm.createContext(ctx);
  const q = r.match(/var subH=(Math\.round\(p\.price\*100\)\*cu\.qty),vatH=(Math\.floor\(\(subH\*15\+50\)\/100\))/);
  assert.ok(q); vm.runInContext('var p={price:45.5},cu={qty:2};var subH=' + q[1] + ';var vatH=' + q[2], ctx);
  assert.deepEqual([ctx.subH, ctx.vatH], [9100, 1365]);
  // No ZATCA e-invoice claim: the screen and the printout both say so
  assert.match(r, /ليست فواتير إلكترونية مرتبطة بمنصة فاتورة \(ZATCA\)/); assert.match(r, /ليست فاتورة إلكترونية مرتبطة بمنصة فاتورة \(ZATCA\)/);
  assert.match(r, /'ar-SA-u-ca-gregory-nu-latn'/, 'the invoice date is Gregorian');
  assert.doesNotMatch(app.match(/var SAMPLE_IN_LIVE=\{[^}]*\}/)[0], /billing/, 'no sample-records notice over real invoices');
});

test('devices: Excel export with the same columns as the CSV, every cell as text', () => {
  const r0 = app.indexOf('function rDevices(full){'), r = app.slice(r0, app.indexOf('\n}', app.indexOf("xlsxOut('devices'", r0)) + 2);
  assert.match(r, /id="dvXl"/);
  assert.match(r, /csv\('devices',dvH\(\),dvR\(\)\)/); assert.match(r, /xlsxOut\('devices',dvH\(\),dvR\(\)\)/);
  assert.match(app, /function xlsxOut\(name,H,rows\)\{return obXlsx\(\)\.then\(function\(X\)\{var ws=X\.utils\.aoa_to_sheet\(\[H\]\.concat\(rows\)\.map\(function\(r\)\{return r\.map\(function\(v\)\{return v==null\?'':String\(v\)\}\)\}\)\)/);
  assert.match(doc, /\| Devices \(`devices`\) \| `devices` \| Moved \|/);
});

test('SIM cards and the install template: Excel as in the old screens', () => {
  const r0 = app.indexOf('function rSims('), r = app.slice(r0, app.indexOf("xlsxOut('sims'", r0) + 40);
  assert.match(r, /id="simXl"/); assert.match(r, /csv\('sims',smH\(\),smR\(\)\)/); assert.match(r, /xlsxOut\('sims',smH\(\),smR\(\)\)/);
  const t0 = app.indexOf('function obTemplate('), t = app.slice(t0, app.indexOf('function rOnboard(', t0));
  assert.match(t, /X\.writeFile\(wb,'trackstations-devices-template\.xlsx'\)\},function\(\)\{obTemplateCsv\(row\)\}\)/, 'Excel, with the CSV template as fallback');
  assert.match(t, /ws\[k\]\.t='s'/, 'example cells are text');
  assert.match(doc, /Export is CSV or Excel/); assert.match(doc, /The template is Excel/);
});

test('old links: every screen the migration map marks Moved opens in the unified platform, and only those', () => {
  const moved = [...doc.matchAll(/^\| [^|]*\(`(\w+)`\) \| [^|]* \| Moved \|/gm)].map(m => m[1]).sort();
  const list = legacy.match(/const MOVED = \[([^\]]*)\]/)[1].match(/'(\w+)'/g).map(x => x.slice(1, -1)).sort();
  assert.equal(JSON.stringify(list), JSON.stringify(moved));
  assert.equal(moved.length, 22);
  assert.match(legacy, /if \(MOVED\.includes\(k\) && B\.modernLink\(k\)\) \{ location\.replace\(B\.modernLink\(k\)\); return; \}/, 'replace, so Back does not loop');
  const ctx = { B: {} }; vm.createContext(ctx); vm.runInContext(legacy.slice(legacy.indexOf('  const MODERN = {'), legacy.indexOf('  function modernNote(')), ctx);
  for (const k of moved) assert.ok(ctx.B.modernLink(k), k + ' has a place in the unified platform');
  assert.equal(ctx.B.moved('nosuch'), false, 'only the screens listed are redirected');
});
