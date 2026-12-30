// Regulatory readiness report (phase 8). Read only.
//   GET   administrator: every company; company admin or fleet manager: their own company.
// Returns, per company and vehicle, which registration and tracking facts are present and valid in our data.
// No regulator integration is built: it needs the official specification and approval first (docs/REGULATORY_READINESS.md).
import { base } from './_lib.js';
import { storeReady, transaction } from './_store.js';
import { roleOf } from './_roles.js';
import { Bad, whoAmI, traccarRead, fail } from './_auth.js';
import { companyChecks, vehicleChecks } from './_readiness.js';

const READERS = ['super_admin', 'tenant_admin', 'fleet_manager'];
export const INTEGRATION = { status: 'not built',
  note: 'No connection to any regulator exists. It will be built only from the official specification, after approval. These checks cover our own data.' };

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!base()) return res.status(503).json({ error: 'The tracking server is not configured' });
  if (!storeReady()) return res.status(503).json({ error: 'store-not-configured' });
  try {
    if (req.method !== 'GET') throw new Bad('Method not allowed', 405);
    const me = await whoAmI(req), admin = !!me.administrator;
    const co = admin ? null : await transaction(me.id, t => t.membership(me.id));
    if (!READERS.includes(roleOf(me, co)) || (!admin && !co?.tenantId)) throw new Bad('غير مصرّح', 403);
    const data = await transaction(me.id, async t => {
      const out = [];
      for (const tenant of await t.tenants(admin ? undefined : co.tenantId))
        out.push({ tenant, assets: await t.rows('assets', { tenantId: tenant.id }), devices: await t.rows('devices', { tenantId: tenant.id }) });
      return out;
    });
    let lastUpdates = null;
    try { lastUpdates = Object.fromEntries((await traccarRead(req, '/devices' + (admin ? '?all=true' : ''))).map(d => [d.id, d.lastUpdate])); } catch {}
    const now = Date.now();
    const companies = data.map(({ tenant, assets, devices }) => {
      const vehicles = assets.filter(a => a.status === 'active').map(a => ({ id: a.id, name: a.name, plate: a.plate, ...vehicleChecks(a, devices.filter(d => d.assetId === a.id), lastUpdates, now) }));
      const company = companyChecks(tenant);
      return { id: tenant.id, name: tenant.name, checks: company, companyReady: Object.values(company).every(v => v === 'ok'),
        vehicles, ready: vehicles.filter(v => v.ready).length, total: vehicles.length };
    });
    return res.status(200).json({ integration: INTEGRATION, traccarChecked: lastUpdates != null, companies,
      totals: { vehicles: companies.reduce((s, c) => s + c.total, 0), ready: companies.reduce((s, c) => s + c.ready, 0) } });
  } catch (e) { return fail(res, e, 'readiness'); }
}
