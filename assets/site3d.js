/* Trackstations home story: turns scrolling into the truck's journey.
   This small file decides between the 3D version and the light one (still pictures), and only then fetches the 3D files.
   The text is ordinary text in the page either way. */
const $ = id => document.getElementById(id), root = document.documentElement, story = $('story');
if (story) start();

function start() {
  const LAST = 11, chapters = [...story.querySelectorAll('.st-ch')], copies = chapters.map(c => c.querySelector('.st-copy')), stops = [...$('st-line').querySelectorAll('button')];
  const cv = $('st-cv'), stage = $('st-stage'), still = $('st-still'), head = document.querySelector('header'), home = $('v-home');
  const tags = {}; for (const el of $('st-tags').children) tags[el.id.slice(3)] = el;
  const ask = new URLSearchParams(location.search).get('view'), touch = matchMedia('(pointer: coarse)').matches, calm = matchMedia('(prefers-reduced-motion: reduce)');
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), ramp = (v, a, b) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const keep = v => { try { localStorage.setItem('ts-view', v); } catch (_) { /* private window: the choice lasts until the page closes */ } }, kept = () => { try { return localStorage.getItem('ts-view'); } catch (_) { return null; } };
  let mode = 'light', eng = null, renderer = null, loading = false, dead = false, p = 0, goal = 0, top = [], raf = 0, last = 0, moved = 0, auto = 0, inView = true, ratio = 1, W = 0, H = 0, slow = [], shownStop = -1, shownPct = -1;

  /* ---- can this device carry it? ---- */
  function gpu() {
    try {
      const c = document.createElement('canvas'), gl = c.getContext('webgl2', { failIfMajorPerformanceCaveat: !ask }); if (!gl) return null;
      const d = gl.getExtension('WEBGL_debug_renderer_info'), name = d ? String(gl.getParameter(d.UNMASKED_RENDERER_WEBGL)) : ''; gl.getExtension('WEBGL_lose_context')?.loseContext();
      return { soft: /swiftshader|llvmpipe|software|basic render/i.test(name) };
    } catch (_) { return null; }
  }
  const chip = gpu();
  function wanted() {
    if (!chip || dead) return 'light';
    if (ask === '3d' || ask === 'light') return ask;
    if (kept()) return kept() === '3d' ? '3d' : 'light';
    const net = navigator.connection || {}, mem = navigator.deviceMemory || 8, cores = navigator.hardwareConcurrency || 8;
    return calm.matches || net.saveData || /2g/.test(net.effectiveType || '') || mem < 3 || cores < 4 || chip.soft ? 'light' : '3d';
  }

  /* ---- scroll position to story position and back ---- */
  function measure() {
    story.style.setProperty('--hh', head.offsetHeight + 'px');
    const y0 = story.getBoundingClientRect().top + scrollY, vh = stage.clientHeight || innerHeight;
    top = chapters.map((c, i) => i ? y0 + c.offsetTop - vh * .5 : y0); top.push(y0 + story.offsetHeight - vh);
    if (mode === '3d' && eng) { const w = stage.clientWidth, h = stage.clientHeight; if (w && h && (w !== W || h !== H)) { W = w; H = h; eng.size(W, H, ratio = limit(ratio)); } }
  }
  const at = y => { let i = 0; while (i < LAST - 1 && y >= top[i + 1]) i++; return clamp(i + (y - top[i]) / Math.max(1, top[i + 1] - top[i]), 0, LAST); };
  const yOf = v => { const i = Math.min(LAST - 1, Math.floor(v)); return top[i] + (v - i) * (top[i + 1] - top[i]); };
  const go = (v, smooth) => scrollTo({ top: Math.round(yOf(v)), behavior: smooth ? 'smooth' : 'instant' });
  const most = () => Math.min(devicePixelRatio || 1, touch ? 1.6 : 1.75, Math.sqrt((touch ? 1.15e6 : 2.9e6) / Math.max(1, W * H)));
  const limit = r => clamp(r, .6, Math.max(.6, most()));

  /* ---- words, route line and labels ---- */
  const pad = n => String(n).padStart(2, '0');
  function words() {
    copies.forEach((el, k) => {
      const l = p - k, a = (k ? ramp(l, .05, .2) : 1) * (k < LAST - 1 ? 1 - ramp(l, k ? .84 : .8, k ? .95 : .93) : 1), o = a < .004 ? 0 : a;
      if (el._o !== o) { el._o = o; el.style.opacity = o.toFixed(3); el.style.transform = o === 1 || calm.matches ? '' : `translate3d(0,${((l < .5 ? 1 : -1) * (1 - o) * 34).toFixed(1)}px,0)`; el.style.pointerEvents = o > .5 ? '' : 'none'; }
    });
    const line = $('st-line'), k = clamp(Math.floor(p + .04), 0, LAST - 1), pct = Math.round(clamp(p / 10.94, 0, 1) * 100);
    line.style.setProperty('--p', clamp(p / LAST, 0, 1).toFixed(4));
    if (pct !== shownPct) { shownPct = pct; $('st-pct').textContent = pct + '%'; }
    if (k !== shownStop) { shownStop = k; names(); stops.forEach((s, i) => { s.classList.toggle('past', i <= k); if (i === k) s.setAttribute('aria-current', 'step'); else s.removeAttribute('aria-current'); }); }
  }
  const names = () => { $('st-name').textContent = chapters[Math.max(0, shownStop)].dataset[root.lang === 'en' ? 'en' : 'ar']; };
  function labels(out) {
    for (const k in tags) {
      const el = tags[k], t = out.tags[k], a = t ? t.a : 0;
      if (!a) { if (el._a) { el._a = 0; el.style.opacity = 0; } continue; }
      if (!el._w || el._lang !== root.lang) { el._w = el.offsetWidth; el._h = el.offsetHeight; el._lang = root.lang; }
      const card = k.startsWith('card'), x = clamp(t.x - el._w / 2, 6, W - el._w - 6), y = clamp(card ? t.y + 10 : t.y - el._h - 30, 84, H - 60);
      el._a = a; el.style.opacity = a.toFixed(2); el.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`; if (card) el.classList.toggle('on', !!t.on);
    }
    const d = out.data, put = (id, v) => { const e = $(id); if (e._v !== v) { e._v = v; e.textContent = v; } };
    if (d.speed != null) put('tg-kmh', Math.round(d.speed));
    if (d.tons != null) { put('tg-ton', d.tons.toFixed(1)); put('tg-trip', Math.max(1, d.trips)); }
    if (d.hour != null) { const m = Math.round(d.hour * 60 / 5) * 5; put('tg-time', pad(Math.floor(m / 60) % 24) + ':' + pad(m % 60)); }
  }

  /* ---- one frame ---- */
  function tick(now) {
    raf = requestAnimationFrame(tick); const dt = Math.min(.1, (now - last) / 1000 || .016);
    if (auto) { auto += dt * (1 / 5.4); if (auto >= 1 + LAST) { auto = 1 + LAST; go(LAST); play(false); } else go(auto - 1); }
    if (!auto && now - moved > 5000 && touch && now - last < 30) return; // nobody is scrolling on a phone: half the frames
    last = now; const d = goal - p; p = Math.abs(d) < .0004 ? goal : p + d * (1 - Math.exp(-dt * (auto ? 14 : 8.5)));
    words();
    if (!eng) { stillFor(p); return; }
    const t0 = performance.now(); labels(eng.frame(p, now / 1000)); pace(now, performance.now() - t0);
  }
  /* keeps it smooth: fewer pixels when frames come late, and the light version when even that is not enough */
  let prev = 0;
  function pace(now, cost) {
    const gap = now - prev; prev = now; if (gap > 250 || gap < 2 || (touch && !auto && now - moved > 5000)) return; slow.push(Math.max(gap, cost)); if (slow.length < 45) return;
    const mid = slow.sort((a, b) => a - b)[22]; slow = [];
    if (mid > 24 && touch && eng.soft) eng.plain();
    else if (mid > 24 && ratio > .62) { ratio = limit(ratio * (mid > 40 ? .7 : .85)); eng.size(W, H, ratio); }
    else if (mid > 75 && !ask && kept() !== '3d') use('light');
    else if (mid < 13 && ratio < most() - .05) { ratio = limit(ratio * 1.08); eng.size(W, H, ratio); }
  }
  function stillFor(v) { const n = pad(Math.min(LAST, Math.floor(v) + 1)), name = still.dataset.base + n + (innerWidth / innerHeight > 1.05 ? '' : '-p') + '.webp'; if (still.getAttribute('src') !== name) still.src = name; }
  function run() {
    const on = mode === '3d' && inView && !document.hidden && home.classList.contains('on');
    if (on && !raf) { last = prev = performance.now(); slow = []; raf = requestAnimationFrame(tick); } else if (!on && raf) { cancelAnimationFrame(raf); raf = 0; if (auto) play(false); }
  }

  /* ---- 3D files: fetched once, places built one after the other ---- */
  async function load() {
    if (eng || loading || dead) return; loading = true;
    try {
      const [{ createEngine }, { THREE }] = await Promise.all([import('./site3d-engine.js'), import('./site3d-kit.js')]);
      await document.fonts?.ready; // the screens in the control room are drawn with the page's fonts
      renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: false, alpha: false, stencil: false, depth: false, powerPreference: 'high-performance' });
      const mem = navigator.deviceMemory || 8, e = createEngine({ renderer, tier: touch || mem < 8 && innerWidth < 1100 ? 1 : 2, makeCanvas: (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h }) });
      e.dir(root.dir !== 'ltr'); W = stage.clientWidth || innerWidth; H = stage.clientHeight || innerHeight; ratio = limit(touch ? 1.35 : 1.5); e.size(W, H, ratio);
      const order = ['globe', 'road', 'station', 'quarry'], now = p < 2 ? 0 : p < 5 ? 1 : p >= 8 && p < 9 ? 3 : 2; await e.warm(order[now]);
      eng = e; loading = false; measure(); eng.frame(p, performance.now() / 1000); story.classList.add('st-live');
      for (const k of order) { await new Promise(r => setTimeout(r, 120)); await new Promise(r => (window.requestIdleCallback || setTimeout)(r, { timeout: 900 })); if (mode !== '3d') break; await e.warm(k); slow = []; prev = performance.now(); }
    } catch (err) { dead = true; loading = false; console.warn('3D is not available here, showing the light version.', err); use('light'); }
  }
  cv.addEventListener('webglcontextlost', e => { e.preventDefault(); dead = true; eng = null; use('light'); });

  /* ---- switch between the two versions without losing the place ---- */
  function use(m, chosen) {
    if (chosen) keep(m); const v = top.length ? at(scrollY) : 0, deep = scrollY > 40; mode = m; story.dataset.mode = m; if (m !== '3d') { play(false); copies.forEach(el => { el._o = null; el.style.opacity = el.style.transform = el.style.pointerEvents = ''; }); }
    $('st-to3d').hidden = m === '3d' || !chip || dead; W = 0; measure(); if (deep && v < LAST) go(m === '3d' ? v : Math.floor(v + .04)); goal = p = at(scrollY); shownStop = -1; words3d(); run(); if (m === '3d') { stillFor(p); load(); }
  }
  const words3d = () => { if (mode === '3d') words(); };

  /* ---- autopilot ---- */
  function play(on) {
    auto = on ? 1 + (at(scrollY) > LAST - .1 ? 0 : at(scrollY)) : 0; root.style.scrollBehavior = on ? 'auto' : '';
    $('st-auto').setAttribute('aria-pressed', String(!!on)); const t = $('st-auto').querySelector('.t'); t.querySelector('.ar').textContent = on ? 'إيقاف' : 'تشغيل تلقائي'; t.querySelector('.en').textContent = on ? 'Stop' : 'Autoplay'; $('st-auto').setAttribute('aria-label', on ? 'إيقاف / Stop' : 'تشغيل تلقائي / Autoplay');
  }
  for (const ev of ['wheel', 'touchstart', 'pointerdown', 'keydown']) addEventListener(ev, e => { if (auto && !(e.target.closest && e.target.closest('#st-auto,#st-play,#st-again')) && !(ev === 'keydown' && /^(Tab|Shift|Control|Alt|Meta)$/.test(e.key))) play(false); }, { passive: true });
  $('st-auto').addEventListener('click', () => play(!auto));
  // a keyboard user who tabs to a button of another chapter is taken to that chapter
  story.addEventListener('focusin', e => {
    const c = mode === '3d' && e.target.closest('.st-ch'); if (!c) return; const k = +c.dataset.k, v = at(scrollY);
    if (v < k + (k ? .2 : 0) || v > k + .85) requestAnimationFrame(() => go(k === LAST - 1 ? k + .8 : k ? k + .5 : 0));
  });
  $('st-play').addEventListener('click', () => play(true));
  $('st-again').addEventListener('click', () => { go(0); goal = p = 0; play(true); });
  $('st-light').addEventListener('click', () => use('light', true));
  $('st-to3d').addEventListener('click', () => { dead = false; scrollTo({ top: 0, behavior: 'instant' }); use('3d', true); }); // the button is at the end, the journey starts at the beginning
  $('st-skip').addEventListener('click', e => { e.preventDefault(); const t = $('after-story'); t.scrollIntoView({ behavior: 'instant' }); t.focus({ preventScroll: true }); });
  stops.forEach(s => s.addEventListener('click', () => go(+s.dataset.k + (+s.dataset.k ? .5 : 0), !calm.matches)));
  $('st-light').setAttribute('aria-label', 'نسخة خفيفة / Light version');

  /* ---- header over the story, and what wakes the page up ---- */
  function scrolled() {
    moved = performance.now(); const on = home.classList.contains('on'), r = on ? story.getBoundingClientRect() : null, over = !!r && r.bottom > head.offsetHeight; inView = !!r && r.bottom > 0 && r.top < innerHeight;
    head.classList.toggle('dim', over && mode !== '3d' && scrollY > 40);
    if (over !== head.classList.contains('over')) { head.classList.toggle('over', over); if (over) head.dataset.theme = 'navy'; else delete head.dataset.theme; }
    if (on && top.length) goal = at(scrollY); run();
  }
  addEventListener('scroll', scrolled, { passive: true }); document.addEventListener('visibilitychange', run);
  let wide = innerWidth; addEventListener('resize', () => { if (touch && innerWidth === wide) return; wide = innerWidth; const v = at(scrollY), inside = inView; measure(); for (const k in tags) tags[k]._w = 0; if (inside && v < LAST && v > .02) go(v); scrolled(); });
  new MutationObserver(() => { eng?.dir(root.dir !== 'ltr'); names(); measure(); }).observe(root, { attributes: true, attributeFilter: ['lang', 'dir'] });
  new MutationObserver(() => { if (home.classList.contains('on')) { measure(); goal = p = at(scrollY); } scrolled(); }).observe(home, { attributes: true, attributeFilter: ['class'] });
  addEventListener('load', () => { measure(); scrolled(); });
  measure(); use(wanted()); scrolled();
}
