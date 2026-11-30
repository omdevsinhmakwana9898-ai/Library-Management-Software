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
 * Soft-format in-progress typing: digits-only "25112026" becomes "25/11/2026".
 * Strings that already have separators are only stripped of stray characters.
 */
export function formatTypingDate(text) {
  const raw = String(text || '');
  const cleaned = raw.replace(/[^\d/.\-]/g, '');
  if (/^\d+$/.test(cleaned)) {
    const d = cleaned.slice(0, 2);
    const m = cleaned.slice(2, 4);
    const y = cleaned.slice(4, 8);
    if (cleaned.length <= 2) return d;
    if (cleaned.length <= 4) return `${d}/${m}`;
    return `${d}/${m}/${y}`;
  }
  return cleaned;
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
