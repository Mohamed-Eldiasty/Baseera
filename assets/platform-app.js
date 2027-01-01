/* Baseera Platform — app shell, login, router */
'use strict';
(function () {
  const $ = s => document.querySelector(s);
  const NAV = [['dash', '📊', 'لوحة التحكم'], ['map', '🗺️', 'الخريطة الحية'], ['history', '🛣️', 'سجل المسارات'], ['geofences', '📍', 'المناطق الجغرافية'], ['alerts', '🔔', 'التنبيهات'],
    ['vehicles', '🚚', 'المركبات وقراءات المحرك'], ['devices', '📟', 'الأجهزة'], ['registry', '🗂️', 'سجل الأجهزة والمركبات'], ['onboard', '🔧', 'تركيب جهاز'], ['sims', '📶', 'شرائح SIM'], ['equipment', '🚜', 'المعدات الثقيلة'], ['maintenance', '🛠️', 'الصيانة والاعتمادية'], ['analytics', '📉', 'التحليلات والحمولات'],
    ['reports', '📈', 'التقارير'], ['customers', '👥', 'العملاء'], ['companies', '🏢', 'الشركات والمستخدمين'], ['billing', '🧾', 'الاشتراكات والفواتير'], ['accounts', '💼', 'حسابات الشركات ومستوى الخدمة'], ['readiness', '✅', 'الجاهزية التنظيمية'], ['support', '🎧', 'الدعم الفني'], ['audit', '📜', 'سجل التغييرات'], ['settings', '⚙️', 'الإعدادات']];
  const NEEDS_DATA = ['onboard', 'maintenance', 'customers', 'billing', 'support', 'settings'];

  function shell() {
    document.body.innerHTML = `<div class="app"><aside class="side" id="side"><div class="brand"><img src="/icons/icon-192.png" alt=""><div><b>Trackstations</b><small>Fleet</small></div></div>
      <nav>${NAV.filter(n => (!['customers', 'onboard'].includes(n[0]) || B.isAdmin())
        && (!['companies', 'accounts'].includes(n[0]) || ['super_admin', 'tenant_admin'].includes(B.state.role) || (n[0] === 'accounts' && B.isAdmin()))
        && (n[0] !== 'readiness' || B.isAdmin() || ['tenant_admin', 'fleet_manager'].includes(B.state.role)) && (n[0] !== 'audit' || B.isAdmin()) && (n[0] !== 'registry' || B.state.role)).map(([k, i, t]) => `<a href="#${k}" data-k="${k}"><span>${i}</span>${t}</a>`).join('')}</nav>
      <div class="side-f">${B.demo ? '<span class="tag warn">وضع تجريبي</span>' : ''}<button type="button" class="btn ghost sm" id="logout">تسجيل الخروج</button></div></aside>
      <main><header class="top"><button type="button" class="burger" id="burger" aria-label="القائمة">☰</button><h2 id="title"></h2><span class="grow"></span>${B.isAdmin() ? '<label class="cust"><span>العميل</span><select id="cust" aria-label="عرض بيانات عميل"></select></label>' : ''}
      <span class="muted" id="upd" aria-live="polite"></span><span class="user">${B.esc(B.state.user?.name || '')}</span></header><div id="view" class="view"></div></main></div>`;
    $('#logout').onclick = () => B.logout();
    if ($('#cust')) $('#cust').onchange = e => B.pickCustomer(e.target.value);
    $('#burger').onclick = () => $('#side').classList.toggle('open');
    $('#side').addEventListener('click', e => { if (e.target.closest('a')) $('#side').classList.remove('open'); });
  }

  B.fillCustomers = function () {
    const s = $('#cust'); if (!s) return;
    s.innerHTML = `<option value="">كل العملاء (${B.state.all.length})</option>${B.state.customers.map(c => `<option value="${c.id}">${B.esc(c.user.name)} (${c.ids.size})</option>`).join('')}<option value="none">مركبات غير موزعة (${B.state.all.filter(d => !B.ownersOf(d.id).length).length})</option>`;
    s.value = B.state.cust ?? ''; s.classList.toggle('on', B.state.cust !== null);
  };
  B.pickCustomer = function (v, view) {
    B.state.cust = v === '' || v === null ? null : v === 'none' ? 'none' : +v; try { sessionStorage.setItem('bsr_cust', B.state.cust ?? ''); } catch {}
    B.applyScope(); B.fillCustomers();
    if (view && location.hash !== '#' + view) location.hash = view; else route();
  };

  async function route() {
    const [k0, qs] = location.hash.slice(1).split('?'); const k = NAV.some(n => n[0] === k0) ? k0 : 'dash';
    // A screen whose features have all moved opens in the unified platform instead, old links and bookmarks included
    // (docs/platform-migration.md marks each as Moved). The old page stays for the screens still here.
    // An old route history link names its vehicle (#history?d=ID): the unified platform reads it from this tab's session storage
    if (k === 'history' && MOVED.includes(k)) { const d = new URLSearchParams(qs || '').get('d'); if (d && /^\d{1,10}$/.test(d)) try { sessionStorage.setItem('bsr_replay', d); } catch {} }
    if (MOVED.includes(k) && B.modernLink(k)) { location.replace(B.modernLink(k)); return; }
    const params = Object.fromEntries(new URLSearchParams(qs || ''));
    document.querySelectorAll('.side a').forEach(a => a.classList.toggle('on', a.dataset.k === k));
    $('#title').textContent = NAV.find(n => n[0] === k)[2];
    V.onTick = null; const el = $('#view'); el.innerHTML = '<div class="empty">جارِ التحميل…</div>';
    try {
      if (B.store.remote) await B.store.pull().catch(e => { if (!B.store.loaded && NEEDS_DATA.includes(k)) throw e; });
      if (location.hash.slice(1).split('?')[0] !== k0) return; // user moved on while loading
      await V[k](el, params); moreBar(el, k); modernNote(el, k); } catch (e) { el.innerHTML = `<div class="card empty">تعذّر التحميل: ${B.esc(e.message)}</div>`; }
  }

  // The screens that also exist in the unified platform (the modern design), and the name each has there. Each one keeps
  // working here until its features are all moved; this only adds a link that opens the same screen in the unified platform.
  // See docs/platform-migration.md for what each screen still lacks there.
  const MODERN = { dash: 'dash', map: 'map', history: 'replay', geofences: 'geo', alerts: 'alerts', vehicles: 'sens', equipment: 'equip',
    maintenance: 'maint', analytics: 'analytics', reports: 'reports', sims: 'sims', devices: 'devices', readiness: 'ready', audit: 'audit', support: 'support', companies: 'companies', registry: 'registry', accounts: 'accounts', customers: 'customers', onboard: 'onboard', billing: 'billing', settings: 'settings' };
  const MOVED = ['devices', 'registry', 'onboard', 'sims', 'customers', 'companies', 'accounts', 'readiness', 'support', 'audit', 'settings', 'billing', 'maintenance', 'geofences', 'alerts', 'analytics', 'reports', 'equipment', 'vehicles', 'dash', 'map', 'history'];
  B.moved = k => MOVED.includes(k);
  B.modernLink = k => MODERN[k] ? '/#platform/' + (B.demo ? 'fleet' : 'live') + '/' + MODERN[k] : null;
  function modernNote(el, k) {
    const href = B.modernLink(k); if (!href) return;
    const bar = document.createElement('div'); bar.className = 'warn-note modern-note';
    bar.innerHTML = `هذه الشاشة متاحة أيضًا في المنصة الموحّدة بالتصميم الجديد. <a class="btn sm ghost" href="${href}">فتحها في المنصة الموحّدة</a>`;
    el.prepend(bar);
  }

  // The server sends recent records only (review finding 2). Say so on the screens that list records, with a way to load older ones.
  const LIST_VIEWS = ['maintenance', 'onboard', 'billing', 'support', 'customers'];
  function moreBar(el, k) {
    if (!B.store.remote || !Object.keys(B.store.more).length || !LIST_VIEWS.includes(k)) return;
    const bar = document.createElement('div'); bar.className = 'warn-note';
    bar.innerHTML = `يظهر هنا آخر ${B.store.window?.days || 31} يوم وكل المفتوح فقط. <button type="button" class="btn sm ghost">تحميل الأقدم</button>`;
    bar.querySelector('button').onclick = async e => { e.target.disabled = true;
      try { const n = await B.store.loadMore(); B.toast(n ? `تم تحميل ${n} سجل أقدم` : 'لا توجد سجلات أقدم'); route(); } catch (x) { B.toast(x.message, 1); e.target.disabled = false; } };
    el.prepend(bar);
  }

  async function tick() {
    try { await B.refresh(); if (B.store.remote && B.store.loaded && B.store.changes().length) B.store.flush(); if ($('#upd')) $('#upd').textContent = 'تحديث ' + new Date().toLocaleTimeString('ar-SA-u-nu-latn'); V.onTick?.(); }
    catch (e) { if ($('#upd')) $('#upd').textContent = '⚠️ ' + e.message; }
  }

  async function start(user) {
    B.state.user = user; await B.store.init(); await B.loadRole(); shell();
    B.state.customers = []; B.state.cust = null;
    if (B.isAdmin()) { let v = null; try { v = sessionStorage.getItem('bsr_cust'); } catch {} B.state.cust = !v ? null : v === 'none' ? 'none' : +v || null;
      try { await B.loadCustomers(); } catch (e) { B.state.cust = null; B.toast('تعذّر تحميل العملاء: ' + e.message, 1); } }
    try { await B.refresh(); B.fillCustomers(); B.state.geofences = await B.api('/geofences').catch(() => []); } catch (e) { B.toast(e.message, 1); }
    window.addEventListener('hashchange', route); route();
    clearInterval(B.state.timer); B.state.timer = setInterval(tick, 10000);
  }

  B.logout = async function (expired) {
    clearInterval(B.state.timer);
    if (!B.demo && !expired) await B.api('/session', { method: 'DELETE' }).catch(() => {});
    B.demo = false; B.store.mode = 'local'; B.store.synced = new Map(); B.store.rev++; B.store.data = B.store.defaults({}); sessionStorage.removeItem('bsr_demo'); sessionStorage.removeItem('bsr_cust'); login(expired ? 'انتهت الجلسة، سجّل الدخول مرة أخرى' : '');
  };

  function login(msg) {
    window.removeEventListener('hashchange', route);
    document.body.innerHTML = `<div class="login"><form id="lg" class="card"><img src="/icons/icon-192.png" alt="Trackstations" width="72" height="72"><h1>منصة Trackstations</h1><p class="muted">تتبع وإدارة الأساطيل والمعدات</p>
      <label>البريد الإلكتروني<input name="email" type="email" required autocomplete="username"></label><label>كلمة المرور<input name="password" type="password" required autocomplete="current-password"></label>
      <button class="btn" type="submit">دخول</button><button type="button" class="btn ghost" id="demo">تجربة المنصة ببيانات تجريبية</button><p id="lg-m" class="err" aria-live="polite">${B.esc(msg || '')}</p></form></div>`;
    $('#lg').onsubmit = async e => { e.preventDefault(); const f = new FormData(e.target); $('#lg-m').textContent = '';
      try { const u = await B.api('/session', { method: 'POST', body: { email: f.get('email'), password: f.get('password') } }); start(u); }
      catch (err) { $('#lg-m').textContent = /401|Unauthorized/i.test(err.message) ? 'البريد أو كلمة المرور غير صحيحة' : /غير مصرّح/.test(err.message) ? 'هذا الحساب موقوف. تواصل مع إدارة Trackstations' : /محاولات/.test(err.message) ? err.message : /not configured|503/.test(err.message) ? 'الخادم غير مُعدّ بعد — جرّب الوضع التجريبي' : 'تعذّر الاتصال: ' + err.message; } };
    $('#demo').onclick = () => { B.demo = true; sessionStorage.setItem('bsr_demo', '1'); B.api('/session').then(start); };
  }

  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); B.installPrompt = e; });
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => {});

  if (sessionStorage.getItem('bsr_demo')) { B.demo = true; B.api('/session').then(start); }
  else B.api('/session').then(start).catch(() => login());
})();
