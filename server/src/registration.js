// Issue #15: persistent, unique registration confirmation. It is not a payment receipt.
import crypto from 'crypto';
import mongoose from 'mongoose';
import { sendMail } from './mailer.js';
import { sendMobileMessage } from './messaging.js';
import { textToPdf } from './pdf.js';
import { User } from './models.js';

const schema = new mongoose.Schema({
  confirmationNumber: { type: String, required: true, unique: true, index: true },
  tenantId: { type: String, required: true, unique: true, index: true },
  ownerUserId: { type: String, index: true },
  libraryId: String,
  libraryName: String,
  ownerName: String,
  email: String,
  mobile: String,
  planId: String,
  planName: String,
  interval: String,
  subscriptionStatus: String,
  paymentStatus: { type: String, enum: ['trial', 'paid', 'unpaid', 'free'], default: 'unpaid' },
  isPaymentReceipt: { type: Boolean, default: false },
  trialEndsAt: Date,
  registeredAt: { type: Date, default: Date.now },
  supportContact: String,
  channel: { type: String, enum: ['email', 'mobile', 'both'], default: 'email' },
  delivery: {
    status: { type: String, enum: ['pending', 'sent', 'logged', 'failed'], default: 'pending' },
    attempts: { type: Number, default: 0 },
    lastAttemptAt: Date,
    sentAt: Date,
    reason: String,
    channels: { type: mongoose.Schema.Types.Mixed, default: undefined },
    history: { type: [{ at: Date, channel: String, target: String, status: String, reason: String }], default: [] },
  },
}, { timestamps: true });
export const RegistrationConfirmation = mongoose.models.RegistrationConfirmation
  || mongoose.model('RegistrationConfirmation', schema);

/** Address shown to owners. SMTP_FROM is the sending mailbox and is not used here. */
export const supportContact = () => String(process.env.SUPPORT_EMAIL || '').trim() || 'mylibraryosadmin@gmail.com';

const newNumber = () => `REG-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

const maskTarget = (t) => (t ? String(t).replace(/^(.{2}).*(@.*)$/, '$1***$2').replace(/^(\d{2}).*(\d{4})$/, '$1****$2') : null);

/** Same trust rules as software receipts: unverified optional mobile on email owners is ignored. */
function resolveOwnerDeliveryContacts(owner, fallback = {}) {
  const email = owner?.email || fallback.email || null;
  let mobile = null;
  if (owner?.mobile) {
    const trusted = owner.mobileVerified === true || !owner.email || owner.emailVerified === false;
    if (trusted) mobile = owner.mobile;
  } else if (!owner && fallback.mobile) {
    // Only when the owner account cannot be loaded; a library phone is not an owner contact.
    mobile = fallback.mobile;
  }
  return { email: email || null, mobile: mobile || null };
}

export function paymentLabel(subscription) {
  const status = subscription?.status;
  if (status === 'trialing') return 'trial';
  if (status === 'active' && Number(subscription?.price || 0) === 0) return 'free';
  if (status === 'active') return 'paid';
  return 'unpaid';
}

export async function createRegistrationConfirmation({ library, user, plan, subscription, via = 'email' }) {
  const channel = via === 'mobile' ? 'mobile' : 'email';
  const detail = {
    confirmationNumber: newNumber(),
    tenantId: library.libraryId,
    ownerUserId: user?._id ? String(user._id) : undefined,
    libraryId: library.libraryId,
    libraryName: library.name,
    ownerName: user?.name || '',
    email: user?.email || library.contactEmail || '',
    mobile: user?.mobile || library.phone || '',
    planId: plan?.planId || subscription?.planId || null,
    planName: plan?.name || null,
    interval: subscription?.interval || 'month',
    subscriptionStatus: subscription?.status || null,
    paymentStatus: paymentLabel(subscription),
    isPaymentReceipt: false,
    trialEndsAt: subscription?.trialEndsAt || null,
    registeredAt: new Date(),
    supportContact: supportContact(),
    channel,
    delivery: { status: 'pending', attempts: 0 },
  };
  const doc = await RegistrationConfirmation.findOneAndUpdate(
    { tenantId: library.libraryId },
    { $setOnInsert: detail },
    { upsert: true, new: true, lean: false },
  );
  return doc;
}

export function registrationConfirmationPdf(doc, library) {
  return textToPdf(registrationConfirmationText(doc, library));
}

export function registrationConfirmationText(doc, library) {
  const d = doc?.toObject ? doc.toObject() : doc;
  const pay = d.paymentStatus === 'trial' ? 'Free trial — no payment has been received'
    : d.paymentStatus === 'paid' ? 'Paid — see Billing History for the payment receipt'
    : d.paymentStatus === 'free' ? 'Free plan — no payment is due'
    : 'Unpaid — this is not a payment receipt';
  return [
    'MY LIBRARY OS — REGISTRATION CONFIRMATION',
    `Confirmation number: ${d.confirmationNumber}`,
    `Library: ${d.libraryName || library?.name || ''} (Library ID: ${d.libraryId || d.tenantId})`,
    `Owner: ${d.ownerName || ''}`,
    d.email ? `Email: ${d.email}` : null,
    d.mobile ? `Mobile: ${d.mobile}` : null,
    `Registered: ${new Date(d.registeredAt || d.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`,
    `Plan: ${d.planName || d.planId || 'None'}${d.interval ? ` (${d.interval})` : ''}`,
    `Subscription status: ${d.subscriptionStatus || 'not started'}`,
    d.trialEndsAt ? `Trial ends: ${new Date(d.trialEndsAt).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}` : null,
    `Account status: ${pay}`,
    '',
    'This confirmation proves account creation only. It is NOT proof of plan payment.',
    `Support: ${d.supportContact || supportContact()}`,
  ].filter(Boolean).join('\n');
}

/** Sends through verified channel(s); failures are recorded and can be retried. Never throws. */
export async function deliverRegistrationConfirmation(docId) {
  const doc = await RegistrationConfirmation.findById(docId);
  if (!doc) return null;
  const text = registrationConfirmationText(doc);
  doc.delivery.attempts = Number(doc.delivery.attempts || 0) + 1;
  doc.delivery.lastAttemptAt = new Date();
  if (!Array.isArray(doc.delivery.history)) doc.delivery.history = [];

  let owner = null;
  try {
    if (doc.ownerUserId) owner = await User.findById(doc.ownerUserId).lean();
    if (!owner) owner = await User.findOne({ tenantId: doc.tenantId, role: 'client_admin' }).lean();
  } catch {
    owner = null;
  }

  const contacts = resolveOwnerDeliveryContacts(owner, { email: doc.email, mobile: doc.mobile });
  let email = contacts.email;
  let mobile = contacts.mobile;
  // Legacy mobile signup docs: treat stored mobile as available for that channel.
  if (doc.channel === 'mobile' && doc.mobile) mobile = doc.mobile;
  if (!email && doc.email && doc.channel === 'email') email = doc.email;

  const tryEmail = Boolean(email);
  const tryMobile = Boolean(mobile);
  const channels = {};

  if (tryMobile) {
    let result;
    try {
      if (!mobile) {
        result = { sent: false, logged: true, reason: 'no_verified_mobile' };
      } else {
        result = await sendMobileMessage({ to: mobile, text });
      }
    } catch (e) {
      result = { sent: false, logged: false, reason: String(e?.message || 'transport_error').slice(0, 200) };
    }
    const status = result.sent ? 'sent' : (result.logged ? 'logged' : 'failed');
    channels.whatsapp = { status, reason: result.reason || null, target: maskTarget(mobile) };
    doc.delivery.history.push({
      at: new Date(),
      channel: 'mobile',
      target: maskTarget(mobile),
      status,
      reason: result.reason || null,
    });
  }

  if (tryEmail) {
    let result;
    try {
      if (!email) {
        result = { sent: false, logged: true, reason: 'no_verified_email' };
      } else {
        const sent = await sendMail({ to: email, subject: `My Library OS registration confirmed — ${doc.confirmationNumber}`, text });
        result = sent ? { sent: true } : { sent: false, logged: true, reason: 'email_transport_not_configured' };
      }
    } catch (e) {
      result = { sent: false, logged: false, reason: String(e?.message || 'transport_error').slice(0, 200) };
    }
    const status = result.sent ? 'sent' : (result.logged ? 'logged' : 'failed');
    channels.email = { status, reason: result.reason || null, target: maskTarget(email) };
    doc.delivery.history.push({
      at: new Date(),
      channel: 'email',
      target: maskTarget(email),
      status,
      reason: result.reason || null,
    });
  }

  if (!tryEmail && !tryMobile) {
    const reason = doc.channel === 'mobile' ? 'no_verified_mobile' : 'no_verified_email';
    const status = 'logged';
    doc.delivery.status = status;
    doc.delivery.reason = reason;
    doc.delivery.history.push({
      at: new Date(),
      channel: doc.channel,
      target: null,
      status,
      reason,
    });
    await doc.save();
    return doc;
  }

  const list = Object.values(channels);
  const anySent = list.some((c) => c.status === 'sent');
  const anyFailed = list.some((c) => c.status === 'failed');
  const status = anySent ? 'sent' : anyFailed ? 'failed' : 'logged';
  const allSent = list.every((c) => c.status === 'sent');
  let reason = null;
  if (!allSent) {
    if (list.length === 1) reason = list[0].reason || null;
    else {
      reason = Object.entries(channels)
        .filter(([, c]) => c.status !== 'sent')
        .map(([key, c]) => `${key === 'whatsapp' ? 'whatsapp' : key}: ${c.reason || c.status}`)
        .join('; ') || null;
    }
  }

  if (tryEmail && tryMobile) doc.channel = 'both';
  doc.delivery.status = status;
  doc.delivery.sentAt = anySent ? new Date() : doc.delivery.sentAt;
  doc.delivery.reason = reason || undefined;
  doc.delivery.channels = channels;
  await doc.save();
  return doc;
}
