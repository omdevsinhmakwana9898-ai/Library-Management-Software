import test from 'node:test';
import assert from 'node:assert/strict';
import { createSyncQueue } from '../src/utils/syncQueue.js';
import { linkAdmissionDocuments } from '../src/utils/linkDocuments.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('waitForRecord resolves true after a successful write', async () => {
  const q = createSyncQueue({
    delay: 0,
    write: async () => ({ version: 'v1' }),
  });
  q.enable();
  q.markSynced('students', []);
  const waiting = q.waitForRecord('students', 's1', { timeoutMs: 2000, intervalMs: 15 });
  await wait(5);
  await q.push('students', [{ id: 's1', name: 'Ada' }]);
  assert.equal(await waiting, true);
});

test('waitForRecord resolves false on timeout', async () => {
  const q = createSyncQueue({
    delay: 0,
    write: async () => ({ version: 'v1' }),
  });
  q.enable();
  q.markSynced('students', []);
  const result = await q.waitForRecord('students', 'missing', { timeoutMs: 60, intervalMs: 15 });
  assert.equal(result, false);
});

test('linkAdmissionDocuments waits for save before calling update', async () => {
  const order = [];
  const waitForSaved = async (id) => {
    order.push(['wait', id]);
    return true;
  };
  const update = async (key, meta) => {
    order.push(['update', key, meta]);
  };
  const result = await linkAdmissionDocuments({
    files: [{ storageKey: 'doc-1' }],
    studentId: 's1',
    waitForSaved,
    update,
    attempts: 1,
  });
  assert.deepEqual(order, [
    ['wait', 's1'],
    ['update', 'doc-1', { studentId: 's1' }],
  ]);
  assert.deepEqual(result, { linked: ['doc-1'], failed: [] });
});

test('linkAdmissionDocuments retries then succeeds', async () => {
  let n = 0;
  const update = async () => {
    n += 1;
    if (n < 3) throw new Error('not yet');
  };
  const result = await linkAdmissionDocuments({
    files: [{ storageKey: 'doc-1' }],
    studentId: 's1',
    waitForSaved: async () => true,
    update,
    attempts: 3,
    delayMs: 1,
  });
  assert.equal(n, 3);
  assert.deepEqual(result.linked, ['doc-1']);
  assert.deepEqual(result.failed, []);
});

test('linkAdmissionDocuments reports failed without throwing', async () => {
  const update = async () => {
    throw new Error('unknown student');
  };
  const files = [{ storageKey: 'a' }, { storageKey: 'b' }];
  const result = await linkAdmissionDocuments({
    files,
    studentId: 's1',
    waitForSaved: async () => false,
    update,
    attempts: 2,
    delayMs: 1,
  });
  assert.deepEqual(result.linked, []);
  assert.deepEqual(result.failed, files);
});
