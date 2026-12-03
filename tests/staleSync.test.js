import test from 'node:test';
import assert from 'node:assert/strict';
import { createSyncQueue } from '../src/utils/syncQueue.js';
import { rebaseList, removedKeys } from '../src/utils/syncRebase.js';

const st = (id, extra = {}) => ({ id, name: id, ...extra });
const pay = (receiptNo) => ({ receiptNo, amount: 1800 });
const wait = (ms = 30) => new Promise(r => setTimeout(r, ms));

test('rebaseList keeps another browser\'s new student and this browser\'s pending admission', () => {
  const base = [st('A')];
  const local = [st('A'), st('MINE')];
  const remote = [st('A'), st('THEIRS')];
  assert.deepEqual(rebaseList('students', base, local, remote).map(s => s.id), ['A', 'THEIRS', 'MINE']);
});

test('rebaseList applies my edits and explicit removals, keeps other edits', () => {
  const base = [st('A'), st('B'), st('C')];
  const local = [st('A', { name: 'edited' }), st('C')]; // I edited A, removed B
  const remote = [st('A'), st('B'), st('C', { phone: '1' }), st('D')];
  const out = rebaseList('students', base, local, remote);
  assert.deepEqual(out.map(s => s.id), ['A', 'C', 'D']);
  assert.equal(out[0].name, 'edited');
  assert.equal(out[1].phone, '1');
});

test('rebaseList keys payments by receiptNo', () => {
  const out = rebaseList('payments', [pay('R1')], [pay('R1'), pay('R2')], [pay('R1'), pay('R3')]);
  assert.deepEqual(out.map(p => p.receiptNo), ['R1', 'R3', 'R2']);
});

test('removedKeys lists only rows missing from the new list', () => {
  assert.deepEqual(removedKeys('students', [st('A'), st('B')], [st('A')]), ['B']);
});

test('save sends the base version and explicit deleted keys, and stores the new version', async () => {
  const calls = [];
  const q = createSyncQueue({ delay: 1, write: async (k, v, extra) => { calls.push({ k, extra }); return { version: 'v2' }; } });
  q.enable(); q.markSynced('students', [st('A'), st('B')], 'v1');
  await q.push('students', [st('A')]);
  assert.deepEqual(calls[0].extra, { baseVersion: 'v1', deletedKeys: ['B'] });
  assert.equal(q.getVersion('students'), 'v2');
  await q.push('students', [st('A'), st('N')]);
  assert.deepEqual(calls[1].extra, { baseVersion: 'v2', deletedKeys: [] });
});

test('a 409 STALE_COLLECTION triggers onStale (reload) and keeps the pending entry', async () => {
  const stale = [];
  const q = createSyncQueue({
    delay: 1,
    onStale: async (k) => { stale.push(k); },
    write: async () => { throw Object.assign(new Error('stale'), { status: 409, code: 'STALE_COLLECTION' }); },
  });
  q.enable(); q.markSynced('students', [st('A')], 'v1');
  const mine = [st('A'), st('MINE')];
  await q.push('students', mine);
  assert.deepEqual(stale, ['students']);
  assert.equal(q.isDirty('students'), true);
  assert.deepEqual(q.getPending('students'), mine);
});

test('students are not saved when the receipt save of the same admission is refused', async () => {
  const calls = [];
  const q = createSyncQueue({
    delay: 1, onStale: async () => {},
    write: async (k) => { calls.push(k); if (k === 'payments') throw Object.assign(new Error('x'), { status: 409, code: 'STALE_COLLECTION' }); return { version: 'n' }; },
  });
  q.enable(); q.markSynced('students', [], 'v1'); q.markSynced('payments', [], 'p1');
  q.queue('payments', [pay('R1')]);
  await q.push('students', [st('A')]);
  assert.deepEqual(calls, ['payments']);
  assert.equal(q.isDirty('students'), true);
});

test('saves of one key never overlap (no self-inflicted stale version)', async () => {
  const seen = [];
  let v = 1;
  const q = createSyncQueue({ delay: 1, write: async (k, val, { baseVersion }) => { seen.push(baseVersion); await wait(20); v += 1; return { version: `v${v}` }; } });
  q.enable(); q.markSynced('students', [], 'v1');
  const a = q.push('students', [st('A')]);
  await wait(5); // first save is in flight
  const b = q.push('students', [st('A'), st('B')]);
  await Promise.all([a, b]);
  assert.deepEqual(seen, ['v1', 'v2']);
});

test('an unversioned load (old server) saves without a base version', async () => {
  const calls = [];
  const q = createSyncQueue({ delay: 1, write: async (k, v, extra) => { calls.push(extra.baseVersion); return null; } });
  q.enable(); q.markSynced('students', []);
  await q.push('students', [st('A')]);
  assert.deepEqual(calls, [undefined]);
});

test('more than 200 explicit deletes are sent in chunks, chaining the version', async () => {
  const calls = [];
  let n = 0;
  const q = createSyncQueue({ delay: 1, write: async (k, v, e) => { calls.push(e); return { version: `v${++n}` }; } });
  const base = Array.from({ length: 450 }, (_, i) => st(`S${i}`));
  q.enable(); q.markSynced('students', base, 'v0');
  await q.push('students', []);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map(c => c.baseVersion), ['v0', 'v1', 'v2']);
  assert.equal(calls.reduce((a, c) => a + c.deletedKeys.length, 0), 450);
});
