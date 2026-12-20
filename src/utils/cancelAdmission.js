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

const MODE_LABELS = { upi: 'UPI', cash: 'Cash', card: 'Card', 'bank transfer': 'Bank Transfer', bank: 'Bank Transfer' };

/** Short display name for a stored payment mode (e.g. 'UPI / QR Code' -> 'UPI'). */
export function displayPaymentMode(mode) {
  const raw = String(mode || '').trim();
  if (!raw) return '';
  const key = raw.toLowerCase();
  if (MODE_LABELS[key]) return MODE_LABELS[key];
  if (key.includes('upi') || key.includes('qr')) return 'UPI';
  if (key.includes('cash')) return 'Cash';
  if (key.includes('card')) return 'Card';
  if (key.includes('bank') || key.includes('neft') || key.includes('imps')) return 'Bank Transfer';
  return raw;
}

function collectStudentPaymentRows(student, payments) {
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
  return rows;
}

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * How much and how the student paid: { total, byMode: [{ mode, amount }], modeLabel }.
 * Same rows as studentTotalPaid (deduped, non-voided, positive, refunds excluded).
 * Split payments are expanded from their breakdown. modeLabel is '' when unknown,
 * the single mode name when only one mode was used, otherwise 'Cash ₹1,000 + UPI ₹800'.
 */
export function studentPaymentSummary(student, payments = []) {
  if (!student) return { total: 0, byMode: [], modeLabel: '' };
  const rows = collectStudentPaymentRows(student, payments);
  const byModeMap = new Map();
  const addMode = (mode, amount) => {
    const name = displayPaymentMode(mode);
    if (!name || !(amount > 0)) return;
    byModeMap.set(name, (byModeMap.get(name) || 0) + amount);
  };
  let total = 0;
  if (rows.length === 0) {
    const fallback = Number(student.amountPaid ?? student.totalPaid ?? 0);
    total = Number.isFinite(fallback) && fallback > 0 ? fallback : 0;
    if (total > 0) addMode(student.paymentMethod || student.paymentMode || student.method, total);
  } else {
    rows.forEach(p => {
      if (isVoidedRow(p) || p.isRefund === true || p.type === 'Refund') return;
      const amt = rowAmount(p);
      if (!(amt > 0)) return;
      total += amt;
      const parts = Array.isArray(p.breakdown) ? p.breakdown.filter(b => b && Number(b.amount) > 0) : [];
      if (parts.length && (p.method === 'Split' || parts.length > 1 || !displayPaymentMode(p.method))) {
        parts.forEach(b => addMode(b.method || b.mode || b.paymentMethod, Number(b.amount)));
      } else {
        addMode(p.method || p.paymentMethod || p.mode || p.paymentMode, amt);
      }
    });
  }
  return finishSummary(total, byModeMap);
}

function finishSummary(total, byModeMap) {
  const t = round2(Math.max(0, total));
  const byMode = [...byModeMap.entries()].map(([mode, amount]) => ({ mode, amount: round2(amount) }));
  let modeLabel = '';
  if (t > 0 && byMode.length === 1) modeLabel = byMode[0].mode;
  else if (t > 0 && byMode.length > 1) modeLabel = byMode.map(b => `${b.mode} ${formatRupees(b.amount)}`).join(' + ');
  return { total: t, byMode, modeLabel };
}

/** Combined summary for several students (bulk cancel). */
export function combinePaymentSummaries(summaries = []) {
  const map = new Map();
  let total = 0;
  (summaries || []).forEach(s => {
    if (!s) return;
    total += Number(s.total) || 0;
    (s.byMode || []).forEach(b => map.set(b.mode, (map.get(b.mode) || 0) + (Number(b.amount) || 0)));
  });
  return finishSummary(total, map);
}

export function formatRupees(n) {
  const v = Number(n) || 0;
  return `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

/** Bold red used for refund amounts everywhere in Payments. */
export const REFUND_AMOUNT_COLOR = '#dc2626';

/** True when a payment row is a refund (flag, type, status, or negative amount). */
export function isRefundPayment(p) {
  if (!p) return false;
  if (p.isRefund === true || p.type === 'Refund' || p.status === 'Refunded') return true;
  const amt = Number(p.netTotal ?? p.amount ?? 0);
  return Number.isFinite(amt) && amt < 0;
}

/**
 * Format a rupee amount with sign: refunds always render as '-₹300' (never '₹-300', '--₹300'
 * or a positive '₹300'); normal payments render as '₹1,800'. Zero renders as '₹0'.
 */
export function formatSignedRupeeAmount(amount, isRefund = false) {
  const n = Number(amount);
  const abs = Number.isFinite(n) ? Math.abs(n) : 0;
  const text = '₹' + abs.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const negative = abs > 0 && (isRefund || (Number.isFinite(n) && n < 0));
  return negative ? '-' + text : text;
}

/**
 * True when renewalId is the student's initial admission row (not a renewal):
 * the oldest history row, or an active correction replacement whose correction chain
 * leads back to the oldest row without any older real renewal/admission in between.
 */
export function isInitialAdmissionRecord(student, renewalId) {
  const list = Array.isArray(student?.renewalHistory) ? student.renewalHistory : [];
  if (!renewalId || list.length === 0) return false;
  const idx = list.findIndex(r => r && r.renewalId === renewalId);
  if (idx === -1) return false;
  if (idx === list.length - 1) return true;
  const byId = new Map(list.filter(Boolean).map(r => [r.renewalId, r]));
  const ancestors = new Set();
  let cur = list[idx];
  while (cur && cur.correctedFromRenewalId && !ancestors.has(cur.correctedFromRenewalId)) {
    ancestors.add(cur.correctedFromRenewalId);
    cur = byId.get(cur.correctedFromRenewalId);
  }
  const oldest = list[list.length - 1];
  if (!oldest || !ancestors.has(oldest.renewalId)) return false;
  return list.slice(idx + 1).every(r => r && ancestors.has(r.renewalId));
}

/**
 * How the History-tab action on a renewal/admission row should behave.
 * 'cancel-admission' -> open the full Cancel Admission modal (archives the student);
 * 'void-renewal'     -> existing renewal void (rolls dates back, student stays active).
 */
export function historyRowCancelAction(student, renewalId) {
  return isInitialAdmissionRecord(student, renewalId) ? 'cancel-admission' : 'void-renewal';
}
