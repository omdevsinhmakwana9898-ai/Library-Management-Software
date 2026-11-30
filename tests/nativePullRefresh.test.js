import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
import {
  RELOAD_PARAM,
  TOKEN_STORAGE_KEY,
  PULL_THRESHOLD_PX,
  REFRESHED_FLAG,
  REFRESHED_MS,
  markPullReload,
  consumePullReload,
  buildFreshUrl,
  stripFreshSearch,
  stripReloadParam,
  reloadFresh,
  isOverlayBlocking,
  canStartPull,
} from '../src/utils/pullToRefresh.js';

const require = createRequire(import.meta.url);
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

const memoryStore = () => {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)); },
    removeItem: (key) => { data.delete(key); },
  };
};

const bundleDir = mkdtempSync(join(tmpdir(), 'native-ptr-'));
const bundlePath = join(bundleDir, 'auth.mjs');
const projectRoot = new URL('..', import.meta.url).pathname;
await build({
  absWorkingDir: projectRoot,
  stdin: {
    contents: `
      export { getToken, setToken } from './src/utils/api.js';
      export { AuthProvider, useAuth } from './src/auth/AuthContext.jsx';
    `,
    resolveDir: projectRoot,
    sourcefile: 'native-ptr-entry.mjs',
    loader: 'js',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: bundlePath,
  jsx: 'automatic',
  plugins: [{
    name: 'external-react',
    setup(build) {
      build.onResolve({ filter: /^(react|react-dom)(\/.*)?$/ }, (args) => ({
        path: require.resolve(args.path),
        external: true,
      }));
    },
  }],
});
const authBundle = await import(pathToFileURL(bundlePath).href);
const { AuthProvider, useAuth, getToken, setToken } = authBundle;

after(() => { rmSync(bundleDir, { recursive: true, force: true }); });

beforeEach(() => {
  globalThis.localStorage = memoryStore();
  globalThis.sessionStorage = memoryStore();
});

const initialStatus = () => {
  let status = 'missing';
  function Probe() {
    status = useAuth().status;
    return React.createElement('span', null, status);
  }
  renderToStaticMarkup(React.createElement(AuthProvider, null, React.createElement(Probe)));
  return status;
};

test('mobile document keeps overscroll none and the app installs custom pull-to-refresh', () => {
  const css = read('../src/responsive.css');
  const mobileAt = css.indexOf('@media (max-width: 767px)');
  assert.ok(mobileAt > 0);
  const mobile = css.slice(mobileAt);
  assert.match(mobile, /html, body \{ height: auto; overscroll-behavior-y: none; \}/);
  assert.doesNotMatch(mobile, /overscroll-behavior-y:\s*auto/);
  assert.match(mobile, /overflow-x:\s*clip/);
  assert.match(mobile, /header\.glass-panel:has\(\.header-nav\.drawer-open\)[\s\S]*?overscroll-behavior:\s*contain/);

  const main = read('../src/main.jsx');
  assert.match(main, /import '\.\/pullToRefresh\.css'/);
  assert.match(main, /import \{ installPullToRefresh \} from '\.\/utils\/pullToRefresh'/);
  assert.match(main, /installPullToRefresh\(\)/);

  const ptr = read('../src/utils/pullToRefresh.js');
  assert.match(ptr, /localStorage \(library_api_token \/ TOKEN_KEY\) is never read or written/);
  assert.match(ptr, /RELOAD_PARAM = '_fresh'/);
  assert.match(ptr, /location\.replace/);
  assert.match(ptr, /\.date-field\.is-open, \.date-field-cal/);
  assert.match(ptr, /role="dialog"/);
  assert.match(ptr, /touchstart/);
  assert.match(ptr, /touchmove/);
  assert.doesNotMatch(ptr, /localStorage\.(clear|removeItem)/);
  assert.doesNotMatch(ptr, /setToken\(/);

  const ptrCss = read('../src/pullToRefresh.css');
  assert.match(ptrCss, /\.ptr-indicator/);
  assert.match(ptrCss, /pointer-events:\s*none/);
  assert.match(ptrCss, /--ptr-rotate/);
  assert.match(ptrCss, /ptr-spin/);
  assert.match(ptr, /--ptr-rotate/);
  assert.match(ptr, /<svg class="ptr-spinner"/);
  assert.match(ptr, /ptr-label/);
  assert.match(ptr, /Release to refresh/);
  assert.match(ptr, /showRelease \? 'Release to refresh' : ''/);
  assert.doesNotMatch(ptr, /Pull to refresh/);
  assert.doesNotMatch(ptr, /Refreshing…/);
  assert.match(ptrCss, /\.ptr-indicator\.is-armed \.ptr-label/);
  assert.doesNotMatch(ptrCss, /Pull to refresh/);
  assert.match(ptr, /REFRESHED_FLAG = 'libos_ptr_refreshed'/);
  assert.match(ptr, /sessionStorage\?\.setItem\(REFRESHED_FLAG/);
  assert.match(ptr, /consumePullReload\(win\)\) showRefreshedToast\(win\)/);
  assert.match(ptr, />Refreshed</);
  assert.match(ptrCss, /\.ptr-refreshed/);
  assert.match(ptrCss, /#003A91/);
  assert.match(ptrCss, /100vw - 128px/);
  assert.match(ptrCss, /pointer-events:\s*none/);
});

test('a cache-busting reload keeps the path, hash and other query params, then strips only the fresh mark', () => {
  const href = 'https://app.mylibraryos.in/students?tab=open#/dashboard';
  const fresh = buildFreshUrl(href, 1234567890);
  assert.equal(fresh, '/students?tab=open&_fresh=1234567890#/dashboard');
  assert.equal(stripFreshSearch(fresh), '/students?tab=open#/dashboard');
  assert.equal(stripFreshSearch('/students?tab=open#/dashboard'), '/students?tab=open#/dashboard');
  assert.equal(RELOAD_PARAM, '_fresh');
});

test('reloadFresh uses location.replace and never touches the login token in localStorage', () => {
  const token = 'keep-me-signed-in';
  globalThis.localStorage.setItem(TOKEN_STORAGE_KEY, token);
  let replaced = '';
  const win = {
    location: {
      href: 'https://app.mylibraryos.in/#/students',
      pathname: '/',
      search: '',
      hash: '#/students',
      replace: (url) => { replaced = url; },
    },
    history: { state: null, replaceState() {} },
    sessionStorage: globalThis.sessionStorage,
  };
  const next = reloadFresh(win, 99);
  assert.equal(next, '/?_fresh=99#/students');
  assert.equal(replaced, next);
  assert.equal(globalThis.sessionStorage.getItem(REFRESHED_FLAG), '1');
  assert.equal(globalThis.localStorage.getItem(TOKEN_STORAGE_KEY), token);
  assert.equal(globalThis.localStorage.getItem('library_api_token'), token);

  const stripped = [];
  const after = {
    location: {
      href: 'https://app.mylibraryos.in/?_fresh=99#/students',
      pathname: '/',
      search: '?_fresh=99',
      hash: '#/students',
    },
    history: {
      state: { tab: 'students' },
      replaceState(state, _title, url) { stripped.push({ state, url }); },
    },
  };
  assert.equal(stripReloadParam(after), true);
  assert.deepEqual(stripped, [{ state: { tab: 'students' }, url: '/#/students' }]);
  assert.equal(globalThis.localStorage.getItem(TOKEN_STORAGE_KEY), token);
});

test('a Refreshed toast is armed only for a pull-triggered reload, then the flag is cleared', () => {
  const win = { sessionStorage: globalThis.sessionStorage };
  assert.equal(REFRESHED_MS, 2000);
  assert.equal(consumePullReload(win), false);
  assert.equal(globalThis.sessionStorage.getItem(REFRESHED_FLAG), null);
  markPullReload(win);
  assert.equal(globalThis.sessionStorage.getItem(REFRESHED_FLAG), '1');
  assert.equal(consumePullReload(win), true);
  assert.equal(globalThis.sessionStorage.getItem(REFRESHED_FLAG), null);
  assert.equal(consumePullReload(win), false);
  // A normal load (no flag) must not show the toast.
  assert.equal(consumePullReload(win), false);
});

test('a normal login token is still in localStorage for a reloaded page', () => {
  setToken('reload-session-token');
  assert.equal(globalThis.localStorage.getItem('library_api_token'), 'reload-session-token');
  assert.equal(globalThis.sessionStorage.getItem('library_api_token_tab'), null);
  assert.equal(globalThis.sessionStorage.getItem('library_api_token_tab_isolated'), null);
  // A full reload runs getToken() again against storage. There is no in-memory token cache.
  assert.equal(getToken(), 'reload-session-token');
  assert.equal(initialStatus(), 'loading');
  assert.notEqual(initialStatus(), 'anonymous');
  assert.equal(globalThis.localStorage.getItem('library_api_token'), 'reload-session-token');
  assert.equal(getToken(), 'reload-session-token');
});

test('with no stored token, auth starts signed out', () => {
  assert.equal(getToken(), null);
  assert.equal(initialStatus(), 'anonymous');
});

test('tab-isolated invite tokens stay in this tab and do not replace the shared login', () => {
  setToken('owner-token');
  setToken('invite-token', { tab: true });
  assert.equal(getToken(), 'invite-token');
  assert.equal(globalThis.sessionStorage.getItem('library_api_token_tab'), 'invite-token');
  assert.equal(globalThis.sessionStorage.getItem('library_api_token_tab_isolated'), '1');
  assert.equal(globalThis.localStorage.getItem('library_api_token'), 'owner-token');
  assert.equal(initialStatus(), 'loading');
});

function fakeEl(props = {}) {
  const el = {
    nodeType: 1,
    hidden: false,
    className: '',
    parentElement: null,
    scrollTop: 0,
    scrollHeight: 40,
    clientHeight: 40,
    getClientRects: () => (props.visible === false ? [] : [{ width: 10, height: 10 }]),
    ...props,
  };
  return el;
}

test('pull is blocked when a modal or the date calendar is open, and when an inner scroller is not at the top', () => {
  const calendar = fakeEl({ className: 'date-field-cal' });
  const openField = fakeEl({ className: 'date-field is-open' });
  const modal = fakeEl({ className: 'modal-overlay' });
  const hiddenModal = fakeEl({ className: 'modal-overlay', visible: false, hidden: true });
  const inner = fakeEl({
    scrollTop: 40,
    scrollHeight: 400,
    clientHeight: 200,
    styleOverflowY: 'auto',
  });
  const atTopInner = fakeEl({
    scrollTop: 0,
    scrollHeight: 400,
    clientHeight: 200,
    styleOverflowY: 'auto',
  });
  const page = fakeEl({ nodeType: 1 });
  const body = fakeEl({});
  const root = { documentElement: page, body, scrollingElement: page };
  page.ownerDocument = root;
  body.ownerDocument = root;
  calendar.ownerDocument = root;
  openField.ownerDocument = root;
  modal.ownerDocument = root;
  hiddenModal.ownerDocument = root;
  inner.ownerDocument = root;
  atTopInner.ownerDocument = root;
  inner.parentElement = body;
  atTopInner.parentElement = body;

  const prevStyle = globalThis.getComputedStyle;
  globalThis.getComputedStyle = (el) => ({
    display: el.hidden ? 'none' : 'block',
    visibility: 'visible',
    overflowY: el.styleOverflowY || 'visible',
  });

  try {
    const docWithCal = {
      ...root,
      querySelector: (sel) => (sel.includes('date-field-cal') ? calendar : null),
      querySelectorAll: () => [],
    };
    assert.equal(isOverlayBlocking(docWithCal), true);
    assert.equal(canStartPull(body, { doc: docWithCal, win: { scrollY: 0 } }), false);

    const docWithField = {
      ...root,
      querySelector: (sel) => (sel.includes('date-field.is-open') ? openField : null),
      querySelectorAll: () => [],
    };
    assert.equal(isOverlayBlocking(docWithField), true);

    const docWithModal = {
      ...root,
      querySelector: () => null,
      querySelectorAll: (sel) => (String(sel).includes('modal-overlay') ? [modal] : []),
    };
    assert.equal(isOverlayBlocking(docWithModal), true);
    assert.equal(canStartPull(modal, { doc: docWithModal, win: { scrollY: 0 } }), false);

    const docClear = {
      ...root,
      querySelector: () => null,
      querySelectorAll: () => [hiddenModal],
    };
    assert.equal(isOverlayBlocking(docClear), false);
    assert.equal(canStartPull(body, { doc: docClear, win: { scrollY: 0 } }), true);
    assert.equal(canStartPull(body, { doc: docClear, win: { scrollY: 80 } }), false);
    assert.equal(canStartPull(inner, { doc: docClear, win: { scrollY: 0 } }), false);
    assert.equal(canStartPull(atTopInner, { doc: docClear, win: { scrollY: 0 } }), true);
  } finally {
    if (prevStyle) globalThis.getComputedStyle = prevStyle;
    else delete globalThis.getComputedStyle;
  }
  assert.ok(PULL_THRESHOLD_PX >= 48);
});

test('today\'s DateField calendar behaviour is still in the tree and not rewritten by this branch', () => {
  const dateField = read('../src/components/DateField.jsx');
  const dateFieldCss = read('../src/components/DateField.css');
  assert.match(dateField, /date-field-cal is-\$\{popover\.placement\}/);
  assert.match(dateField, /onIconPointerDown/);
  assert.match(dateField, /setOpen\(false\)/);
  assert.match(dateFieldCss, /\.date-field\.is-open/);
  assert.match(dateFieldCss, /\.date-field-cal\.is-below/);
  assert.match(dateFieldCss, /position:\s*absolute/);
  assert.doesNotMatch(dateField, /installPullToRefresh/);
  assert.doesNotMatch(dateField, /reloadFresh/);
});
