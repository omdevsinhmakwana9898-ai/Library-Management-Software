import { test } from 'node:test';
import assert from 'node:assert/strict';

// Minimal browser history fake (async popstate, like real browsers).
// Extends the appHistory fake: location.hash tracks the URL from push/replace,
// and dispatchEvent records event types for deep-link assertions.
function fakeWindow() {
  const entries = [{ state: null, url: '/' }]; let i = 0; const ls = [];
  const dispatched = [];
  const hashOf = (u) => {
    const idx = String(u || '').indexOf('#');
    return idx >= 0 ? String(u).slice(idx) : '';
  };
  const firePop = () => {
    dispatched.push('popstate');
    ls.forEach(f => f({ state: entries[i].state }));
  };
  const w = {
    location: {
      pathname: '/',
      search: '',
      get hash() { return hashOf(entries[i].url); },
      get href() { return 'http://local.test' + entries[i].url; },
    },
    history: {
      get state() { return entries[i].state; },
      pushState(s, _, u) { entries.splice(i + 1); entries.push({ state: s, url: u }); i++; },
      replaceState(s, _, u) { entries[i] = { state: s, url: u }; },
      // Traversal is async, like Safari: history.state does not change until popstate.
      back() { const next = i - 1; if (next >= 0) setTimeout(() => { i = next; firePop(); }, 0); },
      forward() { const next = i + 1; if (next < entries.length) setTimeout(() => { i = next; firePop(); }, 0); },
      go(n) { const next = i + n; if (next >= 0 && next < entries.length) setTimeout(() => { i = next; firePop(); }, 0); },
    },
    addEventListener(t, f) { if (t === 'popstate') ls.push(f); },
    removeEventListener(t, f) { const k = ls.indexOf(f); if (k >= 0) ls.splice(k, 1); },
    dispatchEvent(e) { dispatched.push(e?.type); return true; },
    get index() { return i; },
    get length() { return entries.length; },
    get dispatched() { return dispatched; },
    entries,
  };
  return w;
}
const tick = () => new Promise(r => setTimeout(r, 5));

async function freshModules() {
  globalThis.window = fakeWindow();
  const stamp = `${Date.now()}-${Math.random()}`;
  const h = await import(`../src/utils/appHistory.js?t=${stamp}`);
  const d = await import(`../src/utils/deepLink.js?t=${stamp}`);
  return { ...h, ...d };
}

test('setDeepLinkHash updates hash in place without a new history entry or back-at-start', async () => {
  const { initHistory, navTab, setDeepLinkHash } = await freshModules();
  let tab = 'dashboard';
  initHistory(tab, t => { tab = t; }, { scope: 'library' });
  navTab('students'); tab = 'students';

  const beforeLen = window.length;
  const beforeState = window.history.state;
  window.dispatched.length = 0;

  const ok = setDeepLinkHash('students', 'student=STU-1');
  assert.equal(ok, true);
  assert.equal(window.length, beforeLen);
  assert.equal(window.history.state, beforeState);
  assert.equal(window.history.state?.libos, 1);
  assert.equal(window.history.state?.tab, 'students');
  assert.equal(window.location.hash, '#/students&student=STU-1');
  assert.ok(window.dispatched.includes('hashchange'));
  assert.ok(!window.dispatched.includes('popstate'));
  assert.ok(!window.dispatched.includes('libos:back-at-start'));
});

test('clearDeepLinkHash keeps modal state; Back closes the modal then returns to the previous tab', async () => {
  const { initHistory, navTab, pushModal, setDeepLinkHash, clearDeepLinkHash } = await freshModules();
  let tab = 'dashboard';
  initHistory(tab, t => { tab = t; }, { scope: 'library' });
  navTab('students'); tab = 'students';
  setDeepLinkHash('students', 'student=STU-1');

  let open = true;
  pushModal({
    onClose: () => { open = false; },
  });
  const modalState = window.history.state;
  assert.ok(modalState?.modal != null);

  window.dispatched.length = 0;
  clearDeepLinkHash('students');
  assert.equal(window.location.hash, '#/students');
  assert.equal(window.history.state, modalState);
  assert.equal(window.history.state?.modal, modalState.modal);

  window.history.back(); await tick();
  assert.equal(open, false);
  assert.equal(tab, 'students');
  assert.ok(!window.dispatched.includes('libos:back-at-start'));

  // Second Back returns to the previous tab (where the user was).
  window.history.back(); await tick();
  assert.equal(tab, 'dashboard');
  assert.ok(!window.dispatched.includes('libos:back-at-start'));
});

test('regression: replaceState(null) hash wipe makes Back hit back-at-start instead of closing a modal', async () => {
  const { initHistory, navTab, pushModal } = await freshModules();
  let tab = 'dashboard';
  initHistory(tab, t => { tab = t; }, { scope: 'library' });
  navTab('students'); tab = 'students';

  // OLD behaviour: stamp the deep-link hash by replacing the entry with a
  // state-less one. A later Back then lands on null state → back-at-start.
  window.history.replaceState(null, '', '/#student=STU-1');
  assert.equal(window.history.state, null);

  let open = true;
  pushModal({ onClose: () => { open = false; } });
  window.dispatched.length = 0;

  window.history.back(); await tick(); await tick();
  assert.ok(window.dispatched.includes('libos:back-at-start'));
  // Modal onClose never ran — Back was swallowed as "at start".
  assert.equal(open, true);
});
