/**
 * Calendar-based Subscription and Billing Utilities
 *
 * Implements strict calendar month arithmetic (respecting 28/29/30/31 day months),
 * anniversary billing, grace period calculations, and custom due-date extensions.
 * Month steps use the same anchored helper as library billing cycles.
 */
import { addDays, addMonthsAnchored, cycleConfig, cycleFor } from './billingCycle.js';
import { subscriptionLifecycle, periodSnapshots } from './subscriptionLifecycle.js';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Today's calendar date in Asia/Kolkata, as YYYY-MM-DD. */
export function todayIST(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d);
}

export function isIsoDate(value) {
  const v = String(value || '').slice(0, 10);
  if (!ISO_DAY.test(v)) return false;
  const [y, m, d] = v.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Payment date window: not in the future, and not more than 60 days ago.
 * Returns '' when the date is allowed, otherwise a short message in plain English.
 */
export function validatePaidOn(paidOn, today = todayIST()) {
  const v = String(paidOn || '').slice(0, 10);
  if (!isIsoDate(v)) return 'Enter a valid payment date (YYYY-MM-DD).';
  const day = String(today || '').slice(0, 10);
  if (v > day) return 'Payment date cannot be in the future.';
  if (v < addDays(day, -60)) return 'Payment date cannot be more than 60 days ago.';
  return '';
}

/** Latest period start we accept: one calendar year after today, to catch typo years. */
export function joiningDateMax(today = todayIST()) {
  const day = asIso(today) || todayIST();
  return addMonthsAnchored(day, 12);
}

/**
 * Period start may be today, in the past, or up to one year ahead.
 * Returns '' when the date is allowed, otherwise a short message in plain English.
 */
export function validateJoiningDate(joiningDate, today = todayIST()) {
  const v = String(joiningDate || '').slice(0, 10);
  if (!isIsoDate(v)) return 'Enter the period start date.';
  if (v > joiningDateMax(today)) return 'Period start cannot be more than 1 year in the future.';
  return '';
}

/**
 * Format a Date object to 'YYYY-MM-DD'
 */
export function formatDate(date) {
  if (!date) return '';
  const d = typeof date === 'string' ? new Date(date) : date;
  if (isNaN(d.getTime())) return '';
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

const MONTH_NAMES_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Inclusive period end for staff, e.g. 2026-12-31 → "31 Dec 2026". Uses the calendar date, not the machine timezone. */
export function formatPeriodEnd(iso) {
  const raw = String(iso || '').slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!m) return '';
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return '';
  return `${day} ${MONTH_NAMES_SHORT[month - 1]} ${year}`;
}

/**
 * Parse 'YYYY-MM-DD' safely without timezone offset issues
 */
export function parseDate(dateStr) {
  if (!dateStr) return new Date();
  if (dateStr instanceof Date) return new Date(dateStr.getTime());
  const parts = String(dateStr).split('T')[0].split('-');
  if (parts.length === 3) {
    const y = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10) - 1;
    const d = parseInt(parts[2], 10);
    return new Date(y, m, d, 12, 0, 0); // Noon prevents any midnight daylight-saving drift
  }
  return new Date(dateStr);
}

function asIso(value) {
  if (!value) return '';
  if (value instanceof Date) return formatDate(value);
  return String(value).slice(0, 10);
}

function resolvedCycle(cycle) {
  if (!cycle) return cycleConfig({});
  return cycle.mode ? cycle : cycleConfig(cycle);
}

/**
 * Inclusive period end. Default rule: end = start + N months − 1 day, keeping the
 * anchor day of the month (31 Jan → 28 Feb → 31 Mar; 29 Feb stays on the 29th in
 * leap years and the last day of February otherwise).
 * Every-N-days libraries extend by N × the library cycle length instead of months.
 */
export function periodEndDate(startDate, durationMonths = 1, { anchorDay, cycle } = {}) {
  const start = asIso(startDate);
  const n = Math.max(1, parseInt(durationMonths, 10) || 1);
  const c = resolvedCycle(cycle);
  if (c.mode === 'N_DAYS') return addDays(start, n * c.cycleDays - 1);
  // Anniversary, calendar-month and yearly plans: N months from the anchor day, inclusive end.
  // Yearly libraries still take the duration in months (12 months = one year). The owner
  // "align to library cycle" option walks real yearly / calendar cycles separately.
  const next = addMonthsAnchored(start, n, anchorDay || undefined);
  return addDays(next, -1);
}

/**
 * Add calendar months to a start date and subtract 1 day to get the period expiry.
 * Pass anchorDay to keep a 31st / 29 Feb start when this period itself began on a
 * shorter month (for example a renewal that continued from 28 Feb).
 */
/**
 * Inclusive end for N months (0 allowed) plus extra calendar days immediately after.
 * 0 months and 5 days from 1 Dec is 5 Dec; 1 month + 5 days from 1 Dec is 5 Jan.
 */
export function periodEndWithExtraDays(startDate, durationMonths = 0, extraDays = 0, opts = {}) {
  const start = asIso(startDate);
  const months = Math.max(0, parseInt(durationMonths, 10) || 0);
  const days = Math.max(0, parseInt(extraDays, 10) || 0);
  if (months <= 0 && days <= 0) return start;
  const end = months > 0 ? periodEndDate(start, months, opts) : addDays(start, -1);
  return days > 0 ? addDays(end, days) : end;
}

export function calculateSubscriptionExpiry(startDate, durationMonths = 1, anchorDay) {
  return periodEndDate(startDate, durationMonths, { anchorDay });
}

/**
 * Next renewal starts the day after the previous end date, whether that end
 * is still ahead or already past. A missing end date falls back to `asOf`.
 */
export function calculateRenewalStartDate(currentExpiryDate, asOf = todayIST()) {
  const end = asIso(currentExpiryDate);
  if (!isIsoDate(end)) return asIso(asOf) || todayIST();
  return addDays(end, 1);
}

/** Paid more than one month after the old end date (the end date's own day, one month later). */
export function isMoreThanOneMonthLate(previousEnd, paidOn) {
  const end = asIso(previousEnd);
  const paid = asIso(paidOn);
  if (!isIsoDate(end) || !isIsoDate(paid) || paid <= end) return false;
  return paid > addMonthsAnchored(end, 1);
}

/** Day of month to keep across renewals. Prefers an explicit anchor, then the join date. */
export function anchorDayFromStudent(student) {
  if (!student) return undefined;
  const explicit = Number(student.billingAnchorDay);
  if (explicit >= 1 && explicit <= 31) return explicit;
  const src = student.joinedDate || student.renewalHistory?.[0]?.startDate || student.startDate;
  const day = Number(asIso(src).slice(8, 10));
  return day >= 1 && day <= 31 ? day : undefined;
}

/** Days in a calendar month (1–12), using UTC so the result does not depend on the machine timezone. */
function daysInMonthUtc(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Anchor for a monthly renewal. Use the new start's day, except when the previous
 * anchor is still valid: the start is that day, or the last day of a shorter month
 * (31 Jan → 28/29 Feb, then the 31st again). A short day-plan ending on the 30th
 * must not keep 30 when the new start is 1 Dec (that would run to 29 Jan).
 */
export function renewalAnchorDay(start, previousAnchor) {
  const iso = asIso(start);
  if (!isIsoDate(iso)) return undefined;
  const startDay = Number(iso.slice(8, 10));
  const anchor = Number(previousAnchor);
  if (!(anchor >= 1 && anchor <= 31)) return startDay;
  const year = Number(iso.slice(0, 4));
  const month = Number(iso.slice(5, 7));
  const dim = daysInMonthUtc(year, month);
  if (startDay === anchor) return anchor;
  if (anchor > dim && startDay === dim) return anchor;
  return startDay;
}

/**
 * One renewal period. Start is the day after the previous end (early or late).
 * If the payment is more than a month late and choice is 'fresh', start is the
 * chosen date (default: the payment date). End follows periodEndDate.
 * alignTo walks library cycles from the day after that date (owner "align" option).
 */
export function planRenewalPeriod({
  previousEnd, paidOn, durationMonths = 1, choice = 'continue', freshStart, anchorDay, cycle, alignTo,
  alignExtraMonths = 0, extraDays = 0, customStart, customEnd,
} = {}) {
  const paid = asIso(paidOn) || todayIST();
  const longGap = isMoreThanOneMonthLate(previousEnd, paid);
  const useFresh = choice === 'fresh' && longGap;
  const customFrom = asIso(customStart);
  const customTo = asIso(customEnd);
  if (isIsoDate(customFrom) && isIsoDate(customTo) && customTo >= customFrom) {
    const billingAnchorDay = renewalAnchorDay(customFrom, useFresh ? undefined : anchorDay);
    return { start: customFrom, end: customTo, longGap, choice: 'custom', billingAnchorDay };
  }
  const start = useFresh
    ? (asIso(freshStart) || paid)
    : calculateRenewalStartDate(previousEnd, paid);
  const chosen = useFresh ? 'fresh' : 'continue';
  const days = Math.max(0, parseInt(extraDays, 10) || 0);
  if (alignTo && isIsoDate(asIso(alignTo))) {
    const c = resolvedCycle(cycle);
    let end = asIso(alignTo);
    let next = addDays(end, 1);
    const extra = Math.max(0, parseInt(alignExtraMonths, 10) || 0);
    for (let i = 0; i < extra; i++) {
      const cy = cycleFor(next, c);
      end = cy.end;
      next = addDays(cy.end, 1);
    }
    if (days > 0) end = addDays(end, days);
    const billingAnchorDay = renewalAnchorDay(start, useFresh ? undefined : anchorDay);
    return { start, end, longGap, choice: chosen, billingAnchorDay };
  }
  const resolvedAnchor = useFresh ? undefined : renewalAnchorDay(start, anchorDay);
  const months = Math.max(0, parseInt(durationMonths, 10) || 0);
  const end = (months <= 0 && days <= 0)
    ? periodEndDate(start, durationMonths, { anchorDay: resolvedAnchor, cycle })
    : periodEndWithExtraDays(start, months, days, { anchorDay: resolvedAnchor, cycle });
  return { start, end, longGap, choice: chosen, billingAnchorDay: resolvedAnchor || Number(String(start).slice(8, 10)) };
}

/** Same dates for the single-student renew screen and bulk renew. */
export function renewalPeriodForStudent(student, opts = {}) {
  const period = planRenewalPeriod({
    previousEnd: student?.expiryDate || student?.endDate,
    anchorDay: anchorDayFromStudent(student),
    ...opts,
  });
  const billingAnchorDay = period.billingAnchorDay
    || Number(String(period.start).slice(8, 10));
  return { ...period, billingAnchorDay };
}

/** Append a renewal without throwing when older students have no history arrays. */
export function applyRenewalToStudent(student, renewal, payment, opts = {}) {
  const { billingAnchorDay } = opts;
  const s = student || {};
  const months = Number(renewal?.durationMonths || s.durationMonths || 1);
  return {
    ...s,
    planId: renewal?.planId || s.planId,
    shiftId: renewal?.shiftId || s.shiftId,
    shift: renewal?.shift || s.shift,
    durationMonths: months,
    startDate: renewal?.startDate,
    expiryDate: renewal?.endDate || renewal?.expiryDate,
    status: 'Active',
    billingAnchorDay: billingAnchorDay || s.billingAnchorDay || anchorDayFromStudent(s),
    renewalHistory: [renewal, ...(Array.isArray(s.renewalHistory) ? s.renewalHistory : [])],
    paymentHistory: [payment, ...(Array.isArray(s.paymentHistory) ? s.paymentHistory : [])],
    ...(opts.snapshots || {}),
  };
}

/**
 * Calculate effective student status considering grace period and custom extensions
 * 
 * @param {Object} student 
 * @param {number} defaultGraceDays 
 * @returns {{ status: 'Active' | 'Grace Period' | 'Expired', label: string, isGrace: boolean, daysRemaining: number }}
 */
export function getSubscriptionStatus(student, defaultGraceDays = 3, today = todayIST()) {
  const settings = defaultGraceDays && typeof defaultGraceDays === 'object'
    ? defaultGraceDays
    : { gracePeriodDays: defaultGraceDays };
  const life = subscriptionLifecycle(student, { settings, today });
  return { ...life, isGrace: life.status === 'Grace Period' };
}

export { periodSnapshots };
