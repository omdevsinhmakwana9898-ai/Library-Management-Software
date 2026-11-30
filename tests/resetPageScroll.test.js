import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resetPageScroll } from '../src/utils/resetPageScroll.js';

test('resetPageScroll sends the window and page scroller to the top and disables scroll restoration', () => {
  const scroller = { scrollTop: 1800, className: 'page-scroller' };
  const previous = {
    window: globalThis.window,
    document: globalThis.document,
  };
  const fakeWindow = {
    scrollY: 2400,
    history: { scrollRestoration: 'auto' },
    scrollTo(x, y) { this.scrollY = y; this.scrollX = x; },
    document: {
      documentElement: { scrollTop: 2400 },
      body: { scrollTop: 2400 },
      querySelectorAll(sel) { return sel === '.page-scroller' ? [scroller] : []; },
    },
  };
  globalThis.window = fakeWindow;
  try {
    resetPageScroll();
    assert.equal(fakeWindow.history.scrollRestoration, 'manual');
    assert.equal(fakeWindow.scrollY, 0);
    assert.equal(fakeWindow.document.documentElement.scrollTop, 0);
    assert.equal(fakeWindow.document.body.scrollTop, 0);
    assert.equal(scroller.scrollTop, 0);
  } finally {
    globalThis.window = previous.window;
    globalThis.document = previous.document;
  }
});

test('LibraryWorkspace resets scroll when a Super Admin opens a library', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /import \{ resetPageScroll \} from '\.\/utils\/resetPageScroll'/);
  const workspace = app.slice(app.indexOf('const LibraryWorkspace'));
  const effect = workspace.slice(0, workspace.indexOf('const RoleRouter'));
  assert.match(effect, /resetPageScroll\(\)/);
  assert.match(effect, /useLayoutEffect/);
  // Called both while the workspace is preparing and once it is ready, so a
  // later hash change cannot leave the Super Admin list's scroll position.
  assert.equal((effect.match(/resetPageScroll\(\)/g) || []).length, 2);
});
