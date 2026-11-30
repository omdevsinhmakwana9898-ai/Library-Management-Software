import React from 'react';
import { NumericInput } from './NumericInput';

/**
 * Add-on months and days, always visible (both default 0).
 * These stack on top of the regular plan duration.
 */
export function DurationEntry({
  months = 0,
  days = 0,
  onChange,
  idPrefix = 'addon',
  monthsLabel = 'Add months',
  daysLabel = 'Add days',
  error,
}) {
  const monthsValue = Math.max(0, parseInt(months, 10) || 0);
  const daysValue = Math.max(0, parseInt(days, 10) || 0);

  const emit = (next) => {
    onChange({
      months: monthsValue,
      days: daysValue,
      ...next,
    });
  };

  return (
    <div className="duration-entry" data-testid="duration-entry">
      <div className="duration-entry-grid">
        <div className="duration-entry-field">
          <label className="form-label" htmlFor={`${idPrefix}-months`}>{monthsLabel}</label>
          <NumericInput
            id={`${idPrefix}-months`}
            className="form-input"
            min={0}
            value={monthsValue}
            onChange={(e) => emit({ months: Math.max(0, parseInt(e.target.value, 10) || 0) })}
            aria-label={monthsLabel}
          />
        </div>
        <div className="duration-entry-field">
          <label className="form-label" htmlFor={`${idPrefix}-days`}>{daysLabel}</label>
          <NumericInput
            id={`${idPrefix}-days`}
            className="form-input"
            min={0}
            value={daysValue}
            onChange={(e) => emit({ days: Math.max(0, parseInt(e.target.value, 10) || 0) })}
            aria-label={daysLabel}
          />
        </div>
      </div>
      {error ? <span className="duration-entry-error">{error}</span> : null}
    </div>
  );
}

export const DURATION_MODES = [
  { id: 'plan', label: 'Plan duration' },
  { id: 'endDate', label: 'End date' },
];

export function DurationModeToggle({ mode, onChange, name = 'duration-mode' }) {
  return (
    <div className="duration-mode-toggle" role="tablist" aria-label="Duration mode">
      {DURATION_MODES.map((item) => (
        <label key={item.id} className={mode === item.id ? 'is-active' : ''}>
          <input
            type="radio"
            name={name}
            value={item.id}
            checked={mode === item.id}
            onChange={() => onChange(item.id)}
          />
          {item.label}
        </label>
      ))}
    </div>
  );
}
