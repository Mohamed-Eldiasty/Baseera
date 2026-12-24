// Money and calendar helpers shared by invoices and reports (review findings 15 and 16).
// Amounts are worked out in whole halalas, so 0.01 SAR never drifts with floating point.
export const VAT_PERCENT = 15;
export const toHalalas = x => Math.round(Number(x) * 100);
// Subtotal, VAT (rounded half up to the halala) and total for qty x unit price, in SAR.
export function amounts(unit, qty) {
  const subH = toHalalas(unit) * qty, vatH = Math.floor((subH * VAT_PERCENT + 50) / 100);
  return { sub: subH / 100, vat: vatH / 100, total: (subH + vatH) / 100 };
}
// Saudi Arabia keeps UTC+3 all year (no daylight saving).
export const RIYADH_OFFSET_MS = 3 * 3600e3;
export const riyadhYear = (t = Date.now()) => new Date(+new Date(t) + RIYADH_OFFSET_MS).getUTCFullYear();
// The calendar month before the one that `t` falls in, by Riyadh time: [from, to) as UTC instants, and "YYYY-MM".
export function previousRiyadhMonth(t = Date.now()) {
  const r = new Date(+new Date(t) + RIYADH_OFFSET_MS), y = r.getUTCFullYear(), m = r.getUTCMonth();
  const from = new Date(Date.UTC(y, m - 1, 1) - RIYADH_OFFSET_MS), to = new Date(Date.UTC(y, m, 1) - RIYADH_OFFSET_MS);
  return { from, to, month: new Date(Date.UTC(y, m - 1, 1)).toISOString().slice(0, 7) };
}
