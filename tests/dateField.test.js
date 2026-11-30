import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addDays } from '../src/utils/billingCycle.js';
import { validatePaidOn } from '../src/utils/dateUtils.js';
import {
  commitTypedDate,
  formatDisplayDate,
  formatTypingDate,
  parseDisplayDate,
} from '../src/utils/dateField.js';

test('parses day-first typed dates including short and dashed forms', () => {
  assert.equal(parseDisplayDate('25/11/2026'), '2026-11-25');
  assert.equal(parseDisplayDate('5/1/2026'), '2026-01-05');
  assert.equal(parseDisplayDate('25-11-2026'), '2026-11-25');
  assert.equal(parseDisplayDate('25.11.2026'), '2026-11-25');
  assert.equal(parseDisplayDate('2026-11-25'), '2026-11-25');
  assert.equal(formatDisplayDate('2026-11-25'), '25/11/2026');
  assert.equal(formatTypingDate('25112026'), '25/11/2026');
});

test('rejects impossible calendar dates such as 25/13/2026', () => {
  assert.equal(parseDisplayDate('25/13/2026'), null);
  assert.equal(parseDisplayDate('31/11/2026'), null);
  assert.equal(parseDisplayDate('29/02/2025'), null);
  assert.equal(parseDisplayDate('11/25/2026'), null); // US month-first is not accepted as 25 Nov
  assert.equal(parseDisplayDate('not a date'), null);
});

test('invalid or empty input keeps the last valid date and never silently empties', () => {
  const kept = commitTypedDate('25/13/2026', { lastValid: '2026-11-30', max: '2026-11-30' });
  assert.equal(kept.ok, false);
  assert.equal(kept.iso, '2026-11-30');
  assert.equal(kept.display, '30/11/2026');
  assert.match(kept.hint, /dd\/mm\/yyyy/);

  const cleared = commitTypedDate('', { lastValid: '2026-11-30' });
  assert.equal(cleared.ok, false);
  assert.equal(cleared.iso, '2026-11-30');
  assert.equal(cleared.display, '30/11/2026');

  const future = commitTypedDate('01/12/2026', { lastValid: '2026-11-30', max: '2026-11-30' });
  assert.equal(future.ok, false);
  assert.equal(future.iso, '2026-11-30');
  assert.match(future.hint, /allowed range/);
});

test('a typed 25/11/2026 payment date is stored as YYYY-MM-DD and does not block admission', () => {
  const today = '2026-11-30';
  const min = addDays(today, -60);
  const committed = commitTypedDate('25/11/2026', { lastValid: today, min, max: today });
  assert.equal(committed.ok, true);
  assert.equal(committed.iso, '2026-11-25');
  assert.equal(committed.display, '25/11/2026');
  assert.equal(committed.hint, '');
  assert.equal(validatePaidOn(committed.iso, today), '');
  // After a rejected typo the last valid date still passes payment-date checks
  const afterTypo = commitTypedDate('25/13/2026', { lastValid: today, min, max: today });
  assert.equal(validatePaidOn(afterTypo.iso, today), '');
});

test('admission, renewal and fee date fields use DateField and never a native type=date input', () => {
  const dateField = readFileSync(new URL('../src/components/DateField.jsx', import.meta.url), 'utf8');
  const dateFieldCss = readFileSync(new URL('../src/components/DateField.css', import.meta.url), 'utf8');
  assert.doesNotMatch(dateField, /<input[^>]*type=["']date["']/);
  assert.doesNotMatch(dateField, /showPicker/);
  assert.match(dateField, /type=["']text["']/);
  assert.match(dateField, /Open calendar/);
  assert.match(dateField, /dd\/mm\/yyyy/);
  assert.match(dateField, /import '\.\/DateField\.css'/);
  assert.match(dateField, /date-field-cal-days/);
  assert.match(dateField, /is-today/);
  assert.doesNotMatch(dateField, /gridTemplateColumns/);
  assert.match(dateFieldCss, /14\.285714%/);
  assert.match(dateFieldCss, /flex-wrap:\s*wrap/);
  assert.doesNotMatch(dateFieldCss, /grid-template-columns/);

  const admission = readFileSync(new URL('../src/components/Modals/NewStudentModal.jsx', import.meta.url), 'utf8');
  assert.match(admission, /import \{ DateField \} from ['"]\.\.\/DateField['"]/);
  assert.doesNotMatch(admission, /type=["']date["']/);
  assert.match(admission, /<DateField[\s\S]*value=\{joiningDate\}/);
  assert.match(admission, /<DateField[\s\S]*value=\{paidOn\}/);

  const students = readFileSync(new URL('../src/components/StudentManager.jsx', import.meta.url), 'utf8');
  assert.match(students, /import \{ DateField \}/);
  assert.doesNotMatch(students, /type=["']date["']/);

  const planFields = readFileSync(new URL('../src/components/PlanDurationFields.jsx', import.meta.url), 'utf8');
  assert.match(planFields, /DateField/);
  assert.doesNotMatch(planFields, /type=["']date["']/);
});
