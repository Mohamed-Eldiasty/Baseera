// Creates the Baseera tables:  DATABASE_URL=postgres://... npm run migrate
import { readFile, readdir } from 'node:fs/promises';
import pg from 'pg';
const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
if (!url) { console.error('Set DATABASE_URL first'); process.exit(1); }
const dir = new URL('./migrations/', import.meta.url);
const c = new pg.Client({ connectionString: url });
await c.connect();
try {
  for (const f of (await readdir(dir)).filter(f => f.endsWith('.sql')).sort()) {
    await c.query('BEGIN'); await c.query(await readFile(new URL(f, dir), 'utf8')); await c.query('COMMIT');
    console.log('ok', f);
  }
} finally { await c.end(); }
