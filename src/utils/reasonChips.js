// Pre-written reason chips for the Relocate Desk and Extend Due Date modals.

export const RELOCATE_REASON_CHIPS = [
  'Student request',
  'AC / fan / light issue',
  'Seat upgrade / downgrade',
  'Noise / disturbance',
  'Maintenance',
  'Other',
];

export const EXTEND_REASON_CHIPS = [
  'Payment extension granted',
  'Exam / medical leave',
  'Library holiday / closure',
  'Late fee approved',
  'Owner / Manager approval',
  'Other',
];

const isPreset = (chips, value) => chips.some(c => c !== 'Other' && c === String(value ?? '').trim());

/**
 * Which chip should appear active for the current reason text.
 * @param {string} value current reason text
 * @param {string[]} chips chip list (last one 'Other')
 * @param {boolean} otherChosen true once the user tapped 'Other'
 */
export function activeReasonChip(value, chips, otherChosen = false) {
  const v = String(value ?? '').trim();
  if (isPreset(chips, v)) return v;
  if (v) return 'Other';
  return otherChosen ? 'Other' : '';
}

/** New reason text after tapping a chip. 'Other' clears the box only if a preset was selected. */
export function reasonAfterChipTap(chip, value, chips) {
  if (chip === 'Other') return isPreset(chips, value) ? '' : String(value ?? '');
  return chip;
}
