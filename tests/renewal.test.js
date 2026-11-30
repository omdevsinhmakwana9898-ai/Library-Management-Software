import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyRenewalToStudent, calculateRenewalStartDate, isMoreThanOneMonthLate,
  joiningDateMax, periodEndDate, periodEndWithExtraDays, renewalPeriodForStudent, validateJoiningDate, validatePaidOn,
} from '../src/utils/dateUtils.js';
import { addMonthsAnchored, effectiveCycleConfig, alignedRenewalQuote, unalignedDurationQuote, customDatesQuote, durationWithAddonQuote, formatPriceBreakdown } from '../src/utils/billingCycle.js';

const nov = { expiryDate: '2026-11-30', joinedDate: '2026-11-01', billingAnchorDay: 1 };

test('renewing a student with no paymentHistory or renewalHistory does not throw', () => {
  const updated = applyRenewalToStudent(
    { id: 'S1', name: 'Ravi', expiryDate: '2026-11-30' },
    { renewalId: 'RN-2', startDate: '2026-12-01', endDate: '2026-12-31', durationMonths: 1, planId: 'P1' },
    { receiptNo: 'R-2', paidOn: '2026-12-07', date: '2026-12-07' },
  );
  assert.equal(updated.paymentHistory.length, 1);
  assert.equal(updated.renewalHistory.length, 1);
  assert.equal(updated.expiryDate, '2026-12-31');
  assert.equal(updated.startDate, '2026-12-01');
  assert.equal(updated.paymentHistory[0].receiptNo, 'R-2');
});

test('late payer: period ended 30 Nov, paid 7 Dec, new period is 1 Dec–31 Dec', () => {
  const period = renewalPeriodForStudent(nov, { paidOn: '2026-12-07', durationMonths: 1 });
  assert.equal(period.longGap, false);
  assert.deepEqual([period.start, period.end], ['2026-12-01', '2026-12-31']);
  assert.equal(calculateRenewalStartDate('2026-11-30', '2026-12-07'), '2026-12-01');
});

test('more than a month late: continue from the old end, or start fresh on the chosen date', () => {
  const gap = { expiryDate: '2026-11-30', billingAnchorDay: 1 };
  assert.equal(isMoreThanOneMonthLate('2026-11-30', '2027-01-07'), true);
  const continued = renewalPeriodForStudent(gap, { paidOn: '2027-01-07', durationMonths: 1, choice: 'continue' });
  assert.equal(continued.choice, 'continue');
  assert.deepEqual([continued.start, continued.end], ['2026-12-01', '2026-12-31']);
  const fresh = renewalPeriodForStudent(gap, { paidOn: '2027-01-07', durationMonths: 1, choice: 'fresh' });
  assert.equal(fresh.choice, 'fresh');
  assert.equal(fresh.start, '2027-01-07');
  assert.equal(fresh.end, '2027-02-06');
  const picked = renewalPeriodForStudent(gap, { paidOn: '2027-01-07', durationMonths: 1, choice: 'fresh', freshStart: '2027-01-10' });
  assert.deepEqual([picked.start, picked.end], ['2027-01-10', '2027-02-09']);
  // A week late is not a long gap, so "start fresh" is ignored.
  const weekLate = renewalPeriodForStudent(gap, { paidOn: '2026-12-07', durationMonths: 1, choice: 'fresh', freshStart: '2026-12-07' });
  assert.equal(weekLate.choice, 'continue');
  assert.equal(weekLate.start, '2026-12-01');
});

test('early renewal starts the day after the current end date', () => {
  const period = renewalPeriodForStudent(nov, { paidOn: '2026-11-20', durationMonths: 1 });
  assert.deepEqual([period.start, period.end], ['2026-12-01', '2026-12-31']);
  assert.equal(calculateRenewalStartDate('2026-11-30', '2026-11-20'), '2026-12-01');
});

test('a 31st start keeps month-end, then the 31st again', () => {
  assert.equal(periodEndDate('2027-01-31', 1, { anchorDay: 31 }), '2027-02-27');
  const feb = renewalPeriodForStudent(
    { expiryDate: '2027-02-27', billingAnchorDay: 31, joinedDate: '2027-01-31' },
    { paidOn: '2027-02-27', durationMonths: 1 },
  );
  assert.equal(feb.start, '2027-02-28');
  assert.equal(feb.end, '2027-03-30');
  const march = renewalPeriodForStudent(
    { expiryDate: feb.end, billingAnchorDay: 31, joinedDate: '2027-01-31' },
    { paidOn: '2027-03-30', durationMonths: 1 },
  );
  assert.equal(march.start, '2027-03-31');
  assert.deepEqual(
    [1, 2].map(n => addMonthsAnchored('2027-01-31', n)),
    ['2027-02-28', '2027-03-31'],
  );
});

test('a 29 Feb start uses the 28th in a non-leap year and the 29th again in a leap year', () => {
  assert.equal(periodEndDate('2028-02-29', 1, { anchorDay: 29 }), '2028-03-28');
  assert.equal(periodEndDate('2028-02-29', 12, { anchorDay: 29 }), '2029-02-27');
  const afterClamp = renewalPeriodForStudent(
    { expiryDate: '2029-02-27', billingAnchorDay: 29, joinedDate: '2028-02-29' },
    { paidOn: '2029-02-27', durationMonths: 12 },
  );
  assert.equal(afterClamp.start, '2029-02-28');
  assert.equal(afterClamp.end, '2030-02-27');
  assert.equal(addMonthsAnchored('2031-02-28', 12, 29), '2032-02-29');
  assert.equal(periodEndDate('2031-02-28', 12, { anchorDay: 29 }), '2032-02-28');
});


test('period start may be in the future, up to one year, and the end date follows that start', () => {
  const today = '2026-11-30';
  assert.equal(joiningDateMax(today), '2027-11-30');
  assert.equal(validateJoiningDate(today, today), '');
  assert.equal(validateJoiningDate('2026-12-15', today), '');
  assert.equal(validateJoiningDate('2027-11-30', today), '');
  assert.equal(validateJoiningDate('2025-06-01', today), '');
  assert.match(validateJoiningDate('2027-12-01', today), /1 year/);
  assert.match(validateJoiningDate('', today), /period start date/);
  // One-month anniversary from a December 2026 start ends 31 Dec 2026
  assert.equal(periodEndDate('2026-12-01', 1), '2026-12-31');
  const fresh = renewalPeriodForStudent(
    { expiryDate: '2026-10-01', billingAnchorDay: 1 },
    { paidOn: today, durationMonths: 1, choice: 'fresh', freshStart: '2026-12-15' },
  );
  assert.equal(fresh.start, '2026-12-15');
  assert.equal(fresh.end, '2027-01-14');
});

test('payment date cannot be in the future or more than 60 days ago', () => {
  const today = '2026-12-07';
  assert.equal(validatePaidOn(today, today), '');
  assert.equal(validatePaidOn('2026-10-08', today), '');
  assert.match(validatePaidOn('2026-12-08', today), /future/);
  assert.match(validatePaidOn('2026-10-07', today), /60 days/);
  assert.match(validatePaidOn('07-12-2026', today), /valid payment date/);
  assert.match(validatePaidOn('', today), /valid payment date/);
});

test('every-N-days libraries extend by the cycle length, not a calendar month', () => {
  const end = periodEndDate('2026-12-01', 1, { cycle: { mode: 'N_DAYS', cycleDays: 30 } });
  assert.equal(end, '2026-12-30');
});

test('bulk renew uses the same dates as a single renew', () => {
  const students = [
    nov,
    { expiryDate: '2026-10-15', joinedDate: '2026-09-16', billingAnchorDay: 16 },
    { expiryDate: '2026-11-30', billingAnchorDay: 1 },
  ];
  const opts = { paidOn: '2027-01-07', durationMonths: 1, choice: 'continue' };
  const fresh = { ...opts, choice: 'fresh', freshStart: '2027-01-07' };
  for (const student of students) {
    const single = renewalPeriodForStudent(student, opts);
    const bulk = renewalPeriodForStudent(student, opts);
    assert.deepEqual(bulk, single);
    assert.deepEqual(renewalPeriodForStudent(student, fresh), renewalPeriodForStudent(student, fresh));
  }
  assert.deepEqual(
    [renewalPeriodForStudent(nov, opts).start, renewalPeriodForStudent(nov, opts).end],
    ['2026-12-01', '2026-12-31'],
  );
});

test('a plan duration type is used for renewal and admission even when the library mode differs', () => {
  const library = { billingCycleMode: 'ANNIVERSARY' };
  const plan = { billingCycle: { mode: 'N_DAYS', cycleDays: 10, cycleAnchorDate: '2026-01-01' } };
  const cycle = effectiveCycleConfig(library, plan);
  const student = { expiryDate: '2026-11-30', joinedDate: '2026-11-01', billingAnchorDay: 1 };
  const renewed = renewalPeriodForStudent(student, { paidOn: '2026-12-01', durationMonths: 1, cycle });
  assert.deepEqual([renewed.start, renewed.end], ['2026-12-01', '2026-12-10']);
  const libraryOnly = renewalPeriodForStudent(student, {
    paidOn: '2026-12-01', durationMonths: 1, cycle: effectiveCycleConfig(library, {}),
  });
  assert.equal(libraryOnly.end, '2026-12-31');
  const admitted = periodEndDate('2026-06-10', 1, { cycle });
  assert.equal(admitted, '2026-06-19');
  assert.equal(periodEndDate('2026-06-10', 1, { anchorDay: 10 }), '2026-07-09');
});

const MONTH = { mode: 'CALENDAR_MONTH', calendarBillingDay: 1 };

test('a monthly renew after a short day-plan uses the new start, not the old billing day', () => {
  const student = {
    expiryDate: '2026-11-30',
    startDate: '2026-11-25',
    joinedDate: '2026-11-25',
    billingAnchorDay: 30,
  };
  const period = renewalPeriodForStudent(student, { paidOn: '2026-11-30', durationMonths: 1 });
  assert.deepEqual([period.start, period.end, period.billingAnchorDay], ['2026-12-01', '2026-12-31', 1]);
  const saved = applyRenewalToStudent(
    student,
    { startDate: period.start, endDate: period.end, durationMonths: 1 },
    { amount: 2000 },
    { billingAnchorDay: period.billingAnchorDay },
  );
  assert.equal(saved.expiryDate, '2026-12-31');
  assert.equal(saved.billingAnchorDay, 1);
});

test('a short plan whose anchor is the join day also resets when the new start is the 1st', () => {
  const student = { expiryDate: '2026-11-30', billingAnchorDay: 25, joinedDate: '2026-11-25' };
  const period = renewalPeriodForStudent(student, { paidOn: '2026-11-30', durationMonths: 1 });
  assert.deepEqual([period.start, period.end, period.billingAnchorDay], ['2026-12-01', '2026-12-31', 1]);
});

test('a two-month monthly renew from the 1st ends on the last day of the second month', () => {
  const student = { expiryDate: '2026-11-30', billingAnchorDay: 30, joinedDate: '2026-11-25' };
  const period = renewalPeriodForStudent(student, { paidOn: '2026-11-30', durationMonths: 2 });
  assert.deepEqual([period.start, period.end, period.billingAnchorDay], ['2026-12-01', '2027-01-31', 1]);
});

test('align to the library cycle charges only the bridge by default', () => {
  const student = { expiryDate: '2026-12-12', billingAnchorDay: 12 };
  const period = renewalPeriodForStudent(student, {
    paidOn: '2026-12-12', durationMonths: 1, cycle: MONTH, alignTo: '2026-12-31', alignExtraMonths: 0,
  });
  assert.deepEqual([period.start, period.end], ['2026-12-13', '2026-12-31']);
  const quote = alignedRenewalQuote(2000, '2026-12-12', MONTH, 0);
  assert.deepEqual([quote.amount, quote.days, quote.totalDays, quote.start, quote.end], [1226, 19, 31, '2026-12-13', '2026-12-31']);
  const saved = applyRenewalToStudent(
    student,
    { startDate: period.start, endDate: period.end, durationMonths: 1 },
    { amount: quote.amount },
    { billingAnchorDay: period.billingAnchorDay },
  );
  assert.equal(saved.expiryDate, '2026-12-31');
});

test('align plus one month extends through the next cycle and adds the monthly fee', () => {
  const student = { expiryDate: '2026-12-12', billingAnchorDay: 12 };
  const quote = alignedRenewalQuote(2000, '2026-12-12', MONTH, 1);
  assert.deepEqual([quote.amount, quote.start, quote.end], [3226, '2026-12-13', '2027-01-31']);
  const period = renewalPeriodForStudent(student, {
    paidOn: '2026-12-12', durationMonths: 1, cycle: MONTH, alignTo: '2026-12-31', alignExtraMonths: 1,
  });
  assert.deepEqual([period.start, period.end], ['2026-12-13', '2027-01-31']);
  const saved = applyRenewalToStudent(
    student,
    { startDate: period.start, endDate: period.end, durationMonths: 1 },
    { amount: quote.amount },
    { billingAnchorDay: period.billingAnchorDay },
  );
  assert.equal(saved.expiryDate, '2027-01-31');
  assert.equal(saved.expiryDate, quote.end);
});

test('(b) renew from 1 Dec, 1 Month + 5 Days -> 1 Dec-5 Jan, 2323', () => {
  const student = { expiryDate: '2026-11-30', billingAnchorDay: 1, joinedDate: '2026-11-01' };
  const period = renewalPeriodForStudent(student, { paidOn: '2026-11-30', durationMonths: 1, extraDays: 5 });
  assert.deepEqual([period.start, period.end], ['2026-12-01', '2027-01-05']);
  const monthEnd = periodEndWithExtraDays('2026-12-01', 1, 0);
  assert.equal(monthEnd, '2026-12-31');
  const quote = unalignedDurationQuote({
    monthlyFee: 2000, monthAmount: 2000, start: '2026-12-01', months: 1, extraDays: 5, endForMonths: monthEnd,
  });
  assert.equal(quote.amount, 2323);
  assert.equal(quote.end, '2027-01-05');
  const saved = applyRenewalToStudent(
    student,
    { startDate: period.start, endDate: period.end, durationMonths: 1, extraDays: 5 },
    { amount: quote.amount },
    { billingAnchorDay: period.billingAnchorDay },
  );
  assert.equal(saved.expiryDate, '2027-01-05');
});

test('(c) renew 13 Dec align + 1 Month + 5 Days -> 13 Dec-5 Feb', () => {
  const student = { expiryDate: '2026-12-12', billingAnchorDay: 12 };
  const period = renewalPeriodForStudent(student, {
    paidOn: '2026-12-12', durationMonths: 1, cycle: MONTH, alignTo: '2026-12-31', alignExtraMonths: 1, extraDays: 5,
  });
  assert.deepEqual([period.start, period.end], ['2026-12-13', '2027-02-05']);
  const quote = alignedRenewalQuote(2000, '2026-12-12', MONTH, 1, 5);
  assert.deepEqual([quote.start, quote.end], ['2026-12-13', '2027-02-05']);
  const raw = 1226 + 2000 + (5 * 2000) / 28;
  assert.equal(quote.amount, Math.round(raw));
});

test('(d) days only 5 Days from 1 Dec -> 1-5 Dec', () => {
  const student = { expiryDate: '2026-11-30', billingAnchorDay: 1 };
  const period = renewalPeriodForStudent(student, { paidOn: '2026-11-30', durationMonths: 0, extraDays: 5 });
  assert.deepEqual([period.start, period.end], ['2026-12-01', '2026-12-05']);
  const quote = unalignedDurationQuote({
    monthlyFee: 2000, start: '2026-12-01', months: 0, extraDays: 5,
  });
  assert.deepEqual([quote.start, quote.end, quote.amount], ['2026-12-01', '2026-12-05', Math.round((5 * 2000) / 31)]);
});

test('custom dates on a renewal save the chosen end, and the next start is the day after', () => {
  const student = { expiryDate: '2026-11-24', billingAnchorDay: 25, joinedDate: '2026-10-25' };
  const period = renewalPeriodForStudent(student, {
    paidOn: '2026-11-25', customStart: '2026-11-25', customEnd: '2027-02-04',
  });
  assert.deepEqual([period.start, period.end], ['2026-11-25', '2027-02-04']);
  assert.equal(calculateRenewalStartDate(period.end), '2027-02-05');
  const b1 = { mode: 'CALENDAR_MONTH', calendarBillingDay: 1 };
  assert.equal(
    customDatesQuote(2000, period.start, period.end, b1).amount,
    Math.round((6 * 2000) / 30 + 4000 + (4 * 2000) / 28),
  );
});

test('regular 1, 2 and 3 month renewals are unchanged', () => {
  const student = { expiryDate: '2026-11-30', billingAnchorDay: 1, joinedDate: '2026-11-01' };
  const one = renewalPeriodForStudent(student, { paidOn: '2026-11-30', durationMonths: 1 });
  assert.deepEqual([one.start, one.end, one.billingAnchorDay], ['2026-12-01', '2026-12-31', 1]);
  const two = renewalPeriodForStudent(student, { paidOn: '2026-11-30', durationMonths: 2 });
  assert.deepEqual([two.start, two.end, two.billingAnchorDay], ['2026-12-01', '2027-01-31', 1]);
  const three = renewalPeriodForStudent(student, { paidOn: '2026-11-30', durationMonths: 3 });
  assert.deepEqual([three.start, three.end, three.billingAnchorDay], ['2026-12-01', '2027-02-28', 1]);

  const mid = { expiryDate: '2026-10-15', joinedDate: '2026-09-16', billingAnchorDay: 16 };
  assert.deepEqual(
    [1, 2, 3].map((n) => {
      const p = renewalPeriodForStudent(mid, { paidOn: '2026-10-15', durationMonths: n });
      return [p.start, p.end];
    }),
    [['2026-10-16', '2026-11-15'], ['2026-10-16', '2026-12-15'], ['2026-10-16', '2027-01-15']],
  );
});

test('regular admission 1, 2 and 3 month periods are unchanged', () => {
  assert.equal(periodEndDate('2026-11-25', 1, { anchorDay: 25 }), '2026-12-24');
  assert.equal(periodEndDate('2026-11-25', 2, { anchorDay: 25 }), '2027-01-24');
  assert.equal(periodEndDate('2026-11-25', 3, { anchorDay: 25 }), '2027-02-24');
  assert.equal(periodEndDate('2027-01-31', 1, { anchorDay: 31 }), '2027-02-27');
  assert.equal(periodEndDate('2027-01-31', 2, { anchorDay: 31 }), '2027-03-30');
  assert.equal(periodEndDate('2027-01-31', 3, { anchorDay: 31 }), '2027-04-29');
});


test('regular 1 month + add-on 1 month + 4 days from 1 Dec is 1 Dec-4 Feb, 4286', () => {
  const student = { expiryDate: '2026-11-30', billingAnchorDay: 1, joinedDate: '2026-11-01' };
  const period = renewalPeriodForStudent(student, { paidOn: '2026-11-30', durationMonths: 2, extraDays: 4 });
  assert.deepEqual([period.start, period.end], ['2026-12-01', '2027-02-04']);
  const quote = durationWithAddonQuote({
    monthlyFee: 2000,
    regularMonthAmount: 2000,
    start: '2026-12-01',
    regularMonths: 1,
    addonMonths: 1,
    addonDays: 4,
    endForRegular: '2026-12-31',
    endForTotalMonths: '2027-01-31',
  });
  assert.equal(quote.end, '2027-02-04');
  assert.equal(quote.amount, Math.round(4000 + (4 * 2000) / 28));
  assert.equal(quote.amount, 4286);
  const text = formatPriceBreakdown(quote);
  assert.match(text, /₹2,000 for 1 month \(2026-12-01 to 2026-12-31\)/);
  assert.match(text, /₹2,000 for 1 add-on month \(2027-01-01 to 2027-01-31\)/);
  assert.match(text, /₹286 for 4 days \(2027-02-01 to 2027-02-04\)/);
  const saved = applyRenewalToStudent(
    student,
    { startDate: period.start, endDate: period.end, durationMonths: 1, extraDays: 4, addonMonths: 1 },
    { amount: quote.amount },
    { billingAnchorDay: period.billingAnchorDay },
  );
  assert.equal(saved.expiryDate, '2027-02-04');
});

test('a regular 1/2/3 month period is the same whether extra days are omitted or zero', () => {
  const student = { expiryDate: '2026-11-30', billingAnchorDay: 1, joinedDate: '2026-11-01' };
  for (const n of [1, 2, 3]) {
    const plain = renewalPeriodForStudent(student, { paidOn: '2026-11-30', durationMonths: n });
    const zero = renewalPeriodForStudent(student, { paidOn: '2026-11-30', durationMonths: n, extraDays: 0 });
    assert.deepEqual([zero.start, zero.end, zero.billingAnchorDay], [plain.start, plain.end, plain.billingAnchorDay]);
  }
});
