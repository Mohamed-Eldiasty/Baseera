/* Platform screens for the company server APIs: companies and members, the device/SIM/vehicle registry, and live vehicles with engine readings.
   They call /api/tenants, /api/registry and /api/vehicles. In Demo Mode they use a small in-browser copy built from the demo fleet, and say so on screen. */
'use strict';
(function () {
  const esc = B.esc, $ = (s, r = document) => r.querySelector(s);
  const ROLE_AR = { super_admin: 'إدارة المنصة', legacy: 'حساب عميل (بدون شركة)', tenant_admin: 'مدير حساب الشركة', fleet_manager: 'مدير الأسطول',
    maintenance_manager: 'مدير الصيانة', dispatcher: 'منسق التشغيل', viewer: 'مشاهد فقط' };
  const ROLES = ['tenant_admin', 'fleet_manager', 'maintenance_manager', 'dispatcher', 'viewer'];
  const STATUS_TAG = { purchased: '', in_stock: '', assigned: 'warn', installed: 'warn', active: 'ok', faulty: 'bad', replaced: '', retired: '' };
  const SIGNAL_AR = { engineRpm: 'دورات المحرك', engineHours: 'ساعات المحرك', engineLoad: 'حمل المحرك', engineTorque: 'عزم المحرك', coolantTemp: 'حرارة سائل التبريد',
    oilPressure: 'ضغط الزيت', fuelRate: 'معدل استهلاك الوقود', fuelLevel: 'مستوى الوقود', fuelVolume: 'الوقود في الخزان (لتر)', fuelUsed: 'الوقود المستهلك', vehicleDistance: 'عداد المسافة',
    wheelSpeed: 'سرعة العجلات', batteryVoltage: 'جهد التغذية الخارجية (بطارية المركبة)' };
  const CONN_AR = { online: ['متصل', 'ok'], stale: ['متأخر', 'warn'], offline: ['غير متصل', 'bad'], never: ['لم يتصل أبدًا', ''] };
  const DEMO_NOTE = '<div class="card demo-note" role="note">وضع تجريبي: كل الأرقام هنا بيانات محاكاة من الأسطول التجريبي، وليست قراءات حقيقية. التعديلات تُحفظ في المتصفح فقط.</div>';

  /* ---------- server calls ---------- */
  B.srv = async function (name, { query, body } = {}) {
    if (B.demo) return demoSrv(name, query || {}, body);
    const qs = new URLSearchParams(query || {}).toString();
    const r = await fetch('/api/' + name + (qs ? '?' + qs : ''), { method: body ? 'POST' : 'GET', credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json', Accept: 'application/json' } : { Accept: 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await r.json(); } catch {}
    if (r.status === 401) { B.logout(true); throw new Error('انتهت الجلسة'); }
    if (r.status === 503 && /store-not-configured/.test(j?.error || '')) throw new Error('قاعدة البيانات غير مُعدّة على الخادم بعد (DATABASE_URL)');
    if (!r.ok) throw new Error(j?.error || j?.message || 'HTTP ' + r.status);
    return j;
  };
  // The signed-in user's company role, from the server. null when the server has no store yet.
  B.loadRole = async function () {
    try { const r = await B.srv('tenants'); B.state.role = r.role; B.state.tenant = r.tenant || null; }
    catch { B.state.role = B.isAdmin() ? 'super_admin' : null; B.state.tenant = null; }
  };
  B.canEditAssets = () => ['super_admin', 'tenant_admin', 'fleet_manager'].includes(B.state.role);

  /* ---------- demo copy of the server, built from the demo fleet ---------- */
  let demo = null;
  function demoDb() {
    if (demo) return demo;
    const D = B.demoDb, names = [...new Set(D.devices.map(d => d.attributes?.customer).filter(Boolean))];
    const tenants = names.map((n, i) => ({ id: i + 1, name: n, crNo: '', vatNo: '', status: 'active', members: [] }));
    const users = D.users.filter(u => !u.administrator).map(u => ({ id: u.id, name: u.name, email: u.email, readonly: !!u.readonly, disabled: !!u.disabled }));
    users.forEach(u => { const t = tenants.find(t => t.name === u.name); if (t) t.members.push({ userId: u.id, role: 'tenant_admin' }); });
    const sims = [], assets = [], devices = [];
    D.devices.forEach((d, i) => {
      const t = tenants.find(t => t.name === d.attributes?.customer);
      const sim = d.phone ? { id: i + 1, iccid: '899660000000000' + String(1000 + i), apn: null, holder: null, msisdn: d.phone || null, operator: d.attributes.simOperator || null, status: 'active', renewalDate: d.attributes.simRenewal || null } : null;
      if (sim) sims.push(sim);
      const a = { id: i + 1, tenantId: t?.id ?? null, kind: B.HEAVY.includes(d.category) ? 'equipment' : 'vehicle', name: d.name, plate: d.attributes?.plate || null, status: 'active' };
      assets.push(a);
      devices.push({ id: i + 1, imei: d.uniqueId, model: d.model || null, status: 'active', tenantId: a.tenantId, assetId: a.id, simId: sim?.id ?? null, traccarId: d.id });
    });
    return demo = { tenants, users, sims, assets, devices, seq: 1000 };
  }
  async function demoSrv(name, q, b) {
    await new Promise(r => setTimeout(r, 100));
    const db = demoDb();
    if (name === 'tenants') {
      if (!b) return { role: 'super_admin', tenants: db.tenants, users: db.users };
      if (b.op === 'save') { const v = b.tenant; if (!v.name) throw new Error('اسم الشركة مطلوب');
        if (v.id) Object.assign(db.tenants.find(t => t.id === +v.id), v); else db.tenants.push({ ...v, id: ++db.seq, status: v.status || 'active', members: [] }); return { ok: true }; }
      if (b.op === 'member') { db.tenants.forEach(t => { t.members = t.members.filter(m => m.userId !== b.userId); });
        if (b.tenantId) db.tenants.find(t => t.id === +b.tenantId).members.push({ userId: b.userId, role: b.role }); return { ok: true }; }
    }
    if (name === 'registry') {
      if (!b) return q.history ? { device: db.devices.find(d => d.id === +q.history), history: [] }
        : { role: 'super_admin', assets: db.assets, devices: db.devices, sims: db.sims, statuses: DEMO_STATUSES, next: DEMO_NEXT };
      if (b.op === 'saveAsset') { const v = { ...b.asset }; if (!v.name) throw new Error('اسم المركبة مطلوب');
        if (v.id) Object.assign(db.assets.find(a => a.id === +v.id), v); else db.assets.push({ ...v, id: ++db.seq, status: v.status || 'active' }); return { ok: true }; }
      if (b.op === 'move') { const d = db.devices.find(d => d.id === b.deviceId); if (!DEMO_NEXT[d.status].includes(b.to)) throw new Error('خطوة غير مسموحة');
        d.status = b.to; if (b.tenantId) d.tenantId = +b.tenantId; if (b.assetId) d.assetId = +b.assetId; if (['in_stock', 'retired'].includes(b.to)) { d.tenantId = null; d.assetId = null; } return { ok: true }; }
      if (b.op === 'import') { let added = 0; for (const r of b.rows) if (r.imei && !db.devices.some(d => d.imei === String(r.imei))) { db.devices.push({ id: ++db.seq, imei: String(r.imei), model: r.model || null, status: 'in_stock' }); added++; }
        return { ok: true, added, skipped: b.rows.length - added, simsAdded: 0, problems: [] }; }
      if (b.op === 'link') return { ok: true, linked: 0, notInTraccar: 0, notInRegistry: 0 };
      throw new Error('غير متاح في الوضع التجريبي');
    }
    if (name === 'vehicles') {
      const vehicles = B.state.all.map(d => { const p = B.pos(d.id) || {}, a = p.attributes || {}, sig = {};
        const put = (k, v, unit) => { if (v !== undefined && v !== null) sig[k] = { value: Math.round(v * 10) / 10, unit, quality: 'ok' }; };
        put('batteryVoltage', a.power, 'V'); put('fuelLevel', a.fuelLevel, '%'); put('fuelVolume', a.fuel, 'L'); put('engineHours', a.hours !== undefined ? a.hours / 3600e3 : undefined, 'h');
        return { id: d.id, name: d.name, imei: d.uniqueId, deviceModel: d.model || null, category: d.category || null, customer: d.attributes?.customer || null,
          connection: d.status === 'online' ? 'online' : d.lastUpdate ? 'offline' : 'never', lastUpdate: d.lastUpdate,
          position: p.latitude ? { latitude: p.latitude, longitude: p.longitude, speedKmh: B.kmh(p.speed), time: p.fixTime, ignition: a.ignition ?? null, signals: sig, faults: [] } : null }; });
      const summary = { total: vehicles.length, online: 0, stale: 0, offline: 0, never: 0, withEngineData: 0, withFaults: 0 };
      vehicles.forEach(v => { summary[v.connection]++; if (Object.keys(v.position?.signals || {}).length) summary.withEngineData++; });
      return { vehicles, summary };
    }
    throw new Error('غير متاح في الوضع التجريبي');
  }
  const DEMO_STATUSES = { purchased: 'تم الشراء', in_stock: 'في المخزون', assigned: 'مخصص لعميل', installed: 'مركّب', active: 'يعمل', faulty: 'معطل', replaced: 'مستبدل', retired: 'خارج الخدمة' };
  const DEMO_NEXT = { purchased: ['in_stock', 'retired'], in_stock: ['assigned', 'faulty', 'retired'], assigned: ['installed', 'in_stock', 'faulty'], installed: ['active', 'faulty', 'in_stock'],
    active: ['faulty', 'in_stock'], faulty: ['in_stock', 'retired'], replaced: ['in_stock', 'retired'], retired: [] };

  const opts = (list, sel, empty) => (empty ? `<option value="">${esc(empty)}</option>` : '') + list.map(([v, t]) => `<option value="${esc(v)}" ${String(sel ?? '') === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join('');
  const fail = (el, e) => { el.innerHTML = `<div class="card empty">تعذّر التحميل: ${esc(e.message)}</div>`; };

  /* ---------- Companies and members ---------- */
  V.companies = async function (el) {
    let r; try { r = await B.srv('tenants'); } catch (e) { return fail(el, e); }
    if (r.role !== 'super_admin') {   // a company user: their company, and its members for the company admin
      const t = r.tenant;
      el.innerHTML = !t ? '<div class="card empty">حسابك غير مرتبط بشركة. تواصل مع إدارة المنصة.</div>'
        : `<div class="card"><h3>${esc(t.name)}</h3><p>دورك: <b>${esc(ROLE_AR[r.role] || r.role)}</b> ${t.status === 'suspended' ? '<span class="tag bad">الحساب موقوف</span>' : ''}</p>
          ${t.members ? `<div class="scroll"><table><tr><th>رقم الحساب</th><th>الدور</th></tr>${t.members.map(m => `<tr><td class="mono">${m.userId}</td><td>${esc(ROLE_AR[m.role])}</td></tr>`).join('')}</table></div>
          <p class="muted">إضافة المستخدمين وتغيير أدوارهم يتم من إدارة المنصة.</p>` : ''}</div>`;
      return;
    }
    const byUser = new Map(); r.tenants.forEach(t => t.members.forEach(m => byUser.set(m.userId, { t, role: m.role })));
    el.innerHTML = `<div id="co-root">${B.demo ? DEMO_NOTE : ''}<div class="kpis small"><div class="kpi"><div class="v">${r.tenants.length}</div><div class="t">شركات</div></div>
      <div class="kpi"><div class="v">${r.users.filter(u => byUser.has(u.id)).length}</div><div class="t">مستخدمون داخل شركات</div></div>
      <div class="kpi idle"><div class="v">${r.users.filter(u => !byUser.has(u.id)).length}</div><div class="t">حسابات بدون شركة</div></div></div>
      <div class="card"><div class="toolbar"><button type="button" class="btn" id="co-new">شركة جديدة</button></div><div class="scroll"><table><tr><th>الشركة</th><th>السجل التجاري</th><th>الرقم الضريبي</th><th>الحالة</th><th>المستخدمون</th><th></th></tr>
      ${r.tenants.map(t => `<tr><td><b>${esc(t.name)}</b></td><td class="mono">${esc(t.crNo || '—')}</td><td class="mono">${esc(t.vatNo || '—')}</td>
        <td><span class="tag ${t.status === 'active' ? 'ok' : 'bad'}">${t.status === 'active' ? 'نشطة' : 'موقوفة'}</span></td><td>${t.members.length}</td>
        <td><button type="button" class="btn sm ghost" data-edit="${t.id}">تعديل</button></td></tr>`).join('') || '<tr><td colspan="6" class="empty">لا توجد شركات بعد</td></tr>'}</table></div></div>
      <div class="card"><h3>الحسابات والأدوار</h3><p class="muted">الحسابات نفسها تُنشأ في خادم التتبع. هنا تربط كل حساب بشركة واحدة ودور واحد.</p><div class="scroll"><table><tr><th>الحساب</th><th>البريد</th><th>الشركة</th><th>الدور</th><th></th></tr>
      ${r.users.map(u => { const m = byUser.get(u.id); return `<tr><td>${esc(u.name)} ${u.readonly ? '<span class="tag">مشاهدة فقط في خادم التتبع</span>' : ''} ${u.disabled ? '<span class="tag bad">معطل</span>' : ''}</td>
        <td class="mono">${esc(u.email)}</td><td>${esc(m?.t.name || '—')}</td><td>${esc(m ? ROLE_AR[m.role] : '—')}</td><td><button type="button" class="btn sm ghost" data-member="${u.id}">تعيين</button></td></tr>`; }).join('')
        || '<tr><td colspan="5" class="empty">لا توجد حسابات عملاء</td></tr>'}</table></div></div></div>`;
    const company = t => B.modal(t ? 'تعديل الشركة' : 'شركة جديدة', `<label>اسم الشركة<input name="name" required maxlength="160" value="${esc(t?.name || '')}"></label>
      <label>رقم السجل التجاري<input name="crNo" inputmode="numeric" maxlength="30" value="${esc(t?.crNo || '')}"></label><label>الرقم الضريبي<input name="vatNo" inputmode="numeric" maxlength="15" value="${esc(t?.vatNo || '')}"></label>
      <label>الحالة<select name="status">${opts([['active', 'نشطة'], ['suspended', 'موقوفة (يمنع الدخول والتعديل)']], t?.status || 'active')}</select></label>`,
      async f => { await B.srv('tenants', { body: { op: 'save', tenant: { id: t?.id, name: f.get('name'), crNo: f.get('crNo'), vatNo: f.get('vatNo'), status: f.get('status') } } }); B.toast('تم الحفظ'); V.companies(el); });
    $('#co-new').onclick = () => company(null);
    $('#co-root').addEventListener('click', e => {
      const ed = e.target.dataset.edit, mem = e.target.dataset.member;
      if (ed) company(r.tenants.find(t => t.id === +ed));
      if (mem) { const u = r.users.find(u => u.id === +mem), m = byUser.get(u.id);
        B.modal('تعيين ' + u.name, `<label>الشركة<select name="tenantId">${opts(r.tenants.map(t => [t.id, t.name]), m?.t.id, 'بدون شركة')}</select></label>
          <label>الدور<select name="role">${opts(ROLES.map(k => [k, ROLE_AR[k]]), m?.role || 'viewer')}</select></label>
          <p class="muted">حساب "مشاهدة فقط" في خادم التتبع يبقى مشاهدًا مهما كان الدور هنا.</p>`,
          async f => { const tenantId = f.get('tenantId') ? +f.get('tenantId') : null;
            await B.srv('tenants', { body: { op: 'member', userId: u.id, tenantId, role: tenantId ? f.get('role') : undefined } }); B.toast('تم الحفظ'); V.companies(el); }); }
    });
  };

  /* ---------- Registry: vehicles, devices, SIM cards ---------- */
  V.registry = async function (el, params) {
    let r; try { r = await B.srv('registry'); } catch (e) { return fail(el, e); }
    const admin = r.role === 'super_admin', tab = params.tab || 'devices', st = r.statuses || {};
    const tenants = admin ? (await B.srv('tenants').catch(() => ({ tenants: [] }))).tenants : [];
    const tName = id => tenants.find(t => t.id === id)?.name || (id ? '#' + id : '—'), aName = id => r.assets.find(a => a.id === id)?.name || '—';
    const simOf = id => r.sims.find(s => s.id === id);
    const count = {}; r.devices.forEach(d => count[d.status] = (count[d.status] || 0) + 1);
    const tabs = [['devices', 'الأجهزة'], ['assets', 'المركبات والمعدات'], ...(admin ? [['sims', 'الشرائح']] : [])];
    el.innerHTML = `${B.demo ? DEMO_NOTE : ''}<div class="kpis small">${Object.entries(st).filter(([k]) => count[k]).map(([k, t]) => `<div class="kpi"><div class="v">${count[k]}</div><div class="t">${esc(t)}</div></div>`).join('')
      || '<div class="kpi"><div class="v">0</div><div class="t">أجهزة مسجلة</div></div>'}</div>
      <div class="tabs" role="tablist">${tabs.map(([k, t]) => `<a class="tab ${k === tab ? 'on' : ''}" href="#registry?tab=${k}" role="tab" aria-selected="${k === tab}">${t}</a>`).join('')}</div><div id="reg-body"></div>`;
    const body = $('#reg-body');
    if (tab === 'assets') {
      body.innerHTML = `<div class="card">${B.canEditAssets() ? '<div class="toolbar"><button type="button" class="btn" id="as-new">مركبة أو معدة جديدة</button></div>' : ''}<div class="scroll"><table>
        <tr><th>الاسم</th><th>النوع</th><th>اللوحة</th><th>VIN</th>${admin ? '<th>الشركة</th>' : ''}<th>الأجهزة</th><th>هدف الطن/يوم</th><th>ساعات مخططة/يوم</th><th></th></tr>
        ${r.assets.map(a => `<tr><td><b>${esc(a.name)}</b> ${a.status === 'inactive' ? '<span class="tag">متوقفة</span>' : ''}</td><td>${a.kind === 'equipment' ? 'معدة' : 'مركبة'}</td>
          <td>${esc(a.plate || '—')}</td><td class="mono">${esc(a.vin || '—')}</td>${admin ? `<td>${esc(tName(a.tenantId))}</td>` : ''}
          <td>${r.devices.filter(d => d.assetId === a.id).map(d => `<span class="tag ${STATUS_TAG[d.status]}">${esc(d.imei)}</span>`).join(' ') || '—'}</td>
          <td>${B.n(a.targetTonnagePerDay, 1)}</td><td>${B.n(a.plannedHoursPerDay, 1)}</td>
          <td>${B.canEditAssets() ? `<button type="button" class="btn sm ghost" data-asset="${a.id}">تعديل</button>` : ''}</td></tr>`).join('') || `<tr><td colspan="9" class="empty">لا توجد مركبات مسجلة</td></tr>`}</table></div></div>`;
      const form = a => B.modal(a ? 'تعديل ' + a.name : 'مركبة أو معدة جديدة', `<div class="grid2"><label>الاسم<input name="name" required maxlength="120" value="${esc(a?.name || '')}"></label>
        <label>النوع<select name="kind">${opts([['vehicle', 'مركبة'], ['equipment', 'معدة']], a?.kind || 'vehicle')}</select></label>
        <label>اللوحة<input name="plate" maxlength="20" value="${esc(a?.plate || '')}"></label><label>الرقم التسلسلي (الاستمارة)<input name="sequenceNo" inputmode="numeric" maxlength="12" value="${esc(a?.sequenceNo || '')}"></label>
        <label>VIN<input name="vin" maxlength="17" class="mono" value="${esc(a?.vin || '')}"></label><label>نوع اللوحة<input name="plateType" maxlength="40" value="${esc(a?.plateType || '')}" placeholder="خاص، نقل عام، نقل خاص…"></label><label>سنة الصنع<input name="year" type="number" min="1950" max="2100" value="${esc(a?.year ?? '')}"></label>
        <label>هدف الحمولة (طن/يوم)<input name="targetTonnagePerDay" type="number" step="0.1" min="0" value="${esc(a?.targetTonnagePerDay ?? '')}"></label>
        <label>ساعات التشغيل المخططة/يوم<input name="plannedHoursPerDay" type="number" step="0.5" min="0.5" max="24" value="${esc(a?.plannedHoursPerDay ?? '')}"></label>
        ${admin ? `<label>الشركة<select name="tenantId">${opts(tenants.map(t => [t.id, t.name]), a?.tenantId, 'بدون شركة')}</select></label>` : ''}
        <label>الحالة<select name="status">${opts([['active', 'تعمل'], ['inactive', 'متوقفة']], a?.status || 'active')}</select></label></div>
        <label>ملاحظات<textarea name="notes" maxlength="1000">${esc(a?.notes || '')}</textarea></label>
        <p class="muted">هدف الحمولة والساعات المخططة تُستخدم في حساب الإنتاجية والإتاحة. اتركها فارغة إن لم تكن معروفة.</p>`,
        async f => { const asset = Object.fromEntries([...f.entries()].map(([k, v]) => [k, v === '' ? null : v])); if (a) asset.id = a.id;
          await B.srv('registry', { body: { op: 'saveAsset', asset } }); B.toast('تم الحفظ'); V.registry(el, params); });
      if ($('#as-new')) $('#as-new').onclick = () => form(null);
      body.addEventListener('click', e => { if (e.target.dataset.asset) form(r.assets.find(a => a.id === +e.target.dataset.asset)); });
      return;
    }
    if (tab === 'sims') {
      body.innerHTML = `<div class="card"><div class="scroll"><table><tr><th>ICCID</th><th>الرقم</th><th>المشغّل</th><th>APN</th><th>الجهة المالكة</th><th>التجديد</th><th>في جهاز</th></tr>
        ${r.sims.map(s => { const d = r.devices.find(d => d.simId === s.id); return `<tr><td class="mono">${esc(s.iccid)}</td><td class="mono">${esc(s.msisdn || '—')}</td><td>${esc(s.operator || '—')}</td>
          <td class="mono">${esc(s.apn || '—')}</td><td>${esc(s.holder || '—')}</td><td>${esc(s.renewalDate || '—')}</td><td class="mono">${esc(d?.imei || '—')}</td></tr>`; }).join('') || '<tr><td colspan="7" class="empty">لا توجد شرائح مسجلة. تُضاف مع استيراد الأجهزة.</td></tr>'}</table></div></div>`;
      return;
    }
    body.innerHTML = `<div class="card">${admin ? `<div class="toolbar"><label>استيراد أجهزة (Excel أو CSV)<input type="file" id="reg-file" accept=".xlsx,.xls,.csv"></label>
        <button type="button" class="btn ghost" id="reg-link">ربط بأجهزة خادم التتبع حسب IMEI</button><button type="button" class="btn ghost" id="reg-x">تصدير Excel</button></div>
        <p class="muted">أعمدة الملف: IMEI (إجباري)، Model، Serial، ICCID، MSISDN، Operator، APN، Holder. الأجهزة الجديدة تدخل "في المخزون".</p>` : ''}
      <div class="scroll"><table><tr><th>IMEI</th><th>الموديل</th><th>الحالة</th>${admin ? '<th>الشركة</th><th>الشريحة</th>' : ''}<th>المركبة</th><th>رقم خادم التتبع</th><th>الضمان حتى</th>${admin ? '<th></th>' : ''}</tr>
      ${r.devices.map(d => `<tr><td class="mono">${esc(d.imei)}</td><td>${esc(d.model || '—')}</td><td><span class="tag ${STATUS_TAG[d.status]}">${esc(st[d.status] || d.status)}</span></td>
        ${admin ? `<td>${esc(tName(d.tenantId))}</td><td class="mono">${esc(simOf(d.simId)?.iccid || '—')}</td>` : ''}<td>${esc(aName(d.assetId))}</td>
        <td>${d.traccarId ? '<span class="tag ok">مربوط</span>' : '<span class="tag">غير مربوط</span>'}</td><td>${esc(d.warrantyUntil || '—')}</td>
        ${admin ? `<td>${(r.next?.[d.status] || []).length ? `<button type="button" class="btn sm ghost" data-move="${d.id}">تغيير الحالة</button>` : ''}</td>` : ''}</tr>`).join('')
        || `<tr><td colspan="9" class="empty">لا توجد أجهزة مسجلة${admin ? '. استورد قائمة الأجهزة من ملف Excel.' : ''}</td></tr>`}</table></div></div>`;
    if (!admin) return;
    $('#reg-x').onclick = () => B.exportSheet(r.devices.map(d => ({ IMEI: d.imei, Model: d.model || '', Status: st[d.status] || d.status, Company: tName(d.tenantId), Vehicle: aName(d.assetId), ICCID: simOf(d.simId)?.iccid || '' })), 'devices-registry');
    $('#reg-link').onclick = async () => { try { const x = await B.srv('registry', { body: { op: 'link' } });
      B.toast(`تم ربط ${x.linked} جهاز.${x.notInTraccar ? ` ${x.notInTraccar} جهاز هنا غير موجود في خادم التتبع.` : ''}${x.notInRegistry ? ` ${x.notInRegistry} جهاز في خادم التتبع غير مسجل هنا.` : ''}`); V.registry(el, params); } catch (e) { B.toast(e.message, 1); } };
    $('#reg-file').onchange = async e => { const file = e.target.files[0]; if (!file) return;
      try { const raw = await B.readSheet(file), pick = (row, ...keys) => { for (const k of Object.keys(row)) if (keys.includes(k.trim().toLowerCase())) return String(row[k]).trim(); return ''; };
        const rows = raw.map(x => ({ imei: pick(x, 'imei'), model: pick(x, 'model', 'الموديل'), serial: pick(x, 'serial', 'sn'), iccid: pick(x, 'iccid'), msisdn: pick(x, 'msisdn', 'sim', 'phone'),
          operator: pick(x, 'operator', 'المشغل'), apn: pick(x, 'apn'), holder: pick(x, 'holder') })).filter(x => x.imei);
        if (!rows.length) throw new Error('لم أجد عمود IMEI في الملف');
        const x = await B.srv('registry', { body: { op: 'import', rows } });
        B.modal('نتيجة الاستيراد', `<p>أُضيف <b>${x.added}</b> جهاز، وتخطّينا <b>${x.skipped}</b> مسجلين من قبل، وأُضيفت <b>${x.simsAdded}</b> شريحة.</p>
          ${x.problems.length ? `<p>صفوف لم تُضف (${x.problems.length}):</p><div class="scroll"><table><tr><th>الصف</th><th>IMEI</th><th>السبب</th></tr>${x.problems.slice(0, 200).map(p => `<tr><td>${p.row}</td><td class="mono">${esc(p.imei)}</td><td>${esc(p.reason)}</td></tr>`).join('')}</table></div>` : ''}
          ${x.warnings?.length ? `<div class="warn-note">تنبيه: ${x.warnings.length} رقم شريحة بينتهي بـ 4 أصفار أو أكتر، وغالبًا اتقرّب في Excel قبل ما الملف يتحفظ. اتضافوا، فراجعهم على الشرائح نفسها وصححهم.</div>
            <div class="scroll"><table><tr><th>الصف</th><th>IMEI</th><th>ICCID</th></tr>${x.warnings.slice(0, 200).map(w => `<tr><td>${w.row}</td><td class="mono">${esc(w.imei)}</td><td class="mono">${esc(w.iccid)}</td></tr>`).join('')}</table></div>` : ''}`);
        V.registry(el, params); } catch (err) { B.toast(err.message, 1); } finally { e.target.value = ''; } };
    body.addEventListener('click', e => { const id = +e.target.dataset.move; if (!id) return;
      const d = r.devices.find(d => d.id === id), next = r.next[d.status];
      B.modal('تغيير حالة الجهاز ' + d.imei, `<p>الحالة الحالية: <b>${esc(st[d.status])}</b></p><label>الحالة الجديدة<select name="to" id="mv-to">${opts(next.map(k => [k, st[k]]), next[0])}</select></label>
        <label id="mv-t">الشركة<select name="tenantId">${opts(tenants.map(t => [t.id, t.name]), d.tenantId, 'اختر')}</select></label>
        <label id="mv-a">المركبة<select name="assetId">${opts(r.assets.filter(a => a.tenantId === d.tenantId).map(a => [a.id, a.name]), d.assetId, 'اختر')}</select></label>
        <label>ملاحظة<input name="note" maxlength="200"></label><p class="muted">"يعمل" يحتاج الجهاز مربوطًا بخادم التتبع. الرجوع للمخزون يفك الجهاز من الشركة والمركبة.</p>
        <label id="mv-w" class="warn-note" hidden><input type="checkbox" name="ack"> الجهاز سيخرج من ${esc(tName(d.tenantId))}، فيُؤرشف سجله في خادم التتبع: تبقى رحلاته وأحداثه عند ${esc(tName(d.tenantId))}، ويبدأ الجهاز سجلًا جديدًا بنفس الاسم لا يراه أي مستخدم حتى تربطه به. موافق</label>`,
        async f => { // Review finding 22: leaving a company archives the Traccar record, so it is never done by a slip
          if (leaving() && !f.get('ack')) { B.toast('أكّد أرشفة سجل الجهاز أولًا', 1); return true; }
          await B.srv('registry', { body: { op: 'move', deviceId: id, to: f.get('to'), tenantId: f.get('tenantId') ? +f.get('tenantId') : undefined, assetId: f.get('assetId') ? +f.get('assetId') : undefined, note: f.get('note') || undefined } });
          B.toast('تم'); V.registry(el, params); });
      // Same rule as the server: a linked device that leaves its company gets a new Traccar record
      const leaving = () => { const to = $('#mv-to').value, t = +document.querySelector('.modal [name=tenantId]').value;
        return d.tenantId != null && d.traccarId != null && (to === 'in_stock' || to === 'retired' || (to === 'assigned' && t !== d.tenantId)); };
      const sync = () => { const to = $('#mv-to').value; $('#mv-t').hidden = to !== 'assigned'; $('#mv-a').hidden = to !== 'installed'; $('#mv-w').hidden = !leaving(); };
      $('#mv-to').onchange = sync; document.querySelector('.modal [name=tenantId]').onchange = sync; sync(); });
  };

  /* ---------- Live vehicles with engine readings ---------- */
  V.vehicles = async function (el) {
    const draw = async () => {
      let r; try { r = await B.srv('vehicles'); } catch (e) { return fail(el, e); }
      const list = r.vehicles.filter(v => B.inScope(v.id)), s = r.summary || {};
      const conn = v => { const [t, k] = CONN_AR[v.connection] || [v.connection, '']; return `<span class="tag ${k}">${t}</span>`; };
      const sig = v => Object.entries(v.position?.signals || {}).map(([k, x]) => `<span class="tag ${x.quality === 'ok' ? '' : 'bad'}" title="${x.quality === 'ok' ? '' : 'خارج النطاق المعقول: راجع إعداد الجهاز'}">${esc(SIGNAL_AR[k] || k)}: ${B.n(x.value, 1)} ${esc(x.unit || '')}</span>`).join(' ');
      el.innerHTML = `${B.demo ? DEMO_NOTE : ''}${r.partial ? '<div class="card warn-note">تعذّرت قراءة المواقع من خادم التتبع الآن؛ المعروض حالة الاتصال فقط.</div>' : ''}
        <div class="kpis small"><div class="kpi move"><div class="v">${s.online ?? '—'}</div><div class="t">متصل</div></div><div class="kpi idle"><div class="v">${s.stale ?? '—'}</div><div class="t">متأخر</div></div>
        <div class="kpi off"><div class="v">${s.offline ?? '—'}</div><div class="t">غير متصل</div></div><div class="kpi"><div class="v">${s.withEngineData ?? '—'}</div><div class="t">يرسل بيانات محرك</div></div>
        <div class="kpi off"><div class="v">${s.withFaults ?? '—'}</div><div class="t">عليها أكواد أعطال</div></div></div>
        <div class="card"><p class="muted">القراءات كما أرسلها الجهاز. القراءة غير الموجودة تظهر فارغة ولا تُقدَّر. الأحمر يعني قيمة خارج النطاق المعقول.</p><div class="scroll"><table>
        <tr><th>المركبة</th><th>الاتصال</th><th>آخر رسالة</th><th>السرعة</th><th>المحرك</th><th>القراءات</th><th>أكواد الأعطال</th></tr>
        ${list.map(v => `<tr><td><b>${esc(v.name)}</b><br><small class="mono">${esc(v.imei)}</small></td><td>${conn(v)}</td><td>${B.ago(v.lastUpdate)}</td>
          <td>${v.position ? B.n(v.position.speedKmh) + ' كم/س' : '—'}</td><td>${v.position?.ignition == null ? '—' : v.position.ignition ? 'يعمل' : 'مطفأ'}</td>
          <td>${sig(v) || '<span class="muted">لا توجد</span>'}</td>
          <td>${(v.position?.faults || []).map(f => `<span class="tag warn mono">${esc(f.code || `SPN ${f.spn} FMI ${f.fmi}`)}</span>`).join(' ') || '—'}</td></tr>`).join('')
          || '<tr><td colspan="7" class="empty">لا توجد مركبات</td></tr>'}</table></div></div>`;
    };
    await draw(); V.onTick = draw;
  };
})();
