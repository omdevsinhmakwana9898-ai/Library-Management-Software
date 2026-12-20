import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  RELOCATE_REASON_CHIPS, EXTEND_REASON_CHIPS, activeReasonChip, reasonAfterChipTap,
} from '../src/utils/reasonChips.js';

test('relocate reason chip list matches the approved labels', () => {
  assert.deepEqual(RELOCATE_REASON_CHIPS, [
    'Student request', 'AC / fan / light issue', 'Seat upgrade / downgrade',
    'Noise / disturbance', 'Maintenance', 'Other',
  ]);
});

test('extend reason chip list matches the approved labels', () => {
  assert.deepEqual(EXTEND_REASON_CHIPS, [
    'Payment extension granted', 'Exam / medical leave', 'Library holiday / closure',
    'Late fee approved', 'Owner / Manager approval', 'Other',
  ]);
});

test('tapping a preset chip fills the reason with that label', () => {
  assert.equal(reasonAfterChipTap('Maintenance', '', RELOCATE_REASON_CHIPS), 'Maintenance');
  assert.equal(reasonAfterChipTap('Exam / medical leave', 'Payment extension granted', EXTEND_REASON_CHIPS), 'Exam / medical leave');
  assert.equal(activeReasonChip('Maintenance', RELOCATE_REASON_CHIPS), 'Maintenance');
});

test('extend default reason highlights "Payment extension granted"', () => {
  assert.equal(activeReasonChip('Payment extension granted', EXTEND_REASON_CHIPS), 'Payment extension granted');
});

test('tapping Other clears the box only when a preset was selected', () => {
  assert.equal(reasonAfterChipTap('Other', 'Student request', RELOCATE_REASON_CHIPS), '');
  assert.equal(reasonAfterChipTap('Other', '', RELOCATE_REASON_CHIPS), '');
  assert.equal(reasonAfterChipTap('Other', 'Near window please', RELOCATE_REASON_CHIPS), 'Near window please');
});

test('Other is active for custom text or after tapping Other on an empty box', () => {
  assert.equal(activeReasonChip('Near window please', RELOCATE_REASON_CHIPS), 'Other');
  assert.equal(activeReasonChip('', RELOCATE_REASON_CHIPS, true), 'Other');
  assert.equal(activeReasonChip('', RELOCATE_REASON_CHIPS, false), '');
  assert.equal(activeReasonChip('  ', RELOCATE_REASON_CHIPS, false), '');
});

test('both modals render the chips above their reason inputs', () => {
  const src = fs.readFileSync(new URL('../src/components/StudentManager.jsx', import.meta.url), 'utf8');
  const reloc = src.indexOf('chips={RELOCATE_REASON_CHIPS}');
  const relocInput = src.indexOf('value={seatChangeReason}');
  const ext = src.indexOf('chips={EXTEND_REASON_CHIPS}');
  const extInput = src.indexOf('value={extendReason}');
  assert.ok(reloc > 0 && reloc < relocInput, 'relocate chips before relocate reason input');
  assert.ok(ext > 0 && ext < extInput, 'extend chips before extend reason input');
});
