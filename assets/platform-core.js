/* Baseera Platform — core: API layer, demo backend, storage, helpers */
'use strict';
const B = window.B = {};
B.esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
B.kmh = kn => Math.round((kn || 0) * 1.852);
B.fmtDate = d => d ? new Date(d).toLocaleString('ar-SA-u-nu-latn', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
B.fmtDay = d => d ? new Date(d).toLocaleDateString('ar-SA-u-nu-latn', { timeZone: 'Asia/Riyadh' }) : '—';
B.ago = d => { if (!d) return '—'; const m = Math.round((Date.now() - new Date(d)) / 60000);
  return m < 1 ? 'الآن' : m < 60 ? `منذ ${m} د` : m < 1440 ? `منذ ${Math.round(m / 60)} س` : `منذ ${Math.round(m / 1440)} يوم`; };
// Fuel as Traccar 6.11+ sends it: fuelLevel is the percentage, fuel is litres in the tank (review finding 8). Empty when neither came.
B.fuelText = a => [a?.fuelLevel != null ? Math.round(a.fuelLevel) + '%' : '', a?.fuel != null ? Number(a.fuel).toLocaleString('en-US', { maximumFractionDigits: 1 }) + ' لتر' : ''].filter(Boolean).join(' · ');
B.n = (v, d = 0) => (v === undefined || v === null || isNaN(v)) ? '—' : Number(v).toLocaleString('en-US', { maximumFractionDigits: d });
// A number field left empty stays null ("missing"), never 0; negatives become 0.
B.optNum = v => { if (v === '' || v === null || v === undefined) return null; const x = Number(v); return Number.isFinite(x) ? Math.max(0, x) : null; };
B.toast = (msg, bad) => { const t = document.createElement('div'); t.className = 'toast' + (bad ? ' bad' : ''); t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), 3500); };
B.isoLocal = d => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); };

/* ---------- Business data (work orders, inspections, installs, tickets, invoices, plans, settings) ----------
   remote: shared by everyone through /api/store (each user only receives what they may see)
   local : demo mode, or a server with no database yet -> this browser only
   Screens edit B.store.data and call save(); save() works out what changed and sends just those records. */
B.store = {
  LEGACY: 'bsr_data_v1', LISTS: ['workOrders', 'inspections', 'installs', 'tickets', 'invoices', 'leads'], SINGLES: ['settings', 'plans', 'customerPlans'],
  data: null, mode: 'local', loaded: false, synced: new Map(), rev: 0, pulledAt: 0, flushing: null, more: {}, next: {}, older: {}, window: null,
  get remote() { return this.mode === 'remote'; },
  get key() { return B.demo ? 'bsr_data_demo' : this.LEGACY; },
  get pendingKey() { return 'bsr_pending_' + (B.state.user?.id ?? 0); },
  read(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  write(k, v) { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  defaults(d) {
    d = d || {};
    this.LISTS.forEach(k => { if (!Array.isArray(d[k])) d[k] = []; });
    d.plans ??= [{ id: 'basic', name: 'أساسي — تتبع', price: 45 }, { id: 'pro', name: 'احترافي — تتبع + تقارير + تنبيهات', price: 75 },
      { id: 'heavy', name: 'معدات ثقيلة — CAN + صيانة', price: 120 }];
    d.customerPlans ??= {};
    d.settings = { sellerName: 'Track Station', vatNo: '', crNo: '', gpsHost: 'gps.example.com', apn: '', workHours: 10, lowVoltage: 11.5, invoiceSeq: 1, ...(d.settings || {}) };
    const t = r => String(r.opened || r.date || r.createdAt || '');
    if (this.remote) this.LISTS.forEach(k => d[k].sort((a, b) => t(a).localeCompare(t(b)) || String(a.no || a.id).localeCompare(String(b.no || b.id))));
    return d;
  },
  async request(body, qs = '') {
    const r = await fetch('/api/store' + qs, body ? { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { credentials: 'same-origin' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'HTTP ' + r.status), { status: r.status });
    return j;
  },
  /* Called after sign-in */
  async init() {
    this.mode = 'local'; this.loaded = true; this.synced = new Map(); this.rev++; this.data = this.defaults(this.read(this.key));
    if (B.demo) return;
    this.mode = 'remote'; this.loaded = false; this.data = this.defaults({}); this.more = {}; this.next = {}; this.older = {};
    try { await this.pull(true); }
    catch (e) {
      if (e.message === 'store-not-configured' || e.status === 404) { this.mode = 'local'; this.loaded = true; this.data = this.defaults(this.read(this.key)); }
      else B.toast('تعذّر تحميل بيانات المنصة: ' + e.message, 1);
    }
  },
  each(fn) { this.LISTS.forEach(c => c !== 'leads' && this.data[c].forEach(r => fn(c, r.no || r.id, r))); this.SINGLES.forEach(c => fn(c, c, this.data[c])); },
  changes() { const out = []; this.each((c, id, r) => { if (this.synced.get(c + ':' + id) !== JSON.stringify(r)) out.push({ c, r }); }); return out; },
  async pull(force) {
    if (!this.remote || (!force && Date.now() - this.pulledAt < 5000)) return;
    if (this.loaded && this.changes().length) { await this.flush(); if (this.changes().length) return; }
    const rev = this.rev, d = await this.request();
    if (rev !== this.rev) return; // something was edited (or the user changed) while loading
    // The server sends the last weeks and everything still open (review finding 2); pages of older records the user loaded stay in view.
    // Where each list goes on comes from the server (review finding 25); a list whose older pages were loaded keeps its own place.
    const prevNext = this.next || {}, prevMore = this.more || {};
    this.more = d.more || {}; this.next = d.next || {}; this.window = d.window || null;
    for (const c of Object.keys(this.older)) if (this.older[c].length && c in prevNext) { this.next[c] = prevNext[c]; if (prevMore[c]) this.more[c] = true; else delete this.more[c]; }
    for (const [c, list] of Object.entries(this.older)) { if (!Array.isArray(d[c])) continue; const have = new Set(d[c].map(r => r.no || r.id)); list.forEach(r => have.has(r.no || r.id) || d[c].push(r)); }
    this.data = this.defaults(d); this.synced = new Map(); this.each((c, id, r) => this.synced.set(c + ':' + id, JSON.stringify(r)));
    this.pulledAt = Date.now();
    if (!this.loaded) { this.loaded = true; this.applyPending(); }
  },
  /* Loads the next page of older records of one list (or of every list the server cut short). Resolves to how many were added. */
  async loadMore(c) {
    if (!this.remote) return 0;
    if (!c) { let n = 0; for (const k of Object.keys(this.more)) n += await this.loadMore(k); return n; }
    const list = this.data[c] || (this.data[c] = []), have = new Set(list.map(r => r.no || r.id));
    for (let i = 0; i < 20; i++) { // a page of records already on screen adds none, so go on to the next one
      const at = this.next?.[c], p = await this.request(null, '?c=' + encodeURIComponent(c) + (at ? '&before=' + encodeURIComponent(at) : ''));
      const add = p.records.filter(r => !have.has(r.no || r.id));
      add.forEach(r => { have.add(r.no || r.id); this.synced.set(c + ':' + (r.no || r.id), JSON.stringify(r)); });
      (this.older[c] ??= []).push(...add); list.push(...add);
      if (p.more && p.next) { this.more[c] = true; this.next[c] = p.next; } else { delete this.more[c]; delete this.next[c]; }
      if (add.length || !this.more[c]) { this.defaults(this.data); return add.length; }
    }
    this.defaults(this.data); return 0;
  },
  /* Loads every older page of every list, so a backup has everything (review finding 24). Resolves to true when nothing is left. */
  async loadAll() {
    for (let i = 0; i < 500 && Object.keys(this.more).length; i++) await this.loadMore();
    return !Object.keys(this.more).length;
  },
  applyPending() { // edits that did not reach the server before the page was closed
    const p = this.read(this.pendingKey); if (!Array.isArray(p) || !p.length) return;
    p.forEach(({ c, r }) => { if (this.SINGLES.includes(c)) { this.data[c] = r; return; } const l = this.data[c]; if (!l) return;
      const i = l.findIndex(x => (x.no || x.id) === (r.no || r.id)); if (i < 0) l.push(r); else l[i] = r; });
    this.save();
  },
  /* Resolves to true once the data is really stored */
  async save() {
    this.rev++;
    if (!this.remote) { const ok = this.write(this.key, this.data); if (!ok) B.toast('تعذّر الحفظ في المتصفح', 1); return ok; }
    if (!this.loaded) { B.toast('لم تُحمّل البيانات من الخادم بعد، لم يتم الحفظ', 1); return false; }
    this.write(this.pendingKey, this.changes());
    return this.flush();
  },
  flush() { return this.flushing ??= this.send().finally(() => { this.flushing = null; }); },
  async send() {
    const pk = this.pendingKey;
    for (;;) {
      const all = this.changes(); if (!all.length) { this.write(pk, null); return true; }
      const ch = all.slice(0, 100).map(({ c, r }) => ({ c, id: r.no || r.id || c, s: JSON.stringify(r) })).map(x => this.SINGLES.includes(x.c) ? { ...x, id: x.c } : x);
      const synced = this.synced;
      try { await this.request({ op: 'put', changes: ch.map(x => ({ c: x.c, r: JSON.parse(x.s) })) }); }
      catch (e) {
        if (synced !== this.synced) return false;
        if (e.status === 401) { B.logout(true); return false; } // kept as pending for the next sign-in
        if (e.status >= 400 && e.status < 500 && e.status !== 429) { // refused: drop the edit and show what is really stored
          this.write(pk, null); B.toast('لم يُحفظ: ' + e.message, 1); this.loaded = false; await this.pull(true).catch(() => {}); return false; }
        B.toast('لم يصل الحفظ للخادم — ستُعاد المحاولة تلقائيًا', 1); return false;
      }
      if (synced !== this.synced) return false;
      ch.forEach(x => synced.set(x.c + ':' + x.id, x.s));
    }
  },
  async addInvoice(v) {
    if (this.remote) { const { invoice } = await this.request({ op: 'invoice', invoice: v }); this.rev++;
      this.data.invoices.push(invoice); this.synced.set('invoices:' + invoice.no, JSON.stringify(invoice)); return invoice; }
    const inv = { no: 'INV-' + new Date().getFullYear() + '-' + String(this.data.settings.invoiceSeq++).padStart(5, '0'), ...v };
    this.data.invoices.push(inv); await this.save(); return inv;
  },
  /* Backup restore. On the shared store it only adds what is missing; it never overwrites. */
  async restore(d) {
    if (!d || typeof d !== 'object' || !this.LISTS.some(k => Array.isArray(d[k]))) throw new Error('ملف غير صالح');
    if (!this.remote) { this.data = this.defaults(d); await this.save(); return null; }
    const r = await this.request({ op: 'import', data: d }); await this.pull(true); return r;
  },
  legacy() { const d = this.read(this.LEGACY); const n = d ? this.LISTS.reduce((s, k) => s + (d[k]?.length || 0), 0) : 0; return n ? { d, n } : null; },
  id: p => p + '-' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 5).toUpperCase(),
  async exportJson() {
    // The server never sends loads and calibrations with the rest, so a backup pages them from the newest (review finding 30)
    if (this.remote) for (const c of ['loads', 'calibrations']) { this.more[c] = true; delete this.next[c]; }
    if (this.remote && Object.keys(this.more).length) {
      B.toast('جارِ تحميل كل السجلات الأقدم قبل النسخة…');
      if (!(await this.loadAll())) return B.toast('النسخة لم تكتمل: فيه سجلات أقدم لم تُحمّل. حاول تاني', 1);
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(this.data, null, 2)], { type: 'application/json' }));
    a.download = 'track-station-backup-' + new Date().toISOString().slice(0, 10) + '.json'; a.click(); }
};

/* ---------- API: real Traccar via /api/traccar, or demo ---------- */
B.api = async function (path, { method = 'GET', query, body } = {}) {
  if (B.demo) return B.demoApi(method, path, query || {}, body);
  const qs = new URLSearchParams({ p: path });
  for (const [k, v] of Object.entries(query || {})) (Array.isArray(v) ? v : [v]).forEach(x => qs.append(k, x));
  const r = await fetch('/api/traccar?' + qs, { method, credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json', Accept: 'application/json' } : { Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401 && path !== '/session') { B.logout(true); throw new Error('انتهت الجلسة'); }
  if (!r.ok) { let m = r.status + ''; try { const j = await r.json(); m = j.error || j.message || m; } catch { try { m = await r.text(); } catch {} } throw new Error(m); }
  const ct = r.headers.get('content-type') || '';
  return ct.includes('json') ? r.json() : r.text();
};

/* A Traccar report for many vehicles, asked in groups of 100. Every id goes in the address, and Traccar's web server
   refuses an address over 8 KB: about 600 vehicles at once (review finding 3). Answers are lists, joined in order. */
B.apiMany = async function (path, ids, query = {}, size = 100) {
  const groups = []; for (let i = 0; i < ids.length; i += size) groups.push(ids.slice(i, i + size));
  const out = [];
  for (let i = 0; i < groups.length; i += 3) // three at a time, so a big fleet does not flood the server
    (await Promise.all(groups.slice(i, i + 3).map(g => B.api(path, { query: { ...query, deviceId: g } })))).forEach(x => Array.isArray(x) && out.push(...x));
  return out;
};

/* ---------- Demo backend (mimics the Traccar API) ---------- */
(function () {
  const bases = [[26.4207, 50.0888, 'الدمام'], [27.0046, 49.6460, 'الجبيل'], [26.2794, 50.2083, 'الخبر'], [24.7136, 46.6753, 'الرياض']];
  const cats = [['truck', 'شاحنة', 'FMC650'], ['truck', 'شاحنة', 'FMB140'], ['crane', 'رافعة', 'FMC650'], ['excavator', 'حفار', 'FMC650'],
    ['pickup', 'بيك أب', 'FMB920'], ['car', 'سيارة', 'FMB920'], ['tractor', 'رأس تريلا', 'FMB140'], ['van', 'فان', 'VL863'],
    ['truck', 'شاحنة', 'FMB140'], ['bus', 'حافلة', 'FMB920'], ['excavator', 'لودر', 'FMC650'], ['car', 'سيارة', 'VL863']];
  const plates = ['أ ب ج 1234', 'د ر س 5521', 'ط ع ق 7710', 'ك ل م 3392', 'ن هـ و 8841', 'ي أ ب 1190', 'ح د ر 6620', 'س ص ط 4407', 'ع ف ق 9935', 'ل م ن 2218', 'هـ و ي 5056', 'ب ح س 7781'];
  const custs = ['شركة الساحل للمقاولات', 'مؤسسة الجبيل للنقل', 'شركة الساحل للمقاولات', 'مصنع الخليج', 'مؤسسة الجبيل للنقل', 'شركة الساحل للمقاولات',
    'مؤسسة الجبيل للنقل', 'مصنع الخليج', 'شركة الساحل للمقاولات', 'مصنع الخليج', 'شركة الساحل للمقاولات', 'مؤسسة الجبيل للنقل'];
  const now = Date.now();
  const D = B.demoDb = { devices: [], positions: [], geofences: [], notifications: [], maintenance: [], users: [], perms: [], seq: 1000 };
  cats.forEach((c, i) => {
    const b = bases[i % 4], id = i + 1, offline = i === 7 || i === 11;
    D.devices.push({ id, name: plates[i], uniqueId: '86' + String(1234567890123 + i * 7919).slice(0, 13), status: offline ? 'offline' : 'online',
      lastUpdate: new Date(now - (offline ? (i === 7 ? 30 : 3) * 3600e3 : 20e3)).toISOString(), positionId: id, category: c[0], model: c[2],
      phone: '0570' + String(100000 + i * 3331).slice(0, 6), contact: ['أحمد', 'خالد', 'سعيد', 'فهد', 'محمد', 'عمر'][i % 6], disabled: false,
      attributes: { customer: custs[i], assetType: c[1], simOperator: ['STC', 'Mobily', 'Zain'][i % 3], simRenewal: new Date(now + (i * 9 - 10) * 864e5).toISOString().slice(0, 10),
        installDate: new Date(now - (60 + i * 5) * 864e5).toISOString().slice(0, 10), speedLimit: 120 / 1.852 } });
    const moving = !offline && i % 3 !== 2;
    D.positions.push({ id, deviceId: id, latitude: b[0] + (Math.random() - .5) * .08, longitude: b[1] + (Math.random() - .5) * .08,
      speed: moving ? (30 + Math.random() * 50) / 1.852 : 0, course: Math.random() * 360, fixTime: D.devices[i].lastUpdate, address: b[2],
      attributes: { ignition: moving || i % 4 === 2, motion: moving, power: i === 4 ? 10.8 : 24 + Math.random() * 3, battery: 4.1, sat: i === 9 ? 3 : 11,
        rssi: 4, hours: (1200 + i * 310) * 3600e3, totalDistance: (40000 + i * 9100) * 1000, fuelLevel: c[2] === 'FMC650' ? 40 + i * 3 : undefined,
        dtcs: i === 3 ? 'P0217 SPN110' : undefined, alarm: i === 6 ? 'powerCut' : undefined } });
  });
  D.geofences.push({ id: 1, name: 'مشروع الجبيل الصناعية', area: 'CIRCLE (27.0046 49.6460, 1500)', attributes: {} },
    { id: 2, name: 'ورشة الدمام', area: 'CIRCLE (26.4207 50.0888, 600)', attributes: {} });
  D.maintenance.push({ id: 1, name: 'تغيير زيت — 250 ساعة', type: 'hours', start: 1000 * 3600e3, period: 250 * 3600e3, attributes: {} },
    { id: 2, name: 'صيانة دورية — 10,000 كم', type: 'totalDistance', start: 0, period: 10000e3, attributes: {} });
  D.devices.forEach(d => { D.perms.push({ deviceId: d.id, maintenanceId: d.category === 'excavator' || d.category === 'crane' ? 1 : 2 }); });
  D.users.push({ id: 1, name: 'مدير Track Station', email: 'admin@example.com', administrator: true, readonly: false, userLimit: -1, disabled: false, attributes: {} },
    { id: 2, name: 'شركة الساحل للمقاولات', email: 'fleet@sahil.sa', administrator: false, readonly: false, userLimit: 5, phone: '0551112222', disabled: false, attributes: {} },
    { id: 3, name: 'مؤسسة الجبيل للنقل', email: 'ops@jubailtrans.sa', administrator: false, readonly: false, userLimit: 0, phone: '0553334444', disabled: false, attributes: {} },
    { id: 4, name: 'مصنع الخليج', email: 'it@gulf-factory.sa', administrator: false, readonly: true, userLimit: 0, phone: '0505556666', disabled: false, attributes: {} });
  D.devices.forEach(d => { const u = D.users.find(u => u.name === d.attributes.customer); if (u) D.perms.push({ userId: u.id, deviceId: d.id }); });
  const evTypes = ['deviceOverspeed', 'geofenceEnter', 'geofenceExit', 'ignitionOn', 'ignitionOff', 'alarm', 'deviceOffline', 'alarm'];
  const alarms = ['hardBraking', 'powerCut', 'hardAcceleration', 'tampering'];
  D.events = [];
  for (let k = 0; k < 140; k++) {
    const dv = D.devices[k % 12], t = evTypes[(k * 7) % evTypes.length];
    D.events.push({ id: k + 1, deviceId: dv.id, type: t, eventTime: new Date(now - (k * 3.7 + 0.2) * 3600e3).toISOString(), geofenceId: t.startsWith('geofence') ? 1 + (k % 2) : 0,
      attributes: t === 'alarm' ? { alarm: alarms[(k >> 1) % 4] } : t === 'deviceOverspeed' ? { speed: (125 + k % 20) / 1.852 } : {} });
  }
  const q = (v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]).map(Number);
  function route(deviceId, from, to) {
    const p0 = D.positions.find(p => p.deviceId === deviceId); const out = [];
    let lat = p0.latitude, lon = p0.longitude, t = new Date(from).getTime(); const end = Math.min(new Date(to).getTime(), Date.now());
    let dir = Math.random() * 6.28, i = 0;
    while (t < end && out.length < 1500) {
      const hr = new Date(t).getUTCHours() + 3; const work = hr % 24 >= 6 && hr % 24 <= 18;
      const sp = work && (i % 40) > 6 ? 20 + Math.random() * 60 : 0;
      dir += (Math.random() - .5) * .6; const step = sp / 3600 * 120 / 111;
      lat += Math.cos(dir) * step; lon += Math.sin(dir) * step;
      out.push({ deviceId, latitude: lat, longitude: lon, speed: sp / 1.852, course: dir * 57.3 % 360, fixTime: new Date(t).toISOString(), attributes: { ignition: sp > 0 || i % 40 > 3 } });
      t += work ? 120e3 : 900e3; i++;
    }
    return out;
  }
  B.demoApi = async function (method, path, query, body) {
    await new Promise(r => setTimeout(r, 120));
    const m = path.match(/^\/(\w+)(?:\/(\w+))?/), res = m[1], sub = m[2];
    if (res === 'session') return method === 'DELETE' ? '' : { id: 1, name: 'مدير Track Station (تجريبي)', email: 'demo@example.com', administrator: true };
    if (res === 'server') return { version: 'demo', registration: false };
    if (res === 'devices') {
      if (method === 'POST') { const d = { ...body, id: ++D.seq, status: 'unknown', lastUpdate: null, positionId: 0 }; D.devices.push(d); return d; }
      if (method === 'PUT') { const i = D.devices.findIndex(d => d.id === +sub); D.devices[i] = { ...D.devices[i], ...body }; return D.devices[i]; }
      if (method === 'DELETE') { D.devices = D.devices.filter(d => d.id !== +sub); return ''; }
      if (query.userId) return D.devices.filter(d => D.perms.some(p => p.userId === +query.userId && p.deviceId === d.id));
      return D.devices.map(d => ({ ...d }));
    }
    if (res === 'positions') {
      D.positions.forEach(p => { const dv = D.devices.find(d => d.id === p.deviceId); if (!dv || dv.status !== 'online') return;
        if (p.speed > 0) { const r = p.course / 57.3; p.latitude += Math.cos(r) * .0012; p.longitude += Math.sin(r) * .0012; p.course = (p.course + (Math.random() - .5) * 30 + 360) % 360;
          p.speed = Math.max(5, Math.min(140, p.speed * 1.852 + (Math.random() - .5) * 15)) / 1.852; }
        p.fixTime = dv.lastUpdate = new Date().toISOString(); p.attributes.hours += 10e3; p.attributes.totalDistance += p.speed * 1.852 / 360 * 1000; });
      return D.positions.map(p => ({ ...p, attributes: { ...p.attributes } }));
    }
    if (res === 'reports') {
      const ids = q(query.deviceId), from = query.from, to = query.to;
      if (sub === 'route') return route(ids[0], from, to);
      if (sub === 'events') return D.events.filter(e => ids.includes(e.deviceId) && e.eventTime >= from && e.eventTime <= to && (!query.type || q(query.type).length === 0 || [].concat(query.type).includes(e.type)));
      if (sub === 'summary') { const days = Math.max(1, (new Date(to) - new Date(from)) / 864e5);
        return ids.map(id => { const d = D.devices.find(x => x.id === id); const f = 0.4 + ((id * 37) % 50) / 100;
          return { deviceId: id, deviceName: d?.name, distance: days * 180e3 * f, engineHours: days * 9 * f * 3600e3, maxSpeed: (90 + (id % 20) * 4) / 1.852,
            averageSpeed: (38 + id % 20) / 1.852, spentFuel: ['crane', 'excavator', 'truck', 'tractor'].includes(d?.category) ? days * 55 * f : days * 12 * f }; }); }
      return [];
    }
    const coll = { geofences: D.geofences, notifications: D.notifications, maintenance: D.maintenance, users: D.users }[res];
    if (coll) {
      if (method === 'POST') { const o = { ...body, id: ++D.seq }; coll.push(o); return o; }
      if (method === 'PUT') { const o = coll.find(x => x.id === +sub); Object.assign(o, body); return o; }
      if (method === 'DELETE') { coll.splice(coll.findIndex(x => x.id === +sub), 1); return ''; }
      if (res === 'maintenance' && query.deviceId) return D.maintenance.filter(mm => D.perms.some(p => p.deviceId === +query.deviceId && p.maintenanceId === mm.id));
      if (res === 'geofences' && query.deviceId) return D.geofences.filter(g => D.perms.some(p => p.deviceId === +query.deviceId && p.geofenceId === g.id));
      return coll.map(x => ({ ...x }));
    }
    if (res === 'permissions') {
      if (method === 'POST') { D.perms.push(body); return ''; }
      if (method === 'DELETE') { D.perms = D.perms.filter(p => JSON.stringify(p) !== JSON.stringify(body)); return ''; }
    }
    return [];
  };
})();

/* ---------- Shared state ---------- */
B.state = { user: null, all: [], devices: [], positions: {}, geofences: [], maintenance: [], customers: [], cust: null, timer: null };
B.isAdmin = () => !!B.state.user?.administrator;
/* state.all = every vehicle; state.devices = the ones on screen (all, one customer, or not assigned to anyone) */
B.refresh = async function () {
  const [devs, pos] = await Promise.all([B.api('/devices', B.isAdmin() && !B.demo ? { query: { all: true } } : {}), B.api('/positions')]);
  B.state.all = devs.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  B.state.positions = Object.fromEntries(pos.map(p => [p.deviceId, p]));
  B.applyScope();
};

/* ---------- Customers: each customer has a separate account; the administrator sees all or one ---------- */
B.loadCustomers = async function () {
  if (!B.isAdmin()) return;
  if (!B.demo) { // a vehicle added outside this screen is not visible to the administrator until it is linked
    const [all, own] = await Promise.all([B.api('/devices', { query: { all: true } }), B.api('/devices')]), have = new Set(own.map(d => d.id));
    for (const d of all) if (!have.has(d.id)) await B.api('/permissions', { method: 'POST', body: { userId: B.state.user.id, deviceId: d.id } });
  }
  const users = (await B.api('/users')).filter(u => !u.administrator);
  B.state.customers = (await Promise.all(users.map(async user => ({ id: user.id, user, ids: new Set((await B.api('/devices', { query: { userId: user.id } })).map(d => d.id)) }))))
    .sort((a, b) => a.user.name.localeCompare(b.user.name, 'ar'));
  if (B.state.cust !== null && B.state.cust !== 'none' && !B.customer()) B.state.cust = null;
};
B.customer = (id = B.state.cust) => B.state.customers.find(c => c.id === id);
B.ownersOf = id => B.state.customers.filter(c => c.ids.has(id));
B.inScope = deviceId => { const c = B.state.cust; return c === null ? true : c === 'none' ? !B.ownersOf(deviceId).length : !!B.customer()?.ids.has(deviceId); };
B.applyScope = () => { B.state.devices = B.state.all.filter(d => B.inScope(d.id)); };
/* Records of one collection, limited to the selected customer */
B.scoped = function (name) {
  const l = B.store.data[name], c = B.state.cust; if (c === null) return l;
  const owner = { tickets: 'userId', invoices: 'customerUserId' }[name]; if (!owner) return l.filter(r => B.inScope(r.deviceId));
  return l.filter(r => c === 'none' ? !B.customer(r[owner]) : r[owner] === c);
};
B.link = async function (c, deviceId, on) {
  if (c.ids.has(deviceId) === on) return;
  await B.api('/permissions', { method: on ? 'POST' : 'DELETE', body: { userId: c.id, deviceId } });
  c.ids[on ? 'add' : 'delete'](deviceId);
};
/* The "customer" field of a vehicle decides which account sees it */
B.assign = async function (d, before) {
  const name = d.attributes?.customer || ''; if (before !== undefined && before === name) return;
  for (const c of B.state.customers) {
    if (name && c.user.name === name) await B.link(c, d.id, true);
    else if (before && c.user.name === before) await B.link(c, d.id, false);
  }
};
B.dev = id => B.state.all.find(d => d.id === +id);
B.pos = id => B.state.positions[id];
B.status = d => {
  const p = B.pos(d.id);
  if (d.status !== 'online') return { k: 'off', t: d.status === 'unknown' && !d.lastUpdate ? 'لم يتصل بعد' : 'غير متصل' };
  if (p && B.kmh(p.speed) > 4) return { k: 'move', t: 'يتحرك' };
  if (p?.attributes?.ignition) return { k: 'idle', t: 'المحرك يعمل — واقف' };
  return { k: 'stop', t: 'متوقف' };
};
B.health = d => {
  const p = B.pos(d.id), a = p?.attributes || {}, s = B.store.data.settings, out = [];
  if (!d.lastUpdate) out.push(['warn', 'لم يرسل أي بيانات']);
  else if (Date.now() - new Date(d.lastUpdate) > 24 * 3600e3) out.push(['bad', 'لا بيانات منذ أكثر من 24 ساعة']);
  else if (d.status !== 'online') out.push(['warn', 'غير متصل حاليًا']);
  if (a.power !== undefined && a.power < +s.lowVoltage) out.push(['bad', `جهد منخفض ${B.n(a.power, 1)}V`]);
  if (a.sat !== undefined && a.sat < 4) out.push(['warn', `إشارة GPS ضعيفة (${a.sat} أقمار)`]);
  if (a.alarm) out.push(['bad', 'إنذار: ' + (B.ALARM[a.alarm] || a.alarm)]);
  if (a.dtcs) out.push(['warn', 'أكواد أعطال: ' + a.dtcs]);
  return out;
};
B.EVENT = { deviceOverspeed: 'تجاوز السرعة', geofenceEnter: 'دخول منطقة', geofenceExit: 'خروج من منطقة', ignitionOn: 'تشغيل المحرك',
  ignitionOff: 'إيقاف المحرك', deviceOffline: 'انقطاع الاتصال', deviceOnline: 'عودة الاتصال', alarm: 'إنذار', maintenance: 'موعد صيانة',
  deviceFuelDrop: 'انخفاض الوقود', deviceStopped: 'توقف', deviceMoving: 'حركة', driverChanged: 'تغيير السائق', deviceUnknown: 'حالة غير معروفة', commandResult: 'نتيجة أمر' };
B.ALARM = { powerCut: 'فصل الكهرباء', tampering: 'عبث بالجهاز', sos: 'استغاثة', lowBattery: 'بطارية ضعيفة', hardBraking: 'فرملة قوية',
  hardAcceleration: 'تسارع قوي', hardCornering: 'انعطاف حاد', powerOff: 'إطفاء الجهاز', jamming: 'تشويش', overspeed: 'سرعة زائدة' };
B.CATS = { truck: 'شاحنة', tractor: 'رأس تريلا', crane: 'رافعة', excavator: 'معدة حفر/لودر', pickup: 'بيك أب', car: 'سيارة', van: 'فان', bus: 'حافلة', trailer: 'مقطورة', default: 'أخرى' };
B.HEAVY = ['truck', 'tractor', 'crane', 'excavator', 'trailer'];
B.devOptions = (sel, all) => (all ? `<option value="">كل المركبات</option>` : '') + B.state.devices.map(d => `<option value="${d.id}" ${+sel === d.id ? 'selected' : ''}>${B.esc(d.name)}</option>`).join('');

/* ---------- Excel / CSV ---------- */
B.exportSheet = function (rows, name) {
  if (!rows.length) return B.toast('لا توجد بيانات للتصدير', 1);
  if (window.XLSX) { const ws = XLSX.utils.json_to_sheet(rows); ws['!views'] = [{ RTL: true }]; const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Track Station'); XLSX.writeFile(wb, name + '.xlsx'); return; }
  const keys = Object.keys(rows[0]); const csv = '\ufeff' + [keys.join(',')].concat(rows.map(r => keys.map(k => `"${String(r[k] ?? '').replace(/"/g, '""')}"`).join(','))).join('\n');
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = name + '.csv'; a.click();
};
// Review finding 9: a whole number of 16 digits or more in a number cell was rounded by Excel to 15 digits. It is marked with
// a leading ~ so the server refuses it with a message (api/_registry.js ROUNDED) instead of saving a wrong number.
B.sheetCell = v => typeof v === 'number' && Number.isInteger(v) && Math.abs(v) >= 1e15 ? '~' + v.toLocaleString('en-US', { useGrouping: false }) : v;
// The same ICCID checks as the server (api/_registry.js iccidProblem and looksRounded), for screens that save straight to Traccar.
B.iccidProblem = v => { const t = String(v ?? '').trim(); if (/^~/.test(t) || /e\+?\d+$/i.test(t)) return 'الرقم اتقرّب في Excel لأنه أطول من 15 رقم: خلّي العمود نص (Text) وأدخل الأرقام تاني';
  return /^89\d{16,20}$/.test(t.replace(/[\s-]/g, '').replace(/F$/i, '')) ? null : 'يجب أن يبدأ ICCID بـ 89 ويتكون من 18 إلى 22 رقمًا'; };
B.iccidLooksRounded = v => /0{4,}$/.test(String(v ?? '').replace(/[\s-]/g, '').replace(/F$/i, ''));
B.readSheet = function (file) {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    if (/\.csv$/i.test(file.name) || !window.XLSX) {
      fr.onload = () => { const lines = String(fr.result).replace(/^\ufeff/, '').split(/\r?\n/).filter(Boolean);
        const split = l => (l.match(/("([^"]|"")*"|[^,]*)(,|$)/g) || []).slice(0, -1).map(c => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"').trim());
        const h = split(lines[0]); res(lines.slice(1).map(l => { const c = split(l); return Object.fromEntries(h.map((k, i) => [k, c[i] ?? ''])); })); };
      fr.onerror = rej; fr.readAsText(file, 'utf-8');
    } else {
      fr.onload = () => { const wb = XLSX.read(fr.result, { type: 'array' }); res(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' }).map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, B.sheetCell(v)]))));  };
      fr.onerror = rej; fr.readAsArrayBuffer(file);
    }
  });
};

/* ---------- Modal ---------- */
B.modal = function (title, html, onOk, okText = 'حفظ') {
  const w = document.createElement('div'); w.className = 'modal-bg';
  w.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><div class="modal-h"><h3>${B.esc(title)}</h3><button type="button" class="x" aria-label="إغلاق">✕</button></div>
    <form class="modal-b">${html}<div class="modal-f">${onOk ? `<button class="btn" type="submit">${okText}</button>` : ''}<button type="button" class="btn ghost cancel">إغلاق</button></div></form></div>`;
  const close = () => w.remove();
  w.querySelector('.x').onclick = close; w.querySelector('.cancel').onclick = close;
  w.addEventListener('click', e => { if (e.target === w) close(); });
  w.querySelector('form').addEventListener('submit', async e => { e.preventDefault(); if (!onOk) return;
    const btn = w.querySelector('[type=submit]'); btn.disabled = true;
    try { const keep = await onOk(new FormData(e.target), w); if (keep !== true) close(); } catch (err) { B.toast(err.message || 'خطأ', 1); } finally { btn.disabled = false; } });
  document.body.appendChild(w); setTimeout(() => w.querySelector('input,select,textarea')?.focus(), 50);
  return w;
};
