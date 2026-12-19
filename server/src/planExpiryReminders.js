/**
 * Platform-level automatic plan expiry reminders for library owners.
 * - Singleton settings in MongoDB (`plan_expiry_reminder_settings`), enabled by default.
 * - Daily/periodic sweep checks libraries' live subscription status & expiry date in IST.
 * - Renewal stops reminders immediately because currentPeriodEnd moves forward and status becomes active.
 * - Sends via both Email and System WhatsApp when both are available and enabled.
 */
import mongoose from 'mongoose';
import express from 'express';
import { Library, User } from './models.js';
import { SoftwarePlan } from './plans.js';
import { requireRole } from './auth.js';
import { audit } from './audit.js';
import { sendMail, emailDeliveryConfigured } from './mailer.js';
import { sendSystemWhatsapp, systemWhatsappConfigured, systemWhatsappReady } from './systemWhatsapp.js';

export const DEFAULT_APP_BASE_URL = 'https://app.mylibraryos.in';

export function getAppBaseUrl(env = process.env) {
  const raw = String(
    env?.APP_BASE_URL ||
    env?.PUBLIC_APP_URL ||
    env?.FRONTEND_URL ||
    env?.APP_URL ||
    DEFAULT_APP_BASE_URL
  ).trim();
  return (raw || DEFAULT_APP_BASE_URL).replace(/\/+$/, '');
}

export function buildRenewUrl(env = process.env) {
  return `${getAppBaseUrl(env)}/?open=renew`;
}

export const DEFAULT_PLAN_EXPIRY_REMINDER_SETTINGS = Object.freeze({
  enabled: true,
  channels: Object.freeze({ email: true, whatsapp: true }),
  expiringSoonDays: Object.freeze([3, 1]),
  sendOnExpiryDay: true,
  expiredFollowUpDays: Object.freeze([]),
  expiringSoonSubject: 'Your My Library OS plan expires in {{daysLeft}} day(s)',
  expiringSoonTemplate:
    'Hi {{ownerName}}, your My Library OS {{planName}} plan for {{libraryName}} expires in {{daysLeft}} day(s) on {{expiryDate}}. Renew in the app to keep uninterrupted access.\n\nRenew now: {{renewUrl}}',
  expiredSubject: 'Your My Library OS plan has expired',
  expiredTemplate:
    'Hi {{ownerName}}, your My Library OS {{planName}} plan for {{libraryName}} expired on {{expiryDate}}. Your library is currently locked — renew in the app to unlock it right away.\n\nRenew now: {{renewUrl}}',
});

const settingsSchema = new mongoose.Schema({
  _id: { type: String, default: 'default' },
  enabled: { type: Boolean, default: true },
  channels: {
    email: { type: Boolean, default: true },
    whatsapp: { type: Boolean, default: true },
  },
  expiringSoonDays: { type: [Number], default: () => [3, 1] },
  sendOnExpiryDay: { type: Boolean, default: true },
  expiredFollowUpDays: { type: [Number], default: () => [] },
  expiringSoonSubject: { type: String, default: DEFAULT_PLAN_EXPIRY_REMINDER_SETTINGS.expiringSoonSubject },
  expiringSoonTemplate: { type: String, default: DEFAULT_PLAN_EXPIRY_REMINDER_SETTINGS.expiringSoonTemplate },
  expiredSubject: { type: String, default: DEFAULT_PLAN_EXPIRY_REMINDER_SETTINGS.expiredSubject },
  expiredTemplate: { type: String, default: DEFAULT_PLAN_EXPIRY_REMINDER_SETTINGS.expiredTemplate },
  updatedBy: { type: String, default: null },
}, { collection: 'plan_expiry_reminder_settings', timestamps: true });

export const PlanExpiryReminderSettings =
  mongoose.models.PlanExpiryReminderSettings ||
  mongoose.model('PlanExpiryReminderSettings', settingsSchema);

const channelLogSchema = new mongoose.Schema({
  status: { type: String, enum: ['sent', 'logged', 'failed', 'skipped'], default: 'skipped' },
  to: { type: String, default: null },
  reason: { type: String, default: null },
}, { _id: false });

const logSchema = new mongoose.Schema({
  libraryId: { type: String, required: true, index: true },
  libraryName: { type: String, default: '' },
  ownerName: { type: String, default: '' },
  planName: { type: String, default: '' },
  periodKey: { type: String, required: true }, // YYYY-MM-DD in Asia/Kolkata
  stage: { type: String, required: true },     // e.g. expiring_3d, expiring_1d, expired_0d, expired_3d
  kind: { type: String, enum: ['expiring_soon', 'expired'], required: true },
  daysDelta: { type: Number, default: 0 },
  expiryDate: { type: String, default: '' },
  channels: {
    email: { type: channelLogSchema, default: () => ({ status: 'skipped', to: null, reason: null }) },
    whatsapp: { type: channelLogSchema, default: () => ({ status: 'skipped', to: null, reason: null }) },
  },
  sentAt: { type: Date, default: Date.now, index: true },
}, { collection: 'plan_expiry_reminder_logs', timestamps: true });

logSchema.index({ libraryId: 1, periodKey: 1, stage: 1 }, { unique: true });

export const PlanExpiryReminderLog =
  mongoose.models.PlanExpiryReminderLog ||
  mongoose.model('PlanExpiryReminderLog', logSchema);

function normalizeDaysList(input, { sort = 'desc' } = {}) {
  let raw = input;
  if (typeof raw === 'string') {
    raw = raw.split(/[,\s]+/).map(s => s.trim()).filter(Boolean);
  }
  if (!Array.isArray(raw)) return null;
  const set = new Set();
  for (const item of raw) {
    const n = Number(item);
    if (!Number.isInteger(n) || n < 1 || n > 60) {
      const err = new Error('Reminder days must be whole numbers between 1 and 60.');
      err.status = 400;
      throw err;
    }
    set.add(n);
  }
  const arr = [...set];
  arr.sort((a, b) => (sort === 'desc' ? b - a : a - b));
  return arr.slice(0, 10);
}

function hydrateSettings(doc) {
  const d = doc || {};
  return {
    enabled: d.enabled !== undefined ? Boolean(d.enabled) : DEFAULT_PLAN_EXPIRY_REMINDER_SETTINGS.enabled,
    channels: {
      email: d.channels?.email !== undefined ? Boolean(d.channels.email) : DEFAULT_PLAN_EXPIRY_REMINDER_SETTINGS.channels.email,
      whatsapp: d.channels?.whatsapp !== undefined ? Boolean(d.channels.whatsapp) : DEFAULT_PLAN_EXPIRY_REMINDER_SETTINGS.channels.whatsapp,
    },
    expiringSoonDays: Array.isArray(d.expiringSoonDays)
      ? d.expiringSoonDays.map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= 60)
      : [...DEFAULT_PLAN_EXPIRY_REMINDER_SETTINGS.expiringSoonDays],
    sendOnExpiryDay: d.sendOnExpiryDay !== undefined ? Boolean(d.sendOnExpiryDay) : DEFAULT_PLAN_EXPIRY_REMINDER_SETTINGS.sendOnExpiryDay,
    expiredFollowUpDays: Array.isArray(d.expiredFollowUpDays)
      ? d.expiredFollowUpDays.map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= 60)
      : [...DEFAULT_PLAN_EXPIRY_REMINDER_SETTINGS.expiredFollowUpDays],
    expiringSoonSubject: String(d.expiringSoonSubject || DEFAULT_PLAN_EXPIRY_REMINDER_SETTINGS.expiringSoonSubject),
    expiringSoonTemplate: String(d.expiringSoonTemplate || DEFAULT_PLAN_EXPIRY_REMINDER_SETTINGS.expiringSoonTemplate),
    expiredSubject: String(d.expiredSubject || DEFAULT_PLAN_EXPIRY_REMINDER_SETTINGS.expiredSubject),
    expiredTemplate: String(d.expiredTemplate || DEFAULT_PLAN_EXPIRY_REMINDER_SETTINGS.expiredTemplate),
    updatedBy: d.updatedBy || null,
    updatedAt: d.updatedAt || null,
  };
}

export async function getPlanExpiryReminderSettings() {
  const doc = await PlanExpiryReminderSettings.findById('default').lean();
  return hydrateSettings(doc);
}

export async function updatePlanExpiryReminderSettings(patch = {}, actor = null) {
  const current = await getPlanExpiryReminderSettings();
  const next = { ...current, channels: { ...current.channels } };

  if (patch.enabled !== undefined) next.enabled = Boolean(patch.enabled);
  if (patch.channels && typeof patch.channels === 'object') {
    if (patch.channels.email !== undefined) next.channels.email = Boolean(patch.channels.email);
    if (patch.channels.whatsapp !== undefined) next.channels.whatsapp = Boolean(patch.channels.whatsapp);
  }
  if (patch.expiringSoonDays !== undefined) {
    const parsed = normalizeDaysList(patch.expiringSoonDays, { sort: 'desc' });
    if (parsed === null) {
      const err = new Error('expiringSoonDays must be an array or comma-separated list of whole numbers.');
      err.status = 400;
      throw err;
    }
    next.expiringSoonDays = parsed;
  }
  if (patch.sendOnExpiryDay !== undefined) next.sendOnExpiryDay = Boolean(patch.sendOnExpiryDay);
  if (patch.expiredFollowUpDays !== undefined) {
    const parsed = normalizeDaysList(patch.expiredFollowUpDays, { sort: 'asc' });
    if (parsed === null) {
      const err = new Error('expiredFollowUpDays must be an array or comma-separated list of whole numbers.');
      err.status = 400;
      throw err;
    }
    next.expiredFollowUpDays = parsed;
  }

  for (const field of ['expiringSoonSubject', 'expiringSoonTemplate', 'expiredSubject', 'expiredTemplate']) {
    if (patch[field] !== undefined) {
      const val = String(patch[field] ?? '').trim();
      if (!val) {
        const err = new Error(`${field} cannot be empty.`);
        err.status = 400;
        throw err;
      }
      if (val.length > 2000) {
        const err = new Error(`${field} is too long (max 2000 characters).`);
        err.status = 400;
        throw err;
      }
      next[field] = val;
    }
  }

  const saved = await PlanExpiryReminderSettings.findByIdAndUpdate(
    'default',
    {
      $set: {
        enabled: next.enabled,
        channels: next.channels,
        expiringSoonDays: next.expiringSoonDays,
        sendOnExpiryDay: next.sendOnExpiryDay,
        expiredFollowUpDays: next.expiredFollowUpDays,
        expiringSoonSubject: next.expiringSoonSubject,
        expiringSoonTemplate: next.expiringSoonTemplate,
        expiredSubject: next.expiredSubject,
        expiredTemplate: next.expiredTemplate,
        updatedBy: actor || null,
      },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  ).lean();

  return hydrateSettings(saved);
}

/** Convert a Date into YYYY-MM-DD in Asia/Kolkata (IST). */
export function toIstDateKey(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const y = parts.find(p => p.type === 'year')?.value;
  const m = parts.find(p => p.type === 'month')?.value;
  const day = parts.find(p => p.type === 'day')?.value;
  return y && m && day ? `${y}-${m}-${day}` : null;
}

export function diffDaysIst(targetKey, baseKey) {
  const a = Date.parse(`${targetKey}T00:00:00Z`);
  const b = Date.parse(`${baseKey}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((a - b) / 86400000);
}

export function formatIstDate(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export function renderPlanReminderTemplate(template, vars = {}) {
  const map = {
    ownerName: vars.ownerName || 'Library Owner',
    libraryName: vars.libraryName || 'your library',
    planName: vars.planName || 'Software',
    expiryDate: vars.expiryDate || '',
    daysLeft: vars.daysLeft !== undefined && vars.daysLeft !== null ? String(vars.daysLeft) : '0',
    renewUrl: vars.renewUrl || buildRenewUrl(),
  };
  return String(template || '').replace(/\{\{\s*(ownerName|libraryName|planName|expiryDate|daysLeft|renewUrl)\s*\}\}/g, (_m, k) => map[k] ?? '');
}

function resolveLibraryExpiry(sub) {
  if (!sub || !sub.status) return null;
  if (sub.status === 'trialing') return sub.trialEndsAt || sub.currentPeriodEnd || null;
  if (sub.status === 'active' || sub.status === 'expired' || sub.status === 'past_due') {
    return sub.currentPeriodEnd || sub.trialEndsAt || null;
  }
  return null;
}

function formatPlanFallback(planId) {
  const raw = String(planId || '').trim();
  if (!raw) return 'Software';
  return raw.replace(/[_-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

/**
 * Evaluate all active (non-disabled) libraries with subscriptions and send due
 * expiring-soon / expired reminders.
 *
 * Stop-on-renewal guarantee:
 * Eligibility is computed live from each library's current subscription status
 * and expiry date. When a library renews, currentPeriodEnd moves forward (new
 * periodKey) and status becomes 'active', so all reminders for the old period
 * stop immediately and no expired reminder can ever fire for an active period.
 */
export async function runPlanExpiryReminderJob({
  now = new Date(),
  sendMailFn = sendMail,
  sendWhatsappFn = sendSystemWhatsapp,
  env = process.env,
} = {}) {
  try {
    const settings = await getPlanExpiryReminderSettings();
    if (!settings.enabled) {
      return { skipped: true, reason: 'disabled', processed: 0, sent: 0, failed: 0 };
    }
    if (!settings.channels.email && !settings.channels.whatsapp) {
      return { skipped: true, reason: 'no_channels_enabled', processed: 0, sent: 0, failed: 0 };
    }

    const todayKey = toIstDateKey(now);
    if (!todayKey) {
      return { skipped: true, reason: 'invalid_date', processed: 0, sent: 0, failed: 0 };
    }

    const [libraries, plans] = await Promise.all([
      Library.find({ status: { $ne: 'Disabled' }, subscription: { $ne: null } }).lean(),
      SoftwarePlan.find().lean().catch(() => []),
    ]);
    const planNameById = new Map(plans.map(p => [p.planId, p.name]));
    const renewUrl = buildRenewUrl(env);

    let processed = 0;
    let sent = 0;
    let failed = 0;

    for (const lib of libraries) {
      try {
        const sub = lib.subscription;
        const expiryRaw = resolveLibraryExpiry(sub);
        if (!expiryRaw) continue;

        const expiryDateObj = new Date(expiryRaw);
        const periodKey = toIstDateKey(expiryDateObj);
        if (!periodKey) continue;

        const daysLeft = diffDaysIst(periodKey, todayKey);
        if (daysLeft === null) continue;

        let stage = null;
        let kind = null;

        if (daysLeft > 0) {
          // Only active/trialing libraries get expiring-soon notices; never send expired when daysLeft > 0.
          if ((sub.status === 'active' || sub.status === 'trialing') && settings.expiringSoonDays.includes(daysLeft)) {
            stage = `expiring_${daysLeft}d`;
            kind = 'expiring_soon';
          }
        } else if (daysLeft === 0) {
          if (settings.sendOnExpiryDay) {
            stage = 'expired_0d';
            kind = 'expired';
          }
        } else {
          const daysPast = Math.abs(daysLeft);
          if (settings.expiredFollowUpDays.includes(daysPast)) {
            stage = `expired_${daysPast}d`;
            kind = 'expired';
          }
        }

        if (!stage || !kind) continue;

        // Deduplicate per library + billing period + stage.
        const existing = await PlanExpiryReminderLog.findOne({
          libraryId: lib.libraryId,
          periodKey,
          stage,
        }).lean();
        if (existing) continue;

        processed += 1;

        const owner = await User.findOne({
          role: 'client_admin',
          status: { $ne: 'Disabled' },
          $or: [{ tenantId: lib.libraryId }, { libraryId: lib.libraryId }],
        }).lean();

        const planId = sub.planId || lib.planId || null;
        const planName = (planId && planNameById.get(planId)) || formatPlanFallback(planId);
        const ownerName = (owner?.name || '').trim() || lib.name || 'Library Owner';
        const expiryLabel = formatIstDate(expiryDateObj);

        const vars = {
          ownerName,
          libraryName: lib.name || lib.libraryId,
          planName,
          expiryDate: expiryLabel,
          daysLeft: Math.max(0, daysLeft),
          renewUrl,
        };

        const subject = renderPlanReminderTemplate(
          kind === 'expiring_soon' ? settings.expiringSoonSubject : settings.expiredSubject,
          vars
        );
        const text = renderPlanReminderTemplate(
          kind === 'expiring_soon' ? settings.expiringSoonTemplate : settings.expiredTemplate,
          vars
        );

        const emailTo = (owner?.email || lib.contactEmail || '').trim() || null;
        const whatsappTo = owner?.mobile && (owner.mobileVerified || !emailTo) ? String(owner.mobile).trim() : null;

        const emailResult = { status: 'skipped', to: emailTo, reason: null };
        if (!settings.channels.email) {
          emailResult.reason = 'channel_disabled';
        } else if (!emailTo) {
          emailResult.reason = 'no_email';
        } else {
          try {
            const handedToSmtp = await sendMailFn({ to: emailTo, subject, text });
            emailResult.status = handedToSmtp ? 'sent' : 'logged';
          } catch (err) {
            emailResult.status = 'failed';
            emailResult.reason = String(err?.message || 'email_send_failed').slice(0, 200);
          }
        }

        const whatsappResult = { status: 'skipped', to: whatsappTo, reason: null };
        if (!settings.channels.whatsapp) {
          whatsappResult.reason = 'channel_disabled';
        } else if (!whatsappTo) {
          whatsappResult.reason = 'no_mobile';
        } else {
          try {
            const r = await sendWhatsappFn({ to: whatsappTo, text });
            if (r?.sent) {
              whatsappResult.status = 'sent';
            } else if (r?.reason === 'not_configured') {
              whatsappResult.status = 'skipped';
              whatsappResult.reason = 'not_configured';
            } else {
              whatsappResult.status = 'failed';
              whatsappResult.reason = String(r?.reason || 'whatsapp_send_failed').slice(0, 200);
            }
          } catch (err) {
            whatsappResult.status = 'failed';
            whatsappResult.reason = String(err?.message || 'whatsapp_send_failed').slice(0, 200);
          }
        }

        try {
          await PlanExpiryReminderLog.create({
            libraryId: lib.libraryId,
            libraryName: lib.name || lib.libraryId,
            ownerName,
            planName,
            periodKey,
            stage,
            kind,
            daysDelta: daysLeft,
            expiryDate: expiryLabel,
            channels: {
              email: emailResult,
              whatsapp: whatsappResult,
            },
            sentAt: now instanceof Date ? now : new Date(now),
          });
        } catch (err) {
          if (err?.code === 11000) continue; // concurrent duplicate
          throw err;
        }

        const anyDelivered =
          emailResult.status === 'sent' ||
          emailResult.status === 'logged' ||
          whatsappResult.status === 'sent';
        if (anyDelivered) sent += 1;
        else if (emailResult.status === 'failed' || whatsappResult.status === 'failed') failed += 1;
      } catch (libErr) {
        failed += 1;
        console.error(`[plan-expiry-reminders] library ${lib?.libraryId} failed:`, libErr?.message || libErr);
      }
    }

    return { skipped: false, processed, sent, failed };
  } catch (err) {
    console.error('[plan-expiry-reminders] sweep failed:', err?.message || err);
    return { skipped: false, error: String(err?.message || 'sweep_failed'), processed: 0, sent: 0, failed: 1 };
  }
}

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

async function buildSettingsPayload(settings) {
  const [emailConfigured, whatsappReady] = await Promise.all([
    emailDeliveryConfigured().catch(() => false),
    systemWhatsappReady().catch(() => false),
  ]);
  return {
    settings,
    defaults: DEFAULT_PLAN_EXPIRY_REMINDER_SETTINGS,
    channels: {
      emailConfigured: Boolean(emailConfigured),
      whatsappConfigured: systemWhatsappConfigured(),
      whatsappReady: Boolean(whatsappReady),
    },
    renewUrl: buildRenewUrl(),
  };
}

/** Super Admin routes mounted under /api/admin. */
export function createPlanExpiryRemindersRouter() {
  const r = express.Router();
  r.use(requireRole('superadmin'));

  r.get('/plan-expiry-reminders/settings', wrap(async (_req, res) => {
    const settings = await getPlanExpiryReminderSettings();
    res.json(await buildSettingsPayload(settings));
  }));

  r.put('/plan-expiry-reminders/settings', wrap(async (req, res) => {
    const settings = await updatePlanExpiryReminderSettings(req.body || {}, req.user?.email || null);
    await audit(req, 'plan_expiry_reminders.update', {
      target: 'plan_expiry_reminders',
      detail: {
        enabled: settings.enabled,
        channels: settings.channels,
        expiringSoonDays: settings.expiringSoonDays,
        sendOnExpiryDay: settings.sendOnExpiryDay,
        expiredFollowUpDays: settings.expiredFollowUpDays,
      },
    });
    res.json(await buildSettingsPayload(settings));
  }));

  r.get('/plan-expiry-reminders/logs', wrap(async (req, res) => {
    const rawLimit = Number(req.query.limit || 50);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(200, Math.round(rawLimit))) : 50;
    const [logs, total] = await Promise.all([
      PlanExpiryReminderLog.find().sort({ sentAt: -1, createdAt: -1 }).limit(limit).lean(),
      PlanExpiryReminderLog.countDocuments(),
    ]);
    res.json({
      logs: logs.map(l => ({
        id: String(l._id),
        libraryId: l.libraryId,
        libraryName: l.libraryName,
        ownerName: l.ownerName,
        planName: l.planName,
        periodKey: l.periodKey,
        stage: l.stage,
        kind: l.kind,
        daysDelta: l.daysDelta,
        expiryDate: l.expiryDate,
        channels: l.channels,
        sentAt: l.sentAt,
      })),
      total,
    });
  }));

  return r;
}
