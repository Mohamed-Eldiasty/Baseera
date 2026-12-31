// Storage for business data.
//   Production: PostgreSQL (DATABASE_URL or POSTGRES_URL). Tables: db/migrations/*.sql
//   Local PC:   a JSON file (BASEERA_STORE_FILE, set by local-server.mjs) so the platform works without a database server.
// All work happens inside transaction(actor, fn): it is saved completely or not at all, together with its audit entries.
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

const dbUrl = () => process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
const file = () => process.env.BASEERA_STORE_FILE || '';
export const storeReady = () => !!(dbUrl() || file());
// Registry tables (db/migrations/004). Only these columns are ever read or written.
// type: id = bigint read as a number, num = numeric read as a number, date = 'YYYY-MM-DD', time = ISO timestamp, text/int as they are.
export const REGISTRY = {
  assets: { tenantId: 'id', kind: 'text', name: 'text', plate: 'text', vin: 'text', make: 'text', model: 'text', year: 'int', category: 'text', status: 'text', notes: 'text',
    targetTonnagePerDay: 'num', plannedHoursPerDay: 'num', sequenceNo: 'text', plateType: 'text',
    plateLetterRight: 'text', plateLetterMiddle: 'text', plateLetterLeft: 'text' },  // db/migrations/013
  sims: { iccid: 'text', msisdn: 'text', operator: 'text', apn: 'text', holder: 'text', status: 'text', renewalDate: 'date', notes: 'text' },
  devices: { imei: 'text', model: 'text', serial: 'text', firmware: 'text', status: 'text', tenantId: 'id', assetId: 'id', simId: 'id', traccarId: 'id',
    purchasedAt: 'date', warrantyUntil: 'date', notes: 'text' },
  subscriptions: { tenantId: 'id', planId: 'text', cycle: 'text', status: 'text', unitPrice: 'num', vehicleLimit: 'int', startDate: 'date', endDate: 'date', trialEndsAt: 'date', notes: 'text' },
  device_history: { deviceId: 'id', at: 'time', actorUserId: 'id', action: 'text', fromStatus: 'text', toStatus: 'text', tenantId: 'id', assetId: 'id', note: 'text' },
};
const UNIQUE = { devices: ['imei', 'simId', 'traccarId'], sims: ['iccid'] };
const snake = k => k.replace(/[A-Z]/g, c => '_' + c.toLowerCase());
const selectList = table => ['id::int AS id', ...Object.entries(REGISTRY[table]).map(([k, ty]) =>
  ty === 'id' ? `${snake(k)}::int AS "${k}"` : ty === 'num' ? `${snake(k)}::float8 AS "${k}"` : ty === 'date' ? `${snake(k)}::text AS "${k}"` : `${snake(k)} AS "${k}"`)].join(', ');
const fromRow = r => { for (const k in r) if (r[k] instanceof Date) r[k] = r[k].toISOString(); return r; };
const checkTable = t => { if (!Object.hasOwn(REGISTRY, t)) throw new Error('unknown table ' + t); };
const columns = (t, o) => Object.keys(o).filter(k => Object.hasOwn(REGISTRY[t], k));

// What membership() returns for someone who was taken out of a company: they only view, and belong to no company.
/* Pages of records for the screens (review finding 2: one answer for everything outgrew Vercel's 4.5 MB limit).
   A record's date is when it closed, opened or happened; open work orders and tickets and unpaid invoices always count as recent.
   Pages go newest first by (date, id) together, so records with the same date are never lost at a page border (review finding 26).
   page: { since, before: {when, id}, closed, limit }  since = recent or open only; before = strictly older than that (date, id);
   closed = leave out records that are still open. */
const WHEN_SQL = "COALESCE(data->>'closed', data->>'opened', data->>'date', data->>'createdAt', '')";
const OPEN_SQL = "COALESCE(data->>'status' IN ('open','progress','waiting') OR data->>'paid' = 'false', false)";
export const whenOf = r => r.closed ?? r.opened ?? r.date ?? r.createdAt ?? '';
export const keyOf = r => String(r.no || r.id || '');
const isOpen = r => ['open', 'progress', 'waiting'].includes(r.status) || r.paid === false;
const older = (r, b) => { const w = whenOf(r); return w < b.when || (w === b.when && keyOf(r) < b.id); };
export function pageOf(list, page) {
  if (!page) return list;
  let out = list;
  if (page.since) out = out.filter(r => isOpen(r) || whenOf(r) >= page.since);
  if (page.before) out = out.filter(r => older(r, page.before));
  if (page.closed) out = out.filter(r => !isOpen(r));
  const cmp = (a, b) => (b < a) - (a < b), first = r => page.before ? 0 : isOpen(r) ? 1 : 0;
  return out.sort((a, b) => first(b) - first(a) || cmp(whenOf(b), whenOf(a)) || cmp(keyOf(b), keyOf(a))).slice(0, page.limit);
}

const FORMER = Object.freeze({ tenantId: null, role: 'viewer', status: 'active', name: null, members: [], former: true });
// Days a tracking event is kept (EVENT_KEEP_DAYS, 7 to 3650, default 180).
const keepDays = () => Math.min(3650, Math.max(7, Number(process.env.EVENT_KEEP_DAYS) || 180));
export const transaction = (actor, fn) => dbUrl() ? pgTransaction(actor, fn) : fileTransaction(actor, fn);

/* ---------- PostgreSQL ---------- */
let pool;
async function getPool() {
  if (!pool) {
    const { default: pg } = await import('pg');
    pool = new pg.Pool({ connectionString: dbUrl(), max: 3, idleTimeoutMillis: 10000, connectionTimeoutMillis: 8000 });
    pool.on('error', e => console.error('postgres idle client:', e.message));
  }
  return pool;
}
async function pgTransaction(actor, fn) {
  const c = await (await getPool()).connect();
  const audit = (action, col, id, before, after) => c.query('INSERT INTO audit_log (actor_user_id, action, collection, record_id, before, after) VALUES ($1,$2,$3,$4,$5,$6)',
    [actor, action, col, id, before ? JSON.stringify(before) : null, JSON.stringify(after)]);
  const t = {
    async get(col, id) { return (await c.query('SELECT data FROM business_records WHERE collection=$1 AND id=$2 FOR UPDATE', [col, id])).rows[0]?.data ?? null; },
    /* scope: undefined = everything; {devices:[ids]}, {owner:id} or {tenant:id, owners:[ids]} (company records or records of its members) = only those rows.
       {devices, within: tenantId or null}: rows of those vehicles that are the company's own or of no company; never another company's.
       {devices, within, wide: true}: also every other row of the company (whatever vehicle it is for, so the company keeps its records
       after a device leaves it). Only members who see the whole company get wide (review finding 21). */
    async all(col, scope, page) {
      let q = 'SELECT data FROM business_records WHERE collection=$1';
      const p = [col];
      if (scope?.devices && 'within' in scope) { p.push(scope.devices, scope.within); q += scope.wide
        ? ` AND ((tenant_id IS NULL AND device_id = ANY($${p.length - 1}::bigint[])) OR tenant_id = $${p.length})`
        : ` AND device_id = ANY($${p.length - 1}::bigint[]) AND (tenant_id IS NULL OR tenant_id = $${p.length})`; }
      else if (scope?.devices) { p.push(scope.devices); q += ` AND device_id = ANY($${p.length}::bigint[])`; }
      else if (scope?.tenant) { p.push(scope.tenant, scope.owners || []); q += ` AND (tenant_id=$${p.length - 1} OR owner_user_id = ANY($${p.length}::bigint[]))`; }
      else if (scope) { p.push(scope.owner); q += ` AND owner_user_id=$${p.length}`; }
      if (page) { // newest first by (date, id), still-open records first; see pageOf() for the same rule in the file store
        const W = `${WHEN_SQL} COLLATE "C"`, I = 'id COLLATE "C"';
        if (page.since) { p.push(page.since); q += ` AND (${OPEN_SQL} OR ${W} >= $${p.length})`; }
        if (page.before) { p.push(page.before.when, page.before.id); q += ` AND (${W} < $${p.length - 1} OR (${W} = $${p.length - 1} AND ${I} < $${p.length}))`; }
        if (page.closed) q += ` AND NOT ${OPEN_SQL}`;
        p.push(page.limit); q += ` ORDER BY ${page.before ? '' : OPEN_SQL + ' DESC, '}${W} DESC, ${I} DESC LIMIT $${p.length}`;
      }
      return (await c.query(q, p)).rows.map(x => x.data);
    },
    /* Weight calibrations in use (review finding 46): per vehicle and company, only the newest that is not cancelled and not
       dated after `now`, with the company it belongs to. Same scope as all(), never wide. */
    async latestPerDevice(col, scope, now) {
      let q = 'SELECT DISTINCT ON (device_id, tenant_id) data, tenant_id::int AS "tenantId" FROM business_records WHERE collection=$1';
      const p = [col];
      if (scope?.devices && 'within' in scope) { p.push(scope.devices, scope.within); q += ` AND device_id = ANY($${p.length - 1}::bigint[]) AND (tenant_id IS NULL OR tenant_id = $${p.length})`; }
      else if (scope?.devices) { p.push(scope.devices); q += ` AND device_id = ANY($${p.length}::bigint[])`; }
      p.push(now);
      q += ` AND coalesce(data->>'cancelledAt', '') = '' AND (data->>'date') COLLATE "C" <= $${p.length}
        ORDER BY device_id, tenant_id, (data->>'date') COLLATE "C" DESC, id COLLATE "C" DESC`;
      return (await c.query(q, p)).rows.map(x => ({ ...x.data, tenantId: x.tenantId }));
    },
    /* The company a record belongs to (null for none or no such record) */
    async tenantOf(col, id) { return (await c.query('SELECT tenant_id::int AS t FROM business_records WHERE collection=$1 AND id=$2', [col, id])).rows[0]?.t ?? null; },
    async set(col, id, data, { device = null, owner = null, tenant = null } = {}, before = null) {
      await c.query(`INSERT INTO business_records (collection,id,device_id,owner_user_id,tenant_id,data,created_by,updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$7)
        ON CONFLICT (collection,id) DO UPDATE SET device_id=EXCLUDED.device_id, owner_user_id=EXCLUDED.owner_user_id, tenant_id=COALESCE(EXCLUDED.tenant_id, business_records.tenant_id),
        data=EXCLUDED.data, updated_by=EXCLUDED.updated_by, updated_at=now()`,
        [col, id, device, owner, tenant, JSON.stringify(data), actor]);
      await audit(before ? 'update' : 'create', col, id, before, data);
    },
    /* Adds a record only if the id is free. Returns true if added. */
    async add(col, id, data, { device = null, owner = null, tenant = null } = {}, action = 'create') {
      const r = await c.query('INSERT INTO business_records (collection,id,device_id,owner_user_id,tenant_id,data,created_by,updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$7) ON CONFLICT DO NOTHING',
        [col, id, device, owner, tenant, JSON.stringify(data), actor]);
      if (r.rowCount) await audit(action, col, id, null, data);
      return r.rowCount === 1;
    },
    /* Moves a company's records of the given collections from one Traccar device to another (a device replaced in a vehicle,
       review finding 11), so the vehicle keeps its work orders, inspections and loads. Returns how many moved. */
    async moveRecords(cols, from, to, tenant) {
      const r = await c.query(`UPDATE business_records b SET device_id=$3, data=jsonb_set(b.data, '{deviceId}', to_jsonb($3::bigint)), updated_by=$5, updated_at=now()
        FROM business_records o WHERE o.collection=b.collection AND o.id=b.id AND b.collection = ANY($1::text[]) AND b.device_id=$2 AND b.tenant_id=$4
        RETURNING b.collection, b.id, o.data AS before, b.data AS after`, [cols, from, to, tenant, actor]);
      for (const x of r.rows) await audit('update', x.collection, x.id, x.before, x.after);
      return r.rowCount;
    },
    /* Holds a named lock until this transaction ends: two runs of the same job (a billing run) then go one after the other */
    async lock(name) { await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [name]); },
    async next(name) { return Number((await c.query('INSERT INTO counters VALUES ($1,1) ON CONFLICT (name) DO UPDATE SET value=counters.value+1 RETURNING value', [name])).rows[0].value); },
    async raise(name, min) { await c.query('INSERT INTO counters VALUES ($1,$2) ON CONFLICT (name) DO UPDATE SET value=GREATEST(counters.value, EXCLUDED.value)', [name, min]); },
    /* Reads a counter without adding to it: 0 when there is none or it has run out */
    async peek(key) { return (await c.query('SELECT hits FROM rate_limits WHERE key=$1 AND expires_at >= now()', [key])).rows[0]?.hits ?? 0; },
    async hit(key, seconds) {
      await c.query('DELETE FROM rate_limits WHERE expires_at < now()');
      return (await c.query(`INSERT INTO rate_limits VALUES ($1,1,now()+make_interval(secs=>$2)) ON CONFLICT (key) DO UPDATE SET hits=rate_limits.hits+1 RETURNING hits`, [key, seconds])).rows[0].hits;
    },
    /* ---- companies ---- */
    async membership(userId) {
      const r = (await c.query('SELECT m.tenant_id::int AS "tenantId", m.role, t.status, t.name FROM memberships m JOIN tenants t ON t.id=m.tenant_id WHERE m.user_id=$1', [userId])).rows[0];
      if (r) return { ...r, members: (await c.query('SELECT user_id::int AS id FROM memberships WHERE tenant_id=$1', [r.tenantId])).rows.map(x => x.id) };
      return (await c.query('SELECT 1 FROM former_members WHERE user_id=$1', [userId])).rowCount ? FORMER : null;
    },
    async tenants(id) {
      const t = (await c.query('SELECT id::int, name, cr_no AS "crNo", vat_no AS "vatNo", status FROM tenants' + (id ? ' WHERE id=$1' : '') + ' ORDER BY id', id ? [id] : [])).rows;
      const m = (await c.query('SELECT user_id::int AS "userId", tenant_id::int AS "tenantId", role FROM memberships' + (id ? ' WHERE tenant_id=$1' : ''), id ? [id] : [])).rows;
      return t.map(x => ({ ...x, members: m.filter(y => y.tenantId === x.id).map(({ userId, role }) => ({ userId, role })) }));
    },
    async saveTenant(v) {
      const before = v.id ? (await c.query('SELECT name, cr_no AS "crNo", vat_no AS "vatNo", status FROM tenants WHERE id=$1 FOR UPDATE', [v.id])).rows[0] : null;
      if (v.id && !before) return null;
      const id = v.id ? (await c.query('UPDATE tenants SET name=$2, cr_no=$3, vat_no=$4, status=$5, updated_at=now() WHERE id=$1 RETURNING id::int', [v.id, v.name, v.crNo, v.vatNo, v.status])).rows[0].id
        : (await c.query('INSERT INTO tenants (name, cr_no, vat_no, status) VALUES ($1,$2,$3,$4) RETURNING id::int', [v.name, v.crNo, v.vatNo, v.status])).rows[0].id;
      await audit(before ? 'update' : 'create', 'tenants', String(id), before, { name: v.name, crNo: v.crNo, vatNo: v.vatNo, status: v.status });
      return id;
    },
    /* tenantId null removes the user from their company */
    async setMember(userId, tenantId, role) {
      const before = (await c.query('SELECT tenant_id::int AS "tenantId", role FROM memberships WHERE user_id=$1 FOR UPDATE', [userId])).rows[0] || null;
      if (tenantId) {
        await c.query('INSERT INTO memberships (user_id, tenant_id, role) VALUES ($1,$2,$3) ON CONFLICT (user_id) DO UPDATE SET tenant_id=EXCLUDED.tenant_id, role=EXCLUDED.role', [userId, tenantId, role]);
        await c.query('DELETE FROM former_members WHERE user_id=$1', [userId]);
      } else {
        await c.query('DELETE FROM memberships WHERE user_id=$1', [userId]);
        if (before) await c.query('INSERT INTO former_members (user_id, tenant_id) VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET tenant_id=EXCLUDED.tenant_id, removed_at=now()', [userId, before.tenantId]);
      }
      await audit(tenantId ? (before ? 'update' : 'create') : 'delete', 'memberships', String(userId), before, tenantId ? { tenantId, role } : null);
    },
    /* ---- tracking events (not audited: they come from devices, not from people) ---- */
    /* Returns true when the event is new. Events older than EVENT_KEEP_DAYS are cleared now and then. */
    async saveEvent(e) {
      const r = await c.query(`INSERT INTO tracking_events (source, source_event_id, device_id, type, event_time, latitude, longitude, speed_kmh, data, tenant_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING`, [e.source, e.sourceId, e.deviceId, e.type, e.time, e.latitude, e.longitude, e.speedKmh, JSON.stringify(e.data), e.tenantId ?? null]);
      if (r.rowCount && Math.random() < 0.01) await c.query('DELETE FROM tracking_events WHERE event_time < now() - make_interval(days => $1)', [keepDays()]);
      return r.rowCount === 1;
    },
    /* q: {devices?:[ids], within?: tenantId or null, from, to, type?, limit}; devices undefined means every vehicle.
       within keeps only events of that company, or of no company for a device that is not in the registry: an event of no company
       for a registered device came while it was in stock, and belongs to no customer (review finding 23). */
    async events(q) {
      const w = ['event_time >= $1', 'event_time < $2'], p = [q.from, q.to];
      if (q.devices) { p.push(q.devices); w.push('device_id = ANY($' + p.length + '::bigint[])'); }
      if ('within' in q) { p.push(q.within); w.push('(tenant_id = $' + p.length + ' OR (tenant_id IS NULL AND NOT EXISTS (SELECT 1 FROM devices d WHERE d.traccar_id = tracking_events.device_id)))'); }
      if (q.type) { p.push(q.type); w.push('type=$' + p.length); }
      p.push(q.limit);
      return (await c.query(`SELECT source, source_event_id AS "sourceId", device_id::int AS "deviceId", type, event_time AS time, latitude, longitude, speed_kmh AS "speedKmh", data
        FROM tracking_events WHERE ${w.join(' AND ')} ORDER BY event_time DESC LIMIT $${p.length}`, p)).rows.map(x => ({ ...x, time: x.time.toISOString() }));
    },
    /* Which kinds of event each device has sent in a span: {deviceId, type, alarm}, once each (review finding 103) */
    async eventKinds(q) {
      const w = ['event_time >= $1', 'event_time < $2', 'device_id = ANY($3::bigint[])'], p = [q.from, q.to, q.devices];
      if ('within' in q) { p.push(q.within); w.push('(tenant_id = $' + p.length + ' OR (tenant_id IS NULL AND NOT EXISTS (SELECT 1 FROM devices d WHERE d.traccar_id = tracking_events.device_id)))'); }
      return (await c.query(`SELECT DISTINCT device_id::int AS "deviceId", type, data->>'alarm' AS alarm FROM tracking_events WHERE ${w.join(' AND ')}`, p)).rows;
    },
    /* ---- registry: where = {column: value or null}; every insert and update is audited except history rows ---- */
    async rows(table, where = {}) {
      checkTable(table); const w = [], p = [];
      for (const k of columns(table, where)) { if (where[k] === null) w.push(snake(k) + ' IS NULL'); else { p.push(where[k]); w.push(`${snake(k)}=$${p.length}`); } }
      return (await c.query(`SELECT ${selectList(table)} FROM ${table} ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY id ${table === 'device_history' ? 'DESC' : ''}`, p)).rows.map(fromRow);
    },
    async row(table, id) { checkTable(table); return fromRow((await c.query(`SELECT ${selectList(table)} FROM ${table} WHERE id=$1 FOR UPDATE`, [id])).rows[0] ?? null); },
    async insert(table, o) {
      checkTable(table); const k = columns(table, o);
      const r = fromRow((await c.query(`INSERT INTO ${table} (${k.map(snake).join(',')}) VALUES (${k.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING ${selectList(table)}`, k.map(x => o[x]))).rows[0]);
      if (table !== 'device_history') await audit('create', table, String(r.id), null, r);
      return r;
    },
    async update(table, id, patch) {
      checkTable(table); const before = await t.row(table, id); if (!before) return null;
      const k = columns(table, patch); if (!k.length) return before;
      const r = fromRow((await c.query(`UPDATE ${table} SET ${k.map((x, i) => `${snake(x)}=$${i + 2}`).join(', ')}, updated_at=now() WHERE id=$1 RETURNING ${selectList(table)}`, [id, ...k.map(x => patch[x])])).rows[0]);
      await audit('update', table, String(id), before, r);
      return r;
    },
    async auditLog({ limit = 100, collection, record } = {}) {
      const w = [], p = [];
      if (collection) { p.push(collection); w.push('collection=$' + p.length); }
      if (record) { p.push(record); w.push('record_id=$' + p.length); }
      p.push(limit);
      return (await c.query(`SELECT seq::int, at, actor_user_id::int AS actor, action, collection, record_id AS "recordId", before, after FROM audit_log ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY seq DESC LIMIT $${p.length}`, p)).rows
        .map(x => ({ ...x, at: x.at.toISOString() }));
    }
  };
  let broken;
  try {
    await c.query('BEGIN');
    const out = await fn(t);
    await c.query('COMMIT');
    return out;
  } catch (e) { await c.query('ROLLBACK').catch(x => { broken = x; }); throw e; }
  finally { c.release(broken); }
}

/* ---------- JSON file (one process, one PC) ---------- */
let queue = Promise.resolve();
const FILE_EVENTS = 5000;
function fileTransaction(actor, fn) {
  const path = file(), job = queue.then(async () => {
    let raw = null;
    try { raw = await readFile(path, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const db = raw === null ? { records: {}, counters: {}, limits: {}, audit: [] } : JSON.parse(raw); // a damaged file fails loudly and is never overwritten
    db.tenants ??= {}; db.members ??= {}; db.registry ??= {};
    const reg = t => db.registry[t] ??= {};
    const unique = (t, r, self) => { for (const k of UNIQUE[t] || []) if (r[k] != null && Object.values(reg(t)).some(x => x.id !== self && x[k] === r[k]))
      throw Object.assign(new Error('duplicate ' + k), { code: '23505', constraint: `${t}_${snake(k)}_key` }); };
    const col = c => db.records[c] ??= {}; let dirty = false;
    const log = (action, c, id, before, after) => { dirty = true; db.audit.push({ at: new Date().toISOString(), actor, action, collection: c, id, before, after }); };
    const put = (c, id, data, { device = null, owner = null, tenant = null } = {}, action, before) => { dirty = true;
      col(c)[id] = { device, owner, tenant: tenant ?? col(c)[id]?.tenant ?? null, data }; log(action, c, id, before, data); };
    const inScope = (x, s) => !s || (s.devices ? ('within' in s ? (x.tenant == null ? s.devices.includes(x.device) : s.within != null && x.tenant === s.within && (s.wide || s.devices.includes(x.device))) : s.devices.includes(x.device))
      : s.owners ? (s.tenant != null && x.tenant === s.tenant) || s.owners.includes(x.owner) : x.owner === s.owner);
    const out = await fn({
      get: async (c, id) => col(c)[id]?.data ?? null,
      tenantOf: async (c, id) => col(c)[id]?.tenant ?? null,
      latestPerDevice: async (c, s, now) => { const best = new Map();
        for (const x of Object.values(col(c))) { const d = x.data;
          if (!inScope(x, s && 'within' in s ? { ...s, wide: false } : s) || d.cancelledAt || !(d.date <= now)) continue;
          const k = x.device + '|' + x.tenant, b = best.get(k);
          if (!b || d.date > b.date || (d.date === b.date && d.id > b.id)) best.set(k, { ...d, tenantId: x.tenant ?? null }); }
        return [...best.values()]; },
      all: async (c, s, page) => pageOf(Object.values(col(c)).filter(x => inScope(x, s)).map(x => x.data), page),
      set: async (c, id, data, meta, before = null) => put(c, id, data, meta, before ? 'update' : 'create', before),
      add: async (c, id, data, meta, action = 'create') => { if (Object.hasOwn(col(c), id)) return false; put(c, id, data, meta, action, null); return true; },
      moveRecords: async (cols, from, to, tenant) => { let n = 0;
        for (const c of cols) for (const [id, x] of Object.entries(col(c))) if (x.device === from && x.tenant === tenant && tenant != null) {
          const before = x.data; x.device = to; x.data = { ...x.data, deviceId: to }; log('update', c, id, before, x.data); n++; }
        return n; },
      lock: async () => {}, // one transaction at a time already
      next: async n => { dirty = true; return db.counters[n] = (db.counters[n] || 0) + 1; },
      raise: async (n, min) => { dirty = true; db.counters[n] = Math.max(db.counters[n] || 0, min); },
      peek: async k => { const l = db.limits[k]; return l && l.until >= Date.now() ? l.n : 0; },
      hit: async (k, s) => { dirty = true; const now = Date.now(); for (const x in db.limits) if (db.limits[x].until < now) delete db.limits[x];
        const l = db.limits[k] ??= { n: 0, until: now + s * 1000 }; return ++l.n; },
      membership: async u => { const m = db.members[u], t = m && db.tenants[m.tenantId]; if (!t) return db.former?.[u] ? FORMER : null;
        return { tenantId: m.tenantId, role: m.role, status: t.status, name: t.name, members: Object.keys(db.members).filter(k => db.members[k].tenantId === m.tenantId).map(Number) }; },
      tenants: async id => Object.values(db.tenants).filter(t => !id || t.id === id).sort((a, b) => a.id - b.id)
        .map(t => ({ ...t, members: Object.entries(db.members).filter(([, m]) => m.tenantId === t.id).map(([u, m]) => ({ userId: +u, role: m.role })) })),
      saveTenant: async v => { const before = v.id ? db.tenants[v.id] : null; if (v.id && !before) return null;
        if (Object.values(db.tenants).some(t => t.id !== v.id && t.name.toLowerCase() === v.name.toLowerCase())) throw Object.assign(new Error('duplicate tenant'), { code: '23505' });
        const id = v.id || (db.counters.tenant = (db.counters.tenant || 0) + 1); const after = { id, name: v.name, crNo: v.crNo, vatNo: v.vatNo, status: v.status };
        db.tenants[id] = after; log(before ? 'update' : 'create', 'tenants', String(id), before ? { ...before } : null, after); return id; },
      setMember: async (u, tenantId, role) => { const before = db.members[u] || null;
        db.former ??= {};
        if (tenantId) { db.members[u] = { tenantId, role }; delete db.former[u]; } else { delete db.members[u]; if (before) db.former[u] = { tenantId: before.tenantId, at: new Date().toISOString() }; }
        log(tenantId ? (before ? 'update' : 'create') : 'delete', 'memberships', String(u), before, tenantId ? { tenantId, role } : null); },
      // The file keeps the newest FILE_EVENTS events only: it is for one PC, not for history.
      saveEvent: async e => { db.events ??= [];
        if (e.sourceId && db.events.some(x => x.source === e.source && x.sourceId === e.sourceId)) return false;
        dirty = true; db.events.push(e); db.events.sort((a, b) => a.time < b.time ? -1 : a.time > b.time ? 1 : 0);
        if (db.events.length > FILE_EVENTS) db.events.splice(0, db.events.length - FILE_EVENTS); return true; },
      events: async q => (db.events || []).filter(x => x.time >= q.from && x.time < q.to && (!q.devices || q.devices.includes(x.deviceId)) && (!q.type || x.type === q.type)
        && (!('within' in q) || (x.tenantId == null ? !Object.values(reg('devices')).some(d => d.traccarId === x.deviceId) : x.tenantId === q.within))).reverse().slice(0, q.limit).map(({ tenantId, ...x }) => x),
      eventKinds: async q => { const seen = new Map();
        for (const x of db.events || []) if (x.time >= q.from && x.time < q.to && q.devices.includes(x.deviceId)
          && (!('within' in q) || (x.tenantId == null ? !Object.values(reg('devices')).some(d => d.traccarId === x.deviceId) : x.tenantId === q.within))) {
          const k = { deviceId: x.deviceId, type: x.type, alarm: x.data?.alarm ?? null }; seen.set(JSON.stringify(k), k); }
        return [...seen.values()]; },
      // Registry: same rules as the database, including unique IMEI, ICCID, SIM per device and Traccar link.
      rows: async (table, where = {}) => { checkTable(table); const k = columns(table, where);
        const list = Object.values(reg(table)).filter(r => k.every(x => (r[x] ?? null) === where[x])).map(r => ({ ...r }));
        return table === 'device_history' ? list.reverse() : list; },
      row: async (table, id) => { checkTable(table); const r = reg(table)[id]; return r ? { ...r } : null; },
      insert: async (table, o) => { checkTable(table); unique(table, o, null);
        const id = db.counters['reg_' + table] = (db.counters['reg_' + table] || 0) + 1, now = new Date().toISOString();
        const r = { id, ...Object.fromEntries(Object.keys(REGISTRY[table]).map(k => [k, o[k] ?? null])), ...(table === 'device_history' ? { at: o.at ?? now } : {}) };
        reg(table)[id] = r; dirty = true; if (table !== 'device_history') log('create', table, String(id), null, r); return { ...r }; },
      update: async (table, id, patch) => { checkTable(table); const before = reg(table)[id]; if (!before) return null;
        const k = columns(table, patch); if (!k.length) return { ...before };
        const r = { ...before, ...Object.fromEntries(k.map(x => [x, patch[x] ?? null])) }; unique(table, r, id);
        reg(table)[id] = r; log('update', table, String(id), { ...before }, r); return { ...r }; },
      auditLog: async ({ limit = 100, collection, record } = {}) => db.audit.map((x, i) => ({ seq: i + 1, at: x.at, actor: x.actor, action: x.action, collection: x.collection, recordId: x.id, before: x.before ?? null, after: x.after ?? null }))
        .filter(x => (!collection || x.collection === collection) && (!record || x.recordId === record)).reverse().slice(0, limit)
    });
    if (dirty) { await mkdir(dirname(path), { recursive: true }); await writeFile(path + '.tmp', JSON.stringify(db)); await rename(path + '.tmp', path); }
    return out;
  });
  queue = job.catch(() => {});
  return job;
}
