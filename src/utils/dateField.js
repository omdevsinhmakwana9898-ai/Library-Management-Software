/**
 * dd/mm/yyyy date-field helpers.
 * Internal values stay YYYY-MM-DD. Display and typed input are day-first (Indian).
 * Never used with <input type="date"> — Android Chrome can open that dialog in
 * text mode and reject 25/11/2026 as an invalid US date.
 */
import { isIsoDate } from './dateUtils.js';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Format a stored YYYY-MM-DD value as dd/mm/yyyy. */
export function formatDisplayDate(iso) {
  const v = String(iso || '').slice(0, 10);
  if (!isIsoDate(v)) return '';
  const [y, m, d] = v.split('-');
  return `${d}/${m}/${y}`;
}

/**
 * Parse a typed date as day/month/year.
 * Accepts dd/mm/yyyy, d/m/yyyy, dd-mm-yyyy, dots or spaces, and YYYY-MM-DD.
 * Always day-first when the first part is not a 4-digit year. Returns null if invalid.
 */
export function parseDisplayDate(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  if (ISO_DAY.test(raw)) return isIsoDate(raw) ? raw : null;

  const parts = raw.split(/[/.\-\s]+/).filter(Boolean);
  if (parts.length !== 3) return null;

  let day;
  let month;
  let year;
  if (parts[0].length === 4) {
    year = parts[0];
    month = parts[1];
    day = parts[2];
  } else {
    day = parts[0];
    month = parts[1];
    year = parts[2];
  }
  if (!/^\d{1,2}$/.test(day) || !/^\d{1,2}$/.test(month) || !/^\d{4}$/.test(year)) return null;

  const iso = `${year}-${String(Number(month)).padStart(2, '0')}-${String(Number(day)).padStart(2, '0')}`;
  return isIsoDate(iso) ? iso : null;
}

/**
 * Soft-format in-progress typing as dd, dd/mm, or dd/mm/yyyy.
 * Non-digits are stripped and the value is capped at 8 digits, so "01122026"
 * and the already-slashed "01/122026" both become "01/12/2026".
 * A pasted value with valid-length parts, such as "1/12/2026", keeps that
 * day/month/year structure (separators normalised to /).
 */
export function formatTypingDate(text) {
  const raw = String(text || '');
  const cleaned = raw.replace(/[^\d/.\-]/g, '');
  const digits = cleaned.replace(/\D/g, '').slice(0, 8);
  if (!digits) return '';

  const hasSep = /[/.\-]/.test(cleaned);
  const trailingSep = /[/.\-]$/.test(cleaned);
  const parts = cleaned.split(/[/.\-]+/).filter(Boolean);
  const dayOk = !parts[0] || /^\d{1,2}$/.test(parts[0]);
  const monthOk = parts.length < 2 || /^\d{1,2}$/.test(parts[1]);
  // When day and month are valid lengths, keep that structure and cap the year
  // rather than re-chunking digits (so a paste of "1/12/2026" stays 1 Dec 2026).
  if (hasSep && dayOk && monthOk && parts.length <= 3) {
    let out = parts[0] || '';
    if (parts.length >= 2) out += `/${parts[1]}`;
    else if (trailingSep) out += '/';
    if (parts.length >= 3) out += `/${parts[2].slice(0, 4)}`;
    else if (trailingSep && parts.length === 2) out += '/';
    return out;
  }

  const d = digits.slice(0, 2);
  const m = digits.slice(2, 4);
  const y = digits.slice(4, 8);
  if (digits.length <= 2) return d;
  if (digits.length <= 4) return `${d}/${m}`;
  return `${d}/${m}/${y}`;
}

/** Count of digits in `text` before the character offset `caret`. */
export function digitsBeforeCaret(text, caret) {
  const s = String(text || '');
  const i = Math.min(Math.max(0, Number(caret) || 0), s.length);
  return s.slice(0, i).replace(/\D/g, '').length;
}

/** Character offset in a masked value after `digitCount` digits. */
export function caretFromDigitCount(formatted, digitCount) {
  if (digitCount <= 0) return 0;
  const s = String(formatted || '');
  let seen = 0;
  for (let i = 0; i < s.length; i += 1) {
    if (/\d/.test(s[i])) {
      seen += 1;
      if (seen === digitCount) return i + 1;
    }
  }
  return s.length;
}

/**
 * Apply the typing mask after an input/paste/replacement, and return the
 * formatted value plus a caret that stays with the digits the user edited.
 * Backspacing a slash also deletes the digit before it, so the caret is not stuck.
 */
export function applyDateMask(prev, next, caret = String(next || '').length) {
  const prevText = String(prev || '');
  const raw = String(next || '');
  const pos = Math.min(Math.max(0, Number.isFinite(Number(caret)) ? Number(caret) : raw.length), raw.length);
  const prevDigits = prevText.replace(/\D/g, '');
  const rawDigits = raw.replace(/\D/g, '');
  let source = raw;
  let digitCaret = digitsBeforeCaret(raw, pos);

  // Only a single separator was removed (backspace/delete on a slash). Also
  // drop the digit before it so the caret is not stuck on a re-inserted slash.
  // A full replace/paste can also be shorter, so require the digit sequence
  // to be unchanged and the length to have dropped by exactly one.
  if (raw.length === prevText.length - 1 && rawDigits === prevDigits && rawDigits.length > 0) {
    const removeAt = digitCaret - 1;
    if (removeAt >= 0) {
      const digs = rawDigits.split('');
      digs.splice(removeAt, 1);
      source = digs.join('');
      digitCaret = removeAt;
    }
  }

  const value = formatTypingDate(source);
  const maxDigits = value.replace(/\D/g, '').length;
  return { value, caret: caretFromDigitCount(value, Math.min(digitCaret, maxDigits)) };
}

const HINT_FORMAT = 'Use dd/mm/yyyy, for example 25/11/2026.';
const HINT_KEPT = `${HINT_FORMAT} The last valid date was kept.`;
const HINT_RANGE = 'That date is outside the allowed range. The last valid date was kept.';

/** Calendar day as YYYY-MM-DD, or '' if the value is not a real calendar day. */
export function isoDay(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    // Local calendar day only — never Date.UTC or toISOString, which shift IST dates.
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    const iso = `${y}-${m}-${d}`;
    return isIsoDate(iso) ? iso : '';
  }
  const v = String(value || '').slice(0, 10);
  return isIsoDate(v) ? v : '';
}

/**
 * True when a date sits inside optional min/max bounds.
 * Bounds and the date are compared as local YYYY-MM-DD strings, never as Date objects.
 * Incomplete or non-ISO values are not compared.
 */
export function dateInRange(iso, { min, max } = {}) {
  const day = isoDay(iso);
  if (!day) return false;
  const minDay = isoDay(min);
  const maxDay = isoDay(max);
  if (minDay && day < minDay) return false;
  if (maxDay && day > maxDay) return false;
  return true;
}

/**
 * Commit typed text. Range is checked only after a complete dd/mm/yyyy (or ISO)
 * date parses. Invalid, empty (when not allowed), or out-of-range values keep
 * lastValid and never return an empty iso in that case.
 */
export function commitTypedDate(text, { lastValid = '', min, max, allowEmpty = false } = {}) {
  const trimmed = String(text || '').trim();
  const fallbackIso = isoDay(lastValid);
  const fallbackDisplay = formatDisplayDate(fallbackIso);

  if (!trimmed) {
    if (allowEmpty) return { ok: true, iso: '', display: '', hint: '' };
    return {
      ok: false,
      iso: fallbackIso,
      display: fallbackDisplay,
      hint: fallbackIso ? HINT_KEPT : HINT_FORMAT,
    };
  }

  const parsed = parseDisplayDate(trimmed);
  if (!parsed) {
    // Incomplete typing such as "3", "30/1", or year "202" is not a range error.
    return {
      ok: false,
      iso: fallbackIso,
      display: fallbackDisplay || trimmed,
      hint: fallbackIso ? HINT_KEPT : HINT_FORMAT,
    };
  }
  if (!dateInRange(parsed, { min, max })) {
    return {
      ok: false,
      iso: fallbackIso,
      display: fallbackDisplay || formatDisplayDate(parsed),
      hint: HINT_RANGE,
    };
  }
  return { ok: true, iso: parsed, display: formatDisplayDate(parsed), hint: '' };
}

/** Monday-first weekday index (0 = Monday) of the 1st of the month. month is 1–12. */
export function monthGrid(year, month) {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const startPad = (first.getUTCDay() + 6) % 7;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells = [];
  for (let i = 0; i < startPad; i += 1) cells.push(null);
  for (let day = 1; day <= lastDay; day += 1) {
    const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    cells.push(iso);
  }
  return cells;
}

export function shiftMonth(year, month, delta) {
  const d = new Date(Date.UTC(year, month - 1 + delta, 1));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * Years offered in the month/year picker: 1950 through today+10,
 * clamped to min/max when those bounds exist.
 */
export function yearOptions(today, { min, max, earliest = 1950, latestOffset = 10 } = {}) {
  const todayY = Number(String(today || '').slice(0, 4)) || new Date().getFullYear();
  let from = earliest;
  let to = todayY + latestOffset;
  if (min) from = Math.max(from, Number(String(min).slice(0, 4)));
  if (max) to = Math.min(to, Number(String(max).slice(0, 4)));
  if (to < from) to = from;
  const years = [];
  for (let y = from; y <= to; y += 1) years.push(y);
  return years;
}

/** True if any day of this month falls within optional min/max YYYY-MM-DD bounds. */
export function monthSelectable(year, month, { min, max } = {}) {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const start = `${year}-${pad2(month)}-01`;
  const end = `${year}-${pad2(month)}-${pad2(last)}`;
  if (min && end < min) return false;
  if (max && start > max) return false;
  return true;
}
