// Public QR enquiry form. Accepts enquiries even when the library plan is locked.
import crypto from 'crypto';
import express from 'express';
import mongoose from 'mongoose';
import { Library, models, Settings } from './models.js';
import { findPlanChoice, publicEnquiryFormPayload, resolveEnquiryForm } from '../../src/utils/enquiryFormConfig.js';
import { holdsDesk } from '../../src/utils/subscriptionLifecycle.js';
import { requireRole } from './auth.js';
import { rateLimited } from './accounts.js';
import { EMAIL_RE } from './identity.js';
import { indianMobile91 } from './trialUsage.js';
import tenantGuard from './tenantGuard.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const STATUSES = ['waiting', 'admitted', 'removed'];
const GENDERS = ['male', 'female', 'other'];
const IMAGE_MAX = 500 * 1024;

const enquirySchema = new mongoose.Schema({
  tenantId: { type: String, required: true, index: true },
  name: { type: String, required: true },
  mobile: { type: String, required: true },
  email: { type: String, default: null },
  gender: { type: String, default: '' },
  preferred: { type: String, default: '' },
  branchId: { type: String, default: '' },
  sectionId: { type: String, default: '' },
  preferredSectionId: { type: String, default: '' },
  preferredSectionName: { type: String, default: '' },
  preferredSeatId: { type: String, default: '' },
  preferredSeatNo: { type: String, default: '' },
  aadhaar: { type: String, default: '' },
  photo: { type: String, default: '' },
  message: { type: String, default: '' },
  preferredPlan: { type: String, default: '' },
  seatHoldUntil: { type: Date, default: null },
  status: { type: String, enum: STATUSES, default: 'waiting', index: true },
  source: { type: String, default: 'qr' },
}, { timestamps: true });
enquirySchema.index({ tenantId: 1, mobile: 1, createdAt: -1 });
enquirySchema.index({ tenantId: 1, status: 1, seatHoldUntil: 1 });
enquirySchema.plugin(tenantGuard);
export const Enquiry = mongoose.models.Enquiry || mongoose.model('Enquiry', enquirySchema);

export function newEnquiryToken() {
  return crypto.randomBytes(16).toString('base64url');
}

export function enquiryPublicUrl(token) {
  const base = (process.env.FRONTEND_URL || process.env.APP_URL || '').replace(/\/+$/, '');
  const path = `/enquiry/${token}`;
  return base ? `${base}${path}` : path;
}

export async function ensureEnquiryToken(libraryId) {
  const lib = await Library.findOne({ libraryId }).select('enquiryToken').lean();
  if (!lib) return null;
  if (lib.enquiryToken) return lib.enquiryToken;
  for (let i = 0; i < 5; i += 1) {
    const token = newEnquiryToken();
    const updated = await Library.findOneAndUpdate(
      { libraryId, $or: [{ enquiryToken: null }, { enquiryToken: { $exists: false } }] },
      { $set: { enquiryToken: token } },
      { new: true },
    ).lean();
    if (updated?.enquiryToken) return updated.enquiryToken;
    const again = await Library.findOne({ libraryId }).select('enquiryToken').lean();
    if (again?.enquiryToken) return again.enquiryToken;
  }
  return null;
}

function pub(doc, now = Date.now()) {
  const holdMs = doc.seatHoldUntil ? new Date(doc.seatHoldUntil).getTime() : NaN;
  const seatHoldUntil = Number.isFinite(holdMs) ? new Date(holdMs).toISOString() : null;
  const seatHoldActive = Boolean(
    doc.status === 'waiting' &&
    (doc.preferredSeatId || doc.preferredSeatNo) &&
    Number.isFinite(holdMs) &&
    holdMs > now
  );
  return {
    id: String(doc._id),
    name: doc.name,
    mobile: doc.mobile,
    email: doc.email || null,
    gender: doc.gender || '',
    preferred: doc.preferred || '',
    branchId: doc.branchId || '',
    sectionId: doc.sectionId || '',
    preferredSectionId: doc.preferredSectionId || '',
    preferredSectionName: doc.preferredSectionName || '',
    preferredSeatId: doc.preferredSeatId || '',
    preferredSeatNo: doc.preferredSeatNo || '',
    seatHoldUntil,
    seatHoldActive,
    message: doc.message || '',
    preferredPlan: doc.preferredPlan || '',
    status: doc.status,
    source: doc.source || 'qr',
    createdAt: doc.createdAt,
  };
}

export function parseEnquiryImage(value, label) {
  if (value == null || value === '') return { data: '' };
  const match = String(value).match(/^data:image\/(jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return { error: `${label} must be a JPEG or WebP image` };
  const raw = match[2].replace(/\s/g, '');
  const buf = Buffer.from(raw, 'base64');
  if (!buf.length || buf.length > IMAGE_MAX) return { error: `${label} must be 500 KB or smaller` };
  const mime = match[1].toLowerCase() === 'jpg' ? 'jpeg' : match[1].toLowerCase();
  return { data: `data:image/${mime};base64,${raw}` };
}

function feePrice(plan) {
  if (Number.isFinite(Number(plan.price))) return Number(plan.price);
  const tiers = Array.isArray(plan.durationPricing) ? plan.durationPricing : [];
  const prices = tiers.map(tier => Number(tier.basePrice)).filter(n => Number.isFinite(n));
  return prices.length ? prices[0] : null;
}

export function publicFeePlan(plan) {
  if (!plan || plan.active === false || !plan.name) return null;
  return { id: String(plan.id || plan._key || plan.name), name: String(plan.name), price: feePrice(plan) };
}

const POSTER_THEMES = new Set(['classic', 'forest', 'sunset', 'ink']);

export function normalizeEnquiryPoster(input = {}) {
  const clip = (value, max) => String(value || '').trim().slice(0, max);
  const phone = clip(input.phone, 40);
  const address = clip(input.address, 180);
  return {
    heading: clip(input.heading, 80),
    message: clip(input.message, 280),
    phone,
    address,
    facilities: clip(input.facilities, 180),
    showPhone: Boolean(input.showPhone) && Boolean(phone),
    showAddress: Boolean(input.showAddress) && Boolean(address),
    showLogo: input.showLogo !== false,
    theme: POSTER_THEMES.has(input.theme) ? input.theme : 'classic',
  };
}

async function catalogue(tenantId) {
  const [plans, branches, sections, settings] = await Promise.all([
    models.plans.find({ tenantId }).lean(),
    models.branches.find({ tenantId }).select('id name').lean(),
    models.sections.find({ tenantId }).select('id name branchId').lean(),
    Settings.findOne({ tenantId }).lean(),
  ]);
  return {
    settings,
    settingsName: typeof settings?.name === 'string' ? settings.name.trim() : '',
    logo: settings?.logo || null,
    plans: plans.map(publicFeePlan).filter(Boolean),
    branches: branches.filter(b => b.id && b.name).map(b => ({ id: b.id, name: b.name })),
    sections: sections.filter(s => s.id && s.name).map(s => ({ id: s.id, name: s.name, branchId: s.branchId || '' })),
  };
}

function todayIST() {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

function isRealSeatNo(value) {
  const s = String(value || '').trim();
  return Boolean(s) && s !== 'Non-Fixed Seat' && s !== 'None';
}

/**
 * Build anonymized section-wise seat availability for the public enquiry form.
 * NEVER includes student names, phones, fees, or any private tenant data.
 */
export function buildPublicSeatSections({ branches = [], sections = [], seats = [], students = [], heldEnquiries = [], settings = null, today = todayIST(), now = Date.now() }) {
  const branchNameById = new Map(
    (branches || []).filter(b => b && b.id && b.name).map(b => [String(b.id), String(b.name)])
  );
  const activeHolders = (students || []).filter(
    (st) => st && isRealSeatNo(st.seatNo) && holdsDesk(st, settings, today)
  );
  const currentMs = now instanceof Date ? now.getTime() : Number(now);
  const activeEnquiryHolds = (heldEnquiries || []).filter((e) => {
    if (!e || (e.status && e.status !== 'waiting')) return false;
    if (!e.seatHoldUntil) return false;
    const until = new Date(e.seatHoldUntil).getTime();
    if (!Number.isFinite(until) || until <= currentMs) return false;
    return Boolean(String(e.preferredSeatId || '').trim() || String(e.preferredSeatNo || '').trim());
  });
  // Mirrors SeatMap occupancyStatusClass: maintenance -> maintenance, occupied -> male/female colour,
  // active enquiry hold -> held, otherwise vacant. Only a colour tone is exposed, never student or enquirer PII.
  const seatTone = (seat, seatId, seatName, secId, branchId) => {
    if (seat.isMaintenance || seat.status === 'maintenance') return 'maintenance';
    const holder = activeHolders.find((st) => {
      if (String(st.seatNo).trim() !== seatName) return false;
      const stBranch = String(st.branchId || '').trim();
      const stSec = String(st.sectionId || '').trim();
      if (branchId && stBranch && stBranch !== branchId) return false;
      if (secId && stSec && stSec !== secId) return false;
      return true;
    });
    if (holder) return holder.gender === 'Female' ? 'female' : 'male';
    if (seat.isDisabled || seat.status === 'unavailable') return 'blocked';
    const held = activeEnquiryHolds.find((e) => {
      const eSeatId = String(e.preferredSeatId || '').trim();
      const eSeatNo = String(e.preferredSeatNo || '').trim();
      if (eSeatId && seatId && eSeatId === seatId) return true;
      if (eSeatNo && eSeatNo === seatName) {
        const eSec = String(e.preferredSectionId || e.sectionId || '').trim();
        if (!secId || !eSec || eSec === secId) return true;
      }
      return false;
    });
    if (held) return 'held';
    return 'vacant';
  };

  const out = [];
  for (const sec of (sections || [])) {
    if (!sec || !sec.id || !sec.name) continue;
    const secId = String(sec.id);
    const branchId = String(sec.branchId || '');
    const secSeats = (seats || [])
      .filter((seat) => seat && String(seat.sectionId || '') === secId && isRealSeatNo(seat.name || seat.seatNumber))
      .map((seat) => {
        const seatName = String(seat.name || seat.seatNumber).trim();
        const seatId = String(seat.id || seat._key || `${secId}-${seatName}`);
        const tone = seatTone(seat, seatId, seatName, secId, branchId);
        return {
          id: seatId,
          name: seatName,
          seatTypeId: String(seat.seatTypeId || ''),
          status: tone === 'vacant' ? 'vacant' : (tone === 'held' ? 'held' : 'occupied'),
          tone,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

    if (secSeats.length > 0) {
      out.push({
        id: secId,
        name: String(sec.name),
        branchId,
        branchName: branchNameById.get(branchId) || '',
        seats: secSeats,
      });
    }
  }
  return out;
}

async function loadPublicSeatSections(tenantId, cat, form, { excludeMobile } = {}) {
  if (!form.showVacantSeats) return [];
  const now = new Date();
  const [seats, students, rawHolds] = await Promise.all([
    models.seats.find({ tenantId }).select('id _key name seatNumber branchId sectionId seatTypeId isMaintenance isDisabled status').lean(),
    models.students.find({ tenantId }).select('seatNo gender branchId sectionId status expiryDate joiningDate graceDaysSnapshot expiredPeriodDaysSnapshot customGraceDays').lean(),
    Enquiry.find({
      tenantId,
      status: 'waiting',
      seatHoldUntil: { $gt: now },
      $or: [{ preferredSeatId: { $ne: '' } }, { preferredSeatNo: { $ne: '' } }],
    }).select('preferredSeatId preferredSeatNo preferredSectionId sectionId status seatHoldUntil mobile').lean(),
  ]);
  const heldEnquiries = excludeMobile
    ? rawHolds.filter((e) => e.mobile !== excludeMobile)
    : rawHolds;
  const sectionPool = form.sections && form.sections.length > 0 ? form.sections : cat.sections;
  return buildPublicSeatSections({
    branches: cat.branches,
    sections: sectionPool,
    seats,
    students,
    heldEnquiries,
    settings: cat.settings,
    now: now.getTime(),
  });
}

/** Release active enquiry holds on any seats now assigned to a student (authority override / admission). */
export async function releaseEnquirySeatHolds(tenantId, entries = []) {
  const real = (entries || [])
    .map((e) => ({
      seatNo: String(e?.seatNo || '').trim(),
      sectionId: String(e?.sectionId || '').trim(),
    }))
    .filter((e) => isRealSeatNo(e.seatNo));
  if (!tenantId || real.length === 0) return 0;
  const now = new Date();
  let modified = 0;
  for (const { seatNo, sectionId } of real) {
    const filter = {
      tenantId,
      status: 'waiting',
      seatHoldUntil: { $gt: now },
      preferredSeatNo: seatNo,
    };
    if (sectionId) {
      filter.$or = [
        { preferredSectionId: sectionId },
        { preferredSectionId: '', sectionId },
        { preferredSectionId: '', sectionId: '' },
      ];
    }
    const r = await Enquiry.updateMany(filter, { $set: { seatHoldUntil: null } });
    modified += r?.modifiedCount || 0;
  }
  return modified;
}

function resolveSeatPreference(seatSections, body, fallbackSectionId) {
  const rawSecId = String(body.preferredSectionId || '').trim();
  const rawSecName = String(body.preferredSectionName || '').trim();
  const rawSeatId = String(body.preferredSeatId || '').trim();
  const rawSeatNo = String(body.preferredSeatNo || '').trim();
  if (!rawSecId && !rawSecName && !rawSeatId && !rawSeatNo) {
    return { preferredSectionId: '', preferredSectionName: '', preferredSeatId: '', preferredSeatNo: '' };
  }
  const targetSecId = rawSecId || String(fallbackSectionId || '').trim();
  let matchedSec = targetSecId ? seatSections.find(s => s.id === targetSecId) : null;
  if (!matchedSec && (rawSeatId || rawSeatNo)) {
    matchedSec = seatSections.find(s => s.seats.some(seat => (rawSeatId && seat.id === rawSeatId) || (rawSeatNo && seat.name === rawSeatNo))) || null;
  }
  if (!rawSeatId && !rawSeatNo) {
    if (!matchedSec) return { preferredSectionId: '', preferredSectionName: '', preferredSeatId: '', preferredSeatNo: '' };
    return { preferredSectionId: matchedSec.id, preferredSectionName: matchedSec.name, preferredSeatId: '', preferredSeatNo: '' };
  }
  if (!matchedSec) return { error: 'Selected seat was not found in this library' };
  const matchedSeat = matchedSec.seats.find(
    (seat) => (rawSeatId && seat.id === rawSeatId) || (rawSeatNo && seat.name === rawSeatNo)
  );
  if (!matchedSeat) return { error: 'Selected seat was not found in this section' };
  if (matchedSeat.status === 'held') {
    return { error: 'That seat is currently held by another enquiry. Choose a vacant seat or submit without selecting one.' };
  }
  if (matchedSeat.status !== 'vacant') {
    return { error: 'That seat is currently occupied. Choose a vacant seat or submit without selecting one.' };
  }
  return {
    preferredSectionId: matchedSec.id,
    preferredSectionName: matchedSec.name,
    preferredSeatId: matchedSeat.id,
    preferredSeatNo: matchedSeat.name,
  };
}

function pickChoice(field, options, raw, labels) {
  const value = String(raw || '').trim();
  if (!field.show) return { id: '' };
  if (options.length === 1) {
    if (value && value !== options[0].id) return { error: labels.mismatch };
    return { id: options[0].id };
  }
  if (options.length > 1) {
    if (!value) return field.required ? { error: labels.required } : { id: '' };
    if (!options.some((o) => o.id === value)) return { error: labels.required };
    return { id: value };
  }
  if (value) return { error: labels.mismatch };
  return { id: '' };
}

function resolvePlace(form, body) {
  const branch = pickChoice(form.fields.branch, form.branches, body.branchId, { required: 'Choose a branch', mismatch: 'Branch does not match this library' });
  if (branch.error) return branch;
  const forBranch = (form.sections || []).filter((s) => !s.branchId || s.branchId === 'all' || s.branchId === branch.id);
  const section = pickChoice(form.fields.section, forBranch, body.sectionId, { required: 'Choose a section', mismatch: 'Section does not match the branch' });
  if (section.error) return section;
  return { branchId: branch.id, sectionId: section.id };
}

export function createPublicEnquiryRouter() {
  const r = express.Router();

  r.get('/public/enquiry/:token', wrap(async (req, res) => {
    const lib = await Library.findOne({ enquiryToken: req.params.token, status: 'Active' }).select('libraryId name').lean();
    if (!lib) return res.status(404).json({ error: 'Enquiry link not found' });
    const cat = await catalogue(lib.libraryId);
    const form = resolveEnquiryForm(cat.settings, cat);
    const seatSections = await loadPublicSeatSections(lib.libraryId, cat, form);
    res.json({
      libraryName: cat.settingsName || lib.name,
      logo: cat.logo,
      plans: form.plan.show ? cat.plans : [],
      branches: form.fields.branch.show ? form.branches : [],
      sections: form.fields.section.show ? form.sections : [],
      seatSections,
      enquiryForm: publicEnquiryFormPayload(form),
    });
  }));

  r.post('/public/enquiry/:token', wrap(async (req, res) => {
    const token = String(req.params.token || '');
    const lib = await Library.findOne({ enquiryToken: token, status: 'Active' }).select('libraryId name').lean();
    if (!lib) return res.status(404).json({ error: 'Enquiry link not found' });
    if (rateLimited(`enquiry:${req.ip}:${token}`, 5, 10 * 60e3)) {
      return res.status(429).json({ error: 'Too many enquiries. Try again later.', code: 'rate_limited' });
    }
    const b = req.body || {};
    if (String(b.website || '').trim()) return res.json({ ok: true });

    const cat = await catalogue(lib.libraryId);
    const form = resolveEnquiryForm(cat.settings, cat);

    const name = String(b.name || '').trim();
    if (!name || name.length > 80) return res.status(400).json({ error: 'Name is required' });
    const mobile = indianMobile91(b.mobile);
    if (!mobile) return res.status(400).json({ error: 'Enter a valid Indian mobile number' });

    const emailRaw = form.fields.email.show ? String(b.email || '').trim().toLowerCase() : '';
    if (form.fields.email.show && form.fields.email.required && !emailRaw) return res.status(400).json({ error: 'Email is required' });
    if (emailRaw && !EMAIL_RE.test(emailRaw)) return res.status(400).json({ error: 'Enter a valid email address' });

    const gender = form.fields.gender.show ? String(b.gender || '').trim().toLowerCase() : '';
    if (form.fields.gender.show && form.fields.gender.required && !GENDERS.includes(gender)) {
      return res.status(400).json({ error: 'Select male, female or other' });
    }
    if (form.fields.gender.show && gender && !GENDERS.includes(gender)) {
      return res.status(400).json({ error: 'Select male, female or other' });
    }

    const message = form.fields.message.show ? String(b.message || '').trim() : '';
    if (form.fields.message.show && form.fields.message.required && !message) return res.status(400).json({ error: 'Message is required' });
    if (message.length > 500) return res.status(400).json({ error: 'Message must be 500 characters or less' });

    const place = resolvePlace(form, b);
    if (place.error) return res.status(400).json({ error: place.error });

    let aadhaar = { data: '' };
    let photo = { data: '' };
    if (form.documents.show) {
      aadhaar = parseEnquiryImage(b.aadhaar, 'Aadhaar');
      if (aadhaar.error) return res.status(400).json({ error: aadhaar.error });
      photo = parseEnquiryImage(b.photo, 'Student photo');
      if (photo.error) return res.status(400).json({ error: photo.error });
      if (form.documents.required && (!aadhaar.data || !photo.data)) {
        return res.status(400).json({ error: 'Please attach the required documents' });
      }
    }

    let preferredPlan = '';
    if (form.plan.show) {
      const rawPlan = String(b.preferredPlan || b.planId || '').trim();
      const chosen = findPlanChoice(cat.plans, rawPlan);
      if (form.plan.required && !chosen) return res.status(400).json({ error: 'Choose a membership plan' });
      if (rawPlan && !chosen) return res.status(400).json({ error: 'Choose a valid membership plan' });
      preferredPlan = chosen ? chosen.id : '';
    }

    let seatPref = { preferredSectionId: '', preferredSectionName: '', preferredSeatId: '', preferredSeatNo: '' };
    if (form.showVacantSeats) {
      const seatSections = await loadPublicSeatSections(lib.libraryId, cat, form, { excludeMobile: mobile });
      seatPref = resolveSeatPreference(seatSections, b, place.sectionId);
      if (seatPref.error) return res.status(400).json({ error: seatPref.error });
    }

    const holdMinutes = form.showVacantSeats ? Number(form.seatHoldMinutes || 0) : 0;
    const hasSeatSelection = Boolean(seatPref.preferredSeatId || seatPref.preferredSeatNo);
    const seatHoldUntil = hasSeatSelection && holdMinutes > 0
      ? new Date(Date.now() + holdMinutes * 60 * 1000)
      : null;

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const existing = await Enquiry.findOne({ tenantId: lib.libraryId, mobile, status: 'waiting', createdAt: { $gte: since } }).sort({ createdAt: -1 });
    if (existing) {
      existing.name = name;
      existing.email = emailRaw || null;
      existing.gender = gender;
      existing.branchId = place.branchId;
      existing.sectionId = place.sectionId;
      existing.message = message;
      if (form.plan.show) existing.preferredPlan = preferredPlan;
      if (form.showVacantSeats) {
        existing.preferredSectionId = seatPref.preferredSectionId;
        existing.preferredSectionName = seatPref.preferredSectionName;
        existing.preferredSeatId = seatPref.preferredSeatId;
        existing.preferredSeatNo = seatPref.preferredSeatNo;
        existing.seatHoldUntil = seatHoldUntil;
      }
      if (aadhaar.data) existing.aadhaar = aadhaar.data;
      if (photo.data) existing.photo = photo.data;
      await existing.save();
      return res.json({ ok: true });
    }
    await Enquiry.create({
      tenantId: lib.libraryId, name, mobile, email: emailRaw || null, gender,
      branchId: place.branchId, sectionId: place.sectionId,
      preferredSectionId: seatPref.preferredSectionId,
      preferredSectionName: seatPref.preferredSectionName,
      preferredSeatId: seatPref.preferredSeatId,
      preferredSeatNo: seatPref.preferredSeatNo,
      seatHoldUntil,
      aadhaar: aadhaar.data, photo: photo.data, preferredPlan,
      message, status: 'waiting', source: 'qr',
    });
    res.status(201).json({ ok: true });
  }));

  return r;
}

export function createTenantEnquiryRouter() {
  const r = express.Router();
  const owner = requireRole('client_admin', 'superadmin');

  r.get('/enquiries/count', wrap(async (req, res) => {
    const waiting = await Enquiry.countDocuments({ tenantId: req.tenantId, status: 'waiting' });
    res.json({ waiting });
  }));

  r.get('/enquiries/link', owner, wrap(async (req, res) => {
    const token = await ensureEnquiryToken(req.tenantId);
    if (!token) return res.status(404).json({ error: 'Library not found' });
    const settings = await Settings.findOne({ tenantId: req.tenantId }).select('enquiryPoster').lean();
    res.json({ token, url: enquiryPublicUrl(token), poster: normalizeEnquiryPoster(settings?.enquiryPoster || {}) });
  }));

  r.put('/enquiries/poster', owner, wrap(async (req, res) => {
    const poster = normalizeEnquiryPoster(req.body || {});
    await Settings.findOneAndUpdate(
      { tenantId: req.tenantId },
      { $set: { enquiryPoster: poster, tenantId: req.tenantId } },
      { upsert: true, new: true },
    );
    res.json({ poster });
  }));

  r.post('/enquiries/link/regenerate', owner, wrap(async (req, res) => {
    const token = newEnquiryToken();
    const lib = await Library.findOneAndUpdate({ libraryId: req.tenantId }, { $set: { enquiryToken: token } }, { new: true }).lean();
    if (!lib) return res.status(404).json({ error: 'Library not found' });
    res.json({ token, url: enquiryPublicUrl(token) });
  }));

  const staffOrOwner = requireRole('client_admin', 'superadmin', 'staff');

  r.get('/enquiries/seat-holds', wrap(async (req, res) => {
    const now = new Date();
    const items = await Enquiry.find({
      tenantId: req.tenantId,
      status: 'waiting',
      seatHoldUntil: { $gt: now },
      $or: [{ preferredSeatId: { $ne: '' } }, { preferredSeatNo: { $ne: '' } }],
    }).sort({ createdAt: -1 }).limit(200).lean();
    res.json({ items: items.map((d) => pub(d, now.getTime())) });
  }));

  r.post('/enquiries/release-seat-hold', staffOrOwner, wrap(async (req, res) => {
    const { enquiryId, seatNo, sectionId } = req.body || {};
    if (enquiryId && mongoose.isValidObjectId(enquiryId)) {
      const r1 = await Enquiry.updateOne(
        { _id: enquiryId, tenantId: req.tenantId },
        { $set: { seatHoldUntil: null } },
      );
      return res.json({ ok: true, released: r1.modifiedCount || 0 });
    }
    const released = await releaseEnquirySeatHolds(req.tenantId, [{ seatNo, sectionId }]);
    res.json({ ok: true, released });
  }));

  r.get('/enquiries', wrap(async (req, res) => {
    const status = STATUSES.includes(req.query.status) ? req.query.status : 'waiting';
    const nowMs = Date.now();
    const items = await Enquiry.find({ tenantId: req.tenantId, status }).sort({ createdAt: -1 }).limit(200).lean();
    const waiting = await Enquiry.countDocuments({ tenantId: req.tenantId, status: 'waiting' });
    res.json({ waitingCount: waiting, items: items.map((d) => pub(d, nowMs)) });
  }));

  r.patch('/enquiries/:id', staffOrOwner, wrap(async (req, res) => {
    const status = req.body?.status;
    if (!['admitted', 'removed'].includes(status)) return res.status(400).json({ error: 'Status must be admitted or removed' });
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Enquiry not found' });
    const doc = await Enquiry.findOneAndUpdate(
      { _id: req.params.id, tenantId: req.tenantId },
      { $set: { status, seatHoldUntil: null } },
      { new: true },
    ).lean();
    if (!doc) return res.status(404).json({ error: 'Enquiry not found' });
    res.json(pub(doc));
  }));

  return r;
}
