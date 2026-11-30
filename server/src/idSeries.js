// Per-library student / receipt ID series: settings helper, atomic allocate, preview.
import express from 'express';
import mongoose from 'mongoose';
import { Settings, models } from './models.js';
import { staffContext } from './staffAccess.js';
import {
  normalizeIdSeries,
  idSeriesValidationError,
  idSeriesChanged,
  formatStudentId,
  formatReceiptId,
  previewIdSeries,
  nextSeriesNumber,
  counterScope,
  studentIdList,
  receiptIdList,
  branchCodeOf,
  ID_SERIES_MODE_CUSTOM,
} from '../../src/utils/idSeries.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const counterSchema = new mongoose.Schema({
  tenantId: { type: String, required: true },
  kind: { type: String, required: true },
  next: { type: Number, required: true, default: 1 },
  prefix: String,
  mode: String,
}, { timestamps: true });
counterSchema.index({ tenantId: 1, kind: 1 }, { unique: true });

export const IdSeriesCounter = mongoose.models.IdSeriesCounter
  || mongoose.model('IdSeriesCounter', counterSchema);

export async function canEditIdSeries(req) {
  const ctx = await staffContext(req);
  return !!ctx.unrestricted;
}

async function loadUsedIds(tenantId) {
  const [students, archived, payments, branches] = await Promise.all([
    models.students.find({ tenantId }).select('id _key').lean(),
    models.archivedStudents.find({ tenantId }).select('id _key').lean(),
    models.payments.find({ tenantId }).select('receiptNo id _key').lean(),
    models.branches.find({ tenantId }).select('id code').lean(),
  ]);
  return {
    students: [...students, ...archived],
    payments,
    branches,
  };
}

async function counterNext(tenantId, scope) {
  const row = await IdSeriesCounter.findOne({ tenantId, kind: scope }).lean();
  return row?.next || 0;
}

export async function previewForTenant(tenantId, proposed, { branchId, year } = {}) {
  const settings = await Settings.findOne({ tenantId }).lean();
  const config = normalizeIdSeries(proposed ?? settings?.idSeries);
  const used = await loadUsedIds(tenantId);
  const y = year || new Date().getFullYear();
  const branchCode = branchCodeOf(used.branches, branchId);
  const studentScope = counterScope(config, 'student', { branchCode, year: y });
  const receiptScope = counterScope(config, 'receipt', { branchCode, year: y });
  const [studentMinFloor, receiptMinFloor] = await Promise.all([
    counterNext(tenantId, studentScope),
    counterNext(tenantId, receiptScope),
  ]);
  return previewIdSeries({
    config,
    students: used.students,
    payments: used.payments,
    branches: used.branches,
    branchId,
    year: y,
    studentMinFloor,
    receiptMinFloor,
  });
}

/**
 * Atomically reserve the next ID for this library and kind.
 * Skips numbers whose formatted ID already exists (active or archived).
 */
export async function allocateId(tenantId, kind, { branchId, year } = {}) {
  const which = kind === 'receipt' ? 'receipt' : 'student';
  const settings = await Settings.findOne({ tenantId }).lean();
  const config = normalizeIdSeries(settings?.idSeries);
  if (config.mode === ID_SERIES_MODE_CUSTOM) {
    const err = idSeriesValidationError(config);
    if (err) {
      const e = new Error(err);
      e.status = 400;
      e.code = 'id_series_invalid';
      throw e;
    }
  }
  const used = await loadUsedIds(tenantId);
  const y = year || new Date().getFullYear();
  const branchCode = branchCodeOf(used.branches, branchId);
  const scope = counterScope(config, which, { branchCode, year: y });
  const ids = which === 'receipt' ? receiptIdList(used.payments) : studentIdList(used.students);
  const format = (n) => (which === 'receipt'
    ? formatReceiptId(config, { n, year: y })
    : formatStudentId(config, { n, branchCode }));
  const usedSet = new Set(ids);

  const floor = nextSeriesNumber(ids, config, which, {
    branchCode,
    year: y,
    minFloor: await counterNext(tenantId, scope),
  });

  await IdSeriesCounter.updateOne(
    { tenantId, kind: scope },
    {
      $max: { next: floor },
      $set: { prefix: config.prefix || '', mode: config.mode },
      $setOnInsert: { tenantId, kind: scope },
    },
    { upsert: true },
  );

  for (let attempt = 0; attempt < 50; attempt++) {
    const prev = await IdSeriesCounter.findOneAndUpdate(
      { tenantId, kind: scope },
      { $inc: { next: 1 } },
      { returnDocument: 'before', lean: true },
    );
    const n = prev?.next ?? floor;
    const id = format(n);
    if (!usedSet.has(id)) {
      return { id, n, kind: which, config };
    }
  }
  const e = new Error('Could not reserve a unique ID. Please try again.');
  e.status = 409;
  e.code = 'id_series_exhausted';
  throw e;
}

/**
 * Merge idSeries on PUT /settings. Omitted field is preserved (never reset to default).
 * Only the owner or an Admin staff member may change it. Available on every plan.
 */
export async function applyIdSeriesOnSettingsPut(req, settingsBody, before) {
  const hadField = Object.prototype.hasOwnProperty.call(settingsBody || {}, 'idSeries');
  if (!hadField) {
    if (before?.idSeries) settingsBody.idSeries = before.idSeries;
    return { changed: false, config: normalizeIdSeries(before?.idSeries) };
  }
  const incoming = normalizeIdSeries(settingsBody.idSeries);
  const previous = normalizeIdSeries(before?.idSeries);
  if (!idSeriesChanged(incoming, previous) && !before?.idSeries) {
    // Explicit default on a library that never set one: store nothing extra.
    delete settingsBody.idSeries;
    return { changed: false, config: incoming };
  }
  if (!idSeriesChanged(incoming, previous)) {
    settingsBody.idSeries = before?.idSeries ? previous : incoming;
    return { changed: false, config: previous };
  }
  if (!(await canEditIdSeries(req))) {
    const err = new Error('Only the owner or an Admin can change the student and receipt ID series.');
    err.status = 403;
    err.code = 'id_series_owner_admin_only';
    throw err;
  }
  const invalid = idSeriesValidationError(incoming);
  if (invalid) {
    const err = new Error(invalid);
    err.status = 400;
    err.code = 'id_series_invalid';
    throw err;
  }
  settingsBody.idSeries = incoming.mode === ID_SERIES_MODE_CUSTOM ? incoming : { mode: 'default' };
  return { changed: true, config: incoming, previous };
}

export function proposedConfigFromQuery(query = {}) {
  if (query.mode == null && query.prefix == null && query.studentStart == null && query.receiptStart == null && query.pad == null) {
    return null; // use saved settings
  }
  return {
    mode: query.mode,
    prefix: query.prefix,
    studentStart: query.studentStart,
    receiptStart: query.receiptStart,
    pad: query.pad,
  };
}

export function createIdSeriesRouter() {
  const r = express.Router();

  r.get('/id-series/preview', wrap(async (req, res) => {
    const proposed = proposedConfigFromQuery(req.query || {});
    const preview = await previewForTenant(req.tenantId, proposed, { branchId: req.query?.branchId });
    res.json(preview);
  }));

  r.post('/id-series/allocate', wrap(async (req, res) => {
    const kind = req.body?.kind === 'receipt' ? 'receipt' : 'student';
    const allocated = await allocateId(req.tenantId, kind, { branchId: req.body?.branchId });
    res.status(201).json({ id: allocated.id, kind: allocated.kind, n: allocated.n });
  }));

  return r;
}
