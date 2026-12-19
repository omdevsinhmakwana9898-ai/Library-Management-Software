// Module 4: Super Admin student limit override + manual payment confirmation / plan activation.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, call, ctx } from './helpers.js';
import { Library } from '../src/models.js';
import { AuditLog } from '../src/audit.js';
import { addInterval } from '../src/billing.js';

const SA = () => ctx.tokens.sa;
const day = 864e5;
const lib = (id) => Library.findOne({ libraryId: id }).lean();

before(async () => {
  await setup('lms_superadmin_controls_test');
  const p = await call('POST', '/api/admin/plans', { token: SA(), body: { name: 'Standard', planId: 'standard', priceMonthly: 999, studentLimit: 100 } });
  assert.ok([200, 201].includes(p.status), JSON.stringify(p.body));
  await Library.updateOne({ libraryId: 'lib-a' }, { $set: { planId: 'standard' } });
});
after(teardown);

test('student limit: plan default shown, custom override saved, audited', async () => {
  const before = await call('GET', '/api/admin/libraries/lib-a/student-limit', { token: SA() });
  assert.equal(before.status, 200, JSON.stringify(before.body));
  assert.equal(before.body.studentLimit.override, null);
  assert.equal(before.body.studentLimit.planDefault, 100);
  assert.equal(before.body.studentLimit.effective, 100);
  assert.equal(before.body.studentLimit.source, 'plan');

  const r = await call('PUT', '/api/admin/libraries/lib-a/student-limit', { token: SA(), body: { studentLimit: 250 } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.studentLimit.override, 250);
  assert.equal(r.body.studentLimit.effective, 250);
  assert.equal(r.body.studentLimit.source, 'override');
  assert.equal((await lib('lib-a')).studentLimit, 250);

  const log = await AuditLog.findOne({ action: 'library.student_limit_override', target: 'lib-a' }).sort({ at: -1 }).lean();
  assert.ok(log, 'override audit recorded');
  assert.equal(log.actorRole, 'superadmin');
  assert.equal(log.detail.previousOverride, null);
  assert.equal(log.detail.newOverride, 250);
  assert.equal(log.detail.newEffective, 250);
});

test('student limit: invalid values rejected; only Super Admin allowed', async () => {
  for (const bad of [0, -5, 2.5, 'abc', true]) {
    const r = await call('PUT', '/api/admin/libraries/lib-a/student-limit', { token: SA(), body: { studentLimit: bad } });
    assert.equal(r.status, 400, JSON.stringify(bad) + ' -> ' + r.status);
  }
  assert.equal((await call('PUT', '/api/admin/libraries/lib-a/student-limit', { token: SA(), body: {} })).status, 400);
  assert.equal((await lib('lib-a')).studentLimit, 250);
  assert.equal((await call('PUT', '/api/admin/libraries/lib-a/student-limit', { token: ctx.tokens.a, body: { studentLimit: 9 } })).status, 403);
  assert.equal((await call('PUT', '/api/admin/libraries/lib-a/student-limit', { body: { studentLimit: 9 } })).status, 401);
  assert.equal((await call('PUT', '/api/admin/libraries/nope/student-limit', { token: SA(), body: { studentLimit: 9 } })).status, 404);
});

test('student limit: clearing with null returns to plan default, audited', async () => {
  const r = await call('PUT', '/api/admin/libraries/lib-a/student-limit', { token: SA(), body: { studentLimit: null } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.studentLimit.override, null);
  assert.equal(r.body.studentLimit.effective, 100);
  assert.equal(r.body.studentLimit.source, 'plan');
  assert.equal((await lib('lib-a')).studentLimit ?? null, null);
  const log = await AuditLog.findOne({ action: 'library.student_limit_reset', target: 'lib-a' }).sort({ at: -1 }).lean();
  assert.ok(log, 'reset audit recorded');
  assert.equal(log.detail.previousOverride, 250);
  assert.equal(log.detail.newOverride, null);
  assert.equal(log.detail.newEffective, 100);
});

test('manual payment: +1 month extends an active plan from its current end', async () => {
  const end = new Date(Date.now() + 10 * day);
  await Library.updateOne({ libraryId: 'lib-a' }, { $set: { subscription: { planId: 'standard', status: 'active', interval: 'month', currentPeriodStart: new Date(Date.now() - 20 * day), currentPeriodEnd: end } } });
  const r = await call('POST', '/api/admin/libraries/lib-a/manual-payment', { token: SA(), body: { mode: 'add_month', paymentReference: 'UPI-12345', note: 'Paid by UPI' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const sub = (await lib('lib-a')).subscription;
  assert.equal(sub.status, 'active');
  assert.equal(new Date(sub.currentPeriodEnd).getTime(), addInterval(end, 'month').getTime());
  assert.equal(sub.lastPaymentRef, 'UPI-12345');
  const log = await AuditLog.findOne({ action: 'library.manual_payment_confirmed', target: 'lib-a' }).sort({ at: -1 }).lean();
  assert.ok(log);
  assert.equal(log.detail.mode, 'add_month');
  assert.equal(log.detail.previousStatus, 'active');
  assert.equal(log.detail.newStatus, 'active');
  assert.equal(new Date(log.detail.previousExpiry).getTime(), end.getTime());
  assert.equal(new Date(log.detail.newExpiry).getTime(), addInterval(end, 'month').getTime());
  assert.equal(log.detail.paymentReference, 'UPI-12345');
  assert.equal(log.reason, 'Paid by UPI');
});

test('manual payment: +1 month reactivates an expired / past_due / pending library from now', async () => {
  const past = new Date(Date.now() - 15 * day);
  for (const status of ['expired', 'past_due', 'pending_payment']) {
    await Library.updateOne({ libraryId: 'lib-b' }, { $set: { planId: 'standard', subscription: { planId: 'standard', status, interval: 'month', currentPeriodEnd: past, pendingPlanId: 'x' } } });
    const t0 = Date.now();
    const r = await call('POST', '/api/admin/libraries/lib-b/manual-payment', { token: SA(), body: { mode: 'add_month' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const sub = (await lib('lib-b')).subscription;
    assert.equal(sub.status, 'active', status);
    const endMs = new Date(sub.currentPeriodEnd).getTime();
    assert.ok(endMs >= addInterval(new Date(t0), 'month').getTime() - 5000 && endMs <= addInterval(new Date(), 'month').getTime() + 5000, status + ' end from now');
    assert.ok(new Date(sub.currentPeriodStart).getTime() >= t0 - 1000, 'period start reset');
    assert.equal(sub.pendingPlanId ?? null, null);
    assert.equal(r.body.subscription.previousStatus, status);
  }
  const details = await call('GET', '/api/admin/library-directory/lib-b', { token: SA() });
  assert.equal(details.body.library.subscriptionRaw, 'active');
});

test('manual payment: custom future end date activates; invalid/past dates rejected', async () => {
  await Library.updateOne({ libraryId: 'lib-b' }, { $set: { subscription: { planId: 'standard', status: 'expired', interval: 'month', currentPeriodEnd: new Date(Date.now() - 5 * day) } } });
  const target = new Date(Date.now() + 90 * day);
  const ymd = new Date(target.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);
  const r = await call('POST', '/api/admin/libraries/lib-b/manual-payment', { token: SA(), body: { mode: 'custom_date', endDate: ymd, note: 'Quarter paid in cash' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const sub = (await lib('lib-b')).subscription;
  assert.equal(sub.status, 'active');
  assert.equal(new Date(sub.currentPeriodEnd).toISOString(), new Date(ymd + 'T23:59:59.999+05:30').toISOString());
  const log = await AuditLog.findOne({ action: 'library.manual_payment_confirmed', target: 'lib-b', 'detail.mode': 'custom_date' }).sort({ at: -1 }).lean();
  assert.ok(log);
  assert.equal(log.detail.previousStatus, 'expired');
  assert.equal(log.reason, 'Quarter paid in cash');

  const beforeBad = (await lib('lib-b')).subscription;
  const pastYmd = new Date(Date.now() - 3 * day + 5.5 * 3600e3).toISOString().slice(0, 10);
  for (const body of [
    { mode: 'custom_date', endDate: pastYmd },
    { mode: 'custom_date', endDate: '2020-01-01' },
    { mode: 'custom_date', endDate: 'not-a-date' },
    { mode: 'custom_date', endDate: '2030-02-30' },
    { mode: 'custom_date' },
    { mode: 'something' },
    {},
  ]) {
    const bad = await call('POST', '/api/admin/libraries/lib-b/manual-payment', { token: SA(), body });
    assert.equal(bad.status, 400, JSON.stringify(body));
  }
  const afterBad = (await lib('lib-b')).subscription;
  assert.equal(new Date(afterBad.currentPeriodEnd).getTime(), new Date(beforeBad.currentPeriodEnd).getTime());

  assert.equal((await call('POST', '/api/admin/libraries/lib-b/manual-payment', { token: ctx.tokens.b, body: { mode: 'add_month' } })).status, 403);
  assert.equal((await call('POST', '/api/admin/libraries/lib-b/manual-payment', { body: { mode: 'add_month' } })).status, 401);
  assert.equal((await call('POST', '/api/admin/libraries/nope/manual-payment', { token: SA(), body: { mode: 'add_month' } })).status, 404);
});
