import test from 'node:test';
import assert from 'node:assert/strict';
import { cycleFor, firstAdmissionCharge, upgradeCharge, anniversaryDue, bridgeCharge, alignedRenewalQuote, alignedAdmissionQuote, extraDaysCharge, unalignedDurationQuote, customDatesQuote, formatPriceBreakdown, daysInclusive, cycleConfig, effectiveCycleConfig, normalizePlanBillingCycle, proRate } from '../src/utils/billingCycle.js';

const MONTH = { mode: 'CALENDAR_MONTH', calendarBillingDay: 1 };

test('worked example: ₹1000 monthly, joins 20 Jun -> ₹367 (11 of 30 days)', () => {
  const r = firstAdmissionCharge(1000, '2026-06-20', MONTH);
  assert.deepEqual([r.amount, r.days, r.totalDays, r.to], [367, 11, 30, '2026-06-30']);
});

test('worked example: upgrade ₹1000 -> ₹1500 with 12 of 30 days left -> ₹200', () => {
  const r = upgradeCharge(1000, 1500, '2026-06-19', '2026-06-30', 30);
  assert.deepEqual([r.amount, r.remainingDays, r.kind], [200, 12, 'charge']);
});

test('worked example: same upgrade in a 31-day month -> ₹194 (12 of 31)', () => {
  const cyc = cycleFor('2026-07-20', MONTH);
  assert.equal(cyc.totalDays, 31);
  assert.equal(upgradeCharge(1000, 1500, '2026-07-20', cyc.end, cyc.totalDays).amount, 194);
});

test('worked example: 30-day cycle, join on day 10 -> ₹700 (21 of 30)', () => {
  const cfg = { mode: 'N_DAYS', cycleDays: 30, cycleAnchorDate: '2026-06-01' };
  const r = firstAdmissionCharge(1000, '2026-06-10', cfg);
  assert.deepEqual([r.amount, r.days, r.totalDays, r.to], [700, 21, 30, '2026-06-30']);
  // the next cycles keep rolling every 30 days from the anchor
  assert.deepEqual(cycleFor('2026-07-05', cfg), { start: '2026-07-01', end: '2026-07-30', totalDays: 30 });
});

test('worked example: yearly in a leap year -> ₹847 (310 of 366 days)', () => {
  const cfg = { mode: 'YEARLY', cycleAnchorDate: '2028-01-01' };
  const r = firstAdmissionCharge(1000, '2028-02-26', cfg);
  assert.deepEqual([r.amount, r.days, r.totalDays, r.to], [847, 310, 366, '2028-12-31']);
  assert.equal(cycleFor('2027-05-01', cfg).totalDays, 365);
});

test('worked example: anniversary from 31 Jan does not drift', () => {
  assert.deepEqual([1, 2, 3, 4, 13].map(n => anniversaryDue('2027-01-31', n)), ['2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31', '2028-02-29']);
  const r = firstAdmissionCharge(1000, '2027-01-31', { mode: 'ANNIVERSARY' });
  assert.equal(r.amount, 1000); assert.equal(r.prorated, false);
});

test('rounding happens once, on the final amount', () => {
  assert.equal(proRate(999, 7, 30), 233); // 233.1
  assert.equal(proRate(1000, 1, 3), 333);
  assert.equal(proRate(1000, 2, 3), 667);
});

test('downgrade gives a credit; no change gives nothing; after paid-until gives nothing', () => {
  assert.deepEqual(upgradeCharge(1500, 1000, '2026-06-19', '2026-06-30', 30).amount, -200);
  assert.equal(upgradeCharge(1500, 1000, '2026-06-19', '2026-06-30', 30).kind, 'credit');
  assert.equal(upgradeCharge(1000, 1000, '2026-06-19', '2026-06-30', 30).kind, 'none');
  assert.equal(upgradeCharge(1000, 1500, '2026-07-05', '2026-06-30', 30).amount, 0);
});

test('calendar month with billing day 15, and February', () => {
  const cfg = { mode: 'CALENDAR_MONTH', calendarBillingDay: 15 };
  assert.deepEqual(cycleFor('2026-03-10', cfg), { start: '2026-02-15', end: '2026-03-14', totalDays: 28 });
  assert.deepEqual(cycleFor('2028-02-01', MONTH), { start: '2028-02-01', end: '2028-02-29', totalDays: 29 });
  assert.equal(firstAdmissionCharge(1000, '2026-06-01', MONTH).prorated, false);
});

test('bridge for an owner-chosen migration starts the day after the stored expiry', () => {
  const b = bridgeCharge(1000, '2026-06-19', MONTH);
  assert.deepEqual([b.from, b.to, b.days, b.amount], ['2026-06-20', '2026-06-30', 11, 367]);
  assert.equal(bridgeCharge(1000, '2026-06-30', MONTH).aligned, true);
  assert.equal(bridgeCharge(1000, '2026-06-30', { mode: 'ANNIVERSARY' }), null);
});

test('config defaults and day counting', () => {
  assert.equal(cycleConfig({}).mode, 'ANNIVERSARY');
  assert.equal(cycleConfig({ billingCycleMode: 'N_DAYS', cycleDays: '0' }).cycleDays, 30);
  assert.equal(daysInclusive('2026-06-20', '2026-06-30'), 11);
});

test('plan duration type overrides the library cycle and keeps the library default when absent', () => {
  const library = { billingCycleMode: 'ANNIVERSARY', cycleDays: 30 };
  assert.equal(effectiveCycleConfig(library, {}).mode, 'ANNIVERSARY');
  assert.equal(effectiveCycleConfig(library, { name: 'Old plan' }).mode, 'ANNIVERSARY');
  const plan = { billingCycle: { mode: 'N_DAYS', cycleDays: 10, cycleAnchorDate: '2026-06-01' } };
  const cfg = effectiveCycleConfig(library, plan);
  assert.equal(cfg.mode, 'N_DAYS');
  assert.equal(cfg.cycleDays, 10);
  const partial = effectiveCycleConfig(
    { billingCycleMode: 'CALENDAR_MONTH', cycleDays: 21, calendarBillingDay: 5 },
    { billingCycle: { mode: 'N_DAYS' } },
  );
  assert.equal(partial.mode, 'N_DAYS');
  assert.equal(partial.cycleDays, 21);
  const stored = normalizePlanBillingCycle({ mode: 'CALENDAR_MONTH', calendarBillingDay: 40 });
  assert.deepEqual(stored, { mode: 'CALENDAR_MONTH', calendarBillingDay: 28 });
  assert.equal(normalizePlanBillingCycle({ mode: 'WEEKLY' }), null);
});

test('admission align prorates to the cycle end, and add months extends it', () => {
  const onlyGap = alignedAdmissionQuote(2000, '2026-11-25', MONTH, 0);
  assert.deepEqual(
    [onlyGap.amount, onlyGap.days, onlyGap.totalDays, onlyGap.start, onlyGap.end],
    [400, 6, 30, '2026-11-25', '2026-11-30'],
  );
  const plusOne = alignedAdmissionQuote(2000, '2026-11-25', MONTH, 1);
  assert.deepEqual([plusOne.amount, plusOne.start, plusOne.end], [2400, '2026-11-25', '2026-12-31']);
  const plusTwo = alignedAdmissionQuote(2000, '2026-11-25', MONTH, 2);
  assert.deepEqual([plusTwo.amount, plusTwo.end], [4400, '2027-01-31']);
  assert.equal(alignedAdmissionQuote(2000, '2026-11-01', MONTH, 0), null);
  assert.equal(alignedAdmissionQuote(2000, '2026-11-25', { mode: 'ANNIVERSARY' }, 0), null);
});

test('renew align quote matches 19/31 of 2000, and plus one month adds the full fee', () => {
  const onlyGap = alignedRenewalQuote(2000, '2026-12-12', MONTH, 0);
  assert.deepEqual([onlyGap.amount, onlyGap.days, onlyGap.end], [1226, 19, '2026-12-31']);
  const plusOne = alignedRenewalQuote(2000, '2026-12-12', MONTH, 1);
  assert.deepEqual([plusOne.amount, plusOne.end], [3226, '2027-01-31']);
});

test('(a) admission 25 Nov + align + 1 Month -> 25 Nov-31 Dec, 2400', () => {
  const quote = alignedAdmissionQuote(2000, '2026-11-25', MONTH, 1, 0);
  assert.deepEqual([quote.start, quote.end, quote.amount], ['2026-11-25', '2026-12-31', 2400]);
});

test('(d) extra days charge uses the calendar month of those days', () => {
  const only = extraDaysCharge(2000, '2026-12-01', 5);
  assert.deepEqual([only.from, only.to, only.days], ['2026-12-01', '2026-12-05', 5]);
  assert.equal(only.amount, Math.round((5 * 2000) / 31));
});

test('custom dates 25 Nov 2026-4 Feb 2027: 2 months then leftover days, rounded once', () => {
  const quote = customDatesQuote(2000, '2026-11-25', '2027-02-04');
  assert.equal(quote.months, 2);
  assert.equal(quote.monthEnd, '2027-01-24');
  assert.deepEqual([quote.daysCharge.from, quote.daysCharge.to, quote.daysCharge.days], ['2027-01-25', '2027-02-04', 11]);
  const raw = 4000 + (7 * 2000) / 31 + (4 * 2000) / 28;
  assert.equal(quote.amount, Math.round(raw));
  assert.equal(quote.end, '2027-02-04');
  assert.match(formatPriceBreakdown(quote), /2 months \(2026-11-25 to 2027-01-24\)/);
});
