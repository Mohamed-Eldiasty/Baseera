// A company's alert rules, kept on the server so they are judged round the clock (api/_rules.js, scripts/rules-worker.mjs).
//   GET                      -> {rules, canEdit, saved: when they were last saved or null, service}
//                               service: {running: the rules service asked for the rules in the last 30 minutes,
//                               missing: how many of the company's vehicles its receiver account could not read at its last check}
//                               Platform staff get {staff: true, service} with the count over all companies, and no rules.
//   POST {rules:{...}}       -> saves them [company admin, fleet manager]; {rules:null} goes back to the defaults
// Kept in business_records, collection 'config', id 'alertRules:<company>', with the company on the record, so a company only
// ever reads and changes its own. Platform staff have no company and keep the rules in their own browser, as before.
import { base, readBody } from './_lib.js';
import { storeReady, transaction } from './_store.js';
import { Bad, fail, traccarRead } from './_auth.js';
import { blockedBy, roleOf } from './_roles.js';
import { rulesOf, WORKER_KEY, WORKER_FRESH_MS, READER_KEY } from './_rules.js';

export const EDITORS = ['tenant_admin', 'fleet_manager'];
export const rulesKey = c => 'alertRules:' + c;

// What the alerts screen says about the service beside the receiver: running or not, and vehicles it cannot read
async function serviceOf(t, tenantId) {
  const w = await t.get('config', WORKER_KEY), r = await t.get('config', READER_KEY);
  const running = !!w?.seen && Date.now() - Date.parse(w.seen) < WORKER_FRESH_MS;
  const ids = new Set((Array.isArray(r?.missing) ? r.missing : []).map(Number));
  let missing = ids.size;
  if (tenantId != null) missing = (await t.rows('devices')).filter(d => d.tenantId === tenantId && ids.has(Number(d.traccarId))).length;
  return { running, missing: running ? missing : 0, checked: running ? r?.at ?? null : null };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!base()) return res.status(503).json({ error: 'The tracking server is not configured' });
  try {
    const me = await traccarRead(req, '/session');
    if (!me?.id) throw new Bad('Unauthorized', 401);
    if (!storeReady()) throw new Bad('store-not-configured', 503);
    if (me.administrator) {
      if (req.method !== 'GET') throw new Bad('قواعد التنبيه تُحفظ على الخادم من حساب الشركة', 403);
      return res.status(200).json({ staff: true, service: await transaction(me.id, t => serviceOf(t, null)) });
    }
    const co = await transaction(me.id, t => t.membership(me.id));
    const why = blockedBy(co); if (why) throw new Bad(why, 403);
    const own = co?.tenantId ?? null, role = roleOf(me, co);
    if (own == null) throw new Bad('قواعد التنبيه تُحفظ على الخادم من حساب الشركة', 403);
    const canEdit = EDITORS.includes(role);
    if (req.method === 'GET') {
      const [r, service] = await transaction(me.id, async t => [await t.get('config', rulesKey(own)), await serviceOf(t, own)]);
      return res.status(200).json({ rules: rulesOf(r?.rules), canEdit, saved: r?.date ?? null, service });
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
