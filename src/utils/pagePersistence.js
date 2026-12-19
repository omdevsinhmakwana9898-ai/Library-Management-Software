/**
 * Remember the current library / Super Admin page across a reload.
 *
 * The app already writes the tab to the URL hash (#/students). A mobile
 * pull-to-refresh or PWA reload can still land on start_url "/" and drop
 * that hash, and Super Admin always initialised its view to "business".
 * sessionStorage is the backup; the hash still wins when it names a valid
 * tab (deep links). Logout clears everything.
 */

export const PAGE_STORAGE_KEY = 'libos_last_page';
export const PAGE_STORAGE_VERSION = 1;

export const LIBRARY_TABS = [
  'dashboard',
  'students',
  'seats',
  'payments',
  'expenses',
  'reports',
  'settings',
  'whatsapp',
  'archives',
  'notifications',
  'support',
  'profile',
];

export const SA_TABS = [
  'business',
  'insights',
  'insights-analytics',
  'insights-details',
  'partners',
  'plans',
  'library-plans',
  'library-plans-details',
  'payments',
  'wallets',
  'messaging',
  'reminders',
  'support',
  'demos',
  'collections',
];

/** Super Admin tabs that never belong to a library workspace. */
export const SA_ONLY_TABS = SA_TABS.filter((t) => t !== 'payments' && t !== 'support');

const DEFAULT_STATE = { v: PAGE_STORAGE_VERSION, library: null, sa: null, drill: null };

function store(storage) {
  if (storage) return storage;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) return window.sessionStorage;
  } catch { /* private mode */ }
  return null;
}

function blankPage() {
  return { ...DEFAULT_STATE };
}

export function parseStoredPages(raw) {
  if (raw == null || raw === '') return blankPage();
  try {
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!data || data.v !== PAGE_STORAGE_VERSION || typeof data !== 'object') return blankPage();
    return {
      v: PAGE_STORAGE_VERSION,
      library: isPageEntry(data.library) ? data.library : null,
      sa: isPageEntry(data.sa) ? data.sa : null,
      drill: isDrill(data.drill) ? data.drill : null,
    };
  } catch {
    return blankPage();
  }
}

function isPageEntry(entry) {
  return Boolean(entry && typeof entry.tab === 'string' && entry.tab);
}

function isDrill(drill) {
  return Boolean(drill && typeof drill.libraryId === 'string' && drill.libraryId);
}

export function readStoredPages(storage) {
  const s = store(storage);
  if (!s) return blankPage();
  try {
    return parseStoredPages(s.getItem(PAGE_STORAGE_KEY));
  } catch {
    return blankPage();
  }
}

function writeAll(next, storage) {
  const s = store(storage);
  if (!s) return false;
  try {
    s.setItem(PAGE_STORAGE_KEY, JSON.stringify({ ...DEFAULT_STATE, ...next, v: PAGE_STORAGE_VERSION }));
    return true;
  } catch {
    return false;
  }
}

export function writeStoredPage(scope, tab, payload, storage) {
  if (scope !== 'library' && scope !== 'sa') return false;
  if (!tab || typeof tab !== 'string') return false;
  const current = readStoredPages(storage);
  current[scope] = { tab, payload: payload == null ? undefined : payload };
  return writeAll(current, storage);
}

export function writeStoredDrill(drill, storage) {
  const current = readStoredPages(storage);
  current.drill = isDrill(drill)
    ? { libraryId: drill.libraryId, name: drill.name || '', readOnly: !!drill.readOnly }
    : null;
  return writeAll(current, storage);
}

export function clearStoredDrill(storage) {
  return writeStoredDrill(null, storage);
}

export function clearStoredPages(storage) {
  const s = store(storage);
  if (!s) return false;
  try {
    s.removeItem(PAGE_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

export function isKnownTab(tab, knownTabs) {
  return Boolean(tab && Array.isArray(knownTabs) && knownTabs.includes(tab));
}

/**
 * Pick the tab to show after a load.
 * Hash wins when it is a known tab (deep links). Otherwise sessionStorage.
 * Fall back to defaultTab when neither is valid.
 */
export function resolveStartPage({
  hashTab,
  stored,
  knownTabs,
  defaultTab,
  allowTab,
} = {}) {
  const permitted = (tab) => {
    if (!isKnownTab(tab, knownTabs)) return false;
    if (typeof allowTab === 'function' && !allowTab(tab)) return false;
    return true;
  };

  if (permitted(hashTab)) {
    const payload = stored && stored.tab === hashTab ? stored.payload : undefined;
    return { tab: hashTab, payload, source: 'hash' };
  }
  if (stored && permitted(stored.tab)) {
    return { tab: stored.tab, payload: stored.payload, source: 'session' };
  }
  return { tab: defaultTab, payload: undefined, source: 'default' };
}

export function resolveLibraryStartPage({
  hashTab,
  hashHasTicket = false,
  stored,
  allowTab,
} = {}) {
  if (hashTab === 'support' || hashHasTicket) {
    return { tab: 'profile', payload: { screen: 'contact' }, source: 'hash' };
  }
  const resolved = resolveStartPage({
    hashTab,
    stored,
    knownTabs: LIBRARY_TABS,
    defaultTab: 'dashboard',
    allowTab,
  });
  if (resolved.tab === 'support') {
    return { tab: 'profile', payload: { screen: 'contact' }, source: resolved.source };
  }
  return resolved;
}

export function resolveSaStartPage({ hashTab, stored, allowTab } = {}) {
  return resolveStartPage({
    hashTab,
    stored,
    knownTabs: SA_TABS,
    defaultTab: 'business',
    allowTab,
  });
}

/**
 * When a Super Admin reloads, decide whether to reopen the library they
 * were in or to show the Super Admin panel (default: business dashboard).
 */
export function resolveSuperAdminWorkspace({
  hashTab,
  historyScope,
  drill,
} = {}) {
  const hasDrill = isDrill(drill);
  if (hashTab && SA_ONLY_TABS.includes(hashTab)) {
    return { workspace: 'sa', drill: null, reason: 'sa-hash' };
  }
  if (!hasDrill) {
    return { workspace: 'sa', drill: null, reason: 'no-drill' };
  }
  // A PWA / pull-to-refresh can drop the hash. Reopen the library the Super
  // Admin was in, unless history clearly says they were on the SA panel.
  if (!hashTab) {
    if (historyScope === 'sa') return { workspace: 'sa', drill: null, reason: 'sa-history' };
    return { workspace: 'library', drill, reason: 'reload' };
  }
  if (hashTab === 'payments' || hashTab === 'support') {
    if (historyScope === 'sa') return { workspace: 'sa', drill: null, reason: 'shared-tab-sa' };
    return { workspace: 'library', drill, reason: 'shared-tab-library' };
  }
  if (LIBRARY_TABS.includes(hashTab)) {
    return { workspace: 'library', drill, reason: 'library-hash' };
  }
  return { workspace: 'sa', drill: null, reason: 'default-sa' };
}

/**
 * Same rules the App uses to render a module (or the permission wall).
 * WhatsApp is allowed only when the caller says so. Locked libraries keep
 * dashboard, settings and profile.
 */
export function isLibraryTabPermitted(tab, {
  hasPermission,
  canManageWhatsapp = false,
  locked = false,
} = {}) {
  if (!isKnownTab(tab, LIBRARY_TABS)) return false;
  if (locked) return tab === 'dashboard' || tab === 'settings' || tab === 'profile';
  if (tab === 'dashboard' || tab === 'archives' || tab === 'notifications' || tab === 'support' || tab === 'profile') {
    return true;
  }
  if (tab === 'whatsapp') return !!canManageWhatsapp;
  if (typeof hasPermission === 'function') return !!hasPermission(tab, 'view');
  return true;
}

export function toWorkspaceDrill(drill) {
  if (!isDrill(drill)) return null;
  return {
    library: { libraryId: drill.libraryId, name: drill.name || drill.libraryId },
    readOnly: !!drill.readOnly,
  };
}
