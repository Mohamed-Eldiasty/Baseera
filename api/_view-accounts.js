// Company accounts (phase 7): subscriptions, the monthly billing run, onboarding progress and support SLA.
//   GET                                   administrator: every company with its subscription, vehicles, onboarding, SLA and unpaid invoices,
//                                         plus totals (MRR, ARR). Company admin (tenant_admin): their own company only.
//   POST {op:'saveSubscription', subscription:{id?, tenantId, planId, cycle, status, unitPrice, vehicleLimit, startDate, endDate, trialEndsAt, notes}}
//   POST {op:'billPreview', month:'YYYY-MM'}            what the billing run would issue, and why each company is skipped
//   POST {op:'billIssue', month:'YYYY-MM', tenantIds?}  issues those invoices. One subscription invoice per company per month.
//   POST {op:'saveSla', sla:{urgent|high|normal:{responseH, resolveH}}}
// All POST operations are for administrators. Invoices are VAT invoices numbered like the others; they are not ZATCA e-invoices.
import { base, readBody } from './_lib.js';
import { storeReady, transaction } from './_store.js';
import { roleOf, canSeeInvoices } from './_roles.js';
import { Bad, whoAmI, traccarRead, fail } from './_auth.js';
import { clean } from './_registry.js';
import { cleanSubscription, invoiceFor, mrrOf, currentSubscription, onboarding, cleanSla, ticketSla, slaSummary, validMonth, SLA_DEFAULT } from './_commercial.js';
import { riyadhYear } from './_money.js';

const r2 = x => Math.round(x * 100) / 100;

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!base()) return res.status(503).json({ error: 'The tracking server is not configured' });
  if (!storeReady()) return res.status(503).json({ error: 'store-not-configured' });
  try {
    const me = await whoAmI(req), admin = !!me.administrator;
    const co = admin ? null : await transaction(me.id, t => t.membership(me.id));
    const role = roleOf(me, co);
    if (!admin && (!co?.tenantId || role !== 'tenant_admin' || !canSeeInvoices(role))) throw new Bad('لمدير حساب الشركة فقط', 403);

    if (req.method === 'GET') return res.status(200).json(await overview(req, me, admin ? null : co.tenantId));
    if (req.method !== 'POST') throw new Bad('Method not allowed', 405);
    if (!admin) throw new Bad('للمدير فقط', 403);
    if (!/^application\/json/i.test(req.headers['content-type'] || '')) throw new Bad('JSON only', 415);
    const b = await readBody(req);
    const ops = { saveSubscription, billPreview: b => bill(b, me, false), billIssue: b => bill(b, me, true), saveSla };
    if (!Object.hasOwn(ops, b.op)) throw new Bad('unknown op');
    return res.status(200).json(await ops[b.op](b, me));
  } catch (e) { return fail(res, e, 'accounts'); }
}

async function saveSubscription(b, me) {
  const v = cleanSubscription(b.subscription || {}), subId = clean.optId(b.subscription?.id), tenantId = clean.optId(b.subscription?.tenantId);
  if (!tenantId) throw new Bad('اختر الشركة');
  return transaction(me.id, async t => {
    if (!(await t.tenants(tenantId)).length) throw new Bad('الشركة غير موجودة');
    const others = (await t.rows('subscriptions', { tenantId })).filter(s => s.id !== subId && s.status !== 'cancelled');
    if (v.status !== 'cancelled' && others.length) throw new Bad('للشركة اشتراك قائم: عدّله أو ألغِه أولًا', 409);
    if (!subId) return { ok: true, subscription: await t.insert('subscriptions', { ...v, tenantId }) };
    const prev = await t.row('subscriptions', subId);
    if (!prev || prev.tenantId !== tenantId) throw new Bad('غير موجود', 404);
    return { ok: true, subscription: await t.update('subscriptions', subId, v) };
  });
}

async function saveSla(b, me) {
  const sla = cleanSla(b.sla);
  await transaction(me.id, async t => t.set('config', 'sla', sla, {}, await t.get('config', 'sla')));
  return { ok: true, sla };
}

// The billing run. Preview and issue use the same rules; issue skips a company that already has its subscription invoice for the month.
async function bill(b, me, issue) {
  if (!validMonth(b.month)) throw new Bad('invalid month');
  const only = Array.isArray(b.tenantIds) ? new Set(b.tenantIds.map(Number)) : null;
  return transaction(me.id, async t => {
    // Two clicks at the same moment must not both issue the month (review finding 6): the second run waits, then finds the first one's invoices.
    if (issue) await t.lock('billing-run');
    const plans = await t.get('config', 'plans'), lines = [];
    // A tax invoice needs the seller's VAT number (review finding 75): without it the run issues nothing and says why
    const noVat = !/^\d{15}$/.test((await t.get('config', 'settings'))?.vatNo || '');
    for (const tenant of await t.tenants()) {
      if (only && !only.has(tenant.id)) continue;
      if (tenant.status === 'suspended') { lines.push({ tenantId: tenant.id, name: tenant.name, skip: 'company suspended' }); continue; }
      const sub = currentSubscription(await t.rows('subscriptions', { tenantId: tenant.id }));
      if (!sub) { lines.push({ tenantId: tenant.id, name: tenant.name, skip: 'no subscription' }); continue; }
      const activeDevices = (await t.rows('devices', { tenantId: tenant.id, status: 'active' })).length;
      const line = { name: tenant.name, ...invoiceFor({ tenant, sub, plans, activeDevices, month: b.month }) };
      if (line.invoice) {
        // Any invoice of the company for the month counts, one issued by hand too (review finding 75)
        const already = (await t.all('invoices', { tenant: tenant.id, owners: [] })).find(i => i.month === b.month);
        if (already && already.source !== 'subscription') { lines.push({ tenantId: tenant.id, name: tenant.name, skip: 'already invoiced by hand', no: already.no }); continue; }
        if (already) { lines.push({ tenantId: tenant.id, name: tenant.name, skip: 'already invoiced', no: already.no }); continue; }
        if (noVat) { lines.push({ tenantId: tenant.id, name: tenant.name, skip: 'seller VAT number missing' }); continue; }
        if (issue) for (;;) { // same numbering as invoices issued by hand: no gaps, no duplicates
          const inv = { no: 'INV-' + riyadhYear() + '-' + String(await t.next('invoice')).padStart(5, '0'), ...line.invoice, customerUserId: null };
          if (await t.add('invoices', inv.no, inv, { tenant: tenant.id })) { line.invoice = inv; break; }
        }
      }
      lines.push(line);
    }
    const issued = lines.filter(l => l.invoice);
    return { ok: true, month: b.month, issued: issue, lines, total: r2(issued.reduce((s, l) => s + l.invoice.total, 0)),
      note: 'VAT invoices from the platform. They are not ZATCA (FATOORA) e-invoices.' };
  });
}

async function overview(req, me, tenantOnly) {
  const data = await transaction(me.id, async t => {
    const tenants = await t.tenants(tenantOnly || undefined), plans = await t.get('config', 'plans');
    const sla = { ...SLA_DEFAULT, ...(await t.get('config', 'sla') || {}) };
    const rows = [];
    for (const tenant of tenants) {
      const subs = await t.rows('subscriptions', { tenantId: tenant.id }), sub = currentSubscription(subs);
      const assets = await t.rows('assets', { tenantId: tenant.id }), devices = await t.rows('devices', { tenantId: tenant.id });
      const owners = tenant.members.map(m => m.userId);
      const invoices = await t.all('invoices', { tenant: tenant.id, owners }), tickets = await t.all('tickets', { tenant: tenant.id, owners });
      rows.push({ tenant, sub, subs, plans, assets, devices, invoices, tickets, sla });
    }
    return { rows, sla };
  });
  // Last report time of each Traccar device, for the "reporting" onboarding step. Unknown when Traccar cannot be read.
  let lastUpdates = null;
  try { lastUpdates = Object.fromEntries((await traccarRead(req, '/devices' + (me.administrator ? '?all=true' : ''))).map(d => [d.id, d.lastUpdate])); } catch {}
  const now = Date.now();
  const companies = data.rows.map(({ tenant, sub, subs, plans, assets, devices, invoices, tickets, sla }) => {
    const byStatus = {}; for (const d of devices) byStatus[d.status] = (byStatus[d.status] || 0) + 1;
    const active = byStatus.active || 0, unpaid = invoices.filter(i => !i.paid);
    const sl = tickets.map(x => ({ ...ticketSla(x, sla, now), open: x.status !== 'closed' }));
    return {
      id: tenant.id, name: tenant.name, status: tenant.status, crNo: tenant.crNo, vatNo: tenant.vatNo,
      members: tenant.members.length, admins: tenant.members.filter(m => m.role === 'tenant_admin').length,
      subscription: sub, history: subs.length,
      trialEnded: sub?.status === 'trial' && !!sub.trialEndsAt && sub.trialEndsAt < new Date(now).toISOString().slice(0, 10), // switch it to active or cancel it: trials are never billed
      // A warning a week ahead, so a trial is switched to active before it runs out unbilled (review finding 7)
      trialEndsSoon: sub?.status === 'trial' && !!sub.trialEndsAt && sub.trialEndsAt >= new Date(now).toISOString().slice(0, 10)
        && sub.trialEndsAt <= new Date(now + 7 * 864e5).toISOString().slice(0, 10),
      vehicles: assets.length, devices: byStatus, billableVehicles: active,
      vehicleLimit: sub?.vehicleLimit ?? null, overLimit: sub?.vehicleLimit != null && active > sub.vehicleLimit,
      mrr: sub ? mrrOf(sub, plans, active) : 0,
      onboarding: onboarding({ tenant, sub, assets, devices, lastUpdates, now }),
      invoices: { unpaid: unpaid.length, unpaidTotal: r2(unpaid.reduce((s, i) => s + (i.total || 0), 0)), oldestUnpaidMonth: unpaid.map(i => i.month).sort()[0] || null },
      support: { open: tickets.filter(x => x.status !== 'closed').length, ...slaSummary(sl), tickets: sl.filter(x => x.open) },
    };
  });
  const mrr = r2(companies.reduce((s, c) => s + c.mrr, 0));
  return { companies, sla: data.sla, traccarChecked: lastUpdates != null,
    totals: tenantOnly ? undefined : { companies: companies.length, active: companies.filter(c => c.status === 'active').length,
      trials: companies.filter(c => c.subscription?.status === 'trial').length,
      trialsEnded: companies.filter(c => c.trialEnded).length, trialsEndingSoon: companies.filter(c => c.trialEndsSoon).length, mrr, arr: r2(mrr * 12),
      billableVehicles: companies.reduce((s, c) => s + c.billableVehicles, 0), unpaidTotal: r2(companies.reduce((s, c) => s + c.invoices.unpaidTotal, 0)),
      onboardingIncomplete: companies.filter(c => !c.onboarding.complete).length, slaBreachedOpen: companies.reduce((s, c) => s + c.support.breachedOpen, 0) } };
}
