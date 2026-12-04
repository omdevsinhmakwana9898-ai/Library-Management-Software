/** Put the window and in-app scroll containers back at the top after a view switch. */

const PAGE_SCROLLER_SELECTOR = '.page-scroller, .seat-map-container, .seat-zoom-wrap';

const EXCLUDE_SCROLLER = 'header, .header-nav, .header-controls, .mobile-bottom-nav, .modal-overlay, [role="dialog"], [aria-modal="true"], .date-field-cal, .date-field.is-open, .ptr-indicator, .ptr-refreshed, .wa-subtabs, .mobile-drawer-backdrop, .seat-zoom-controls';

function isExcludedScroller(el) {
  if (!el) return true;
  if (typeof el.closest === 'function') return Boolean(el.closest(EXCLUDE_SCROLLER));
  return false;
}

export function isVerticallyScrollable(el) {
  if (!el || el.nodeType !== 1) return false;
  const doc = el.ownerDocument || (typeof document !== 'undefined' ? document : null);
  if (doc && (el === doc.documentElement || el === doc.body)) return false;
  let style = null;
  try {
    if (typeof getComputedStyle === 'function') style = getComputedStyle(el);
  } catch { /* jsdom */ }
  if (!style) return false;
  const overflowY = style.overflowY;
  if (overflowY !== 'auto' && overflowY !== 'scroll' && overflowY !== 'overlay') return false;
  return (Number(el.scrollHeight) || 0) > (Number(el.clientHeight) || 0) + 1;
}

/** Main page and module scroll boxes (window/document handled separately). */
export function listPageScrollers(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc) return [];
  const found = [];
  const add = (el) => {
    if (!el || found.includes(el) || isExcludedScroller(el)) return;
    found.push(el);
  };
  try {
    doc.querySelectorAll?.(PAGE_SCROLLER_SELECTOR)?.forEach?.(add);
  } catch {
    try {
      doc.querySelectorAll?.('.page-scroller')?.forEach?.(add);
    } catch { /* no querySelectorAll */ }
  }
  try {
    const extras = doc.querySelectorAll?.('main, section, article, aside, div') || [];
    extras.forEach?.((el) => {
      if (found.includes(el) || isExcludedScroller(el)) return;
      if ((Number(el.clientHeight) || 0) < 80) return;
      if (isVerticallyScrollable(el)) add(el);
    });
  } catch { /* sparse test documents */ }
  return found;
}

function elementScrollTop(el) {
  return Number(el && el.scrollTop) || 0;
}

export function resetPageScroll() {
  if (typeof window === 'undefined') return;
  try {
    if (window.history && 'scrollRestoration' in window.history) {
      window.history.scrollRestoration = 'manual';
    }
  } catch { /* private mode / older browsers */ }
  try { window.scrollTo(0, 0); } catch { /* jsdom / missing scrollTo */ }
  const doc = window.document;
  if (!doc) return;
  if (doc.documentElement) doc.documentElement.scrollTop = 0;
  if (doc.body) doc.body.scrollTop = 0;
  listPageScrollers(doc).forEach((el) => { el.scrollTop = 0; });
}

export function pageScrollTop(win = typeof window !== 'undefined' ? window : null) {
  if (!win) return 0;
  const doc = win.document;
  let top = Number(win.scrollY) || 0;
  if (doc?.documentElement) top = Math.max(top, Number(doc.documentElement.scrollTop) || 0);
  if (doc?.body) top = Math.max(top, Number(doc.body.scrollTop) || 0);
  listPageScrollers(doc).forEach((el) => { top = Math.max(top, elementScrollTop(el)); });
  return top;
}

export function isPageAtTop(win = typeof window !== 'undefined' ? window : null, epsilon = 2) {
  return pageScrollTop(win) <= epsilon;
}

function scrollElementToTop(el, smooth) {
  if (elementScrollTop(el) <= 2) return;
  if (smooth && typeof el.scrollTo === 'function') {
    try { el.scrollTo({ top: 0, behavior: 'smooth' }); return; } catch { /* fall through */ }
  }
  el.scrollTop = 0;
}

/** Smoothly scroll the window and in-app page scrollers to the top. No-op when already there. */
export function scrollPageToTop({
  behavior = 'smooth',
  win = typeof window !== 'undefined' ? window : null,
} = {}) {
  if (!win || isPageAtTop(win)) return false;
  const smooth = behavior === 'smooth';
  try {
    if (smooth && typeof win.scrollTo === 'function') win.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
    else if (typeof win.scrollTo === 'function') win.scrollTo(0, 0);
  } catch {
    try { win.scrollTo(0, 0); } catch { /* jsdom */ }
  }
  const doc = win.document;
  if (doc?.documentElement && !smooth) doc.documentElement.scrollTop = 0;
  if (doc?.body && !smooth) doc.body.scrollTop = 0;
  listPageScrollers(doc).forEach((el) => scrollElementToTop(el, smooth));
  return true;
}

// Used by tests that emulate querySelectorAll with a single exact selector.
export const _test = { PAGE_SCROLLER_SELECTOR, isExcludedScroller };
