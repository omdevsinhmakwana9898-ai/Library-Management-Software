/** Put the window and in-app scroll containers back at the top after a view switch. */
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
  try {
    doc.querySelectorAll('.page-scroller').forEach((el) => { el.scrollTop = 0; });
  } catch { /* no querySelectorAll */ }
}

export function pageScrollTop(win = typeof window !== 'undefined' ? window : null) {
  if (!win) return 0;
  const doc = win.document;
  let top = Number(win.scrollY) || 0;
  if (doc?.documentElement) top = Math.max(top, Number(doc.documentElement.scrollTop) || 0);
  if (doc?.body) top = Math.max(top, Number(doc.body.scrollTop) || 0);
  try {
    doc?.querySelectorAll?.('.page-scroller').forEach((el) => {
      top = Math.max(top, Number(el.scrollTop) || 0);
    });
  } catch { /* no querySelectorAll */ }
  return top;
}

export function isPageAtTop(win = typeof window !== 'undefined' ? window : null, epsilon = 2) {
  return pageScrollTop(win) <= epsilon;
}

/** Smoothly scroll the window and in-app page scroller to the top. No-op when already there. */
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
  try {
    doc?.querySelectorAll?.('.page-scroller').forEach((el) => {
      if ((Number(el.scrollTop) || 0) <= 2) return;
      if (smooth && typeof el.scrollTo === 'function') {
        try { el.scrollTo({ top: 0, behavior: 'smooth' }); return; } catch { /* fall through */ }
      }
      el.scrollTop = 0;
    });
  } catch { /* no querySelectorAll */ }
  return true;
}
