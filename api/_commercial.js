// Commercial rules (phase 7): subscriptions per company, the monthly billing run, onboarding steps and support SLA.
// Pure functions: no store, no network. Definitions are in docs/BASEERA_ARCHITECTURE.md, "Commercial (phase 7)".
import { Bad } from './_auth.js';
import { clean } from './_registry.js';
import { amounts, toHalalas } from './_money.js';

export const CYCLES = { monthly: 1, quarterly: 3, yearly: 12 };
export const SUB_STATUSES = ['trial', 'active', 'past_due', 'suspended', 'cancelled'];
export const BILLABLE = ['active', 'past_due'];     // subscriptions that produce an invoice
export const VAT_RATE = 0.15;
// Hours from a ticket's creation to the first staff response and to closing it, by priority (calendar hours).
export const SLA_DEFAULT = { urgent: { responseH: 2, resolveH: 24 }, high: { responseH: 4, resolveH: 48 }, normal: { responseH: 8, resolveH: 72 } };

const r2 = x => Math.round(x * 100) / 100;
const monthIndex = m => { const [y, mo] = m.split('-').map(Number); return y * 12 + mo - 1; };
export const validMonth = m => typeof m === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
const monthOf = d => d ? String(d).slice(0, 7) : null;

export function cleanSubscription(v) {
  const s = {
    planId: clean.text(v.planId, 40), cycle: v.cycle ?? 'monthly', status: v.status ?? 'trial',
    unitPrice: v.unitPrice == null || v.unitPrice === '' ? null : Number(v.unitPrice),
    vehicleLimit: v.vehicleLimit == null || v.vehicleLimit === '' ? null : Number(v.vehicleLimit),
    startDate: clean.date(v.startDate), endDate: clean.date(v.endDate), trialEndsAt: clean.date(v.trialEndsAt), notes: clean.text(v.notes, 1000),
  };
  if (!Object.hasOwn(CYCLES, s.cycle)) throw new Bad('دورة الفوترة غير صحيحة');
  if (!SUB_STATUSES.includes(s.status)) throw new Bad('حالة الاشتراك غير صحيحة');
  if (s.unitPrice != null && !(Number.isFinite(s.unitPrice) && s.unitPrice >= 0 && s.unitPrice <= 1e6)) throw new Bad('سعر الوحدة غير صحيح');
  if (s.vehicleLimit != null && !(Number.isInteger(s.vehicleLimit) && s.vehicleLimit >= 1 && s.vehicleLimit <= 100000)) throw new Bad('حد المركبات غير صحيح');
  if (!s.startDate) throw new Bad('تاريخ البداية مطلوب');
  if (s.endDate && s.endDate < s.startDate) throw new Bad('تاريخ النهاية قبل البداية');
  if (s.status === 'trial' && !s.trialEndsAt) throw new Bad('حدد نهاية الفترة التجريبية');
  return s;
}

// The price per vehicle per month: the subscription's own price, or its plan's price from the plans list.
export function unitPriceOf(sub, plans) {
  if (sub.unitPrice != null) return sub.unitPrice;
  const p = (Array.isArray(plans) ? plans : []).find(x => x.id === sub.planId);
  return p ? p.price : null;
}

// Whether a subscription is billed for this month, and why not. Each cycle is billed in advance in its first month.
// Cycles count from the first month after the trial, not from the start date (review finding 7: a yearly customer who began
// with a two-week trial in January was next billed the January after, so the first year was free).
export function dueThisMonth(sub, month) {
  const m = monthIndex(month), trialEnd = sub.trialEndsAt ? monthIndex(monthOf(sub.trialEndsAt)) : null;
  if (sub.status === 'trial') return trialEnd != null && m > trialEnd ? 'trial ended: switch it to active or cancel it' : 'in trial';
  if (!BILLABLE.includes(sub.status)) return 'subscription ' + sub.status;
  const start = monthIndex(monthOf(sub.startDate)), first = trialEnd != null ? Math.max(start, trialEnd + 1) : start;
  if (m < start) return 'starts later';
  if (sub.endDate && m > monthIndex(monthOf(sub.endDate))) return 'ended';
  if (m < first) return 'in trial';
  if ((m - first) % CYCLES[sub.cycle]) return 'not a billing month for this cycle';
  return null;
}

// One invoice line for a company and month. Billable vehicles = devices of the company in status "active".
export function invoiceFor({ tenant, sub, plans, activeDevices, month }) {
  const why = dueThisMonth(sub, month);
  const unit = unitPriceOf(sub, plans);
  if (why) return { tenantId: tenant.id, skip: why };
  if (unit == null) return { tenantId: tenant.id, skip: 'no price: set a unit price or a plan with a price' };
  if (!activeDevices) return { tenantId: tenant.id, skip: 'no active devices' };
  const months = CYCLES[sub.cycle], qty = activeDevices * months, { sub: sub_, vat, total } = amounts(unit, qty);
  const plan = (Array.isArray(plans) ? plans : []).find(x => x.id === sub.planId)?.name || sub.planId || '';
  return { tenantId: tenant.id, invoice: {
    date: new Date().toISOString(), customer: tenant.name, customerVat: tenant.vatNo || '', month, plan,
    unit, qty, sub: sub_, vat, total, paid: false,
    tenantId: tenant.id, subscriptionId: sub.id, cycle: sub.cycle, vehicles: activeDevices, months,
    overLimit: sub.vehicleLimit != null && activeDevices > sub.vehicleLimit,
    source: 'subscription', einvoice: false } };
}

// Monthly recurring revenue of one subscription, before VAT.
export const mrrOf = (sub, plans, activeDevices) => BILLABLE.includes(sub.status) ? toHalalas(unitPriceOf(sub, plans) || 0) * activeDevices / 100 : 0;

// The current subscription: the latest one that is not cancelled.
export const currentSubscription = subs => [...subs].filter(s => s.status !== 'cancelled').sort((a, b) => b.id - a.id)[0] || null;

// Onboarding steps for one company. A step is true, false, or null when it could not be checked.
export function onboarding({ tenant, sub, assets, devices, lastUpdates, now = Date.now() }) {
  const reporting = lastUpdates == null ? null
    : devices.some(d => d.traccarId && lastUpdates[d.traccarId] && now - Date.parse(lastUpdates[d.traccarId]) < 24 * 3600000);
  const steps = {
    company: !!(tenant.crNo && tenant.vatNo),
    admin: tenant.members.some(m => m.role === 'tenant_admin'),
    subscription: !!sub && ['trial', 'active'].includes(sub.status),
    vehicles: assets.length > 0,
    devices: devices.some(d => ['installed', 'active'].includes(d.status)),
    reporting,
  };
  const known = Object.values(steps).filter(x => x !== null);
  return { steps, done: known.filter(Boolean).length, total: Object.keys(steps).length, complete: Object.values(steps).every(x => x === true) };
}

export function cleanSla(v) {
  const out = {};
  for (const p of Object.keys(SLA_DEFAULT)) {
    const x = v?.[p] || {}, responseH = Number(x.responseH ?? SLA_DEFAULT[p].responseH), resolveH = Number(x.resolveH ?? SLA_DEFAULT[p].resolveH);
    if (![responseH, resolveH].every(h => Number.isFinite(h) && h > 0 && h <= 2000) || resolveH < responseH) throw new Bad('أهداف مستوى الخدمة غير صحيحة');
    out[p] = { responseH, resolveH };
  }
  return out;
}

// One ticket against its targets. Times are calendar hours. A ticket the customer closed before any staff response has no response result.
export function ticketSla(ticket, targets, now = Date.now()) {
  const tg = targets[ticket.priority] || targets.normal, created = Date.parse(ticket.createdAt || ticket.date);
  if (!Number.isFinite(created)) return { id: ticket.id, response: null, resolve: null };
  const judge = (at, h) => {
    const due = created + h * 3600000;
    if (at) return Date.parse(at) <= due ? 'met' : 'breached';
    return now > due ? 'breached' : 'pending';
  };
  const withdrawn = ticket.status === 'closed' && !ticket.respondedAt;
  return { id: ticket.id, priority: ticket.priority, tenantId: ticket.tenantId ?? null,
    response: withdrawn ? null : judge(ticket.respondedAt, tg.responseH),
    resolve: judge(ticket.status === 'closed' ? (ticket.closedAt || null) : null, tg.resolveH) };
}

// Share of finished results that met their target; pending ones are not counted yet.
export function slaSummary(results) {
  const pct = k => { const done = results.filter(r => r[k] === 'met' || r[k] === 'breached'); return done.length ? r2(done.filter(r => r[k] === 'met').length / done.length * 100) : null; };
  return { tickets: results.length, responseMet: pct('response'), resolveMet: pct('resolve'),
    breachedOpen: results.filter(r => (r.response === 'breached' || r.resolve === 'breached') && r.open).length };
}
