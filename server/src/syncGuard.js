import crypto from 'node:crypto';
import { COLLECTIONS, models } from './models.js';

/**
 * Collections that hold records people created (students, receipts, ...).
 * A whole-list save may never delete a row just because the list lacks it:
 * rows go only when the client names them in X-Deleted-Keys (or via DELETE /:col/:key).
 */
export const RECORD_COLLECTIONS = new Set(['students', 'archivedStudents', 'payments', 'expenses', 'waitingList', 'staffMembers']);
export const MAX_DELETED_KEYS = 200;

/** Cheap fingerprint of a collection: changes whenever a row is added, removed or rewritten. */
export async function collectionVersion(tenantId, col) {
  const rows = await models[col].find({ tenantId }, { _key: 1, updatedAt: 1 }).sort({ _key: 1 }).lean();
  const h = crypto.createHash('sha1');
  for (const r of rows) h.update(`${r._key}:${r.updatedAt ? new Date(r.updatedAt).getTime() : 0};`);
  return `${rows.length}-${h.digest('hex').slice(0, 16)}`;
}

export async function collectionVersions(tenantId, cols = Object.keys(COLLECTIONS)) {
  const out = {};
  await Promise.all(cols.filter(c => COLLECTIONS[c]).map(async c => { out[c] = await collectionVersion(tenantId, c); }));
  return out;
}

/** Reads the guard headers of a whole-list save. */
export function readSaveGuard(req) {
  const base = req.get('x-base-version');
  let deleted = [];
  const raw = req.get('x-deleted-keys');
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) deleted = parsed.slice(0, MAX_DELETED_KEYS).map(String);
    } catch { /* ignore malformed header: deletes nothing */ }
  }
  return { baseVersion: base ? String(base) : null, deletedKeys: new Set(deleted) };
}
