// Stale browsers must never delete other staff's students, release their seats, or lose receipts.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, call, ctx } from './helpers.js';

const A = () => ctx.tokens.a;
const mk = (id, seat, extra = {}) => ({ id, name: id, phone: `9${id.length}00000000`, branchId: 'b1', seatNo: seat, shiftId: 'sh', status: 'Active', startDate: '2026-12-01', expiryDate: '2099-01-01', ...extra });
const pay = (no, sid, extra = {}) => ({ receiptNo: no, id: no, studentId: sid, amount: 1800, netTotal: 1800, method: 'Cash', date: '2026-12-03', paidOn: '2026-12-03', ...extra });
const list = async (col) => (await call('GET', `/api/${col}`, { token: A() })).body;
const versionOf = async (col) => (await call('GET', `/api/sync-version?cols=${col}`, { token: A() })).body.versions[col];
const put = (col, body, headers = {}) => call('PUT', `/api/${col}`, { token: A(), body, headers });
const seatsHeld = async () => (await call('GET', '/api/seat-allocations', { token: A() })).body.map(a => a.seatNo);

before(async () => {
  await setup('lms_stale_sync_test');
  await call('PUT', '/api/branches', { token: A(), body: [{ id: 'b1', name: 'Main' }] });
  await call('PUT', '/api/shifts', { token: A(), body: [{ id: 'sh', name: 'Full Day', startTime: '06:00', endTime: '20:00' }] });
  await call('PUT', '/api/seats', { token: A(), body: ['A1', 'A2', 'A3', 'A4'].map(n => ({ id: n, name: n, branchId: 'b1' })) });
});
after(teardown);

test('old client (no version) saving a stale list deletes nothing and releases no seat', async () => {
  assert.equal((await put('students', [mk('S1', 'A1')])).status, 200);
  assert.equal((await call('POST', '/api/students', { token: A(), body: mk('S2', 'A2') })).status, 201); // another browser
  const r = await put('students', [mk('S1', 'A1')]); // stale list, no headers
  assert.equal(r.status, 200);
  assert.deepEqual((await list('students')).map(s => s.id).sort(), ['S1', 'S2']);
  assert.ok((await seatsHeld()).includes('A2'), 'seat A2 still held');
});

test('versioned stale save is refused with 409 and changes nothing', async () => {
  const base = await versionOf('students');
  assert.equal((await call('POST', '/api/students', { token: A(), body: mk('S3', 'A3') })).status, 201);
  const r = await put('students', [mk('S1', 'A1'), mk('S2', 'A2')], { 'X-Base-Version': base });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, 'STALE_COLLECTION');
  assert.equal(r.body.version, await versionOf('students'), 'response carries the fresh version so the client can reload');
  assert.deepEqual((await list('students')).map(s => s.id).sort(), ['S1', 'S2', 'S3']);
  assert.ok((await seatsHeld()).includes('A3'));
});

test('current version saves, returns the new version, and explicit deleted keys still delete', async () => {
  const base = await versionOf('students');
  const all = await list('students');
  const r = await put('students', all.filter(s => s.id !== 'S3'), { 'X-Base-Version': base, 'X-Deleted-Keys': JSON.stringify(['S3']) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.deleted, 1);
  assert.equal(r.body.version, await versionOf('students'));
  assert.deepEqual((await list('students')).map(s => s.id).sort(), ['S1', 'S2']);
  assert.ok(!(await seatsHeld()).includes('A3'), 'explicitly deleted student frees the seat');
});

test('versioned save without deleted keys never deletes records missing from the list', async () => {
  const base = await versionOf('students');
  const r = await put('students', [mk('S1', 'A1')], { 'X-Base-Version': base });
  assert.equal(r.status, 200);
  assert.equal(r.body.deleted, 0);
  assert.deepEqual((await list('students')).map(s => s.id).sort(), ['S1', 'S2']);
  assert.ok((await seatsHeld()).includes('A2'));
});

test('explicit DELETE still removes a student and frees the seat', async () => {
  assert.equal((await call('DELETE', '/api/students/S2', { token: A() })).status, 200);
  assert.ok(!(await seatsHeld()).includes('A2'));
});

test('payments: stale/old saves never drop receipts', async () => {
  assert.equal((await put('payments', [pay('REC-1', 'S1')])).status, 200);
  assert.equal((await call('POST', '/api/payments', { token: A(), body: pay('REC-2', 'S1') })).status, 201);
  assert.equal((await put('payments', [pay('REC-1', 'S1')])).status, 200); // old client, stale
  assert.deepEqual((await list('payments')).map(p => p.receiptNo).sort(), ['REC-1', 'REC-2']);
  const base = await versionOf('payments');
  await call('POST', '/api/payments', { token: A(), body: pay('REC-3', 'S1') });
  assert.equal((await put('payments', [pay('REC-1', 'S1')], { 'X-Base-Version': base })).status, 409);
  assert.equal((await list('payments')).length, 3);
});

test('two browsers admitting at once end with both students and both receipts', async () => {
  const baseS = await versionOf('students');
  const baseP = await versionOf('payments');
  const cur = await list('students');
  const curP = await list('payments');
  const sA = [...cur, mk('N1', 'A3')], pA = [...curP, pay('REC-N1', 'N1')];
  const sB = [...cur, mk('N2', 'A4')], pB = [...curP, pay('REC-N2', 'N2')];
  // browser A wins the race
  assert.equal((await put('payments', pA, { 'X-Base-Version': baseP })).status, 200);
  assert.equal((await put('students', sA, { 'X-Base-Version': baseS })).status, 200);
  // browser B is stale on both: refused, nothing partially applied
  const rp = await put('payments', pB, { 'X-Base-Version': baseP });
  const rs = await put('students', sB, { 'X-Base-Version': baseS });
  assert.equal(rp.status, 409);
  assert.equal(rs.status, 409);
  // B reloads, re-applies its pending admission on the fresh data and retries
  const freshP = await list('payments'), freshS = await list('students');
  const vp = await versionOf('payments'), vs = await versionOf('students');
  assert.equal((await put('payments', [...freshP, pay('REC-N2', 'N2')], { 'X-Base-Version': vp })).status, 200);
  assert.equal((await put('students', [...freshS, mk('N2', 'A4')], { 'X-Base-Version': vs })).status, 200);
  const ids = (await list('students')).map(s => s.id);
  assert.ok(ids.includes('N1') && ids.includes('N2'));
  const recs = (await list('payments')).map(p => p.receiptNo);
  assert.ok(recs.includes('REC-N1') && recs.includes('REC-N2'));
  const held = await seatsHeld();
  assert.ok(held.includes('A3') && held.includes('A4'));
});

test('sync-version is light and unchanged data keeps the same version', async () => {
  const v1 = await versionOf('students');
  const v2 = await versionOf('students');
  assert.equal(v1, v2);
  const st = await call('GET', '/api/state', { token: A() });
  assert.equal(st.body.versions.students, v1);
});
