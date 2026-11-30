import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  normalizeIdSeries,
  formatStudentId,
  formatReceiptId,
  previewIdSeries,
  nextSeriesNumber,
  parseStudentNumber,
  parseReceiptNumber,
  idSeriesValidationError,
  counterScope,
  ID_SERIES_MODE_CUSTOM,
} from '../src/utils/idSeries.js';

test('default student and receipt formats match today’s software series', () => {
  const cfg = normalizeIdSeries(undefined);
  assert.equal(cfg.mode, 'default');
  assert.equal(formatStudentId(cfg, { n: 1001, branchCode: 'MAIN' }), 'STU-MAIN-1001');
  assert.equal(formatReceiptId(cfg, { n: 1, year: 2026 }), 'REC-2026-001');
  assert.equal(formatReceiptId(cfg, { n: 12, year: 2026 }), 'REC-2026-012');
  const preview = previewIdSeries({
    config: cfg,
    students: [{ id: 'STU-MAIN-1001' }, { id: 'STU-ANNEX-1040' }],
    payments: [{ receiptNo: 'REC-2026-003' }, { receiptNo: 'REC-2025-099' }],
    branches: [{ id: 'b1', code: 'MAIN' }],
    branchId: 'b1',
    year: 2026,
  });
  assert.equal(preview.studentId, 'STU-MAIN-1002');
  assert.equal(preview.receiptId, 'REC-2026-004');
});

test('default student series is per branch code and starts after 1000', () => {
  const preview = previewIdSeries({
    config: {},
    students: [],
    branches: [{ id: 'b1', code: 'LIB' }],
    branchId: 'b1',
    year: 2026,
  });
  assert.equal(preview.studentId, 'STU-LIB-1001');
  assert.equal(preview.receiptId, 'REC-2026-001');
});

test('custom series uses one shared prefix and separate S/R numbers', () => {
  const cfg = normalizeIdSeries({ mode: 'custom', prefix: 'snk', studentStart: 101, receiptStart: 101 });
  assert.equal(cfg.prefix, 'SNK');
  assert.equal(formatStudentId(cfg, { n: 101 }), 'SNK-S101');
  assert.equal(formatReceiptId(cfg, { n: 101 }), 'SNK-R101');
  const preview = previewIdSeries({ config: cfg, students: [], payments: [], year: 2026 });
  assert.equal(preview.studentId, 'SNK-S101');
  assert.equal(preview.receiptId, 'SNK-R101');
});

test('custom start that collides with existing IDs skips to the next free number', () => {
  const cfg = { mode: ID_SERIES_MODE_CUSTOM, prefix: 'SNK', studentStart: 101, receiptStart: 101 };
  const preview = previewIdSeries({
    config: cfg,
    students: [{ id: 'SNK-S101' }, { id: 'SNK-S102' }, { id: 'STU-MAIN-1001' }],
    payments: [{ receiptNo: 'SNK-R101' }, { receiptNo: 'REC-2026-001' }],
    year: 2026,
  });
  assert.equal(preview.studentId, 'SNK-S103');
  assert.equal(preview.receiptId, 'SNK-R102');
  assert.ok(preview.notes.length >= 1);
  assert.equal(parseStudentNumber('SNK-S101', cfg), 101);
  assert.equal(parseReceiptNumber('SNK-R101', cfg), 101);
  assert.equal(parseStudentNumber('STU-MAIN-1001', cfg), null);
});

test('optional zero padding is applied only to the custom number part', () => {
  const cfg = normalizeIdSeries({ mode: 'custom', prefix: 'SNK', studentStart: 5, receiptStart: 5, pad: 3 });
  assert.equal(formatStudentId(cfg, { n: 5 }), 'SNK-S005');
  assert.equal(formatReceiptId(cfg, { n: 12 }), 'SNK-R012');
  assert.equal(idSeriesValidationError({ mode: 'custom', prefix: '' }), 'Enter a prefix of 1–12 letters or numbers (for example SNK).');
  assert.equal(idSeriesValidationError({ mode: 'custom', prefix: 'SNK' }), null);
  assert.equal(idSeriesValidationError({ mode: 'default' }), null);
});

test('counter scopes stay separate for default branches/years and for the custom series', () => {
  assert.equal(counterScope({ mode: 'default' }, 'student', { branchCode: 'MAIN' }), 'student:MAIN');
  assert.equal(counterScope({ mode: 'default' }, 'receipt', { year: 2026 }), 'receipt:2026');
  assert.equal(counterScope({ mode: 'custom', prefix: 'SNK' }, 'student'), 'student:custom:SNK');
  assert.equal(counterScope({ mode: 'custom', prefix: 'SNK' }, 'receipt'), 'receipt:custom:SNK');
  assert.equal(nextSeriesNumber(['SNK-S101'], { mode: 'custom', prefix: 'SNK', studentStart: 101 }, 'student'), 102);
});

test('Library Settings exposes the ID series card with a live preview, owner/Admin only, and no plan gate', () => {
  const settings = readFileSync(new URL('../src/components/LibrarySettings.jsx', import.meta.url), 'utf8');
  const card = readFileSync(new URL('../src/components/IdSeriesSettings.jsx', import.meta.url), 'utf8');
  const ctx = readFileSync(new URL('../src/context/LibraryContext.jsx', import.meta.url), 'utf8');
  const api = readFileSync(new URL('../src/utils/api.js', import.meta.url), 'utf8');
  const server = readFileSync(new URL('../server/src/idSeries.js', import.meta.url), 'utf8');
  assert.match(settings, /canEditIdSeries/);
  assert.match(settings, /isAdminStaffRole/);
  assert.match(settings, /<IdSeriesSettings/);
  assert.doesNotMatch(settings, /idSeries.*plan|plan.*idSeries|whatsappIncluded|featureGate/);
  assert.match(card, /data-testid="id-series-settings"/);
  assert.match(card, /data-testid="id-series-preview"/);
  assert.match(card, /data-testid="id-series-next-student"/);
  assert.match(card, /data-testid="id-series-next-receipt"/);
  assert.match(card, /Use software default/);
  assert.match(card, /Custom series/);
  assert.match(card, /Existing student and receipt IDs never change/);
  assert.match(ctx, /reserveSeriesId/);
  assert.match(ctx, /api\.allocateId/);
  assert.match(ctx, /previewIdSeries/);
  assert.match(api, /allocateId:/);
  assert.match(server, /createIdSeriesRouter/);
  assert.doesNotMatch(server, /softwarePlan|whatsappIncluded|planFeature/);
});
