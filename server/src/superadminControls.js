/**
 * Module 4: Super Admin library controls.
 *  - per-library custom student limit override (set / clear back to plan default)
 *  - manual payment confirmation / plan activation (+1 month or custom end date)
 * Both are Super Admin only and write an audit log entry with before/after values.
 */
import express from 'express';
import { requireRole } from './auth.js';
import { audit } from './audit.js';
import { Library } from './models.js';
import { SoftwarePlan } from './plans.js';
import { addInterval } from './billing.js';
import { effectiveStatus } from './subscriptionAccess.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const httpError = (status, message, code) => Object.assign(new Error(message), { status, code });
const posInt = (v) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);
const overrideOf = (lib) => posInt(lib?.studentLimit);
const cleanText = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

/** Student limit view for one library: override, plan default and the effective value. */
export async function studentLimitView(lib) {
  const planId = lib?.planId || lib?.subscription?.planId || null;
  const plan = planId ? await SoftwarePlan.findOne({ planId }).lean() : null;
  const override = overrideOf(lib);
  const planDefault = posInt(plan?.studentLimit);
  const effective = override ?? planDefault ?? null;
  return {
    libraryId: lib.libraryId,
    override,
    planId,
    planName: plan?.name || planId || null,
    planDefault,
    effective,
    source: override ? 'override' : planDefault ? 'plan' : 'unlimited',
  };
}

/** Parse a custom end date. YYYY-MM-DD means the end of that day in India (23:59:59.999 IST). */
export function parseCustomEndDate(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const d = new Date(`${text}T23:59:59.999+05:30`);
    if (!Number.isFinite(d.getTime())) return null;
    // Reject impossible dates such as 2027-02-30.
    const check = new Date(d.getTime() - 5.5 * 3600e3);
    if (check.toISOString().slice(0, 10) !== text) return null;
    return d;
  }
  if (!/^\d{4}-\d{2}-\d{2}T/.test(text)) return null;
  const d = new Date(text);
  return Number.isFinite(d.getTime()) ? d : null;
}

/**
 * Compute the subscription after a manual confirmation. Pure; exported for tests.
 * add_month: +1 calendar month from max(now, currentPeriodEnd); from now when expired.
 * custom_date: the given future end date.
 */
export function manualActivation(sub, { mode, endDate }, now = new Date()) {
  const existing = sub && typeof sub === 'object' ? { ...sub } : {};
  const prevStatus = effectiveStatus(existing.status ? existing : null, now);
  const oldEnd = existing.currentPeriodEnd ? new Date(existing.currentPeriodEnd) : null;
  const oldEndValid = oldEnd && Number.isFinite(oldEnd.getTime()) ? oldEnd : null;
  const wasActive = prevStatus === 'active' && oldEndValid && oldEndValid > now;
  let newEnd;
  if (mode === 'add_month') {
    const base = oldEndValid && oldEndValid > now ? oldEndValid : now;
    newEnd = addInterval(base, 'month');
  } else if (mode === 'custom_date') {
    newEnd = parseCustomEndDate(endDate);
    if (!newEnd) throw httpError(400, 'Enter a valid custom end date.', 'invalid_end_date');
    if (newEnd <= now) throw httpError(400, 'The custom end date must be in the future.', 'end_date_in_past');
  } else {
    throw httpError(400, 'Choose +1 month or a custom end date.', 'invalid_mode');
  }
  const restart = !wasActive; // newly activating, expired, trial, pending or past due
  const next = {
    ...existing,
    status: 'active',
    interval: existing.interval || 'month',
    currentPeriodEnd: newEnd,
    currentPeriodStart: restart ? now : (existing.currentPeriodStart || existing.startedAt || now),
    startedAt: existing.startedAt || now,
    cancelAtPeriodEnd: false,
    trialEndsAt: null,
    lastPaymentAt: now,
    manualActivationAt: now,
  };
  // Clear lock / pending state cleanly.
  for (const k of ['pendingPlanId', 'pendingInterval', 'pendingEffectiveAt', 'pastDueAt', 'paymentFailedAt', 'graceEndsAt', 'lockedAt', 'cancelledAt']) {
    if (k in next) next[k] = null;
  }
  if (!next.planId && existing.planId) next.planId = existing.planId;
  return {
    next,
    previous: { status: prevStatus, storedStatus: existing.status || null, currentPeriodEnd: oldEndValid },
    current: { status: 'active', currentPeriodEnd: newEnd },
    restarted: restart,
  };
}

export async function setStudentLimitOverride(req, libraryId, body) {
  if (!body || !Object.prototype.hasOwnProperty.call(body, 'studentLimit')) {
    throw httpError(400, 'Send studentLimit as a positive whole number, or null to use the plan default.', 'student_limit_required');
  }
  const raw = body.studentLimit;
  let value = null;
  if (raw !== null && raw !== '') {
    const n = typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : raw;
    if (typeof n !== 'number' || !Number.isInteger(n) || n <= 0 || n > 1000000) {
      throw httpError(400, 'Student limit must be a positive whole number.', 'invalid_student_limit');
    }
    value = n;
  }
  const lib = await Library.findOne({ libraryId }).lean();
  if (!lib) throw httpError(404, 'Library not found', 'not_found');
  const before = await studentLimitView(lib);
  await Library.updateOne({ libraryId }, { $set: { studentLimit: value } });
  const after = await studentLimitView({ ...lib, studentLimit: value });
  const reason = cleanText(body.reason, 500) || undefined;
  await audit(req, value === null ? 'library.student_limit_reset' : 'library.student_limit_override', {
    tenantId: libraryId, target: libraryId, reason,
    detail: {
      previousOverride: before.override, newOverride: after.override,
      previousEffective: before.effective, newEffective: after.effective,
      planDefault: after.planDefault,
    },
  });
  return { ok: true, studentLimit: after };
}

export async function confirmManualPayment(req, libraryId, body = {}, now = new Date()) {
  const mode = body.mode === 'add_month' || body.mode === 'custom_date' ? body.mode : null;
  if (!mode) throw httpError(400, 'Choose +1 month or a custom end date.', 'invalid_mode');
  const lib = await Library.findOne({ libraryId }).lean();
  if (!lib) throw httpError(404, 'Library not found', 'not_found');
  const result = manualActivation(lib.subscription, { mode, endDate: body.endDate }, now);
  const paymentReference = cleanText(body.paymentReference, 200);
  const note = cleanText(body.note, 500);
  if (paymentReference) result.next.lastPaymentRef = paymentReference;
  if (!result.next.planId && lib.planId) result.next.planId = lib.planId;
  await Library.updateOne({ libraryId }, { $set: { subscription: result.next } });
  await audit(req, 'library.manual_payment_confirmed', {
    tenantId: libraryId, target: libraryId, reason: note || undefined,
    detail: {
      mode,
      previousStatus: result.previous.status,
      previousStoredStatus: result.previous.storedStatus,
      newStatus: 'active',
      previousExpiry: result.previous.currentPeriodEnd ? result.previous.currentPeriodEnd.toISOString() : null,
      newExpiry: result.current.currentPeriodEnd.toISOString(),
      paymentReference,
      note,
      periodRestarted: result.restarted,
    },
  });
  return {
    ok: true,
    libraryId,
    subscription: {
      status: 'active',
      previousStatus: result.previous.status,
      previousExpiry: result.previous.currentPeriodEnd,
      currentPeriodStart: result.next.currentPeriodStart,
      currentPeriodEnd: result.next.currentPeriodEnd,
    },
    paymentReference,
    note,
  };
}

export function createSuperAdminControlsRouter() {
  const r = express.Router();
  r.use(requireRole('superadmin'));

  r.get('/libraries/:libraryId/student-limit', wrap(async (req, res) => {
    const lib = await Library.findOne({ libraryId: String(req.params.libraryId) }).lean();
    if (!lib) return res.status(404).json({ error: 'Library not found' });
    res.json({ studentLimit: await studentLimitView(lib) });
  }));

  r.put('/libraries/:libraryId/student-limit', wrap(async (req, res) => {
    res.json(await setStudentLimitOverride(req, String(req.params.libraryId), req.body));
  }));

  r.post('/libraries/:libraryId/manual-payment', wrap(async (req, res) => {
    res.json(await confirmManualPayment(req, String(req.params.libraryId), req.body || {}));
  }));

  return r;
}
