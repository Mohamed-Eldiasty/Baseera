// Arabic / English switch for the small pages (devices, support, status, privacy).
// Uses the same saved choice ('dt-lang') as the home page, so the language follows the visitor between pages.
// Loaded in <head> so an English visitor never sees the Arabic text first.
(function () {
  var h = document.documentElement;
  function saved() { try { return localStorage.getItem('dt-lang'); } catch (e) { return null; } }
  function cur() { return h.lang === 'en' ? 'en' : 'ar'; }
  function apply(l) {
    l = l === 'en' ? 'en' : 'ar';
    h.lang = l; h.dir = l === 'ar' ? 'rtl' : 'ltr';
    var t = h.getAttribute('data-title-' + l); if (t) document.title = t;
    if (!document.body) return l;
    var b = document.getElementById('langBtn');
    if (b) { b.textContent = l === 'ar' ? 'EN' : 'ع'; b.setAttribute('aria-label', l === 'ar' ? 'English' : 'العربية'); }
    var ph = document.querySelectorAll('[data-ph-' + l + ']');
    for (var i = 0; i < ph.length; i++) ph[i].placeholder = ph[i].getAttribute('data-ph-' + l);
    return l;
  }
  function set(l) {
    l = apply(l);
    try { localStorage.setItem('dt-lang', l); } catch (e) {}
    try { document.dispatchEvent(new CustomEvent('langchange', { detail: l })); } catch (e) {}
  }
  window.siteLang = { get: cur, set: set, t: function (ar, en) { return cur() === 'en' ? en : ar; } };
  apply(saved() || h.lang);
  document.addEventListener('DOMContentLoaded', function () {
    apply(cur());
    var b = document.getElementById('langBtn');
    if (b) b.addEventListener('click', function () { set(cur() === 'ar' ? 'en' : 'ar'); });
    var y = document.getElementById('yr'); if (y) y.textContent = new Date().getFullYear();
  });
})();
