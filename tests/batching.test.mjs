// Review finding 3: reports for a big fleet must not put every vehicle id in one address (Traccar refuses over 8 KB).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

const root = new URL('../', import.meta.url);

test('B.apiMany asks in groups whose addresses stay under 8 KB, and joins the answers', async () => {
  const src = await readFile(new URL('assets/platform-core.js', root), 'utf8');
  const block = src.match(/B\.apiMany = async function[\s\S]*?\n};\n/)?.[0];
  assert.ok(block, 'B.apiMany is defined');
  const seen = [], B = { api: async (path, { query }) => { const qs = new URLSearchParams({ p: path });
    for (const [k, v] of Object.entries(query)) [].concat(v).forEach(x => qs.append(k, x));
    seen.push('/api/traccar?' + qs); return query.deviceId.map(id => ({ deviceId: id })); } };
  new Function('B', block)(B);
  const ids = Array.from({ length: 1600 }, (_, i) => 100000 + i);
  const out = await B.apiMany('/reports/events', ids, { from: '2026-12-01T00:00:00.000Z', to: '2026-12-02T00:00:00.000Z' });
  assert.deepEqual(out.map(x => x.deviceId), ids, 'every vehicle once, in order');
  assert.equal(seen.length, 16);
  assert.ok(Math.max(...seen.map(u => u.length)) < 8192 / 4, 'each address is far under 8 KB');
});

test('no screen sends a whole fleet\'s ids to a Traccar report in one request', async () => {
  for (const f of (await readdir(new URL('assets/', root))).filter(f => f.endsWith('.js'))) {
    const src = await readFile(new URL('assets/' + f, root), 'utf8');
    const bad = src.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => /B\.api\('\/reports\/[^']+',\s*\{\s*query:\s*\{[^}]*deviceId:\s*[^,}]*\.map\(/.test(l));
    assert.deepEqual(bad, [], f + ': use B.apiMany for reports on many vehicles');
  }
});
