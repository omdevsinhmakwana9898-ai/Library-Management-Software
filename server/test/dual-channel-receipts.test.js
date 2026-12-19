// Dual-channel plan receipts + registration confirmation. All transports mocked; no live SMTP/WhatsApp.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, call, ctx } from './helpers.js';
import { Library, User } from '../src/models.js';
import { SoftwareInvoice } from '../src/payments/invoices.js';
import { deliverSoftwareReceipt } from '../src/payments/settlement.js';
import {
  sendSystemWhatsapp, sendSystemWhatsappDocument,
  setSystemEvolutionClient, systemWhatsappConfigured,
} from '../src/systemWhatsapp.js';
import { setSmsProvider } from '../src/messaging.js';
import { outbox, setMailTransportFactory, resetMailTransport } from '../src/mailer.js';
import {
  RegistrationConfirmation, createRegistrationConfirmation, deliverRegistrationConfirmation,
} from '../src/registration.js';
import { textToPdf } from '../src/pdf.js';
import { SYSTEM_INSTANCE } from '../src/evolution.js';

const mediaSent = [];
const textSent = [];
let failMedia = false;
let failText = false;
let omitMedia = false;

function fakeEvolution() {
  const client = {
    findInstance: async () => ({ name: SYSTEM_INSTANCE, connectionStatus: 'open' }),
    connectionState: async () => ({ instance: { state: 'open' } }),
    sendText: async (name, number, text) => {
      assert.equal(name, SYSTEM_INSTANCE);
      if (failText) throw new Error('text_provider_down');
      textSent.push({ name, number, text });
      return { key: { id: 't1' } };
    },
  };
  if (!omitMedia) {
    client.sendMedia = async (name, payload) => {
      assert.equal(name, SYSTEM_INSTANCE);
      if (failMedia) throw new Error('media_provider_down');
      mediaSent.push({ name, payload });
      return { key: { id: 'm1' } };
    };
  }
  return client;
}

async function paidInvoice(invoiceId, tenantId = 'lib-a') {
  return SoftwareInvoice.create({
    invoiceId,
    tenantId,
    kind: 'subscription',
    planId: 'basic',
    interval: 'month',
    amount: 500,
    totalMinor: 50000,
    baseMinor: 50000,
    walletMinor: 0,
    gatewayMinor: 50000,
    currency: 'INR',
    status: 'paid',
    receiptNo: `RCPT-${invoiceId}`,
    paidAt: new Date(),
    provider: 'fake',
    providerRef: `pay_${invoiceId}`,
  });
}

before(async () => {
  await setup('dual-channel-receipts');
  for (const p of [{ name: 'Basic', priceMonthly: 500 }]) {
    assert.equal((await call('POST', '/api/admin/plans', { token: ctx.tokens.sa, body: p })).status, 201);
  }
});
after(async () => {
  setSystemEvolutionClient(null);
  setSmsProvider(null);
  setMailTransportFactory(null);
  resetMailTransport();
  await teardown();
});
beforeEach(async () => {
  mediaSent.length = 0;
  textSent.length = 0;
  failMedia = false;
  failText = false;
  omitMedia = false;
  setSystemEvolutionClient(null);
  setSmsProvider(null);
  setMailTransportFactory(null);
  resetMailTransport();
  outbox.length = 0;
  await SoftwareInvoice.deleteMany({});
  await RegistrationConfirmation.deleteMany({});
  // Reset owners to email-only defaults used by helpers.
  await User.updateOne(
    { tenantId: 'lib-a', role: 'client_admin' },
    { $set: { email: 'admin-a@test.local', emailVerified: true, mobileVerified: false }, $unset: { mobile: 1 } },
  );
  await User.updateOne(
    { tenantId: 'lib-b', role: 'client_admin' },
    { $set: { email: 'admin-b@test.local', emailVerified: true, mobileVerified: false }, $unset: { mobile: 1 } },
  );
});

test('sendSystemWhatsappDocument sends PDF via sendMedia with expected payload', async () => {
  setSystemEvolutionClient(fakeEvolution());
  const pdf = textToPdf('Receipt body');
  const r = await sendSystemWhatsappDocument({
    to: '9876500001',
    text: 'Caption here',
    pdf,
    fileName: 'receipt-RCPT-1.pdf',
  });
  assert.equal(r.sent, true);
  assert.equal(r.document, true);
  assert.equal(r.reason, null);
  assert.equal(mediaSent.length, 1);
  const p = mediaSent[0].payload;
  assert.equal(p.number, '919876500001');
  assert.equal(p.mediatype, 'document');
  assert.equal(p.mimetype, 'application/pdf');
  assert.equal(p.fileName, 'receipt-RCPT-1.pdf');
  assert.equal(p.caption, 'Caption here');
  const decoded = Buffer.from(p.media, 'base64');
  assert.ok(decoded.toString('latin1').startsWith('%PDF'));
  assert.equal(textSent.length, 0);
});

test('sendSystemWhatsappDocument falls back to sendText when sendMedia throws', async () => {
  failMedia = true;
  setSystemEvolutionClient(fakeEvolution());
  const r = await sendSystemWhatsappDocument({
    to: '9876500001',
    text: 'Fallback text',
    pdf: textToPdf('x'),
    fileName: 'r.pdf',
  });
  assert.equal(r.sent, true);
  assert.equal(r.document, false);
  assert.equal(r.reason, 'document_failed_text_sent');
  assert.equal(textSent.length, 1);
  assert.equal(textSent[0].text, 'Fallback text');
});

test('sendSystemWhatsappDocument falls back to sendText when sendMedia is missing', async () => {
  omitMedia = true;
  setSystemEvolutionClient(fakeEvolution());
  const r = await sendSystemWhatsappDocument({
    to: '9876500001',
    text: 'Text only',
    pdf: textToPdf('x'),
    fileName: 'r.pdf',
  });
  assert.equal(r.sent, true);
  assert.equal(r.document, false);
  assert.equal(r.reason, null);
  assert.equal(mediaSent.length, 0);
  assert.equal(textSent.length, 1);
});

test('sendSystemWhatsapp remains backward compatible', async () => {
  setSystemEvolutionClient(fakeEvolution());
  const ok = await sendSystemWhatsapp({ to: '9876500001', text: 'Hello' });
  assert.equal(ok.sent, true);
  assert.equal(ok.document, undefined);
  assert.equal(textSent.at(-1).text, 'Hello');
  const bad = await sendSystemWhatsapp({ to: '12', text: 'Hello' });
  assert.equal(bad.sent, false);
  assert.equal(bad.reason, 'invalid_number');
});

test('deliverSoftwareReceipt: email only', async () => {
  await paidInvoice('inv_email_only');
  const r = await deliverSoftwareReceipt('inv_email_only');
  assert.equal(r.already, undefined);
  assert.equal(r.status, 'logged');
  assert.equal(r.delivery.channel, 'email');
  assert.equal(r.delivery.reason, 'email_transport_not_configured');
  assert.ok(r.delivery.channels?.email);
  assert.equal(r.delivery.channels.email.status, 'logged');
  assert.equal(r.delivery.channels.whatsapp, undefined);
  assert.ok(outbox.some((m) => m.to === 'admin-a@test.local'));
});

test('deliverSoftwareReceipt: mobile/WhatsApp only with PDF via sendMedia', async () => {
  setSystemEvolutionClient(fakeEvolution());
  assert.equal(systemWhatsappConfigured(), true);
  await User.updateOne(
    { tenantId: 'lib-a', role: 'client_admin' },
    { $set: { mobile: '9876501111', mobileVerified: true }, $unset: { email: 1 } },
  );
  await paidInvoice('inv_wa_only');
  const r = await deliverSoftwareReceipt('inv_wa_only');
  assert.equal(r.status, 'sent', JSON.stringify(r));
  assert.equal(r.delivery.channel, 'mobile');
  assert.equal(r.delivery.channels.whatsapp.status, 'sent');
  assert.equal(r.delivery.channels.whatsapp.attachment, true);
  assert.equal(r.delivery.channels.email, undefined);
  assert.equal(mediaSent.length, 1);
  assert.equal(mediaSent[0].payload.fileName, 'receipt-RCPT-inv_wa_only.pdf');
  assert.ok(Buffer.from(mediaSent[0].payload.media, 'base64').toString('latin1').startsWith('%PDF'));
});

test('deliverSoftwareReceipt: both email and mobile; channel both; channels recorded', async () => {
  setSystemEvolutionClient(fakeEvolution());
  const prevEnv = process.env.NODE_ENV;
  const prevHost = process.env.SMTP_HOST;
  process.env.NODE_ENV = 'production';
  process.env.SMTP_HOST = '127.0.0.1';
  const mails = [];
  setMailTransportFactory(() => ({
    sendMail: async (opts) => { mails.push(opts); return { messageId: '1' }; },
    close: () => {},
  }));
  try {
    await User.updateOne(
      { tenantId: 'lib-a', role: 'client_admin' },
      { $set: { email: 'admin-a@test.local', emailVerified: true, mobile: '9876502222', mobileVerified: true } },
    );
    await paidInvoice('inv_both');
    const r = await deliverSoftwareReceipt('inv_both');
    assert.equal(r.status, 'sent', JSON.stringify(r));
    assert.equal(r.delivery.channel, 'both');
    assert.equal(r.delivery.reason, null);
    assert.equal(r.delivery.channels.email.status, 'sent');
    assert.equal(r.delivery.channels.whatsapp.status, 'sent');
    assert.equal(r.delivery.channels.whatsapp.attachment, true);
    assert.equal(mails.length, 1);
    assert.equal(mails[0].attachments?.[0]?.filename, 'receipt-RCPT-inv_both.pdf');
    assert.equal(mediaSent.length, 1);
    assert.match(r.delivery.history.at(-1).target, /@/);
    assert.match(r.delivery.history.at(-1).target, /\d/);
  } finally {
    process.env.NODE_ENV = prevEnv;
    if (prevHost == null) delete process.env.SMTP_HOST; else process.env.SMTP_HOST = prevHost;
    setMailTransportFactory(null);
    resetMailTransport();
  }
});

test('deliverSoftwareReceipt: WhatsApp total failure still attempts email; email throw while WhatsApp succeeds', async () => {
  failMedia = true;
  failText = true;
  setSystemEvolutionClient(fakeEvolution());
  await User.updateOne(
    { tenantId: 'lib-a', role: 'client_admin' },
    { $set: { email: 'admin-a@test.local', emailVerified: true, mobile: '9876503333', mobileVerified: true } },
  );
  await paidInvoice('inv_wa_fail_email_ok');
  const r1 = await deliverSoftwareReceipt('inv_wa_fail_email_ok');
  assert.ok(outbox.some((m) => /payment receipt/i.test(m.subject)));
  assert.equal(r1.delivery.channels.whatsapp.status, 'logged');
  assert.equal(r1.delivery.channels.email.status, 'logged');
  assert.equal(r1.delivery.channel, 'both');

  // Email throws; WhatsApp succeeds.
  failMedia = false;
  failText = false;
  mediaSent.length = 0;
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  process.env.SMTP_HOST = '127.0.0.1';
  setMailTransportFactory(() => ({
    sendMail: async () => { throw new Error('smtp_boom'); },
    close: () => {},
  }));
  try {
    await paidInvoice('inv_email_fail_wa_ok');
    const r2 = await deliverSoftwareReceipt('inv_email_fail_wa_ok');
    assert.equal(r2.status, 'sent', JSON.stringify(r2));
    assert.equal(r2.delivery.channels.email.status, 'failed');
    assert.equal(r2.delivery.channels.whatsapp.status, 'sent');
    assert.match(String(r2.delivery.reason), /email:/);
    assert.equal(mediaSent.length, 1);
  } finally {
    process.env.NODE_ENV = prevEnv;
    delete process.env.SMTP_HOST;
    setMailTransportFactory(null);
    resetMailTransport();
  }
});

test('deliverSoftwareReceipt: idempotency and force resend', async () => {
  setSystemEvolutionClient(fakeEvolution());
  await User.updateOne(
    { tenantId: 'lib-a', role: 'client_admin' },
    { $set: { mobile: '9876504444', mobileVerified: true }, $unset: { email: 1 } },
  );
  await paidInvoice('inv_idem');
  const first = await deliverSoftwareReceipt('inv_idem');
  assert.equal(first.status, 'sent');
  assert.equal(mediaSent.length, 1);
  const second = await deliverSoftwareReceipt('inv_idem');
  assert.equal(second.already, true);
  assert.equal(mediaSent.length, 1, 'no new send on idempotent call');
  const forced = await deliverSoftwareReceipt('inv_idem', { force: true, trigger: 'owner_resend' });
  assert.equal(forced.already, undefined);
  assert.equal(forced.status, 'sent');
  assert.equal(mediaSent.length, 2);
  const inv = await SoftwareInvoice.findOne({ invoiceId: 'inv_idem' }).lean();
  assert.equal(inv.receiptDelivery.attempts, 2);
  assert.equal(inv.receiptDelivery.history.at(-1).trigger, 'owner_resend');
});

test('deliverSoftwareReceipt: unverified optional mobile on email owner is not used', async () => {
  setSystemEvolutionClient(fakeEvolution());
  await User.updateOne(
    { tenantId: 'lib-a', role: 'client_admin' },
    {
      $set: {
        email: 'admin-a@test.local',
        emailVerified: true,
        mobile: '9876505555',
        mobileVerified: false,
      },
    },
  );
  await paidInvoice('inv_unverified_mobile');
  const r = await deliverSoftwareReceipt('inv_unverified_mobile');
  assert.equal(r.delivery.channel, 'email');
  assert.equal(r.delivery.channels?.whatsapp, undefined);
  assert.equal(mediaSent.length, 0);
  assert.equal(textSent.length, 0);
});

test('registration confirmation: email only, mobile only, both', async () => {
  setSmsProvider({
    name: 'test-sms',
    send: async ({ to, text }) => ({ ok: true, to, text }),
  });

  const emailOwner = await User.findOne({ tenantId: 'lib-a', role: 'client_admin' });
  const libA = await Library.findOne({ libraryId: 'lib-a' });
  let emailDoc = await createRegistrationConfirmation({
    library: libA,
    user: emailOwner,
    plan: { planId: 'basic', name: 'Basic' },
    subscription: { status: 'active', price: 0, interval: 'month', planId: 'basic' },
    via: 'email',
  });
  emailDoc = await deliverRegistrationConfirmation(emailDoc._id);
  assert.equal(emailDoc.channel, 'email');
  assert.equal(emailDoc.delivery.status, 'logged');
  assert.ok(emailDoc.delivery.channels?.email);
  assert.equal(emailDoc.delivery.channels.whatsapp, undefined);
  assert.equal(emailDoc.delivery.history.length, 1);
  assert.equal(emailDoc.delivery.history[0].channel, 'email');

  const mobileOwner = await User.create({
    name: 'Mobile Only',
    mobile: '9876506666',
    mobileVerified: true,
    emailVerified: false,
    role: 'client_admin',
    tenantId: 'lib-mobile-reg',
    libraryId: 'lib-mobile-reg',
    passwordHash: 'x',
  });
  await Library.create({ libraryId: 'lib-mobile-reg', name: 'Mobile Reg Lib', phone: '9876506666' });
  let mobileDoc = await createRegistrationConfirmation({
    library: { libraryId: 'lib-mobile-reg', name: 'Mobile Reg Lib', phone: '9876506666' },
    user: mobileOwner,
    plan: { planId: 'basic', name: 'Basic' },
    subscription: { status: 'active', price: 0, interval: 'month', planId: 'basic' },
    via: 'mobile',
  });
  mobileDoc = await deliverRegistrationConfirmation(mobileDoc._id);
  assert.equal(mobileDoc.channel, 'mobile');
  assert.equal(mobileDoc.delivery.status, 'sent');
  assert.ok(mobileDoc.delivery.channels?.whatsapp);
  assert.equal(mobileDoc.delivery.channels.email, undefined);
  assert.equal(mobileDoc.delivery.history.at(-1).channel, 'mobile');

  await User.updateOne(
    { _id: emailOwner._id },
    { $set: { mobile: '9876507777', mobileVerified: true, emailVerified: true } },
  );
  await RegistrationConfirmation.deleteOne({ tenantId: 'lib-a' });
  let bothDoc = await createRegistrationConfirmation({
    library: libA,
    user: await User.findById(emailOwner._id),
    plan: { planId: 'basic', name: 'Basic' },
    subscription: { status: 'active', price: 0, interval: 'month', planId: 'basic' },
    via: 'email',
  });
  bothDoc = await deliverRegistrationConfirmation(bothDoc._id);
  assert.equal(bothDoc.channel, 'both');
  assert.ok(bothDoc.delivery.channels?.email);
  assert.ok(bothDoc.delivery.channels?.whatsapp);
  assert.equal(bothDoc.delivery.channels.whatsapp.status, 'sent');
  assert.equal(bothDoc.delivery.history.length, 2);
  assert.equal(bothDoc.delivery.attempts, 1);
});
