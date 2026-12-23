// Storage for business data.
//   Production: PostgreSQL (DATABASE_URL or POSTGRES_URL). Tables: db/migrations/*.sql
//   Local PC:   a JSON file (BASEERA_STORE_FILE, set by local-server.mjs) so the platform works without a database server.
// All work happens inside transaction(actor, fn): it is saved completely or not at all, together with its audit entries.
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

const dbUrl = () => process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
const file = () => process.env.BASEERA_STORE_FILE || '';
export const storeReady = () => !!(dbUrl() || file());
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
    /* scope: undefined = everything, {devices:[ids]} or {owner:id} = only those rows */
    async all(col, scope) {
      const q = 'SELECT data FROM business_records WHERE collection=$1';
      const r = !scope ? await c.query(q, [col]) : scope.devices ? await c.query(q + ' AND device_id = ANY($2::bigint[])', [col, scope.devices]) : await c.query(q + ' AND owner_user_id=$2', [col, scope.owner]);
      return r.rows.map(x => x.data);
    },
    async set(col, id, data, { device = null, owner = null } = {}, before = null) {
      await c.query(`INSERT INTO business_records (collection,id,device_id,owner_user_id,data,created_by,updated_by) VALUES ($1,$2,$3,$4,$5,$6,$6)
        ON CONFLICT (collection,id) DO UPDATE SET device_id=EXCLUDED.device_id, owner_user_id=EXCLUDED.owner_user_id, data=EXCLUDED.data, updated_by=EXCLUDED.updated_by, updated_at=now()`,
        [col, id, device, owner, JSON.stringify(data), actor]);
      await audit(before ? 'update' : 'create', col, id, before, data);
    },
    /* Adds a record only if the id is free. Returns true if added. */
    async add(col, id, data, { device = null, owner = null } = {}, action = 'create') {
      const r = await c.query('INSERT INTO business_records (collection,id,device_id,owner_user_id,data,created_by,updated_by) VALUES ($1,$2,$3,$4,$5,$6,$6) ON CONFLICT DO NOTHING',
        [col, id, device, owner, JSON.stringify(data), actor]);
      if (r.rowCount) await audit(action, col, id, null, data);
      return r.rowCount === 1;
    },
    async next(name) { return Number((await c.query('INSERT INTO counters VALUES ($1,1) ON CONFLICT (name) DO UPDATE SET value=counters.value+1 RETURNING value', [name])).rows[0].value); },
    async raise(name, min) { await c.query('INSERT INTO counters VALUES ($1,$2) ON CONFLICT (name) DO UPDATE SET value=GREATEST(counters.value, EXCLUDED.value)', [name, min]); },
    async hit(key, seconds) {
      await c.query('DELETE FROM rate_limits WHERE expires_at < now()');
      return (await c.query(`INSERT INTO rate_limits VALUES ($1,1,now()+make_interval(secs=>$2)) ON CONFLICT (key) DO UPDATE SET hits=rate_limits.hits+1 RETURNING hits`, [key, seconds])).rows[0].hits;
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
function fileTransaction(actor, fn) {
  const path = file(), job = queue.then(async () => {
    let raw = null;
    try { raw = await readFile(path, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const db = raw === null ? { records: {}, counters: {}, limits: {}, audit: [] } : JSON.parse(raw); // a damaged file fails loudly and is never overwritten
    const col = c => db.records[c] ??= {}; let dirty = false;
    const put = (c, id, data, { device = null, owner = null } = {}, action, before) => { dirty = true; col(c)[id] = { device, owner, data };
      db.audit.push({ at: new Date().toISOString(), actor, action, collection: c, id, before, after: data }); };
    const out = await fn({
      get: async (c, id) => col(c)[id]?.data ?? null,
      all: async (c, s) => Object.values(col(c)).filter(x => !s || (s.devices ? s.devices.includes(x.device) : x.owner === s.owner)).map(x => x.data),
      set: async (c, id, data, meta, before = null) => put(c, id, data, meta, before ? 'update' : 'create', before),
      add: async (c, id, data, meta, action = 'create') => { if (Object.hasOwn(col(c), id)) return false; put(c, id, data, meta, action, null); return true; },
      next: async n => { dirty = true; return db.counters[n] = (db.counters[n] || 0) + 1; },
      raise: async (n, min) => { dirty = true; db.counters[n] = Math.max(db.counters[n] || 0, min); },
      hit: async (k, s) => { dirty = true; const now = Date.now(); for (const x in db.limits) if (db.limits[x].until < now) delete db.limits[x];
        const l = db.limits[k] ??= { n: 0, until: now + s * 1000 }; return ++l.n; }
    });
    if (dirty) { await mkdir(dirname(path), { recursive: true }); await writeFile(path + '.tmp', JSON.stringify(db)); await rename(path + '.tmp', path); }
    return out;
  });
  queue = job.catch(() => {});
  return job;
}
