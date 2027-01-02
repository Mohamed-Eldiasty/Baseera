// A company's alert rules, kept on the server so they are judged round the clock (api/_rules.js, scripts/rules-worker.mjs).
//   GET                      -> {rules, canEdit, saved: when they were last saved or null}
//   POST {rules:{...}}       -> saves them [company admin, fleet manager]; {rules:null} goes back to the defaults
// Kept in business_records, collection 'config', id 'alertRules:<company>', with the company on the record, so a company only
// ever reads and changes its own. Platform staff have no company and keep the rules in their own browser, as before.
import { base, readBody } from './_lib.js';
import { storeReady, transaction } from './_store.js';
import { Bad, fail, traccarRead } from './_auth.js';
import { blockedBy, roleOf } from './_roles.js';
import { rulesOf } from './_rules.js';

export const EDITORS = ['tenant_admin', 'fleet_manager'];
export const rulesKey = c => 'alertRules:' + c;

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!base()) return res.status(503).json({ error: 'The tracking server is not configured' });
  try {
    const me = await traccarRead(req, '/session');
    if (!me?.id) throw new Bad('Unauthorized', 401);
    if (!storeReady()) throw new Bad('store-not-configured', 503);
    if (me.administrator) throw new Bad('قواعد التنبيه تُحفظ على الخادم من حساب الشركة', 403);
    const co = await transaction(me.id, t => t.membership(me.id));
    const why = blockedBy(co); if (why) throw new Bad(why, 403);
    const own = co?.tenantId ?? null, role = roleOf(me, co);
    if (own == null) throw new Bad('قواعد التنبيه تُحفظ على الخادم من حساب الشركة', 403);
    const canEdit = EDITORS.includes(role);
    if (req.method === 'GET') {
      const r = await transaction(me.id, t => t.get('config', rulesKey(own)));
      return res.status(200).json({ rules: rulesOf(r?.rules), canEdit, saved: r?.date ?? null });
    }
    if (req.method !== 'POST') throw new Bad('Method not allowed', 405);
    if (!canEdit) throw new Bad('قواعد التنبيه يحددها مدير حساب الشركة أو مدير الأسطول', 403);
    const b = await readBody(req);
    if (!b || !('rules' in b) || (b.rules !== null && (typeof b.rules !== 'object' || Array.isArray(b.rules)))) throw new Bad('invalid rules');
    const rules = b.rules === null ? null : rulesOf(b.rules), date = new Date().toISOString();
    await transaction(me.id, async t => {
      const id = rulesKey(own), prev = await t.get('config', id);
      await t.set('config', id, { id, rules, date, by: me.id }, { tenant: own }, prev);
    });
    return res.status(200).json({ ok: true, rules: rulesOf(rules), saved: date });
  } catch (e) { return fail(res, e); }
}
