// Cancel Admission helpers: permission resolution, modal validation, and refund record shape.
import { staffAllows } from './staffPermissions.js';

export const CANCEL_REASON_CHIPS = ['Left library', 'Wrong admission', 'Fee issue', 'Seat issue', 'Other'];

/** Same modes offered when collecting a fee (New Admission / Renew). */
export const REFUND_PAYMENT_MODES = [
  { value: 'Cash', label: 'Cash' },
  { value: 'UPI', label: 'UPI / QR Code' },
  { value: 'Card', label: 'Debit / Credit Card' },
  { value: 'Bank Transfer', label: 'Bank Transfer' },
];

export const DEFAULT_REFUND_METHOD = 'Cash';

export function normalizeRefundMethod(method) {
  const wanted = String(method || '').trim();
  return REFUND_PAYMENT_MODES.some(m => m.value === wanted) ? wanted : DEFAULT_REFUND_METHOD;
}

/**
 * Who may cancel an admission / issue a refund.
 * - Staff signed in through their own login (lockedStaffId) or the owner's staff switcher: granular matrix.
 *   Cancel = Admissions -> Delete, Refund = Payments -> Approve or Payments -> Reverse/Delete.
 * - Library owner session with no staff record at all: always allowed.
 */
export function canCancelAdmissionFor(staff, lockedStaffId = null) {
  if (!staff) return !lockedStaffId;
  if (staff.status === 'Inactive') return false;
  return staffAllows(staff.permissions, staff.role, 'admissions', 'delete');
}

export function canProcessRefundFor(staff, lockedStaffId = null) {
  if (!staff) return !lockedStaffId;
  if (staff.status === 'Inactive') return false;
  return staffAllows(staff.permissions, staff.role, 'payments', 'approve')
    || staffAllows(staff.permissions, staff.role, 'payments', 'delete');
}

/** Final cancellation reason text from the selected chip + optional free text. */
export function composeCancelReason(chip, text) {
  const note = String(text || '').trim();
  if (chip === 'Other' || !chip) return note;
  return note ? `${chip}: ${note}` : chip;
}

/** Validate the modal form. Returns { ok, errors, reason, refundAmount, refundMethod }. */
export function validateCancelAdmissionForm({ chip, text, refundAmount, refundMethod, canRefund }) {
  const errors = {};
  const reason = composeCancelReason(chip, text);
  if (!reason) errors.reason = chip === 'Other' ? 'Please describe the reason.' : 'Please select or enter a cancellation reason.';

  let amount = 0;
  if (canRefund) {
    const raw = refundAmount === '' || refundAmount === null || refundAmount === undefined ? 0 : Number(refundAmount);
    if (!Number.isFinite(raw)) errors.refundAmount = 'Enter a valid refund amount.';
    else if (raw < 0) errors.refundAmount = 'Refund amount cannot be negative.';
    else amount = raw;
  }
  return {
    ok: Object.keys(errors).length === 0,
    errors,
    reason,
    refundAmount: amount,
    refundMethod: amount > 0 ? normalizeRefundMethod(refundMethod) : DEFAULT_REFUND_METHOD,
  };
}

/** Negative refund ledger row recorded when an admission is cancelled with a refund. */
export function buildCancelRefundPayment(student, refundAmount, refundMethod, { receiptNo, date, extra = {} } = {}) {
  const amt = Math.abs(Number(refundAmount) || 0);
  return {
    receiptNo: receiptNo || `REF-${Date.now()}`,
    studentId: student.id,
    studentName: student.name,
    branchId: student.branchId,
    planName: 'Admission Cancellation Refund',
    amount: -amt,
    discount: 0,
    fine: 0,
    netTotal: -amt,
    // Real payout mode so Cash / UPI totals reflect the refund. Refund visibility relies on
    // the negative amount, type and isRefund flags (reportBuilder.paymentKind, receipts).
    method: normalizeRefundMethod(refundMethod),
    type: 'Refund',
    isRefund: true,
    date,
    ...extra,
  };
}
