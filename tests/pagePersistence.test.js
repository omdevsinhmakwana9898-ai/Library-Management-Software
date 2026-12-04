import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PAGE_STORAGE_KEY,
  LIBRARY_TABS,
  SA_TABS,
  parseStoredPages,
  readStoredPages,
  writeStoredPage,
  writeStoredDrill,
  clearStoredDrill,
  clearStoredPages,
  resolveStartPage,
  resolveLibraryStartPage,
  resolveSaStartPage,
  resolveSuperAdminWorkspace,
  isLibraryTabPermitted,
  toWorkspaceDrill,
} from '../src/utils/pagePersistence.js';

const memoryStore = () => {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)); },
    removeItem: (key) => { data.delete(key); },
  };
};

test('hash wins over sessionStorage for a known library tab, and payload is kept only for that tab', () => {
  const stored = { tab: 'payments', payload: { page: 'nope' } };
  const fromHash = resolveLibraryStartPage({ hashTab: 'students', stored });
  assert.deepEqual(fromHash, { tab: 'students', payload: undefined, source: 'hash' });

  const sameTab = resolveLibraryStartPage({
    hashTab: 'whatsapp',
    stored: { tab: 'whatsapp', payload: { page: 'login' } },
  });
  assert.deepEqual(sameTab, { tab: 'whatsapp', payload: { page: 'login' }, source: 'hash' });
});

test('a missing or invalid hash falls back to the stored page, then the dashboard', () => {
  const stored = { tab: 'reports', payload: undefined };
  assert.equal(resolveLibraryStartPage({ hashTab: null, stored }).tab, 'reports');
  assert.equal(resolveLibraryStartPage({ hashTab: null, stored }).source, 'session');
  assert.equal(resolveLibraryStartPage({ hashTab: 'not-a-tab', stored: { tab: 'nope' } }).tab, 'dashboard');
  assert.equal(resolveLibraryStartPage({ hashTab: 'not-a-tab', stored: { tab: 'nope' } }).source, 'default');
});

test('support and ticket deep links open Contact Us in profile', () => {
  assert.deepEqual(resolveLibraryStartPage({ hashTab: 'support' }), {
    tab: 'profile',
    payload: { screen: 'contact' },
    source: 'hash',
  });
  assert.deepEqual(resolveLibraryStartPage({ hashTab: 'students', hashHasTicket: true }), {
    tab: 'profile',
    payload: { screen: 'contact' },
    source: 'hash',
  });
});

test('a stored tab that is not permitted falls through to the dashboard', () => {
  const allowTab = (tab) => tab !== 'settings';
  const resolved = resolveLibraryStartPage({
    hashTab: null,
    stored: { tab: 'settings' },
    allowTab,
  });
  assert.equal(resolved.tab, 'dashboard');
  assert.equal(resolved.source, 'default');

  const hashBlocked = resolveLibraryStartPage({
    hashTab: 'payments',
    stored: { tab: 'payments' },
    allowTab: () => false,
  });
  assert.equal(hashBlocked.tab, 'dashboard');
});

test('Super Admin restores a stored or hashed screen and defaults to the business dashboard', () => {
  assert.equal(resolveSaStartPage({ hashTab: 'wallets' }).tab, 'wallets');
  assert.equal(resolveSaStartPage({ hashTab: 'wallets' }).source, 'hash');
  assert.equal(resolveSaStartPage({ hashTab: null, stored: { tab: 'messaging' } }).tab, 'messaging');
  assert.equal(resolveSaStartPage({}).tab, 'business');
  assert.equal(resolveSaStartPage({ hashTab: 'students', stored: { tab: 'nope' } }).tab, 'business');
});

test('Super Admin reload reopens the library they were in, unless the hash is an SA-only screen', () => {
  const drill = { libraryId: 'lib-sankalp-library', name: 'Sankalp Library', readOnly: false };

  const reloaded = resolveSuperAdminWorkspace({ hashTab: null, drill });
  assert.equal(reloaded.workspace, 'library');
  assert.equal(reloaded.drill.libraryId, 'lib-sankalp-library');

  const students = resolveSuperAdminWorkspace({ hashTab: 'students', drill });
  assert.equal(students.workspace, 'library');

  const business = resolveSuperAdminWorkspace({ hashTab: 'business', drill });
  assert.equal(business.workspace, 'sa');
  assert.equal(business.drill, null);

  const noDrill = resolveSuperAdminWorkspace({ hashTab: 'students', drill: null });
  assert.equal(noDrill.workspace, 'sa');

  const saPayments = resolveSuperAdminWorkspace({ hashTab: 'payments', historyScope: 'sa', drill });
  assert.equal(saPayments.workspace, 'sa');

  const libPayments = resolveSuperAdminWorkspace({ hashTab: 'payments', historyScope: 'library', drill });
  assert.equal(libPayments.workspace, 'library');
});

test('isLibraryTabPermitted matches role, WhatsApp access, and the locked-plan allowlist', () => {
  const hasPermission = (tab) => tab === 'students';
  assert.equal(isLibraryTabPermitted('dashboard', { hasPermission }), true);
  assert.equal(isLibraryTabPermitted('students', { hasPermission }), true);
  assert.equal(isLibraryTabPermitted('payments', { hasPermission }), false);
  assert.equal(isLibraryTabPermitted('whatsapp', { hasPermission, canManageWhatsapp: false }), false);
  assert.equal(isLibraryTabPermitted('whatsapp', { hasPermission, canManageWhatsapp: true }), true);
  assert.equal(isLibraryTabPermitted('settings', { hasPermission, locked: true }), true);
  assert.equal(isLibraryTabPermitted('students', { hasPermission, locked: true }), false);
  assert.equal(isLibraryTabPermitted('unknown', { hasPermission }), false);
});

test('sessionStorage read/write keeps library and Super Admin pages apart, and logout clears them', () => {
  const storage = memoryStore();
  writeStoredPage('library', 'whatsapp', { page: 'messages' }, storage);
  writeStoredPage('sa', 'wallets', undefined, storage);
  writeStoredDrill({ libraryId: 'lib-1', name: 'One' }, storage);

  const pages = readStoredPages(storage);
  assert.equal(pages.library.tab, 'whatsapp');
  assert.deepEqual(pages.library.payload, { page: 'messages' });
  assert.equal(pages.sa.tab, 'wallets');
  assert.equal(pages.drill.libraryId, 'lib-1');
  assert.deepEqual(toWorkspaceDrill(pages.drill), {
    library: { libraryId: 'lib-1', name: 'One' },
    readOnly: false,
  });

  clearStoredDrill(storage);
  assert.equal(readStoredPages(storage).drill, null);
  assert.equal(readStoredPages(storage).library.tab, 'whatsapp');

  clearStoredPages(storage);
  assert.equal(storage.getItem(PAGE_STORAGE_KEY), null);
  assert.equal(readStoredPages(storage).library, null);
});

test('corrupt or foreign session values are ignored', () => {
  assert.equal(parseStoredPages('not-json').library, null);
  assert.equal(parseStoredPages({ v: 99, library: { tab: 'students' } }).library, null);
  assert.equal(parseStoredPages({ v: 1, library: { tab: '' }, drill: { libraryId: '' } }).drill, null);
  const storage = memoryStore();
  storage.setItem(PAGE_STORAGE_KEY, '{');
  assert.equal(readStoredPages(storage).sa, null);
  assert.equal(writeStoredPage('other', 'students', undefined, storage), false);
});

test('resolveStartPage is the shared primitive for hash, session, and default', () => {
  assert.equal(resolveStartPage({ hashTab: 'plans', knownTabs: SA_TABS, defaultTab: 'business' }).source, 'hash');
  assert.equal(resolveStartPage({
    hashTab: null,
    stored: { tab: 'seats' },
    knownTabs: LIBRARY_TABS,
    defaultTab: 'dashboard',
  }).source, 'session');
  assert.equal(resolveStartPage({ knownTabs: LIBRARY_TABS, defaultTab: 'dashboard' }).tab, 'dashboard');
});

test('the app, Super Admin panel, header and logout all use the persistence helpers', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const dash = readFileSync(new URL('../src/auth/SuperAdminDashboard.jsx', import.meta.url), 'utf8');
  const auth = readFileSync(new URL('../src/auth/AuthContext.jsx', import.meta.url), 'utf8');
  const header = readFileSync(new URL('../src/components/Header.jsx', import.meta.url), 'utf8');

  assert.match(app, /resolveLibraryStartPage/);
  assert.match(app, /writeStoredPage\('library'/);
  assert.match(app, /isLibraryTabPermitted/);
  assert.match(app, /resolveSuperAdminWorkspace/);
  assert.match(app, /writeStoredDrill/);
  assert.match(app, /clearStoredDrill/);
  assert.match(dash, /resolveSaStartPage/);
  assert.match(dash, /writeStoredPage\('sa'/);
  assert.match(auth, /clearStoredPages/);
  assert.match(header, /libos:reselect-tab/);
  assert.match(app, /libos:reselect-tab/);
  assert.match(app, /scrollPageToTop/);
});
