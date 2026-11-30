import React from 'react';
import { formatPeriodEnd } from '../utils/dateUtils';

/** One prominent period last date, for the totals row. Render at most once per form. */
export function PeriodValidUntil({ end }) {
  const label = formatPeriodEnd(end);
  if (!label) return null;
  return (
    <div className="period-valid-until" data-testid="period-valid-until">
      Valid until: <strong>{label}</strong>
    </div>
  );
}
