// Minimal dependency-free text PDF writer for confirmations and receipts.
// It is intentionally simple (Helvetica, A4, wrapped lines) but emits a valid PDF.
import { receiptReferenceText } from '../../src/utils/paymentReference.js';

/** Lines for a student fee-receipt PDF. Includes "Ref: …" when a UTR was stored. */
export function feeReceiptPdfLines(payment) {
  const lines = [
    `Receipt: ${payment?.receiptNo || payment?.id || ''}`,
    `Mode: ${payment?.method || ''}`,
    `Amount: ${payment?.netTotal ?? payment?.amount ?? ''}`,
  ];
  const ref = receiptReferenceText(payment);
  if (ref) lines.push(ref);
  return lines;
}
const PAGE_W = 595;
const PAGE_H = 842;
const LEFT = 48;
const TOP = 790;
const LEADING = 14;
const MAX_LINES = 48;

const ascii = (s) => String(s ?? '').normalize('NFKD')
  .replace(/[–—]/g, '-')
  .replace(/[’‘]/g, "'")
  .replace(/[“”]/g, '"')
  .replace(/·/g, '-')
  .replace(/₹/g, 'INR ')
  .replace(/[^\x20-\x7E]/g, '?');
const esc = (s) => ascii(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

function wrapLine(line, width = 92) {
  const text = ascii(line);
  if (text.length <= width) return [text];
  const words = text.split(/\s+/);
  const out = [];
  let cur = '';
  for (const w of words) {
    if (!cur) { cur = w; continue; }
    if ((cur + ' ' + w).length <= width) cur += ' ' + w;
    else { out.push(cur); cur = w; }
  }
  if (cur) out.push(cur);
  return out.length ? out : [''];
}

/** Branded multi-page report. Each page repeats the header and a "Page n of m" footer. */
export function reportToPdf(text, { title = 'My Library OS', subtitle = '' } = {}) {
  const header = [title, subtitle].filter(Boolean).join(' — ');
  const body = String(text || '');
  const rawLines = body.split(/\r?\n/);
  const lines = [];
  for (const line of rawLines) lines.push(...wrapLine(line, 90));
  if (!lines.length) lines.push('');
  const perPage = MAX_LINES - 3;
  const pages = [];
  for (let i = 0; i < lines.length; i += perPage) pages.push(lines.slice(i, i + perPage));
  const stamped = pages.map((pageLines, idx) => {
    const footer = `Page ${idx + 1} of ${pages.length}`;
    const block = [header, ''].concat(pageLines);
    while (block.length < MAX_LINES - 1) block.push('');
    block.push(footer);
    return block.slice(0, MAX_LINES);
  });
  return textToPdf(stamped.map(p => p.join('\n')).join('\n'), { pageBreaks: stamped.map(p => p.length) });
}

export function textToPdf(text, { pageBreaks } = {}) {
  const rawLines = String(text || '').split(/\r?\n/);
  const lines = [];
  for (const line of rawLines) lines.push(...wrapLine(line));
  if (!lines.length) lines.push('');
  const pages = [];
  for (let i = 0; i < lines.length; i += MAX_LINES) pages.push(lines.slice(i, i + MAX_LINES));

  const objects = [];
  const add = (body) => { objects.push(body); return objects.length; };
  const catalogId = add('');
  const pagesId = add('');
  const fontId = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const pageIds = [];
  for (const pageLines of pages) {
    const content = ['BT', '/F1 10 Tf', `${LEFT} ${TOP} Td`, `${LEADING} TL`]
      .concat(pageLines.map(l => `(${esc(l)}) Tj T*`))
      .concat(['ET'])
      .join('\n');
    const contentId = add(`<< /Length ${Buffer.byteLength(content, 'ascii')} >>\nstream\n${content}\nendstream`);
    const pageId = add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`);
    pageIds.push(pageId);
  }
  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf, 'ascii'));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}

// ---------------------------------------------------------------------------
// Structured software-plan payment receipt (Module 3 redesign). Zero dependencies.
// Helvetica / Helvetica-Bold, A4, uncompressed content stream.
// ---------------------------------------------------------------------------
const HW = {
  r: [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584],
  b: [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584],
};
function textWidth(str, size, bold) {
  const w = bold ? HW.b : HW.r;
  let sum = 0;
  for (const ch of ascii(str)) {
    const c = ch.charCodeAt(0);
    sum += (c >= 32 && c <= 126) ? w[c - 32] : 556;
  }
  return (sum / 1000) * size;
}
function fitText(str, size, bold, maxW) {
  let t = ascii(str);
  if (textWidth(t, size, bold) <= maxW) return t;
  while (t.length > 1 && textWidth(t + '...', size, bold) > maxW) t = t.slice(0, -1);
  return t.trimEnd() + '...';
}
const hex = (h) => {
  const n = parseInt(h.replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255].map(v => v.toFixed(3)).join(' ');
};
const f2 = (n) => Number(n).toFixed(2);

/** Low-level drawing canvas that records PDF operators. */
class Canvas {
  constructor() { this.ops = []; }
  rect(x, y, w, h, color) { this.ops.push(`${hex(color)} rg ${f2(x)} ${f2(y)} ${f2(w)} ${f2(h)} re f`); }
  line(x1, y1, x2, y2, color, width = 0.8) { this.ops.push(`${hex(color)} RG ${f2(width)} w ${f2(x1)} ${f2(y1)} m ${f2(x2)} ${f2(y2)} l S`); }
  roundRect(x, y, w, h, r, color) {
    const k = 0.5523 * r;
    this.ops.push([
      `${hex(color)} rg`,
      `${f2(x + r)} ${f2(y)} m`,
      `${f2(x + w - r)} ${f2(y)} l`,
      `${f2(x + w - r + k)} ${f2(y)} ${f2(x + w)} ${f2(y + r - k)} ${f2(x + w)} ${f2(y + r)} c`,
      `${f2(x + w)} ${f2(y + h - r)} l`,
      `${f2(x + w)} ${f2(y + h - r + k)} ${f2(x + w - r + k)} ${f2(y + h)} ${f2(x + w - r)} ${f2(y + h)} c`,
      `${f2(x + r)} ${f2(y + h)} l`,
      `${f2(x + r - k)} ${f2(y + h)} ${f2(x)} ${f2(y + h - r + k)} ${f2(x)} ${f2(y + h - r)} c`,
      `${f2(x)} ${f2(y + r)} l`,
      `${f2(x)} ${f2(y + r - k)} ${f2(x + r - k)} ${f2(y)} ${f2(x + r)} ${f2(y)} c`,
      'f',
    ].join(' '));
  }
  text(str, x, y, { size = 10, bold = false, color = '#0f172a' } = {}) {
    this.ops.push(`BT /${bold ? 'F2' : 'F1'} ${f2(size)} Tf ${hex(color)} rg ${f2(x)} ${f2(y)} Td (${esc(str)}) Tj ET`);
  }
  right(str, xRight, y, opts = {}) {
    this.text(str, xRight - textWidth(str, opts.size ?? 10, !!opts.bold), y, opts);
  }
  center(str, xMid, y, opts = {}) {
    this.text(str, xMid - textWidth(str, opts.size ?? 10, !!opts.bold) / 2, y, opts);
  }
}

function assemblePdf(content) {
  const objects = [];
  const add = (body) => { objects.push(body); return objects.length; };
  const catalogId = add('');
  const pagesId = add('');
  const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const f2id = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const contentId = add(`<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`);
  const pageId = add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2id} 0 R >> >> /Contents ${contentId} 0 R >>`);
  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageId} 0 R] /Count 1 >>`;
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

const SLATE = '#0f172a';
const MUTED = '#64748b';
const BODY = '#334155';
const LINE = '#e2e8f0';
const WASH = '#f8fafc';
const HEAD = '#f1f5f9';

/**
 * Structured software subscription receipt PDF.
 * `model` is the plain view produced by softwareReceiptModel() in payments/settlement.js:
 * { status, receiptNo, invoiceId, paidAtText, libraryName, ownerName, isTopup, planTitle,
 *   periodText, rows: [{ label, sub, amount, negative }], totalText, method, paymentId, orderRef, fallbackRef }
 */
export function buildSoftwareReceiptPdf(model = {}) {
  const c = new Canvas();
  const L = 40;
  const R = PAGE_W - 40;
  const status = String(model.status || 'paid').toLowerCase();
  const paid = status === 'paid';

  // Top accent bar
  c.rect(0, PAGE_H - 14, PAGE_W, 14, SLATE);

  // Header
  c.text('My Library OS', L, 782, { size: 22, bold: true, color: SLATE });
  c.text(model.isTopup ? 'Wallet Top-Up Payment Receipt' : 'Software Subscription Payment Receipt', L, 764, { size: 10, color: MUTED });
  const badge = paid ? 'PAID' : status.replace(/_/g, ' ').toUpperCase();
  const bw = Math.max(52, textWidth(badge, 9, true) + 22);
  c.roundRect(R - bw, 784, bw, 18, 9, paid ? '#dcfce7' : '#fef3c7');
  c.center(badge, R - bw / 2, 789.5, { size: 9, bold: true, color: paid ? '#15803d' : '#b45309' });
  c.right(model.receiptNo || model.invoiceId || '', R, 766, { size: 10, bold: true, color: SLATE });
  if (model.paidAtText) c.right(model.paidAtText, R, 752, { size: 9, color: MUTED });
  c.line(L, 738, R, 738, LINE, 1);

  // Two-column info card
  const cardTop = 720;
  const cardH = 104;
  const cardY = cardTop - cardH;
  c.rect(L, cardY, R - L, cardH, WASH);
  c.line(L, cardY, R, cardY, LINE, 0.6); c.line(L, cardTop, R, cardTop, LINE, 0.6);
  c.line(L, cardY, L, cardTop, LINE, 0.6); c.line(R, cardY, R, cardTop, LINE, 0.6);
  const mid = L + (R - L) / 2;
  c.line(mid, cardY + 12, mid, cardTop - 12, LINE, 0.6);
  const colW = mid - L - 32;
  const lx = L + 16;
  const rx = mid + 16;
  let y = cardTop - 24;
  c.text('BILLED TO', lx, y, { size: 8, bold: true, color: MUTED });
  c.text(model.isTopup ? 'TOP-UP DETAILS' : 'SUBSCRIPTION DETAILS', rx, y, { size: 8, bold: true, color: MUTED });
  y -= 20;
  c.text(fitText(model.libraryName || '', 12, true, colW), lx, y, { size: 12, bold: true, color: SLATE });
  c.text(fitText(model.planTitle || '', 12, true, colW), rx, y, { size: 12, bold: true, color: SLATE });
  y -= 18;
  if (model.ownerName) c.text(fitText(`Owner: ${model.ownerName}`, 9.5, false, colW), lx, y, { size: 9.5, color: BODY });
  c.text(fitText(model.isTopup ? 'Credited to: My Library OS wallet' : (model.periodText ? `Period: ${model.periodText}` : 'Period: -'), 9.5, false, colW), rx, y, { size: 9.5, color: BODY });
  y -= 16;
  c.text(fitText(`Invoice: ${model.invoiceId || ''}`, 9.5, false, colW), lx, y, { size: 9.5, color: BODY });
  c.text(`Status: ${paid ? 'Paid' : status.replace(/_/g, ' ')}`, rx, y, { size: 9.5, color: BODY });

  // Payment summary
  y = cardY - 34;
  c.text('PAYMENT SUMMARY', L, y, { size: 8, bold: true, color: MUTED });
  y -= 14;
  const headH = 26;
  c.rect(L, y - headH, R - L, headH, HEAD);
  c.text('Description', L + 14, y - 17, { size: 9.5, bold: true, color: BODY });
  c.right('Amount', R - 14, y - 17, { size: 9.5, bold: true, color: BODY });
  y -= headH;
  for (const row of model.rows || []) {
    const h = row.sub ? 40 : 30;
    c.text(fitText(row.label, 10.5, !!row.strong, R - L - 150), L + 14, y - (row.sub ? 17 : 19), { size: 10.5, bold: !!row.strong, color: SLATE });
    if (row.sub) c.text(fitText(row.sub, 9, false, R - L - 150), L + 14, y - 31, { size: 9, color: MUTED });
    c.right(row.amount, R - 14, y - (row.sub ? 17 : 19), { size: 10.5, color: row.negative ? '#b91c1c' : SLATE });
    y -= h;
    c.line(L, y, R, y, LINE, 0.6);
  }
  const totH = 36;
  c.rect(L, y - totH, R - L, totH, SLATE);
  c.text('Total Paid', L + 14, y - 23, { size: 12, bold: true, color: '#ffffff' });
  c.right(model.totalText || '', R - 14, y - 23, { size: 12, bold: true, color: '#ffffff' });
  y -= totH;

  // Payment details box
  y -= 34;
  c.text('PAYMENT DETAILS', L, y, { size: 8, bold: true, color: MUTED });
  y -= 14;
  const details = [
    ['Payment Method', model.method || '-'],
    [model.paymentId ? 'Payment ID' : 'Reference', model.paymentId || model.fallbackRef || '-'],
  ];
  if (model.orderRef) details.push(['Order Reference', model.orderRef]);
  const boxH = 60;
  c.rect(L, y - boxH, R - L, boxH, WASH);
  c.line(L, y - boxH, R, y - boxH, LINE, 0.6); c.line(L, y, R, y, LINE, 0.6);
  c.line(L, y - boxH, L, y, LINE, 0.6); c.line(R, y - boxH, R, y, LINE, 0.6);
  const cellW = (R - L - 32) / 3;
  details.forEach(([label, value], i) => {
    const x = L + 16 + i * cellW;
    c.text(label, x, y - 22, { size: 8.5, color: MUTED });
    c.text(fitText(value, 10, true, cellW - 10), x, y - 40, { size: 10, bold: true, color: SLATE });
  });

  // Footer
  c.line(L, 96, R, 96, LINE, 0.8);
  const notes = [
    'Subscription and renewal payments are non-refundable.',
    'Gateway fees are absorbed by My Library OS and are not added to this receipt.',
    'This is an official My Library OS software subscription receipt, not a student fee receipt.',
  ];
  notes.forEach((n, i) => c.text(n, L, 78 - i * 13, { size: 8.5, color: MUTED }));
  c.right('mylibraryos.in', R, 52, { size: 8.5, bold: true, color: MUTED });
  return assemblePdf(c.ops.join('\n'));
}
