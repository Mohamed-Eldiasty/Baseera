// Audit log: who changed what and when. Administrators only.
//   GET ?collection=workOrders&record=WO-1&limit=100
import { base } from './_lib.js';
import { storeReady, transaction } from './_store.js';
import { Bad, whoAmI, fail } from './_auth.js';

const COLLECTIONS = ['subscriptions', 'workOrders', 'inspections', 'installs', 'tickets', 'invoices', 'leads', 'loads', 'config', 'tenants', 'memberships', 'assets', 'devices', 'sims'];

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!base()) return res.status(503).json({ error: 'The tracking server is not configured' });
  if (!storeReady()) return res.status(503).json({ error: 'store-not-configured' });
  try {
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
    const me = await whoAmI(req);
    if (!me.administrator) throw new Bad('للمدير فقط', 403);
    const q = req.query || {};
    const collection = q.collection ? String(q.collection) : undefined, record = q.record ? String(q.record).slice(0, 40) : undefined;
    if (collection && !COLLECTIONS.includes(collection)) throw new Bad('unknown collection');
    const limit = Math.min(500, Math.max(1, Number.parseInt(q.limit, 10) || 100));
    return res.status(200).json({ entries: await transaction(me.id, t => t.auditLog({ limit, collection, record })) });
  } catch (e) { return fail(res, e, 'audit'); }
}
