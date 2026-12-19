
// Module 3: redesigned structured software plan receipt PDF + zero-row hiding.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setup, teardown, call, ctx } from './helpers.js';
import { SoftwareInvoice } from '../src/payments/invoices.js';
import { softwareReceiptPdf, softwareReceiptText } from '../src/payments/settlement.js';
import { textToPdf } from '../src/pdf.js';

before(async () => { await setup('software-receipt-pdf'); });
after(async () => { await teardown(); });

function pdfText(buf) {
  const f = path.join(os.tmpdir(), 'rcpt-' + Math.random().toString(36).slice(2) + '.pdf');
  fs.writeFileSync(f, buf);
  try { return execFileSync('pdftotext', ['-layout', f, '-'], { encoding: 'utf8' }); }
  finally { fs.unlinkSync(f); }
}

const standard = {
  invoiceId: 'inv_std_499', tenantId: 'lib-a', kind: 'subscription', planId: 'advanced', interval: 'month',
  amount: 499, totalMinor: 49900, baseMinor: 49900, discountMinor: 0, taxableMinor: 49900, taxMinor: 0,
  walletMinor: 0, gatewayMinor: 49900, currency: 'INR', status: 'paid', provider: 'razorpay',
  providerRef: 'plink_std', providerOrderRef: 'plink_std', providerPaymentRef: 'pay_std499',
  paidAt: new Date('2026-12-09T03:05:00Z'), receiptNo: 'RCPT-STD-499',
  periodStart: new Date('2026-12-09T03:05:00Z'), periodEnd: new Date('2027-01-09T03:05:00Z'),
};
const combo = {
  ...standard, invoiceId: 'inv_combo', receiptNo: 'RCPT-COMBO', amount: 530.1,
  baseMinor: 59900, discountMinor: 10000, taxableMinor: 49900, taxMinor: 8982, totalMinor: 58882,
  walletMinor: 20000, gatewayMinor: 38882,
};

test('standard INR 499 receipt PDF hides zero Discount/GST/Wallet rows and carries the non-refundable note', async () => {
  const pdf = await softwareReceiptPdf(standard, { name: 'Sankalp Library' }, { planName: 'Advanced', ownerName: 'Owner A' });
  assert.ok(Buffer.isBuffer(pdf));
  assert.equal(pdf.subarray(0, 8).toString('ascii'), '%PDF-1.4');
  const text = pdfText(pdf);
  assert.match(text, /My Library OS/);
  assert.match(text, /Software Subscription Payment Receipt/);
  assert.match(text, /PAID/);
  assert.match(text, /RCPT-STD-499/);
  assert.match(text, /09 Dec 2026, 08:35 AM IST/);
  assert.match(text, /Sankalp Library/);
  assert.match(text, /Advanced Plan \(Monthly\)/);
  assert.match(text, /09 Dec 2026 - 09 Jan 2027/);
  assert.match(text, /Total Paid/);
  assert.match(text, /INR 499\.00/);
  assert.match(text, /Razorpay/);
  assert.match(text, /pay_std499/);
  assert.match(text, /Subscription and renewal payments are non-refundable\./);
  assert.match(text, /mylibraryos\.in/);
  for (const hidden of ['Discount', 'GST', 'Taxable Value', 'Wallet used']) assert.ok(!text.includes(hidden), 'should hide ' + hidden);
  assert.ok(!text.includes('(lib-a)'), 'internal library id hidden');
});

test('discount + GST + wallet split receipt PDF shows those rows when > 0', async () => {
  const pdf = await softwareReceiptPdf(combo, { name: 'Sankalp Library' }, { planName: 'Advanced' });
  assert.equal(pdf.subarray(0, 8).toString('ascii'), '%PDF-1.4');
  const text = pdfText(pdf);
  for (const shown of ['Discount', 'Taxable Value', 'GST', 'Wallet used', 'Paid via Razorpay', 'Wallet + Razorpay']) assert.ok(text.includes(shown), 'should show ' + shown);
  assert.match(text, /- INR 100\.00/);
  assert.match(text, /INR 588\.82/);
  assert.match(text, /Subscription and renewal payments are non-refundable\./);
});

test('wallet top-up receipt PDF renders as Wallet Top-Up', async () => {
  const pdf = await softwareReceiptPdf({ ...standard, kind: 'topup', planId: null, interval: null, periodStart: null, periodEnd: null }, { name: 'Library A' });
  const text = pdfText(pdf);
  assert.match(text, /Wallet Top-Up/);
  assert.ok(!text.includes('Period:'));
});

test('plain-text receipt hides zero rows too and keeps payment references', () => {
  const t1 = softwareReceiptText(standard, { name: 'Library A' });
  assert.ok(!/Discount:/.test(t1) && !/GST/.test(t1) && !/Wallet used:/.test(t1));
  assert.match(t1, /Payment\/capture ID: pay_std499/);
  const t2 = softwareReceiptText(combo, { name: 'Library A' });
  assert.match(t2, /Discount: -100\.00 INR/);
  assert.match(t2, /Wallet used: 200\.00 INR/);
});

test('textToPdf stays available for backward compatibility', () => {
  assert.equal(textToPdf('hello').subarray(0, 8).toString('ascii'), '%PDF-1.4');
});

test('GET receipt?format=pdf returns the structured PDF for owner and super admin', async () => {
  await SoftwareInvoice.create(standard);
  await SoftwareInvoice.create({ ...combo, tenantId: 'lib-a' });
  for (const [p, token] of [
    ['/api/software-plan/invoices/inv_std_499/receipt?format=pdf', ctx.tokens.a],
    ['/api/admin/software-plan/invoices/inv_std_499/receipt?format=pdf', ctx.tokens.sa],
  ]) {
    const res = await fetch(ctx.base + p, { headers: { Authorization: 'Bearer ' + token } });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /application\/pdf/);
    assert.match(res.headers.get('content-disposition') || '', /receipt-RCPT-STD-499\.pdf/);
    const buf = Buffer.from(await res.arrayBuffer());
    assert.equal(buf.subarray(0, 8).toString('ascii'), '%PDF-1.4');
    const text = pdfText(buf);
    assert.match(text, /Subscription and renewal payments are non-refundable\./);
    assert.match(text, /Library A/);
    assert.ok(!text.includes('Discount'));
  }
  const res2 = await fetch(ctx.base + '/api/software-plan/invoices/inv_combo/receipt?format=pdf', { headers: { Authorization: 'Bearer ' + ctx.tokens.a } });
  const text2 = pdfText(Buffer.from(await res2.arrayBuffer()));
  for (const shown of ['Discount', 'Taxable Value', 'GST', 'Wallet used']) assert.ok(text2.includes(shown), shown);
  const other = await call('GET', '/api/software-plan/invoices/inv_std_499/receipt?format=pdf', { token: ctx.tokens.b });
  assert.equal(other.status, 404);
  const txt = await call('GET', '/api/software-plan/invoices/inv_std_499/receipt', { token: ctx.tokens.a });
  assert.equal(txt.status, 200);
  assert.match(String(txt.body), /Receipt: RCPT-STD-499/);
});
