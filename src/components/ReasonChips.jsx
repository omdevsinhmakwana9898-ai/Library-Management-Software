import React from 'react';
import { activeReasonChip, reasonAfterChipTap } from '../utils/reasonChips';

/** One-tap quick-select reason chips shown above a reason input. */
export const ReasonChips = ({ chips, value, onChange, otherChosen = false, onOtherChosen, inputRef, testIdPrefix = 'reason' }) => {
  const active = activeReasonChip(value, chips, otherChosen);
  return (
    <div
      role="group"
      aria-label="Quick reason"
      data-testid={testIdPrefix + '-chips'}
      style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '8px', maxWidth: '100%' }}
    >
      {chips.map(c => {
        const isActive = active === c;
        const slug = c.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
        return (
          <button
            key={c}
            type="button"
            data-testid={testIdPrefix + '-chip-' + slug}
            aria-pressed={isActive}
            onClick={() => {
              const next = reasonAfterChipTap(c, value, chips);
              if (c === 'Other') onOtherChosen?.(true);
              else onOtherChosen?.(false);
              onChange(next);
              if (c === 'Other') {
                requestAnimationFrame(() => inputRef?.current?.focus());
              }
            }}
            style={{
              padding: '7px 13px', borderRadius: '999px', fontSize: '13px', fontWeight: 600, cursor: 'pointer',
              lineHeight: 1.25, maxWidth: '100%', whiteSpace: 'normal', textAlign: 'left',
              border: isActive ? '1px solid #2563EB' : '1px solid #E2E8F0',
              background: isActive ? '#EFF6FF' : '#fff',
              color: isActive ? '#1D4ED8' : '#334155',
            }}
          >
            {c}
          </button>
        );
      })}
    </div>
  );
};
