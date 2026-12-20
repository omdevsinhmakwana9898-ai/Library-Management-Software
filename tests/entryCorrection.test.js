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

import {
  correctedReceiptAutoSendState,
  receiptTypeForCorrectedEntry,
  sendCorrectedReceiptPdf,
  correctedReceiptToast,
} from '../src/utils/entryCorrection.js';

test('auto-send checkbox: default ON only when WhatsApp connected and student has a phone', () => {
  const connected = { state: 'connected', checked: true, allowed: true };
  assert.deepEqual(correctedReceiptAutoSendState({ wa: connected, studentPhone: '9825012345' }), { canSend: true, defaultChecked: true, note: '' });

  const noPhone = correctedReceiptAutoSendState({ wa: connected, studentPhone: '' });
  assert.equal(noPhone.defaultChecked, false);
  assert.equal(noPhone.canSend, false);
  assert.equal(noPhone.note, 'Student has no phone number.');

  const off = correctedReceiptAutoSendState({ wa: { state: 'disconnected', checked: true, allowed: true }, studentPhone: '9825012345' });
  assert.equal(off.defaultChecked, false);
  assert.match(off.note, /WhatsApp disconnected — corrected receipt will be saved/);
});

test('receipt type matches manual Send Receipt rule; corrected first admission stays admission_receipt', () => {
  const admissionOnly = { paymentHistory: [
    { receiptNo: 'REC-2', correctedFromReceiptNo: 'REC-1', planName: 'Full Day Plan' },
    { receiptNo: 'REC-1', voided: true, status: 'Voided (Corrected)', planName: 'Full Day Plan' },
  ] };
  assert.equal(receiptTypeForCorrectedEntry(admissionOnly, 'REC-2', 'REC-1'), 'admission_receipt');

  const withRenewal = { paymentHistory: [
    { receiptNo: 'REC-3', correctedFromReceiptNo: 'REC-2', planName: 'Full Day Plan' },
    { receiptNo: 'REC-2', voided: true, status: 'Voided (Corrected)', planName: 'Full Day Plan' },
    { receiptNo: 'REC-1', planName: 'Full Day Plan' },
  ] };
  assert.equal(receiptTypeForCorrectedEntry(withRenewal, 'REC-3', 'REC-2'), 'renewal_receipt');
});

test('send waits for sync first, retries once on not-found, never throws', async () => {
  const order = [];
  let calls = 0;
  const out = await sendCorrectedReceiptPdf({
    receiptNo: 'REC-2',
    receiptType: 'admission_receipt',
    waitForSync: async () => { order.push('sync'); },
    send: async (no, type) => {
      order.push('send:' + type);
      calls += 1;
      if (calls === 1) { const e = new Error('Receipt not found'); e.status = 404; throw e; }
      return { status: 'sent' };
    },
    sleep: async () => {},
  });
  assert.equal(out.sent, true);
  assert.deepEqual(order, ['sync', 'send:admission_receipt', 'sync', 'send:admission_receipt']);

  const failed = await sendCorrectedReceiptPdf({
    receiptNo: 'REC-2', receiptType: 'renewal_receipt',
    send: async () => { throw new Error('WhatsApp offline'); },
    sleep: async () => {},
  });
  assert.equal(failed.sent, false);
  assert.equal(failed.reason, 'WhatsApp offline');
});

test('toast copy for sent / not sent / not attempted', () => {
  assert.equal(correctedReceiptToast('REC-9', { sent: true }), 'Entry corrected! New receipt REC-9 saved & sent on WhatsApp.');
  assert.equal(correctedReceiptToast('REC-9', { sent: false, reason: 'WhatsApp disconnected' }), 'Entry corrected! New receipt REC-9 saved (WhatsApp not sent: WhatsApp disconnected).');
  assert.equal(correctedReceiptToast('REC-9', null), 'Entry corrected! New receipt REC-9 saved.');
});

// --- Reference / UTR for non-cash corrections ---
import { readFileSync } from 'node:fs';
import { stampPaymentReference, REFERENCE_REQUIRED_MSG } from '../src/utils/paymentReference.js';

const utrStudent = () => ({
  id: 'STU-UTR', name: 'Test Student', branchId: 'br-1', seatNo: 'B-2',
  planId: 'p1', planName: 'Full Day Plan', startDate: '2026-12-20', expiryDate: '2027-01-19', amountPaid: 1800, status: 'Active',
  renewalHistory: [{ renewalId: 'RN-U1', planId: 'p1', planName: 'Full Day Plan', durationMonths: 1, startDate: '2026-12-20', endDate: '2027-01-19', amountPaid: 1800, basePrice: 1800, discount: 0, fine: 0, method: 'UPI / QR Code', receiptNo: 'REC-U1', date: '2026-12-20', paidOn: '2026-12-20' }],
  paymentHistory: [{ receiptNo: 'REC-U1', studentId: 'STU-UTR', amount: 1800, discount: 0, fine: 0, netTotal: 1800, method: 'UPI / QR Code', referenceNo: 'OLDUTR111', date: '2026-12-20', paidOn: '2026-12-20' }],
});
const utrCorrections = (extra = {}) => ({ planId: 'p1', planName: 'Full Day Plan', durationMonths: 1, startDate: '2026-12-20', expiryDate: '2027-01-19', amountPaid: 1800, discount: 100, fine: 0, paymentMethod: 'UPI / QR Code', reason: 'Wrong amount', ...extra });
const utrBuild = (student, corrections) => buildEntryCorrection({ student, renewalId: 'RN-U1', newReceiptNo: 'REC-U2', today: '2026-12-20', staffName: 'Admin', existingPayment: student.paymentHistory[0], corrections });

test('correct entry: non-cash correction without UTR is rejected when reference is supplied empty', () => {
  const s = utrStudent();
  const built = utrBuild(s, utrCorrections({ referenceNo: '   ' }));
  assert.equal(built.error, REFERENCE_REQUIRED_MSG);
});

test('correct entry: non-cash replacement receipt stores trimmed referenceNo', () => {
  const s = utrStudent();
  const built = utrBuild(s, utrCorrections({ referenceNo: '  NEWUTR222 ' }));
  assert.equal(built.error, undefined);
  const stamped = stampPaymentReference(built.replacementPayment);
  assert.equal(stamped.referenceNo, 'NEWUTR222');
  assert.ok(built.auditEntry.changes.some(c => c.field === 'Reference / UTR' && c.from === 'OLDUTR111' && c.to === 'NEWUTR222'));
  assert.equal(built.studentUpdates.paymentHistory.find(p => p.receiptNo === 'REC-U2').referenceNo, 'NEWUTR222');
});

test('correct entry: switching to Cash clears the old referenceNo; omitted reference keeps old one', () => {
  const s = utrStudent();
  const cash = utrBuild(s, utrCorrections({ paymentMethod: 'Cash', referenceNo: 'OLDUTR111' }));
  assert.equal(cash.error, undefined);
  assert.equal(stampPaymentReference(cash.replacementPayment).referenceNo, undefined);
  const kept = utrBuild(s, utrCorrections({}));
  assert.equal(kept.replacementPayment.referenceNo, 'OLDUTR111');
});

test('correct entry: changing only the UTR counts as a change', () => {
  const s = utrStudent();
  const changes = diffEntryCorrection(s.renewalHistory[0], { paymentMethod: 'UPI / QR Code', referenceNo: 'X1' }, s.paymentHistory[0]);
  assert.ok(changes.some(c => c.field === 'Reference / UTR'));
});

test('Correct Entry modal renders Reference / UTR input for non-cash modes, prefilled, and blocks submit without it', () => {
  const modal = readFileSync(new URL('../src/components/Modals/CorrectEntryModal.jsx', import.meta.url), 'utf8');
  assert.match(modal, /data-testid="correct-entry-reference-input"/);
  assert.match(modal, /existingPayment\?\.referenceNo \|\| record\?\.referenceNo \|\| ''/);
  assert.match(modal, /needsReference = requiresReference\(paymentMethod\)/);
  assert.match(modal, /if \(needsReference && refErr\)/);
  assert.match(modal, /referenceNo: needsReference \? trimReference\(referenceNo\) : ''/);
});
