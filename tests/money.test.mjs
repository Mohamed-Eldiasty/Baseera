// Review findings 15 and 16: amounts in whole halalas, and months and invoice years by Riyadh time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { amounts, riyadhYear, previousRiyadhMonth } from '../api/_money.js';
import { invoiceFor, mrrOf } from '../api/_commercial.js';

test('invoice amounts match integer halala arithmetic for every price and fleet size (review finding 16)', () => {
  const ten = { id: 1, name: 'A', vatNo: '' }, S = u => ({ id: 1, cycle: 'monthly', status: 'active', unitPrice: u, startDate: '2026-01-01', endDate: null, trialEndsAt: null });
  let bad = 0;
  for (let h = 1; h <= 20000; h++) for (const n of [1, 3, 7, 13, 47, 745, 800]) {
    const sub = h * n, vat = Math.floor((sub * 15 + 50) / 100), a = amounts(h / 100, n);
    const i = invoiceFor({ tenant: ten, sub: S(h / 100), plans: [], activeDevices: n, month: '2026-02' }).invoice;
    if (Math.round(a.vat * 100) !== vat || Math.round(a.total * 100) !== sub + vat || Math.round(i.total * 100) !== sub + vat || Math.round(i.sub * 100) !== sub) bad++;
  }
  assert.equal(bad, 0);
  assert.deepEqual(amounts(45.5, 800), { sub: 36400, vat: 5460, total: 41860 });
  assert.equal(mrrOf({ status: 'active', unitPrice: 0.07 }, [], 3), 0.21);
});

test('invoice years and the monthly report use Riyadh time (review finding 15)', () => {
  assert.equal(riyadhYear('2026-12-31T21:30:00Z'), 2027, '00:30 on 1 January in Riyadh');
  assert.equal(riyadhYear('2026-12-31T20:59:00Z'), 2026);
  const p = previousRiyadhMonth('2027-01-01T00:05:00Z'); // the cron on 1 January, 3:05 AM Riyadh
  assert.equal(p.month, '2026-12');
  assert.equal(p.from.toISOString(), '2026-11-30T21:00:00.000Z');
  assert.equal(p.to.toISOString(), '2026-12-31T21:00:00.000Z');
  assert.equal(previousRiyadhMonth('2026-02-28T22:00:00Z').month, '2026-02', '1 March 1 AM Riyadh reports February');
});
