import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { formatPeriodEnd } from '../src/utils/dateUtils.js';

test('formatPeriodEnd uses the calendar date, e.g. 31 Dec 2026', () => {
  assert.equal(formatPeriodEnd('2026-12-31'), '31 Dec 2026');
  assert.equal(formatPeriodEnd('2027-02-04'), '4 Feb 2027');
  assert.equal(formatPeriodEnd('2026-11-30'), '30 Nov 2026');
  assert.equal(formatPeriodEnd('2026-01-01'), '1 Jan 2026');
  assert.equal(formatPeriodEnd(''), '');
  assert.equal(formatPeriodEnd(null), '');
  assert.equal(formatPeriodEnd('2026-12-31T00:00:00Z'), '31 Dec 2026');
});

test('admission and renew show Valid until once, and do not repeat Service period', () => {
  const admit = readFileSync(new URL('../src/components/Modals/NewStudentModal.jsx', import.meta.url), 'utf8');
  const renew = readFileSync(new URL('../src/components/StudentManager.jsx', import.meta.url), 'utf8');
  const count = (src, re) => (src.match(re) || []).length;
  assert.equal(count(admit, /<PeriodValidUntil\b/), 1);
  assert.equal(count(renew, /<PeriodValidUntil\b/), 1);
  assert.equal(count(admit, /Service period:/), 0);
  assert.equal(count(renew, /Service period:/), 0);
  assert.match(admit, /Total Payable/);
  assert.match(renew, /Total Fee:/);
});
