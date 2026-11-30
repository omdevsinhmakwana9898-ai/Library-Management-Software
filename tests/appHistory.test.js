import { test } from 'node:test';
import assert from 'node:assert/strict';

// Minimal browser history fake (async popstate, like real browsers).
function fakeWindow() {
  const entries = [{ state: null, url: '/' }]; let i = 0; const ls = [];
  const fire = () => setTimeout(() => ls.forEach(f => f({ state: entries[i].state })), 0);
  const w = {
    location: { pathname: '/', search: '', hash: '', get href() { return 'http://local.test' + entries[i].url; } },
    history: {
      get state() { return entries[i].state; },
      pushState(s, _, u) { entries.splice(i + 1); entries.push({ state: s, url: u }); i++; },
      replaceState(s, _, u) { entries[i] = { state: s, url: u }; },
      // Traversal is async, like Safari: history.state does not change until popstate.
      back() { const next = i - 1; if (next >= 0) setTimeout(() => { i = next; ls.forEach(f => f({ state: entries[i].state })); }, 0); },
      forward() { const next = i + 1; if (next < entries.length) setTimeout(() => { i = next; ls.forEach(f => f({ state: entries[i].state })); }, 0); },
      go(n) { const next = i + n; if (next >= 0 && next < entries.length) setTimeout(() => { i = next; ls.forEach(f => f({ state: entries[i].state })); }, 0); },
    },
    addEventListener(t, f) { if (t === 'popstate') ls.push(f); },
    removeEventListener(t, f) { const k = ls.indexOf(f); if (k >= 0) ls.splice(k, 1); },
    dispatchEvent() { return true; },
    get index() { return i; },
    get length() { return entries.length; },
    entries,
  };
  return w;
}
const tick = () => new Promise(r => setTimeout(r, 5));

function freshHistory() {
  globalThis.window = fakeWindow();
  return import(`../src/utils/appHistory.js?t=${Date.now()}-${Math.random()}`);
}

test('back/forward walk tabs, back closes modal first, closed modals are popped so back goes to the previous screen and forward reopens', async () => {
  const h = await freshHistory();
  let tab = 'dashboard';
  h.initHistory(tab, t => { tab = t; }, { scope: 'library' });
  h.navTab('students'); tab = 'students';
  h.navTab('payments'); tab = 'payments';
  window.history.back(); await tick();
  assert.equal(tab, 'students');
  window.history.forward(); await tick();
  assert.equal(tab, 'payments');

  let open = true;
  let closedFromBack = false;
  h.pushModal({
    onClose: () => { open = false; closedFromBack = true; },
    onReopen: () => { open = true; },
  });
  window.history.back(); await tick();
  assert.equal(open, false);
  assert.equal(closedFromBack, true);
  assert.equal(tab, 'payments');
  window.history.forward(); await tick();
  assert.equal(open, true);
  assert.equal(tab, 'payments');
  window.history.back(); await tick();
  assert.equal(open, false);

  // Closed from the UI (X): the entry is popped, so the next Back goes to the
  // previous tab, and Forward reopens the detail.
  let detail = 'student-1';
  const release = h.pushModal({
    onClose: () => { detail = null; },
    onReopen: () => { detail = 'student-1'; },
  });
  detail = null;
  release();
  await tick();
  // After X we are still on payments (the list under the detail).
  assert.equal(tab, 'payments');
  assert.equal(detail, null);
  window.history.back(); await tick();
  assert.equal(tab, 'students');
  assert.equal(detail, null);
  window.history.forward(); await tick();
  assert.equal(tab, 'payments');
  assert.equal(detail, null);
  window.history.forward(); await tick();
  assert.equal(detail, 'student-1');
  assert.equal(tab, 'payments');
});

test('closing a detail with X then Back goes to the screen before the list, Forward reopens the detail', async () => {
  const h = await freshHistory();
  let tab = 'dashboard';
  h.initHistory(tab, t => { tab = t; }, { scope: 'library' });
  h.navTab('students'); tab = 'students';
  let student = { id: 's1' };
  const release = h.pushModal({
    onClose: () => { student = null; },
    onReopen: () => { student = { id: 's1' }; },
  });
  // X on the profile
  student = null;
  release();
  await tick();
  assert.equal(tab, 'students');
  window.history.back(); await tick();
  assert.equal(tab, 'dashboard');
  assert.equal(student, null);
  // First Forward returns to the list; the next Forward reopens the detail
  // (the X close popped the entry, it was not discarded).
  window.history.forward(); await tick();
  assert.equal(tab, 'students');
  assert.equal(student, null);
  window.history.forward(); await tick();
  assert.equal(tab, 'students');
  assert.equal(student?.id, 's1');
});

test('owner first-screen Back stays in the app and fires the guard event', async () => {
  const h = await freshHistory();
  let tab = 'dashboard';
  let warned = 0;
  h.initHistory(tab, t => { tab = t; }, { scope: 'library' });
  window.dispatchEvent = (e) => { if (e?.type === 'libos:back-at-start') warned++; return true; };
  window.history.back(); await tick(); await tick();
  assert.equal(warned, 1);
  assert.equal(tab, 'dashboard');
  assert.equal(window.history.state.guard, undefined);
  assert.equal(window.history.state.tab, 'dashboard');
});

test('SA library session: Back from the library first screen returns one step to the library profile, then the list, then the SA dashboard', async () => {
  const h = await freshHistory();
  let screen = 'business';
  let leftLibrary = 0;
  h.initHistory(screen, (t) => { screen = t; }, { scope: 'sa' });
  h.navTab('insights'); screen = 'insights';
  h.navTab('insights-details'); screen = 'insights-details';

  const cleanup = h.initHistory('dashboard', (t) => { screen = t; }, {
    scope: 'library',
    onLeave: () => { leftLibrary++; screen = 'insights-details'; },
  });
  screen = 'dashboard';
  h.navTab('students'); screen = 'students';

  // Back from Students -> library dashboard (first library screen), not SA
  window.history.back(); await tick();
  assert.equal(screen, 'dashboard');
  assert.equal(leftLibrary, 0);

  // Back from the library first screen -> exactly the library profile
  window.history.back(); await tick(); await tick();
  assert.equal(leftLibrary, 1);
  cleanup();
  assert.equal(screen, 'insights-details');

  window.history.back(); await tick();
  assert.equal(screen, 'insights');
  window.history.back(); await tick();
  assert.equal(screen, 'business');
});

test('All libraries pops the whole nested library session in one step, back to the library profile', async () => {
  const h = await freshHistory();
  let screen = 'business';
  let leftLibrary = 0;
  h.initHistory(screen, (t) => { screen = t; }, { scope: 'sa' });
  h.navTab('insights'); screen = 'insights';
  h.navTab('insights-details'); screen = 'insights-details';
  const cleanup = h.initHistory('dashboard', (t) => { screen = t; }, {
    scope: 'library',
    onLeave: () => { leftLibrary++; screen = 'insights-details'; },
  });
  screen = 'dashboard';
  h.navTab('students'); screen = 'students';
  h.navTab('payments'); screen = 'payments';
  assert.equal(h.leaveNested(), true);
  await tick(); await tick();
  assert.equal(leftLibrary, 1);
  cleanup();
  assert.equal(screen, 'insights-details');
  window.history.back(); await tick();
  assert.equal(screen, 'insights');
  window.history.back(); await tick();
  assert.equal(screen, 'business');
});

test('seat popup -> View student: closing the popup to open the student does not undo the student', async () => {
  const h = await freshHistory();
  let tab = 'seats';
  h.initHistory(tab, t => { tab = t; }, { scope: 'library' });
  let desk = { name: 'A1' };
  let student = null;
  const closeDesk = h.pushModal({
    onClose: () => { desk = null; },
    onReopen: () => { desk = { name: 'A1' }; },
  });
  // Same turn as the button: open the student and close the seat popup.
  student = { id: 's1' };
  desk = null;
  closeDesk();
  h.navTab('students');
  tab = 'students';
  h.pushModal({
    onClose: () => { student = null; },
    onReopen: () => { student = { id: 's1' }; },
  });
  await tick();
  assert.equal(student?.id, 's1');
  assert.equal(tab, 'students');
  assert.equal(desk, null);
  // Back closes the student and stays on Students, not the seat popup.
  window.history.back(); await tick();
  assert.equal(student, null);
  assert.equal(tab, 'students');
  window.history.back(); await tick();
  assert.equal(tab, 'seats');
  assert.equal(desk, null);
});

test('seat popup -> Relocate desk: closing the popup to open relocate does not undo the relocate modal', async () => {
  const h = await freshHistory();
  let tab = 'seats';
  h.initHistory(tab, t => { tab = t; }, { scope: 'library' });
  let desk = { name: 'B2' };
  let student = null;
  let relocate = false;
  const closeDesk = h.pushModal({
    onClose: () => { desk = null; },
    onReopen: () => { desk = { name: 'B2' }; },
  });
  // Same turn as the button: switch to Students, open the student, close the seat popup.
  student = { id: 's2' };
  desk = null;
  closeDesk();
  h.navTab('students');
  tab = 'students';
  h.pushModal({
    onClose: () => { student = null; },
    onReopen: () => { student = { id: 's2' }; },
  });
  await tick();
  assert.equal(student?.id, 's2');
  assert.equal(tab, 'students');
  // Relocate modal is opened from a follow-up effect once Students is mounted.
  relocate = true;
  h.pushModal({
    onClose: () => { relocate = false; },
    onReopen: () => { relocate = true; },
  });
  await tick();
  assert.equal(relocate, true);
  assert.equal(student?.id, 's2');
  assert.equal(tab, 'students');
  // Back closes relocate first, then the student, then returns to Seats.
  window.history.back(); await tick();
  assert.equal(relocate, false);
  assert.equal(student?.id, 's2');
  window.history.back(); await tick();
  assert.equal(student, null);
  assert.equal(tab, 'students');
  window.history.back(); await tick();
  assert.equal(tab, 'seats');
  assert.equal(desk, null);
  assert.equal(relocate, false);
});
