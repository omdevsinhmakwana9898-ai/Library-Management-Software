/** Row key used by the server for each collection (mirrors server keyOf). */
export const rowKey = (col, row) => {
  if (!row || typeof row !== 'object') return null;
  const order = col === 'payments' ? ['receiptNo', 'id'] : ['id'];
  for (const k of order) if (row[k] != null && row[k] !== '') return String(row[k]);
  return null;
};

/**
 * Re-apply this browser's unsaved edits on top of fresh server data.
 *  base   = the list this browser last synced with the server
 *  local  = the list on screen now (base + unsaved edits)
 *  remote = the fresh list from the server
 * New or edited local rows win; rows this browser removed are removed; everything
 * else another browser changed is kept as the server has it.
 */
export function rebaseList(col, base, local, remote) {
  const b = new Map();
  for (const r of base || []) { const k = rowKey(col, r); if (k) b.set(k, JSON.stringify(r)); }
  const l = new Map();
  for (const r of local || []) { const k = rowKey(col, r); if (k) l.set(k, r); }
  const out = [...(remote || [])];
  const at = new Map();
  out.forEach((r, i) => { const k = rowKey(col, r); if (k) at.set(k, i); });
  const removed = new Set();
  for (const [k, row] of l) {
    if (b.has(k) && b.get(k) === JSON.stringify(row)) continue; // untouched here
    if (at.has(k)) out[at.get(k)] = row; else { at.set(k, out.length); out.push(row); }
  }
  for (const k of b.keys()) if (!l.has(k)) removed.add(k);
  return out.filter(r => !removed.has(rowKey(col, r)));
}

/** Keys present in `base` but not in `next`: the rows this browser explicitly removed. */
export function removedKeys(col, base, next) {
  const keep = new Set((next || []).map(r => rowKey(col, r)).filter(Boolean));
  return (base || []).map(r => rowKey(col, r)).filter(k => k && !keep.has(k));
}
