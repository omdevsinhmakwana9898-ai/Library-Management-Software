// Notification deep links (#student=..., #expense-instance=...) are read from the URL hash by the
// screen that owns the record. Writing `location.hash = ...` adds a history entry without app state
// and fires popstate, which the app history reads as "Back at the first screen": a false toast, and
// Back could no longer close the opened record. These helpers change the hash in place
// (replaceState keeps the current history state) and notify the listeners by hand instead.
// The URL keeps the `#/<tab>` route, the same shape appHistory writes for tickets (#/tab&ticket=...).

const win = () => (typeof window !== 'undefined' ? window : null);

const base = (w) => `${w.location.pathname || ''}${w.location.search || ''}`;

const routeOf = (w) => {
  const m = /^#\/([a-z0-9-]+)/.exec(w.location.hash || '');
  return m ? m[1] : null;
};

function notify(w) {
  try {
    w.dispatchEvent(typeof w.HashChangeEvent === 'function' ? new w.HashChangeEvent('hashchange') : new Event('hashchange'));
  } catch { /* listeners are best-effort */ }
}

/** Put deep-link params in the hash for `tab` without adding or replacing history state. */
export function setDeepLinkHash(tab, params) {
  const w = win();
  if (!w || !tab || !params) return false;
  w.history.replaceState(w.history.state, '', `${base(w)}#/${tab}&${params}`);
  notify(w);
  return true;
}

/** Drop the deep-link params, keep the route and the history state (so Back still works). */
export function clearDeepLinkHash(tab) {
  const w = win();
  if (!w) return;
  const route = routeOf(w) || tab;
  w.history.replaceState(w.history.state, '', route ? `${base(w)}#/${route}` : base(w));
}
