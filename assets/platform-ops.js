/* Platform screens for the operations server APIs: fleet analytics and loads (/api/analytics, loads in /api/store),
   subscriptions and support SLA (/api/accounts), regulatory readiness (/api/readiness) and the audit log (/api/audit).
   Every figure comes from the server. In Demo Mode the same screens use a copy built in the browser from the demo fleet,
   and say so on screen. */
'use strict';
(function () {
  const esc = B.esc, $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const DEMO_NOTE = '<div class="card demo-note" role="note">وضع تجريبي: كل الأرقام هنا بيانات محاكاة من الأسطول التجريبي، وليست قراءات حقيقية. التعديلات تُحفظ في المتصفح فقط.</div>';
  const fail = (el, e) => { el.innerHTML = `<div class="card empty">تعذّر التحميل: ${esc(e.message)}</div>`; };
  const pct = v => v === null || v === undefined ? '—' : B.n(v, 1) + '%';
  const kpi = (v, t, title) => `<div class="kpi"${title ? ` title="${esc(title)}"` : ''}><div class="v">${v}</div><div class="t">${t}</div></div>`;
  const tagPct = (v, warn, bad) => v === null || v === undefined ? '—' : `<span class="tag ${v < bad ? 'bad' : v < warn ? 'warn' : 'ok'}">${B.n(v, 1)}%</span>`;
  const NOTE_AR = [[/^store not configured/, 'قاعدة البيانات غير مُعدّة: لا اعتمادية ولا إنتاجية'],
    [/^utilization only for periods up to (\d+)/, 'نسبة الاستغلال تُحسب لفترات حتى $1 يومًا فقط'],
    [/^vehicle register not set up/, 'سجل المركبات غير مُعدّ على قاعدة البيانات: لا أهداف حمولة']];
  const noteAr = s => { for (const [re, t] of NOTE_AR) if (re.test(s)) return s.replace(re, t).replace(/\s*\(.*$/, ''); return s; };
  const REASON_AR = { 'no tonnage target for this vehicle': 'لا يوجد هدف حمولة لهذه المركبة', 'engine hours not reported': 'الجهاز لا يرسل ساعات المحرك', 'no report': 'لا يوجد تقرير من خادم التتبع',
    'no load records in the period': 'لا توجد حمولات مسجلة في الفترة' };
  const reasonAr = r => REASON_AR[r] || (/^tonnage missing on (\d+)/.test(r || '') ? r.replace(/^tonnage missing on (\d+).*/, '$1 حمولة بدون وزن') : /^downtime hours missing on (\d+)/.test(r || '') ? r.replace(/^downtime hours missing on (\d+).*/, '$1 أمر عمل بدون ساعات توقف') : r || '');
  const MISSING = (title) => `<span class="tag warn"${title ? ` title="${esc(title)}"` : ''}>ناقص بيانات</span>`;
  const role = () => B.state.role || (B.isAdmin() ? 'super_admin' : 'legacy');
  const canLoads = () => ['super_admin', 'legacy', 'tenant_admin', 'fleet_manager', 'maintenance_manager', 'dispatcher'].includes(role());

  /* ---------- Demo Mode: the same answers, built in the browser from the demo fleet ---------- */
  const base = B.srv;
  B.srv = function (name, o = {}) { return B.demo && DEMO[name] ? DEMO[name](o.query || {}, o.body) : base(name, o); };
  const r1 = v => Math.round(v * 10) / 10, known = v => v !== null && v !== undefined && v !== '' && Number.isFinite(+v);
  // Demo loads: a few weighbridge tickets per vehicle, made once per visit and kept in the browser tab
  const demoLoads = () => B.demoLoads ??= B.state.devices.flatMap((d, i) => i % 4 === 3 ? [] : Array.from({ length: 12 }, (_, k) => ({ id: `LD-D${d.id}-${k}`, deviceId: d.id,
    date: new Date(Date.now() - (k * 2.5 + i % 3) * 864e5).toISOString().slice(0, 10), tonnage: 18 + ((i * 7 + k * 3) % 9), trips: 1 + (k % 2), source: k % 3 ? 'weighbridge' : 'manual', ticketNo: k % 3 ? 'T-' + (1000 + i * 20 + k) : '', material: 'بحص', notes: '' })));
  const DEMO = {
    // The same definitions as api/_analytics.js: a work order with no hours makes availability unknown, never 0 hours
    async analytics(q) {
      const from = new Date(q.from), to = new Date(q.to), days = (to - from) / 864e5, D = B.store.data;
      const inP = t => { const x = new Date(t); return x >= from && x < to; };
      const vehicles = B.state.devices.map((d, i) => {
        const w = D.workOrders.filter(x => x.deviceId === d.id && inP(x.opened)), fails = w.filter(x => x.type === 'BD' || x.type === 'CM');
        const hours = list => list.reduce((s, x) => s + (known(x.downtimeH) ? +x.downtimeH : 0), 0), basisH = days * 24;
        const missingHours = w.filter(x => !known(x.downtimeH)).length, failuresWithoutHours = fails.filter(x => !known(x.downtimeH)).length;
        const repair = hours(fails), planned = hours(w.filter(x => x.type === 'PM' || x.type === 'INS'));
        const up = missingHours ? null : basisH - Math.min(basisH, repair + planned), l = demoLoads().filter(x => x.deviceId === d.id && inP(x.date + 'T12:00:00'));
        const tonnage = l.reduce((s, x) => s + (+x.tonnage || 0), 0), target = i % 5 === 4 ? null : 40 * days, engineH = r1(days * (6 + (i % 5)));
        return { deviceId: d.id, name: d.name, basisHours: basisH,
          reliability: { workOrders: w.length, failures: fails.length, repairDownH: r1(repair), plannedDownH: r1(planned), missingHours, failuresWithoutHours,
            availability: up === null ? null : r1(up / basisH * 100), mtbfH: fails.length && up !== null ? r1(up / fails.length) : null,
            mttrH: fails.length && !failuresWithoutHours ? r1(repair / fails.length) : null, cost: w.reduce((s, x) => s + (known(x.cost) ? +x.cost : 0), 0),
            missingCost: w.filter(x => !known(x.cost)).length, openWorkOrders: w.filter(x => x.status !== 'closed').length, upH: up },
          utilization: { engineHours: engineH, distanceKm: r1(engineH * 38), utilization: r1(engineH / basisH * 100), fuelL: null, reason: null },
          productivity: { loads: l.length, loadsWithoutTonnage: 0, tonnage: l.length ? r1(tonnage) : null, trips: l.reduce((s, x) => s + (+x.trips || 0), 0),
            targetTonnage: target === null ? null : r1(target), percent: target && l.length ? r1(tonnage / target * 100) : null,
            reason: !target ? 'no tonnage target for this vehicle' : !l.length ? 'no load records in the period' : null },
          engine: { overheating: false, faults: [], engineHours: null, coolantTemp: null } };
      });
      const sum = (f, list = vehicles) => list.reduce((s, r) => s + (f(r) || 0), 0), withH = vehicles.filter(r => r.reliability.upH !== null);
      const up = sum(r => r.reliability.upH, withH), basis = sum(r => r.basisHours, withH), failsKnown = sum(r => r.reliability.failures, withH);
      const mttrRows = vehicles.filter(r => !r.reliability.failuresWithoutHours), mttrFails = sum(r => r.reliability.failures, mttrRows);
      const withT = vehicles.filter(r => r.productivity.percent !== null);
      vehicles.forEach(r => delete r.reliability.upH);
      return { period: { from: from.toISOString(), to: to.toISOString(), days: r1(days) }, partial: false, notes: [], vehicles,
        fleet: { vehicles: vehicles.length, availability: basis ? r1(up / basis * 100) : null, vehiclesWithDowntimeHours: withH.length,
          failures: sum(r => r.reliability.failures), failuresWithoutHours: sum(r => r.reliability.failuresWithoutHours),
          mtbfH: failsKnown ? r1(up / failsKnown) : null, mttrH: mttrFails ? r1(sum(r => r.reliability.repairDownH, mttrRows) / mttrFails) : null,
          maintenanceCost: sum(r => r.reliability.cost), workOrdersWithoutCost: sum(r => r.reliability.missingCost),
          utilization: r1(sum(r => r.utilization.engineHours) / sum(r => r.basisHours) * 100), vehiclesWithEngineHours: vehicles.length,
          tonnage: r1(sum(r => r.productivity.tonnage)), productivity: withT.length ? r1(sum(r => r.productivity.tonnage, withT) / sum(r => r.productivity.targetTonnage, withT) * 100) : null,
          vehiclesWithTarget: withT.length, overheating: 0, withFaults: 0 } };
    },
    async accounts(q, b) {
      if (b) throw new Error('غير متاح في الوضع التجريبي');
      const names = [...new Set(B.state.all.map(d => d.attributes?.customer).filter(Boolean))];
      const companies = names.map((name, i) => { const n = B.state.all.filter(d => d.attributes?.customer === name).length, unit = 99;
        return { id: i + 1, name, status: 'active', members: 2, admins: 1, crNo: '', vatNo: '',
          subscription: { status: i % 3 === 2 ? 'trial' : 'active', cycle: i % 2 ? 'yearly' : 'monthly', unitPrice: unit, startDate: '2026-01-01' },
          vehicles: n, billableVehicles: n, vehicleLimit: null, overLimit: false, mrr: i % 3 === 2 ? 0 : n * unit,
          onboarding: { steps: { company: false, admin: true, subscription: true, vehicles: true, devices: true, reporting: true }, done: 5, total: 6, complete: false },
          invoices: { unpaid: i % 2, unpaidTotal: i % 2 ? n * unit * 1.15 : 0, oldestUnpaidMonth: i % 2 ? '2026-11' : null },
          support: { open: i % 2, tickets: [], responseMet: 100 - i * 5, resolveMet: 95 - i * 5, breachedOpen: 0 } }; });
      const mrr = companies.reduce((s, c) => s + c.mrr, 0);
      return { companies, sla: { urgent: { responseH: 2, resolveH: 24 }, high: { responseH: 4, resolveH: 48 }, normal: { responseH: 8, resolveH: 72 } }, traccarChecked: true,
        totals: { companies: companies.length, active: companies.length, trials: companies.filter(c => c.subscription.status === 'trial').length, mrr, arr: mrr * 12,
          billableVehicles: companies.reduce((s, c) => s + c.billableVehicles, 0), unpaidTotal: companies.reduce((s, c) => s + c.invoices.unpaidTotal, 0),
          onboardingIncomplete: companies.length, slaBreachedOpen: 0 } };
    },
    async readiness() {
      const names = [...new Set(B.state.all.map(d => d.attributes?.customer).filter(Boolean))];
      const companies = names.map((name, i) => { const vehicles = B.state.all.filter(d => d.attributes?.customer === name).map((d, j) => {
        const checks = { plate: 'ok', sequenceNo: j % 3 ? 'ok' : 'missing', vin: j % 4 ? 'ok' : 'invalid', device: 'ok', linked: 'ok', reporting: d.status === 'online' ? 'ok' : 'missing' };
        const missing = Object.keys(checks).filter(k => checks[k] !== 'ok'); return { id: d.id, name: d.name, plate: '', checks, ready: !missing.length, missing }; });
        return { id: i + 1, name, checks: { crNo: 'missing', vatNo: 'missing' }, companyReady: false, vehicles, ready: vehicles.filter(v => v.ready).length, total: vehicles.length }; });
      return { integration: { status: 'not built' }, traccarChecked: true, companies,
        totals: { vehicles: companies.reduce((s, c) => s + c.total, 0), ready: companies.reduce((s, c) => s + c.ready, 0) } };
    },
    async audit() {
      return { entries: B.store.data.workOrders.slice(-15).reverse().map((w, i) => ({ seq: 100 - i, at: w.opened, actor: 1, action: 'create', collection: 'workOrders', recordId: w.id, before: null, after: w })) };
    },
  };

  /* ---------- Analytics and loads ---------- */
  // A date as the user's own calendar shows it, never UTC: in Riyadh, UTC is still yesterday until 3 AM (review finding 33)
  const day = d => { const x = new Date(d), p = n => String(n).padStart(2, '0'); return x.getFullYear() + '-' + p(x.getMonth() + 1) + '-' + p(x.getDate()); };
  // from and to are the first and last days the user picked, both counted; end is the day after the last one (review finding 33).
  // With no dates: the last 30 days, today included.
  function range(params) {
    const to = params.to ? new Date(params.to + 'T00:00:00') : new Date(); to.setHours(0, 0, 0, 0);
    const from = params.from ? new Date(params.from + 'T00:00:00') : new Date(to.getFullYear(), to.getMonth(), to.getDate() - 29);
    const end = new Date(to.getFullYear(), to.getMonth(), to.getDate() + 1);
    return { from: day(from), to: day(to), end: day(end) };
  }
  // The reliability table on its own, also used in the maintenance screen
  V.reliabilityPanel = async function (box, days = 30) {
    box.innerHTML = '<div class="empty">جارِ الحساب على الخادم…</div>';
    try {
      const to = new Date(); to.setHours(24, 0, 0, 0); const from = new Date(to - days * 864e5);
      const r = await B.srv('analytics', { query: { from: from.toISOString(), to: to.toISOString() } });
      box.innerHTML = relHtml(r);
    } catch (e) { fail(box, e); }
  };
  const notesHtml = r => (r.partial ? '<div class="card warn-note">تعذّرت قراءة بعض بيانات خادم التتبع الآن، فبعض الأرقام ناقصة.</div>' : '')
    + (r.notes?.length ? `<div class="card warn-note">${r.notes.map(n => esc(noteAr(n))).join('<br>')}</div>` : '');
  function relHtml(r) {
    const f = r.fleet, rows = r.vehicles.slice().sort((a, b) => (a.reliability.availability ?? -1) - (b.reliability.availability ?? -1));
    const partOf = n => n < f.vehicles ? ` · من ${n} من ${f.vehicles} مركبة` : '';
    const noH = f.failuresWithoutHours ? ` · ${f.failuresWithoutHours} من غير ساعات` : '', noCost = f.workOrdersWithoutCost ? ` · ${f.workOrdersWithoutCost} أمر بدون تكلفة` : '';
    const cell = (v, x, fmt, why) => v === null || v === undefined ? (why ? MISSING(why) : '—') : fmt(v);
    return `${B.demo ? DEMO_NOTE : ''}${notesHtml(r)}<div class="kpis small">${kpi(pct(f.availability), 'الإتاحة للأسطول' + partOf(f.vehiclesWithDowntimeHours ?? f.vehicles))}${kpi(f.failures, 'الأعطال' + noH)}
      ${kpi(f.mtbfH === null ? '—' : B.n(f.mtbfH), 'MTBF (ساعة)')}${kpi(f.mttrH === null ? '—' : B.n(f.mttrH, 1), 'MTTR (ساعة)')}${kpi(B.n(f.maintenanceCost), 'تكلفة الصيانة (ر.س)' + noCost)}</div>
      <div class="card"><p class="muted">من أوامر العمل المفتوحة في الفترة (${B.n(r.period.days)} يوم). الإتاحة = (ساعات الفترة − التوقف) ÷ ساعات الفترة، وساعات الفترة هي ساعات التشغيل المخططة للمركبة إن وُجدت، وإلا 24 ساعة. MTBF = ساعات الإتاحة ÷ الأعطال، MTTR = توقف الإصلاح ÷ الأعطال. العطل = أمر عمل "عطل" أو "تصحيحية". أمر العمل اللي ساعات توقفه فاضية بيخلي الإتاحة وMTBF «ناقص بيانات»، ولا يُحسب صفرًا. إجمالي الأسطول من المركبات المعروف رقمها فقط.</p>
      <div class="scroll"><table><tr><th>المركبة</th><th>الأعطال</th><th>توقف الإصلاح (س)</th><th>توقف مخطط (س)</th><th>الإتاحة</th><th>MTBF</th><th>MTTR</th><th>أوامر مفتوحة</th><th>التكلفة</th></tr>
      ${rows.map(v => { const x = v.reliability, noHours = x.missingHours ? `${x.missingHours} أمر عمل بدون ساعات توقف` : '';
        return `<tr><td>${esc(v.name)}</td><td>${x.failures}${x.failuresWithoutHours ? ` <small class="muted">(${x.failuresWithoutHours} من غير ساعات)</small>` : ''}</td><td>${B.n(x.repairDownH, 1)}</td><td>${B.n(x.plannedDownH, 1)}</td>
        <td>${x.availability === null && noHours ? MISSING(noHours) : tagPct(x.availability, 95, 90)}</td><td>${cell(x.mtbfH, x, B.n, x.failures && noHours)}</td>
        <td>${cell(x.mttrH, x, v => B.n(v, 1), x.failuresWithoutHours ? `${x.failuresWithoutHours} عطل بدون ساعات` : '')}</td><td>${x.openWorkOrders}</td>
        <td>${B.n(x.cost)}${x.missingCost ? ` <small class="muted">(${x.missingCost} بدون تكلفة)</small>` : ''}</td></tr>`; }).join('') || '<tr><td colspan="9" class="empty">لا توجد مركبات</td></tr>'}</table></div></div>`;
  }

  V.analytics = async function (el, params) {
    const p = range(params), tab = params.tab || 'sum';
    el.innerHTML = `${B.demo ? DEMO_NOTE : ''}<div class="card toolbar"><label>من <input type="date" id="an-f" value="${p.from}"></label><label>إلى <input type="date" id="an-t" value="${p.to}"></label>
      <button type="button" class="btn" id="an-go">عرض</button><span class="grow"></span><button type="button" class="btn ghost" id="an-x" disabled>تصدير Excel</button></div>
      <div class="tabs" role="tablist">${[['sum', 'الأداء والإنتاجية'], ['rel', 'الاعتمادية'], ['loads', 'الحمولات']].map(([k, t]) => `<button type="button" role="tab" class="tab ${k === tab ? 'on' : ''}" data-t="${k}">${t}</button>`).join('')}</div>
      <div id="an-o"><div class="empty">جارِ الحساب على الخادم…</div></div>`;
    $$('.tab', el).forEach(b => b.onclick = () => { location.hash = `analytics?tab=${b.dataset.t}&from=${$('#an-f').value}&to=${$('#an-t').value}`; });
    $('#an-go').onclick = () => { location.hash = `analytics?tab=${tab}&from=${$('#an-f').value}&to=${$('#an-t').value}`; };
    const out = $('#an-o');
    if (tab === 'loads') return loadsTab(out, p);
    let r;
    try { r = await B.srv('analytics', { query: { from: new Date(p.from + 'T00:00:00').toISOString(), to: new Date(p.end + 'T00:00:00').toISOString() } }); }
    catch (e) { return fail(out, e); }
    if (tab === 'rel') { out.innerHTML = relHtml(r).replace(DEMO_NOTE, ''); }
    else {
      const f = r.fleet;
      out.innerHTML = `${notesHtml(r)}<div class="kpis small">${kpi(pct(f.productivity), 'الإنتاجية' + (f.vehiclesWithTarget < f.vehicles ? ` · من ${f.vehiclesWithTarget} من ${f.vehicles} مركبة` : ''), 'الحمولة الفعلية ÷ الحمولة المستهدفة، من المركبات اللي ليها هدف وحمولات مسجلة فقط')}${kpi(B.n(f.tonnage, 1), 'الحمولة (طن)')}
        ${kpi(pct(f.utilization), 'نسبة الاستغلال')}${kpi(pct(f.availability), 'الإتاحة')}${kpi(f.overheating, 'حرارة محرك مرتفعة')}${kpi(f.withFaults, 'مركبات بها أكواد أعطال')}</div>
        <div class="card"><p class="muted">الإنتاجية = الحمولة الفعلية ÷ الحمولة المستهدفة × 100، والهدف = هدف المركبة اليومي × أيام الفترة (${f.vehiclesWithTarget} من ${f.vehicles} مركبة لها هدف). الحمولة من سجلات الحمولات (ميزان أو إدخال يدوي)، وليست من GPS. نسبة الاستغلال = ساعات المحرك من خادم التتبع ÷ ساعات الفترة (${f.vehiclesWithEngineHours} مركبة ترسل ساعات المحرك).</p>
        <div class="scroll"><table id="an-table"><tr><th>المركبة</th><th>الحمولة (طن)</th><th>الرحلات</th><th>الهدف (طن)</th><th>الإنتاجية</th><th>ساعات المحرك</th><th>المسافة (كم)</th><th>الاستغلال</th><th>الوقود (لتر)</th><th>المحرك</th></tr>
        ${r.vehicles.map(v => { const pr = v.productivity, u = v.utilization, e = v.engine;
          return `<tr><td>${esc(v.name)}</td><td>${pr.tonnage === null ? '—' : B.n(pr.tonnage, 1)}</td><td>${pr.trips}</td><td>${pr.targetTonnage === null ? '—' : B.n(pr.targetTonnage, 1)}</td>
          <td>${pr.percent === null ? (pr.reason === 'no load records in the period' || /^tonnage missing/.test(pr.reason || '') ? MISSING(reasonAr(pr.reason)) : `<span class="muted" title="${esc(reasonAr(pr.reason))}">—</span>`) : tagPct(pr.percent, 90, 70)}</td>
          <td>${u.engineHours === null ? `<span class="muted" title="${esc(reasonAr(u.reason))}">—</span>` : B.n(u.engineHours, 1)}</td><td>${B.n(u.distanceKm)}</td><td>${pct(u.utilization)}</td>
          <td>${u.fuelL === null ? '—' : B.n(u.fuelL)}</td><td>${e.overheating ? '<span class="tag bad">حرارة مرتفعة</span>' : ''}${e.faults.length ? `<span class="tag warn">${e.faults.length} كود عطل</span>` : ''}</td></tr>`; }).join('') || '<tr><td colspan="10" class="empty">لا توجد مركبات</td></tr>'}</table></div>
        <p class="muted">الوقود من انخفاض مستوى الخزان في خادم التتبع، فالتعبئة أثناء الفترة تجعله غير دقيق.</p></div>`;
    }
    $('#an-x').disabled = false;
    $('#an-x').onclick = () => B.exportSheet(r.vehicles.map(v => ({ 'المركبة': v.name, 'الحمولة (طن)': v.productivity.tonnage, 'الرحلات': v.productivity.trips, 'الهدف (طن)': v.productivity.targetTonnage,
      'الإنتاجية %': v.productivity.percent, 'ساعات المحرك': v.utilization.engineHours, 'المسافة (كم)': v.utilization.distanceKm, 'الاستغلال %': v.utilization.utilization,
      'الأعطال': v.reliability.failures, 'الإتاحة %': v.reliability.availability, 'MTBF': v.reliability.mtbfH, 'MTTR': v.reliability.mttrH, 'تكلفة الصيانة': v.reliability.cost })), `trackstations-analytics-${p.from}`);
  };

  // Loads are many, so the screen reads the period's pages from the server (newest first) and saves one at a time.
  const periodLoads = B.periodLoads = async function (p) {
    if (!p.end) p = range(p);  // the last picked day counts in full (review finding 33)
    if (B.demo || !B.store.remote) return { list: (B.demo ? demoLoads() : []).filter(l => l.date >= p.from && l.date < p.end), cut: false };
    const list = []; let at = null;
    for (let i = 0; i < 40; i++) {
      const pg = await B.store.request(null, '?c=loads' + (at ? '&before=' + encodeURIComponent(at) : ''));
      list.push(...pg.records.filter(l => l.date >= p.from && l.date < p.end));
      if (!pg.more || !pg.next || pg.records.some(l => l.date < p.from)) return { list, cut: false };
      at = pg.next;
    }
    return { list, cut: true };
  };
  async function loadsTab(out, p) {
    const SRC = { manual: 'إدخال يدوي', weighbridge: 'تذكرة ميزان', import: 'استيراد' };
    out.innerHTML = '<div class="empty">جارِ تحميل الحمولات…</div>';
    let got; try { got = await periodLoads(p); } catch (e) { return fail(out, e); }
    const list = got.list.slice().sort((a, b) => b.date.localeCompare(a.date) || String(b.id).localeCompare(String(a.id)));
    const total = list.reduce((s, l) => s + (known(l.tonnage) ? +l.tonnage : 0), 0), noT = list.filter(l => !known(l.tonnage)).length;
    const canSave = canLoads() && (B.demo || B.store.remote);
    out.innerHTML = `<div class="grid2">${canSave ? `<section class="card"><h3>تسجيل حمولة</h3><form id="ld-f"><div class="fgrid"><label>المركبة<select name="d" required>${B.devOptions()}</select></label>
      <label>التاريخ<input type="date" name="date" required value="${day(new Date())}"></label><label>الحمولة (طن)<input type="number" name="t" min="0" max="10000" step="0.01" required></label>
      <label>عدد الرحلات<input type="number" name="trips" min="0" max="1000" value="1"></label><label>المصدر<select name="src">${Object.entries(SRC).filter(([k]) => k !== 'import').map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select></label>
      <label>رقم التذكرة<input name="no" maxlength="40"></label></div><label>المادة<input name="m" maxlength="80" placeholder="مثال: بحص، رمل"></label><label>ملاحظات<textarea name="n" rows="2" maxlength="500"></textarea></label>
      <button class="btn" type="submit">حفظ الحمولة</button></form><p class="muted">الحمولة تُدخل من تذكرة الميزان أو يدويًا، ولا تُستنتج من GPS.${B.demo ? ' في الوضع التجريبي تبقى في هذه الصفحة فقط.' : ''}</p></section>`
      : `<section class="card"><h3>تسجيل حمولة</h3><p class="muted">${canLoads() ? 'تسجيل الحمولات يحتاج قاعدة بيانات على الخادم.' : 'تسجيل الحمولات لمدير الأسطول والمشرف.'}</p></section>`}
      <section class="card"><h3>الحمولات في الفترة: ${B.n(total, 1)} طن${noT ? ` <small class="muted">(${noT} بدون وزن)</small>` : ''}</h3>${got.cut ? '<div class="warn-note">الفترة فيها حمولات كتير، والمعروض أحدثها فقط. اختصر الفترة لرؤية الباقي.</div>' : ''}
      <div class="scroll"><table><tr><th>التاريخ</th><th>المركبة</th><th>الحمولة</th><th>الرحلات</th><th>المادة</th><th>المصدر</th><th>التذكرة</th></tr>
      ${list.slice(0, 500).map(l => `<tr><td>${esc(l.date)}</td><td>${esc(B.dev(l.deviceId)?.name || '#' + l.deviceId)}</td><td>${known(l.tonnage) ? B.n(l.tonnage, 2) : MISSING()}</td><td>${l.trips ?? ''}</td><td>${esc(l.material || '')}</td><td>${SRC[l.source] || esc(l.source || '')}</td><td class="mono">${esc(l.ticketNo || '')}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">لا توجد حمولات في الفترة</td></tr>'}</table></div>
      ${list.length > 500 ? `<p class="muted">أول 500 من ${list.length}. الإجمالي يشمل الكل.</p>` : ''}</section></div>`;
    const f = $('#ld-f'); if (!f) return;
    f.onsubmit = async e => { e.preventDefault(); const v = new FormData(f), btn = f.querySelector('button[type=submit]');
      const r = { id: B.store.id('LD'), deviceId: +v.get('d'), date: v.get('date'), tonnage: +v.get('t'), trips: +v.get('trips') || 0, source: v.get('src'),
        ticketNo: v.get('no') || '', material: v.get('m') || '', notes: v.get('n') || '' };
      btn.disabled = true;
      try {
        if (B.demo) demoLoads().push(r);
        else await B.store.request({ op: 'put', changes: [{ c: 'loads', r }] });
        B.toast('تم حفظ الحمولة ✅'); loadsTab(out, p);
      } catch (err) { btn.disabled = false; B.toast('تعذّر الحفظ: ' + err.message, 1); } };
  }

  /* ---------- Subscriptions and support SLA ---------- */
  const SUB_AR = { trial: ['تجريبي', 'warn'], active: ['فعّال', 'ok'], past_due: ['متأخر السداد', 'bad'], suspended: ['موقوف', 'bad'], cancelled: ['ملغى', ''] };
  const CYCLE_AR = { monthly: 'شهري', quarterly: 'ربع سنوي', yearly: 'سنوي' }; // the same keys as CYCLES in api/_commercial.js (review finding 32)
  const STEP_AR = { company: 'السجل التجاري والرقم الضريبي', admin: 'مدير حساب للشركة', subscription: 'اشتراك فعّال', vehicles: 'مركبات مسجلة', devices: 'جهاز مركّب', reporting: 'جهاز يرسل خلال 24 ساعة' };
  const ZATCA_NOTE = '<p class="muted">الفواتير هنا فواتير ضريبية مرقّمة من المنصة، وليست فواتير إلكترونية مربوطة بمنصة فاتورة (ZATCA).</p>';
  V.accounts = async function (el) {
    let r; try { r = await B.srv('accounts'); } catch (e) { return fail(el, e); }
    const admin = B.isAdmin(), t = r.totals;
    const sub = s => s ? `<span class="tag ${SUB_AR[s.status]?.[1] || ''}">${SUB_AR[s.status]?.[0] || esc(s.status)}</span> ${CYCLE_AR[s.cycle] || ''}` : '<span class="tag bad">بدون اشتراك</span>';
    el.innerHTML = `${B.demo ? DEMO_NOTE : ''}${t ? `<div class="kpis small">${kpi(t.companies, 'شركات')}${kpi(t.trials, 'تجريبي')}${kpi(B.n(t.mrr), 'الإيراد الشهري المتكرر (ر.س)')}${kpi(B.n(t.arr), 'السنوي (ر.س)')}
      ${kpi(t.billableVehicles, 'مركبات تُحتسب')}${kpi(B.n(t.unpaidTotal), 'غير مسدد (ر.س)')}${kpi(t.onboardingIncomplete, 'تجهيز غير مكتمل')}${kpi(t.slaBreachedOpen, 'تذاكر متجاوزة للمدة')}</div>` : ''}
      ${r.traccarChecked ? '' : '<div class="card warn-note">تعذّرت قراءة خادم التتبع، فخطوة "جهاز يرسل" غير معروفة الآن.</div>'}
      <div class="card"><h3>${admin ? 'الشركات والاشتراكات' : 'اشتراك شركتك'}</h3><div class="scroll"><table><tr><th>الشركة</th><th>الاشتراك</th><th>سعر المركبة</th><th>المركبات</th><th>الإيراد الشهري</th><th>التجهيز</th><th>غير مسدد</th><th>الرد في الوقت</th><th>الحل في الوقت</th></tr>
      ${r.companies.map(c => `<tr${admin ? ` class="click" data-id="${c.id}"` : ''}><td>${esc(c.name)}${c.status === 'suspended' ? ' <span class="tag bad">موقوفة</span>' : ''}</td><td>${sub(c.subscription)}${c.trialEnded ? ' <span class="tag bad">انتهت التجربة</span>' : ''}</td>
        <td>${c.subscription?.unitPrice == null ? '—' : B.n(c.subscription.unitPrice, 2)}</td><td>${c.billableVehicles}${c.vehicleLimit != null ? ' / ' + c.vehicleLimit : ''}${c.overLimit ? ' <span class="tag bad">فوق الحد</span>' : ''}</td>
        <td>${B.n(c.mrr, 2)}</td><td><span class="tag ${c.onboarding.complete ? 'ok' : 'warn'}" title="${esc(Object.entries(c.onboarding.steps).filter(([, v]) => v !== true).map(([k, v]) => STEP_AR[k] + (v === null ? ' (غير معروف)' : '')).join('، '))}">${c.onboarding.done}/${c.onboarding.total}</span></td>
        <td>${c.invoices.unpaid ? `${B.n(c.invoices.unpaidTotal, 2)} (${c.invoices.unpaid})` : '—'}</td><td>${pct(c.support.responseMet)}</td><td>${pct(c.support.resolveMet)}${c.support.breachedOpen ? ` <span class="tag bad">${c.support.breachedOpen} متجاوزة</span>` : ''}</td></tr>`).join('') || '<tr><td colspan="9" class="empty">لا توجد شركات</td></tr>'}</table></div>
      ${admin ? '<p class="muted">اضغط على شركة لتعديل اشتراكها. التجربة لا تُفوتر أبدًا.</p>' : ''}${ZATCA_NOTE}</div>
      <div class="grid2"><section class="card"><h3>أهداف مستوى الخدمة للدعم</h3><table><tr><th>الأولوية</th><th>الرد خلال (س)</th><th>الحل خلال (س)</th></tr>
        ${[['urgent', 'عاجلة'], ['high', 'عالية'], ['normal', 'عادية']].map(([k, n]) => `<tr><td>${n}</td><td>${r.sla[k]?.responseH ?? '—'}</td><td>${r.sla[k]?.resolveH ?? '—'}</td></tr>`).join('')}</table>
        ${admin && !B.demo ? '<button type="button" class="btn ghost sm" id="sla-e">تعديل الأهداف</button>' : ''}<p class="muted">النسب تحسب التذاكر المنتهية فقط، والتذاكر المفتوحة بعد موعدها تُعد متجاوزة.</p></section>
      ${admin && !B.demo ? `<section class="card"><h3>إصدار فواتير الاشتراكات</h3><label>الشهر<input type="month" id="bill-m" value="${day(new Date()).slice(0, 7)}"></label>
        <div class="toolbar"><button type="button" class="btn ghost" id="bill-p">معاينة</button><button type="button" class="btn" id="bill-i" disabled>إصدار الفواتير</button></div><div id="bill-o"></div>${ZATCA_NOTE}</section>` : ''}</div>`;
    if (!admin || B.demo) return;
    el.querySelector('table').addEventListener('click', e => { const tr = e.target.closest('tr[data-id]'); if (tr) subForm(r.companies.find(c => c.id === +tr.dataset.id), el); });
    $('#sla-e').onclick = () => B.modal('أهداف مستوى الخدمة', ['urgent', 'high', 'normal'].map(k => `<div class="fgrid"><label>${{ urgent: 'عاجلة', high: 'عالية', normal: 'عادية' }[k]}: الرد (س)<input type="number" min="1" max="720" name="${k}-r" value="${r.sla[k].responseH}" required></label>
      <label>الحل (س)<input type="number" min="1" max="2160" name="${k}-s" value="${r.sla[k].resolveH}" required></label></div>`).join(''), async f => {
      await B.srv('accounts', { body: { op: 'saveSla', sla: Object.fromEntries(['urgent', 'high', 'normal'].map(k => [k, { responseH: +f.get(k + '-r'), resolveH: +f.get(k + '-s') }])) } });
      B.toast('تم الحفظ ✅'); V.accounts(el); });
    let preview = null;
    $('#bill-p').onclick = async () => { const o = $('#bill-o'); o.textContent = 'جارِ الحساب…';
      try { preview = await B.srv('accounts', { body: { op: 'billPreview', month: $('#bill-m').value } }); }
      catch (e) { o.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
      const lines = preview.lines || [];
      o.innerHTML = `<div class="scroll"><table><tr><th>الشركة</th><th>المبلغ</th><th>ملاحظة</th></tr>${lines.map(l => `<tr><td>${esc(l.name || '')}</td><td>${l.skip ? '—' : B.n(l.invoice?.total ?? l.total, 2)}</td><td>${esc(l.skip || '')}</td></tr>`).join('') || '<tr><td colspan="3" class="empty">لا شيء للإصدار</td></tr>'}</table></div>`;
      $('#bill-i').disabled = !lines.some(l => !l.skip); };
    $('#bill-i').onclick = async () => { const n = (preview?.lines || []).filter(l => !l.skip).length;
      if (!n || !confirm(`إصدار ${n} فاتورة لشهر ${$('#bill-m').value}؟ لا يمكن تعديل الفاتورة بعد إصدارها.`)) return;
      try { const x = await B.srv('accounts', { body: { op: 'billIssue', month: $('#bill-m').value } }); B.toast(`تم إصدار ${x.issued?.length ?? n} فاتورة ✅`); await B.store.pull(true).catch(() => {}); V.accounts(el); }
      catch (e) { B.toast(e.message, 1); } };
  };
  function subForm(c, el) {
    const s = c.subscription || {};
    B.modal('اشتراك ' + c.name, `<div class="fgrid"><label>الحالة<select name="status">${Object.entries(SUB_AR).map(([k, [t]]) => `<option value="${k}" ${s.status === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label>الدورة<select name="cycle">${Object.entries(CYCLE_AR).map(([k, t]) => `<option value="${k}" ${s.cycle === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label>سعر المركبة شهريًا (ر.س، قبل الضريبة)<input type="number" name="unitPrice" min="0" step="0.01" value="${s.unitPrice ?? ''}"></label><label>حد المركبات<input type="number" name="vehicleLimit" min="0" value="${s.vehicleLimit ?? ''}"></label>
      <label>البداية<input type="date" name="startDate" value="${s.startDate || day(new Date())}" required></label><label>النهاية<input type="date" name="endDate" value="${s.endDate || ''}"></label>
      <label>نهاية التجربة<input type="date" name="trialEndsAt" value="${s.trialEndsAt || ''}"></label></div><label>ملاحظات<textarea name="notes" rows="2">${esc(s.notes || '')}</textarea></label>`, async f => {
      const v = Object.fromEntries(f); ['unitPrice', 'vehicleLimit'].forEach(k => { v[k] = v[k] === '' ? null : +v[k]; }); ['endDate', 'trialEndsAt'].forEach(k => { if (!v[k]) v[k] = null; });
      await B.srv('accounts', { body: { op: 'saveSubscription', subscription: { ...(s.id ? { id: s.id, planId: s.planId } : {}), tenantId: c.id, ...v } } });
      B.toast('تم حفظ الاشتراك ✅'); V.accounts(el); });
  }

  /* ---------- Regulatory readiness ---------- */
  const CHECK_AR = { crNo: 'السجل التجاري', vatNo: 'الرقم الضريبي', plate: 'اللوحة', sequenceNo: 'الرقم التسلسلي', vin: 'رقم الهيكل', device: 'جهاز تتبع واحد مركّب', linked: 'مربوط بخادم التتبع', reporting: 'أرسل خلال 24 ساعة' };
  const VERDICT = { ok: ['سليم', 'ok'], missing: ['ناقص', 'warn'], invalid: ['غير صحيح', 'bad'], unknown: ['غير معروف', ''] };
  const verdict = v => `<span class="tag ${VERDICT[v]?.[1] || ''}">${VERDICT[v]?.[0] || esc(v)}</span>`;
  V.readiness = async function (el) {
    let r; try { r = await B.srv('readiness'); } catch (e) { return fail(el, e); }
    el.innerHTML = `${B.demo ? DEMO_NOTE : ''}<div class="card warn-note" role="note">لا يوجد ربط مع أي جهة تنظيمية حتى الآن. هذه الصفحة تفحص بياناتنا نحن فقط (السجل واللوحة ورقم الهيكل والجهاز)، وليست اعتمادًا من أي جهة. الربط يُبنى فقط من المواصفة الرسمية وبعد الموافقة.</div>
      <div class="kpis small">${kpi(r.totals.ready + ' / ' + r.totals.vehicles, 'مركبات بياناتها مكتملة')}${kpi(r.companies.filter(c => c.companyReady).length + ' / ' + r.companies.length, 'شركات بياناتها مكتملة')}</div>
      ${r.traccarChecked ? '' : '<div class="card warn-note">تعذّرت قراءة خادم التتبع، فخانة "أرسل خلال 24 ساعة" غير معروفة.</div>'}
      ${r.companies.map(c => `<div class="card"><h3>${esc(c.name)} <small class="muted">${c.ready} من ${c.total} مركبة</small></h3>
        <p>${Object.entries(c.checks).map(([k, v]) => `${CHECK_AR[k]}: ${verdict(v)}`).join(' &nbsp; ')}</p>
        <div class="scroll"><table><tr><th>المركبة</th>${['plate', 'sequenceNo', 'vin', 'device', 'linked', 'reporting'].map(k => `<th>${CHECK_AR[k]}</th>`).join('')}</tr>
        ${c.vehicles.map(v => `<tr><td>${esc(v.name)}${v.plate ? ' <small class="muted">' + esc(v.plate) + '</small>' : ''}</td>${['plate', 'sequenceNo', 'vin', 'device', 'linked', 'reporting'].map(k => `<td>${verdict(v.checks[k])}</td>`).join('')}</tr>`).join('') || '<tr><td colspan="7" class="empty">لا توجد مركبات فعّالة</td></tr>'}</table></div></div>`).join('') || '<div class="card empty">لا توجد شركات</div>'}
      <p class="muted">رقم الهيكل 17 حرفًا بدون I وO وQ. الرقم الضريبي 15 رقمًا يبدأ وينتهي بـ 3. السجل التجاري 10 أرقام.</p>`;
  };

  /* ---------- Audit log ---------- */
  const COL_AR = { workOrders: 'أوامر العمل', inspections: 'الفحوصات', installs: 'التركيبات', loads: 'الحمولات', tickets: 'تذاكر الدعم', invoices: 'الفواتير', subscriptions: 'الاشتراكات',
    leads: 'طلبات الموقع', config: 'الإعدادات', tenants: 'الشركات', memberships: 'المستخدمون', assets: 'المركبات', devices: 'الأجهزة', sims: 'الشرائح' };
  const ACT_AR = { create: 'إضافة', update: 'تعديل', delete: 'حذف', import: 'استيراد' };
  V.audit = async function (el, params) {
    if (!B.isAdmin()) { el.innerHTML = '<div class="card empty">هذه الصفحة للمدير فقط</div>'; return; }
    const col = params.collection || '';
    let r; try { r = await B.srv('audit', { query: { limit: 200, ...(col ? { collection: col } : {}) } }); } catch (e) { return fail(el, e); }
    const changed = x => { if (!x.before || !x.after) return ''; const keys = [...new Set([...Object.keys(x.before), ...Object.keys(x.after)])].filter(k => JSON.stringify(x.before[k]) !== JSON.stringify(x.after[k]));
      return keys.slice(0, 6).map(k => esc(k)).join('، ') + (keys.length > 6 ? '…' : ''); };
    el.innerHTML = `${B.demo ? DEMO_NOTE : ''}<div class="card toolbar"><label>النوع <select id="au-c"><option value="">الكل</option>${Object.entries(COL_AR).map(([k, t]) => `<option value="${k}" ${k === col ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <span class="muted">آخر ${r.entries.length} تغيير</span></div><div class="card"><div class="scroll"><table><tr><th>الوقت</th><th>المستخدم</th><th>العملية</th><th>النوع</th><th>السجل</th><th>الحقول المتغيرة</th></tr>
      ${r.entries.map(x => `<tr class="click" data-s="${x.seq}"><td>${B.fmtDate(x.at)}</td><td>${x.actor ?? '—'}</td><td>${ACT_AR[x.action] || esc(x.action)}</td><td>${COL_AR[x.collection] || esc(x.collection)}</td><td class="mono">${esc(x.recordId ?? '')}</td><td>${changed(x)}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">لا توجد تغييرات</td></tr>'}</table></div>
      <p class="muted">المستخدم هو رقم الحساب في خادم التتبع. اضغط على سطر لعرض القيم قبل التغيير وبعده.</p></div>`;
    $('#au-c').onchange = e => { location.hash = 'audit' + (e.target.value ? '?collection=' + e.target.value : ''); };
    el.querySelector('.card:last-child table').addEventListener('click', e => { const tr = e.target.closest('tr[data-s]'); if (!tr) return; const x = r.entries.find(y => y.seq === +tr.dataset.s);
      B.modal(`${COL_AR[x.collection] || x.collection} ${x.recordId ?? ''}`, `<div class="grid2"><div><h4>قبل</h4><pre class="mono" dir="ltr">${esc(JSON.stringify(x.before, null, 1) ?? '—')}</pre></div><div><h4>بعد</h4><pre class="mono" dir="ltr">${esc(JSON.stringify(x.after, null, 1) ?? '—')}</pre></div></div>`, () => {}, 'إغلاق'); });
  };
})();
