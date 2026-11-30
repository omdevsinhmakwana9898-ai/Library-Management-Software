import React, { useMemo } from 'react';
import { Hash, Save } from 'lucide-react';
import { NumericInput } from './NumericInput';
import {
  normalizeIdSeries,
  previewIdSeries,
  idSeriesValidationError,
  ID_SERIES_MODE_CUSTOM,
  ID_SERIES_MODE_DEFAULT,
} from '../utils/idSeries.js';
import './IdSeriesSettings.css';

export function IdSeriesSettings({
  value,
  onChange,
  onSave,
  students = [],
  archivedStudents = [],
  payments = [],
  branches = [],
  branchId,
}) {
  const form = normalizeIdSeries(value);
  const preview = useMemo(
    () => previewIdSeries({
      config: form,
      students: [...students, ...archivedStudents],
      payments,
      branches,
      branchId,
    }),
    [form.mode, form.prefix, form.studentStart, form.receiptStart, form.pad, students, archivedStudents, payments, branches, branchId],
  );
  const error = form.mode === ID_SERIES_MODE_CUSTOM ? idSeriesValidationError(form) : null;

  const set = (patch) => onChange?.({ ...form, ...patch });

  const handleSave = (e) => {
    e.preventDefault();
    if (error) return;
    onSave?.(form);
  };

  return (
    <div className="premium-card id-series-card" data-testid="id-series-settings">
      <h3>
        <Hash size={18} color="var(--brand-primary)" />
        <span>Student &amp; receipt ID series</span>
      </h3>
      <p className="id-series-lead">
        Choose the software default IDs, or your own library series. Existing student and receipt IDs never change — only new admissions and receipts use this setting.
      </p>

      <form onSubmit={handleSave}>
        <div className="id-series-modes" role="radiogroup" aria-label="ID series mode">
          <label className="id-series-mode" data-active={form.mode === ID_SERIES_MODE_DEFAULT} data-testid="id-series-mode-default">
            <input
              type="radio"
              name="id-series-mode"
              value="default"
              checked={form.mode === ID_SERIES_MODE_DEFAULT}
              onChange={() => set({ mode: ID_SERIES_MODE_DEFAULT })}
            />
            <span className="id-series-mode-copy">
              <strong>Use software default</strong>
              <span>Student IDs like STU-LIB-1001 and receipts like REC-2026-001.</span>
            </span>
          </label>
          <label className="id-series-mode" data-active={form.mode === ID_SERIES_MODE_CUSTOM} data-testid="id-series-mode-custom">
            <input
              type="radio"
              name="id-series-mode"
              value="custom"
              checked={form.mode === ID_SERIES_MODE_CUSTOM}
              onChange={() => set({ mode: ID_SERIES_MODE_CUSTOM })}
            />
            <span className="id-series-mode-copy">
              <strong>Custom series</strong>
              <span>Same prefix, separate numbers — for example SNK-S101 and SNK-R101.</span>
            </span>
          </label>
        </div>

        {form.mode === ID_SERIES_MODE_CUSTOM && (
          <div className="id-series-fields">
            <div className="form-group">
              <label className="form-label" htmlFor="id-series-prefix">Shared prefix</label>
              <input
                id="id-series-prefix"
                className="form-input"
                data-testid="id-series-prefix"
                value={form.prefix}
                onChange={(e) => set({ prefix: e.target.value.toUpperCase() })}
                placeholder="SNK"
                maxLength={12}
                autoComplete="off"
              />
              <span className="id-series-hint">Letters and numbers only, up to 12 characters.</span>
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="id-series-student-start">Student starting number</label>
              <NumericInput
                id="id-series-student-start"
                className="form-input"
                data-testid="id-series-student-start"
                value={form.studentStart}
                onChange={(e) => set({ studentStart: Number(e.target.value) || 1 })}
              />
              <span className="id-series-hint">Student IDs: {form.prefix || 'PREFIX'}-S{form.studentStart}</span>
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="id-series-receipt-start">Receipt starting number</label>
              <NumericInput
                id="id-series-receipt-start"
                className="form-input"
                data-testid="id-series-receipt-start"
                value={form.receiptStart}
                onChange={(e) => set({ receiptStart: Number(e.target.value) || 1 })}
              />
              <span className="id-series-hint">Receipt IDs: {form.prefix || 'PREFIX'}-R{form.receiptStart}</span>
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="id-series-pad">Zero padding (optional)</label>
              <NumericInput
                id="id-series-pad"
                className="form-input"
                data-testid="id-series-pad"
                value={form.pad}
                onChange={(e) => set({ pad: Number(e.target.value) || 0 })}
              />
              <span className="id-series-hint">0 means no padding. 3 turns 5 into 005.</span>
            </div>
          </div>
        )}

        {error && <p className="id-series-error" data-testid="id-series-error">{error}</p>}

        <div className="id-series-preview" data-testid="id-series-preview">
          <div className="id-series-preview-title">Next IDs</div>
          <div className="id-series-preview-rows">
            <div>
              <div className="id-series-preview-label">Next student ID</div>
              <div className="id-series-preview-value" data-testid="id-series-next-student">
                {preview.valid ? preview.studentId : '—'}
              </div>
            </div>
            <div>
              <div className="id-series-preview-label">Next receipt ID</div>
              <div className="id-series-preview-value" data-testid="id-series-next-receipt">
                {preview.valid ? preview.receiptId : '—'}
              </div>
            </div>
          </div>
          {preview.notes.map((note) => (
            <p key={note} className="id-series-note">{note}</p>
          ))}
        </div>

        <button type="submit" className="btn btn-primary" data-testid="id-series-save" disabled={!!error}>
          <Save size={15} /> Save ID series
        </button>
      </form>
    </div>
  );
}
