// Companies (tenants), their users and roles. Sign-in stays with Traccar.
//   GET                                          administrator: every company and every customer account
//                                                company user: their own company (members only for tenant_admin)
//   POST {op:'save', tenant:{id?,name,crNo,vatNo,status}}       [administrator]  create or edit a company
//   POST {op:'member', userId, tenantId, role}                  [administrator]  put a customer account in a company
//   POST {op:'member', userId, tenantId:null}                   [administrator]  take it out
import { base, readBody } from './_lib.js';
import { storeReady, transaction } from './_store.js';
import { ROLES } from './_roles.js';
import { Bad, whoAmI, traccarGet, fail } from './_auth.js';

const str = (v, n) => String(v ?? '').trim().slice(0, n);
const id = v => { const x = Number(v); if (!Number.isInteger(x) || x <= 0) throw new Bad('invalid id'); return x; };

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!base()) return res.status(503).json({ error: 'The tracking server is not configured' });
  if (!storeReady()) return res.status(503).json({ error: 'store-not-configured' });
  try {
    const me = await whoAmI(req);
    if (req.method === 'GET') {
      if (me.administrator) {
        const users = (await traccarGet(req, '/users')).filter(u => !u.administrator).map(u => ({ id: u.id, name: u.name, email: u.email, readonly: !!u.readonly, disabled: !!u.disabled }));
        return res.status(200).json({ role: 'super_admin', tenants: await transaction(me.id, t => t.tenants()), users });
      }
      const out = await transaction(me.id, async t => {
        const m = await t.membership(me.id); if (!m?.tenantId) return { role: me.readonly || m?.former ? 'viewer' : 'legacy', tenant: null };
        const [tenant] = await t.tenants(m.tenantId);
        return { role: me.readonly ? 'viewer' : m.role, tenant: m.role === 'tenant_admin' ? tenant : { ...tenant, members: undefined } };
      });
      return res.status(200).json(out);
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    if (!/^application\/json/i.test(req.headers['content-type'] || '')) throw new Bad('JSON only', 415);
    if (!me.administrator) throw new Bad('للمدير فقط', 403);
    const b = await readBody(req);
    if (b.op === 'save') {
      const v = b.tenant || {};
      const tenant = { id: v.id == null ? null : id(v.id), name: str(v.name, 160), crNo: str(v.crNo, 30).replace(/\D/g, ''), vatNo: str(v.vatNo, 15).replace(/\D/g, ''),
        status: v.status == null ? 'active' : ['active', 'suspended'].includes(v.status) ? v.status : null };
      if (!tenant.name) throw new Bad('اسم الشركة مطلوب');
      if (!tenant.status) throw new Bad('invalid status');
      const saved = await transaction(me.id, t => t.saveTenant(tenant));
      if (!saved) throw new Bad('الشركة غير موجودة', 404);
      return res.status(200).json({ ok: true, id: saved });
    }
    if (b.op === 'member') {
      const userId = id(b.userId), tenantId = b.tenantId == null ? null : id(b.tenantId);
      if (tenantId && !ROLES.includes(b.role)) throw new Bad('invalid role');
      const user = (await traccarGet(req, '/users')).find(u => u.id === userId);
      if (!user || user.administrator) throw new Bad('الحساب غير موجود أو حساب مدير');
      await transaction(me.id, async t => {
        if (tenantId && !(await t.tenants(tenantId)).length) throw new Bad('الشركة غير موجودة', 404);
        await t.setMember(userId, tenantId, tenantId ? b.role : null);
      });
      return res.status(200).json({ ok: true });
    }
    throw new Bad('unknown op');
  } catch (e) { return fail(res, e, 'tenants'); }
}
