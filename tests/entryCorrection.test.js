import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ENTRY_CORRECTION_WINDOW_DAYS,
  normalizeCorrectionWindowDays,
  defaultEntryCorrectionModeForRole,
  getStaffEntryCorrectionMode,
  daysSinceEntry,
  canCorrectEntry,
  findLatestActiveRenewal,
  isLatestActiveRenewal,
  buildEntryCorrection,
  markPaymentVoidedCorrected,
  formatPreSubmitSummary,
  diffEntryCorrection,
} from '../src/utils/entryCorrection.js';
import { isVoidedPayment, sumActivePayments } from '../src/utils/paymentVoid.js';
import { getDefaultPermissionsForRole } from '../src/utils/staffPermissions.js';

test('normalizeCorrectionWindowDays defaults to 2 and clamps to 0..365', () => {
  assert.equal(DEFAULT_ENTRY_CORRECTION_WINDOW_DAYS, 2);
  assert.equal(normalizeCorrectionWindowDays(undefined), 2);
  assert.equal(normalizeCorrectionWindowDays(null), 2);
  assert.equal(normalizeCorrectionWindowDays(''), 2);
  assert.equal(normalizeCorrectionWindowDays(0), 0);
  assert.equal(normalizeCorrectionWindowDays(-5), 0);
  assert.equal(normalizeCorrectionWindowDays(7), 7);
  assert.equal(normalizeCorrectionWindowDays(999), 365);
});

test('role defaults: Owner/Admin & Manager default to always; other staff default to window', () => {
  assert.equal(defaultEntryCorrectionModeForRole('Admin'), 'always');
  assert.equal(defaultEntryCorrectionModeForRole('Manager'), 'always');
  assert.equal(defaultEntryCorrectionModeForRole('Librarian'), 'window');
  assert.equal(defaultEntryCorrectionModeForRole('Accountant'), 'window');
  assert.equal(defaultEntryCorrectionModeForRole('Custom'), 'window');

  assert.equal(getDefaultPermissionsForRole('Admin').entryCorrectionMode, 'always');
  assert.equal(getDefaultPermissionsForRole('Manager').entryCorrectionMode, 'always');
  assert.equal(getDefaultPermissionsForRole('Librarian').entryCorrectionMode, 'window');
});

test('Owner (isOwner=true) can always correct entries regardless of age or windowDays=0', () => {
  const res = canCorrectEntry({
    staff: null,
    isOwner: true,
    entryDate: '2025-01-01',
    today: '2026-12-20',
    windowDays: 0,
  });
  assert.equal(res.allowed, true);
  assert.equal(res.code, 'owner');
});

test('Manager defaults to always, and Owner can restrict Manager to window or off', () => {
  const defaultManager = { id: 'm1', role: 'Manager', status: 'Active', permissions: {} };
  assert.equal(
    canCorrectEntry({ staff: defaultManager, isOwner: false, entryDate: '2026-11-01', today: '2026-12-20', windowDays: 2 }).allowed,
    true
  );

  const windowManager = { id: 'm2', role: 'Manager', status: 'Active', permissions: { entryCorrectionMode: 'window' } };
  assert.equal(
    canCorrectEntry({ staff: windowManager, isOwner: false, entryDate: '2026-12-18', today: '2026-12-20', windowDays: 2 }).allowed,
    true
  );
  const expiredMgr = canCorrectEntry({ staff: windowManager, isOwner: false, entryDate: '2026-12-17', today: '2026-12-20', windowDays: 2 });
  assert.equal(expiredMgr.allowed, false);
  assert.equal(expiredMgr.code, 'window_expired');
  assert.match(expiredMgr.reason, /2-day correction window passed/);

  const offManager = { id: 'm3', role: 'Manager', status: 'Active', permissions: { entryCorrectionMode: 'off' } };
  const offRes = canCorrectEntry({ staff: offManager, isOwner: false, entryDate: '2026-12-20', today: '2026-12-20', windowDays: 7 });
  assert.equal(offRes.allowed, false);
  assert.equal(offRes.code, 'disabled');
});

test('Regular staff allowed within default 2-day window (day 0, 1, 2) and blocked on day 3+', () => {
  const librarian = { id: 's1', role: 'Librarian', status: 'Active', permissions: {} };
  assert.equal(getStaffEntryCorrectionMode(librarian), 'window');
  assert.equal(daysSinceEntry('2026-12-20', '2026-12-20'), 0);
  assert.equal(daysSinceEntry('2026-12-18', '2026-12-20'), 2);
  assert.equal(daysSinceEntry('2026-12-17', '2026-12-20'), 3);

  // Day 0, 1, 2 -> allowed
  for (const d of ['2026-12-20', '2026-12-19', '2026-12-18']) {
    const res = canCorrectEntry({ staff: librarian, isOwner: false, entryDate: d, today: '2026-12-20' });
    assert.equal(res.allowed, true, `expected allowed for ${d}`);
    assert.equal(res.code, 'within_window');
  }

  // Day 3 -> blocked
  const day3 = canCorrectEntry({ staff: librarian, isOwner: false, entryDate: '2026-12-17', today: '2026-12-20' });
  assert.equal(day3.allowed, false);
  assert.equal(day3.code, 'window_expired');
  assert.equal(day3.reason, '2-day correction window passed — ask Owner or Manager.');

  // Owner upgrades staff to 'always' -> allowed even on day 30
  const upgraded = { ...librarian, permissions: { entryCorrectionMode: 'always' } };
  assert.equal(
    canCorrectEntry({ staff: upgraded, isOwner: false, entryDate: '2026-11-20', today: '2026-12-20', windowDays: 2 }).allowed,
    true
  );
});

test('windowDays=0 disables corrections for window-limited staff', () => {
  const librarian = { id: 's1', role: 'Librarian', status: 'Active', permissions: {} };
  const res = canCorrectEntry({ staff: librarian, isOwner: false, entryDate: '2026-12-20', today: '2026-12-20', windowDays: 0 });
  assert.equal(res.allowed, false);
  assert.equal(res.code, 'window_disabled');
});

test('buildEntryCorrection: Sankalp Library 2m Rs.3,600 -> 1m Rs.1,800 keeps seat, zero refund, clean audit', () => {
  const student = {
    id: 'STU-001',
    name: 'Rohan Patel',
    branchId: 'br-1',
    seatNo: 'A-12',
    planId: 'p1',
    planName: 'Full Day Plan',
    startDate: '2026-12-20',
    expiryDate: '2027-02-19',
    amountPaid: 3600,
    status: 'Active',
    renewalHistory: [
      {
        renewalId: 'RN-100',
        planId: 'p1',
        planName: 'Full Day Plan',
        durationMonths: 2,
        startDate: '2026-12-20',
        endDate: '2027-02-19',
        amountPaid: 3600,
        basePrice: 3600,
        discount: 0,
        fine: 0,
        method: 'Cash',
        receiptNo: 'REC-2026-041',
        date: '2026-12-20',
        paidOn: '2026-12-20',
        staffName: 'Front Desk',
        seatNo: 'A-12',
      },
    ],
    paymentHistory: [
      {
        receiptNo: 'REC-2026-041',
        studentId: 'STU-001',
        studentName: 'Rohan Patel',
        branchId: 'br-1',
        seatNo: 'A-12',
        planName: 'Full Day Plan',
        amount: 3600,
        discount: 0,
        fine: 0,
        netTotal: 3600,
        method: 'Cash',
        date: '2026-12-20',
        paidOn: '2026-12-20',
      },
    ],
  };

  assert.equal(findLatestActiveRenewal(student)?.renewalId, 'RN-100');
  assert.equal(isLatestActiveRenewal(student, 'RN-100'), true);

  const built = buildEntryCorrection({
    student,
    renewalId: 'RN-100',
    newReceiptNo: 'REC-2026-042',
    today: '2026-12-20',
    staffName: 'Omdevsinh',
    existingPayment: student.paymentHistory[0],
    corrections: {
      planId: 'p1',
      planName: 'Full Day Plan',
      durationMonths: 1,
      startDate: '2026-12-20',
      expiryDate: '2027-01-19',
      amountPaid: 1800,
      discount: 0,
      fine: 0,
      paymentMethod: 'UPI / QR Code',
      reason: 'Wrong duration: Entered 2 months instead of 1 month',
    },
  });

  assert.equal(built.error, undefined);
  assert.equal(built.oldReceiptNo, 'REC-2026-041');
  assert.equal(built.newReceiptNo, 'REC-2026-042');

  // Seat stays locked to student — never freed
  assert.equal(built.studentUpdates.seatNo, 'A-12');
  assert.equal(built.studentUpdates.status, 'Active');
  assert.equal(built.studentUpdates.expiryDate, '2027-01-19');
  assert.equal(built.studentUpdates.amountPaid, 1800);

  // Zero fake refund entries created
  const allPayments = built.studentUpdates.paymentHistory;
  assert.equal(allPayments.length, 2);
  assert.equal(allPayments.some((p) => Number(p.netTotal) < 0 || p.method === 'Refund'), false);

  // Old receipt marked Voided (Corrected) and excluded from active totals
  const oldPay = allPayments.find((p) => p.receiptNo === 'REC-2026-041');
  assert.equal(oldPay.voided, true);
  assert.equal(oldPay.voidedReason, 'Corrected');
  assert.equal(oldPay.status, 'Voided (Corrected)');
  assert.equal(oldPay.replacedByReceiptNo, 'REC-2026-042');
  assert.equal(isVoidedPayment(oldPay), true);

  // Replacement receipt carries corrected values and link to old receipt
  const newPay = allPayments.find((p) => p.receiptNo === 'REC-2026-042');
  assert.equal(newPay.voided, false);
  assert.equal(newPay.netTotal, 1800);
  assert.equal(newPay.method, 'UPI / QR Code');
  assert.equal(newPay.correctedFromReceiptNo, 'REC-2026-041');
  assert.equal(isVoidedPayment(newPay), false);

  // Active collection total equals ONLY the corrected Rs.1,800 (not 3600 + 1800!)
  assert.equal(sumActivePayments(allPayments), 1800);

  // Top-level payments[] helper marks old payment Voided (Corrected)
  const patchedTop = markPaymentVoidedCorrected(student.paymentHistory[0], {
    today: '2026-12-20',
    staffName: 'Omdevsinh',
    replacedByReceiptNo: 'REC-2026-042',
  });
  assert.equal(patchedTop.voided, true);
  assert.equal(patchedTop.status, 'Voided (Corrected)');
  assert.equal(isVoidedPayment(patchedTop), true);

  // Audit trail recorded with who, when, reason, and exact old -> new changes
  assert.equal(built.studentUpdates.correctionHistory.length, 1);
  const audit = built.studentUpdates.correctionHistory[0];
  assert.equal(audit.correctedBy, 'Omdevsinh');
  assert.equal(audit.correctedAt, '2026-12-20');
  assert.equal(audit.oldReceiptNo, 'REC-2026-041');
  assert.equal(audit.newReceiptNo, 'REC-2026-042');
  assert.ok(audit.changes.some((c) => c.field === 'Duration' && c.from === '2 Months' && c.to === '1 Month'));
  assert.ok(audit.changes.some((c) => c.field === 'Net Amount' && c.from === '₹3,600' && c.to === '₹1,800'));
  assert.ok(audit.changes.some((c) => c.field === 'Payment Mode' && c.from === 'Cash' && c.to === 'UPI / QR Code'));
});

test('buildEntryCorrection rejects voided entries, missing reason, or invalid dates', () => {
  const student = {
    id: 'STU-2',
    name: 'Test',
    seatNo: 'B-1',
    renewalHistory: [{ renewalId: 'RN-1', voided: true, startDate: '2026-12-01', endDate: '2026-12-31' }],
  };
  assert.ok(buildEntryCorrection({ student, renewalId: 'RN-1', corrections: { reason: 'Wrong amount' }, today: '2026-12-20' }).error);

  const activeStudent = {
    id: 'STU-3',
    name: 'Test',
    seatNo: 'B-2',
    renewalHistory: [{ renewalId: 'RN-2', voided: false, startDate: '2026-12-01', endDate: '2026-12-31', amountPaid: 1000 }],
  };
  assert.ok(buildEntryCorrection({ student: activeStudent, renewalId: 'RN-2', corrections: { reason: '' }, today: '2026-12-20' }).error);
  assert.ok(buildEntryCorrection({
    student: activeStudent,
    renewalId: 'RN-2',
    corrections: { reason: 'Wrong date', startDate: '2026-12-20', expiryDate: '2026-12-10' },
    today: '2026-12-20',
  }).error);
});

test('formatPreSubmitSummary formats crisp 1-line guardrail banner', () => {
  assert.equal(
    formatPreSubmitSummary({ durationMonths: 2, expiryDate: '2027-02-20', netTotal: 3600, paymentMethod: 'Cash' }),
    '2 Months · Valid till 20 Feb 2027 · ₹3,600 · Cash'
  );
  assert.equal(
    formatPreSubmitSummary({ durationMonths: 1, expiryDate: '2027-01-19', netTotal: 1800, paymentMethod: '' }),
    '1 Month · Valid till 19 Jan 2027 · ₹1,800 · Select mode'
  );
});

test('diffEntryCorrection detects no changes when values match', () => {
  const rec = { planName: 'Full Day', durationMonths: 1, startDate: '2026-12-20', endDate: '2027-01-19', amountPaid: 1800, basePrice: 1800, discount: 0, fine: 0, method: 'Cash' };
  assert.deepEqual(
    diffEntryCorrection(rec, { planName: 'Full Day', durationMonths: 1, startDate: '2026-12-20', expiryDate: '2027-01-19', amountPaid: 1800, discount: 0, fine: 0, paymentMethod: 'Cash' }),
    []
  );
});
