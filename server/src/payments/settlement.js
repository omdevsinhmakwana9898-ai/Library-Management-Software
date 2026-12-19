// Issue #19: one idempotent settlement path for full-wallet, split and gateway payments.
import crypto from 'crypto';
import { Library, User } from '../models.js';
import { SoftwareInvoice, newReceiptNo } from './invoices.js';
import { WalletTopup, WalletHold, ReferralCampaign, Referral, Offer, OfferRedemption } from '../commerce.js';
import { captureWalletHold, releaseWalletHold, creditWallet } from '../wallet.js';
import { addInterval } from '../billing.js';
import { SoftwarePlan } from '../plans.js';
import { sendMail } from '../mailer.js';
import { sendMobileMessage, smsConfigured } from '../messaging.js';
import { sendSystemWhatsappDocument, systemWhatsappConfigured } from '../systemWhatsapp.js';
import { buildSoftwareReceiptPdf } from '../pdf.js';
import { applyOfferOnSettlement, releaseOfferReservation } from './offers.js';

const rid = (p) => `${p}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
const asMoney = (v) => Math.round(Number(v));

// Process crash can leave status=settling forever. After this age a verified retry may reclaim.
// Capture/credit/entitlement steps remain idempotent so reclaim is safe.
const STALE_SETTLING_MS = Number(process.env.SETTLEMENT_STALE_MS || 60_000);
export function settlementStaleAfterMs() { return STALE_SETTLING_MS; }

async function qualifyReferral({ invoice, now }) {
  if (!invoice || invoice.kind === 'topup') return null;
  if (!(invoice.totalMinor > 0)) return null;
  const ref = await Referral.findOne({ referredTenantId: invoice.tenantId, status: 'pending' });
  if (!ref) return null;
  if (ref.referrerTenantId === invoice.tenantId) {
    ref.status = 'rejected'; ref.reason = 'Self-referral is not allowed'; await ref.save();
    return ref;
  }
  const campaign = ref.campaignId
    ? await ReferralCampaign.findOne({ campaignId: ref.campaignId, active: true })
    : await ReferralCampaign.findOne({ active: true }).sort({ createdAt: -1 });
  if (campaign) {
    if (campaign.endsAt && campaign.endsAt < now) return null;
    if (campaign.startsAt && campaign.startsAt > now) return null;
    if (invoice.changeType === 'trial' && !campaign.allowTrials) return null;
    const fullyDiscounted = Number(invoice.gatewayMinor || 0) === 0 && Number(invoice.walletMinor || 0) === 0;
    if (fullyDiscounted && Number(invoice.discountMinor || 0) >= Number(invoice.baseMinor || 0) && !campaign.allow100PercentPromo) {
      ref.status = 'rejected'; ref.reason = '100% promo does not qualify by default'; await ref.save();
      return ref;
    }
    if (Array.isArray(campaign.planIds) && campaign.planIds.length && !campaign.planIds.includes(invoice.planId)) {
      ref.status = 'rejected'; ref.reason = 'Plan not eligible for this campaign'; await ref.save();
      return ref;
    }
    if (campaign.maxRewards) {
      const credited = await Referral.countDocuments({ campaignId: campaign.campaignId, status: 'credited' });
      if (credited >= campaign.maxRewards) return null;
    }
    ref.campaignId = campaign.campaignId;
    ref.rewardMinor = Number(campaign.rewardMinor || 0);
    if (campaign.rewardMinor > 0) {
      await creditWallet({
        tenantId: ref.referrerTenantId, amountMinor: campaign.rewardMinor, bucket: campaign.rewardBucket || 'bonus',
        reason: `Referral reward (${invoice.tenantId})`, source: 'referral', campaignId: campaign.campaignId,
        invoiceId: invoice.invoiceId, idempotencyKey: `referral:${ref.referralId}`,
      });
      ref.status = 'credited'; ref.creditedAt = now;
    } else {
      ref.status = 'qualified';
    }
  } else {
    ref.status = 'qualified';
  }
  ref.qualifiedAt = now;
  ref.invoiceId = invoice.invoiceId;
  ref.reason = ref.reason || 'First genuine paid subscription';
  await ref.save();
  return ref;
}

/** Legacy provider invoices only stored `amount`; all new invoices use integer minor fields. */
export function invoiceFinancials(invoice) {
  const legacy = !(Number(invoice.totalMinor || 0) > 0 || Number(invoice.walletMinor || 0) > 0
    || Number(invoice.gatewayMinor || 0) > 0 || Boolean(invoice.holdId) || invoice.kind === 'topup');
  const totalMinor = legacy ? asMoney(Number(invoice.amount) * 100) : asMoney(invoice.totalMinor);
  const walletMinor = legacy ? 0 : asMoney(invoice.walletMinor || 0);
  const gatewayMinor = legacy ? totalMinor : asMoney(invoice.gatewayMinor || 0);
  return { legacy, totalMinor, walletMinor, gatewayMinor };
}

/** Separate payment/capture id from order id; never invent either. */
function refFields(invoice, { providerRef, providerOrderRef, source }) {
  if (source === 'wallet') return { providerPaymentRef: null, providerOrderRef: invoice.providerOrderRef || null };
  const order = providerOrderRef || invoice.providerOrderRef || (invoice.providerRef && invoice.providerRef !== providerRef ? invoice.providerRef : null);
  return { providerPaymentRef: providerRef || null, providerOrderRef: order || null };
}

function mismatch(invoice, reason, evidence = {}) {
  invoice.status = 'past_due';
  invoice.failureReason = reason;
  if (!Array.isArray(invoice.failureHistory)) invoice.failureHistory = [];
  invoice.failureHistory.push({ at: new Date(), reason, ...evidence });
  return invoice.save().then(() => ({ ok: false, error: 'amount_or_provider_mismatch', invoice }));
}

function validateFinancials(invoice, { gatewayMinor, currency, provider, source, providerRef, providerOrderRef }) {
  const expected = invoiceFinancials(invoice);
  if (!(expected.totalMinor > 0)) return { error: 'amount_unverified', expected };
  if (invoice.currency && currency && String(invoice.currency).toUpperCase() !== String(currency).toUpperCase()) {
    return { error: 'currency_mismatch', expected };
  }
  if (source !== 'test' && source !== 'wallet') {
    if (!invoice.provider) return { error: 'provider_missing', expected };
    if (!provider || String(provider).toLowerCase() !== String(invoice.provider).toLowerCase()) {
      return { error: 'provider_mismatch', expected };
    }
    if (expected.gatewayMinor > 0) {
      if (!currency) return { error: 'currency_missing', expected };
      if (gatewayMinor === undefined || gatewayMinor === null || !Number.isFinite(Number(gatewayMinor))) {
        return { error: 'amount_missing', expected };
      }
    }
    // Provider ref guard must NOT skip when the event's refs are null/undefined.
    // A stored payment id or a stored order/payment-link id has to match one
    // incoming ref. Unrelated pay_ ids still reject.
    const storedRefs = [invoice.providerRef, invoice.providerOrderRef]
      .filter((v) => v != null && String(v) !== '')
      .map((v) => String(v));
    if (storedRefs.length) {
      const incoming = [providerRef, providerOrderRef]
        .filter((v) => v != null && String(v) !== '')
        .map((v) => String(v));
      if (!incoming.some((ref) => storedRefs.includes(ref))) {
        return { error: 'provider_reference_mismatch', expected };
      }
    }
  }
  if (gatewayMinor !== undefined && gatewayMinor !== null && asMoney(gatewayMinor) !== expected.gatewayMinor) {
    return { error: 'amount_mismatch', expected };
  }
  if (source === 'wallet' && expected.gatewayMinor !== 0) return { error: 'gateway_due', expected };
  if (expected.gatewayMinor > 0 && (gatewayMinor === undefined || gatewayMinor === null || !Number.isFinite(Number(gatewayMinor)))) {
    return { error: 'amount_missing', expected };
  }
  return { expected };
}

async function markRequiresRecovery(invoice, { providerRef, gatewayMinor, currency, provider, source, raw }) {
  const evidence = {
    providerRef: providerRef || null,
    gatewayMinor: asMoney(gatewayMinor),
    currency: currency || invoice.currency,
    provider: provider || invoice.provider,
    source,
    raw,
    verifiedAt: new Date(),
  };
  invoice.status = 'requires_recovery';
  invoice.paidEvidence = evidence;
  invoice.failureReason = 'Gateway payment verified after the wallet hold was released';
  if (!Array.isArray(invoice.failureHistory)) invoice.failureHistory = [];
  invoice.failureHistory.push({ at: new Date(), reason: invoice.failureReason, providerRef, gatewayMinor: evidence.gatewayMinor, currency: evidence.currency, source });
  await invoice.save();
  return { ok: false, error: 'wallet_hold_released', requiresRecovery: true, invoice };
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const INTERVAL_LABEL = { month: 'Monthly', monthly: 'Monthly', quarter: 'Quarterly', quarterly: 'Quarterly', year: 'Yearly', yearly: 'Yearly', annual: 'Yearly' };
const PROVIDER_LABEL = { razorpay: 'Razorpay', paypal: 'PayPal', wallet: 'Wallet', manual: 'Manual', test: 'Test' };

function istParts(d) {
  const t = new Date(d);
  if (Number.isNaN(t.getTime())) return null;
  const x = new Date(t.getTime() + 330 * 60000);
  return { dd: String(x.getUTCDate()).padStart(2, '0'), mon: MONTHS_SHORT[x.getUTCMonth()], yyyy: x.getUTCFullYear(), h: x.getUTCHours(), m: String(x.getUTCMinutes()).padStart(2, '0') };
}
/** "09 Dec 2026" in IST. */
export function receiptDateIST(d) {
  const p = d ? istParts(d) : null;
  return p ? `${p.dd} ${p.mon} ${p.yyyy}` : '';
}
/** "09 Dec 2026, 08:35 AM IST". */
export function receiptDateTimeIST(d) {
  const p = d ? istParts(d) : null;
  if (!p) return '';
  const h12 = p.h % 12 || 12;
  return `${p.dd} ${p.mon} ${p.yyyy}, ${String(h12).padStart(2, '0')}:${p.m} ${p.h < 12 ? 'AM' : 'PM'} IST`;
}
const titleCase = (s) => String(s || '').replace(/[_-]+/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase()).trim();
const providerLabel = (p) => (p ? (PROVIDER_LABEL[String(p).toLowerCase()] || titleCase(p)) : 'Gateway');

/** Normalised receipt figures shared by the plain-text and structured PDF receipts. */
export function softwareReceiptModel(inv, lib, opts = {}) {
  const fin = invoiceFinancials(inv);
  const cur = inv.currency || 'INR';
  const m = (v) => `${cur} ${(Number(v || 0) / 100).toFixed(2)}`;
  const isTopup = inv.kind === 'topup';
  const baseMinor = fin.legacy ? fin.totalMinor : Number(inv.baseMinor || 0);
  const discountMinor = fin.legacy ? 0 : Number(inv.discountMinor || 0);
  const taxableMinor = fin.legacy ? fin.totalMinor : Number(inv.taxableMinor || Math.max(0, baseMinor - discountMinor));
  const taxMinor = Number(inv.taxMinor || 0);
  const walletMinor = Number(fin.walletMinor || 0);
  const gatewayMinor = Number(fin.gatewayMinor || 0);
  const intervalLabel = inv.interval ? (INTERVAL_LABEL[String(inv.interval).toLowerCase()] || titleCase(inv.interval)) : '';
  let planName = String(opts.planName || inv.planName || '').trim();
  if (!planName && inv.planId) planName = titleCase(inv.planId);
  if (planName && !/\bplan\b/i.test(planName)) planName = `${planName} Plan`;
  const planTitle = isTopup ? 'Wallet Top-Up' : `${planName || 'Subscription'}${intervalLabel ? ` (${intervalLabel})` : ''}`;
  const periodText = !isTopup && (inv.periodStart || inv.periodEnd)
    ? `${inv.periodStart ? receiptDateIST(inv.periodStart) : '-'} - ${inv.periodEnd ? receiptDateIST(inv.periodEnd) : '-'}`
    : '';
  const method = walletMinor > 0 && gatewayMinor > 0
    ? `Wallet + ${providerLabel(inv.provider)}`
    : gatewayMinor > 0 ? providerLabel(inv.provider) : 'Wallet';
  const paymentId = inv.providerPaymentRef || (gatewayMinor > 0 || fin.legacy ? inv.providerRef : null) || null;
  const orderRef = inv.providerOrderRef || null;
  const fallbackRef = inv.providerRef || `wallet:${inv.invoiceId}`;
  const rows = [];
  if (isTopup) rows.push({ label: 'Wallet Top-Up', sub: 'Credit added to My Library OS wallet', amount: m(baseMinor || fin.totalMinor) });
  else rows.push({ label: planTitle, sub: periodText, amount: m(baseMinor) });
  if (discountMinor > 0) rows.push({ label: 'Discount', amount: `- ${m(discountMinor)}`, negative: true });
  if (taxMinor > 0) {
    rows.push({ label: 'Taxable Value', amount: m(taxableMinor) });
    rows.push({ label: `GST${inv.taxIncluded ? ' (included in plan price)' : ''}`, amount: m(taxMinor) });
  }
  if (walletMinor > 0) {
    rows.push({ label: 'Wallet used', amount: m(walletMinor) });
    if (gatewayMinor > 0) rows.push({ label: `Paid via ${providerLabel(inv.provider)}`, amount: m(gatewayMinor) });
  }
  let libraryName = String(lib?.name || inv.tenantId || '').trim();
  if (inv.tenantId && libraryName.endsWith(`(${inv.tenantId})`)) libraryName = libraryName.slice(0, -(`(${inv.tenantId})`.length)).trim();
  return {
    status: inv.status || 'paid',
    isTopup,
    receiptNo: inv.receiptNo || inv.invoiceId,
    invoiceId: inv.invoiceId,
    paidAtText: receiptDateTimeIST(inv.paidAt || inv.updatedAt || Date.now()),
    libraryName,
    ownerName: String(opts.ownerName || '').trim(),
    planTitle,
    periodText,
    rows,
    totalText: m(fin.totalMinor),
    method,
    paymentId,
    orderRef,
    fallbackRef,
    // raw values for the plain-text receipt
    _fin: fin, _m: m, _baseMinor: baseMinor, _discountMinor: discountMinor, _taxableMinor: taxableMinor, _taxMinor: taxMinor, _walletMinor: walletMinor, _gatewayMinor: gatewayMinor,
  };
}

/** Build plain-text plan receipt body (PLAN-08). Legacy invoices fall back to invoiceFinancials. Zero rows are hidden. */
export function softwareReceiptText(inv, lib, opts = {}) {
  const r = softwareReceiptModel(inv, lib, opts);
  const fin = r._fin;
  const m = (v) => (Number(v || 0) / 100).toFixed(2) + ' ' + (inv.currency || 'INR');
  return [
    'MY LIBRARY OS — SOFTWARE PLAN PAYMENT RECEIPT',
    `Receipt: ${inv.receiptNo}`,
    `Invoice: ${inv.invoiceId}`,
    `Library: ${r.libraryName} (${inv.tenantId})`,
    `Status: paid · Paid: ${new Date(inv.paidAt || inv.updatedAt || Date.now()).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`,
    `Plan: ${inv.planId || (inv.kind === 'topup' ? 'Wallet top-up' : 'Subscription')}${inv.interval ? ` (${inv.interval})` : ''}`,
    inv.periodStart || inv.periodEnd ? `Subscription period: ${inv.periodStart ? new Date(inv.periodStart).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }) : '—'} to ${inv.periodEnd ? new Date(inv.periodEnd).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }) : '—'}` : null,
    `Plan price: ${m(r._baseMinor)}`,
    r._discountMinor > 0 ? `Discount: -${m(r._discountMinor)}` : null,
    r._taxMinor > 0 ? `Taxable value: ${m(r._taxableMinor)}` : null,
    r._taxMinor > 0 ? `GST${inv.taxIncluded ? ' (included in plan price)' : ' (added)'}: ${m(r._taxMinor)}` : (fin.legacy && !inv.taxMinor ? null : null),
    `Total: ${m(fin.totalMinor)}`,
    r._walletMinor > 0 ? `Wallet used: ${m(r._walletMinor)}` : null,
    r._walletMinor > 0 && r._gatewayMinor > 0 ? `External gateway paid: ${m(r._gatewayMinor)}` : null,
    `Payment method: ${r.method}`,
    r.paymentId ? `Payment/capture ID: ${r.paymentId}` : null,
    r.orderRef ? `Order ID: ${r.orderRef}` : null,
    !r.paymentId && !r.orderRef ? `Transaction reference: ${r.fallbackRef}` : null,
    '',
    'Subscription and renewal payments are non-refundable.',
    'Gateway fees are absorbed by My Library OS; they are not added to this receipt.',
    'This is a My Library OS subscription receipt, not a student fee receipt.',
  ].filter(v => v !== null).join('\n');
}

/** Structured receipt PDF. Looks up the plan name and owner name when not supplied. */
export async function softwareReceiptPdf(inv, lib, opts = {}) {
  const extra = { ...opts };
  if (!extra.planName && inv?.planId && inv.kind !== 'topup') {
    try { const plan = await SoftwarePlan.findOne({ planId: inv.planId }).select('name').lean(); if (plan?.name) extra.planName = plan.name; } catch { /* fall back to planId */ }
  }
  if (!extra.ownerName && inv?.tenantId) {
    try { const owner = await User.findOne({ tenantId: inv.tenantId, role: 'client_admin' }).select('name').lean(); if (owner?.name) extra.ownerName = owner.name; } catch { /* optional */ }
  }
  return buildSoftwareReceiptPdf(softwareReceiptModel(inv, lib, extra));
}

const SENDING_STALE_MS = Number(process.env.RECEIPT_SENDING_STALE_MS || 120_000);
const maskTarget = (t) => (t ? String(t).replace(/^(.{2}).*(@.*)$/, '$1***$2').replace(/^(\d{2}).*(\d{4})$/, '$1****$2') : null);

/** Owner contact rules for plan receipts. Unverified optional mobile on email owners is ignored. */
function resolveOwnerDeliveryContacts(owner, lib = null) {
  const email = owner?.email || lib?.contactEmail || null;
  let mobile = null;
  if (owner?.mobile) {
    const trusted = owner.mobileVerified === true || !owner.email || owner.emailVerified === false;
    if (trusted) mobile = owner.mobile;
  } else if (!email && lib?.phone) {
    mobile = lib.phone;
  }
  return { email: email || null, mobile: mobile || null };
}

function aggregateDeliveryStatus(channelResults) {
  const list = Object.values(channelResults);
  if (!list.length) return { status: 'logged', reason: 'no_verified_channel' };
  const anySent = list.some((c) => c.status === 'sent');
  const anyFailed = list.some((c) => c.status === 'failed');
  const status = anySent ? 'sent' : anyFailed ? 'failed' : 'logged';
  const allSent = list.every((c) => c.status === 'sent');
  if (allSent) return { status, reason: null };
  const keys = Object.keys(channelResults);
  if (keys.length === 1) {
    const only = channelResults[keys[0]];
    return { status, reason: only.reason || null };
  }
  const parts = [];
  for (const [key, c] of Object.entries(channelResults)) {
    if (c.status === 'sent') continue;
    const label = key === 'whatsapp' ? 'whatsapp' : key;
    parts.push(`${label}: ${c.reason || c.status}`);
  }
  return { status, reason: parts.length ? parts.join('; ') : null };
}

/**
 * Deliver one software payment receipt through verified owner channel(s).
 * Automatic (force=false): at most one attempt ever wins the atomic claim; sent/logged/sending are not repeated.
 * Manual resend (force=true): always a real new attempt, recorded atomically BEFORE sending, then finalised.
 * Status is truthful: sent = accepted by a configured transport; logged = synthetic capture (no transport);
 * failed = transport error. The PDF receipt download never depends on delivery.
 */
export async function deliverSoftwareReceipt(invoiceId, { force = false, trigger, actor, tenantId } = {}) {
  const base = { invoiceId, status: 'paid', ...(tenantId ? { tenantId } : {}) };
  const current = await SoftwareInvoice.findOne(base).lean();
  if (!current) return { ok: false, error: 'paid_invoice_required' };
  if (current.receiptDelivery === null) await SoftwareInvoice.updateOne({ invoiceId, receiptDelivery: null }, { $unset: { receiptDelivery: 1 } });
  const prior = current.receiptDelivery?.status;
  if (!force && ['sent', 'logged'].includes(prior)) return { ok: true, already: true, delivery: current.receiptDelivery };

  const owner = await User.findOne({ tenantId: current.tenantId, role: 'client_admin' }).lean();
  const lib = await Library.findOne({ libraryId: current.tenantId }).lean();
  const { email, mobile } = resolveOwnerDeliveryContacts(owner, lib);
  const mobileTransport = smsConfigured() || systemWhatsappConfigured();
  const mobileOk = Boolean(mobile && mobileTransport);
  const channel = email && mobileOk ? 'both' : email ? 'email' : mobileOk ? 'mobile' : 'none';
  const maskedEmail = maskTarget(email);
  const maskedMobile = maskTarget(mobile);
  const target = channel === 'both'
    ? [maskedEmail, maskedMobile].filter(Boolean).join(', ')
    : channel === 'email' ? maskedEmail : channel === 'mobile' ? maskedMobile : null;
  const expectPdf = channel === 'email' || channel === 'both' || (channel === 'mobile' && systemWhatsappConfigured());
  const now = new Date();
  const attemptId = rid('rda');
  const attempt = {
    attemptId, at: now, channel, target, status: 'sending', reason: null,
    trigger: trigger || (force ? 'manual_resend' : 'automatic'), actor: actor || null, attachment: expectPdf,
  };
  const filter = { ...base };
  if (!force) {
    filter.$or = [
      { receiptDelivery: null },
      { receiptDelivery: { $exists: false } },
      { 'receiptDelivery.status': { $in: ['pending', 'failed', 'skipped', null] } },
      { 'receiptDelivery.status': 'sending', 'receiptDelivery.lastAttemptAt': { $lte: new Date(now.getTime() - SENDING_STALE_MS) } },
    ];
  }
  // Stage 1: record the attempt atomically before any send.
  const claimed = await SoftwareInvoice.findOneAndUpdate(
    filter,
    {
      $set: { 'receiptDelivery.status': 'sending', 'receiptDelivery.lastAttemptAt': now, 'receiptDelivery.channel': channel, 'receiptDelivery.reason': null },
      $inc: { 'receiptDelivery.attempts': 1 },
      $push: { 'receiptDelivery.history': attempt },
    },
    { new: true },
  );
  if (!claimed) {
    const fresh = await SoftwareInvoice.findOne(base).lean();
    return { ok: true, already: true, delivery: fresh?.receiptDelivery };
  }

  const channels = {};
  let result;
  try {
    if (channel === 'none') {
      result = { status: 'logged', reason: mobile ? 'mobile_transport_not_configured' : 'no_verified_channel' };
    } else {
      const text = softwareReceiptText(claimed, lib);
      const pdfName = `receipt-${claimed.receiptNo}.pdf`;
      const pdf = await softwareReceiptPdf(claimed, lib);

      if (email && (channel === 'email' || channel === 'both')) {
        try {
          const accepted = await sendMail({
            to: email,
            subject: `My Library OS payment receipt ${claimed.receiptNo}`,
            text,
            attachments: [{ filename: pdfName, content: pdf, contentType: 'application/pdf' }],
          });
          const sentAt = accepted ? new Date() : undefined;
          channels.email = {
            status: accepted ? 'sent' : 'logged',
            reason: accepted ? null : 'email_transport_not_configured',
            target: maskedEmail,
            attachment: true,
            ...(sentAt ? { sentAt } : {}),
          };
        } catch (e) {
          channels.email = {
            status: 'failed',
            reason: String(e?.message || 'transport_error').slice(0, 200),
            target: maskedEmail,
            attachment: true,
          };
        }
      }

      if (mobile && (channel === 'mobile' || channel === 'both')) {
        try {
          if (systemWhatsappConfigured()) {
            const r = await sendSystemWhatsappDocument({
              to: mobile,
              text,
              pdf,
              fileName: pdfName,
            });
            const sentAt = r.sent ? new Date() : undefined;
            channels.whatsapp = {
              status: r.sent ? 'sent' : 'logged',
              reason: r.sent && !r.reason ? null : (r.reason || 'whatsapp_not_sent'),
              target: maskedMobile,
              attachment: Boolean(r.document),
              ...(sentAt ? { sentAt } : {}),
            };
          } else if (smsConfigured()) {
            const r = await sendMobileMessage({ to: mobile, text: text.slice(0, 600) });
            const sentAt = r.sent ? new Date() : undefined;
            channels.whatsapp = {
              status: r.sent ? 'sent' : (r.reason === 'sms_not_configured' ? 'logged' : 'failed'),
              reason: r.sent ? null : (r.reason || 'sms_failed'),
              target: maskedMobile,
              attachment: false,
              ...(sentAt ? { sentAt } : {}),
            };
          } else {
            channels.whatsapp = {
              status: 'logged',
              reason: 'mobile_transport_not_configured',
              target: maskedMobile,
              attachment: false,
            };
          }
        } catch (e) {
          channels.whatsapp = {
            status: 'failed',
            reason: String(e?.message || 'transport_error').slice(0, 200),
            target: maskedMobile,
            attachment: false,
          };
        }
      }

      result = aggregateDeliveryStatus(channels);
    }
  } catch (e) {
    result = { status: 'failed', reason: String(e?.message || 'transport_error').slice(0, 200) };
  }

  // Stage 2: finalise this exact attempt.
  const done = new Date();
  const anyAttachment = Object.keys(channels).length
    ? Object.values(channels).some((c) => c.attachment)
    : expectPdf;
  const finalSet = {
    'receiptDelivery.status': result.status,
    'receiptDelivery.reason': result.reason || null,
    'receiptDelivery.channel': channel,
    'receiptDelivery.history.$[a].status': result.status,
    'receiptDelivery.history.$[a].reason': result.reason || null,
    'receiptDelivery.history.$[a].finishedAt': done,
    'receiptDelivery.history.$[a].attachment': anyAttachment,
  };
  if (Object.keys(channels).length) finalSet['receiptDelivery.channels'] = channels;
  if (result.status === 'sent') finalSet['receiptDelivery.sentAt'] = done;
  const updated = await SoftwareInvoice.findOneAndUpdate(
    { invoiceId },
    { $set: finalSet },
    { new: true, arrayFilters: [{ 'a.attemptId': attemptId }] },
  ).lean();
  return { ok: result.status !== 'failed', attemptId, status: result.status, delivery: updated?.receiptDelivery };
}

function isStaleSettling(invoice, now = new Date()) {
  const started = invoice?.settlementStartedAt ? new Date(invoice.settlementStartedAt).getTime() : 0;
  if (!started) return true; // missing timestamp => treat as abandoned so retry can reclaim
  return (now.getTime() - started) >= STALE_SETTLING_MS;
}

/**
 * Claim open/past_due → settling. Fresh concurrent settling returns NOT ok (inProgress).
 * Stale settling (crash/interrupt) may be reclaimed; wallet capture + ledger keys stay idempotent.
 */
async function claimSettlement(invoiceId) {
  const now = new Date();
  const claimed = await SoftwareInvoice.findOneAndUpdate(
    { invoiceId, status: { $in: ['open', 'past_due'] } },
    { $set: { status: 'settling', settlementStartedAt: now, failureReason: null } },
    { new: true },
  );
  if (claimed) return { invoice: claimed, claimed: true };
  const fresh = await SoftwareInvoice.findOne({ invoiceId });
  if (!fresh) return { invoice: null, claimed: false, error: 'invoice_not_found' };
  if (fresh.status === 'paid') return { invoice: fresh, claimed: false, already: true };
  if (fresh.status === 'settling') {
    if (!isStaleSettling(fresh, now)) {
      // Live owner still working — must NOT look like success to webhooks/callers.
      return { invoice: fresh, claimed: false, error: 'settlement_in_progress', inProgress: true, retryable: true };
    }
    const cutoff = new Date(now.getTime() - STALE_SETTLING_MS);
    const reclaimed = await SoftwareInvoice.findOneAndUpdate(
      {
        invoiceId,
        status: 'settling',
        $or: [
          { settlementStartedAt: { $lte: cutoff } },
          { settlementStartedAt: null },
          { settlementStartedAt: { $exists: false } },
        ],
      },
      {
        $set: { settlementStartedAt: now, failureReason: 'Reclaimed stale settling claim for idempotent retry' },
        $push: { failureHistory: { at: now, reason: 'stale_settling_reclaimed', source: 'settlement_reclaim' } },
      },
      { new: true },
    );
    if (reclaimed) return { invoice: reclaimed, claimed: true, reclaimed: true };
    // Lost reclaim race — another retry took it, or it flipped to paid.
    const again = await SoftwareInvoice.findOne({ invoiceId });
    if (again?.status === 'paid') return { invoice: again, claimed: false, already: true };
    return { invoice: again, claimed: false, error: 'settlement_in_progress', inProgress: true, retryable: true };
  }
  return { invoice: fresh, claimed: false, error: 'invoice_not_claimable' };
}

async function rollbackSettlement(invoiceId, { reason, fallbackStatus = 'open' } = {}) {
  await SoftwareInvoice.updateOne(
    { invoiceId, status: 'settling' },
    {
      $set: {
        status: fallbackStatus,
        failureReason: reason ? String(reason).slice(0, 300) : null,
      },
      $push: reason ? { failureHistory: { at: new Date(), reason: String(reason).slice(0, 300), source: 'settlement_rollback' } } : {},
    },
  );
}

/**
 * Settles a verified provider payment or a full-wallet payment.
 * Durable two-stage claim (open → settling → paid) so a duplicate event that
 * arrives between wallet ledger capture and markPaid cannot double-spend,
 * double-credit a referral, or double-apply entitlement.
 */
export async function settleInvoice(invoiceId, { providerRef, providerOrderRef, gatewayMinor, currency, provider, raw, source = 'gateway', recovery = false } = {}) {
  let invoice = await SoftwareInvoice.findOne({ invoiceId });
  if (!invoice) return { ok: false, error: 'invoice_not_found' };
  if (invoice.status === 'paid') return { ok: true, already: true, invoice, status: 'paid' };
  // Fresh settling is handled inside claimSettlement (inProgress, ok:false) or reclaimed if stale.

  const check = validateFinancials(invoice, { gatewayMinor, currency, provider, source, providerRef, providerOrderRef });
  if (check.error) {
    return mismatch(invoice, `Settlement rejected: ${check.error} (expected ${check.expected?.gatewayMinor} minor, got ${gatewayMinor})`, {
      providerRef, gatewayMinor, currency, source,
    });
  }
  const { expected } = check;
  const now = new Date();

  const claim = await claimSettlement(invoiceId);
  if (!claim.claimed) {
    if (claim.already) return { ok: true, already: true, invoice: claim.invoice, status: claim.invoice?.status };
    return {
      ok: false,
      error: claim.error || 'invoice_not_claimable',
      inProgress: Boolean(claim.inProgress),
      retryable: Boolean(claim.retryable || claim.inProgress),
      invoice: claim.invoice,
      status: claim.invoice?.status,
    };
  }
  invoice = claim.invoice;

  try {
    if (invoice.kind === 'topup') {
      const top = await WalletTopup.findOne({ topupId: invoice.topupId });
      if (!top) {
        await rollbackSettlement(invoiceId, { reason: 'topup_not_found' });
        return { ok: false, error: 'topup_not_found' };
      }
      if (top.status === 'paid') {
        const paid = await SoftwareInvoice.findOneAndUpdate(
          { invoiceId, status: 'settling' },
          { $set: { status: 'paid', paidAt: top.paidAt || now, providerRef: providerRef || top.providerRef, receiptNo: invoice.receiptNo || newReceiptNo(), raw } },
          { new: true },
        );
        return { ok: true, already: true, invoice: paid || invoice, status: 'paid', topup: top };
      }
      await creditWallet({
        tenantId: invoice.tenantId, amountMinor: expected.totalMinor, bucket: 'cash',
        reason: 'Wallet top-up', source: 'topup', topupId: top.topupId, invoiceId,
        idempotencyKey: `topup:${top.topupId}`,
      });
      top.status = 'paid'; top.providerRef = providerRef; top.paidAt = now; top.raw = raw;
      await top.save();
      const paidTop = await SoftwareInvoice.findOneAndUpdate(
        { invoiceId, status: 'settling' },
        {
          $set: {
            status: 'paid', paidAt: now, providerRef,
            ...refFields(invoice, { providerRef, providerOrderRef, source }),
            receiptNo: invoice.receiptNo || newReceiptNo(), raw, failureReason: null, paidEvidence: null,
          },
        },
        { new: true },
      );
      if (!paidTop) {
        const fresh = await SoftwareInvoice.findOne({ invoiceId });
        if (fresh?.status === 'paid') return { ok: true, already: true, invoice: fresh, status: 'paid', topup: top };
        return {
          ok: false,
          error: fresh?.status === 'settling' ? 'settlement_in_progress' : 'invoice_not_claimable',
          inProgress: fresh?.status === 'settling',
          retryable: true,
          invoice: fresh,
          status: fresh?.status,
          topup: top,
        };
      }
      // Delivery is idempotent (sent/logged short-circuit); only invoked after THIS handler marks paid.
      try { await deliverSoftwareReceipt(invoiceId); } catch (e) { console.error('[receipt]', e.message); }
      return { ok: true, invoice: paidTop, status: 'paid', topup: top };
    }

    // The wallet share must still be held. A late success may not silently consume new money.
    if (expected.walletMinor > 0) {
      if (!invoice.holdId) {
        // Fall back: durable recovery path — gateway verified but hold gone.
        invoice.status = 'requires_recovery';
        await markRequiresRecovery(invoice, { providerRef, gatewayMinor: expected.gatewayMinor, currency, provider, source, raw });
        return { ok: false, error: 'wallet_hold_released', requiresRecovery: true, invoice };
      }
      const hold = await WalletHold.findOne({ holdId: invoice.holdId }).lean();
      if (!hold || hold.status === 'released' || hold.status === 'expired' || hold.status === 'releasing' || hold.status === 'reconciliation_required') {
        invoice.status = 'requires_recovery';
        await markRequiresRecovery(invoice, { providerRef, gatewayMinor: expected.gatewayMinor, currency, provider, source, raw });
        return { ok: false, error: 'wallet_hold_released', requiresRecovery: true, invoice };
      }
      const cap = await captureWalletHold(invoice.holdId, { reason: `Software plan ${invoice.planId}`, invoiceId, source });
      if (cap.captured === false && cap.hold?.status !== 'captured') {
        invoice.status = 'requires_recovery';
        await markRequiresRecovery(invoice, { providerRef, gatewayMinor: expected.gatewayMinor, currency, provider, source, raw });
        return { ok: false, error: 'wallet_hold_released', requiresRecovery: true, invoice };
      }
    }

    const lib = await Library.findOne({ libraryId: invoice.tenantId });
    if (!lib) {
      await rollbackSettlement(invoiceId, { reason: 'library_not_found' });
      return { ok: false, error: 'library_not_found', invoice };
    }
    const plan = invoice.planId ? await SoftwarePlan.findOne({ planId: invoice.planId }).lean() : null;
    const existing = lib.subscription?.toObject?.() || lib.subscription || {};
    const iv = invoice.interval || existing.interval || 'month';
    const isUpgrade = invoice.kind === 'upgrade' || invoice.changeType === 'upgrade';
    const isRenewal = invoice.changeType === 'renewal';
    const oldEnd = existing.currentPeriodEnd ? new Date(existing.currentPeriodEnd) : null;
    // Early renewal continues from the current expiry (the new period starts when the
    // paid one ends). A lapsed period — expired trial, cancelled, or past end — restarts
    // at payment time so paying unlocks immediately. An upgrade keeps the current end
    // only while that end is still in the future.
    const renewFrom = isRenewal && oldEnd && oldEnd > now && existing.planId === invoice.planId ? oldEnd : null;
    const upgradeKeepsEnd = isUpgrade && oldEnd && oldEnd > now;
    const periodStart = upgradeKeepsEnd
      ? new Date(existing.currentPeriodStart || existing.startedAt || now)
      : (renewFrom || now);
    const periodEnd = upgradeKeepsEnd ? oldEnd : addInterval(periodStart, iv);

    // Stage 2: durable markPaid. Only the settling claim holder can finish.
    const claimed = await SoftwareInvoice.findOneAndUpdate(
      { invoiceId, status: 'settling' },
      {
        $set: {
          status: 'paid', paidAt: now, providerRef, receiptNo: invoice.receiptNo || newReceiptNo(),
          ...refFields(invoice, { providerRef, providerOrderRef, source }),
          raw, failureReason: null, paidEvidence: null, periodStart, periodEnd,
        },
      },
      { new: true },
    );
    if (!claimed) {
      const fresh = await SoftwareInvoice.findOne({ invoiceId });
      if (fresh?.status === 'paid') return { ok: true, already: true, invoice: fresh, status: 'paid' };
      return {
        ok: false,
        error: fresh?.status === 'settling' ? 'settlement_in_progress' : 'invoice_not_claimable',
        inProgress: fresh?.status === 'settling',
        retryable: fresh?.status === 'settling',
        invoice: fresh,
        status: fresh?.status,
      };
    }
    invoice = claimed;

    const next = {
      ...existing,
      planId: invoice.planId || existing.planId,
      interval: iv,
      status: 'active',
      price: plan ? Number(iv === 'year' ? plan.priceYearly : plan.priceMonthly) : invoice.totalMinor / 100,
      cancelAtPeriodEnd: false,
      pendingPlanId: null,
      pendingInterval: null,
      pendingEffectiveAt: null,
      trialEndsAt: null,
      lastPaymentAt: now,
      lastPaymentRef: providerRef || `wallet:${invoice.invoiceId}`,
      provider: invoice.provider || existing.provider || (invoice.gatewayMinor ? 'gateway' : 'wallet'),
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
      ...(isUpgrade || renewFrom ? { startedAt: existing.startedAt || periodStart } : { startedAt: now }),
    };
    const set = { subscription: next };
    if (invoice.planId) { set.planId = invoice.planId; set.plan = plan?.name || invoice.planId; }
    await Library.updateOne({ libraryId: invoice.tenantId }, { $set: set });

    if (invoice.offerId) {
      // Only the single settlement that wins the paid transition reaches here; the redemption flip is conditional too.
      await applyOfferOnSettlement({ invoiceId, tenantId: invoice.tenantId, offerId: invoice.offerId });
    }
    await qualifyReferral({ invoice, now });
    try { await deliverSoftwareReceipt(invoiceId); } catch (e) { console.error('[receipt]', e.message); }
    return { ok: true, invoice, status: 'paid', recovered: Boolean(recovery) };
  } catch (e) {
    // Correct fallback: release the settling claim so a later verified event can retry.
    await rollbackSettlement(invoiceId, { reason: e.message || 'settlement_failed', fallbackStatus: 'open' });
    throw e;
  }
}

/** A failed or abandoned provider payment must release the wallet hold and never activate. */
export async function failInvoice(invoiceId, { providerRef, reason = 'Payment failed', raw } = {}) {
  const invoice = await SoftwareInvoice.findOne({ invoiceId });
  if (!invoice) return { ok: false, error: 'invoice_not_found' };
  if (invoice.status === 'paid') return { ok: true, alreadyPaid: true, invoice }; // late failure is ignored
  if (invoice.status === 'settling') {
    // Do not release holds under a live/stale settle claim; caller should retry settleInvoice.
    return { ok: false, error: 'settlement_in_progress', inProgress: true, retryable: true, invoice, status: 'settling' };
  }
  if (invoice.holdId) {
    try { await releaseWalletHold(invoice.holdId, { reason }); }
    catch (e) { invoice.failureReason = `Wallet release needs reconciliation: ${e.message}`; await invoice.save(); return { ok: false, error: e.code || 'wallet_reconciliation_required', invoice }; }
  }
  await releaseOfferReservation(invoiceId, reason);
  invoice.status = 'open';
  invoice.failureReason = String(reason).slice(0, 300);
  invoice.providerRef = providerRef || invoice.providerRef;
  invoice.raw = raw || invoice.raw;
  if (!Array.isArray(invoice.failureHistory)) invoice.failureHistory = [];
  invoice.failureHistory.push({ at: new Date(), reason: invoice.failureReason, providerRef, source: 'failure' });
  await invoice.save();
  return { ok: true, invoice, status: 'open' };
}

export async function voidInvoice(invoiceId, { reason = 'Voided' } = {}) {
  const invoice = await SoftwareInvoice.findOne({ invoiceId });
  if (!invoice) return null;
  if (invoice.status === 'paid' || invoice.status === 'settling') return invoice;
  if (invoice.holdId) await releaseWalletHold(invoice.holdId, { reason });
  await releaseOfferReservation(invoiceId, reason);
  invoice.status = 'void';
  invoice.failureReason = reason;
  if (!Array.isArray(invoice.failureHistory)) invoice.failureHistory = [];
  invoice.failureHistory.push({ at: new Date(), reason, source: 'void' });
  await invoice.save();
  return invoice;
}

export { qualifyReferral };
