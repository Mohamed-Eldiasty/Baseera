// The public site says what works today, what is a preview with sample data and what is coming.
// Nothing reads as working when it is a demo or missing, and the TGA sentence says the company is
// preparing to apply (nothing has been filed). Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const index = read('index.html'), bot = read('assistant.js'), pricing = read('pricing.html'), support = read('support.html');

// Pull a `var NAME=[...];` array out of the home page's inline script and evaluate it on its own.
function arrayFrom(src, name) {
  const m = src.match(new RegExp('var ' + name + '=\\[[\\s\\S]*?\\];(?=[ \\t]*\\n)'));
  assert.ok(m, name + ' found');
  const box = {};
  vm.runInNewContext(m[0].replace('var ' + name, 'out'), box);
  return JSON.parse(JSON.stringify(box.out));
}

test('the TGA sentence says the company is preparing to apply, in Arabic and English, on the page and in the assistant', () => {
  for (const [name, s] of [['index.html', index], ['assistant.js', bot]]) {
    assert.doesNotMatch(s, /في مرحلة \**التأهيل/, name);
    assert.doesNotMatch(s, /is in \**qualification/, name);
    assert.match(s, /تستعد للتقديم على التأهيل لدى الهيئة العامة للنقل/, name);
    assert.match(s, /preparing to apply for qualification with the Transport General Authority/, name);
  }
});

test('solution cards that are a demo or missing carry a Preview or Coming soon tag', () => {
  const SOL = arrayFrom(index, 'SOL');
  const byEn = en => SOL.find(s => s.en === en);
  const want = {
    'Vehicle Cameras': 's', 'Integrations & API': 's', 'Security & Immobilization': 's',
    'Trips & Dispatch (JMS)': 'p', 'Tonnage Utilization': 'p', 'Cold Chain': 'p', 'Compliance & Wasl': 'p',
    'Smart Insights': 'p', 'Total Cost of Ownership': 'p', 'Driver App': 'p', 'Rental Management': 'p',
    'Billing & Subscriptions': 'p', 'Preventive Maintenance': 'p', 'Digital Inspections': 'p', 'Sensors': 'p',
    'Live Vehicle Tracking': undefined, 'Geofencing': undefined, 'Reports & Analytics': undefined,
  };
  for (const [en, st] of Object.entries(want)) assert.equal(byEn(en)?.st, st, en);
  const feat = (en, f) => byEn(en).f.find(x => x[1] === f);
  assert.equal(feat('Driver Behavior & ID', 'Driver ID')[2], 's');
  assert.equal(feat('Trips & Dispatch (JMS)', 'Customer tracking link')[2], 's');
  assert.equal(feat('Reports & Analytics', 'Scheduled email reports')[2], 's');
  assert.equal(feat('Fuel Monitoring', 'Drain alerts')[2], 'p');
  assert.match(index, /function stg\(s\)\{return s\?'<span class="stg '\+s\+'">'\+\(s==="s"\?b\("قريبًا","Coming soon"\):b\("معاينة","Preview"\)\)/);
});

test('the Why-us table lists each capability with its status today and makes no claim about other platforms', () => {
  const CMP = arrayFrom(index, 'CMP');
  assert.ok(CMP.length >= 12);
  for (const r of CMP) assert.ok(['l', 'p', 's'].includes(r[2]), r[1]);
  const live = CMP.filter(r => r[2] === 'l').map(r => r[1]);
  assert.deepEqual(live, ['Live tracking & trip replay', 'Geofencing with enter/exit alerts', 'Reports with Excel & CSV export', 'Full Arabic interface & local support']);
  assert.doesNotMatch(index, /Traditional tracking|منصات التتبع التقليدية|محدود \/ غير متوفر/);
  assert.doesNotMatch(index, /لتغطي ما لا تغطيه/);
});

test('FAQ and assistant answer the ERP question with "not yet", and engine data depends on the device', () => {
  const FAQ = arrayFrom(index, 'FAQ');
  const erp = FAQ.find(q => /ERP/.test(q[1]));
  assert.match(erp[2], /^ليس بعد/); assert.match(erp[3], /^Not yet/);
  const engine = FAQ.find(q => /engine data/.test(q[1]));
  assert.doesNotMatch(engine[2], /^نعم/); assert.match(engine[3], /the engine data the device sends/);
  assert.match(bot, /ليس متاحًا بعد، وهو ضمن خطتنا/);
  assert.doesNotMatch(bot, /المنصة جاهزة للتكامل/);
  assert.doesNotMatch(bot, /صيانة تنبؤية تقدّر/);
  assert.doesNotMatch(bot, /المساعد الذكي|smart assistant/);
});

test('the roadmap says what is available now and no longer lists demo modules there', () => {
  const now = index.slice(index.indexOf('<span class="ar">متاح الآن</span>'), index.indexOf('<span class="ar">معاينة الآن</span>'));
  assert.ok(now.length > 0);
  for (const word of ['التأجير', 'الفوترة', 'تكلفة الملكية', 'الرحلات', 'Rental', 'billing']) assert.ok(!now.includes(word), word);
  assert.doesNotMatch(index, /الربع القادم|Next quarter/);
});

test('packages promise nothing that is not built: no store app, no WhatsApp alerts or auto report without a label, no "most popular"', () => {
  assert.doesNotMatch(pricing, /'تطبيق جوال'/);
  assert.doesNotMatch(pricing, /الأكثر طلبًا/);
  assert.match(pricing, /'تنبيهات واتساب \(قريبًا\)'/);
  assert.doesNotMatch(pricing, /تقرير شهري تلقائي/);
  assert.doesNotMatch(index, /<span class="ar">الأكثر طلبًا<\/span>/);
  assert.doesNotMatch(index, /<span class="ar">تطبيق جوال<\/span>/);
  assert.doesNotMatch(support, /ملخص شهري تلقائي بالبريد لحسابك عند الطلب/);
});

test('packages page shows «حسب الطلب» until the prices are approved, with the figures kept behind one switch', () => {
  assert.match(pricing, /const SHOW_PRICES=false;/);
  assert.match(pricing, /SHOW_PRICES\?p\.price\+' <small>ر\.س \/ جهاز \/ شهر<\/small>':'حسب الطلب'/);
  for (const n of [45, 75, 120]) assert.match(pricing, new RegExp('price:' + n + ','), 'figure ' + n + ' kept for when prices are approved');
  assert.doesNotMatch(bot, /\b(45|75|120) ?(ر\.س|SAR)/, 'the assistant names no package price');
});
