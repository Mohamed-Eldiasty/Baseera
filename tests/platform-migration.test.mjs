// Moving the old platform (platform.html) into the unified one (app.html): SIM cards, links between the two, the migration map.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { simFrom, vehicleFrom } from '../api/_tracking.js';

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
  assert.match(r, /S\.source==='live'\?T\('كما سُجّلت على كل جهاز في Traccar','As recorded on each device in Traccar'\):T\('بيانات محاكاة','Simulated data'\)/);
  assert.match(r, /csv\('sims'/, 'the list exports');
  assert.match(app, /phone:v\.sim&&v\.sim\.phone\|\|'',sim:v\.sim\|\|null,/, 'a signed-in account reads the same SIM facts');
  assert.equal((app.match(/\['sims','شرائح SIM','SIM cards'\]/g) || []).length, 2, 'the screen is in both navigation lists');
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
  assert.equal(ctx.B.modernLink('customers'), null, 'a screen with no counterpart gets no link');
  ctx.B.demo = true; assert.equal(ctx.B.modernLink('dash'), '/#platform/fleet/dash', 'the old demo opens the simulation');
  const added = (app.match(/\[([^\]]*)\]\.forEach\(addView\)/) || [])[1] || '';
  for (const v of new Set([...m.slice(0, m.indexOf('};')).matchAll(/: '([a-z]+)'/g)].map(x => x[1]))) assert.ok(app.includes('id="v-' + v + '"') || added.includes("'" + v + "'"), v + ' exists in the unified platform');
  assert.match(legacy, /await V\[k\]\(el, params\); moreBar\(el, k\); modernNote\(el, k\);/);
});

test('the migration map lists every old screen and redirects none before it is moved', () => {
  const nav = [...legacy.matchAll(/\['([a-z]+)', '[^']+', '[^']+'\]/g)].map(x => x[1]);
  assert.equal(nav.length, 22);
  for (const k of nav) assert.match(doc, new RegExp('\\(`' + k + '`\\)'), k);
  assert.match(doc, /None is redirected yet/);
  assert.equal(/location\.(replace|href\s*=)/.test(legacy), false, 'the old platform does not send anyone away');
});
