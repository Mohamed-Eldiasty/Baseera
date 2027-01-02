/* Baseera Platform — views */
'use strict';
const V = window.V = {};
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = B.esc;

/* ---------- Map helpers ---------- */
B.mkMap = function (el, center = [26.43, 50.1], zoom = 9) {
  if (!window.L) { el.innerHTML = '<div class="empty">تعذّر تحميل الخريطة (تحقق من الاتصال بالإنترنت).</div>'; return null; }
  const m = L.map(el, { zoomControl: true }).setView(center, zoom);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(m);
  setTimeout(() => m.invalidateSize(), 100);
  return m;
};
B.icon = (k, course) => L.divIcon({ className: '', iconSize: [26, 26], iconAnchor: [13, 13],
  html: `<div class="mk ${k}"><span style="transform:rotate(${Math.round(course || 0)}deg)">▲</span></div>` });
B.drawGeofence = function (map, g, color = '#C9A227') {
  const a = g.area || ''; let m;
  if ((m = a.match(/CIRCLE\s*\(\s*([-\d.]+)\s+([-\d.]+)\s*,\s*([\d.]+)\s*\)/i))) return L.circle([+m[1], +m[2]], { radius: +m[3], color, weight: 2, fillOpacity: .12 }).bindTooltip(g.name).addTo(map);
  if ((m = a.match(/POLYGON\s*\(\((.+)\)\)/i))) return L.polygon(m[1].split(',').map(p => p.trim().split(/\s+/).map(Number)), { color, weight: 2, fillOpacity: .12 }).bindTooltip(g.name).addTo(map);
  return null;
};
const popup = d => { const p = B.pos(d.id) || {}, a = p.attributes || {}, s = B.status(d);
  return `<b>${esc(d.name)}</b><br>${esc(s.t)} — ${B.kmh(p.speed)} كم/س<br>السائق: ${esc(d.contact || '—')}<br>آخر تحديث: ${B.ago(d.lastUpdate)}
  ${a.power !== undefined ? `<br>الجهد: ${B.n(a.power, 1)}V` : ''}${B.fuelText(a) ? ` | وقود: ${B.fuelText(a)}` : ''}
  <br><a href="#history?d=${d.id}">سجل المسار</a> · <a href="https://maps.google.com/?q=${p.latitude},${p.longitude}" target="_blank" rel="noopener">Google Maps</a>`; };

/* ---------- Dashboard ---------- */
V.dash = async function (el) {
  const devs = B.state.devices, st = devs.map(B.status);
  const c = k => st.filter(s => s.k === k).length;
  const issues = devs.flatMap(d => B.health(d).map(h => ({ d, h })));
  const sims = devs.filter(d => d.attributes?.simRenewal).map(d => ({ d, days: Math.ceil((new Date(d.attributes.simRenewal) - Date.now()) / 864e5) })).filter(x => x.days <= 30).sort((a, b) => a.days - b.days);
  const openWO = B.scoped('workOrders').filter(w => w.status !== 'closed').length;
  const tickets = B.scoped('tickets').filter(t => t.status !== 'closed').length;
  el.innerHTML = `<div class="kpis">
    ${[['إجمالي الوحدات', devs.length, ''], ['تتحرك', c('move'), 'move'], ['محرك يعمل — واقف', c('idle'), 'idle'], ['متوقفة', c('stop'), 'stop'], ['غير متصلة', c('off'), 'off'],
      ['تنبيهات صحة الأجهزة', issues.length, issues.length ? 'off' : ''], ['أوامر عمل مفتوحة', openWO, ''], ['تذاكر دعم مفتوحة', tickets, '']]
      .map(([t, v, k]) => `<div class="kpi ${k}"><div class="v">${v}</div><div class="t">${t}</div></div>`).join('')}</div>
  <div class="grid2">
    <section class="card"><h3>صحة الأجهزة</h3>${issues.length ? `<table><tr><th>المركبة</th><th>المشكلة</th></tr>${issues.slice(0, 12).map(x => `<tr><td>${esc(x.d.name)}</td><td><span class="tag ${x.h[0]}">${esc(x.h[1])}</span></td></tr>`).join('')}</table>` : '<p class="ok">كل الأجهزة سليمة ✅</p>'}</section>
    <section class="card"><h3>صيانة مستحقة قريبًا</h3><div id="dash-pm">جارِ الحساب…</div></section>
    <section class="card"><h3>تجديد شرائح SIM خلال 30 يوم</h3>${sims.length ? `<table><tr><th>المركبة</th><th>الشريحة</th><th>المتبقي</th></tr>${sims.map(x => `<tr><td>${esc(x.d.name)}</td><td>${esc(x.d.phone || '')}</td><td><span class="tag ${x.days < 0 ? 'bad' : 'warn'}">${x.days < 0 ? 'منتهية' : x.days + ' يوم'}</span></td></tr>`).join('')}</table>` : '<p class="ok">لا توجد تجديدات قريبة ✅</p>'}</section>
    <section class="card"><h3>آخر التنبيهات (24 ساعة)</h3><div id="dash-ev">جارِ التحميل…</div></section>
  </div>`;
  V.pmTable(true).then(h => { const x = $('#dash-pm'); if (x) x.innerHTML = h; });
  if (devs.length) B.apiMany('/reports/events', devs.map(d => d.id), { from: new Date(Date.now() - 864e5).toISOString(), to: new Date().toISOString() })
    .then(ev => { const x = $('#dash-ev'); if (!x) return; ev.sort((a, b) => b.eventTime.localeCompare(a.eventTime));
      x.innerHTML = ev.length ? `<table>${ev.slice(0, 10).map(e => `<tr><td>${esc(B.dev(e.deviceId)?.name || '')}</td><td>${esc(V.evText(e))}</td><td>${B.ago(e.eventTime)}</td></tr>`).join('')}</table>` : '<p class="ok">لا توجد تنبيهات</p>'; })
    .catch(() => { const x = $('#dash-ev'); if (x) x.textContent = 'تعذّر التحميل'; });
};
V.evText = e => (B.EVENT[e.type] || e.type) + (e.type === 'alarm' ? ': ' + (B.ALARM[e.attributes?.alarm] || e.attributes?.alarm || '') : '') +
  (e.type === 'deviceOverspeed' && e.attributes?.speed ? ` (${B.kmh(e.attributes.speed)} كم/س)` : '') +
  (e.geofenceId ? ' — ' + (B.state.geofences.find(g => g.id === e.geofenceId)?.name || '') : '');

/* ---------- Live map ---------- */
V.map = async function (el) {
  el.innerHTML = `<div class="live"><aside class="card list"><input id="lm-q" placeholder="بحث باللوحة أو السائق أو العميل…" aria-label="بحث">
    <div class="chips">${[['all', 'الكل'], ['move', 'تتحرك'], ['idle', 'واقف بمحرك'], ['stop', 'متوقف'], ['off', 'غير متصل']].map(([k, t], i) => `<button type="button" class="chip ${i ? '' : 'on'}" data-k="${k}">${t}</button>`).join('')}</div>
    <div id="lm-list"></div></aside><div id="lm-map" class="map"></div></div>`;
  const map = B.mkMap($('#lm-map')); const marks = {}; let filter = 'all', follow = null;
  if (map) B.state.geofences.forEach(g => B.drawGeofence(map, g));
  const draw = () => {
    const q = $('#lm-q')?.value.trim() || ''; if (!$('#lm-list')) return;
    const list = B.state.devices.filter(d => { const s = B.status(d); return (filter === 'all' || s.k === filter) &&
      (!q || [d.name, d.contact, d.attributes?.customer, d.uniqueId].join(' ').includes(q)); });
    $('#lm-list').innerHTML = list.map(d => { const s = B.status(d), p = B.pos(d.id);
      return `<button type="button" class="row" data-id="${d.id}"><span class="dot ${s.k}"></span><span class="grow"><b>${esc(d.name)}</b><small>${esc(d.attributes?.customer || '')} · ${esc(s.t)}</small></span><span class="spd">${p ? B.kmh(p.speed) : '—'}<small>كم/س</small></span></button>`; }).join('') || '<div class="empty">لا نتائج</div>';
    if (!map) return;
    const pts = [];
    B.state.devices.forEach(d => { const p = B.pos(d.id); if (!p) return; const s = B.status(d), show = list.includes(d);
      if (!marks[d.id]) marks[d.id] = L.marker([p.latitude, p.longitude]).addTo(map);
      marks[d.id].setLatLng([p.latitude, p.longitude]).setIcon(B.icon(s.k, p.course)).setOpacity(show ? 1 : 0);
      if (!marks[d.id].getPopup()) marks[d.id].bindPopup(''); marks[d.id].setPopupContent(popup(d));
      if (show) pts.push([p.latitude, p.longitude]); });
    if (follow && B.pos(follow)) map.panTo([B.pos(follow).latitude, B.pos(follow).longitude]);
    if (!draw.fitted && pts.length) { map.fitBounds(pts, { padding: [30, 30], maxZoom: 13 }); draw.fitted = true; }
  };
  $('#lm-q').addEventListener('input', draw);
  $$('.chip', el).forEach(b => b.addEventListener('click', () => { $$('.chip', el).forEach(x => x.classList.remove('on')); b.classList.add('on'); filter = b.dataset.k; draw(); }));
  $('#lm-list').addEventListener('click', e => { const r = e.target.closest('.row'); if (!r || !map) return; const id = +r.dataset.id, p = B.pos(id);
    if (p) { follow = id; map.setView([p.latitude, p.longitude], 15); marks[id]?.openPopup(); } });
  map?.on('dragstart', () => follow = null);
  draw(); V.onTick = draw;
};

/* ---------- History playback ---------- */
V.history = async function (el, params) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  el.innerHTML = `<div class="card toolbar"><label>المركبة <select id="h-d">${B.devOptions(params.d || B.state.devices[0]?.id)}</select></label>
    <label>من <input type="datetime-local" id="h-f" value="${B.isoLocal(today)}"></label><label>إلى <input type="datetime-local" id="h-t" value="${B.isoLocal(new Date())}"></label>
    <button type="button" class="btn" id="h-go">عرض المسار</button>
    <span class="sep"></span><button type="button" class="btn ghost" id="h-play" disabled>▶ تشغيل</button>
    <label>السرعة <select id="h-sp"><option value="1">1×</option><option value="4" selected>4×</option><option value="10">10×</option><option value="30">30×</option></select></label>
    <input type="range" id="h-r" min="0" max="0" value="0" aria-label="موضع التشغيل" style="flex:1;min-width:140px"></div>
    <div class="kpis small" id="h-k"></div><div id="h-map" class="map tall"></div><p id="h-info" class="muted" aria-live="polite"></p>`;
  const map = B.mkMap($('#h-map')); let line, mk, pts = [], i = 0, timer = null;
  const setPos = k => { i = k; const p = pts[k]; if (!p || !map) return; mk.setLatLng([p.latitude, p.longitude]).setIcon(B.icon(p.speed > 2 ? 'move' : 'stop', p.course));
    $('#h-r').value = k; $('#h-info').textContent = `${B.fmtDate(p.fixTime)} — ${B.kmh(p.speed)} كم/س`; };
  $('#h-go').onclick = async () => {
    const id = +$('#h-d').value, from = new Date($('#h-f').value), to = new Date($('#h-t').value);
    if (!(to > from)) return B.toast('تأكد من الفترة', 1);
    $('#h-info').textContent = 'جارِ التحميل…';
    try { pts = await B.route(id, from, to); } catch (e) { return B.toast(e.message, 1); }
    clearInterval(timer); line?.remove(); mk?.remove();
    if (!pts.length) { $('#h-k').innerHTML = ''; $('#h-info').textContent = 'لا توجد بيانات في هذه الفترة'; $('#h-play').disabled = true; return; }
    let dist = 0, max = 0, stops = 0;
    for (let k = 1; k < pts.length; k++) { const a = pts[k - 1], b = pts[k]; dist += hav(a, b); max = Math.max(max, b.speed); if (a.speed > 2 && b.speed <= 1) stops++; }
    $('#h-k').innerHTML = [['المسافة', B.n(dist, 1) + ' كم'], ['أعلى سرعة', B.kmh(max) + ' كم/س'], ['عدد التوقفات', stops], ['النقاط', pts.length]].map(([t, v]) => `<div class="kpi"><div class="v">${v}</div><div class="t">${t}</div></div>`).join('');
    if (map) { line = L.polyline(pts.map(p => [p.latitude, p.longitude]), { color: '#0B3D2E', weight: 4 }).addTo(map); map.fitBounds(line.getBounds(), { padding: [20, 20] });
      mk = L.marker([pts[0].latitude, pts[0].longitude]).addTo(map); }
    $('#h-r').max = pts.length - 1; $('#h-play').disabled = false; setPos(0);
  };
  $('#h-play').onclick = () => { if (timer) { clearInterval(timer); timer = null; $('#h-play').textContent = '▶ تشغيل'; return; }
    $('#h-play').textContent = '⏸ إيقاف'; if (i >= pts.length - 1) i = 0;
    timer = setInterval(() => { if (!document.body.contains($('#h-map') || document.createElement('i')) || i >= pts.length - 1) { clearInterval(timer); timer = null; const b = $('#h-play'); if (b) b.textContent = '▶ تشغيل'; return; } setPos(Math.min(pts.length - 1, i + +$('#h-sp').value)); }, 250); };
  $('#h-r').oninput = e => setPos(+e.target.value);
  if (params.d) $('#h-go').click();
};
/* A vehicle's route for playback. Live data comes compact and thinned from /api/vehicles, because a busy week of full
   Traccar positions is over Vercel's 4.5 MB limit (review finding 2). Demo mode keeps its own sample route. */
B.route = async function (id, from, to) {
  if (B.demo) return B.api('/reports/route', { query: { deviceId: id, from: from.toISOString(), to: to.toISOString() } });
  const q = new URLSearchParams({ id, from: from.toISOString(), to: to.toISOString() });
  const r = await fetch('/api/vehicles?' + q, { credentials: 'same-origin' }), j = await r.json().catch(() => ({}));
  if (r.status === 401) { B.logout(true); throw new Error('انتهت الجلسة'); }
  if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
  if (j.thinned) B.toast(`المسار فيه ${j.total} نقطة، معروض منها ${j.count} بالتساوي`);
  // Same names as Traccar's route: speed in knots, fixTime
  return j.points.map(([fixTime, latitude, longitude, kmh, course]) => ({ fixTime, latitude, longitude, speed: (kmh || 0) / 1.852, course }));
};
function hav(a, b) { const R = 6371, r = x => x * Math.PI / 180, dLa = r(b.latitude - a.latitude), dLo = r(b.longitude - a.longitude);
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(r(a.latitude)) * Math.cos(r(b.latitude)) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); }

/* ---------- Geofences ---------- */
V.geofences = async function (el) {
  el.innerHTML = `<div class="grid2 wide-left"><section class="card"><h3>المناطق الجغرافية</h3><p class="muted">اضغط على الخريطة لتحديد مركز منطقة جديدة.</p>
    <div id="g-list"></div></section><div id="g-map" class="map tall"></div></div>`;
  const map = B.mkMap($('#g-map')); let layers = [];
  const render = async () => {
    B.state.geofences = await B.api('/geofences'); layers.forEach(l => l?.remove());
    if (map) layers = B.state.geofences.map(g => B.drawGeofence(map, g));
    $('#g-list').innerHTML = B.state.geofences.length ? `<table><tr><th>الاسم</th><th></th></tr>${B.state.geofences.map(g => `<tr><td>${esc(g.name)}</td><td class="act">
      <button type="button" class="btn sm ghost" data-link="${g.id}">ربط بكل المركبات</button><button type="button" class="btn sm danger" data-del="${g.id}">حذف</button></td></tr>`).join('')}</table>` : '<div class="empty">لا توجد مناطق</div>';
  };
  $('#g-list').addEventListener('click', async e => {
    const del = e.target.dataset.del, link = e.target.dataset.link;
    if (del && confirm('حذف المنطقة؟')) { await B.api('/geofences/' + del, { method: 'DELETE' }); render(); }
    if (link) { for (const d of B.state.devices) await B.api('/permissions', { method: 'POST', body: { deviceId: d.id, geofenceId: +link } }).catch(() => {}); B.toast('تم الربط بكل المركبات ✅'); }
  });
  map?.on('click', ev => {
    const { lat, lng } = ev.latlng; const tmp = L.circle([lat, lng], { radius: 500, color: '#0B3D2E' }).addTo(map);
    const w = B.modal('منطقة جديدة', `<label>اسم المنطقة<input name="name" required placeholder="مثال: موقع مشروع رأس الخير"></label>
      <label>نصف القطر (متر)<input name="r" type="number" min="50" max="50000" value="500" required></label>
      <label class="check"><input type="checkbox" name="all" checked> ربطها بكل المركبات (لتصلك تنبيهات الدخول والخروج)</label>`, async f => {
        const r = Math.min(50000, Math.max(50, +f.get('r') || 500));
        const g = await B.api('/geofences', { method: 'POST', body: { name: f.get('name'), area: `CIRCLE (${lat.toFixed(6)} ${lng.toFixed(6)}, ${r})`, attributes: {} } });
        if (f.get('all')) for (const d of B.state.devices) await B.api('/permissions', { method: 'POST', body: { deviceId: d.id, geofenceId: g.id } }).catch(() => {});
        tmp.remove(); B.toast('تم حفظ المنطقة ✅'); render(); });
    w.querySelector('[name=r]').addEventListener('input', e => tmp.setRadius(+e.target.value || 500));
    new MutationObserver((_, o) => { if (!document.body.contains(w)) { tmp.remove(); o.disconnect(); } }).observe(document.body, { childList: true });
  });
  render();
};

/* ---------- Alerts ---------- */
const RULES = [['deviceOverspeed', 'تجاوز السرعة'], ['geofenceEnter', 'دخول منطقة'], ['geofenceExit', 'خروج من منطقة'], ['deviceOffline', 'انقطاع اتصال الجهاز'],
  ['alarm', 'الإنذارات (فصل كهرباء، عبث، SOS، فرملة قوية)'], ['ignitionOn', 'تشغيل المحرك'], ['ignitionOff', 'إيقاف المحرك'], ['maintenance', 'استحقاق الصيانة'], ['deviceFuelDrop', 'انخفاض مفاجئ للوقود']];
V.alerts = async function (el) {
  const notifs = await B.api('/notifications');
  el.innerHTML = `<div class="grid2"><section class="card"><h3>قواعد التنبيه</h3><p class="muted">التنبيهات تظهر في المنصة، وتُرسل على واتساب/تيليجرام عبر <code>api/events-hook</code> حسب إعدادات Vercel.</p>
    <form id="al-f">${RULES.map(([k, t]) => `<label class="check"><input type="checkbox" name="${k}" ${notifs.some(n => n.type === k) ? 'checked disabled' : ''}> ${t} ${notifs.some(n => n.type === k) ? '<span class="tag ok">مفعّل</span>' : ''}</label>`).join('')}
    <button class="btn" type="submit">تفعيل المحدد</button></form>
    ${B.isAdmin() ? `<hr><h3>حد السرعة</h3><form id="sp-f" class="toolbar"><label>كم/س <input name="v" type="number" min="20" max="200" value="120" required></label>
    <label>على <select name="d">${B.devOptions('', true)}</select></label><button class="btn" type="submit">تطبيق</button></form>
    <hr><h3>واتساب العميل</h3><form id="wa-f" class="toolbar"><label>المركبة <select name="d">${B.devOptions('', true)}</select></label>
    <label>الأرقام <input name="n" placeholder="9665XXXXXXXX" required></label><button class="btn" type="submit">حفظ</button></form><p class="muted">بصيغة دولية بدون +، وافصل بين الأرقام بفاصلة.</p>` : '<p class="muted">لتغيير حد السرعة أو أرقام واتساب تواصل مع Trackstations.</p>'}</section>
    <section class="card"><div class="toolbar"><h3 style="margin:0">سجل التنبيهات</h3><select id="ev-r"><option value="1">آخر 24 ساعة</option><option value="7" selected>آخر 7 أيام</option><option value="30">آخر 30 يوم</option></select>
    <button type="button" class="btn sm ghost" id="ev-x">تصدير Excel</button></div><div id="ev-l">جارِ التحميل…</div></section></div>`;
  $('#al-f').onsubmit = async e => { e.preventDefault(); let n = 0;
    for (const [k] of RULES) { const c = e.target[k]; if (c.checked && !c.disabled) { await B.api('/notifications', { method: 'POST', body: { type: k, always: true, notificators: 'web', attributes: k === 'alarm' ? { alarms: 'powerCut,tampering,sos,hardBraking,hardAcceleration,lowBattery' } : {} } }); n++; } }
    B.toast(n ? `تم تفعيل ${n} قاعدة ✅` : 'لم تختر قواعد جديدة'); V.alerts(el); };
  if (B.isAdmin()) $('#sp-f').onsubmit = async e => { e.preventDefault(); const kmh = Math.min(200, Math.max(20, +e.target.v.value)), id = e.target.d.value;
    const list = id ? [B.dev(id)] : B.state.devices;
    for (const d of list) await B.api('/devices/' + d.id, { method: 'PUT', body: { ...d, attributes: { ...d.attributes, speedLimit: kmh / 1.852 } } });
    await B.refresh(); B.toast(`تم ضبط حد السرعة ${kmh} كم/س على ${list.length} مركبة ✅`); };
  if (B.isAdmin()) $('#wa-f').onsubmit = async e => { e.preventDefault(); const nums = e.target.n.value.split(',').map(s => s.replace(/\D/g, '')).filter(s => s.length >= 11);
    if (!nums.length) return B.toast('أدخل رقمًا صحيحًا مثل 9665XXXXXXXX', 1);
    const list = e.target.d.value ? [B.dev(e.target.d.value)] : B.state.devices;
    for (const d of list) await B.api('/devices/' + d.id, { method: 'PUT', body: { ...d, attributes: { ...d.attributes, alertWhatsapp: nums.join(',') } } });
    await B.refresh(); B.toast('تم حفظ أرقام واتساب ✅'); };
  let rows = [];
  const load = async () => { const days = +$('#ev-r').value; if (!B.state.devices.length) return $('#ev-l').innerHTML = '<div class="empty">لا توجد أجهزة</div>';
    const ev = await B.apiMany('/reports/events', B.state.devices.map(d => d.id), { from: new Date(Date.now() - days * 864e5).toISOString(), to: new Date().toISOString() });
    ev.sort((a, b) => b.eventTime.localeCompare(a.eventTime));
    rows = ev.map(e => ({ 'الوقت': B.fmtDate(e.eventTime), 'المركبة': B.dev(e.deviceId)?.name || '', 'التنبيه': V.evText(e) }));
    $('#ev-l').innerHTML = ev.length ? `<div class="scroll"><table><tr><th>الوقت</th><th>المركبة</th><th>التنبيه</th></tr>${rows.slice(0, 300).map(r => `<tr><td>${r['الوقت']}</td><td>${esc(r['المركبة'])}</td><td>${esc(r['التنبيه'])}</td></tr>`).join('')}</table></div>` : '<div class="empty">لا توجد تنبيهات</div>'; };
  $('#ev-r').onchange = load; $('#ev-x').onclick = () => B.exportSheet(rows, 'trackstations-alerts'); load();
};

/* ---------- Devices ---------- */
const devForm = (d = {}) => { const a = d.attributes || {};
  return `<div class="fgrid"><label>رقم اللوحة / اسم الوحدة *<input name="name" required value="${esc(d.name || '')}"></label>
  <label>IMEI *<input name="uniqueId" required inputmode="numeric" pattern="\\d{10,20}" title="10 إلى 20 رقم" value="${esc(d.uniqueId || '')}"></label>
  <label>موديل الجهاز<input name="model" list="models" value="${esc(d.model || '')}"><datalist id="models"><option>FMB920</option><option>FMB140</option><option>FMC650</option><option>FMC130</option><option>VL863</option><option>GT06</option></datalist></label>
  <label>نوع الوحدة<select name="category">${Object.entries(B.CATS).map(([k, t]) => `<option value="${k}" ${d.category === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
  <label>العميل<input name="customer" list="custs" value="${esc(a.customer ?? B.customer()?.user.name ?? '')}"><datalist id="custs">${[...new Set([...B.state.customers.map(c => c.user.name), ...B.state.all.map(x => x.attributes?.customer)].filter(Boolean))].map(c => `<option>${esc(c)}</option>`).join('')}</datalist></label>
  <label>السائق / المشغّل<input name="contact" value="${esc(d.contact || '')}"></label>
  <label>رقم الشريحة (SIM)<input name="phone" value="${esc(d.phone || '')}"></label>
  <label>مشغّل الشبكة<select name="simOperator">${['', 'STC', 'Mobily', 'Zain', 'Other'].map(o => `<option ${a.simOperator === o ? 'selected' : ''}>${o}</option>`).join('')}</select></label>
  <label>ICCID<input name="simIccid" value="${esc(a.simIccid || '')}"></label>
  <label>تاريخ تجديد الشريحة<input type="date" name="simRenewal" value="${esc(a.simRenewal || '')}"></label>
  <label>تاريخ التركيب<input type="date" name="installDate" value="${esc(a.installDate || new Date().toISOString().slice(0, 10))}"></label>
  <label>الفني المركِّب<input name="installer" value="${esc(a.installer || '')}"></label></div>`; };
const devFromForm = (f, old = {}) => ({ ...old, name: f.get('name').trim(), uniqueId: f.get('uniqueId').trim(), model: f.get('model'), category: f.get('category'),
  contact: f.get('contact'), phone: f.get('phone'), disabled: old.disabled || false,
  attributes: { ...(old.attributes || {}), customer: String(f.get('customer') || '').trim(), simOperator: f.get('simOperator'), simIccid: f.get('simIccid'),
    simRenewal: f.get('simRenewal'), installDate: f.get('installDate'), installer: f.get('installer'), assetType: B.CATS[f.get('category')] } });
V.devices = async function (el) {
  const adm = B.isAdmin(), rows = () => B.state.devices.map(d => { const s = B.status(d), h = B.health(d);
    return `<tr><td><span class="dot ${s.k}"></span> <b>${esc(d.name)}</b></td><td class="mono">${esc(d.uniqueId)}</td><td>${esc(d.model || '')}</td><td>${esc(B.CATS[d.category] || '')}</td>
    <td>${esc(d.attributes?.customer || '')}</td><td>${B.ago(d.lastUpdate)}</td><td>${h.length ? h.map(x => `<span class="tag ${x[0]}">${esc(x[1])}</span>`).join(' ') : '<span class="tag ok">سليم</span>'}</td>
    <td class="act">${adm ? `<button type="button" class="btn sm ghost" data-edit="${d.id}">تعديل</button><button type="button" class="btn sm ghost" data-cfg="${d.id}">إعداد SMS</button><button type="button" class="btn sm danger" data-del="${d.id}">حذف</button>` : ''}</td></tr>`; }).join('');
  el.innerHTML = `<div class="card"><div class="toolbar"><input id="dv-q" placeholder="بحث…" aria-label="بحث">${adm ? '<a class="btn" href="#onboard">+ تركيب جهاز</a>' : ''}
    <button type="button" class="btn ghost" id="dv-x">تصدير Excel</button></div>
    <div class="scroll"><table id="dv-t"><thead><tr><th>الوحدة</th><th>IMEI</th><th>الموديل</th><th>النوع</th><th>العميل</th><th>آخر اتصال</th><th>الصحة</th><th></th></tr></thead><tbody>${rows()}</tbody></table></div></div>`;
  $('#dv-q').oninput = e => $$('#dv-t tbody tr').forEach(tr => tr.hidden = !tr.textContent.includes(e.target.value.trim()));
  $('#dv-x').onclick = () => B.exportSheet(B.state.devices.map(d => ({ 'اللوحة': d.name, IMEI: d.uniqueId, 'الموديل': d.model, 'النوع': B.CATS[d.category] || '', 'العميل': d.attributes?.customer || '',
    'السائق': d.contact || '', SIM: d.phone || '', 'المشغل': d.attributes?.simOperator || '', 'تجديد SIM': d.attributes?.simRenewal || '', 'آخر اتصال': B.fmtDate(d.lastUpdate), 'الحالة': B.status(d).t })), 'trackstations-devices');
  $('#dv-t').addEventListener('click', async e => { const t = e.target.dataset;
    if (t.del) { const d = B.dev(t.del); if (!confirm(`حذف ${d.name}؟ سيتم حذف سجله من الخادم.`)) return; await B.api('/devices/' + d.id, { method: 'DELETE' }); await B.refresh(); V.devices(el); }
    if (t.edit) { const d = B.dev(t.edit); B.modal('تعديل ' + d.name, devForm(d), async f => { const n = await B.api('/devices/' + d.id, { method: 'PUT', body: devFromForm(f, d) }); await B.assign(n, d.attributes?.customer || ''); await B.refresh(); B.fillCustomers(); V.devices(el); B.toast('تم الحفظ ✅'); }); }
    if (t.cfg) V.smsConfig(B.dev(t.cfg)); });
};
V.smsConfig = function (d) {
  const s = B.store.data.settings, m = (d?.model || '').toUpperCase(), apn = s.apn || '<APN>', host = s.gpsHost;
  let txt, note;
  if (/^FM[BCTP]|^FMM|^FMU/.test(m)) { txt = `  setparam 2001:${apn};2004:${host};2005:5027;2006:0`; note = 'Teltonika — المنفذ 5027 (TCP). المسافتان في البداية مطلوبتان إن لم يوجد اسم مستخدم/كلمة مرور SMS على الجهاز.'; }
  else if (/VL|GT06|JM|JC|CONCOX|JIMI/.test(m)) { txt = `APN,${apn}#\nSERVER,1,${host},5023,0#`; note = 'Jimi/Concox (بروتوكول GT06) — المنفذ 5023. أكّد صيغة الأوامر وبروتوكول VL863 من دليل Jimi؛ وإن كان الجهاز يعمل بـ JT808 فاستخدم المنفذ 5015.'; }
  else { txt = `Server: ${host}\nPort: حسب بروتوكول الجهاز في خادم التتبع`; note = 'راجع قائمة الأجهزة المدعومة في خادم التتبع لمعرفة البروتوكول والمنفذ.'; }
  B.modal('رسائل إعداد ' + (d?.name || 'الجهاز'), `<p class="muted">${esc(note)}</p><pre class="code" id="sms-t">${esc(txt)}</pre>
    <p class="muted">IMEI في المنصة: <b class="mono">${esc(d?.uniqueId || '')}</b> — يجب أن يطابق IMEI الجهاز تمامًا. عدّل اسم الخادم و APN من <a href="#settings">الإعدادات</a>.</p>
    <button type="button" class="btn ghost" id="sms-c">نسخ</button>`);
  $('#sms-c').onclick = () => navigator.clipboard?.writeText(txt).then(() => B.toast('تم النسخ ✅'));
};

/* ---------- Onboarding (single + bulk + installer checklist) ---------- */
const CHECK = ['تم تثبيت الجهاز في مكان مخفي وآمن', 'توصيل الكهرباء الدائمة والأرضي', 'توصيل سلك الإشعال (ACC) والتأكد من قراءته', 'وصول أول إشارة GPS للمنصة',
  'اختبار الحركة على الخريطة', 'قراءة CAN / ساعات المحرك (للمعدات الثقيلة)', 'تصوير مكان التركيب', 'تسليم العميل وتوقيعه'];
V.onboard = async function (el) {
  if (!B.isAdmin()) { el.innerHTML = '<div class="card empty">تركيب الأجهزة بواسطة فريق Trackstations</div>'; return; }
  el.innerHTML = `<div class="grid2"><section class="card"><h3>تركيب جهاز جديد</h3><form id="ob-f">${devForm()}
    <h4>قائمة فحص الفني</h4>${CHECK.map((c, i) => `<label class="check"><input type="checkbox" name="c${i}"> ${c}</label>`).join('')}
    <label>صور التركيب<input type="file" name="photos" accept="image/*" multiple></label><label>ملاحظات<textarea name="notes" rows="2"></textarea></label>
    <label>اسم المستلم من العميل<input name="receiver"></label>
    <div class="toolbar"><button class="btn" type="submit">تسجيل الجهاز</button><button type="button" class="btn ghost" id="ob-test" disabled>اختبار أول إشارة</button></div>
    <p id="ob-s" class="muted" aria-live="polite"></p></form></section>
    <section class="card"><h3>استيراد مجمّع من Excel</h3><p class="muted">نزّل القالب، املأه، ثم ارفعه. الأعمدة الإلزامية: <b>name</b> و <b>imei</b>.</p>
    <div class="toolbar"><button type="button" class="btn ghost" id="ob-tpl">تنزيل القالب</button><input type="file" id="ob-file" accept=".xlsx,.xls,.csv"></div>
    <div id="ob-prev"></div><h3>آخر عمليات التركيب</h3><div id="ob-log"></div></section></div>`;
  let lastId = null;
  const log = () => { const l = B.scoped('installs').slice(-10).reverse();
    $('#ob-log').innerHTML = l.length ? `<table><tr><th>التاريخ</th><th>الوحدة</th><th>الفحص</th><th>الصور</th></tr>${l.map(x => `<tr><td>${B.fmtDay(x.date)}</td><td>${esc(x.name)}</td><td>${x.done}/${CHECK.length}</td><td>${x.photos}</td></tr>`).join('')}</table>` : '<div class="empty">لا يوجد</div>'; };
  $('#ob-f').onsubmit = async e => { e.preventDefault(); const f = new FormData(e.target);
    if (B.state.all.some(d => d.uniqueId === f.get('uniqueId').trim())) return B.toast('IMEI مسجل مسبقًا', 1);
    try { const d = await B.api('/devices', { method: 'POST', body: devFromForm(f) }); lastId = d.id; await B.assign(d);
      const done = CHECK.filter((_, i) => f.get('c' + i)).length;
      B.store.data.installs.push({ id: B.store.id('I'), deviceId: d.id, name: d.name, date: new Date().toISOString(), done, photos: f.getAll('photos').filter(x => x.size).length,
        installer: f.get('installer'), receiver: f.get('receiver'), notes: f.get('notes'), checklist: CHECK.map((c, i) => [c, !!f.get('c' + i)]) });
      await B.store.save(); await B.refresh(); B.fillCustomers(); $('#ob-s').textContent = `✅ تم تسجيل ${d.name}. شغّل الجهاز ثم اضغط "اختبار أول إشارة".`; $('#ob-test').disabled = false; log(); V.smsConfig(d);
    } catch (err) { B.toast(err.message, 1); } };
  $('#ob-test').onclick = async () => { await B.refresh(); const d = B.dev(lastId), p = B.pos(lastId);
    $('#ob-s').textContent = d?.status === 'online' && p ? `✅ وصلت إشارة: ${p.latitude.toFixed(5)}, ${p.longitude.toFixed(5)} — ${B.fmtDate(p.fixTime)}` :
      '⏳ لم تصل إشارة بعد. تأكد من: الشريحة فيها باقة بيانات، APN صحيح، اسم الخادم والمنفذ، IMEI مطابق. أعد المحاولة بعد دقيقة.'; };
  $('#ob-tpl').onclick = () => B.exportSheet([{ name: 'أ ب ج 1234', imei: '350000000000001', model: 'FMB920', category: 'truck', customer: 'اسم العميل', driver: 'اسم السائق', sim: '0570000000', operator: 'STC', iccid: '', simRenewal: '2027-12-31', installer: '' }], 'trackstations-devices-template');
  $('#ob-file').onchange = async e => { const file = e.target.files[0]; if (!file) return;
    let rows; try { rows = await B.readSheet(file); } catch { return B.toast('تعذّر قراءة الملف', 1); }
    const ok = [], bad = [], warn = []; const seen = new Set(B.state.all.map(d => d.uniqueId));
    // Review finding 9: the ICCID gets the same check as the device registry, so a number Excel rounded is not saved
    rows.forEach((r, i) => { const imei = String(r.imei || r.IMEI || '').replace(/\D/g, ''), name = String(r.name || '').trim(), iccid = String(r.iccid ?? '').trim(), ip = iccid && B.iccidProblem(iccid);
      if (!name || imei.length < 10) bad.push(`سطر ${i + 2}: الاسم أو IMEI ناقص`); else if (seen.has(imei)) bad.push(`سطر ${i + 2}: IMEI مكرر ${imei}`);
      else if (ip) bad.push(`سطر ${i + 2}: ${ip}`);
      else { seen.add(imei); ok.push({ ...r, imei, name, iccid: iccid.replace(/[\s-]/g, '') }); if (iccid && B.iccidLooksRounded(iccid)) warn.push(`سطر ${i + 2}: ${iccid}`); } });
    $('#ob-prev').innerHTML = `<p>جاهز للاستيراد: <b>${ok.length}</b> — مرفوض: <b>${bad.length}</b></p>${bad.length ? `<ul class="errs">${bad.slice(0, 20).map(b => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}
      ${warn.length ? `<div class="warn-note">تنبيه: ${warn.length} رقم شريحة بينتهي بـ 4 أصفار أو أكتر، وغالبًا اتقرّب في Excel قبل ما الملف يتحفظ. راجعهم على الشرائح نفسها قبل الاستيراد.<ul>${warn.slice(0, 20).map(b => `<li class="mono">${esc(b)}</li>`).join('')}</ul></div>` : ''}
      ${ok.length ? `<button type="button" class="btn" id="ob-imp">استيراد ${ok.length} جهاز</button>` : ''}`;
    $('#ob-imp')?.addEventListener('click', async ev => { ev.target.disabled = true; let n = 0;
      for (const r of ok) { try { await B.assign(await B.api('/devices', { method: 'POST', body: { name: r.name, uniqueId: r.imei, model: r.model || '', category: B.CATS[r.category] ? r.category : 'default',
        contact: r.driver || '', phone: String(r.sim || ''), attributes: { customer: String(r.customer || B.customer()?.user.name || '').trim(), simOperator: r.operator || '', simIccid: r.iccid || '', simRenewal: r.simRenewal || '', installer: r.installer || '', installDate: new Date().toISOString().slice(0, 10) } } })); n++;
        ev.target.textContent = `جارِ الاستيراد ${n}/${ok.length}…`; } catch (err) { bad.push(`${r.name}: ${err.message}`); } }
      await B.refresh(); B.fillCustomers(); B.toast(`تم استيراد ${n} جهاز ✅`); $('#ob-prev').innerHTML = `<p>تم استيراد ${n} من ${ok.length}.</p>`; }); };
  log();
};

/* ---------- SIM management ---------- */
V.sims = async function (el) {
  const list = B.state.devices.map(d => ({ d, a: d.attributes || {}, days: d.attributes?.simRenewal ? Math.ceil((new Date(d.attributes.simRenewal) - Date.now()) / 864e5) : null }))
    .sort((x, y) => (x.days ?? 1e9) - (y.days ?? 1e9));
  const by = {}; list.forEach(x => by[x.a.simOperator || 'غير محدد'] = (by[x.a.simOperator || 'غير محدد'] || 0) + 1);
  el.innerHTML = `<div class="kpis small">${Object.entries(by).map(([k, v]) => `<div class="kpi"><div class="v">${v}</div><div class="t">${esc(k)}</div></div>`).join('')}
    <div class="kpi off"><div class="v">${list.filter(x => x.days !== null && x.days < 0).length}</div><div class="t">منتهية</div></div>
    <div class="kpi idle"><div class="v">${list.filter(x => x.days !== null && x.days >= 0 && x.days <= 30).length}</div><div class="t">تنتهي خلال 30 يوم</div></div></div>
    <div class="card"><div class="toolbar"><button type="button" class="btn ghost" id="sim-x">تصدير Excel</button></div><div class="scroll"><table><tr><th>الوحدة</th><th>رقم الشريحة</th><th>المشغّل</th><th>ICCID</th><th>التجديد</th><th>المتبقي</th><th>آخر اتصال</th></tr>
    ${list.map(x => `<tr><td>${esc(x.d.name)}</td><td class="mono">${esc(x.d.phone || '—')}</td><td>${esc(x.a.simOperator || '—')}</td><td class="mono">${esc(x.a.simIccid || '—')}</td><td>${esc(x.a.simRenewal || '—')}</td>
    <td>${x.days === null ? '—' : `<span class="tag ${x.days < 0 ? 'bad' : x.days <= 30 ? 'warn' : 'ok'}">${x.days < 0 ? 'منتهية' : x.days + ' يوم'}</span>`}</td><td>${B.ago(x.d.lastUpdate)}</td></tr>`).join('')}</table></div></div>`;
  $('#sim-x').onclick = () => B.exportSheet(list.map(x => ({ 'الوحدة': x.d.name, SIM: x.d.phone || '', 'المشغل': x.a.simOperator || '', ICCID: x.a.simIccid || '', 'التجديد': x.a.simRenewal || '', 'المتبقي (يوم)': x.days ?? '' })), 'trackstations-sims');
};

/* ---------- Heavy equipment ---------- */
V.equipment = async function (el) {
  const list = B.state.devices.filter(d => B.HEAVY.includes(d.category));
  el.innerHTML = `<div class="card"><p class="muted">البيانات تأتي من الجهاز (CAN/OBD) حسب الموديل وإعداده: ساعات المحرك، الوقود، أكواد الأعطال، جهد البطارية.</p><div class="scroll"><table id="eq-t">
    <tr><th>المعدة</th><th>النوع</th><th>الحالة</th><th>ساعات المحرك</th><th>العداد (كم)</th><th>الوقود</th><th>الجهد</th><th>أكواد الأعطال</th></tr>
    ${list.map(d => { const a = B.pos(d.id)?.attributes || {}, s = B.status(d);
      return `<tr><td><b>${esc(d.name)}</b><br><small>${esc(d.attributes?.customer || '')}</small></td><td>${esc(B.CATS[d.category])}</td><td><span class="dot ${s.k}"></span> ${s.t}</td>
      <td>${a.hours !== undefined ? B.n(a.hours / 3600e3) : '—'}</td><td>${a.totalDistance !== undefined ? B.n(a.totalDistance / 1000) : a.odometer !== undefined ? B.n(a.odometer / 1000) : '—'}</td>
      <td>${B.fuelText(a) || '—'}</td><td>${a.power !== undefined ? `<span class="tag ${a.power < B.store.data.settings.lowVoltage ? 'bad' : 'ok'}">${B.n(a.power, 1)}V</span>` : '—'}</td>
      <td>${a.dtcs ? `<span class="tag warn">${esc(a.dtcs)}</span> <button type="button" class="btn sm ghost" data-wo="${d.id}" data-dtc="${esc(a.dtcs)}">أمر عمل</button>` : '—'}</td></tr>`; }).join('') || '<tr><td colspan="8" class="empty">لا توجد معدات ثقيلة (حدد نوع الوحدة: شاحنة، رافعة، معدة حفر…)</td></tr>'}</table></div></div>`;
  $('#eq-t').addEventListener('click', e => { if (e.target.dataset.wo) V.woForm({ deviceId: +e.target.dataset.wo, type: 'CM', desc: 'أكواد أعطال: ' + e.target.dataset.dtc }); });
};

/* ---------- Maintenance: PM (Traccar), work orders, inspections, reliability ---------- */
V.pmTable = async function (compact) {
  const maint = await B.api('/maintenance'); B.state.maintenance = maint;
  const rows = [];
  for (const d of B.state.devices) {
    const ms = B.demo ? await B.api('/maintenance', { query: { deviceId: d.id } }) : await B.api('/maintenance', { query: { deviceId: d.id } }).catch(() => []);
    const a = B.pos(d.id)?.attributes || {};
    ms.forEach(m => { const cur = a[m.type]; if (cur === undefined || !m.period) return;
      const next = cur < m.start ? m.start : m.start + m.period * (Math.floor((cur - m.start) / m.period) + 1), left = next - cur;
      const unit = m.type === 'hours' ? 3600e3 : 1000, u = m.type === 'hours' ? 'ساعة' : 'كم';
      rows.push({ d, m, left: left / unit, pct: left / m.period, u, next: next / unit }); });
  }
  rows.sort((a, b) => a.pct - b.pct);
  const show = compact ? rows.filter(r => r.pct < .2).slice(0, 8) : rows;
  if (!show.length) return compact ? '<p class="ok">لا صيانة مستحقة قريبًا ✅</p>' : '<div class="empty">لا توجد خطط صيانة مربوطة بالمركبات</div>';
  return `<table><tr><th>المركبة</th><th>الخطة</th><th>المتبقي</th>${compact ? '' : '<th>الاستحقاق عند</th><th></th>'}</tr>${show.map(r => `<tr><td>${esc(r.d.name)}</td><td>${esc(r.m.name)}</td>
    <td><span class="tag ${r.pct < .1 ? 'bad' : r.pct < .2 ? 'warn' : 'ok'}">${B.n(r.left)} ${r.u}</span></td>${compact ? '' : `<td>${B.n(r.next)} ${r.u}</td><td><button type="button" class="btn sm ghost" data-wo="${r.d.id}" data-pm="${esc(r.m.name)}">أمر عمل</button></td>`}</tr>`).join('')}</table>`;
};
V.woForm = function (w = {}) {
  const isNew = !w.id;
  B.modal(isNew ? 'أمر عمل جديد' : 'أمر عمل ' + w.id, `<div class="fgrid"><label>المركبة *<select name="deviceId" required>${B.devOptions(w.deviceId)}</select></label>
    <label>النوع<select name="type">${[['PM', 'صيانة وقائية'], ['CM', 'صيانة تصحيحية'], ['BD', 'عطل / توقف (Breakdown)'], ['INS', 'فحص']].map(([k, t]) => `<option value="${k}" ${w.type === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
    <label>الحالة<select name="status">${[['open', 'مفتوح'], ['progress', 'قيد التنفيذ'], ['waiting', 'بانتظار قطع غيار'], ['closed', 'مغلق']].map(([k, t]) => `<option value="${k}" ${w.status === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
    <label>المسؤول<input name="assignee" value="${esc(w.assignee || '')}"></label>
    <label>تاريخ الفتح<input type="datetime-local" name="opened" value="${B.isoLocal(w.opened || Date.now())}"></label>
    <label>تاريخ الإغلاق<input type="datetime-local" name="closed" value="${w.closed ? B.isoLocal(w.closed) : ''}"></label>
    <label>ساعات التوقف<input type="number" step="0.5" min="0" name="downtimeH" value="${w.downtimeH ?? ''}" placeholder="اتركها فارغة إن لم تكن معروفة"></label>
    <label>التكلفة (ر.س)<input type="number" step="1" min="0" name="cost" value="${w.cost ?? ''}" placeholder="اتركها فارغة إن لم تكن معروفة"></label></div>
    <p class="muted small">الحقل الفارغ يبقى «ناقص بيانات» في التقارير، ولا يُحسب صفراً.</p>
    <label>الوصف<textarea name="desc" rows="3">${esc(w.desc || '')}</textarea></label>`, async f => {
    const o = { id: w.id, deviceId: +f.get('deviceId'), type: f.get('type'), status: f.get('status'), assignee: f.get('assignee'), opened: new Date(f.get('opened') || Date.now()).toISOString(),
      closed: f.get('closed') ? new Date(f.get('closed')).toISOString() : (f.get('status') === 'closed' ? new Date().toISOString() : null),
      downtimeH: B.optNum(f.get('downtimeH')), cost: B.optNum(f.get('cost')), desc: f.get('desc') };
    if (isNew) { o.id = B.store.id('WO'); B.store.data.workOrders.push(o); } else Object.assign(B.store.data.workOrders.find(x => x.id === w.id), o);
    if (await B.store.save()) B.toast('تم حفظ أمر العمل ✅'); if (location.hash.startsWith('#maintenance')) V.maintenance($('#view'));
  });
};
const INSPECT = ['الإطارات والضغط', 'مستوى الزيت', 'مستوى سائل التبريد', 'الأنوار والإشارات', 'الفرامل', 'التسريبات (زيت/هيدروليك)', 'حزام الأمان', 'طفاية الحريق', 'المرايا والزجاج', 'أدوات السلامة / الإنذار الخلفي'];
V.maintenance = async function (el) {
  const D = B.store.data, WO = { PM: 'وقائية', CM: 'تصحيحية', BD: 'عطل', INS: 'فحص' }, ST = { open: 'مفتوح', progress: 'قيد التنفيذ', waiting: 'بانتظار قطع', closed: 'مغلق' };
  const since = Date.now() - 30 * 864e5, periodH = 30 * 24;
  const rel = B.state.devices.map(d => { const w = D.workOrders.filter(x => x.deviceId === d.id && new Date(x.opened) >= since);
    const f = w.filter(x => x.type === 'BD' || x.type === 'CM'), fails = f.length, has = x => B.optNum(x.downtimeH) !== null;
    const missing = w.filter(x => !has(x)).length, failsNoHours = f.filter(x => !has(x)).length, down = w.reduce((s, x) => s + (B.optNum(x.downtimeH) || 0), 0);
    const avail = missing ? null : Math.max(0, (periodH - Math.min(periodH, down)) / periodH * 100);
    return { d, fails, down, missing, failsNoHours, avail, mtbf: fails && !missing ? (periodH - Math.min(periodH, down)) / fails : null, mttr: fails && !failsNoHours ? down / fails : null, cost: w.reduce((s, x) => s + (B.optNum(x.cost) || 0), 0) }; });
  // Fleet availability uses only vehicles whose downtime is fully entered; the rest are counted, not guessed.
  const known = rel.filter(r => r.avail !== null), fleetAvail = known.length ? known.reduce((s, r) => s + r.avail, 0) / known.length : null;
  const noHours = rel.reduce((s, r) => s + r.failsNoHours, 0), MISSING = '<span class="tag warn">ناقص بيانات</span>';
  el.innerHTML = `<div class="tabs" role="tablist">${[['pm', 'خطط الصيانة الوقائية'], ['wo', 'أوامر العمل'], ['ins', 'الفحص اليومي'], ['rel', 'الاعتمادية (30 يوم)']].map(([k, t], i) => `<button type="button" role="tab" class="tab ${i ? '' : 'on'}" data-t="${k}">${t}</button>`).join('')}</div>
  <div class="tp" data-p="pm"><div class="card"><div class="toolbar"><button type="button" class="btn" id="pm-new">+ خطة صيانة</button></div><div id="pm-t">جارِ الحساب…</div></div></div>
  <div class="tp" data-p="wo" hidden><div class="card"><div class="toolbar"><button type="button" class="btn" id="wo-new">+ أمر عمل</button><button type="button" class="btn ghost" id="wo-x">تصدير Excel</button></div><div class="scroll"><table id="wo-t">
    <tr><th>الرقم</th><th>المركبة</th><th>النوع</th><th>الحالة</th><th>الفتح</th><th>التوقف (س)</th><th>التكلفة</th><th>الوصف</th></tr>
    ${B.scoped('workOrders').slice().reverse().map(w => `<tr data-id="${w.id}" class="click"><td class="mono">${w.id}</td><td>${esc(B.dev(w.deviceId)?.name || '')}</td><td>${WO[w.type]}</td><td><span class="tag ${w.status === 'closed' ? 'ok' : 'warn'}">${ST[w.status]}</span></td><td>${B.fmtDay(w.opened)}</td><td>${w.downtimeH ?? '—'}</td><td>${w.cost == null ? '—' : B.n(w.cost)}</td><td>${esc((w.desc || '').slice(0, 60))}</td></tr>`).join('') || '<tr><td colspan="8" class="empty">لا توجد أوامر عمل</td></tr>'}</table></div></div></div>
  <div class="tp" data-p="ins" hidden><div class="grid2"><section class="card"><h3>فحص يومي جديد</h3><form id="in-f"><label>المركبة<select name="d" required>${B.devOptions()}</select></label><label>الفاحص<input name="by" required></label>
    <table><tr><th>البند</th><th>سليم</th><th>به ملاحظة</th></tr>${INSPECT.map((c, i) => `<tr><td>${c}</td><td><input type="radio" name="i${i}" value="1" checked aria-label="سليم"></td><td><input type="radio" name="i${i}" value="0" aria-label="به ملاحظة"></td></tr>`).join('')}</table>
    <label>ملاحظات<textarea name="n" rows="2"></textarea></label><button class="btn" type="submit">حفظ الفحص</button></form></section>
    <section class="card"><h3>سجل الفحوصات</h3><div class="scroll"><table><tr><th>التاريخ</th><th>المركبة</th><th>النتيجة</th><th>الفاحص</th></tr>${B.scoped('inspections').slice(-30).reverse().map(x => `<tr><td>${B.fmtDate(x.date)}</td><td>${esc(B.dev(x.deviceId)?.name || '')}</td><td><span class="tag ${x.fails ? 'bad' : 'ok'}">${x.fails ? x.fails + ' ملاحظة' : 'سليم'}</span></td><td>${esc(x.by)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">لا يوجد</td></tr>'}</table></div></section></div></div>
  <div class="tp" data-p="rel" hidden><div class="kpis small"><div class="kpi"><div class="v">${fleetAvail === null ? MISSING : B.n(fleetAvail, 1) + '%'}</div><div class="t">متوسط الإتاحة${known.length < rel.length ? ` (${known.length} من ${rel.length} مركبة)` : ''}</div></div>
    <div class="kpi"><div class="v">${rel.reduce((s, r) => s + r.fails, 0)}</div><div class="t">الأعطال${noHours ? ` · ${noHours} بلا ساعات` : ''}</div></div><div class="kpi"><div class="v">${B.n(rel.reduce((s, r) => s + r.down, 0), 1)}</div><div class="t">ساعات التوقف</div></div>
    <div class="kpi"><div class="v">${B.n(rel.reduce((s, r) => s + r.cost, 0))}</div><div class="t">تكلفة الصيانة (ر.س)</div></div></div>
    <div class="card"><p class="muted">أمر العمل الذي تُركت ساعات توقفه فارغة يجعل الإتاحة وMTBF للمركبة «ناقص بيانات»، والعطل بلا ساعات يجعل MTTR «ناقص بيانات». الإتاحة = (ساعات الفترة − ساعات التوقف) ÷ ساعات الفترة. MTBF = ساعات الإتاحة ÷ عدد الأعطال. MTTR = ساعات التوقف ÷ عدد الأعطال. المصدر: أوامر العمل من نوع "عطل" و"تصحيحية".</p>
    <div class="scroll"><table><tr><th>المركبة</th><th>الأعطال</th><th>التوقف (س)</th><th>الإتاحة</th><th>MTBF (س)</th><th>MTTR (س)</th><th>التكلفة</th></tr>${rel.sort((a, b) => (a.avail ?? -1) - (b.avail ?? -1)).map(r => `<tr><td>${esc(r.d.name)}</td><td>${r.fails}${r.failsNoHours ? ` <span class="muted">(${r.failsNoHours} بلا ساعات)</span>` : ''}</td><td>${B.n(r.down, 1)}${r.missing ? ' +؟' : ''}</td>
    <td>${r.avail === null ? MISSING : `<span class="tag ${r.avail < 90 ? 'bad' : r.avail < 95 ? 'warn' : 'ok'}">${B.n(r.avail, 1)}%</span>`}</td><td>${r.mtbf === null ? (r.fails && r.missing ? MISSING : '—') : B.n(r.mtbf)}</td><td>${r.mttr === null ? (r.failsNoHours ? MISSING : '—') : B.n(r.mttr, 1)}</td><td>${B.n(r.cost)}</td></tr>`).join('')}</table></div></div></div>`;
  $$('.tab', el).forEach(b => b.onclick = () => { $$('.tab', el).forEach(x => x.classList.toggle('on', x === b)); $$('.tp', el).forEach(p => p.hidden = p.dataset.p !== b.dataset.t);
    // With a server, reliability comes from /api/analytics, which counts every work order, not only those loaded in the browser
    const box = el.querySelector('.tp[data-p="rel"]');
    if (b.dataset.t === 'rel' && V.reliabilityPanel && (B.store.remote || B.demo) && !box.dataset.srv) { box.dataset.srv = '1'; V.reliabilityPanel(box, 30)
      .then(() => box.insertAdjacentHTML('beforeend', '<p class="muted"><a href="#analytics?tab=rel">فترة أخرى في التحليلات</a></p>')); } });
  V.pmTable(false).then(h => { const x = $('#pm-t'); if (x) x.innerHTML = h; });
  $('#pm-t').addEventListener('click', e => { if (e.target.dataset.wo) V.woForm({ deviceId: +e.target.dataset.wo, type: 'PM', desc: e.target.dataset.pm }); });
  $('#wo-new').onclick = () => V.woForm();
  $('#wo-t').addEventListener('click', e => { const tr = e.target.closest('tr[data-id]'); if (tr) V.woForm(D.workOrders.find(w => w.id === tr.dataset.id)); });
  $('#wo-x').onclick = () => B.exportSheet(B.scoped('workOrders').map(w => ({ 'الرقم': w.id, 'المركبة': B.dev(w.deviceId)?.name || '', 'النوع': WO[w.type], 'الحالة': ST[w.status], 'الفتح': B.fmtDate(w.opened), 'الإغلاق': B.fmtDate(w.closed), 'التوقف (س)': w.downtimeH, 'التكلفة': w.cost, 'المسؤول': w.assignee, 'الوصف': w.desc })), 'trackstations-work-orders');
  $('#pm-new').onclick = () => B.modal('خطة صيانة وقائية', `<label>الاسم<input name="name" required placeholder="مثال: تغيير زيت كل 250 ساعة"></label>
    <div class="fgrid"><label>حسب<select name="type"><option value="hours">ساعات المحرك</option><option value="totalDistance">المسافة (كم)</option></select></label>
    <label>كل (ساعة/كم)<input name="period" type="number" min="1" required></label><label>تبدأ من (ساعة/كم)<input name="start" type="number" min="0" value="0"></label></div>
    <label>تطبق على<select name="d">${B.devOptions('', true)}</select></label>`, async f => {
      const unit = f.get('type') === 'hours' ? 3600e3 : 1000;
      const m = await B.api('/maintenance', { method: 'POST', body: { name: f.get('name'), type: f.get('type'), start: (+f.get('start') || 0) * unit, period: Math.max(1, +f.get('period')) * unit, attributes: {} } });
      const list = f.get('d') ? [B.dev(f.get('d'))] : B.state.devices;
      for (const d of list) await B.api('/permissions', { method: 'POST', body: { deviceId: d.id, maintenanceId: m.id } }).catch(() => {});
      B.toast('تم إنشاء الخطة ✅ — ستصلك تنبيهات عند الاستحقاق'); V.maintenance(el); });
  $('#in-f').onsubmit = async e => { e.preventDefault(); const f = new FormData(e.target); const items = INSPECT.map((c, i) => [c, f.get('i' + i) === '1']); const fails = items.filter(x => !x[1]);
    const rec = { id: B.store.id('IN'), deviceId: +f.get('d'), by: f.get('by'), date: new Date().toISOString(), items, fails: fails.length, notes: f.get('n') };
    B.store.data.inspections.push(rec); if (await B.store.save()) B.toast('تم حفظ الفحص ✅');
    if (fails.length && confirm(`يوجد ${fails.length} ملاحظة. فتح أمر عمل تصحيحي؟`)) V.woForm({ deviceId: rec.deviceId, type: 'CM', desc: 'ملاحظات الفحص اليومي: ' + fails.map(x => x[0]).join('، ') + (rec.notes ? ' — ' + rec.notes : '') });
    else V.maintenance(el); };
};

/* ---------- Reports ---------- */
V.reports = async function (el) {
  const s = new Date(); s.setDate(1); s.setHours(0, 0, 0, 0);
  el.innerHTML = `<div class="card toolbar"><label>من <input type="date" id="r-f" value="${s.toISOString().slice(0, 10)}"></label><label>إلى <input type="date" id="r-t" value="${new Date().toISOString().slice(0, 10)}"></label>
    <label>العميل <select id="r-c"><option value="">الكل</option>${[...new Set(B.state.devices.map(d => d.attributes?.customer).filter(Boolean))].map(c => `<option>${esc(c)}</option>`).join('')}</select></label>
    <button type="button" class="btn" id="r-go">إنشاء التقرير</button><button type="button" class="btn ghost" id="r-x" disabled>Excel</button><button type="button" class="btn ghost" id="r-p" disabled>طباعة / PDF</button></div>
    <div class="kpis small" id="r-k"></div><div class="card"><div id="r-o" class="scroll"><div class="empty">اختر الفترة واضغط "إنشاء التقرير"</div></div></div>`;
  let rows = [];
  $('#r-go').onclick = async () => {
    const from = new Date($('#r-f').value + 'T00:00:00'), to = new Date($('#r-t').value + 'T23:59:59'), c = $('#r-c').value;
    if (!(to > from)) return B.toast('تأكد من الفترة', 1);
    const devs = B.state.devices.filter(d => !c || d.attributes?.customer === c); if (!devs.length) return;
    $('#r-o').innerHTML = 'جارِ التحميل…';
    const ids = devs.map(d => d.id), q = { from: from.toISOString(), to: to.toISOString() };
    const [sum, ev] = await Promise.all([B.apiMany('/reports/summary', ids, q), B.apiMany('/reports/events', ids, q).catch(() => [])]);
    const days = Math.max(1, Math.round((to - from) / 864e5)), wh = +B.store.data.settings.workHours || 10;
    rows = sum.map(x => { const d = B.dev(x.deviceId), e = ev.filter(k => k.deviceId === x.deviceId);
      const over = e.filter(k => k.type === 'deviceOverspeed').length, harsh = e.filter(k => k.type === 'alarm' && /^hard/.test(k.attributes?.alarm || '')).length;
      const eh = (x.engineHours || 0) / 3600e3;
      return { 'المركبة': x.deviceName || d?.name, 'العميل': d?.attributes?.customer || '', 'المسافة (كم)': Math.round((x.distance || 0) / 1000), 'ساعات المحرك': Math.round(eh * 10) / 10,
        'نسبة الاستغلال %': Math.min(100, Math.round(eh / (days * wh) * 100)), 'أعلى سرعة': B.kmh(x.maxSpeed), 'متوسط السرعة': B.kmh(x.averageSpeed),
        'الوقود (لتر)': Math.round((x.spentFuel || 0) * 10) / 10, 'تجاوز السرعة': over, 'قيادة عنيفة': harsh, 'تقييم السائق': Math.max(0, 100 - over * 5 - harsh * 3) }; });
    const tot = k => rows.reduce((s, r) => s + (+r[k] || 0), 0);
    $('#r-k').innerHTML = [['إجمالي المسافة (كم)', B.n(tot('المسافة (كم)'))], ['ساعات التشغيل', B.n(tot('ساعات المحرك'), 1)], ['متوسط الاستغلال', B.n(tot('نسبة الاستغلال %') / rows.length, 1) + '%'],
      ['الوقود (لتر)', B.n(tot('الوقود (لتر)'))], ['تجاوزات السرعة', tot('تجاوز السرعة')], ['متوسط تقييم السائقين', B.n(tot('تقييم السائق') / rows.length)]].map(([t, v]) => `<div class="kpi"><div class="v">${v}</div><div class="t">${t}</div></div>`).join('');
    const keys = Object.keys(rows[0] || {});
    $('#r-o').innerHTML = `<table id="r-table"><tr>${keys.map(k => `<th>${k}</th>`).join('')}</tr>${rows.map(r => `<tr>${keys.map(k => `<td>${k === 'نسبة الاستغلال %' ? `<div class="bar"><i style="width:${r[k]}%"></i><span>${r[k]}%</span></div>` : k === 'تقييم السائق' ? `<span class="tag ${r[k] < 60 ? 'bad' : r[k] < 80 ? 'warn' : 'ok'}">${r[k]}</span>` : esc(r[k])}</td>`).join('')}</tr>`).join('')}</table>
      <p class="muted">نسبة الاستغلال = ساعات المحرك ÷ (${days} يوم × ${wh} ساعة عمل). تقييم السائق = 100 − 5 لكل تجاوز سرعة − 3 لكل قيادة عنيفة.</p>`;
    $('#r-x').disabled = $('#r-p').disabled = false;
  };
  $('#r-x').onclick = () => B.exportSheet(rows, 'trackstations-report-' + $('#r-f').value);
  $('#r-p').onclick = () => { const w = window.open('', '_blank'); if (!w) return B.toast('اسمح بالنوافذ المنبثقة', 1);
    w.document.write(`<html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>تقرير Trackstations</title><style>body{font-family:Tahoma,Arial;padding:24px;color:#111}h1{color:#0B3D2E}table{border-collapse:collapse;width:100%;font-size:12px}td,th{border:1px solid #ccc;padding:6px;text-align:right}th{background:#0B3D2E;color:#fff}.kpis{display:flex;gap:10px;flex-wrap:wrap;margin:12px 0}.kpi{border:1px solid #C9A227;border-radius:8px;padding:8px 12px}.v{font-weight:bold;font-size:18px}.bar i{display:none}</style></head>
      <body><svg viewBox="13.87 0 522.73 100" height="44" role="img" aria-label="Trackstations" style="display:block"><path d="M24.373 44.877A29.756 29.756 0 1 1 75.627 44.877L52.929 83.343A3.401 3.401 0 0 1 47.071 83.343ZM37.673 29.756A12.327 12.327 0 1 0 62.327 29.756A12.327 12.327 0 1 0 37.673 29.756Z" fill="#0C2620"/><path d="M122.12 71L122.12 35.59L106.58 35.59L106.58 27.75L146.82 27.75L146.82 35.59L131.26 35.59L131.26 71L122.12 71Z M148.18 71L148.18 37.83L155.13 37.83L155.78 43.24L156.25 43.24Q156.92 41.57 158 40.17Q159.08 38.77 160.71 37.92Q162.35 37.07 164.54 37.07Q165.61 37.07 166.55 37.26Q167.49 37.44 168.08 37.67L168.08 45.31L164.95 45.31Q162.82 45.31 161.25 45.94Q159.69 46.57 158.65 47.79Q157.62 49.01 157.12 50.7Q156.62 52.39 156.62 54.49L156.62 71L148.18 71Z M182.07 71.76Q180.1 71.76 178.04 71.36Q175.97 70.97 174.23 69.96Q172.48 68.96 171.42 67.09Q170.36 65.23 170.36 62.29Q170.36 58.66 172.09 56.41Q173.82 54.16 176.99 52.96Q180.15 51.76 184.49 51.31Q188.83 50.87 194 50.87L194 48.67Q194 47.01 193.36 45.86Q192.72 44.71 191.25 44.1Q189.78 43.5 187.16 43.5Q184.79 43.5 183.23 43.98Q181.67 44.46 180.93 45.25Q180.19 46.03 180.19 47.01L180.19 47.8L171.91 47.8Q171.84 47.51 171.83 47.22Q171.82 46.94 171.82 46.55Q171.82 43.66 173.69 41.53Q175.56 39.39 179.04 38.23Q182.51 37.08 187.35 37.08Q192.34 37.08 195.69 38.26Q199.03 39.45 200.74 41.82Q202.45 44.19 202.45 47.83L202.45 62.82Q202.45 64 203.06 64.56Q203.67 65.12 204.62 65.12L207.04 65.12L207.04 70.71Q206.39 70.98 204.99 71.35Q203.6 71.72 201.71 71.72Q199.64 71.72 198.22 71.14Q196.79 70.55 195.95 69.5Q195.11 68.44 194.76 67.04L194.34 67.04Q193.03 68.45 191.23 69.53Q189.43 70.61 187.14 71.18Q184.86 71.76 182.07 71.76Z M184.56 65.19Q186.42 65.19 188.12 64.69Q189.83 64.18 191.14 63.25Q192.45 62.33 193.23 60.97Q194 59.62 194 57.96L194 56.3Q189.42 56.3 186.01 56.76Q182.61 57.22 180.76 58.38Q178.92 59.54 178.92 61.62Q178.92 62.84 179.63 63.63Q180.34 64.42 181.63 64.81Q182.91 65.19 184.56 65.19Z M227.18 71.76Q221.57 71.76 217.71 69.87Q213.85 67.99 211.88 64.14Q209.9 60.28 209.9 54.41Q209.9 48.49 211.89 44.66Q213.89 40.84 217.75 38.95Q221.61 37.07 227.18 37.07Q230.77 37.07 233.69 37.9Q236.62 38.73 238.78 40.43Q240.93 42.12 242.07 44.62Q243.22 47.13 243.22 50.48L234.69 50.48Q234.69 48.21 233.77 46.71Q232.86 45.22 231.16 44.44Q229.47 43.67 227.1 43.67Q224.25 43.67 222.36 44.82Q220.46 45.98 219.51 48.23Q218.57 50.49 218.57 53.87L218.57 54.99Q218.57 58.31 219.53 60.59Q220.48 62.88 222.44 64.02Q224.41 65.16 227.42 65.16Q229.74 65.16 231.43 64.37Q233.13 63.58 234.1 62.02Q235.06 60.48 235.06 58.33L243.22 58.33Q243.22 61.58 242.06 64.1Q240.91 66.61 238.79 68.32Q236.66 70.02 233.72 70.89Q230.77 71.76 227.18 71.76Z M250.05 71L250.05 25.42L258.49 25.42L258.49 52.09L272 37.83L282.1 37.83L269.95 50.82L282.67 71L272.87 71L264.17 56.54L258.49 61.47L258.49 71L250.05 71Z M300.15 71.76Q296.57 71.76 293.63 71.04Q290.69 70.32 288.58 69Q286.47 67.68 285.32 65.79Q284.18 63.9 284.18 61.51Q284.18 61.21 284.21 60.96Q284.24 60.71 284.26 60.53L292.65 60.53Q292.64 60.65 292.63 60.8Q292.62 60.95 292.62 61.07Q292.67 62.69 293.76 63.67Q294.85 64.66 296.61 65.08Q298.38 65.51 300.37 65.51Q302.19 65.51 303.88 65.2Q305.58 64.89 306.68 64.13Q307.79 63.37 307.79 62.02Q307.79 60.43 306.44 59.62Q305.1 58.82 302.79 58.32Q300.49 57.82 297.62 57.23Q295.24 56.71 292.99 56.03Q290.75 55.34 288.98 54.26Q287.2 53.17 286.15 51.45Q285.09 49.73 285.09 47.18Q285.09 44.58 286.24 42.69Q287.39 40.8 289.46 39.57Q291.53 38.34 294.37 37.73Q297.21 37.11 300.59 37.11Q303.77 37.11 306.43 37.72Q309.09 38.34 311.09 39.51Q313.08 40.68 314.2 42.4Q315.31 44.11 315.31 46.26Q315.31 46.62 315.29 46.99Q315.27 47.35 315.25 47.47L306.91 47.47L306.91 47.08Q306.91 45.86 306.07 45.04Q305.23 44.22 303.76 43.77Q302.3 43.32 300.32 43.32Q299.13 43.32 297.91 43.5Q296.7 43.68 295.72 44.05Q294.75 44.43 294.14 44.99Q293.54 45.56 293.54 46.39Q293.54 47.61 294.68 48.28Q295.81 48.95 297.69 49.39Q299.58 49.83 301.79 50.33Q304.36 50.89 306.93 51.5Q309.5 52.12 311.61 53.15Q313.72 54.17 315 56.02Q316.27 57.88 316.27 60.94Q316.27 63.94 315.1 66.02Q313.93 68.11 311.78 69.37Q309.63 70.62 306.68 71.19Q303.72 71.76 300.15 71.76Z M333.65 71.76Q330.34 71.76 328.34 70.63Q326.34 69.5 325.45 67.44Q324.56 65.37 324.56 62.61L324.56 44.46L319.78 44.46L319.78 37.83L324.79 37.83L326.41 28.37L333 28.37L333 37.83L339.88 37.83L339.88 44.46L333 44.46L333 61.62Q333 63.32 333.76 64.22Q334.51 65.12 336.45 65.12L339.88 65.12L339.88 70.72Q339.15 70.99 338.05 71.23Q336.95 71.46 335.78 71.61Q334.62 71.76 333.65 71.76Z M355.95 71.76Q353.98 71.76 351.92 71.36Q349.86 70.97 348.11 69.96Q346.36 68.96 345.3 67.09Q344.24 65.23 344.24 62.29Q344.24 58.66 345.97 56.41Q347.71 54.16 350.87 52.96Q354.03 51.76 358.37 51.31Q362.71 50.87 367.88 50.87L367.88 48.67Q367.88 47.01 367.24 45.86Q366.6 44.71 365.13 44.1Q363.67 43.5 361.04 43.5Q358.67 43.5 357.11 43.98Q355.55 44.46 354.81 45.25Q354.07 46.03 354.07 47.01L354.07 47.8L345.78 47.8Q345.72 47.51 345.71 47.22Q345.7 46.94 345.7 46.55Q345.7 43.66 347.57 41.53Q349.44 39.39 352.92 38.23Q356.39 37.08 361.23 37.08Q366.22 37.08 369.56 38.26Q372.91 39.45 374.62 41.82Q376.33 44.19 376.33 47.83L376.33 62.82Q376.33 64 376.94 64.56Q377.55 65.12 378.5 65.12L380.92 65.12L380.92 70.71Q380.27 70.98 378.87 71.35Q377.48 71.72 375.59 71.72Q373.52 71.72 372.1 71.14Q370.67 70.55 369.83 69.5Q368.99 68.44 368.64 67.04L368.22 67.04Q366.91 68.45 365.11 69.53Q363.31 70.61 361.02 71.18Q358.74 71.76 355.95 71.76Z M358.44 65.19Q360.3 65.19 362 64.69Q363.71 64.18 365.02 63.25Q366.33 62.33 367.11 60.97Q367.88 59.62 367.88 57.96L367.88 56.3Q363.3 56.3 359.89 56.76Q356.49 57.22 354.64 58.38Q352.8 59.54 352.8 61.62Q352.8 62.84 353.51 63.63Q354.23 64.42 355.51 64.81Q356.79 65.19 358.44 65.19Z M396.09 71.76Q392.78 71.76 390.77 70.63Q388.77 69.5 387.88 67.44Q386.99 65.37 386.99 62.61L386.99 44.46L382.21 44.46L382.21 37.83L387.23 37.83L388.84 28.37L395.44 28.37L395.44 37.83L402.31 37.83L402.31 44.46L395.44 44.46L395.44 61.62Q395.44 63.32 396.19 64.22Q396.94 65.12 398.88 65.12L402.31 65.12L402.31 70.72Q401.58 70.99 400.48 71.23Q399.38 71.46 398.22 71.61Q397.05 71.76 396.09 71.76Z M408.49 32.74L408.49 25.42L416.94 25.42L416.94 32.74L408.49 32.74Z M408.49 71L408.49 37.83L416.94 37.83L416.94 71L408.49 71Z M441.65 71.76Q435.9 71.76 431.9 69.86Q427.9 67.97 425.84 64.12Q423.78 60.27 423.78 54.41Q423.78 48.49 425.84 44.66Q427.9 40.84 431.9 38.96Q435.9 37.08 441.65 37.08Q447.43 37.08 451.41 38.96Q455.39 40.84 457.45 44.66Q459.52 48.49 459.52 54.41Q459.52 60.27 457.45 64.12Q455.39 67.97 451.41 69.86Q447.43 71.76 441.65 71.76Z M441.65 65.12Q444.77 65.12 446.81 63.98Q448.84 62.84 449.82 60.57Q450.81 58.31 450.81 54.99L450.81 53.83Q450.81 50.49 449.82 48.23Q448.84 45.98 446.81 44.84Q444.77 43.71 441.65 43.71Q438.52 43.71 436.49 44.84Q434.45 45.98 433.47 48.23Q432.48 50.49 432.48 53.83L432.48 54.99Q432.48 58.31 433.47 60.57Q434.45 62.84 436.49 63.98Q438.52 65.12 441.65 65.12Z M466.32 71L466.32 37.83L473.28 37.83L473.93 42.68L474.42 42.68Q475.78 40.84 477.59 39.6Q479.39 38.36 481.59 37.72Q483.79 37.08 486.2 37.08Q489.89 37.08 492.55 38.34Q495.21 39.6 496.65 42.28Q498.09 44.96 498.09 49.29L498.09 71L489.61 71L489.61 50.73Q489.61 48.91 489.15 47.67Q488.69 46.43 487.83 45.66Q486.97 44.9 485.74 44.56Q484.5 44.22 482.98 44.22Q480.73 44.22 478.86 45.24Q477 46.27 475.89 48.07Q474.77 49.86 474.77 52.25L474.77 71L466.32 71Z M520.46 71.76Q516.88 71.76 513.94 71.04Q511.01 70.32 508.89 69Q506.78 67.68 505.64 65.79Q504.5 63.9 504.5 61.51Q504.5 61.21 504.52 60.96Q504.55 60.71 504.58 60.53L512.96 60.53Q512.95 60.65 512.94 60.8Q512.94 60.95 512.94 61.07Q512.98 62.69 514.07 63.67Q515.16 64.66 516.92 65.08Q518.69 65.51 520.68 65.51Q522.5 65.51 524.19 65.2Q525.89 64.89 526.99 64.13Q528.1 63.37 528.1 62.02Q528.1 60.43 526.75 59.62Q525.41 58.82 523.1 58.32Q520.8 57.82 517.93 57.23Q515.55 56.71 513.3 56.03Q511.06 55.34 509.29 54.26Q507.51 53.17 506.46 51.45Q505.4 49.73 505.4 47.18Q505.4 44.58 506.56 42.69Q507.71 40.8 509.77 39.57Q511.84 38.34 514.68 37.73Q517.52 37.11 520.9 37.11Q524.08 37.11 526.74 37.72Q529.4 38.34 531.4 39.51Q533.39 40.68 534.51 42.4Q535.62 44.11 535.62 46.26Q535.62 46.62 535.6 46.99Q535.58 47.35 535.56 47.47L527.23 47.47L527.23 47.08Q527.23 45.86 526.38 45.04Q525.54 44.22 524.08 43.77Q522.61 43.32 520.63 43.32Q519.44 43.32 518.23 43.5Q517.01 43.68 516.04 44.05Q515.06 44.43 514.45 44.99Q513.85 45.56 513.85 46.39Q513.85 47.61 514.99 48.28Q516.12 48.95 518 49.39Q519.89 49.83 522.1 50.33Q524.67 50.89 527.24 51.5Q529.81 52.12 531.92 53.15Q534.04 54.17 535.31 56.02Q536.59 57.88 536.59 60.94Q536.59 63.94 535.41 66.02Q534.24 68.11 532.09 69.37Q529.94 70.62 526.99 71.19Q524.03 71.76 520.46 71.76Z" fill="#0C2620"/><path d="M63.964 74.26A36.132 13.39 0 1 1 36.036 74.26L39.386 79.938A27.63 7.226 0 1 0 60.614 79.938Z" fill="#B98E45"/></svg><h1>Trackstations — تقرير الأسطول</h1><p>الفترة: ${$('#r-f').value} إلى ${$('#r-t').value} ${$('#r-c').value ? '— ' + esc($('#r-c').value) : ''}</p><div class="kpis">${$('#r-k').innerHTML}</div>${$('#r-o').innerHTML}<script>print()<\/script></body></html>`); w.document.close(); };
};

/* ---------- Customers (multi-tenant on Traccar users) ---------- */
const LOCK = { deviceReadonly: true, deviceLimit: 0, userLimit: 0, limitCommands: true, administrator: false }; // vehicles and accounts are managed by Trackstations only
const locked = u => u.readonly || (u.deviceReadonly && !u.userLimit);
V.customers = async function (el) {
  if (!B.isAdmin()) { el.innerHTML = '<div class="card empty">هذه الصفحة للمدير فقط</div>'; return; }
  await B.loadCustomers(); B.applyScope(); B.fillCustomers();
  const D = B.store.data, planName = id => D.plans.find(p => p.id === D.customerPlans[id])?.name || '—';
  const free = B.state.all.filter(d => !B.ownersOf(d.id).length);
  const row = c => { const u = c.user, devs = B.state.all.filter(d => c.ids.has(d.id));
    const wo = D.workOrders.filter(w => c.ids.has(w.deviceId) && w.status !== 'closed').length, tk = D.tickets.filter(t => t.userId === c.id && t.status !== 'closed').length;
    const due = D.invoices.filter(v => v.customerUserId === c.id && !v.paid).reduce((s, v) => s + (+v.total || 0), 0);
    return `<tr><td><b>${esc(u.name)}</b><br><small class="mono">${esc(u.email)}</small></td><td>${devs.length}</td><td>${devs.filter(d => d.status === 'online').length}</td><td>${wo}</td><td>${tk}</td><td>${B.n(due, 2)}</td><td>${esc(planName(c.id))}</td>
    <td>${u.disabled ? '<span class="tag bad">موقوف</span>' : u.readonly ? '<span class="tag">مشاهدة فقط</span>' : '<span class="tag ok">فعّال</span>'}${locked(u) ? '' : ' <span class="tag warn">يقدر يعدّل المركبات</span>'}</td>
    <td class="act"><button type="button" class="btn sm" data-show="${c.id}">عرض</button><button type="button" class="btn sm ghost" data-link="${c.id}">المركبات</button><button type="button" class="btn sm ghost" data-edit="${c.id}">تعديل</button>
    ${locked(u) ? '' : `<button type="button" class="btn sm ghost" data-lock="${c.id}">قفل التعديل</button>`}<button type="button" class="btn sm ghost" data-dis="${c.id}">${u.disabled ? 'تفعيل' : 'إيقاف'}</button></td></tr>`; };
  el.innerHTML = `<div class="kpis small">${[['العملاء', B.state.customers.length], ['كل المركبات', B.state.all.length], ['مركبات غير موزعة', free.length]].map(([t, v]) => `<div class="kpi"><div class="v">${v}</div><div class="t">${t}</div></div>`).join('')}</div>
    <div class="card"><div class="toolbar"><button type="button" class="btn" id="cu-new">+ حساب عميل</button>${free.length ? '<button type="button" class="btn ghost" id="cu-free">عرض غير الموزعة</button>' : ''}</div>
    <p class="muted">كل عميل له حساب مستقل ويرى مركباته فقط. إضافة المركبات وتعديلها وحذفها وإنشاء الحسابات من هنا بواسطة إدارة Trackstations.</p>
    <div class="scroll"><table id="cu-t"><tr><th>العميل</th><th>المركبات</th><th>متصلة</th><th>أوامر عمل</th><th>تذاكر</th><th>مستحق (ر.س)</th><th>الباقة</th><th>الحالة</th><th></th></tr>${B.state.customers.map(row).join('') || '<tr><td colspan="9" class="empty">لا يوجد عملاء</td></tr>'}</table></div></div>`;
  const form = (u = {}) => `<div class="fgrid"><label>اسم الشركة *<input name="name" required value="${esc(u.name || '')}"></label><label>البريد (اسم الدخول) *<input name="email" type="email" required value="${esc(u.email || '')}"></label>
    <label>${u.id ? 'كلمة مرور جديدة (اتركها فارغة لعدم التغيير)' : 'كلمة المرور *'}<input name="password" type="password" minlength="8" autocomplete="new-password" ${u.id ? '' : 'required'}></label><label>الجوال<input name="phone" value="${esc(u.phone || '')}"></label>
    <label>الصلاحية<select name="role"><option value="client">عميل</option><option value="viewer" ${u.readonly ? 'selected' : ''}>مشاهدة فقط</option></select></label>
    <label>الباقة<select name="plan"><option value="">—</option>${D.plans.map(p => `<option value="${esc(p.id)}" ${D.customerPlans[u.id] === p.id ? 'selected' : ''}>${esc(p.name)} — ${p.price} ر.س</option>`).join('')}</select></label></div>`;
  const fields = f => ({ name: f.get('name').trim(), email: f.get('email').trim(), phone: f.get('phone'), readonly: f.get('role') === 'viewer', ...LOCK, ...(f.get('password') ? { password: f.get('password') } : {}) });
  const nameTaken = (name, id) => { if (B.state.customers.some(c => c.user.name === name && c.id !== id)) throw new Error('يوجد عميل بنفس الاسم'); };
  const savePlan = async (id, plan) => { const cp = B.store.data.customerPlans; if ((cp[id] || '') === plan) return; if (plan) cp[id] = plan; else delete cp[id]; await B.store.save(); };
  $('#cu-new').onclick = () => B.modal('حساب عميل جديد', form() + '<label class="check"><input type="checkbox" name="link" checked> ربط المركبات التي حقل "العميل" فيها بنفس الاسم</label>', async f => {
    const o = fields(f); nameTaken(o.name);
    const u = await B.api('/users', { method: 'POST', body: { ...o, disabled: false, attributes: {} } }), c = { id: u.id, user: u, ids: new Set() };
    if (f.get('link')) for (const d of B.state.all.filter(d => d.attributes?.customer === u.name)) await B.link(c, d.id, true);
    await savePlan(u.id, f.get('plan')); B.toast('تم إنشاء الحساب ✅'); V.customers(el); });
  if ($('#cu-free')) $('#cu-free').onclick = () => B.pickCustomer('none', 'devices');
  $('#cu-t').addEventListener('click', async e => {
    const t = e.target.dataset, c = B.customer(+(t.show || t.link || t.edit || t.lock || t.dis)); if (!c) return; const u = c.user;
    try {
      if (t.show) return B.pickCustomer(c.id, 'dash');
      if (t.lock) { await B.api('/users/' + u.id, { method: 'PUT', body: { ...u, ...LOCK } }); B.toast('تم القفل ✅'); return V.customers(el); }
      if (t.dis) { if (!u.disabled && !confirm(`إيقاف حساب ${u.name}؟ لن يستطيع الدخول حتى تفعّله.`)) return; await B.api('/users/' + u.id, { method: 'PUT', body: { ...u, disabled: !u.disabled } }); return V.customers(el); }
    } catch (err) { return B.toast(err.message, 1); }
    if (t.edit) return B.modal('تعديل ' + u.name, form(u), async f => { const o = fields(f); nameTaken(o.name, u.id);
      await B.api('/users/' + u.id, { method: 'PUT', body: { ...u, ...o } }); await savePlan(u.id, f.get('plan'));
      if (o.name !== u.name) for (const d of B.state.all.filter(d => c.ids.has(d.id) && d.attributes?.customer === u.name)) await B.api('/devices/' + d.id, { method: 'PUT', body: { ...d, attributes: { ...d.attributes, customer: o.name } } });
      await B.refresh(); B.toast('تم الحفظ ✅'); V.customers(el); });
    B.modal('مركبات ' + u.name, `<p class="muted">الاسم بجانب المركبة هو العميل المرتبط بها حاليًا.</p><div class="checks">${B.state.all.map(d => `<label class="check"><input type="checkbox" name="d" value="${d.id}" ${c.ids.has(d.id) ? 'checked' : ''}> ${esc(d.name)} <small>${esc(B.ownersOf(d.id).map(x => x.user.name).join('، ') || 'غير موزعة')}</small></label>`).join('')}</div>`, async f => {
      const want = new Set(f.getAll('d').map(Number));
      for (const d of B.state.all) { const on = want.has(d.id); if (c.ids.has(d.id) === on) continue; await B.link(c, d.id, on);
        const label = d.attributes?.customer || '';
        if ((on && !label) || (!on && label === u.name)) await B.api('/devices/' + d.id, { method: 'PUT', body: { ...d, attributes: { ...d.attributes, customer: on ? u.name : '' } } }); }
      await B.refresh(); B.toast('تم تحديث الربط ✅'); V.customers(el); });
  });
};

/* ---------- Billing (VAT 15% + ZATCA phase-1 QR) ---------- */
const tlv = arr => { const bytes = []; arr.forEach((v, i) => { const b = new TextEncoder().encode(String(v)); bytes.push(i + 1, b.length, ...b); }); let s = ''; bytes.forEach(x => s += String.fromCharCode(x)); return btoa(s); };
V.billing = async function (el) {
  const D = B.store.data, S = D.settings;
  if (!B.state.user?.administrator) { // customers only see their own invoices
    el.innerHTML = `<section class="card"><h3>فواتيري</h3><div class="scroll"><table id="iv-t"><tr><th>الرقم</th><th>الشهر</th><th>الأجهزة</th><th>الإجمالي</th><th>الحالة</th><th></th></tr>${D.invoices.slice().reverse().map(v => `<tr><td class="mono">${esc(v.no)}</td><td>${esc(v.month)}</td><td>${B.n(v.qty)}</td><td>${B.n(v.total, 2)}</td>
      <td><span class="tag ${v.paid ? 'ok' : 'warn'}">${v.paid ? 'مدفوعة' : 'غير مدفوعة'}</span></td><td class="act"><button type="button" class="btn sm ghost" data-v="${esc(v.no)}">عرض</button></td></tr>`).join('') || '<tr><td colspan="6" class="empty">لا توجد فواتير</td></tr>'}</table></div></section>`;
    $('#iv-t').addEventListener('click', e => { const v = D.invoices.find(x => x.no === e.target.dataset.v); if (v) V.invoice(v); });
    return;
  }
  const names = new Set(B.state.customers.map(c => c.user.name));
  const custs = [...B.state.customers.filter(c => B.state.cust === null || c.id === B.state.cust).map(c => ({ key: 'u' + c.id, id: c.id, name: c.user.name, devs: B.state.all.filter(d => c.ids.has(d.id)), plan: D.customerPlans[c.id] })),
    ...(B.state.cust === null ? [...new Set(B.state.all.map(d => d.attributes?.customer).filter(n => n && !names.has(n)))].map((n, i) => ({ key: 'n' + i, id: null, name: n, devs: B.state.all.filter(d => d.attributes?.customer === n) })) : [])];
  el.innerHTML = `<div class="grid2"><section class="card"><h3>الباقات (سعر الجهاز شهريًا قبل الضريبة)</h3><form id="pl-f">${D.plans.map((p, i) => `<div class="fgrid"><label>الباقة<input name="n${i}" value="${esc(p.name)}"></label><label>السعر (ر.س)<input name="p${i}" type="number" min="0" value="${p.price}"></label></div>`).join('')}
    <button class="btn" type="submit">حفظ الباقات</button></form><hr><h3>إصدار فاتورة</h3><form id="iv-f"><div class="fgrid"><label>العميل<select name="c" required>${custs.map(c => `<option value="${c.key}">${esc(c.name)}${c.id ? '' : ' (بدون حساب)'}</option>`).join('')}</select></label>
    <label>الباقة<select name="p">${D.plans.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></label><label>عن شهر<input type="month" name="m" value="${new Date().toISOString().slice(0, 7)}" required></label>
    <label>الرقم الضريبي للعميل<input name="vat"></label></div><button class="btn" type="submit">إنشاء الفاتورة</button></form>
    ${S.vatNo ? '' : '<p class="tag warn">أضف الرقم الضريبي لـ Trackstations من الإعدادات قبل إصدار فواتير حقيقية.</p>'}<p class="muted">الفاتورة تتضمن ضريبة القيمة المضافة 15% ورمز QR (المرحلة الأولى). المرحلة الثانية (الربط مع منصة فاتورة) تحتاج تسجيلًا مع هيئة الزكاة والضريبة والجمارك ونظام فوترة معتمد.</p></section>
    <section class="card"><h3>الفواتير</h3><div class="scroll"><table id="iv-t"><tr><th>الرقم</th><th>العميل</th><th>الشهر</th><th>الأجهزة</th><th>الإجمالي</th><th>الحالة</th><th></th></tr>${B.scoped('invoices').slice().reverse().map(v => `<tr><td class="mono">${v.no}</td><td>${esc(v.customer)}</td><td>${v.month}</td><td>${v.qty}</td><td>${B.n(v.total, 2)}</td>
    <td><span class="tag ${v.paid ? 'ok' : 'warn'}">${v.paid ? 'مدفوعة' : 'غير مدفوعة'}</span></td><td class="act"><button type="button" class="btn sm ghost" data-v="${v.no}">عرض</button><button type="button" class="btn sm ghost" data-pay="${v.no}">${v.paid ? 'إلغاء الدفع' : 'تم الدفع'}</button></td></tr>`).join('') || '<tr><td colspan="7" class="empty">لا توجد فواتير</td></tr>'}</table></div></section></div>`;
  $('#pl-f').onsubmit = async e => { e.preventDefault(); const f = new FormData(e.target); D.plans.forEach((p, i) => { p.name = f.get('n' + i); p.price = Math.max(0, +f.get('p' + i) || 0); }); if (await B.store.save()) B.toast('تم الحفظ ✅'); };
  const pickPlan = () => { const p = custs.find(c => c.key === $('#iv-f [name=c]').value)?.plan; if (p) $('#iv-f [name=p]').value = p; };
  $('#iv-f [name=c]').onchange = pickPlan; pickPlan();
  $('#iv-f').onsubmit = async e => { e.preventDefault(); const f = new FormData(e.target), plan = D.plans.find(p => p.id === f.get('p'));
    const cu = custs.find(c => c.key === f.get('c')); if (!cu) return B.toast('اختر العميل', 1);
    const qty = cu.devs.filter(d => !d.disabled).length; if (!qty) return B.toast('لا توجد أجهزة لهذا العميل', 1);
    // In whole halalas, as on the server (review finding 16): VAT rounded half up to the halala
    const subH = Math.round(plan.price * 100) * qty, vatH = Math.floor((subH * 15 + 50) / 100), sub = subH / 100, vat = vatH / 100;
    const v = { date: new Date().toISOString(), customer: cu.name, customerUserId: cu.id, customerVat: f.get('vat'), month: f.get('m'),
      plan: plan.name, unit: plan.price, qty, sub, vat, total: (subH + vatH) / 100, paid: false };
    const btn = e.target.querySelector('[type=submit]'); btn.disabled = true;
    try { const inv = await B.store.addInvoice(v); V.billing(el); V.invoice(inv); } catch (err) { btn.disabled = false; B.toast('لم تصدر الفاتورة: ' + err.message, 1); } };
  $('#iv-t').addEventListener('click', async e => { const v = B.store.data.invoices.find(x => x.no === (e.target.dataset.v || e.target.dataset.pay)); if (!v) return;
    if (e.target.dataset.pay) { v.paid = !v.paid; await B.store.save(); V.billing(el); } else V.invoice(v); });
};
V.invoice = function (v) {
  const S = B.store.data.settings, qr = tlv([S.sellerName, S.vatNo || '000000000000000', v.date, v.total.toFixed(2), v.vat.toFixed(2)]);
  const w = window.open('', '_blank'); if (!w) return B.toast('اسمح بالنوافذ المنبثقة', 1);
  w.document.write(`<html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>${v.no}</title><style>body{font-family:Tahoma,Arial;padding:30px;color:#111;max-width:800px;margin:auto}
    .h{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #C9A227;padding-bottom:12px}h1{color:#0B3D2E;margin:0}table{width:100%;border-collapse:collapse;margin-top:18px}
    td,th{border:1px solid #ccc;padding:8px;text-align:right}th{background:#0B3D2E;color:#fff}.t td{font-weight:bold}#qr{margin-top:10px}</style></head><body>
    <div class="h"><div><h1>فاتورة ضريبية مبسطة</h1><p>Simplified Tax Invoice</p><p>رقم: <b>${v.no}</b><br>التاريخ: ${B.fmtDate(v.date)}</p></div>
    <div><b>${esc(S.sellerName)}</b><br>الرقم الضريبي: ${esc(S.vatNo || '—')}<br>السجل التجاري: ${esc(S.crNo || '—')}<div id="qr"></div></div></div>
    <p>العميل: <b>${esc(v.customer)}</b>${v.customerVat ? ' — الرقم الضريبي: ' + esc(v.customerVat) : ''}</p>
    <table><tr><th>البيان</th><th>الكمية</th><th>سعر الوحدة</th><th>المبلغ</th></tr><tr><td>اشتراك تتبع — ${esc(v.plan)} — شهر ${v.month}</td><td>${v.qty}</td><td>${v.unit.toFixed(2)}</td><td>${v.sub.toFixed(2)}</td></tr>
    <tr><td colspan="3">الإجمالي قبل الضريبة</td><td>${v.sub.toFixed(2)}</td></tr><tr><td colspan="3">ضريبة القيمة المضافة 15%</td><td>${v.vat.toFixed(2)}</td></tr>
    <tr class="t"><td colspan="3">الإجمالي شامل الضريبة (ر.س)</td><td>${v.total.toFixed(2)}</td></tr></table>
    <script src="https://cdn.jsdelivr.net/npm/qrcodejs@1.0.0/qrcode.min.js"><\/script><script>try{new QRCode(document.getElementById('qr'),{text:${JSON.stringify(qr)},width:120,height:120})}catch(e){document.getElementById('qr').textContent='QR: ${qr}'};setTimeout(print,600)<\/script></body></html>`);
  w.document.close();
};

/* ---------- Support tickets ---------- */
V.support = async function (el) {
  const D = B.store.data, ST = { open: 'مفتوحة', progress: 'قيد المعالجة', closed: 'مغلقة' };
  el.innerHTML = `<div class="grid2"><section class="card"><h3>تذكرة دعم جديدة</h3><form id="tk-f"><div class="fgrid"><label>العميل<input name="name" required value="${esc(B.customer()?.user.name || B.state.user?.name || '')}"></label><label>الجوال<input name="phone"></label>
    <label>المركبة<select name="d"><option value="">—</option>${B.devOptions()}</select></label><label>الأولوية<select name="priority"><option value="normal">عادية</option><option value="high">عالية</option><option value="urgent">عاجلة</option></select></label></div>
    <label>الموضوع<input name="subject" required></label><label>التفاصيل<textarea name="message" rows="3" required></textarea></label><button class="btn" type="submit">إرسال</button></form></section>
    <section class="card"><h3>التذاكر</h3><div class="scroll"><table id="tk-t"><tr><th>الرقم</th><th>الموضوع</th><th>الأولوية</th><th>الحالة</th><th>التاريخ</th></tr>${B.scoped('tickets').slice().reverse().map(t => `<tr><td class="mono">${t.id}</td><td>${esc(t.subject)}<br><small>${esc(t.name)} ${t.device ? '· ' + esc(t.device) : ''}</small></td>
    <td><span class="tag ${t.priority === 'urgent' ? 'bad' : t.priority === 'high' ? 'warn' : ''}">${{ normal: 'عادية', high: 'عالية', urgent: 'عاجلة' }[t.priority]}</span></td>
    <td><select data-id="${t.id}" aria-label="الحالة">${Object.entries(ST).map(([k, v]) => `<option value="${k}" ${t.status === k ? 'selected' : ''}>${v}</option>`).join('')}</select></td><td>${B.fmtDay(t.date)}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">لا توجد تذاكر</td></tr>'}</table></div></section></div>${B.isAdmin() && B.store.remote && B.state.cust === null ? `
    <section class="card" style="margin-top:16px"><h3>طلبات الموقع (ديمو وعروض أسعار)</h3><div class="scroll"><table><tr><th>الرقم</th><th>الاسم</th><th>الجوال</th><th>الشركة</th><th>الوحدات</th><th>التفاصيل</th><th>الإشعار</th><th>التاريخ</th></tr>${D.leads.slice(-200).reverse().map(l => `<tr><td class="mono">${esc(l.id)}</td><td>${esc(l.name)}</td><td class="mono">${esc(l.phone || l.email)}</td><td>${esc(l.company)}</td><td>${esc(l.units)}</td><td>${esc([l.fleetType, l.package, l.preferredDate, l.message].filter(Boolean).join(' · '))}</td><td><span class="tag ${l.delivered ? 'ok' : 'warn'}">${l.delivered ? 'وصل' : 'محفوظ فقط'}</span></td><td>${B.fmtDate(l.createdAt)}</td></tr>`).join('') || '<tr><td colspan="8" class="empty">لا توجد طلبات</td></tr>'}</table></div></section>` : ''}`;
  $('#tk-f').onsubmit = async e => { e.preventDefault(); const f = new FormData(e.target);
    const t = { name: f.get('name'), phone: f.get('phone'), device: B.dev(f.get('d'))?.name || '', priority: f.get('priority'), subject: f.get('subject'), message: f.get('message'), status: 'open', date: new Date().toISOString(),
      userId: B.customer()?.id ?? B.state.user?.id };
    t.id = B.store.id('T');
    let sent = B.demo || B.store.remote; // the shared store notifies the team itself
    if (!sent) { try { const r = await fetch('/api/lead', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'support', ...t, message: (t.device ? `[${t.device}] ` : '') + t.message }) });
      const j = await r.json(); if (r.ok && j.id) { t.id = j.id; sent = true; } } catch {} }
    B.store.data.tickets.push(t); const saved = await B.store.save();
    if (!sent) B.toast('حُفظت التذكرة في هذا المتصفح فقط، ولم تصل لفريق الدعم', 1); else if (saved) B.toast('تم إرسال التذكرة ✅ ' + t.id);
    V.support(el); };
  $('#tk-t').addEventListener('change', async e => { const t = B.store.data.tickets.find(x => x.id === e.target.dataset.id); if (t) { t.status = e.target.value; if (await B.store.save()) B.toast('تم التحديث'); } });
};

/* ---------- Settings ---------- */
V.settings = async function (el) {
  const S = B.store.data.settings, admin = !!B.state.user?.administrator, remote = B.store.remote, old = admin && remote ? B.store.legacy() : null;
  el.innerHTML = `<div class="grid2"><section class="card"${admin ? '' : ' hidden'}><h3>إعدادات الشركة والخادم</h3><form id="st-f"><div class="fgrid">
    <label>اسم المنشأة (للفواتير)<input name="sellerName" value="${esc(S.sellerName)}"></label><label>الرقم الضريبي (15 رقم)<input name="vatNo" pattern="\\d{15}" value="${esc(S.vatNo)}"></label>
    <label>السجل التجاري<input name="crNo" value="${esc(S.crNo)}"></label><label>عنوان خادم GPS (للأجهزة)<input name="gpsHost" value="${esc(S.gpsHost)}" placeholder="gps.yourdomain.com"></label>
    <label>APN الشريحة<input name="apn" value="${esc(S.apn)}" placeholder="من مشغّل الشبكة"></label><label>ساعات العمل اليومية (للاستغلال)<input name="workHours" type="number" min="1" max="24" value="${S.workHours}"></label>
    <label>حد الجهد المنخفض (فولت)<input name="lowVoltage" type="number" step="0.1" min="5" max="30" value="${S.lowVoltage}"></label></div><button class="btn" type="submit">حفظ</button></form></section>
    <section class="card"><h3>البيانات</h3>${remote ? '<p class="muted">أوامر العمل والفحوصات والتذاكر والفواتير محفوظة على الخادم وتظهر من أي جهاز. استعادة نسخة تضيف السجلات الناقصة فقط ولا تغيّر الموجود.</p>'
      : B.demo ? '<p class="muted">وضع تجريبي: البيانات في هذا المتصفح فقط.</p>' : '<p class="tag warn">قاعدة البيانات غير مُعدّة: البيانات محفوظة في هذا المتصفح فقط وقد تضيع. راجع README.txt</p>'}
    ${old ? `<p>يوجد ${old.n} سجل قديم في هذا المتصفح لم يُنقل بعد للخادم. <button type="button" class="btn sm" id="st-mig">نقلها للخادم</button></p>` : ''}
    <div class="toolbar"><button type="button" class="btn ghost" id="st-exp">تنزيل نسخة احتياطية</button><label class="btn ghost"${admin ? '' : ' hidden'}>استعادة نسخة<input type="file" id="st-imp" accept=".json" hidden></label></div>
    <hr><h3>التطبيق على الجوال</h3><p class="muted">افتح المنصة من متصفح الجوال ← "إضافة إلى الشاشة الرئيسية" لتثبيتها كتطبيق.</p><button type="button" class="btn ghost" id="st-inst" hidden>تثبيت التطبيق</button></section></div>`;
  $('#st-f').onsubmit = async e => { e.preventDefault(); const f = new FormData(e.target), S = B.store.data.settings;
    ['sellerName', 'vatNo', 'crNo', 'gpsHost', 'apn'].forEach(k => S[k] = String(f.get(k) || '').trim());
    S.workHours = Math.min(24, Math.max(1, +f.get('workHours') || 10)); S.lowVoltage = Math.min(30, Math.max(5, +f.get('lowVoltage') || 11.5)); if (await B.store.save()) B.toast('تم الحفظ ✅'); };
  $('#st-exp').onclick = async e => { e.target.disabled = true; try { await B.store.exportJson(); } catch (x) { B.toast(x.message, 1); } e.target.disabled = false; };
  const summary = r => r ? `أُضيف ${r.added}، موجود مسبقًا ${r.skipped}${r.invalid ? '، غير صالح ' + r.invalid : ''}` : 'تمت الاستعادة ✅';
  $('#st-imp').onchange = async e => { const file = e.target.files[0]; if (!file) return;
    try { let d; try { d = JSON.parse(await file.text()); } catch { throw new Error('ملف غير صالح'); } B.toast(summary(await B.store.restore(d))); V.settings(el); } catch (err) { B.toast(err.message, 1); } };
  if (old) $('#st-mig').onclick = async e => { if (!confirm(`نقل ${old.n} سجل من هذا المتصفح إلى الخادم؟ تأكد أنها بيانات حقيقية وليست من الوضع التجريبي.`)) return;
    e.target.disabled = true;
    try { const r = await B.store.restore(old.d);
      // the old copy stays in the browser under another name, in case some records were not accepted
      if (B.store.write(B.store.LEGACY + '_moved', old.d)) B.store.write(B.store.LEGACY, null);
      B.toast(summary(r)); V.settings(el); } catch (err) { e.target.disabled = false; B.toast('لم يتم النقل: ' + err.message, 1); } };
  if (B.installPrompt) { const b = $('#st-inst'); b.hidden = false; b.onclick = () => B.installPrompt.prompt(); }
};
