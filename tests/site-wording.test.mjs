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
    'Vehicle Cameras': 's', 'Integrations & API': 'p', 'Security & Immobilization': 's',
    'Trips & Dispatch (JMS)': 'p', 'Tonnage Utilization': 'p', 'Cold Chain': 'p', 'Compliance & Wasl': undefined,
    'Smart Insights': 'p', 'Total Cost of Ownership': 'p', 'Driver App': 'p', 'Rental Management': 'p', 'Sensors': 'p',
    // these four run on the company's own data in live mode (maintenance, inspections, documents, simplified invoices)
    'Billing & Subscriptions': undefined, 'Preventive Maintenance': undefined, 'Digital Inspections': undefined,
    'Live Vehicle Tracking': undefined, 'Geofencing': undefined, 'Reports & Analytics': undefined,
  };
  for (const [en, st] of Object.entries(want)) assert.equal(byEn(en)?.st, st, en);
  const feat = (en, f) => byEn(en).f.find(x => x[1] === f);
  assert.equal(feat('Driver Behavior & ID', 'Driver ID')[2], 's');
  assert.equal(feat('Trips & Dispatch (JMS)', 'Customer tracking link')[2], 's');
  assert.equal(feat('Reports & Analytics', 'Scheduled email reports')[2], 's');
  assert.equal(feat('Fuel Monitoring', 'Drain alerts')[2], 'p');
  assert.equal(feat('Compliance & Wasl', 'Wasl link')[2], 's', 'the Wasl link itself waits for the authority');
  assert.ok(!feat('Digital Inspections', 'Automatic work orders'), 'a person opens the work order from the failed items');
  assert.ok(!feat('Billing & Subscriptions', 'MRR & ARR'), 'the billing screen shows no MRR or ARR');
  // review finding 118: the integrations card's three extras are not built yet
  for (const f of ['Event webhooks', 'Power BI', 'WhatsApp & SMS']) assert.equal(feat('Integrations & API', f)[2], 's', f);
  assert.match(index, /function stg\(s\)\{return s\?'<span class="stg '\+s\+'">'\+\(s==="s"\?b\("قريبًا","Coming soon"\):b\("معاينة","Preview"\)\)/);
});

test('the Why-us table lists each capability with its status today and makes no claim about other platforms', () => {
  const CMP = arrayFrom(index, 'CMP');
  assert.ok(CMP.length >= 12);
  for (const r of CMP) assert.ok(['l', 'p', 's'].includes(r[2]), r[1]);
  const live = CMP.filter(r => r[2] === 'l').map(r => r[1]);
  assert.deepEqual(live, ['Live tracking & trip replay', 'Geofencing with enter/exit alerts', 'Reports with Excel & CSV export', 'Full Arabic interface & local support',
    'Preventive maintenance, work orders & inspections', 'Operating card & document tracking']);
  assert.doesNotMatch(index, /Traditional tracking|منصات التتبع التقليدية|محدود \/ غير متوفر/);
  assert.doesNotMatch(index, /لتغطي ما لا تغطيه/);
});

test('FAQ and assistant answer the ERP question with "not yet", and engine data depends on the device', () => {
  const FAQ = arrayFrom(index, 'FAQ');
  const erp = FAQ.find(q => /ERP/.test(q[1]));
  // a read-only API is in preview since #64 (finding 105): partly, never "yes"
  assert.match(erp[2], /^جزئيًا/); assert.match(erp[3], /^Partly/); assert.doesNotMatch(erp[2], /^نعم/);
  const engine = FAQ.find(q => /engine data/.test(q[1]));
  assert.doesNotMatch(engine[2], /^نعم/); assert.match(engine[3], /the engine data the device sends/);
  assert.match(bot, /ليس متاحًا بعد، وهو ضمن خطتنا/);
  assert.doesNotMatch(bot, /المنصة جاهزة للتكامل/);
  assert.doesNotMatch(bot, /صيانة تنبؤية تقدّر/);
  assert.doesNotMatch(bot, /المساعد الذكي|smart assistant/);
});

test('maintenance, inspections, document tracking and billing are no longer called a preview with sample data', () => {
  for (const [name, src] of [['index.html', index], ['assistant.js', bot], ['pricing.html', pricing], ['devices.html', read('devices.html')]]) {
    assert.doesNotMatch(src, /(الصيانة|أوامر العمل|الفحص الرقمي|الامتثال|الفوترة)[^.\n'"]{0,40}(كمعاينة|\(معاينة\))/, name);
    assert.doesNotMatch(src, /ببيانات تجريبية حتى الإطلاق|on sample data until launch/, name);
    assert.doesNotMatch(src, /[Tt]he the /, name);
  }
  const prev = index.slice(index.indexOf('<span class="ar">معاينة الآن</span>'), index.indexOf('<span class="ar">بعد الاعتماد</span>'));
  for (const word of ['الصيانة', 'الفحص', 'الامتثال', 'الفوترة', 'maintenance', 'inspections', 'compliance', 'billing']) assert.ok(!prev.includes(word), word);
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

test('one switch for every price: /assets/prices.js holds null, so no page carries a price figure (finding 79)', () => {
  const sw = read('assets/prices.js');
  assert.match(sw, /^window\.BASEERA_PRICES=null;$/m);
  const app = read('app.html');
  for (const [name, src] of [['pricing.html', pricing], ['index.html', index], ['assistant.js', bot], ['app.html', app]]) {
    assert.doesNotMatch(src, /price:(45|75|95|120)\b/, name + ': no package price in the source');
    assert.doesNotMatch(src, /\b(45|75|95|120) ?(ر\.س|SAR)/, name);
  }
  assert.doesNotMatch(pricing, /SHOW_PRICES/);
  assert.match(pricing, /<script src="\/assets\/prices\.js"><\/script>/);
  assert.match(index, /<script src="\/assets\/prices\.js"><\/script>/);
  assert.match(app, /<script src="\/assets\/prices\.js"><\/script><\/head>/);
  for (const f of ['devices.html', 'support.html', 'status.html', 'privacy.html', '404.html'])
    assert.match(read(f), /<script src="\/assets\/prices\.js" defer><\/script><script src="\/assistant\.js" defer><\/script>/, f);
});

// Run the packages page's own script with a fake document and a given switch value.
function renderPlans(prices) {
  const code = pricing.match(/<script>\n\/\* Edit the packages[\s\S]*?<\/script>/)[0].replace(/^<script>|<\/script>$/g, '');
  const el = { innerHTML: '' };
  vm.runInNewContext(code, { window: { BASEERA_PRICES: prices }, document: { getElementById: () => el } });
  return el.innerHTML;
}

test('packages page: «حسب الطلب» while the switch is null, the published figure once it is set', () => {
  const off = renderPlans(null);
  assert.equal((off.match(/حسب الطلب/g) || []).length, 3);
  assert.doesNotMatch(off, /\d+ <small>ر\.س/);
  const on = renderPlans({ basic: 11, pro: 22, heavy: 33 });
  for (const n of [11, 22, 33]) assert.match(on, new RegExp('>' + n + ' <small>ر\\.س / جهاز / شهر</small>'));
  assert.doesNotMatch(on, /حسب الطلب/);
});

test('savings calculator: the subscription field starts empty and the result says it is before the subscription', () => {
  assert.match(index, /<input id="c-sub" type="number" min="0" max="2000" value=""/);
  assert.match(index, /sub=\$\("#c-sub"\)\.value\.trim\(\)===""\?null:/);
  assert.match(index, /subT=sub==null\?null:n\*sub,net=sub==null\?gross:gross-subT,/);
  assert.match(index, /b\("التوفير الشهري قبل الاشتراك","Monthly savings before the subscription"\)/);
  assert.match(index, /subT==null\?b\("حسب عرض السعر","As quoted"\)/);
  assert.match(index, /if\(P&&\+P\.pro>0\)\$\("#c-sub"\)\.value=\+P\.pro/);
});

test('assistant: savings before the subscription until prices are published, and it says it is automated (79, 80)', () => {
  const fn = bot.match(/function subPrice\(\)[^\n]*\nfunction savings\(n\)[^\n]*/)[0];
  const run = prices => { const box = { window: { BASEERA_PRICES: prices } }; vm.runInNewContext(fn + ';out=savings(50)', box); return box.out; };
  const off = run(null), on = run({ basic: 1, pro: 100, heavy: 2 });
  assert.equal(off.before, true); assert.equal(on.before, false);
  assert.equal(Math.round(off.net - on.net), 5000, 'only a published price is taken off');
  assert.match(bot, /التوفير الشهري'\+\(r\.before\?' قبل الاشتراك'/);
  assert.match(bot, /var aiOff=true,open=false,busy=false;/);
  assert.doesNotMatch(bot, /مدعوم بالذكاء الاصطناعي' *\)|store\('bsr-ai-off'\)===true/);
});

test('assistant answers engine stop, geofences, tyres, rental and e-invoicing, each with its status (80)', () => {
  const kb = bot.match(/var KB=\[[\s\S]*?\n\];/)[0];
  const box = {}; vm.runInNewContext(kb.replace('var KB', 'out'), box);
  const norm = s => s.toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
  const pick = q => { const t = ' ' + norm(q) + ' '; let best = null, bs = 0; for (const it of box.out) { let sc = 0; for (const w of it.w) { const n = norm(w); if (t.includes(n)) sc += n.length > 4 ? 2 : 1; } if (sc > bs) { bs = sc; best = it; } } return best && best.k; };
  assert.equal(pick('Can you stop the engine remotely?'), 'immob');
  assert.equal(pick('هل يمكن إيقاف المحرك عن بعد؟'), 'immob');
  assert.equal(pick('Do you have geofences?'), 'geofence');
  assert.equal(pick('ضغط الإطارات'), 'tires');
  assert.equal(pick('rental contracts'), 'rental');
  assert.equal(pick('ZATCA e-invoice'), 'einv');
  const a = k => box.out.find(x => x.k === k).a;
  assert.match(a('immob')[0], /ليس متاحًا بعد/);
  assert.match(a('einv')[0], /ليست مربوطة بمنصة فاتورة/);
});

test('demo billing uses example amounts marked «مثال» while the switch is null; live plans carry no default price (79)', () => {
  const app = read('app.html');
  assert.match(app, /var PLANS=\[\['ess','الأساسية','Essential',pxOf\('basic',50\)\]/);
  assert.match(app, /PXNOTE=function\(\)\{return PX\?'':'<div class="note" id="blEx">'\+T\('أسعار الباقات هنا أمثلة للعرض فقط وليست أسعار Trackstations/);
  assert.match(app, /T\('فاتورة ضريبية \(نموذج\)','Tax invoice \(sample\)'\)\+\(PX\?'':T\(' · الأسعار مثال'/);
  assert.match(app, /BLPLANS=\[\{id:'basic',name:'أساسي — تتبع',price:pxOf\('basic',0\)\}/);
  assert.match(app, /var CUPL=BLPLANS;/);
  assert.match(app, /if\(!\(\+p\.price>0\)\)\{\$\('#blErr'\)\.textContent=T\('حدد سعر هذه الباقة أولًا/);
  assert.match(app, /function genBill\(\)\{if\(BL&&BL\.cust&&\(S\.source!=='demo'\|\|BL\.px===PXV\)\)return;/);
});

test('home page sentences about demo features carry Preview or Coming soon (81, 82) and the devices page marks PM by hours (83)', () => {
  for (const s of ['قياس مستوى الخزان، ورصد التعبئة والسحب في المنصة معاينة.', 'وسجل الحرارة وشهادات الالتزام في المنصة معاينة.',
    'وتنبيه التسريب قريبًا.', 'وتنبيه الفتح خارج المواقع المسموحة قريبًا.', 'الحالة والاستغلال، والتكاليف معاينة.',
    'وإدارة العقود معاينة.', 'وإدارة الرحلات وإثبات التسليم معاينة.', 'وشهادات الالتزام معاينة.', 'وعدّ الدورات والإنتاجية معاينة.',
    'والأطنان المنقولة معاينة.', 'والكاميرات والتكاملات قريبًا.'])
    assert.ok(index.includes(s), s);
  for (const old of ['لحظة بلحظة."', 'تنبيه فوري عند التسريب', 'with instant leak alerts', 'Alerts when doors open outside allowed zones', 'حسابات منفصلة لكل عميل', 'Per-customer accounts'])
    assert.ok(!index.includes(old), old);
  assert.match(index, /وحساب لكل شركة يضيف فريق Trackstations مستخدميه وصلاحياتهم/);
  assert.match(read('devices.html'), /صيانة وقائية حسب ساعات التشغيل<\/span>/);
});
