/** Pure helpers for the public enquiry form and the waiting list. */

export function indianMobileDigits(value) {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return digits;
}

/** Empty string when the value is a valid 10-digit Indian mobile (optional +91 or leading 0). */
export function indianMobileError(value) {
  const raw = String(value || '').trim();
  if (!raw) return 'Enter a 10-digit mobile number';
  const digits = indianMobileDigits(raw);
  if (!/^[6-9]\d{9}$/.test(digits)) return 'Enter a valid 10-digit Indian mobile number';
  return '';
}

/** 10-digit mobile, or '' when the value is not a valid Indian mobile. */
export function normalizeIndianMobile(value) {
  return indianMobileError(value) ? '' : indianMobileDigits(value);
}

/** Display form +91 XXXXX XXXXX. Falls back to the original text when invalid. */
export function formatIndianMobile(value) {
  const digits = normalizeIndianMobile(value);
  if (!digits) return String(value || '').trim();
  return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
}

export function telHref(value) {
  const digits = normalizeIndianMobile(value);
  return digits ? `tel:+91${digits}` : `tel:${String(value || '').replace(/\s/g, '')}`;
}

const plural = (n, word) => (n === 1 ? `1 ${word} ago` : `${n} ${word}s ago`);

/** Short relative time. `now` may be a Date or a millisecond timestamp. */
export function timeAgo(value, now = Date.now()) {
  const then = new Date(value).getTime();
  const current = now instanceof Date ? now.getTime() : Number(now);
  if (!Number.isFinite(then) || !Number.isFinite(current)) return '';
  const seconds = Math.floor((current - then) / 1000);
  if (seconds < 45) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return plural(minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return plural(hours, 'hour');
  const days = Math.floor(hours / 24);
  if (days < 30) return plural(days, 'day');
  const months = Math.floor(days / 30);
  if (months < 12) return plural(months, 'month');
  return plural(Math.floor(months / 12), 'year');
}

/** Badge text. Empty when there is nothing waiting. */
export function badgeCount(value) {
  const n = Number(value) || 0;
  if (n <= 0) return '';
  return n > 99 ? '99+' : String(n);
}

/** The server returns a relative /enquiry/<token> when FRONTEND_URL is unset; the QR needs a full link. */
export function withAbsoluteUrl(link, origin = (typeof window !== 'undefined' ? window.location.origin : '')) {
  if (!link || !link.url || /^https?:\/\//i.test(link.url) || !origin) return link;
  return { ...link, url: `${origin.replace(/\/+$/, '')}${link.url.startsWith('/') ? '' : '/'}${link.url}` };
}

/** Remaining hold status & formatted countdown for an enquiry's seatHoldUntil timestamp. */
export function formatHoldRemaining(seatHoldUntil, now = Date.now()) {
  if (!seatHoldUntil) return { active: false, expired: false, remainingMs: 0, label: '' };
  const until = new Date(seatHoldUntil).getTime();
  const current = now instanceof Date ? now.getTime() : Number(now);
  if (!Number.isFinite(until) || !Number.isFinite(current)) {
    return { active: false, expired: false, remainingMs: 0, label: '' };
  }
  const remainingMs = until - current;
  if (remainingMs <= 0) {
    return { active: false, expired: true, remainingMs: 0, label: 'Hold expired' };
  }
  const totalMinutes = Math.max(1, Math.ceil(remainingMs / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  let label;
  if (hours > 0 && mins > 0) label = `${hours}h ${mins}m left`;
  else if (hours > 0) label = `${hours}h left`;
  else label = `${mins}m left`;
  return { active: true, expired: false, remainingMs, label };
}

/** Find an active enquiry hold matching a desk (excluding a specific enquiry if admitting that same person). */
export function findActiveSeatHold(holds, { seatNo = '', seatId = '', sectionId = '', excludeEnquiryId = '', now = Date.now() } = {}) {
  const targetSeatNo = String(seatNo || '').trim();
  const targetSeatId = String(seatId || '').trim();
  const targetSecId = String(sectionId || '').trim();
  const skipId = String(excludeEnquiryId || '').trim();
  if (!targetSeatNo && !targetSeatId) return null;
  const current = now instanceof Date ? now.getTime() : Number(now);
  return (holds || []).find((h) => {
    if (!h) return false;
    if (skipId && String(h.id || h._id || '') === skipId) return false;
    if (h.status && h.status !== 'waiting') return false;
    if (!h.seatHoldUntil) return false;
    const until = new Date(h.seatHoldUntil).getTime();
    if (!Number.isFinite(until) || until <= current) return false;
    const hSeatId = String(h.preferredSeatId || '').trim();
    const hSeatNo = String(h.preferredSeatNo || '').trim();
    if (targetSeatId && hSeatId && hSeatId === targetSeatId) return true;
    if (targetSeatNo && hSeatNo && hSeatNo === targetSeatNo) {
      const hSecId = String(h.preferredSectionId || h.sectionId || '').trim();
      if (!targetSecId || !hSecId || hSecId === targetSecId) return true;
    }
    return false;
  }) || null;
}
