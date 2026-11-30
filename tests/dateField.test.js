import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addDays } from '../src/utils/billingCycle.js';
import { validatePaidOn } from '../src/utils/dateUtils.js';
import {
  applyDateMask,
  caretFromDigitCount,
  commitTypedDate,
  dateInRange,
  formatDisplayDate,
  formatTypingDate,
  isoDay,
  monthGrid,
  monthSelectable,
  parseDisplayDate,
  yearOptions,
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

test('the typing mask always inserts slashes after the day and the month', () => {
  assert.equal(formatTypingDate('01122026'), '01/12/2026');
  assert.equal(formatTypingDate('0112'), '01/12');
  assert.equal(formatTypingDate('011'), '01/1');
  assert.equal(formatTypingDate('01/122026'), '01/12/2026');
  assert.equal(formatTypingDate('01/122'), '01/12/2');
  assert.equal(formatTypingDate('1/12/2026'), '1/12/2026');
  assert.equal(formatTypingDate('25-11-2026'), '25/11/2026');
  assert.equal(formatTypingDate('25.11.2026'), '25/11/2026');
  assert.equal(formatTypingDate('01122026999'), '01/12/2026');
  assert.equal(formatTypingDate('01/12/'), '01/12/');
  assert.equal(formatTypingDate('abc01xyz122026'), '01/12/2026');

  let value = '';
  let caret = 0;
  for (const ch of '01122026') {
    const raw = value + ch;
    const result = applyDateMask(value, raw, raw.length);
    value = result.value;
    caret = result.caret;
  }
  assert.equal(value, '01/12/2026');
  assert.equal(caret, 10);

  const pasted = applyDateMask('', '1/12/2026', 9);
  assert.equal(pasted.value, '1/12/2026');
  assert.equal(parseDisplayDate(pasted.value), '2026-12-01');

  const replaced = applyDateMask('30/11/2026', '01122026', 8);
  assert.equal(replaced.value, '01/12/2026');

  const afterSlash = applyDateMask('01/12/2026', '01/122026', 5);
  assert.equal(afterSlash.value, '01/12/026');
  assert.equal(afterSlash.caret, caretFromDigitCount('01/12/026', 3));

  const mid = applyDateMask('01/12/2026', '01/132/2026', 5);
  assert.equal(mid.value, '01/13/2202');
  assert.equal(mid.caret, caretFromDigitCount('01/13/2202', 4));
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



test('range is checked only on a complete dd/mm/yyyy and today is allowed', () => {
  const today = '2026-11-30';
  const joining = { lastValid: today, max: today }; // New Admission period start has max only
  for (const partial of ['3', '30', '30/1', '30/11', '30/11/2', '30/11/20', '30/11/202', formatTypingDate('3011202')]) {
    const r = commitTypedDate(partial, joining);
    assert.equal(r.ok, false, partial);
    assert.equal(r.iso, today, partial);
    assert.doesNotMatch(r.hint, /allowed range/, partial);
  }

  const typedToday = commitTypedDate('30/11/2026', joining);
  assert.equal(typedToday.ok, true);
  assert.equal(typedToday.iso, today);
  assert.equal(typedToday.display, '30/11/2026');
  assert.equal(typedToday.hint, '');

  // A later typo keeps today, so Process Admission is not blocked
  const future = commitTypedDate('01/12/2026', joining);
  assert.equal(future.ok, false);
  assert.equal(future.iso, today);
  assert.match(future.hint, /allowed range/);
  assert.equal(future.iso > today, false);
});

test('min and max are compared as local YYYY-MM-DD strings, not UTC Date objects', () => {
  const today = '2026-11-30';
  const withTime = commitTypedDate('30/11/2026', { lastValid: today, max: '2026-11-30T23:59:59.999Z' });
  assert.equal(withTime.ok, true);
  assert.equal(withTime.hint, '');
  assert.equal(isoDay('2026-11-30T18:30:00+05:30'), '2026-11-30');
  assert.equal(dateInRange(today, { max: '2026-11-30' }), true);
  assert.equal(dateInRange(today, { max: '2026-11-30T00:00:00.000Z' }), true);

  const utcMidnight = new Date('2026-11-30T00:00:00.000Z');
  const localMidnight = new Date(2026, 10, 30);
  // In IST, local midnight is 5.5 hours earlier than UTC midnight of the same date
  assert.equal(localMidnight.getTime() < utcMidnight.getTime(), true);
  assert.equal(isoDay(utcMidnight), today);
  assert.equal(isoDay(localMidnight), today);
  assert.equal(dateInRange(today, { max: utcMidnight }), true);
  assert.equal(dateInRange(today, { max: localMidnight }), true);
  assert.equal(dateInRange('2026-12-01', { max: today }), false);
});

test('each month has the correct number of days and starting weekday', () => {
  const cases = [
    // [year, month, days, Monday-first pad, first weekday]
    [2024, 2, 29, 3, 'Thu'],
    [2025, 2, 28, 5, 'Sat'],
    [2026, 4, 30, 2, 'Wed'],
    [2026, 1, 31, 3, 'Thu'],
    [2026, 12, 31, 1, 'Tue'],
    [2026, 11, 30, 6, 'Sun'],
  ];
  for (const [year, month, days, pad] of cases) {
    const cells = monthGrid(year, month);
    const leading = cells.findIndex(Boolean);
    const numbers = cells.filter(Boolean).map((iso) => Number(iso.slice(8, 10)));
    const months = new Set(cells.filter(Boolean).map((iso) => iso.slice(0, 7)));
    assert.equal(leading, pad, `${year}-${month} start pad`);
    assert.equal(numbers.at(-1), days, `${year}-${month} last day`);
    assert.equal(numbers[0], 1);
    assert.deepEqual([...months], [`${year}-${String(month).padStart(2, '0')}`]);
  }
  // Months must not reuse another month's grid
  const nov = monthGrid(2026, 11).filter(Boolean);
  const feb = monthGrid(2025, 2).filter(Boolean);
  assert.notEqual(nov.length, feb.length);
  assert.notDeepEqual(nov, feb);
});

test('year options run from 1950 to today+10 and respect min/max', () => {
  const years = yearOptions('2026-11-30');
  assert.equal(years[0], 1950);
  assert.equal(years.at(-1), 2036);
  assert.ok(years.includes(2005));
  assert.ok(years.includes(2030));
  const clamped = yearOptions('2026-11-30', { min: '2026-10-01', max: '2026-11-30' });
  assert.deepEqual(clamped, [2026]);
  assert.equal(monthSelectable(2026, 10, { min: '2026-10-01', max: '2026-11-30' }), true);
  assert.equal(monthSelectable(2026, 9, { min: '2026-10-01', max: '2026-11-30' }), false);
  assert.equal(monthSelectable(2026, 12, { min: '2026-10-01', max: '2026-11-30' }), false);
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
  assert.match(dateField, /Choose month and year/);
  assert.match(dateField, /aria-label="Year"/);
  assert.match(dateField, /dateInRange/);
  assert.match(dateField, /e\.currentTarget\.value/);
  assert.match(dateField, /pointerdown/);
  assert.match(dateField, /touchstart/);
  assert.match(dateField, /buttonRef/);
  assert.match(dateField, /The calendar opens only from this icon button/);
  assert.match(dateField, /onFocus=\{\(\) => \{[\s\S]*setOpen\(false\)/);
  assert.match(dateField, /onIconPointerDown/);
  assert.match(dateField, /blurActiveInput/);
  assert.match(dateField, /isDateInput/);
  assert.doesNotMatch(dateField, /createPortal/);
  assert.doesNotMatch(dateField, /position:\s*['"]fixed['"]/);
  assert.doesNotMatch(dateField, /addEventListener\(['"]scroll['"]/);
  assert.match(dateField, /<select/);
  assert.match(dateFieldCss, /date-field-cal-month/);
  assert.match(dateFieldCss, /min-height:\s*40px/);
  assert.match(dateFieldCss, /14\.285714%/);
  assert.match(dateFieldCss, /flex-wrap:\s*wrap/);
  assert.doesNotMatch(dateFieldCss, /grid-template-columns/);
  assert.match(dateFieldCss, /position:\s*absolute/);
  assert.match(dateFieldCss, /is-below/);
  assert.match(dateFieldCss, /is-above/);

  const admission = readFileSync(new URL('../src/components/Modals/NewStudentModal.jsx', import.meta.url), 'utf8');
  assert.match(admission, /import \{ DateField \} from ['"]\.\.\/DateField['"]/);
  assert.doesNotMatch(admission, /type=["']date["']/);
  assert.match(admission, /<DateField[\s\S]*value=\{joiningDate\}/);
  assert.match(admission, /<DateField[\s\S]*value=\{paidOn\}/);
  const joinField = admission.match(/<DateField[\s\S]*?value=\{joiningDate\}[\s\S]*?\/>/);
  assert.ok(joinField, 'joining DateField should be a self-closing tag');
  assert.match(joinField[0], /max=\{joiningDateMax\(todayStr\)\}/);
  assert.doesNotMatch(joinField[0], /max=\{todayStr\}/);
  assert.doesNotMatch(joinField[0], /\bmin=/);
  assert.doesNotMatch(admission, /Period start cannot be in the future/);
  const payField = admission.match(/<DateField[\s\S]*?value=\{paidOn\}[\s\S]*?\/>/);
  assert.ok(payField, 'payment DateField should be a self-closing tag');
  assert.match(payField[0], /max=\{todayStr\}/);
  assert.match(payField[0], /min=\{addDays\(todayStr, -60\)\}/);

  const students = readFileSync(new URL('../src/components/StudentManager.jsx', import.meta.url), 'utf8');
  assert.match(students, /import \{ DateField \}/);
  assert.doesNotMatch(students, /type=["']date["']/);
  assert.match(students, /aria-label="Start fresh from chosen date"[\s\S]*?max=\{joiningDateMax\(todayStr\)\}/);
  assert.match(students, /aria-label="Payment date"[\s\S]*?max=\{todayStr\}/);

  const planFields = readFileSync(new URL('../src/components/PlanDurationFields.jsx', import.meta.url), 'utf8');
  assert.match(planFields, /DateField/);
  assert.doesNotMatch(planFields, /type=["']date["']/);
});
