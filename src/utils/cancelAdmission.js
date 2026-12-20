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
 * - Owner / Super Admin session (lockedStaffId null): always allowed, whatever staff record
 *   currentStaff happens to point at.
 * - Staff signed in through their own login (lockedStaffId set): granular matrix.
 *   Cancel = Admissions -> Delete, Refund = Payments -> Approve or Payments -> Reverse/Delete.
 */
export function canCancelAdmissionFor(staff, lockedStaffId = null) {
  if (!lockedStaffId) return true;
  if (!staff) return false;
  if (staff.status === 'Inactive') return false;
  return staffAllows(staff.permissions, staff.role, 'admissions', 'delete');
}

export function canProcessRefundFor(staff, lockedStaffId = null) {
  if (!lockedStaffId) return true;
  if (!staff) return false;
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

const isVoidedRow = (p) => !!(p && (p.voided === true || p.status === 'Voided'));
const rowAmount = (p) => Number(p?.netTotal ?? p?.amount ?? 0) || 0;

/**
 * Total the student actually paid: sum of non-voided, positive payment rows
 * (student.paymentHistory plus ledger rows for that student, de-duplicated by receipt).
 * Refund / cancellation rows (negative) and voided rows are ignored.
 * Falls back to student.amountPaid / student.totalPaid only when the student has no payment rows at all.
 */
export function studentTotalPaid(student, payments = []) {
  if (!student) return 0;
  const ids = new Set([student.id, student.studentId].filter(v => v !== undefined && v !== null && v !== '').map(String));
  const rows = [];
  const seen = new Set();
  const add = (p) => {
    if (!p) return;
    const key = p.receiptNo || p.id;
    if (key) {
      if (seen.has(String(key))) return;
      seen.add(String(key));
    }
    rows.push(p);
  };
  (Array.isArray(student.paymentHistory) ? student.paymentHistory : []).forEach(add);
  (Array.isArray(payments) ? payments : []).forEach(p => {
    if (p && p.studentId !== undefined && p.studentId !== null && ids.has(String(p.studentId))) add(p);
  });
  if (rows.length === 0) {
    const fallback = Number(student.amountPaid ?? student.totalPaid ?? 0);
    return Number.isFinite(fallback) && fallback > 0 ? fallback : 0;
  }
  const total = rows.reduce((sum, p) => {
    if (isVoidedRow(p) || p.isRefund === true || p.type === 'Refund') return sum;
    const amt = rowAmount(p);
    return amt > 0 ? sum + amt : sum;
  }, 0);
  return Math.round(total * 100) / 100;
}

export function formatRupees(n) {
  const v = Number(n) || 0;
  return `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}
