// Browser Back/Forward step through library (and Super Admin) screens.
// Back closes an open modal/detail first. Closing one from its X/cancel pops
// that history entry (like Back), so the next Back goes to the screen before
// it, and Forward can reopen it. No duplicate entries are left behind.
//
// A Super Admin (or partner) opening a library starts a nested session on top
// of the panel they came from, without a first-screen guard, so Back leaves
// the library one step at a time (library profile, then the list, and so on).
// Owner/staff logins still have a guard on the first screen.
//
// If a layer is closed because an action opens another view in the same turn
// (for example the seat popup's View student or Relocate desk), that close
// does not history.back() — the new view replaces the layer's history entry.
// An async back would otherwise pop or undo the panel that just opened.
const w = typeof window !== 'undefined' ? window : null;
let cur = { idx: 0, tab: null };
let modalStack = [];
let tabListener = null;
let leaveHandler = null;
let scope = 'app';
let sessionStack = [];
let hostIdx = null;
let listening = false;
let nextId = 1;
let poppingUiId = null;
let pendingReleaseId = null;
let pendingAdoptId = null;
const modalRegistry = new Map();

function ticketFromHash(hash) {
  try {
    return new URLSearchParams(String(hash || '').replace(/^#/, '')).get('ticket') || '';
  } catch {
    return '';
  }
}

const url = (tab) => {
  const id = ticketFromHash(w.location.hash);
  const extra = id && (tab === 'profile' || tab === 'support') ? `&ticket=${encodeURIComponent(id)}` : '';
  return `${w.location.pathname}${w.location.search}#/${tab}${extra}`;
};

export const TAB_FROM_HASH = () => {
  const m = w && /^#\/([a-z0-9-]+)(?:[?&#].*)?$/.exec(w.location.hash || '');
  return m ? m[1] : null;
};

function samePayload(a, b) {
  if (a === b) return true;
  if (a == null && b == null) return true;
  try { return JSON.stringify(a ?? null) === JSON.stringify(b ?? null); } catch { return false; }
}

function currentFromState(s) {
  if (!s?.libos) return { idx: 0, tab: null };
  return { idx: s.idx, tab: s.tab, payload: s.payload, dup: !!s.dup };
}

function restoreSession(prev) {
  tabListener = prev.tabListener;
  leaveHandler = prev.leaveHandler;
  modalStack = prev.modalStack;
  scope = prev.scope;
  hostIdx = prev.hostIdx;
  const s = w?.history?.state;
  if (s?.libos) cur = currentFromState(s);
  else cur = prev.cur;
}

function historyState(extra = {}) {
  const st = { libos: 1, idx: cur.idx, tab: cur.tab, payload: cur.payload, scope, ...extra };
  if (hostIdx != null) st.hostIdx = hostIdx;
  return st;
}

export function initHistory(tab, onTab, { onLeave = null, scope: nextScope = 'app' } = {}) {
  if (!w) return () => {};
  sessionStack.push({
    tabListener,
    leaveHandler,
    cur,
    modalStack,
    scope,
    hostIdx,
  });
  tabListener = onTab;
  leaveHandler = onLeave || null;
  scope = nextScope;
  modalStack = [];
  pendingAdoptId = null;
  poppingUiId = null;
  pendingReleaseId = null;

  const existing = w.history.state;
  if (onLeave) {
    if (existing?.libos && existing.scope === nextScope && existing.idx > 0) {
      hostIdx = existing.hostIdx ?? hostIdx;
      cur = { idx: existing.idx, tab, payload: existing.payload };
      w.history.replaceState({ ...existing, tab, modal: undefined, scope: nextScope, hostIdx }, '', url(tab));
    } else {
      hostIdx = (existing?.libos && Number.isFinite(existing.idx)) ? existing.idx : 0;
      cur = { idx: hostIdx + 1, tab };
      w.history.pushState(historyState(), '', url(tab));
    }
  } else if (existing?.libos && existing.idx > 0 && existing.scope === nextScope) {
    hostIdx = existing.hostIdx ?? hostIdx;
    cur = { idx: existing.idx, tab, payload: existing.payload };
    w.history.replaceState({ ...existing, tab, modal: undefined, scope: nextScope, hostIdx }, '', url(tab));
  } else {
    hostIdx = null;
    w.history.replaceState({ libos: 1, idx: 0, tab, guard: true, scope: nextScope }, '', url(tab));
    cur = { idx: 1, tab };
    w.history.pushState({ libos: 1, idx: 1, tab, scope: nextScope }, '', url(tab));
  }
  if (!listening) {
    w.addEventListener('popstate', onPop);
    listening = true;
  }
  return () => {
    const prev = sessionStack.pop();
    if (prev && (prev.tabListener || prev.leaveHandler || sessionStack.length)) {
      restoreSession(prev);
    } else {
      tabListener = null;
      leaveHandler = null;
      if (listening) {
        w.removeEventListener('popstate', onPop);
        listening = false;
      }
    }
  };
}

function takePendingReleaseSlot() {
  if (pendingReleaseId == null || w?.history?.state?.modal !== pendingReleaseId) return false;
  pendingReleaseId = null;
  return true;
}

export function navTab(tab, payload) {
  if (!w || !tabListener || (tab === cur.tab && samePayload(payload, cur.payload))) return;
  if (takePendingReleaseSlot()) {
    // Close-then-navigate: reuse the closing layer's history slot.
    cur = { idx: cur.idx, tab, payload };
    w.history.replaceState(historyState(), '', url(tab));
    return;
  }
  cur = { idx: cur.idx + 1, tab, payload };
  w.history.pushState(historyState(), '', url(tab));
}

export function pushModal(onCloseOrOpts) {
  if (!w || !tabListener) return () => {};
  const opts = typeof onCloseOrOpts === 'function' ? { onClose: onCloseOrOpts } : (onCloseOrOpts || {});
  if (pendingAdoptId != null) {
    const id = pendingAdoptId;
    pendingAdoptId = null;
    const rec = modalRegistry.get(id) || { id, onClose: opts.onClose, onReopen: opts.onReopen };
    rec.onClose = opts.onClose || rec.onClose;
    rec.onReopen = opts.onReopen || rec.onReopen;
    modalRegistry.set(id, rec);
    if (!modalStack.some((m) => m.id === id)) modalStack.push(rec);
    return () => releaseModal(id);
  }
  const id = nextId++;
  const rec = { id, onClose: opts.onClose, onReopen: opts.onReopen };
  if (takePendingReleaseSlot()) {
    // Close-then-open: swap this history entry for the new layer so a deferred
    // history.back() cannot pop the panel that just opened.
    w.history.replaceState(historyState({ modal: id }), '', url(cur.tab));
  } else {
    cur = { ...cur, idx: cur.idx + 1 };
    w.history.pushState(historyState({ modal: id }), '', url(cur.tab));
  }
  modalStack.push(rec);
  modalRegistry.set(id, rec);
  return () => releaseModal(id);
}

function flushRelease() {
  const id = pendingReleaseId;
  if (id == null) return;
  pendingReleaseId = null;
  const s = w.history.state;
  if (s?.libos && s.modal === id) {
    poppingUiId = id;
    w.history.back();
  }
}

function releaseModal(id) {
  const i = modalStack.findIndex((m) => m.id === id);
  if (i === -1) return;
  modalStack.splice(i, 1);
  const s = w.history.state;
  if (s?.libos && s.modal === id) {
    pendingReleaseId = id;
    // Wait one microtask so a same-turn pushModal/navTab can replace this
    // entry instead of racing the async popstate.
    queueMicrotask(flushRelease);
  }
}

function onPop(e) {
  const s = e.state;

  if (poppingUiId != null) {
    poppingUiId = null;
    pendingReleaseId = null;
    cur = currentFromState(s);
    if (tabListener) tabListener(s?.tab, s?.payload);
    return;
  }

  if (leaveHandler && (!s?.libos || s.scope !== scope)) {
    const leave = leaveHandler;
    leave();
    return;
  }

  if (!s?.libos || s.guard) {
    if (tabListener) {
      w.history.forward();
      w.dispatchEvent(new CustomEvent('libos:back-at-start'));
    }
    return;
  }

  const back = s.idx < cur.idx;
  cur = currentFromState(s);

  if (!back && s.modal) {
    const rec = modalRegistry.get(s.modal);
    if (rec) {
      pendingAdoptId = s.modal;
      if (!modalStack.some((m) => m.id === rec.id)) modalStack.push(rec);
      try { rec.onReopen?.(); } catch { /* ignore */ }
    }
    if (tabListener) tabListener(s.tab, s.payload);
    return;
  }

  if (back && modalStack.length) {
    const top = modalStack.pop();
    try { top.onClose?.(); } catch { /* ignore */ }
    if (tabListener) tabListener(s.tab, s.payload);
    return;
  }

  if (tabListener) tabListener(s.tab, s.payload);
}


// Pop a nested library session back to the Super Admin / partner screen it
// was opened from (the library profile, not the business dashboard). Used by
// the SessionBar "All libraries" button so the history stack stays in sync.
export function leaveNested() {
  if (!w || !leaveHandler) return false;
  const steps = Math.max(1, cur.idx - (hostIdx ?? 0));
  w.history.go(-steps);
  return true;
}

export const _test = {
  get cur() { return cur; },
  get modals() { return modalStack.length; },
  get scope() { return scope; },
};
