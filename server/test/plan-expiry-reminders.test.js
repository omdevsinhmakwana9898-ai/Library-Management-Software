// Automatic plan expiry reminders & Super Admin controls. All transports mocked (no live sends).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, call, ctx } from './helpers.js';
import { Library, User } from '../src/models.js';
import { SoftwarePlan } from '../src/plans.js';
import { AuditLog } from '../src/audit.js';
import {
  DEFAULT_PLAN_EXPIRY_REMINDER_SETTINGS,
  PlanExpiryReminderSettings,
  PlanExpiryReminderLog,
  buildRenewUrl,
  getPlanExpiryReminderSettings,
  renderPlanReminderTemplate,
  runPlanExpiryReminderJob,
} from '../src/planExpiryReminders.js';

before(() => setup('plan-expiry-reminders'));
after(async () => {
  await teardown();
});

beforeEach(async () => {
  await PlanExpiryReminderSettings.deleteMany({});
  await PlanExpiryReminderLog.deleteMany({});
  await Library.deleteMany({ libraryId: /^lib-rem-/ });
  await User.deleteMany({ tenantId: /^lib-rem-/ });
});

async function seedLibrary({
  libraryId,
  name = 'Sankalp Study Hub',
  status = 'Active',
  contactEmail = null,
  planId = 'advanced',
  subscription,
  owner = { name: 'Raviraj', email: 'raviraj@example.com', mobile: '9876543210', mobileVerified: true },
}) {
  await SoftwarePlan.findOneAndUpdate(
    { planId },
    { $setOnInsert: { planId, name: 'Advanced', priceMonthly: 499, priceYearly: 4999, active: true } },
    { upsert: true }
  );
  await Library.create({
    libraryId,
    name,
    status,
    contactEmail,
    planId,
    subscription,
  });
  if (owner) {
    await User.create({
      name: owner.name || 'Owner',
      ...(owner.email ? { email: owner.email } : {}),
      ...(owner.mobile ? { mobile: owner.mobile } : {}),
      emailVerified: Boolean(owner.email),
      mobileVerified: Boolean(owner.mobileVerified),
      role: 'client_admin',
      tenantId: libraryId,
      libraryId,
      status: 'Active',
    });
  }
}

test('defaults are enabled out of the box and Super Admin routes enforce superadmin auth + audit', async () => {
  const defaults = await getPlanExpiryReminderSettings();
  assert.equal(defaults.enabled, true);
  assert.deepEqual(defaults.channels, { email: true, whatsapp: true });
  assert.deepEqual(defaults.expiringSoonDays, [3, 1]);
  assert.equal(defaults.sendOnExpiryDay, true);
  assert.deepEqual(defaults.expiredFollowUpDays, []);
  assert.ok(defaults.expiringSoonTemplate.includes('{{renewUrl}}'));
  assert.ok(defaults.expiredTemplate.includes('{{renewUrl}}'));

  // Non-superadmin gets 403
  for (const [method, path] of [
    ['GET', '/api/admin/plan-expiry-reminders/settings'],
    ['PUT', '/api/admin/plan-expiry-reminders/settings'],
    ['GET', '/api/admin/plan-expiry-reminders/logs'],
  ]) {
    const denied = await call(method, path, {
      token: ctx.tokens.a,
      body: method === 'PUT' ? { enabled: false } : undefined,
    });
    assert.equal(denied.status, 403, `${method} ${path} should require superadmin`);
  }

  // Super Admin GET returns defaults + channel flags + renewUrl
  const getRes = await call('GET', '/api/admin/plan-expiry-reminders/settings', { token: ctx.tokens.sa });
  assert.equal(getRes.status, 200);
  assert.equal(getRes.body.settings.enabled, true);
  assert.deepEqual(getRes.body.settings.expiringSoonDays, [3, 1]);
  assert.ok(getRes.body.renewUrl.endsWith('/?open=renew'));
  assert.equal(typeof getRes.body.channels.emailConfigured, 'boolean');
  assert.equal(typeof getRes.body.channels.whatsappConfigured, 'boolean');

  // Super Admin PUT persists settings and writes audit log
  const putRes = await call('PUT', '/api/admin/plan-expiry-reminders/settings', {
    token: ctx.tokens.sa,
    body: {
      enabled: true,
      channels: { email: true, whatsapp: false },
      expiringSoonDays: [5, 2, 1],
      sendOnExpiryDay: true,
      expiredFollowUpDays: [3],
      expiringSoonSubject: 'Custom expiring in {{daysLeft}}d',
    },
  });
  assert.equal(putRes.status, 200, JSON.stringify(putRes.body));
  assert.equal(putRes.body.settings.channels.whatsapp, false);
  assert.deepEqual(putRes.body.settings.expiringSoonDays, [5, 2, 1]);
  assert.deepEqual(putRes.body.settings.expiredFollowUpDays, [3]);
  assert.equal(putRes.body.settings.expiringSoonSubject, 'Custom expiring in {{daysLeft}}d');

  const auditDoc = await AuditLog.findOne({ action: 'plan_expiry_reminders.update' }).sort({ at: -1 }).lean();
  assert.ok(auditDoc, 'update should be audited');

  // Invalid days return 400
  const badRes = await call('PUT', '/api/admin/plan-expiry-reminders/settings', {
    token: ctx.tokens.sa,
    body: { expiringSoonDays: [0, 99] },
  });
  assert.equal(badRes.status, 400);
});

test('sends expiring-soon at 3d and 1d before expiry, expired on day 0, and interpolates {{renewUrl}}', async () => {
  // Expiry: 2026-12-22 12:00 IST (06:30 UTC)
  const expiry = new Date('2026-12-22T06:30:00.000Z');
  await seedLibrary({
    libraryId: 'lib-rem-stages',
    name: 'Apex Library',
    subscription: { planId: 'advanced', status: 'active', currentPeriodEnd: expiry },
    owner: { name: 'Omdev', email: 'omdev@example.com', mobile: '9876543210', mobileVerified: true },
  });

  const emails = [];
  const whatsapps = [];
  const sendMailFn = async (m) => { emails.push(m); return true; };
  const sendWhatsappFn = async (m) => { whatsapps.push(m); return { sent: true, reason: null }; };
  const env = { APP_BASE_URL: 'https://app.mylibraryos.in' };

  // 4 days before -> nothing
  let r = await runPlanExpiryReminderJob({ now: new Date('2026-12-18T06:30:00.000Z'), sendMailFn, sendWhatsappFn, env });
  assert.equal(r.sent, 0);
  assert.equal(emails.length, 0);
  assert.equal(whatsapps.length, 0);

  // 3 days before -> expiring_3d on both channels with {{renewUrl}} interpolated
  r = await runPlanExpiryReminderJob({ now: new Date('2026-12-19T06:30:00.000Z'), sendMailFn, sendWhatsappFn, env });
  assert.equal(r.sent, 1);
  assert.equal(emails.length, 1);
  assert.equal(whatsapps.length, 1);
  assert.ok(emails[0].subject.includes('3 day(s)'));
  assert.ok(emails[0].text.includes('Apex Library'));
  assert.ok(emails[0].text.includes('https://app.mylibraryos.in/?open=renew'));
  assert.ok(whatsapps[0].text.includes('https://app.mylibraryos.in/?open=renew'));

  // 1 day before -> expiring_1d
  r = await runPlanExpiryReminderJob({ now: new Date('2026-12-21T06:30:00.000Z'), sendMailFn, sendWhatsappFn, env });
  assert.equal(r.sent, 1);
  assert.equal(emails.length, 2);
  assert.equal(whatsapps.length, 2);
  assert.ok(emails[1].subject.includes('1 day(s)'));

  // Expiry day (day 0) -> expired_0d
  r = await runPlanExpiryReminderJob({ now: new Date('2026-12-22T06:30:00.000Z'), sendMailFn, sendWhatsappFn, env });
  assert.equal(r.sent, 1);
  assert.equal(emails.length, 3);
  assert.equal(whatsapps.length, 3);
  assert.match(emails[2].subject, /expired/i);
  assert.ok(emails[2].text.includes('https://app.mylibraryos.in/?open=renew'));

  // Logs API returns all 3 logs
  const logsRes = await call('GET', '/api/admin/plan-expiry-reminders/logs?limit=10', { token: ctx.tokens.sa });
  assert.equal(logsRes.status, 200);
  assert.equal(logsRes.body.total, 3);
  assert.equal(logsRes.body.logs.length, 3);
});

test('dual-channel delivery handles both, email-only, and mobile-only owners', async () => {
  const expiry = new Date('2026-12-22T06:30:00.000Z');
  const now = new Date('2026-12-19T06:30:00.000Z'); // 3 days before

  await seedLibrary({
    libraryId: 'lib-rem-both',
    name: 'Both Channel Lib',
    subscription: { planId: 'advanced', status: 'active', currentPeriodEnd: expiry },
    owner: { name: 'Both', email: 'both@example.com', mobile: '9111111111', mobileVerified: true },
  });
  await seedLibrary({
    libraryId: 'lib-rem-email',
    name: 'Email Only Lib',
    subscription: { planId: 'advanced', status: 'active', currentPeriodEnd: expiry },
    owner: { name: 'EmailOnly', email: 'only@example.com', mobile: null, mobileVerified: false },
  });
  await seedLibrary({
    libraryId: 'lib-rem-mobile',
    name: 'Mobile Only Lib',
    subscription: { planId: 'advanced', status: 'active', currentPeriodEnd: expiry },
    owner: { name: 'MobileOnly', email: null, mobile: '9222222222', mobileVerified: false },
  });

  const emails = [];
  const whatsapps = [];
  const r = await runPlanExpiryReminderJob({
    now,
    sendMailFn: async (m) => { emails.push(m); return true; },
    sendWhatsappFn: async (m) => { whatsapps.push(m); return { sent: true, reason: null }; },
  });

  assert.equal(r.processed, 3);
  assert.equal(r.sent, 3);
  assert.deepEqual(emails.map(e => e.to).sort(), ['both@example.com', 'only@example.com']);
  assert.deepEqual(whatsapps.map(w => w.to).sort(), ['9111111111', '9222222222']);
});

test('deduplication prevents duplicate sends when sweep runs multiple times on same day', async () => {
  const expiry = new Date('2026-12-22T06:30:00.000Z');
  const now = new Date('2026-12-19T06:30:00.000Z');
  await seedLibrary({
    libraryId: 'lib-rem-dedupe',
    subscription: { planId: 'advanced', status: 'active', currentPeriodEnd: expiry },
  });

  let emailCount = 0;
  let waCount = 0;
  const opts = {
    now,
    sendMailFn: async () => { emailCount++; return true; },
    sendWhatsappFn: async () => { waCount++; return { sent: true, reason: null }; },
  };

  await runPlanExpiryReminderJob(opts);
  await runPlanExpiryReminderJob(opts);
  assert.equal(emailCount, 1);
  assert.equal(waCount, 1);
});

test('stop on renewal: renewing moves currentPeriodEnd forward and immediately stops old-period reminders', async () => {
  const oldExpiry = new Date('2026-12-22T06:30:00.000Z');
  await seedLibrary({
    libraryId: 'lib-rem-renew',
    name: 'Renewed Library',
    subscription: { planId: 'advanced', status: 'active', currentPeriodEnd: oldExpiry },
  });

  const sentStages = [];
  const sendMailFn = async (m) => { sentStages.push(m.subject); return true; };
  const sendWhatsappFn = async () => ({ sent: true, reason: null });

  // Day -3 fires
  await runPlanExpiryReminderJob({ now: new Date('2026-12-19T06:30:00.000Z'), sendMailFn, sendWhatsappFn });
  assert.equal(sentStages.length, 1);

  // Library renews! New expiry is 2027-01-21
  const newExpiry = new Date('2027-01-21T06:30:00.000Z');
  await Library.updateOne(
    { libraryId: 'lib-rem-renew' },
    { $set: { 'subscription.status': 'active', 'subscription.currentPeriodEnd': newExpiry } }
  );

  // Old day -1 and old day 0 MUST NOT fire!
  await runPlanExpiryReminderJob({ now: new Date('2026-12-21T06:30:00.000Z'), sendMailFn, sendWhatsappFn });
  await runPlanExpiryReminderJob({ now: new Date('2026-12-22T06:30:00.000Z'), sendMailFn, sendWhatsappFn });
  assert.equal(sentStages.length, 1, 'no reminders should fire after renewal for old period');

  // New period day -3 (2027-01-18) resumes cleanly
  await runPlanExpiryReminderJob({ now: new Date('2027-01-18T06:30:00.000Z'), sendMailFn, sendWhatsappFn });
  assert.equal(sentStages.length, 2, 'reminders should resume for the new billing period');
});

test('respects Super Admin disabling reminders, single-channel toggle, custom templates, and follow-up days', async () => {
  const expiry = new Date('2026-12-20T06:30:00.000Z');
  await seedLibrary({
    libraryId: 'lib-rem-custom',
    name: 'Custom Lib',
    subscription: { planId: 'advanced', status: 'expired', currentPeriodEnd: expiry },
  });

  // Disable globally
  await call('PUT', '/api/admin/plan-expiry-reminders/settings', {
    token: ctx.tokens.sa,
    body: { enabled: false },
  });
  let emailCount = 0;
  let waCount = 0;
  const rDisabled = await runPlanExpiryReminderJob({
    now: new Date('2026-12-20T06:30:00.000Z'),
    sendMailFn: async () => { emailCount++; return true; },
    sendWhatsappFn: async () => { waCount++; return { sent: true, reason: null }; },
  });
  assert.equal(rDisabled.skipped, true);
  assert.equal(emailCount, 0);
  assert.equal(waCount, 0);

  // Enable WhatsApp only + follow-up day +3 + custom template
  await call('PUT', '/api/admin/plan-expiry-reminders/settings', {
    token: ctx.tokens.sa,
    body: {
      enabled: true,
      channels: { email: false, whatsapp: true },
      expiredFollowUpDays: [3],
      expiredTemplate: 'Custom follow-up for {{libraryName}} -> {{renewUrl}}',
    },
  });

  const waMessages = [];
  const rFollow = await runPlanExpiryReminderJob({
    now: new Date('2026-12-23T06:30:00.000Z'), // +3 days after expiry
    sendMailFn: async () => { emailCount++; return true; },
    sendWhatsappFn: async (m) => { waMessages.push(m); return { sent: true, reason: null }; },
  });
  assert.equal(rFollow.sent, 1);
  assert.equal(emailCount, 0, 'email channel disabled');
  assert.equal(waMessages.length, 1);
  assert.ok(waMessages[0].text.startsWith('Custom follow-up for Custom Lib -> '));
  assert.ok(waMessages[0].text.endsWith('/?open=renew'));
});

test('resilience: email failure does not block WhatsApp delivery or crash the sweep', async () => {
  const expiry = new Date('2026-12-22T06:30:00.000Z');
  await seedLibrary({
    libraryId: 'lib-rem-resilience',
    subscription: { planId: 'advanced', status: 'active', currentPeriodEnd: expiry },
  });

  const waSent = [];
  const r = await runPlanExpiryReminderJob({
    now: new Date('2026-12-19T06:30:00.000Z'),
    sendMailFn: async () => { throw new Error('SMTP connection refused'); },
    sendWhatsappFn: async (m) => { waSent.push(m); return { sent: true, reason: null }; },
  });

  assert.equal(r.sent, 1);
  assert.equal(waSent.length, 1);

  const log = await PlanExpiryReminderLog.findOne({ libraryId: 'lib-rem-resilience' }).lean();
  assert.ok(log);
  assert.equal(log.channels.email.status, 'failed');
  assert.match(log.channels.email.reason, /SMTP connection refused/);
  assert.equal(log.channels.whatsapp.status, 'sent');
});

test('buildRenewUrl and renderPlanReminderTemplate interpolate {{renewUrl}} cleanly', () => {
  assert.equal(buildRenewUrl({ APP_BASE_URL: 'https://app.mylibraryos.in/' }), 'https://app.mylibraryos.in/?open=renew');
  assert.equal(buildRenewUrl({}), 'https://app.mylibraryos.in/?open=renew');
  const rendered = renderPlanReminderTemplate(DEFAULT_PLAN_EXPIRY_REMINDER_SETTINGS.expiringSoonTemplate, {
    ownerName: 'Jaydipsinh',
    libraryName: 'Sankalp Library',
    planName: 'Advanced',
    expiryDate: '22 Dec 2026',
    daysLeft: 3,
    renewUrl: 'https://app.mylibraryos.in/?open=renew',
  });
  assert.ok(rendered.includes('Jaydipsinh'));
  assert.ok(rendered.includes('Sankalp Library'));
  assert.ok(rendered.includes('Renew now: https://app.mylibraryos.in/?open=renew'));
});
