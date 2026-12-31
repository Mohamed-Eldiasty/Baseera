// The public site's small pages: Arabic and English, links between them, the privacy note on the forms,
// the 404 page and robots.txt, and no Egyptian dialect in the product's own text.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, readdirSync } from 'node:fs';
import { startBaseera } from './helpers.mjs';

const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const SMALL = ['devices.html', 'support.html', 'status.html', 'privacy.html', '404.html'];
const count = (s, re) => (s.match(re) || []).length;

test('every small page shows each text in Arabic and in English, with a language button', () => {
  for (const f of SMALL) {
    const s = read(f);
    assert.ok(count(s, /class="ar"/g) > 3, f);
    assert.equal(count(s, /class="ar"/g), count(s, /class="en"/g), f + ': each Arabic text has its English one');
    assert.match(s, /<head>[\s\S]*<script src="\/assets\/site-lang\.js"><\/script>[\s\S]*<\/head>/, f + ': language set before the page shows');
    assert.match(s, /id="langBtn"/, f);
    assert.match(s, /data-title-en="[^"]+"/, f);
    for (const link of ['/privacy.html', '/support.html', '/status.html']) assert.ok(s.includes('href="' + link + '"'), f + ' links ' + link);
    assert.ok(s.includes('href="/#platform/live"'), f + ': sign-in goes to the unified platform');
  }
  assert.match(read('assets/site.css'), /html\[lang=en\] \.ar,html\[lang=ar\] \.en\{display:none!important\}/);
});

test('the home page links support, service status and privacy, and the request form says how its data is used', () => {
  const s = read('index.html'), foot = s.slice(s.indexOf('<footer'), s.indexOf('</footer>'));
  for (const link of ['/support.html', '/status.html', '/privacy.html']) assert.ok(foot.includes('href="' + link + '"'), link);
  const form = s.slice(s.indexOf('id="qform"'), s.indexOf('</form>', s.indexOf('id="qform"')));
  assert.match(form, /class="pnote"[\s\S]*href="\/privacy\.html"/);
  for (const id of ['demo', 'ticket']) {
    const sp = read('support.html'), f = sp.slice(sp.indexOf('id="' + id + '"'), sp.indexOf('</form>', sp.indexOf('id="' + id + '"')));
    assert.match(f, /class="note"[\s\S]*href="\/privacy\.html"/, id);
  }
});

test('the devices page lists the FMC130 that the first fleet uses', () => {
  assert.match(read('devices.html'), /<h3>Teltonika FMC130<\/h3>/);
});

test('the support answers match what the platform does', () => {
  const s = read('support.html');
  assert.doesNotMatch(s, /مدير العميل" يستطيع إنشاء مستخدمين/, 'customers do not create their own users; Baseera does');
  assert.doesNotMatch(s, /يصلك تقرير شهري تلقائي/, 'the monthly summary has to be turned on first');
});

test('the language script follows the saved choice and the button switches it', () => {
  const store = {}, listeners = {}, btn = { textContent: '', listeners: {}, setAttribute() {}, addEventListener(e, f) { this.listeners[e] = f; } };
  const html = { lang: 'ar', dir: 'rtl', getAttribute: k => ({ 'data-title-en': 'Devices', 'data-title-ar': 'الأجهزة' })[k] };
  const ph = { placeholder: 'ع', getAttribute: k => k === 'data-ph-en' ? 'e.g.' : 'مثال' };
  const doc = { documentElement: html, title: '', body: {}, addEventListener: (e, f) => { listeners[e] = f; }, dispatchEvent() {},
    getElementById: id => id === 'langBtn' ? btn : id === 'yr' ? { textContent: '' } : null, querySelectorAll: sel => sel.includes('data-ph-') ? [ph] : [] };
  store['dt-lang'] = 'en';
  const w = { document: doc, localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } }, CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o.detail; } } };
  w.window = w; vm.createContext(w); vm.runInContext(read('assets/site-lang.js'), w);
  listeners.DOMContentLoaded();
  assert.deepEqual([html.lang, html.dir, doc.title, btn.textContent, ph.placeholder], ['en', 'ltr', 'Devices', 'ع', 'e.g.']);
  btn.listeners.click();
  assert.deepEqual([html.lang, html.dir, store['dt-lang'], btn.textContent, w.siteLang.t('ع', 'e')], ['ar', 'rtl', 'ar', 'EN', 'ع']);
});

test('no Egyptian dialect in the product text', () => {
  const files = ['index.html', 'app.html', 'lead-form.js', ...SMALL, ...readdirSync(new URL('../assets/', import.meta.url)).filter(f => /^platform-.*\.js$/.test(f)).map(f => 'assets/' + f)];
  const DIALECT = /عشان|فاضي|مفيش|مفيه|بيخلي|(?<!ال)لازم |فتحنا واتساب|من غير ساعات|اللي ساعات|اللي ليها/;
  for (const f of files) {
    const hit = read(f).match(DIALECT);
    assert.equal(hit, null, f + ': ' + (hit && hit[0]));
  }
});

test('robots.txt keeps the API out of search engines, and still only 12 functions', () => {
  assert.match(read('robots.txt'), /^User-agent: \*\nDisallow: \/api\/\nDisallow: \/track\.html\n$/);
  const fns = readdirSync(new URL('../api/', import.meta.url)).filter(f => f.endsWith('.js') && !f.startsWith('_'));
  assert.ok(fns.length <= 12, 'Vercel free plan: ' + fns.length);
});

test('a page that does not exist gets the 404 page with status 404', async t => {
  const s = await startBaseera({}); t.after(() => s.stop());
  const r = await s.call('/no-such-page.html');
  assert.equal(r.status, 404);
  assert.match(r.text, /Page not found/);
  assert.match(r.text, /name="robots" content="noindex"/);
  const robots = await s.call('/robots.txt');
  assert.equal(robots.status, 200);
  for (const p of ['/devices.html', '/support.html', '/status.html', '/privacy.html', '/assets/site-lang.js']) assert.equal((await s.call(p)).status, 200, p);
});
