// Issue #9: one billing cycle per library, pro-rating by calendar days.
// Rules (approved): count calendar days, round only the final amount to the nearest rupee.
// Modes: ANNIVERSARY (each student's own date, no pro-rating), CALENDAR_MONTH, N_DAYS, YEARLY.
// Existing students keep their stored dates; these helpers never change stored data.

const pad = (n) => String(n).padStart(2, '0');
const parse = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number); return { y, m, d }; };
const toUTC = (iso) => { const { y, m, d } = parse(iso); return Date.UTC(y, m - 1, d); };
const fromUTC = (ms) => new Date(ms).toISOString().slice(0, 10);
const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

export const addDays = (iso, n) => fromUTC(toUTC(iso) + n * 864e5);
/** Calendar days from a to b, both included. */
export const daysInclusive = (a, b) => Math.round((toUTC(b) - toUTC(a)) / 864e5) + 1;

/** Same day-of-month n months later; short months use their last day (no drift: 31 Jan -> 28 Feb -> 31 Mar). */
export function addMonthsAnchored(iso, months, anchorDay) {
  const { y, m, d } = parse(iso);
  const day = anchorDay || d;
  const total = (m - 1) + months;
  const yy = y + Math.floor(total / 12), mm = (total % 12) + 1;
  return `${yy}-${pad(mm)}-${pad(Math.min(day, daysInMonth(yy, mm)))}`;
}

/** n-th anniversary due date from the join date (always computed from the join date, so no drift). */
export const anniversaryDue = (joinDate, n) => addMonthsAnchored(joinDate, n);

export const CYCLE_MODES = ['ANNIVERSARY', 'CALENDAR_MONTH', 'N_DAYS', 'YEARLY'];

export const CYCLE_MODE_LABELS = {
  ANNIVERSARY: 'Anniversary',
  CALENDAR_MONTH: 'Calendar month',
  N_DAYS: 'Every N days',
  YEARLY: 'Yearly',
};

/** Library cycle settings from the settings object (with safe defaults). */
export function cycleConfig(settings = {}) {
  const mode = CYCLE_MODES.includes(settings.billingCycleMode) ? settings.billingCycleMode : 'ANNIVERSARY';
  return {
    mode,
    calendarBillingDay: Math.min(28, Math.max(1, Number(settings.calendarBillingDay) || 1)),
    cycleDays: Math.max(1, Math.round(Number(settings.cycleDays) || 30)),
    cycleAnchorDate: /^\d{4}-\d{2}-\d{2}$/.test(settings.cycleAnchorDate || '') ? settings.cycleAnchorDate : null,
  };
}

/** Fields worth storing on a plan for one mode (same defaults as library settings). */
export function normalizePlanBillingCycle(input) {
  if (!input || !CYCLE_MODES.includes(input.mode)) return null;
  const cfg = cycleConfig({
    billingCycleMode: input.mode,
    calendarBillingDay: input.calendarBillingDay,
    cycleDays: input.cycleDays,
    cycleAnchorDate: input.cycleAnchorDate,
  });
  const stored = { mode: cfg.mode };
  if (cfg.mode === 'CALENDAR_MONTH') stored.calendarBillingDay = cfg.calendarBillingDay;
  if (cfg.mode === 'N_DAYS') {
    stored.cycleDays = cfg.cycleDays;
    if (cfg.cycleAnchorDate) stored.cycleAnchorDate = cfg.cycleAnchorDate;
  }
  if (cfg.mode === 'YEARLY' && cfg.cycleAnchorDate) stored.cycleAnchorDate = cfg.cycleAnchorDate;
  return stored;
}

/**
 * Cycle used for a student on this plan. A saved plan.billingCycle wins.
 * Plans with no mode keep the library default.
 */
export function effectiveCycleConfig(settings = {}, plan = null) {
  const raw = plan?.billingCycle;
  if (!raw || !CYCLE_MODES.includes(raw.mode)) return cycleConfig(settings);
  return cycleConfig({
    billingCycleMode: raw.mode,
    calendarBillingDay: raw.calendarBillingDay != null && raw.calendarBillingDay !== '' ? raw.calendarBillingDay : settings.calendarBillingDay,
    cycleDays: raw.cycleDays != null && raw.cycleDays !== '' ? raw.cycleDays : settings.cycleDays,
    cycleAnchorDate: raw.cycleAnchorDate || settings.cycleAnchorDate,
  });
}

/** The library cycle that contains `date`: { start, end, totalDays }. ANNIVERSARY returns the student's own month. */
export function cycleFor(date, cfg) {
  const c = cfg.mode ? cfg : cycleConfig(cfg);
  if (c.mode === 'CALENDAR_MONTH') {
    const { y, m, d } = parse(date);
    const bd = c.calendarBillingDay;
    let start = `${y}-${pad(m)}-${pad(bd)}`;
    if (d < bd) start = addMonthsAnchored(start, -1, bd);
    const end = addDays(addMonthsAnchored(start, 1, bd), -1);
    return { start, end, totalDays: daysInclusive(start, end) };
  }
  if (c.mode === 'N_DAYS') {
    const anchor = c.cycleAnchorDate || `${parse(date).y}-01-01`;
    const k = Math.floor((toUTC(date) - toUTC(anchor)) / 864e5 / c.cycleDays);
    const start = addDays(anchor, k * c.cycleDays);
    return { start, end: addDays(start, c.cycleDays - 1), totalDays: c.cycleDays };
  }
  if (c.mode === 'YEARLY') {
    const anchor = c.cycleAnchorDate || `${parse(date).y}-01-01`;
    const { m: am, d: ad } = parse(anchor);
    const y = parse(date).y;
    let start = addMonthsAnchored(`${y}-${pad(am)}-01`, 0, ad);
    if (start > date) start = addMonthsAnchored(`${y - 1}-${pad(am)}-01`, 0, ad);
    const next = addMonthsAnchored(`${parse(start).y + 1}-${pad(am)}-01`, 0, ad);
    const end = addDays(next, -1);
    return { start, end, totalDays: daysInclusive(start, end) };
  }
  const end = addDays(anniversaryDue(date, 1), -1);
  return { start: date, end, totalDays: daysInclusive(date, end) };
}

/** fee x remaining/total days, rounded once at the end. */
export const proRate = (fee, remainingDays, totalDays) => Math.round((Number(fee) * remainingDays) / totalDays);

/**
 * Charge for inclusive calendar days starting at `fromDate`.
 * The day rate in each calendar month is monthlyFee / days-in-that-month.
 * `raw` is unrounded so a larger total can be rounded once at the end.
 */
export function extraDaysCharge(monthlyFee, fromDate, days) {
  const n = Math.max(0, parseInt(days, 10) || 0);
  const fee = Number(monthlyFee) || 0;
  if (n <= 0 || !fromDate) {
    return { raw: 0, amount: 0, from: fromDate || null, to: fromDate ? addDays(fromDate, -1) : null, days: 0, segments: [] };
  }
  let remaining = n;
  let cursor = fromDate;
  let raw = 0;
  const segments = [];
  while (remaining > 0) {
    const { y, m, d } = parse(cursor);
    const dim = daysInMonth(y, m);
    const take = Math.min(remaining, dim - d + 1);
    raw += (fee * take) / dim;
    const to = addDays(cursor, take - 1);
    segments.push({ from: cursor, to, days: take, totalDays: dim });
    remaining -= take;
    cursor = addDays(cursor, take);
  }
  return { raw, amount: Math.round(raw), from: fromDate, to: addDays(fromDate, n - 1), days: n, segments };
}

/** Walk whole cycles from the day after `fromEnd`, then optional extra calendar days. */
function extendAfterCycleEnd(fromEnd, cfg, monthly, months, extraDays) {
  let end = fromEnd;
  let next = addDays(end, 1);
  const m = Math.max(0, parseInt(months, 10) || 0);
  const d = Math.max(0, parseInt(extraDays, 10) || 0);
  for (let i = 0; i < m; i++) {
    const cy = cycleFor(next, cfg);
    end = cy.end;
    next = addDays(cy.end, 1);
  }
  const monthStart = m > 0 ? addDays(fromEnd, 1) : null;
  const monthEnd = m > 0 ? end : null;
  let daysCharge = { raw: 0, amount: 0, days: 0, from: null, to: null, segments: [] };
  if (d > 0) {
    daysCharge = extraDaysCharge(monthly, next, d);
    end = daysCharge.to;
  }
  return { end, months: m, extraDays: d, monthAmount: m * monthly, monthStart, monthEnd, daysCharge };
}

/** First admission: pro-rated to the end of the current library cycle (full fee in ANNIVERSARY mode). */
export function firstAdmissionCharge(fee, joinDate, cfg) {
  const c = cfg.mode ? cfg : cycleConfig(cfg);
  const cyc = cycleFor(joinDate, c);
  if (c.mode === 'ANNIVERSARY') return { amount: Math.round(Number(fee)), from: joinDate, to: cyc.end, days: cyc.totalDays, totalDays: cyc.totalDays, prorated: false };
  const days = daysInclusive(joinDate, cyc.end);
  return { amount: proRate(fee, days, cyc.totalDays), from: joinDate, to: cyc.end, days, totalDays: cyc.totalDays, prorated: days !== cyc.totalDays };
}

/**
 * Seat/plan move mid-cycle: (newFee - oldFee) x remaining/total days. Positive = charge, negative = credit.
 * remaining counts from the move date to the paid-until date, both included.
 */
export function upgradeCharge(oldFee, newFee, moveDate, paidUntil, totalDays) {
  const remaining = Math.max(0, daysInclusive(moveDate, paidUntil));
  const amount = proRate(Number(newFee) - Number(oldFee), remaining, totalDays);
  return { amount: Object.is(amount, -0) ? 0 : amount, remainingDays: remaining, totalDays, kind: amount > 0 ? 'charge' : amount < 0 ? 'credit' : 'none' };
}

/**
 * Owner-triggered migration at the next renewal: bridge from the day after the student's
 * stored expiry to the end of that library cycle. Nothing is changed unless the owner applies it.
 */
export function bridgeCharge(fee, currentExpiry, cfg) {
  const c = cfg.mode ? cfg : cycleConfig(cfg);
  if (c.mode === 'ANNIVERSARY') return null;
  const from = addDays(currentExpiry, 1);
  const cyc = cycleFor(from, c);
  if (from === cyc.start) return { amount: 0, from, to: addDays(from, -1), days: 0, totalDays: cyc.totalDays, aligned: true };
  const days = daysInclusive(from, cyc.end);
  return { amount: proRate(fee, days, cyc.totalDays), from, to: cyc.end, days, totalDays: cyc.totalDays, aligned: false };
}

/**
 * Renew + "Align to library cycle": by default charge only the bridge to the
 * cycle end (extraMonths = 0). Extra whole cycles can be added on top.
 */
export function alignedRenewalQuote(fee, currentExpiry, cfg, extraMonths = 0, extraDays = 0) {
  const c = cfg.mode ? cfg : cycleConfig(cfg);
  const bridge = bridgeCharge(fee, currentExpiry, c);
  if (!bridge) return null;
  const monthly = Math.round(Number(fee) || 0);
  const ext = extendAfterCycleEnd(bridge.to, c, monthly, extraMonths, extraDays);
  const amount = Math.round(bridge.amount + ext.monthAmount + ext.daysCharge.raw);
  return {
    ...bridge,
    gapAmount: bridge.amount,
    extraMonths: ext.months,
    extraDays: ext.extraDays,
    addonMonths: ext.months,
    addonMonthAmount: ext.monthAmount,
    addonMonthStart: ext.monthStart,
    addonMonthEnd: ext.monthEnd,
    months: ext.months,
    monthly,
    monthAmount: ext.monthAmount,
    monthStart: ext.monthStart,
    monthEnd: ext.monthEnd,
    daysCharge: ext.daysCharge,
    start: bridge.from,
    end: ext.end,
    amount,
  };
}

/**
 * New admission + "Align to library cycle": by default charge only the
 * pro-rated days from the join date to the cycle end (extraMonths = 0).
 * Extra whole cycles can be added on top.
 */
export function alignedAdmissionQuote(fee, joinDate, cfg, extraMonths = 0, extraDays = 0) {
  const c = cfg.mode ? cfg : cycleConfig(cfg);
  const first = firstAdmissionCharge(fee, joinDate, c);
  if (!first || !first.prorated) return null;
  const monthly = Math.round(Number(fee) || 0);
  const ext = extendAfterCycleEnd(first.to, c, monthly, extraMonths, extraDays);
  const amount = Math.round(first.amount + ext.monthAmount + ext.daysCharge.raw);
  return {
    ...first,
    gapAmount: first.amount,
    extraMonths: ext.months,
    extraDays: ext.extraDays,
    addonMonths: ext.months,
    addonMonthAmount: ext.monthAmount,
    addonMonthStart: ext.monthStart,
    addonMonthEnd: ext.monthEnd,
    months: ext.months,
    monthly,
    monthAmount: ext.monthAmount,
    monthStart: ext.monthStart,
    monthEnd: ext.monthEnd,
    daysCharge: ext.daysCharge,
    start: first.from,
    end: ext.end,
    amount,
  };
}

/** Unaligned period: N months from start (optional package price), then extra calendar days. */
export function unalignedDurationQuote({
  monthlyFee, monthAmount, start, months = 0, extraDays = 0, endForMonths,
} = {}) {
  const m = Math.max(0, parseInt(months, 10) || 0);
  const d = Math.max(0, parseInt(extraDays, 10) || 0);
  const monthly = Math.round(Number(monthlyFee) || 0);
  const monthAmt = m > 0 ? (monthAmount != null ? Math.round(Number(monthAmount)) : m * monthly) : 0;
  let end = m > 0 ? endForMonths : (start ? addDays(start, -1) : null);
  let daysCharge = { raw: 0, amount: 0, days: 0, from: null, to: null, segments: [] };
  if (d > 0 && start) {
    const from = m > 0 ? addDays(end, 1) : start;
    daysCharge = extraDaysCharge(monthly, from, d);
    end = daysCharge.to;
  }
  return {
    start,
    end,
    months: m,
    extraDays: d,
    monthly,
    monthAmount: monthAmt,
    monthStart: m > 0 ? start : null,
    monthEnd: m > 0 ? endForMonths : null,
    daysCharge,
    amount: Math.round(monthAmt + daysCharge.raw),
  };
}


/**
 * Regular plan months plus add-on months and days stacked on top.
 * Regular months use the plan package price; add-on months use the monthly fee.
 * Breakdown fields let the UI show regular + add-on separately.
 */
export function durationWithAddonQuote({
  monthlyFee,
  regularMonthAmount,
  start,
  regularMonths = 1,
  addonMonths = 0,
  addonDays = 0,
  endForRegular,
  endForTotalMonths,
} = {}) {
  const regular = Math.max(0, parseInt(regularMonths, 10) || 0);
  const addM = Math.max(0, parseInt(addonMonths, 10) || 0);
  const addD = Math.max(0, parseInt(addonDays, 10) || 0);
  const monthly = Math.round(Number(monthlyFee) || 0);
  const regularAmt = regular > 0
    ? (regularMonthAmount != null ? Math.round(Number(regularMonthAmount)) : regular * monthly)
    : 0;
  const addonMonthAmt = addM * monthly;
  const totalMonths = regular + addM;
  const regularEnd = regular > 0 ? endForRegular : (start ? addDays(start, -1) : null);
  const totalMonthEnd = totalMonths > 0 ? (endForTotalMonths ?? endForRegular) : regularEnd;
  let end = totalMonths > 0 ? totalMonthEnd : (start ? addDays(start, -1) : null);
  let daysCharge = { raw: 0, amount: 0, days: 0, from: null, to: null, segments: [] };
  if (addD > 0 && start) {
    const from = totalMonths > 0 ? addDays(totalMonthEnd, 1) : start;
    daysCharge = extraDaysCharge(monthly, from, addD);
    end = daysCharge.to;
  }
  return {
    start,
    end,
    regularMonths: regular,
    addonMonths: addM,
    extraDays: addD,
    months: totalMonths,
    monthly,
    regularAmount: regularAmt,
    addonMonthAmount: addonMonthAmt,
    monthAmount: regularAmt + addonMonthAmt,
    regularStart: regular > 0 ? start : null,
    regularEnd: regular > 0 ? endForRegular : null,
    monthStart: totalMonths > 0 ? start : null,
    monthEnd: totalMonths > 0 ? totalMonthEnd : null,
    addonMonthStart: addM > 0 ? (regular > 0 ? addDays(endForRegular, 1) : start) : null,
    addonMonthEnd: addM > 0 ? totalMonthEnd : null,
    daysCharge,
    amount: Math.round(regularAmt + addonMonthAmt + daysCharge.raw),
  };
}

/**
 * Staff-chosen inclusive start and end. Take as many whole months from the
 * start as fit (start + N months − 1 <= end), then charge leftover days at
 * monthlyFee / days-in-that-calendar-month, rounding once at the end.
 */
export function customDatesQuote(monthlyFee, start, end) {
  const monthly = Math.round(Number(monthlyFee) || 0);
  if (!start || !end || end < start) return null;
  let months = 0;
  let monthEnd = null;
  while (true) {
    const candidate = addDays(addMonthsAnchored(start, months + 1), -1);
    if (candidate <= end) {
      months += 1;
      monthEnd = candidate;
    } else {
      break;
    }
  }
  const monthAmount = months * monthly;
  const leftoverFrom = months > 0 ? addDays(monthEnd, 1) : start;
  let daysCharge = { raw: 0, amount: 0, days: 0, from: null, to: null, segments: [] };
  if (leftoverFrom <= end) {
    daysCharge = extraDaysCharge(monthly, leftoverFrom, daysInclusive(leftoverFrom, end));
  }
  return {
    start,
    end,
    months,
    monthStart: months > 0 ? start : null,
    monthEnd,
    monthAmount,
    monthly,
    daysCharge,
    amount: Math.round(monthAmount + daysCharge.raw),
  };
}

/** Human-readable price breakdown so the visible parts add up to the rounded total. */
export function formatPriceBreakdown(quote) {
  if (!quote) return '';
  const fmt = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
  const parts = [];
  let accounted = 0;
  const hasGap = Number(quote.gapAmount) > 0 && quote.days > 0 && quote.from && quote.to;
  if (hasGap) {
    parts.push(`${fmt(quote.gapAmount)} for ${quote.days} of ${quote.totalDays} days (${quote.from} to ${quote.to})`);
    accounted += Number(quote.gapAmount) || 0;
  }
  const regular = Number(quote.regularMonths) || 0;
  if (regular > 0) {
    const label = regular === 1 ? '1 month' : `${regular} months`;
    const range = quote.regularEnd ? ` (${quote.regularStart || quote.start} to ${quote.regularEnd})` : '';
    parts.push(`${fmt(quote.regularAmount)} for ${label}${range}`);
    accounted += Number(quote.regularAmount) || 0;
  }
  const addM = Number(quote.addonMonths) || 0;
  if (addM > 0) {
    const label = addM === 1 ? '1 add-on month' : `${addM} add-on months`;
    const range = quote.addonMonthStart && quote.addonMonthEnd ? ` (${quote.addonMonthStart} to ${quote.addonMonthEnd})` : '';
    parts.push(`${fmt(quote.addonMonthAmount)} for ${label}${range}`);
    accounted += Number(quote.addonMonthAmount) || 0;
  } else if (regular === 0) {
    const m = Number(quote.months || quote.extraMonths) || 0;
    if (m > 0 && quote.monthEnd) {
      const mStart = quote.monthStart || quote.start;
      const label = m === 1 ? '1 month' : `${m} months`;
      parts.push(`${fmt(quote.monthAmount)} for ${label} (${mStart} to ${quote.monthEnd})`);
      accounted += Number(quote.monthAmount) || 0;
    }
  }
  if (quote.daysCharge && quote.daysCharge.days > 0) {
    const dayAmt = quote.amount != null ? Number(quote.amount) - accounted : quote.daysCharge.raw;
    const d = quote.daysCharge.days;
    parts.push(`${fmt(dayAmt)} for ${d} day${d === 1 ? '' : 's'} (${quote.daysCharge.from} to ${quote.daysCharge.to})`);
  }
  return parts.join(' + ');
}
