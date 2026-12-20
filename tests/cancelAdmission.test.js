import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  canCancelAdmissionFor,
  canProcessRefundFor,
  composeCancelReason,
  validateCancelAdmissionForm,
  buildCancelRefundPayment,
  normalizeRefundMethod,
  isRefundPayment,
  formatSignedRupeeAmount,
  isInitialAdmissionRecord,
  historyRowCancelAction,
  studentPaymentSummary,
  combinePaymentSummaries,
  displayPaymentMode,
  studentTotalPaid,
} from '../src/utils/cancelAdmission.js';
import { getDefaultPermissionsForRole, createEmptyPermissions } from '../src/utils/staffPermissions.js';
import { paymentKind } from '../src/utils/reportBuilder.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('owner without a staff record can cancel admissions and refund', () => {
  assert.equal(canCancelAdmissionFor(null, null), true);
  assert.equal(canProcessRefundFor(undefined, null), true);
});

test('staff login without a resolved staff record is denied', () => {
  assert.equal(canCancelAdmissionFor(null, 'st9'), false);
  assert.equal(canProcessRefundFor(null, 'st9'), false);
});

test('owner Admin staff record always allowed, even without legacy flags', () => {
  const admin = { id: 'st1', role: 'Admin', status: 'Active', permissions: {} };
  assert.equal(canCancelAdmissionFor(admin), true);
  assert.equal(canProcessRefundFor(admin), true);
});

test('manager follows Admissions -> Delete and Payments -> Approve/Delete', () => {
  const perms = createEmptyPermissions();
  const manager = { id: 'm1', role: 'Manager', status: 'Active', permissions: perms };
  assert.equal(canCancelAdmissionFor(manager, 'stf-x'), false);
  assert.equal(canProcessRefundFor(manager, 'stf-x'), false);
  perms.admissions.delete = true;
  assert.equal(canCancelAdmissionFor(manager, 'stf-x'), true);
  assert.equal(canProcessRefundFor(manager, 'stf-x'), false);
  perms.payments.delete = true;
  assert.equal(canProcessRefundFor(manager, 'stf-x'), true);
  const defaults = { id: 'm2', role: 'Manager', status: 'Active', permissions: getDefaultPermissionsForRole('Manager') };
  assert.equal(canCancelAdmissionFor(defaults, 'stf-x'), false);
  assert.equal(canProcessRefundFor(defaults, 'stf-x'), true);
});

test('legacy canCancelAdmission flag still works; inactive staff denied', () => {
  assert.equal(canCancelAdmissionFor({ role: 'Librarian', permissions: { canCancelAdmission: true } }, 'stf-x'), true);
  assert.equal(canCancelAdmissionFor({ role: 'Admin', status: 'Inactive' }, 'stf-x'), false);
});

test('StudentManager uses granular permissions instead of legacy flags', () => {
  const sm = read('../src/components/StudentManager.jsx');
  assert.doesNotMatch(sm, /currentStaff\?\.permissions\?\.canCancelAdmission/);
  assert.doesNotMatch(sm, /currentStaff\?\.permissions\?\.canProcessRefunds/);
  assert.match(sm, /hasPermission\('admissions', 'delete'\)/);
  assert.match(sm, /hasPermission\('payments', 'approve'\) \|\| hasPermission\('payments', 'delete'\)/);
  assert.doesNotMatch(sm, /Reason for cancellation:/);
  assert.doesNotMatch(sm, /Enter reason for cancelling/);
  assert.match(sm, /const ok = cancelAdmission\(student\.id, reason, refundAmount, refundMethod, refundReferenceNo\);\s*if \(!ok\) return;/);
  assert.match(sm, /<CancelAdmissionModal/);
});

test('LibraryContext grants owner session without staff record and records refund mode', () => {
  const ctx = read('../src/context/LibraryContext.jsx');
  assert.match(ctx, /if \(!lockedStaffId && staff === currentStaff\) return true;/);
  assert.match(ctx, /cancelAdmission = \(studentId, reason, refundAmount = 0, refundMethod = 'Cash', refundReferenceNo = ''\)/);
  assert.match(ctx, /method: normalizeRefundMethod\(refundMethod\)/);
});

test('cancel admission modal has reason chips, refund amount, payment modes and actions', () => {
  const m = read('../src/components/Modals/CancelAdmissionModal.jsx');
  const u = read('../src/utils/cancelAdmission.js');
  for (const chip of ['Left library', 'Wrong admission', 'Fee issue', 'Seat issue', 'Other']) assert.ok(u.includes(chip), chip);
  assert.match(m, /CANCEL_REASON_CHIPS\.map/);
  assert.match(m, /cancel-refund-amount/);
  assert.match(m, /cancel-refund-modes/);
  assert.match(m, /Go Back/);
  assert.match(m, /Confirm Cancel Admission/);
  assert.match(m, /\{canRefund && \(/);
});

test('reason composition and validation', () => {
  assert.equal(composeCancelReason('Left library', ''), 'Left library');
  assert.equal(composeCancelReason('Fee issue', '  unpaid  '), 'Fee issue: unpaid');
  assert.equal(composeCancelReason('Other', 'Moved city'), 'Moved city');
  const missing = validateCancelAdmissionForm({ chip: '', text: '', refundAmount: '0', canRefund: true });
  assert.equal(missing.ok, false);
  assert.ok(missing.errors.reason);
  const otherEmpty = validateCancelAdmissionForm({ chip: 'Other', text: ' ', canRefund: true });
  assert.equal(otherEmpty.ok, false);
  const neg = validateCancelAdmissionForm({ chip: 'Seat issue', refundAmount: '-5', canRefund: true });
  assert.equal(neg.ok, false);
  assert.ok(neg.errors.refundAmount);
  const ok = validateCancelAdmissionForm({ chip: 'Left library', refundAmount: '300', refundMethod: 'UPI', canRefund: true });
  assert.deepEqual([ok.ok, ok.reason, ok.refundAmount, ok.refundMethod], [true, 'Left library', 300, 'UPI']);
  const noRefundPerm = validateCancelAdmissionForm({ chip: 'Left library', refundAmount: '300', refundMethod: 'UPI', canRefund: false });
  assert.equal(noRefundPerm.refundAmount, 0);
});

test('refund payment records the chosen mode and stays a Refund in reports', () => {
  const row = buildCancelRefundPayment({ id: 'S1', name: 'Aarav', branchId: 'b1' }, 250, 'UPI', { receiptNo: 'REF-1', date: '2026-12-20' });
  assert.equal(row.method, 'UPI');
  assert.equal(row.amount, -250);
  assert.equal(row.netTotal, -250);
  assert.equal(row.type, 'Refund');
  assert.equal(row.isRefund, true);
  assert.equal(row.planName, 'Admission Cancellation Refund');
  assert.equal(paymentKind(row), 'Refund');
  assert.equal(normalizeRefundMethod('Bitcoin'), 'Cash');
  assert.equal(buildCancelRefundPayment({ id: 'S1' }, 10).method, 'Cash');
});

import { formatRupees } from '../src/utils/cancelAdmission.js';

test('studentTotalPaid sums non-voided positive payments and ignores voided/refund rows', () => {
  const student = {
    id: 'S1',
    paymentHistory: [
      { receiptNo: 'R1', netTotal: 1000 },
      { receiptNo: 'R2', netTotal: 800 },
      { receiptNo: 'R3', netTotal: 500, voided: true },
      { receiptNo: 'R4', netTotal: 300, status: 'Voided' },
      { receiptNo: 'REF-1', netTotal: -200, type: 'Refund', isRefund: true },
    ],
  };
  const ledger = [
    { receiptNo: 'R2', studentId: 'S1', netTotal: 800 }, // duplicate of history row
    { receiptNo: 'R5', studentId: 'S1', amount: 250 },
    { receiptNo: 'R9', studentId: 'S2', netTotal: 999 },
  ];
  assert.equal(studentTotalPaid(student, ledger), 2050);
});

test('studentTotalPaid falls back to amountPaid/totalPaid only when there are no payment rows, and handles 0', () => {
  assert.equal(studentTotalPaid({ id: 'S1', amountPaid: 1200 }, []), 1200);
  assert.equal(studentTotalPaid({ id: 'S1', totalPaid: '900' }, []), 900);
  assert.equal(studentTotalPaid({ id: 'S1' }, []), 0);
  assert.equal(studentTotalPaid({ id: 'S1', amountPaid: 1200, paymentHistory: [{ receiptNo: 'R1', netTotal: 1200, voided: true }] }, []), 0);
  assert.equal(studentTotalPaid(null, []), 0);
  assert.equal(formatRupees(1800), '₹1,800');
  assert.equal(formatRupees(0), '₹0');
});

test('modal shows paid badge and refund-out-of-paid line with exceed warning', () => {
  const m = read('../src/components/Modals/CancelAdmissionModal.jsx');
  const sm = read('../src/components/StudentManager.jsx');
  assert.match(m, /paidTotal = 0/);
  assert.match(m, /cancel-paid-badge/);
  assert.match(m, /cancel-refund-of-paid/);
  assert.match(m, /out of <strong/);
  assert.match(m, /cancel-refund-exceeds/);
  assert.match(m, /Warning: Refund amount/);
  assert.match(m, /exceeds \{formatRupees\(paid\)\} paid/);
  assert.match(m, /paidModeLabel = ''/);
  assert.match(m, /paidWithMode/);
  assert.match(sm, /paidTotal=\{/);
  assert.match(sm, /studentPaymentSummary\(st, payments\)/);
  assert.match(sm, /paidModeLabel=\{/);
});

test('owner / super admin session keeps cancel + refund even when currentStaff is a restricted staff member', () => {
  const restricted = { id: 'stf-2', role: 'Librarian', status: 'Active', permissions: createEmptyPermissions() };
  assert.equal(canCancelAdmissionFor(restricted, null), true);
  assert.equal(canProcessRefundFor(restricted, null), true);
  // Real staff login stays strictly limited.
  assert.equal(canCancelAdmissionFor(restricted, 'stf-2'), false);
  assert.equal(canProcessRefundFor(restricted, 'stf-2'), false);
  assert.equal(canCancelAdmissionFor({ ...restricted, role: 'Admin', status: 'Inactive' }, 'stf-2'), false);
  const granted = createEmptyPermissions();
  granted.admissions.delete = true;
  granted.payments.approve = true;
  assert.equal(canCancelAdmissionFor({ ...restricted, permissions: granted }, 'stf-2'), true);
  assert.equal(canProcessRefundFor({ ...restricted, permissions: granted }, 'stf-2'), true);
});


test('payment summary: single mode shows just the mode name', () => {
  const st = { id: 'S1', paymentHistory: [{ receiptNo: 'R1', netTotal: 1800, method: 'UPI' }] };
  const s = studentPaymentSummary(st, []);
  assert.equal(s.total, 1800);
  assert.equal(s.modeLabel, 'UPI');
  assert.deepEqual(s.byMode, [{ mode: 'UPI', amount: 1800 }]);
  // Ledger rows for the same receipt are de-duplicated.
  const s2 = studentPaymentSummary(st, [{ receiptNo: 'R1', studentId: 'S1', netTotal: 1800, method: 'UPI' }, { receiptNo: 'R2', studentId: 'S1', netTotal: 500, method: 'UPI / QR Code' }]);
  assert.equal(s2.total, 2300);
  assert.equal(s2.modeLabel, 'UPI');
});

test('payment summary: multiple modes show per-mode amounts', () => {
  const st = { id: 'S1', paymentHistory: [{ receiptNo: 'R1', netTotal: 1000, method: 'Cash' }] };
  const s = studentPaymentSummary(st, [{ receiptNo: 'R2', studentId: 'S1', netTotal: 800, method: 'UPI' }]);
  assert.equal(s.total, 1800);
  assert.equal(s.modeLabel, 'Cash ₹1,000 + UPI ₹800');
});

test('payment summary: split payment breakdown is expanded', () => {
  const st = { id: 'S1' };
  const s = studentPaymentSummary(st, [{ receiptNo: 'R1', studentId: 'S1', netTotal: 1800, method: 'Split', breakdown: [{ method: 'Cash', amount: 1000 }, { method: 'UPI', amount: 800 }] }]);
  assert.equal(s.total, 1800);
  assert.equal(s.modeLabel, 'Cash ₹1,000 + UPI ₹800');
  const one = studentPaymentSummary(st, [{ receiptNo: 'R3', studentId: 'S1', netTotal: 900, method: 'Split', breakdown: [{ method: 'Card', amount: 900 }] }]);
  assert.equal(one.modeLabel, 'Card');
});

test('payment summary: voided, refund and other students rows are excluded', () => {
  const st = { id: 'S1' };
  const rows = [
    { receiptNo: 'R1', studentId: 'S1', netTotal: 1800, method: 'UPI' },
    { receiptNo: 'R2', studentId: 'S1', netTotal: 700, method: 'Cash', voided: true },
    { receiptNo: 'R3', studentId: 'S1', netTotal: 700, method: 'Cash', status: 'Voided' },
    { receiptNo: 'REF-1', studentId: 'S1', netTotal: -300, method: 'Cash', type: 'Refund', isRefund: true },
    { receiptNo: 'R9', studentId: 'S2', netTotal: 5000, method: 'Card' },
  ];
  const s = studentPaymentSummary(st, rows);
  assert.equal(s.total, 1800);
  assert.equal(s.modeLabel, 'UPI');
  assert.equal(s.total, studentTotalPaid(st, rows));
});

test('payment summary: zero paid and fallback to student fields', () => {
  assert.deepEqual(studentPaymentSummary({ id: 'S1' }, []), { total: 0, byMode: [], modeLabel: '' });
  assert.deepEqual(studentPaymentSummary(null, []), { total: 0, byMode: [], modeLabel: '' });
  // Rows exist but all voided -> zero, no fallback.
  const v = studentPaymentSummary({ id: 'S1', amountPaid: 1200, paymentHistory: [{ receiptNo: 'R1', netTotal: 1200, method: 'Cash', voided: true }] }, []);
  assert.equal(v.total, 0);
  assert.equal(v.modeLabel, '');
  // No rows at all -> fallback to amountPaid with student payment method.
  const f = studentPaymentSummary({ id: 'S1', amountPaid: 1500, paymentMethod: 'Cash' }, []);
  assert.equal(f.total, 1500);
  assert.equal(f.modeLabel, 'Cash');
  const g = studentPaymentSummary({ id: 'S1', amountPaid: 1500 }, []);
  assert.equal(g.total, 1500);
  assert.equal(g.modeLabel, '');
});

test('combinePaymentSummaries merges modes across students for bulk cancel', () => {
  const a = studentPaymentSummary({ id: 'A' }, [{ receiptNo: 'RA', studentId: 'A', netTotal: 1000, method: 'Cash' }]);
  const b = studentPaymentSummary({ id: 'B' }, [{ receiptNo: 'RB', studentId: 'B', netTotal: 800, method: 'UPI' }]);
  const c = combinePaymentSummaries([a, b]);
  assert.equal(c.total, 1800);
  assert.equal(c.modeLabel, 'Cash ₹1,000 + UPI ₹800');
  assert.equal(displayPaymentMode('Debit / Credit Card'), 'Card');
});

test('isRefundPayment detects refund flags, type, status and negative amounts', () => {
  assert.equal(isRefundPayment({ amount: -300 }), true);
  assert.equal(isRefundPayment({ netTotal: 300, isRefund: true }), true);
  assert.equal(isRefundPayment({ amount: 300, type: 'Refund' }), true);
  assert.equal(isRefundPayment({ amount: 300, status: 'Refunded' }), true);
  assert.equal(isRefundPayment({ amount: 1800, netTotal: 1800, type: 'Admission' }), false);
  assert.equal(isRefundPayment(null), false);
});

test('formatSignedRupeeAmount renders refunds as -₹ and never ₹- or --₹', () => {
  assert.equal(formatSignedRupeeAmount(-300), '-₹300');
  assert.equal(formatSignedRupeeAmount(300, true), '-₹300');
  assert.equal(formatSignedRupeeAmount(-300, true), '-₹300');
  assert.equal(formatSignedRupeeAmount(1800), '₹1,800');
  assert.equal(formatSignedRupeeAmount(0), '₹0');
  assert.equal(formatSignedRupeeAmount(0, true), '₹0');
  assert.equal(formatSignedRupeeAmount(undefined), '₹0');
  for (const v of [formatSignedRupeeAmount(-300), formatSignedRupeeAmount(300, true), formatSignedRupeeAmount(-300, true)]) {
    assert.ok(!v.includes('₹-'));
    assert.ok(!v.includes('--'));
  }
});

test('isInitialAdmissionRecord / historyRowCancelAction route initial admission to full cancel', () => {
  const only = { renewalHistory: [{ renewalId: 'A1' }] };
  assert.equal(isInitialAdmissionRecord(only, 'A1'), true);
  assert.equal(historyRowCancelAction(only, 'A1'), 'cancel-admission');

  // Newest first: R2 renewal, A1 initial admission.
  const renewed = { renewalHistory: [{ renewalId: 'R2' }, { renewalId: 'A1' }] };
  assert.equal(historyRowCancelAction(renewed, 'R2'), 'void-renewal');
  assert.equal(historyRowCancelAction(renewed, 'A1'), 'cancel-admission');

  // Corrected initial admission: replacement at front, original voided at end.
  const corrected = { renewalHistory: [
    { renewalId: 'A1c', correctedFromRenewalId: 'A1' },
    { renewalId: 'A1', voided: true, voidedReason: 'Corrected' },
  ] };
  assert.equal(historyRowCancelAction(corrected, 'A1c'), 'cancel-admission');

  // Corrected renewal stays a renewal.
  const corrRenewal = { renewalHistory: [
    { renewalId: 'R2c', correctedFromRenewalId: 'R2' },
    { renewalId: 'R2', voided: true, voidedReason: 'Corrected' },
    { renewalId: 'A1' },
  ] };
  assert.equal(historyRowCancelAction(corrRenewal, 'R2c'), 'void-renewal');
  assert.equal(historyRowCancelAction(corrRenewal, 'A1'), 'cancel-admission');

  assert.equal(isInitialAdmissionRecord({ renewalHistory: [] }, 'A1'), false);
  assert.equal(isInitialAdmissionRecord(null, 'A1'), false);
  assert.equal(historyRowCancelAction(renewed, 'missing'), 'void-renewal');
});

// --- Reference / UTR for non-cash refunds in Cancel Admission ---
import { requiresReference, referenceError, trimReference, stampPaymentReference, REFERENCE_REQUIRED_MSG } from '../src/utils/paymentReference.js';

test('cancel refund: non-cash modes require a Reference / UTR, Cash does not', () => {
  for (const m of ['UPI', 'Card', 'Bank Transfer']) {
    assert.equal(requiresReference(normalizeRefundMethod(m)), true, m);
    assert.equal(referenceError(normalizeRefundMethod(m), '', { required: true }), REFERENCE_REQUIRED_MSG);
    assert.equal(referenceError(normalizeRefundMethod(m), '   ', { required: true }), REFERENCE_REQUIRED_MSG);
    assert.equal(referenceError(normalizeRefundMethod(m), 'UTR123456', { required: true }), '');
  }
  assert.equal(requiresReference(normalizeRefundMethod('Cash')), false);
  assert.equal(referenceError(normalizeRefundMethod('Cash'), '', { required: true }), '');
  // Unknown mode falls back to Cash, so no reference is demanded.
  assert.equal(requiresReference(normalizeRefundMethod('???')), false);
});

test('cancel refund row: non-cash refund keeps trimmed referenceNo, cash refund drops it', () => {
  const student = { id: 'S1', name: 'A', branchId: 'b1' };
  const upi = stampPaymentReference({ ...buildCancelRefundPayment(student, 2000, 'UPI', { receiptNo: 'REF-1' }), referenceNo: trimReference('  UTR-9988 ') });
  assert.equal(upi.referenceNo, 'UTR-9988');
  assert.equal(upi.method, 'UPI');
  assert.equal(upi.isRefund, true);
  const cash = stampPaymentReference({ ...buildCancelRefundPayment(student, 500, 'Cash', { receiptNo: 'REF-2' }), referenceNo: 'STALE' });
  assert.equal(cash.referenceNo, undefined);
});

test('Cancel Admission modal renders Reference / UTR input for non-cash refunds and blocks submit without it', () => {
  const modal = read('../src/components/Modals/CancelAdmissionModal.jsx');
  assert.match(modal, /data-testid="cancel-refund-reference-input"/);
  assert.match(modal, /maxLength=\{REFERENCE_MAX\}/);
  assert.match(modal, /needsReference = showModes && requiresReference\(normalizedRefundMethod\)/);
  assert.match(modal, /if \(needsReference && refErr\) \{\s*setRefAttempted\(true\);\s*return;/);
  assert.match(modal, /refundReferenceNo: ref/);
  const sm = read('../src/components/StudentManager.jsx');
  assert.match(sm, /cancelAdmission\(id, reason, refundAmount, refundMethod, refundReferenceNo\)/);
  const ctx = read('../src/context/LibraryContext.jsx');
  assert.match(ctx, /setPayments\(prev => \[stampPaymentReference\(newPayment\), \.\.\.prev\]\)/);
  assert.match(ctx, /refundReferenceNo: trimReference\(refundReferenceNo\)/);
  assert.match(read('../src/components/PreviousStudentRecords.jsx'), /previous-cancel-refund-ref/);
});
