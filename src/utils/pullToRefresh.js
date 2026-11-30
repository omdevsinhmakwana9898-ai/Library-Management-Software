/**
 * Pull-down-to-refresh for the app (iPhone Safari/PWA and Android Chrome).
 *
 * A native browser reload can reuse a cached index.html, and it cannot tell
 * when a modal or date calendar is open, or when the swipe started inside a
 * nested scroller. This gesture instead navigates to the same page with a
 * cache-busting query param, then strips that param. The login token in
 * localStorage (library_api_token / TOKEN_KEY) is never read or written.
 */

export const RELOAD_PARAM = '_fresh';
export const PULL_THRESHOLD_PX = 72;
export const TOKEN_STORAGE_KEY = 'library_api_token';
export const REFRESHED_FLAG = 'libos_ptr_refreshed';
export const REFRESHED_MS = 2000;

export function markPullReload(win = typeof window !== 'undefined' ? window : null) {
  try {
    win?.sessionStorage?.setItem(REFRESHED_FLAG, '1');
  } catch { /* private mode */ }
}

export function consumePullReload(win = typeof window !== 'undefined' ? window : null) {
  try {
    const store = win?.sessionStorage;
    if (!store) return false;
    const on = store.getItem(REFRESHED_FLAG) === '1';
    if (on) store.removeItem(REFRESHED_FLAG);
    return on;
  } catch {
    return false;
  }
}

export function showRefreshedToast(win = typeof window !== 'undefined' ? window : null, duration = REFRESHED_MS) {
  const doc = win?.document;
  if (!doc?.body) return () => {};
  doc.querySelectorAll('.ptr-refreshed').forEach((node) => node.remove());
  const toast = doc.createElement('div');
  toast.className = 'ptr-refreshed is-in';
  toast.setAttribute('role', 'status');
  toast.setAttribute('aria-live', 'polite');
  toast.innerHTML = '<svg class="ptr-check" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" d="M20 6 9 17l-5-5"/></svg><span>Refreshed</span>';
  doc.body.appendChild(toast);
  const hide = () => {
    toast.classList.remove('is-in');
    toast.classList.add('is-out');
  };
  const remove = () => { toast.remove(); };
  const hideAt = win.setTimeout(hide, duration);
  const removeAt = win.setTimeout(remove, duration + 400);
  return () => {
    win.clearTimeout(hideAt);
    win.clearTimeout(removeAt);
    toast.remove();
  };
}


export function buildFreshUrl(href, now = Date.now()) {
  const url = new URL(href, 'http://local.test');
  url.searchParams.set(RELOAD_PARAM, String(now));
  return `${url.pathname}${url.search}${url.hash}`;
}

export function stripFreshSearch(href) {
  const url = new URL(href, 'http://local.test');
  if (!url.searchParams.has(RELOAD_PARAM)) {
    return `${url.pathname}${url.search}${url.hash}`;
  }
  url.searchParams.delete(RELOAD_PARAM);
  const qs = url.searchParams.toString();
  return `${url.pathname}${qs ? `?${qs}` : ''}${url.hash}`;
}

export function stripReloadParam(win = typeof window !== 'undefined' ? window : null) {
  if (!win?.location || !win.history?.replaceState) return false;
  const current = `${win.location.pathname}${win.location.search}${win.location.hash}`;
  const next = stripFreshSearch(win.location.href);
  if (next === current) return false;
  win.history.replaceState(win.history.state, '', next);
  return true;
}

export function reloadFresh(win = typeof window !== 'undefined' ? window : null, now = Date.now()) {
  if (!win?.location) return '';
  markPullReload(win);
  const next = buildFreshUrl(win.location.href, now);
  if (typeof win.location.replace === 'function') win.location.replace(next);
  else win.location.href = next;
  return next;
}

function isVisible(node) {
  if (!node || node.nodeType !== 1 || node.hidden) return false;
  const style = typeof getComputedStyle === 'function' ? getComputedStyle(node) : null;
  if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
  if (typeof node.getClientRects === 'function') return node.getClientRects().length > 0;
  return true;
}

export function isOverlayBlocking(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc?.querySelector) return false;
  if (doc.querySelector('.date-field.is-open, .date-field-cal')) return true;
  const nodes = doc.querySelectorAll('.modal-overlay, [role="dialog"], [aria-modal="true"]');
  for (const node of nodes) {
    if (isVisible(node)) return true;
  }
  return false;
}

export function isVerticallyScrollable(el) {
  if (!el || el.nodeType !== 1) return false;
  const doc = el.ownerDocument || (typeof document !== 'undefined' ? document : null);
  if (doc && (el === doc.documentElement || el === doc.body)) return false;
  const style = typeof getComputedStyle === 'function' ? getComputedStyle(el) : null;
  if (!style) return false;
  const overflowY = style.overflowY;
  if (overflowY !== 'auto' && overflowY !== 'scroll' && overflowY !== 'overlay') return false;
  return el.scrollHeight > el.clientHeight + 1;
}

export function elementScrollTop(el, win = typeof window !== 'undefined' ? window : null) {
  const doc = (el && el.ownerDocument) || (typeof document !== 'undefined' ? document : null);
  if (!el || el === win || (doc && (el === doc || el === doc.documentElement || el === doc.body))) {
    return (win && (win.scrollY || 0))
      || (doc && doc.documentElement && doc.documentElement.scrollTop)
      || (doc && doc.body && doc.body.scrollTop)
      || 0;
  }
  return el.scrollTop || 0;
}

export function canStartPull(target, { doc = typeof document !== 'undefined' ? document : null, win = typeof window !== 'undefined' ? window : null } = {}) {
  if (!doc) return false;
  if (isOverlayBlocking(doc)) return false;
  const page = doc.scrollingElement || doc.documentElement;
  if (elementScrollTop(page, win) > 0) return false;
  let node = target && target.nodeType === 1 ? target : target && target.parentElement;
  while (node && node !== doc.documentElement && node !== doc.body && node !== doc) {
    if (isVerticallyScrollable(node) && elementScrollTop(node, win) > 0) return false;
    node = node.parentElement;
  }
  return true;
}

function setIndicator(indicator, label, dy, refreshing) {
  const damped = Math.max(0, Math.min(dy * 0.5, 120));
  const armed = damped >= PULL_THRESHOLD_PX;
  const showRelease = !refreshing && armed;
  indicator.style.setProperty('--ptr-pull', `${damped}px`);
  indicator.style.setProperty('--ptr-rotate', `${Math.round(damped * 3)}deg`);
  indicator.classList.toggle('is-visible', refreshing || damped > 0);
  indicator.classList.toggle('is-armed', showRelease);
  indicator.classList.toggle('is-refreshing', !!refreshing);
  if (label) label.textContent = showRelease ? 'Release to refresh' : '';
  if (refreshing) indicator.setAttribute('aria-label', 'Refreshing');
  else if (showRelease) indicator.setAttribute('aria-label', 'Release to refresh');
  else indicator.removeAttribute('aria-label');
  return { damped, armed };
}

export function installPullToRefresh(win = typeof window !== 'undefined' ? window : null) {
  if (!win?.document?.body || win.__libosPtrInstalled) return () => {};
  win.__libosPtrInstalled = true;
  const doc = win.document;
  stripReloadParam(win);
  if (consumePullReload(win)) showRefreshedToast(win);

  const indicator = doc.createElement('div');
  indicator.className = 'ptr-indicator';
  indicator.setAttribute('role', 'status');
  indicator.setAttribute('aria-live', 'polite');
  indicator.innerHTML = '<svg class="ptr-spinner" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" d="M21 12a9 9 0 1 1-3.16-6.87"/><path fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" d="M21 3v6h-6"/></svg><span class="ptr-label"></span>';
  doc.body.appendChild(indicator);
  const label = indicator.querySelector('.ptr-label');

  let startX = 0;
  let startY = 0;
  let tracking = false;
  let pulling = false;
  let armed = false;

  const reset = () => {
    tracking = false;
    pulling = false;
    armed = false;
    setIndicator(indicator, label, 0, false);
  };

  const onStart = (e) => {
    if (!e.touches || e.touches.length !== 1) {
      reset();
      return;
    }
    const touch = e.touches[0];
    startX = touch.clientX;
    startY = touch.clientY;
    tracking = canStartPull(e.target, { doc, win });
    pulling = false;
    armed = false;
  };

  const onMove = (e) => {
    if (!tracking || !e.touches || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;
    if (!pulling) {
      if (Math.abs(dx) > 10 && Math.abs(dx) > dy) {
        tracking = false;
        return;
      }
      if (dy < 8) return;
      if (!canStartPull(e.target, { doc, win })) {
        tracking = false;
        return;
      }
      pulling = true;
    }
    if (e.cancelable) e.preventDefault();
    armed = setIndicator(indicator, label, Math.max(0, dy), false).armed;
  };

  const onEnd = () => {
    if (!tracking) return;
    const shouldReload = pulling && armed;
    tracking = false;
    pulling = false;
    if (shouldReload) {
      setIndicator(indicator, label, PULL_THRESHOLD_PX * 2, true);
      reloadFresh(win);
      return;
    }
    reset();
  };

  const startOpts = { capture: true, passive: true };
  const moveOpts = { capture: true, passive: false };
  doc.addEventListener('touchstart', onStart, startOpts);
  doc.addEventListener('touchmove', onMove, moveOpts);
  doc.addEventListener('touchend', onEnd, startOpts);
  doc.addEventListener('touchcancel', onEnd, startOpts);

  return () => {
    doc.removeEventListener('touchstart', onStart, startOpts);
    doc.removeEventListener('touchmove', onMove, moveOpts);
    doc.removeEventListener('touchend', onEnd, startOpts);
    doc.removeEventListener('touchcancel', onEnd, startOpts);
    indicator.remove();
    delete win.__libosPtrInstalled;
    reset();
  };
}
