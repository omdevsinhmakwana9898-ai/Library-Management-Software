import { removedKeys, rowKey } from './syncRebase.js';

/** Collections persisted by LibraryContext, mapped to backend collection names. */
export const SYNCED_COLLECTIONS = [
  'branches', 'sections', 'seatTypes', 'seats', 'shifts', 'plans', 'staffMembers',
  'students', 'archivedStudents', 'expenses', 'payments', 'waitingList'
];

/**
 * Config a locked library may still read and write.
 * Students, seats, staff, payments and the seat waiting list stay unloaded so they are never pushed.
 */
export const LOCKED_CONFIG_COLLECTIONS = ['branches', 'sections', 'shifts', 'seatTypes', 'plans'];

/**
 * Debounced, change-detecting sync of one piece of state to the backend.
 * Only runs once the initial load from the backend has completed (enable()).
 * A key is pushed only after it was loaded from the server in this session (`markSynced` or `markLoaded`).
 * `block(keys)` refuses those keys even if they were marked loaded (locked students, payments, seats, …).
 * `write` performs the HTTP call. Tests pass their own; api.js supplies the real one.
 */
export const MAX_DELETED_KEYS_PER_SAVE = 200;

/** Records that must be saved before the key on the left (a refused receipt save must not leave a half-saved admission). */
export const SAVE_AFTER = { students: ['payments'] };

export function createSyncQueue({ delay = 400, onError, onStale, write } = {}) {
  const last = new Map();      // key -> JSON of the last synced value
  const lastItems = new Map(); // key -> last synced list (to work out explicit deletes)
  const versions = new Map();  // key -> server version this browser last synced
  const pending = new Map();   // key -> newest value waiting to be saved
  const chains = new Map();    // key -> promise: saves of one key run one after another
  const inflight = new Set();
  const loaded = new Set();
  const timers = new Map();
  let blocked = new Set();
  let enabled = false;
  const allowed = (key) => loaded.has(key) && !blocked.has(key);
  const clearTimer = (key) => {
    clearTimeout(timers.get(key));
    timers.delete(key);
  };
  const dirty = (key) => pending.has(key) && JSON.stringify(pending.get(key)) !== last.get(key);

  const run = async (key, value) => {
    if (!allowed(key)) return;
    const json = JSON.stringify(value);
    if (last.get(key) === json) { pending.delete(key); return; }
    // A student save waits for the receipt save of the same admission.
    for (const dep of SAVE_AFTER[key] || []) {
      if (dirty(dep) && allowed(dep)) {
        clearTimer(dep);
        await push(dep, pending.get(dep));
        if (dirty(dep)) return; // refused or failed: do not half-apply the admission
      }
    }
    const list = Array.isArray(value);
    const removed = list ? removedKeys(key, lastItems.get(key), value) : [];
    inflight.add(key);
    try {
      let res;
      if (list && removed.length > MAX_DELETED_KEYS_PER_SAVE) {
        let version = versions.get(key);
        for (let i = 0; i < removed.length; i += MAX_DELETED_KEYS_PER_SAVE) {
          res = await write?.(key, value, { baseVersion: version, deletedKeys: removed.slice(i, i + MAX_DELETED_KEYS_PER_SAVE) });
          version = res?.version || version;
        }
      } else {
        res = await write?.(key, value, { baseVersion: list ? versions.get(key) : undefined, deletedKeys: removed });
      }
      last.set(key, json);
      if (list) lastItems.set(key, value);
      if (res?.version) versions.set(key, res.version); else if (list) versions.delete(key);
      if (pending.has(key) && JSON.stringify(pending.get(key)) === json) pending.delete(key);
    } catch (e) {
      if (e?.status === 409 && e?.code === 'STALE_COLLECTION' && onStale) await onStale(key, e);
      else onError?.(key, e);
    } finally {
      inflight.delete(key);
    }
  };
  const push = (key, value) => {
    pending.set(key, value);
    const prev = chains.get(key) || Promise.resolve();
    const next = prev.catch(() => {}).then(() => run(key, pending.has(key) ? pending.get(key) : value));
    chains.set(key, next);
    return next;
  };
  return {
    enable: () => { enabled = true; },
    disable: () => { enabled = false; },
    isEnabled: () => enabled,
    isLoaded: (key) => loaded.has(key),
    /** True while this browser holds edits for the key that the server has not accepted yet. */
    isDirty: (key) => timers.has(key) || inflight.has(key) || dirty(key),
    getVersion: (key) => versions.get(key),
    getLastItems: (key) => lastItems.get(key),
    getPending: (key) => pending.get(key),
    pendingKeys: () => [...pending.keys()].filter(dirty),
    markSynced(key, value, version) {
      loaded.add(key);
      last.set(key, JSON.stringify(value));
      if (Array.isArray(value)) lastItems.set(key, value);
      if (version) versions.set(key, version); else versions.delete(key);
      if (pending.has(key) && JSON.stringify(pending.get(key)) === last.get(key)) pending.delete(key);
    },
    /** Allow a push of a key the server confirmed (including the empty-remote seed upload). */
    markLoaded(key) { loaded.add(key); },
    block(keys) {
      blocked = new Set(keys || []);
      for (const key of blocked) clearTimer(key);
    },
    push,
    /** Push immediately (used when seats/students shrink so capacity frees before the next add). */
    flush(key, value) {
      clearTimer(key);
      if (!enabled || !allowed(key)) return Promise.resolve();
      return push(key, value);
    },
    queue(key, value) {
      if (!enabled || !allowed(key)) {
        clearTimer(key);
        return;
      }
      pending.set(key, value);
      clearTimer(key);
      timers.set(key, setTimeout(() => { timers.delete(key); push(key, value); }, delay));
    },
    /** Resolves true once lastItems for `key` contains `id` and the key is not inflight; false on timeout. */
    waitForRecord(key, id, { timeoutMs = 15000, intervalMs = 100 } = {}) {
      const want = String(id);
      const started = Date.now();
      return new Promise((resolve) => {
        const tick = () => {
          const items = lastItems.get(key) || [];
          const found = items.some((row) => rowKey(key, row) === want);
          if (found && !inflight.has(key)) {
            resolve(true);
            return;
          }
          if (Date.now() - started >= timeoutMs) {
            resolve(false);
            return;
          }
          setTimeout(tick, intervalMs);
        };
        tick();
      });
    },
  };
}
