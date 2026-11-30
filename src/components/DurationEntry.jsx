import React from 'react';
import { NumericInput } from './NumericInput';

/**
 * Duration as a number + unit (Months or Days), with an optional second line
 * for the other unit. Calculation always applies months first, then days.
 */
export function DurationEntry({
  months = 0,
  days = 0,
  primaryUnit = 'months',
  secondLine = false,
  onChange,
  idPrefix = 'duration',
  error,
}) {
  const monthsValue = Math.max(0, parseInt(months, 10) || 0);
  const daysValue = Math.max(0, parseInt(days, 10) || 0);
  const primaryIsMonths = primaryUnit !== 'days';

  const emit = (next) => {
    onChange({
      months: monthsValue,
      days: daysValue,
      primaryUnit: primaryIsMonths ? 'months' : 'days',
      secondLine,
      ...next,
    });
  };

  const primaryValue = primaryIsMonths ? monthsValue : daysValue;
  const secondaryValue = primaryIsMonths ? daysValue : monthsValue;
  const otherUnit = primaryIsMonths ? 'days' : 'months';
  const otherLabel = primaryIsMonths ? 'Add days' : 'Add months';

  const setPrimaryValue = (raw) => {
    const n = Math.max(0, parseInt(raw, 10) || 0);
    if (primaryIsMonths) emit({ months: n });
    else emit({ days: n });
  };

  const setSecondaryValue = (raw) => {
    const n = Math.max(0, parseInt(raw, 10) || 0);
    if (primaryIsMonths) emit({ days: n });
    else emit({ months: n });
  };

  const changePrimaryUnit = (unit) => {
    if (secondLine) return;
    const n = primaryValue;
    if (unit === 'days') emit({ primaryUnit: 'days', months: 0, days: n, secondLine: false });
    else emit({ primaryUnit: 'months', months: n, days: 0, secondLine: false });
  };

  return (
    <div className="duration-entry" data-testid="duration-entry">
      <div className="duration-entry-row">
        <NumericInput
          id={`${idPrefix}-primary`}
          className="form-input"
          min={0}
          value={primaryValue}
          onChange={(e) => setPrimaryValue(e.target.value)}
          aria-label={primaryIsMonths ? 'Months' : 'Days'}
        />
        <select
          className="form-select"
          aria-label="Duration unit"
          value={primaryIsMonths ? 'months' : 'days'}
          onChange={(e) => changePrimaryUnit(e.target.value)}
          disabled={secondLine}
        >
          <option value="months">Months</option>
          <option value="days">Days</option>
        </select>
      </div>
      {secondLine && (
        <div className="duration-entry-row">
          <NumericInput
            id={`${idPrefix}-secondary`}
            className="form-input"
            min={0}
            value={secondaryValue}
            onChange={(e) => setSecondaryValue(e.target.value)}
            aria-label={primaryIsMonths ? 'Days' : 'Months'}
          />
          <select className="form-select" value={otherUnit} disabled aria-label="Additional duration unit">
            <option value="months">Months</option>
            <option value="days">Days</option>
          </select>
          <button
            type="button"
            className="btn btn-ghost"
            style={{ fontSize: '12px', padding: '6px 8px', flexShrink: 0 }}
            onClick={() => emit({
              secondLine: false,
              ...(primaryIsMonths ? { days: 0 } : { months: 0 }),
            })}
          >
            Remove
          </button>
        </div>
      )}
      {!secondLine && (
        <button
          type="button"
          className="btn btn-ghost duration-entry-add"
          data-testid={`${idPrefix}-add-other`}
          onClick={() => emit({ secondLine: true })}
        >
          + {otherLabel}
        </button>
      )}
      {error ? <span className="duration-entry-error">{error}</span> : null}
    </div>
  );
}

export const DURATION_MODES = [
  { id: 'plan', label: 'Plan duration' },
  { id: 'builder', label: 'Months + days' },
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
