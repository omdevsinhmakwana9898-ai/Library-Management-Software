/**
 * Per-library student and receipt ID series.
 *
 * Default (software) format, unchanged:
 *   student  STU-{branchCode}-{n}     starting after 1000 (first is 1001)
 *   receipt  REC-{year}-{nnn}         3-digit pad, restarts each calendar year
 *
 * Custom format (same shared prefix, separate numbers):
 *   student  {PREFIX}-S{n}            e.g. SNK-S101
 *   receipt  {PREFIX}-R{n}            e.g. SNK-R101
 *
 * Existing IDs are never rewritten. Only newly issued IDs use the active series.
 * There is no plan or feature gate: every library can use either mode.
 */

export const ID_SERIES_MODE_DEFAULT = 'default';
export const ID_SERIES_MODE_CUSTOM = 'custom';

export const DEFAULT_STUDENT_BASE = 1000; // next default student is 1001
export const DEFAULT_RECEIPT_PAD = 3;
export const CUSTOM_DEFAULT_START = 101;
export const PREFIX_MAX_LEN = 12;
export const PAD_MAX = 6;
export const NUMBER_MAX = 999999;

const PREFIX_RE = /^[A-Z0-9]{1,12}$/;

const toInt = (v, fallback) => {
  const n = Number.parseInt(String(v ?? ''), 10);
  return Number.isFinite(n) ? n : fallback;
};

const clampInt = (v, min, max, fallback) => {
  const n = toInt(v, fallback);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

export function sanitizePrefix(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, PREFIX_MAX_LEN);
}

export function normalizeIdSeries(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const mode = src.mode === ID_SERIES_MODE_CUSTOM ? ID_SERIES_MODE_CUSTOM : ID_SERIES_MODE_DEFAULT;
  const prefix = sanitizePrefix(src.prefix);
  const studentStart = clampInt(src.studentStart, 1, NUMBER_MAX, CUSTOM_DEFAULT_START);
  const receiptStart = clampInt(src.receiptStart, 1, NUMBER_MAX, CUSTOM_DEFAULT_START);
  const pad = clampInt(src.pad, 0, PAD_MAX, 0);
  return { mode, prefix, studentStart, receiptStart, pad };
}

export function idSeriesValidationError(raw) {
  const cfg = normalizeIdSeries(raw);
  if (cfg.mode !== ID_SERIES_MODE_CUSTOM) return null;
  if (!PREFIX_RE.test(cfg.prefix)) {
    return 'Enter a prefix of 1–12 letters or numbers (for example SNK).';
  }
  return null;
}

export function formatSeriesNumber(n, pad) {
  const s = String(Math.trunc(Number(n) || 0));
  const width = Math.trunc(Number(pad) || 0);
  return width > 0 ? s.padStart(width, '0') : s;
}

export function formatStudentId(config, { n, branchCode } = {}) {
  const cfg = normalizeIdSeries(config);
  if (cfg.mode === ID_SERIES_MODE_CUSTOM) {
    return `${cfg.prefix}-S${formatSeriesNumber(n, cfg.pad)}`;
  }
  const code = String(branchCode || 'LIB').trim() || 'LIB';
  return `STU-${code}-${n}`;
}

export function formatReceiptId(config, { n, year } = {}) {
  const cfg = normalizeIdSeries(config);
  if (cfg.mode === ID_SERIES_MODE_CUSTOM) {
    return `${cfg.prefix}-R${formatSeriesNumber(n, cfg.pad)}`;
  }
  const y = year || new Date().getFullYear();
  return `REC-${y}-${String(n).padStart(DEFAULT_RECEIPT_PAD, '0')}`;
}

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function parseStudentNumber(id, config, { branchCode } = {}) {
  const cfg = normalizeIdSeries(config);
  const value = String(id || '').trim();
  if (!value) return null;
  if (cfg.mode === ID_SERIES_MODE_CUSTOM) {
    if (!cfg.prefix) return null;
    const m = value.match(new RegExp(`^${escapeRe(cfg.prefix)}-S(\\d+)$`, 'i'));
    return m ? Number.parseInt(m[1], 10) : null;
  }
  const code = String(branchCode || 'LIB').trim() || 'LIB';
  const m = value.match(new RegExp(`^STU-${escapeRe(code)}-(\\d+)$`));
  return m ? Number.parseInt(m[1], 10) : null;
}

export function parseReceiptNumber(id, config, { year } = {}) {
  const cfg = normalizeIdSeries(config);
  const value = String(id || '').trim();
  if (!value) return null;
  if (cfg.mode === ID_SERIES_MODE_CUSTOM) {
    if (!cfg.prefix) return null;
    const m = value.match(new RegExp(`^${escapeRe(cfg.prefix)}-R(\\d+)$`, 'i'));
    return m ? Number.parseInt(m[1], 10) : null;
  }
  const y = year || new Date().getFullYear();
  const m = value.match(new RegExp(`^REC-${escapeRe(String(y))}-(\\d+)$`));
  return m ? Number.parseInt(m[1], 10) : null;
}

export function studentIdList(students = []) {
  const out = [];
  for (const s of students || []) {
    if (s == null) continue;
    if (typeof s === 'string') { if (s) out.push(s); continue; }
    const id = s.id || s._key;
    if (id) out.push(String(id));
  }
  return out;
}

export function receiptIdList(payments = []) {
  const out = [];
  for (const p of payments || []) {
    if (p == null) continue;
    if (typeof p === 'string') { if (p) out.push(p); continue; }
    if (p.receiptNo) out.push(String(p.receiptNo));
    else if (p.id) out.push(String(p.id));
    else if (p._key) out.push(String(p._key));
  }
  return out;
}

export function branchCodeOf(branches = [], branchId) {
  const list = branches || [];
  const found = list.find((b) => b && b.id === branchId) || list[0];
  const code = String(found?.code || '').trim();
  return code || 'LIB';
}

function startFloor(cfg, kind) {
  if (cfg.mode === ID_SERIES_MODE_CUSTOM) {
    return kind === 'receipt' ? cfg.receiptStart : cfg.studentStart;
  }
  return kind === 'receipt' ? 1 : DEFAULT_STUDENT_BASE + 1;
}

/**
 * Next unused number in the active series, skipping any that already exist.
 * `minFloor` can include a persisted counter so we never go backwards.
 */
export function nextSeriesNumber(ids, config, kind, { branchCode, year, minFloor } = {}) {
  const cfg = normalizeIdSeries(config);
  const parse = kind === 'receipt'
    ? (id) => parseReceiptNumber(id, cfg, { year })
    : (id) => parseStudentNumber(id, cfg, { branchCode });
  let maxUsed = startFloor(cfg, kind) - 1;
  for (const id of ids || []) {
    const n = parse(id);
    if (n != null && n > maxUsed) maxUsed = n;
  }
  const floor = Math.max(startFloor(cfg, kind), toInt(minFloor, 0) || 0);
  let n = Math.max(maxUsed + 1, floor);
  const usedNums = new Set();
  for (const id of ids || []) {
    const parsed = parse(id);
    if (parsed != null) usedNums.add(parsed);
  }
  while (usedNums.has(n)) n += 1;
  return n;
}

export function counterScope(config, kind, { branchCode, year } = {}) {
  const cfg = normalizeIdSeries(config);
  if (cfg.mode === ID_SERIES_MODE_CUSTOM) {
    const which = kind === 'receipt' ? 'receipt' : 'student';
    return `${which}:custom:${cfg.prefix || '_'}`;
  }
  if (kind === 'receipt') return `receipt:${year || new Date().getFullYear()}`;
  return `student:${branchCode || 'LIB'}`;
}

export function previewIdSeries({
  config,
  students = [],
  payments = [],
  branches = [],
  branchId,
  year,
  reservedStudentIds = [],
  reservedReceiptIds = [],
  studentMinFloor,
  receiptMinFloor,
} = {}) {
  const cfg = normalizeIdSeries(config);
  const y = year || new Date().getFullYear();
  const branchCode = branchCodeOf(branches, branchId);
  const studentIds = [...studentIdList(students), ...reservedStudentIds];
  const receiptIds = [...receiptIdList(payments), ...reservedReceiptIds];
  const studentN = nextSeriesNumber(studentIds, cfg, 'student', { branchCode, year: y, minFloor: studentMinFloor });
  const receiptN = nextSeriesNumber(receiptIds, cfg, 'receipt', { branchCode, year: y, minFloor: receiptMinFloor });
  const studentId = formatStudentId(cfg, { n: studentN, branchCode });
  const receiptId = formatReceiptId(cfg, { n: receiptN, year: y });
  const studentStart = startFloor(cfg, 'student');
  const receiptStart = startFloor(cfg, 'receipt');
  const studentSkipped = studentN > studentStart && studentIds.some((id) => parseStudentNumber(id, cfg, { branchCode }) != null);
  const receiptSkipped = receiptN > receiptStart && receiptIds.some((id) => parseReceiptNumber(id, cfg, { year: y }) != null);
  const notes = [];
  if (cfg.mode === ID_SERIES_MODE_CUSTOM && cfg.prefix && studentN !== cfg.studentStart) {
    notes.push(`The next student ID is ${studentId} because earlier numbers in this series are already used.`);
  }
  if (cfg.mode === ID_SERIES_MODE_CUSTOM && cfg.prefix && receiptN !== cfg.receiptStart) {
    notes.push(`The next receipt ID is ${receiptId} because earlier numbers in this series are already used.`);
  }
  return {
    config: cfg,
    branchCode,
    year: y,
    studentId,
    receiptId,
    studentN,
    receiptN,
    studentSkipped,
    receiptSkipped,
    notes,
    valid: cfg.mode !== ID_SERIES_MODE_CUSTOM || PREFIX_RE.test(cfg.prefix),
  };
}

export function idSeriesChanged(a, b) {
  const left = normalizeIdSeries(a);
  const right = normalizeIdSeries(b);
  return left.mode !== right.mode
    || left.prefix !== right.prefix
    || left.studentStart !== right.studentStart
    || left.receiptStart !== right.receiptStart
    || left.pad !== right.pad;
}
