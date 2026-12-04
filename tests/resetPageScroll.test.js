import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resetPageScroll, isPageAtTop, scrollPageToTop, listPageScrollers } from '../src/utils/resetPageScroll.js';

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
      querySelectorAll(sel) { return String(sel).includes('.page-scroller') ? [scroller] : []; },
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
  assert.match(app, /import \{ resetPageScroll, scrollPageToTop \} from '\.\/utils\/resetPageScroll'/);
  const workspace = app.slice(app.indexOf('const LibraryWorkspace'));
  const effect = workspace.slice(0, workspace.indexOf('const RoleRouter'));
  assert.match(effect, /resetPageScroll\(\)/);
  assert.match(effect, /useLayoutEffect/);
  // Called both while the workspace is preparing and once it is ready, so a
  // later hash change cannot leave the Super Admin list's scroll position.
  assert.equal((effect.match(/resetPageScroll\(\)/g) || []).length, 2);
});

test('scrollPageToTop does nothing when already at the top and smoothly scrolls when not', () => {
  const scroller = {
    scrollTop: 0,
    className: 'page-scroller',
    scrollTo(opts) { this.scrollTop = opts.top; this.lastBehavior = opts.behavior; },
  };
  const previous = { window: globalThis.window };
  const fakeWindow = {
    scrollY: 0,
    last: null,
    scrollTo(opts) { this.last = opts; this.scrollY = typeof opts === 'object' ? opts.top : opts; },
    document: {
      documentElement: { scrollTop: 0 },
      body: { scrollTop: 0 },
      querySelectorAll(sel) { return String(sel).includes('.page-scroller') ? [scroller] : []; },
    },
  };
  globalThis.window = fakeWindow;
  try {
    assert.equal(isPageAtTop(fakeWindow), true);
    assert.equal(scrollPageToTop({ win: fakeWindow }), false);
    assert.equal(fakeWindow.last, null);

    fakeWindow.scrollY = 900;
    scroller.scrollTop = 1400;
    assert.equal(isPageAtTop(fakeWindow), false);
    assert.equal(scrollPageToTop({ win: fakeWindow, behavior: 'smooth' }), true);
    assert.equal(fakeWindow.last.top, 0);
    assert.equal(fakeWindow.last.behavior, 'smooth');
    assert.equal(scroller.lastBehavior, 'smooth');
    assert.equal(scroller.scrollTop, 0);
  } finally {
    globalThis.window = previous.window;
  }
});

test('scrollPageToTop also moves the seat map scroller and ignores header/nav chrome', () => {
  const page = {
    scrollTop: 80, className: 'page-scroller',
    nodeType: 1, closest: () => null,
    scrollTo(opts) { this.scrollTop = opts.top; this.behavior = opts.behavior; },
  };
  const seatMap = {
    scrollTop: 420, className: 'seat-map-container',
    nodeType: 1, closest: () => null,
    scrollTo(opts) { this.scrollTop = opts.top; this.behavior = opts.behavior; },
  };
  const headerNav = {
    scrollTop: 40, className: 'header-nav',
    nodeType: 1, closest(sel) { return String(sel).includes('.header-nav') ? this : null; },
    scrollTo(opts) { this.scrollTop = opts.top; },
  };
  const previous = { window: globalThis.window };
  const fakeWindow = {
    scrollY: 0,
    last: null,
    scrollTo(opts) { this.last = opts; this.scrollY = typeof opts === 'object' ? opts.top : opts; },
    document: {
      documentElement: { scrollTop: 0 },
      body: { scrollTop: 0 },
      querySelectorAll(sel) {
        const s = String(sel);
        const hits = [];
        if (s.includes('.page-scroller')) hits.push(page);
        if (s.includes('.seat-map-container')) hits.push(seatMap);
        if (s.includes('.header-nav')) hits.push(headerNav);
        return hits;
      },
    },
  };
  globalThis.window = fakeWindow;
  try {
    const listed = listPageScrollers(fakeWindow.document);
    assert.ok(listed.includes(page));
    assert.ok(listed.includes(seatMap));
    assert.ok(!listed.includes(headerNav));
    assert.equal(isPageAtTop(fakeWindow), false);
    assert.equal(scrollPageToTop({ win: fakeWindow, behavior: 'smooth' }), true);
    assert.equal(seatMap.scrollTop, 0);
    assert.equal(seatMap.behavior, 'smooth');
    assert.equal(page.scrollTop, 0);
    assert.equal(headerNav.scrollTop, 40);
  } finally {
    globalThis.window = previous.window;
  }
});
