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
