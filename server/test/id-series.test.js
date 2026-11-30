// Custom student/receipt ID series: follows the settings label, atomic allocate, owner/Admin only to change.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, call, ctx } from './helpers.js';
import { Settings, models } from '../src/models.js';
import { IdSeriesCounter } from '../src/idSeries.js';

const A = () => ctx.tokens.a;
const tok = {};

async function staffToken(staffId, email) {
  const inv = await call('POST', '/api/invites', { token: A(), body: { email, name: staffId, staffId } });
  const t = decodeURIComponent(new URL(inv.body.link).pathname.split('/invite/')[1]);
  return (await call('POST', '/api/auth/invite/accept', { body: { token: t, password: 'StaffPass-123' } })).body.token;
}

before(async () => {
  await setup('lms_id_series_test');
  await call('PUT', '/api/staffMembers', { token: A(), body: [
    { id: 'ST-A', name: 'Ann', role: 'Admin', status: 'Active' },
    { id: 'ST-M', name: 'Max', role: 'Manager', status: 'Active' },
  ] });
  tok.admin = await staffToken('ST-A', 'ann-idseries@test.local');
  tok.mgr = await staffToken('ST-M', 'max-idseries@test.local');
  assert.ok(tok.admin && tok.mgr);
});
after(teardown);

test('default preview matches the software series and needs no settings field', async () => {
  const settings = await call('GET', '/api/settings', { token: A() });
  assert.equal(settings.status, 200);
  assert.equal(settings.body.idSeries, undefined);
  const preview = await call('GET', '/api/id-series/preview', { token: A() });
  assert.equal(preview.status, 200);
  assert.equal(preview.body.config.mode, 'default');
  assert.match(preview.body.studentId, /^STU-.+-1001$/);
  assert.match(preview.body.receiptId, /^REC-\d{4}-001$/);
});

test('owner can enable a custom series and preview follows the shared prefix', async () => {
  const put = await call('PUT', '/api/settings', { token: A(), body: {
    name: 'Library A',
    logo: '📖',
    idSeries: { mode: 'custom', prefix: 'SNK', studentStart: 101, receiptStart: 201, pad: 0 },
  } });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.equal(put.body.idSeries.mode, 'custom');
  assert.equal(put.body.idSeries.prefix, 'SNK');
  assert.equal(put.body.idSeries.studentStart, 101);
  assert.equal(put.body.idSeries.receiptStart, 201);
  const preview = await call('GET', '/api/id-series/preview', { token: A() });
  assert.equal(preview.body.studentId, 'SNK-S101');
  assert.equal(preview.body.receiptId, 'SNK-R201');
});

test('allocate reserves unique IDs and skips numbers that already exist', async () => {
  await models.students.create({ tenantId: 'lib-a', _key: 'SNK-S101', id: 'SNK-S101', name: 'Existing' });
  const first = await call('POST', '/api/id-series/allocate', { token: A(), body: { kind: 'student' } });
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal(first.body.id, 'SNK-S102');
  const second = await call('POST', '/api/id-series/allocate', { token: A(), body: { kind: 'student' } });
  assert.equal(second.body.id, 'SNK-S103');
  const recA = await call('POST', '/api/id-series/allocate', { token: A(), body: { kind: 'receipt' } });
  const recB = await call('POST', '/api/id-series/allocate', { token: A(), body: { kind: 'receipt' } });
  assert.equal(recA.body.id, 'SNK-R201');
  assert.equal(recB.body.id, 'SNK-R202');
  const concurrent = await Promise.all(Array.from({ length: 8 }, () =>
    call('POST', '/api/id-series/allocate', { token: A(), body: { kind: 'student' } })));
  const ids = concurrent.map((r) => r.body.id);
  assert.equal(ids.length, new Set(ids).size, `duplicate IDs: ${ids.join(',')}`);
  assert.ok(ids.every((id) => /^SNK-S\d+$/.test(id)));
});

test('omitting idSeries on a later settings save preserves the custom series', async () => {
  const put = await call('PUT', '/api/settings', { token: A(), body: { name: 'Library A Renamed', logo: '📖' } });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.equal(put.body.idSeries.mode, 'custom');
  assert.equal(put.body.idSeries.prefix, 'SNK');
  const stored = await Settings.findOne({ tenantId: 'lib-a' }).lean();
  assert.equal(stored.idSeries.prefix, 'SNK');
});

test('Admin staff may change the series; a Manager may not', async () => {
  const asAdmin = await call('PUT', '/api/settings', { token: tok.admin, body: {
    name: 'Library A Renamed',
    logo: '📖',
    idSeries: { mode: 'custom', prefix: 'ADM', studentStart: 10, receiptStart: 10 },
  } });
  assert.equal(asAdmin.status, 200, JSON.stringify(asAdmin.body));
  assert.equal(asAdmin.body.idSeries.prefix, 'ADM');
  const asMgr = await call('PUT', '/api/settings', { token: tok.mgr, body: {
    name: 'Library A Renamed',
    logo: '📖',
    idSeries: { mode: 'custom', prefix: 'MGR', studentStart: 1, receiptStart: 1 },
  } });
  assert.equal(asMgr.status, 403);
  assert.equal(asMgr.body.code, 'id_series_owner_admin_only');
  const stored = await Settings.findOne({ tenantId: 'lib-a' }).lean();
  assert.equal(stored.idSeries.prefix, 'ADM');
});

test('custom series is not gated by a software plan and a Manager can still allocate IDs', async () => {
  const preview = await call('GET', '/api/id-series/preview', { token: tok.mgr });
  assert.equal(preview.status, 200);
  assert.equal(preview.body.config.prefix, 'ADM');
  const allocated = await call('POST', '/api/id-series/allocate', { token: tok.mgr, body: { kind: 'receipt' } });
  assert.equal(allocated.status, 201, JSON.stringify(allocated.body));
  assert.match(allocated.body.id, /^ADM-R\d+$/);
  assert.equal(await IdSeriesCounter.countDocuments({ tenantId: 'lib-a' }) > 0, true);
});

test('invalid custom prefix is rejected', async () => {
  const bad = await call('PUT', '/api/settings', { token: A(), body: {
    name: 'Library A Renamed',
    logo: '📖',
    idSeries: { mode: 'custom', prefix: '', studentStart: 1, receiptStart: 1 },
  } });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.code, 'id_series_invalid');
});
