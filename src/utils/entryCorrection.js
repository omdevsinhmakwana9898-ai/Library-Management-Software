import { paymentRowCanOpenReceipt } from './receipt.js';
// Pure helpers for the Correct Entry flow (fixing wrong admission/renewal entries
// atomically without voiding + losing the student's seat + re-admitting).
import { periodEndDate, isIsoDate } from './dateUtils.js';
import { requiresReference, referenceError, trimReference } from './paymentReference.js';

export const DEFAULT_ENTRY_CORRECTION_WINDOW_DAYS = 2;

export const ENTRY_CORRECTION_MODES = ['always', 'window', 'off'];

export const CORRECTION_REASONS = [
  'Wrong duration',
  'Wrong amount',
  'Wrong payment mode',
  'Wrong date',
  'Other',
];

export const CORRECTION_PAYMENT_MODES = [
  'Cash',
  'UPI / QR Code',
  'Debit / Credit Card',
  'Bank Transfer',
];

export const CORRECTION_WINDOW_PRESETS = [
  { label: 'Off (0)', days: 0 },
  { label: '1 day', days: 1 },
  { label: '2 days', days: 2 },
  { label: '3 days', days: 3 },
  { label: '7 days', days: 7 },
];

/** Clamp and normalize the owner-configured staff correction window (days). */
export function normalizeCorrectionWindowDays(value) {
  if (value === null || value === undefined || value === '') {
    return DEFAULT_ENTRY_CORRECTION_WINDOW_DAYS;
  }
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return DEFAULT_ENTRY_CORRECTION_WINDOW_DAYS;
  return Math.max(0, Math.min(365, n));
}

const OWNER_ROLES = new Set(['Admin', 'Owner', 'owner', 'client_admin', 'superadmin']);

/** Default per-role entry correction permission mode. */
export function defaultEntryCorrectionModeForRole(role) {
  const r = String(role || '');
  if (OWNER_ROLES.has(r) || r === 'Manager') return 'always';
  return 'window';
}

/** Resolve a staff member's effective entry correction mode ('always' | 'window' | 'off'). */
export function getStaffEntryCorrectionMode(staff) {
  if (!staff) return 'off';
  if (OWNER_ROLES.has(String(staff.role || ''))) return 'always';
  const explicit = staff.permissions?.entryCorrectionMode;
  if (ENTRY_CORRECTION_MODES.includes(explicit)) return explicit;
  return defaultEntryCorrectionModeForRole(staff.role);
}

/** Calendar days elapsed from entryDate (YYYY-MM-DD) to today (YYYY-MM-DD). */
export function daysSinceEntry(entryDate, today) {
  const startIso = String(entryDate || '').slice(0, 10);
  const endIso = String(today || '').slice(0, 10);
  if (!isIsoDate(startIso) || !isIsoDate(endIso)) return Number.POSITIVE_INFINITY;
  const [sy, sm, sd] = startIso.split('-').map(Number);
  const [ey, em, ed] = endIso.split('-').map(Number);
  const ms = Date.UTC(ey, em - 1, ed) - Date.UTC(sy, sm - 1, sd);
  return Math.max(0, Math.floor(ms / 86400000));
}

/**
 * Determine whether the current user can correct a specific admission/renewal entry.
 * - Owner / Super Admin / Admin: always allowed (no day limit).
 * - Manager (default 'always'): allowed unless Owner restricted them to 'window' or 'off'.
 * - Other Staff (default 'window'): allowed within entryCorrectionWindowDays (default 2 days);
 *   blocked once past the window or when windowDays === 0.
 */
export function canCorrectEntry({ staff, isOwner = false, entryDate, today, windowDays } = {}) {
  const win = normalizeCorrectionWindowDays(windowDays);
  if (isOwner) {
    return { allowed: true, code: 'owner', windowDays: win };
  }
  if (!staff) {
    return {
      allowed: false,
      code: 'no_staff',
      windowDays: win,
      reason: 'Permission required to correct entries.',
    };
  }
  if (staff.status === 'Inactive') {
    return {
      allowed: false,
      code: 'inactive',
      windowDays: win,
      reason: 'Inactive staff cannot correct entries.',
    };
  }

  const mode = getStaffEntryCorrectionMode(staff);
  if (mode === 'always') {
    return { allowed: true, code: 'always', windowDays: win };
  }
  if (mode === 'off') {
    return {
      allowed: false,
      code: 'disabled',
      windowDays: win,
      reason: 'Entry correction is disabled for your account — ask Owner or Manager.',
    };
  }

  // mode === 'window'
  if (win <= 0) {
    return {
      allowed: false,
      code: 'window_disabled',
      windowDays: win,
      reason: 'Staff entry correction is turned off — ask Owner or Manager.',
    };
  }

  const elapsed = daysSinceEntry(entryDate, today);
  if (elapsed <= win) {
    return { allowed: true, code: 'within_window', daysElapsed: elapsed, windowDays: win };
  }

  return {
    allowed: false,
    code: 'window_expired',
    daysElapsed: elapsed,
    windowDays: win,
    reason: `${win}-day correction window passed — ask Owner or Manager.`,
  };
}

/** Return the student's latest non-voided renewal/admission record, or null. */
export function findLatestActiveRenewal(student) {
  const list = student?.renewalHistory || [];
  return list.find((r) => r && !r.voided) || null;
}

/** True when renewalId is the student's latest active (non-voided) admission/renewal. */
export function isLatestActiveRenewal(student, renewalId) {
  if (!renewalId) return false;
  const latest = findLatestActiveRenewal(student);
  return Boolean(latest && latest.renewalId === renewalId);
}

/** Suggest an expiry date given startDate and durationMonths using the library's billing helper. */
export function suggestCorrectedExpiry(startDate, durationMonths, { anchorDay, cycle } = {}) {
  const iso = String(startDate || '').slice(0, 10);
  if (!isIsoDate(iso)) return '';
  return periodEndDate(iso, Math.max(1, Number(durationMonths) || 1), { anchorDay, cycle });
}

/** Format a concise INR amount for diffs and banners. */
export function formatInr(amount) {
  const n = Number(amount || 0);
  return `₹${(Number.isFinite(n) ? n : 0).toLocaleString('en-IN')}`;
}

/** Format YYYY-MM-DD as '20 Feb 2027' for readable banners/diffs. */
export function formatShortDate(iso) {
  const v = String(iso || '').slice(0, 10);
  if (!isIsoDate(v)) return v || '—';
  const [y, m, d] = v.split('-').map(Number);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${String(d).padStart(2, '0')} ${months[m - 1]} ${y}`;
}

/**
 * Crisp 1-line pre-submit guardrail summary shown above Save in New Admission and Renew.
 * Example: "2 Months · Valid till 20 Feb 2027 · ₹3,600 · Cash"
 */
export function formatPreSubmitSummary({ durationMonths, expiryDate, netTotal, paymentMethod } = {}) {
  const m = Number(durationMonths || 0);
  const durLabel = m > 0 ? `${m} ${m === 1 ? 'Month' : 'Months'}` : 'Custom';
  const validLabel = expiryDate ? `Valid till ${formatShortDate(expiryDate)}` : 'Expiry not set';
  const amountLabel = formatInr(netTotal);
  const modeLabel = paymentMethod || 'Select mode';
  return `${durLabel} · ${validLabel} · ${amountLabel} · ${modeLabel}`;
}

/** Build a human-readable list of changed fields (old -> new) for preview and audit log. */
export function diffEntryCorrection(oldRecord, nextValues, oldPayment = null) {
  const changes = [];
  const oldPlan = oldRecord?.planName || '';
  const newPlan = nextValues.planName || oldPlan;
  if (oldPlan !== newPlan) {
    changes.push({ field: 'Plan', from: oldPlan || '—', to: newPlan || '—' });
  }

  const oldDur = Number(oldRecord?.durationMonths || 1);
  const newDur = Math.max(1, Number(nextValues.durationMonths || oldDur));
  if (oldDur !== newDur) {
    changes.push({
      field: 'Duration',
      from: `${oldDur} ${oldDur === 1 ? 'Month' : 'Months'}`,
      to: `${newDur} ${newDur === 1 ? 'Month' : 'Months'}`,
    });
  }

  const oldStart = String(oldRecord?.startDate || '').slice(0, 10);
  const newStart = String(nextValues.startDate || oldStart).slice(0, 10);
  if (oldStart !== newStart) {
    changes.push({ field: 'Start Date', from: formatShortDate(oldStart), to: formatShortDate(newStart) });
  }

  const oldEnd = String(oldRecord?.endDate || '').slice(0, 10);
  const newEnd = String(nextValues.expiryDate || oldEnd).slice(0, 10);
  if (oldEnd !== newEnd) {
    changes.push({ field: 'Expiry Date', from: formatShortDate(oldEnd), to: formatShortDate(newEnd) });
  }

  const oldNet = Number(oldRecord?.amountPaid ?? oldPayment?.netTotal ?? 0);
  const newBase = Number(nextValues.amountPaid ?? nextValues.basePrice ?? oldRecord?.basePrice ?? oldNet);
  const newDisc = Math.max(0, Number(nextValues.discount ?? 0));
  const newFine = Math.max(0, Number(nextValues.fine ?? 0));
  const newNet = Math.max(0, newBase - newDisc + newFine);
  if (oldNet !== newNet) {
    changes.push({ field: 'Net Amount', from: formatInr(oldNet), to: formatInr(newNet) });
  }

  const oldDisc = Number(oldRecord?.discount ?? oldPayment?.discount ?? 0);
  if (oldDisc !== newDisc) {
    changes.push({ field: 'Discount', from: formatInr(oldDisc), to: formatInr(newDisc) });
  }

  const oldFine = Number(oldRecord?.fine ?? oldPayment?.fine ?? 0);
  if (oldFine !== newFine) {
    changes.push({ field: 'Fine', from: formatInr(oldFine), to: formatInr(newFine) });
  }

  const oldMode = oldPayment?.method || oldRecord?.method || 'Cash';
  const newMode = nextValues.paymentMethod || oldMode;
  if (oldMode !== newMode) {
    changes.push({ field: 'Payment Mode', from: oldMode, to: newMode });
  }

  // Reference / UTR change (only when the caller supplied a reference value).
  if (nextValues.referenceNo !== undefined) {
    const oldRef = trimReference(oldPayment?.referenceNo);
    const targetMode = nextValues.paymentMethod || oldMode;
    const newRef = requiresReference(targetMode) ? trimReference(nextValues.referenceNo) : '';
    if (oldRef !== newRef) {
      changes.push({ field: 'Reference / UTR', from: oldRef || '—', to: newRef || '—' });
    }
  }

  return changes;
}

/**
 * Atomically build the replacement renewal, replacement payment, voided old records,
 * updated student fields (seat preserved, zero fake refund), and audit log entry.
 */
export function buildEntryCorrection({
  student,
  renewalId,
  corrections = {},
  newReceiptNo,
  today,
  staffName = 'Admin',
  existingPayment = null,
} = {}) {
  if (!student) return { error: 'Student not found.' };
  const renewals = Array.isArray(student.renewalHistory) ? student.renewalHistory : [];
  const idx = renewals.findIndex((r) => r && r.renewalId === renewalId);
  if (idx === -1) return { error: 'Entry not found.' };
  const rec = renewals[idx];
  if (rec.voided) return { error: 'Cannot correct a voided entry.' };
  if (!isLatestActiveRenewal(student, renewalId)) {
    return { error: 'Only the latest active admission or renewal entry can be corrected.' };
  }

  const reason = String(corrections.reason || '').trim();
  if (!reason) return { error: 'Please select or enter a correction reason.' };

  const startDate = String(corrections.startDate || rec.startDate || '').slice(0, 10);
  const expiryDate = String(corrections.expiryDate || rec.endDate || '').slice(0, 10);
  if (!isIsoDate(startDate) || !isIsoDate(expiryDate)) {
    return { error: 'Please enter valid start and expiry dates.' };
  }
  if (expiryDate < startDate) {
    return { error: 'Expiry date cannot be earlier than start date.' };
  }

  const receiptNo = String(newReceiptNo || `COR-${Date.now()}`);
  const basePrice = Math.max(0, Number(corrections.amountPaid ?? corrections.basePrice ?? rec.basePrice ?? rec.amountPaid ?? 0));
  const discount = Math.max(0, Number(corrections.discount ?? 0));
  const fine = Math.max(0, Number(corrections.fine ?? 0));
  const netTotal = Math.max(0, basePrice - discount + fine);
  const durationMonths = Math.max(1, Number(corrections.durationMonths || rec.durationMonths || 1));
  const planId = corrections.planId || rec.planId || student.planId || null;
  const planName = corrections.planName || rec.planName || student.planName || 'Standard Plan';

  const matchedStudentPayment =
    existingPayment ||
    (student.paymentHistory || []).find((p) => p && rec.receiptNo && p.receiptNo === rec.receiptNo) ||
    null;
  const paymentMethod = corrections.paymentMethod || matchedStudentPayment?.method || rec.method || 'Cash';

  // Reference / UTR: non-cash modes must carry one; Cash never keeps a stale reference.
  const referenceProvided = corrections.referenceNo !== undefined && corrections.referenceNo !== null;
  const nextReference = trimReference(referenceProvided ? corrections.referenceNo : matchedStudentPayment?.referenceNo);
  if (requiresReference(paymentMethod)) {
    const refErr = referenceError(paymentMethod, nextReference, { required: referenceProvided });
    if (refErr) return { error: refErr };
  }

  const changes = diffEntryCorrection(
    rec,
    {
      planName, durationMonths, startDate, expiryDate, amountPaid: basePrice, discount, fine, paymentMethod,
      ...(referenceProvided ? { referenceNo: nextReference } : {}),
    },
    matchedStudentPayment
  );

  const stamp = Date.now();
  const replacementRenewal = {
    ...rec,
    renewalId: `RN-COR-${stamp}`,
    planId,
    planName,
    durationMonths,
    startDate,
    endDate: expiryDate,
    amountPaid: netTotal,
    basePrice,
    discount,
    fine,
    method: paymentMethod,
    receiptNo,
    voided: false,
    voidedReason: undefined,
    status: 'Active',
    correctedFromReceiptNo: rec.receiptNo || null,
    correctedFromRenewalId: rec.renewalId,
    correctionReason: reason,
    correctedAt: today,
    correctedBy: staffName,
    seatNo: student.seatNo || rec.seatNo,
  };

  const replacementPayment = {
    ...(matchedStudentPayment || {}),
    receiptNo,
    studentId: student.id,
    studentName: student.name,
    branchId: student.branchId,
    seatNo: student.seatNo || matchedStudentPayment?.seatNo || 'Non-Fixed Seat',
    seatName: student.seatNo || matchedStudentPayment?.seatName || 'Non-Fixed Seat',
    planId,
    planName,
    durationMonths,
    amount: basePrice,
    discount,
    fine,
    netTotal,
    method: paymentMethod,
    ...(requiresReference(paymentMethod) && nextReference ? { referenceNo: nextReference } : { referenceNo: undefined }),
    date: matchedStudentPayment?.date || rec.paidOn || rec.date || today,
    paidOn: matchedStudentPayment?.paidOn || rec.paidOn || rec.date || today,
    periodStart: startDate,
    periodEnd: expiryDate,
    voided: false,
    voidedReason: undefined,
    voidedAt: undefined,
    voidedBy: undefined,
    replacedByReceiptNo: undefined,
    status: 'Paid',
    correctedFromReceiptNo: rec.receiptNo || null,
    correctionReason: reason,
    correctedAt: today,
    correctedBy: staffName,
    staffName: staffName || matchedStudentPayment?.staffName || rec.staffName || 'Admin',
  };

  const updatedRenewals = [
    replacementRenewal,
    ...renewals.map((r) =>
      r.renewalId === renewalId
        ? {
            ...r,
            voided: true,
            voidedReason: 'Corrected',
            status: 'Voided (Corrected)',
            voidedAt: today,
            voidedBy: staffName,
            replacedByReceiptNo: receiptNo,
          }
        : r
    ),
  ];

  const existingPayments = Array.isArray(student.paymentHistory) ? student.paymentHistory : [];
  const updatedStudentPayments = [
    replacementPayment,
    ...existingPayments.map((p) =>
      rec.receiptNo && p.receiptNo === rec.receiptNo
        ? {
            ...p,
            voided: true,
            voidedReason: 'Corrected',
            status: 'Voided (Corrected)',
            voidedAt: today,
            voidedBy: staffName,
            replacedByReceiptNo: receiptNo,
          }
        : p
    ),
  ];

  const auditEntry = {
    id: `COR-${stamp}`,
    correctedBy: staffName,
    correctedAt: today,
    reason,
    oldReceiptNo: rec.receiptNo || null,
    newReceiptNo: receiptNo,
    oldRenewalId: rec.renewalId,
    newRenewalId: replacementRenewal.renewalId,
    changes,
  };

  const nextStatus = expiryDate >= today ? 'Active' : 'Expired';

  const studentUpdates = {
    planId,
    planName,
    startDate,
    expiryDate,
    amountPaid: netTotal,
    status: nextStatus,
    seatNo: student.seatNo, // Explicitly preserve seat — never freed
    renewalHistory: updatedRenewals,
    paymentHistory: updatedStudentPayments,
    correctionHistory: [auditEntry, ...(student.correctionHistory || [])],
  };

  return {
    oldReceiptNo: rec.receiptNo || null,
    newReceiptNo: receiptNo,
    replacementRenewal,
    replacementPayment,
    auditEntry,
    studentUpdates,
  };
}

/** Patch a top-level payments[] entry to Voided (Corrected), preserving the row for audit. */
export const markPaymentVoidedCorrected = (payment, { today, staffName, replacedByReceiptNo } = {}) =>
  payment
    ? {
        ...payment,
        voided: true,
        voidedReason: 'Corrected',
        status: 'Voided (Corrected)',
        voidedAt: today || payment.voidedAt || null,
        voidedBy: staffName || payment.voidedBy || null,
        replacedByReceiptNo: replacedByReceiptNo || payment.replacedByReceiptNo || null,
      }
    : payment;

// ---------- WhatsApp auto-send of the corrected receipt PDF ----------

/** True when the library's WhatsApp is confirmed connected. */
export function isWhatsappConnected(wa) {
  return Boolean(wa && wa.checked && wa.allowed !== false && wa.state === 'connected');
}

const hasPhone = (phone) => String(phone || '').replace(/\D/g, '').length >= 10;

/**
 * State of the "Auto-send updated receipt PDF on WhatsApp" checkbox.
 * Never blocks saving: when it cannot send, the checkbox is off and a short note explains why.
 */
export function correctedReceiptAutoSendState({ wa, studentPhone } = {}) {
  if (!hasPhone(studentPhone)) {
    return { canSend: false, defaultChecked: false, note: 'Student has no phone number.' };
  }
  if (wa && wa.checked && wa.allowed !== false && ['disconnected', 'not_created'].includes(wa.state)) {
    return {
      canSend: false,
      defaultChecked: false,
      note: 'WhatsApp disconnected — corrected receipt will be saved so you can send it later.',
    };
  }
  if (!isWhatsappConnected(wa)) {
    return { canSend: true, defaultChecked: false, note: 'WhatsApp status is not confirmed — tick to try sending.' };
  }
  return { canSend: true, defaultChecked: true, note: '' };
}

/**
 * Same rule as the manual "Send receipt PDF" button in the student Payments tab:
 * renewal_receipt when the student has any earlier receipt, otherwise admission_receipt.
 * The corrected (voided) original is ignored so a corrected first admission stays an admission receipt.
 */
export function receiptTypeForCorrectedEntry(student, newReceiptNo, oldReceiptNo) {
  const rows = Array.isArray(student?.paymentHistory) ? student.paymentHistory : [];
  const earlier = rows.filter((p) => {
    if (!p || !paymentRowCanOpenReceipt(p)) return false;
    const key = p.receiptNo || p.id;
    if (key === newReceiptNo) return false;
    if (oldReceiptNo && key === oldReceiptNo) return false;
    return true;
  });
  const replacement = rows.find((p) => p && p.receiptNo === newReceiptNo);
  return earlier.length || /renew/i.test(replacement?.planName || replacement?.type || '')
    ? 'renewal_receipt'
    : 'admission_receipt';
}

const isNotFoundYet = (r, err) => {
  if (err && (err.status === 404 || /not[ _-]?found/i.test(String(err.message || '')))) return true;
  if (!r || typeof r !== 'object') return false;
  const text = [r.error, r.reason, typeof r.message === 'string' ? r.message : r.message?.error, r.code]
    .filter(Boolean).join(' ');
  return r.statusCode === 404 || /not[ _-]?found|NOT_FOUND/i.test(text);
};

const sendFailureReason = (r, err) => {
  if (err) return String(err.message || 'send failed').slice(0, 120);
  if (!r) return 'no response';
  if (r.status === 'skipped') return `skipped${r.reason ? `: ${r.reason}` : ''}`;
  return String(r.error || r.message?.error || (typeof r.message === 'string' ? r.message : '') || 'could not send').slice(0, 120);
};

/**
 * Send the corrected receipt PDF after it has been saved on the server.
 * Waits for the pending sync first, retries once after retryDelayMs when the server
 * says the receipt is not found yet (still syncing). Never throws.
 * Returns { sent: boolean, reason?: string, duplicate?: boolean }.
 */
export async function sendCorrectedReceiptPdf({
  receiptNo,
  receiptType,
  send,
  waitForSync,
  retryDelayMs = 1500,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {
  if (!receiptNo || typeof send !== 'function') return { sent: false, reason: 'missing receipt' };
  try { await waitForSync?.(); } catch { /* send anyway; the retry below covers a slow sync */ }
  const attempt = async () => {
    try {
      const r = await send(receiptNo, receiptType);
      if (r?.status === 'sent' || r?.status === 'duplicate') return { sent: true, duplicate: r.status === 'duplicate' };
      return { sent: false, reason: sendFailureReason(r), notFound: isNotFoundYet(r) };
    } catch (err) {
      return { sent: false, reason: sendFailureReason(null, err), notFound: isNotFoundYet(null, err) };
    }
  };
  let out = await attempt();
  if (!out.sent && out.notFound) {
    await sleep(retryDelayMs);
    try { await waitForSync?.(); } catch { /* ignore */ }
    out = await attempt();
  }
  return out.sent ? { sent: true, duplicate: out.duplicate } : { sent: false, reason: out.reason };
}

/** Toast text after a correction, with or without the WhatsApp result. */
export function correctedReceiptToast(newReceiptNo, sendResult) {
  if (!sendResult) return `Entry corrected! New receipt ${newReceiptNo} saved.`;
  if (sendResult.sent) return `Entry corrected! New receipt ${newReceiptNo} saved & sent on WhatsApp.`;
  return `Entry corrected! New receipt ${newReceiptNo} saved (WhatsApp not sent: ${sendResult.reason || 'not sent'}).`;
}
