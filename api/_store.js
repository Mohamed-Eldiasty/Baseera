// Storage for business data.
//   Production: PostgreSQL (DATABASE_URL or POSTGRES_URL). Tables: db/migrations/*.sql
//   Local PC:   a JSON file (BASEERA_STORE_FILE, set by local-server.mjs) so the platform works without a database server.
// All work happens inside transaction(actor, fn): it is saved completely or not at all, together with its audit entries.
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

const dbUrl = () => process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
const file = () => process.env.BASEERA_STORE_FILE || '';
export const storeReady = () => !!(dbUrl() || file());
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
    /* scope: undefined = everything; {devices:[ids]}, {owner:id} or {tenant:id, owners:[ids]} (company records or records of its members) = only those rows */
    async all(col, scope) {
      const q = 'SELECT data FROM business_records WHERE collection=$1';
      const r = !scope ? await c.query(q, [col]) : scope.devices ? await c.query(q + ' AND device_id = ANY($2::bigint[])', [col, scope.devices])
        : scope.tenant ? await c.query(q + ' AND (tenant_id=$2 OR owner_user_id = ANY($3::bigint[]))', [col, scope.tenant, scope.owners || []])
        : await c.query(q + ' AND owner_user_id=$2', [col, scope.owner]);
      return r.rows.map(x => x.data);
    },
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
    async next(name) { return Number((await c.query('INSERT INTO counters VALUES ($1,1) ON CONFLICT (name) DO UPDATE SET value=counters.value+1 RETURNING value', [name])).rows[0].value); },
    async raise(name, min) { await c.query('INSERT INTO counters VALUES ($1,$2) ON CONFLICT (name) DO UPDATE SET value=GREATEST(counters.value, EXCLUDED.value)', [name, min]); },
    async hit(key, seconds) {
      await c.query('DELETE FROM rate_limits WHERE expires_at < now()');
      return (await c.query(`INSERT INTO rate_limits VALUES ($1,1,now()+make_interval(secs=>$2)) ON CONFLICT (key) DO UPDATE SET hits=rate_limits.hits+1 RETURNING hits`, [key, seconds])).rows[0].hits;
    },
    /* ---- companies ---- */
    async membership(userId) {
      const r = (await c.query('SELECT m.tenant_id::int AS "tenantId", m.role, t.status, t.name FROM memberships m JOIN tenants t ON t.id=m.tenant_id WHERE m.user_id=$1', [userId])).rows[0];
      return r ? { ...r, members: (await c.query('SELECT user_id::int AS id FROM memberships WHERE tenant_id=$1', [r.tenantId])).rows.map(x => x.id) } : null;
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
      if (tenantId) await c.query('INSERT INTO memberships (user_id, tenant_id, role) VALUES ($1,$2,$3) ON CONFLICT (user_id) DO UPDATE SET tenant_id=EXCLUDED.tenant_id, role=EXCLUDED.role', [userId, tenantId, role]);
      else await c.query('DELETE FROM memberships WHERE user_id=$1', [userId]);
      await audit(tenantId ? (before ? 'update' : 'create') : 'delete', 'memberships', String(userId), before, tenantId ? { tenantId, role } : null);
    },
    /* ---- tracking events (not audited: they come from devices, not from people) ---- */
    /* Returns true when the event is new. Events older than EVENT_KEEP_DAYS are cleared now and then. */
    async saveEvent(e) {
      const r = await c.query(`INSERT INTO tracking_events (source, source_event_id, device_id, type, event_time, latitude, longitude, speed_kmh, data)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING`, [e.source, e.sourceId, e.deviceId, e.type, e.time, e.latitude, e.longitude, e.speedKmh, JSON.stringify(e.data)]);
      if (r.rowCount && Math.random() < 0.01) await c.query('DELETE FROM tracking_events WHERE event_time < now() - make_interval(days => $1)', [keepDays()]);
      return r.rowCount === 1;
    },
    /* q: {devices?:[ids], from, to, type?, limit}; devices undefined means every vehicle */
    async events(q) {
      const w = ['event_time >= $1', 'event_time < $2'], p = [q.from, q.to];
      if (q.devices) { p.push(q.devices); w.push('device_id = ANY($' + p.length + '::bigint[])'); }
      if (q.type) { p.push(q.type); w.push('type=$' + p.length); }
      p.push(q.limit);
      return (await c.query(`SELECT source, source_event_id AS "sourceId", device_id::int AS "deviceId", type, event_time AS time, latitude, longitude, speed_kmh AS "speedKmh", data
        FROM tracking_events WHERE ${w.join(' AND ')} ORDER BY event_time DESC LIMIT $${p.length}`, p)).rows.map(x => ({ ...x, time: x.time.toISOString() }));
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
    db.tenants ??= {}; db.members ??= {};
    const col = c => db.records[c] ??= {}; let dirty = false;
    const log = (action, c, id, before, after) => { dirty = true; db.audit.push({ at: new Date().toISOString(), actor, action, collection: c, id, before, after }); };
    const put = (c, id, data, { device = null, owner = null, tenant = null } = {}, action, before) => { dirty = true;
      col(c)[id] = { device, owner, tenant: tenant ?? col(c)[id]?.tenant ?? null, data }; log(action, c, id, before, data); };
    const inScope = (x, s) => !s || (s.devices ? s.devices.includes(x.device) : s.tenant ? x.tenant === s.tenant || (s.owners || []).includes(x.owner) : x.owner === s.owner);
    const out = await fn({
      get: async (c, id) => col(c)[id]?.data ?? null,
      all: async (c, s) => Object.values(col(c)).filter(x => inScope(x, s)).map(x => x.data),
      set: async (c, id, data, meta, before = null) => put(c, id, data, meta, before ? 'update' : 'create', before),
      add: async (c, id, data, meta, action = 'create') => { if (Object.hasOwn(col(c), id)) return false; put(c, id, data, meta, action, null); return true; },
      next: async n => { dirty = true; return db.counters[n] = (db.counters[n] || 0) + 1; },
      raise: async (n, min) => { dirty = true; db.counters[n] = Math.max(db.counters[n] || 0, min); },
      hit: async (k, s) => { dirty = true; const now = Date.now(); for (const x in db.limits) if (db.limits[x].until < now) delete db.limits[x];
        const l = db.limits[k] ??= { n: 0, until: now + s * 1000 }; return ++l.n; },
      membership: async u => { const m = db.members[u], t = m && db.tenants[m.tenantId]; if (!t) return null;
        return { tenantId: m.tenantId, role: m.role, status: t.status, name: t.name, members: Object.keys(db.members).filter(k => db.members[k].tenantId === m.tenantId).map(Number) }; },
      tenants: async id => Object.values(db.tenants).filter(t => !id || t.id === id).sort((a, b) => a.id - b.id)
        .map(t => ({ ...t, members: Object.entries(db.members).filter(([, m]) => m.tenantId === t.id).map(([u, m]) => ({ userId: +u, role: m.role })) })),
      saveTenant: async v => { const before = v.id ? db.tenants[v.id] : null; if (v.id && !before) return null;
        if (Object.values(db.tenants).some(t => t.id !== v.id && t.name.toLowerCase() === v.name.toLowerCase())) throw Object.assign(new Error('duplicate tenant'), { code: '23505' });
        const id = v.id || (db.counters.tenant = (db.counters.tenant || 0) + 1); const after = { id, name: v.name, crNo: v.crNo, vatNo: v.vatNo, status: v.status };
        db.tenants[id] = after; log(before ? 'update' : 'create', 'tenants', String(id), before ? { ...before } : null, after); return id; },
      setMember: async (u, tenantId, role) => { const before = db.members[u] || null;
        if (tenantId) db.members[u] = { tenantId, role }; else delete db.members[u];
        log(tenantId ? (before ? 'update' : 'create') : 'delete', 'memberships', String(u), before, tenantId ? { tenantId, role } : null); },
      // The file keeps the newest FILE_EVENTS events only: it is for one PC, not for history.
      saveEvent: async e => { db.events ??= [];
        if (e.sourceId && db.events.some(x => x.source === e.source && x.sourceId === e.sourceId)) return false;
        dirty = true; db.events.push(e); db.events.sort((a, b) => a.time < b.time ? -1 : a.time > b.time ? 1 : 0);
        if (db.events.length > FILE_EVENTS) db.events.splice(0, db.events.length - FILE_EVENTS); return true; },
      events: async q => (db.events || []).filter(x => x.time >= q.from && x.time < q.to && (!q.devices || q.devices.includes(x.deviceId)) && (!q.type || x.type === q.type))
        .reverse().slice(0, q.limit),
      auditLog: async ({ limit = 100, collection, record } = {}) => db.audit.map((x, i) => ({ seq: i + 1, at: x.at, actor: x.actor, action: x.action, collection: x.collection, recordId: x.id, before: x.before ?? null, after: x.after ?? null }))
        .filter(x => (!collection || x.collection === collection) && (!record || x.recordId === record)).reverse().slice(0, limit)
    });
    if (dirty) { await mkdir(dirname(path), { recursive: true }); await writeFile(path + '.tmp', JSON.stringify(db)); await rename(path + '.tmp', path); }
    return out;
  });
  queue = job.catch(() => {});
  return job;
}
