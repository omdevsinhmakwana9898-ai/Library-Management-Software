import React from 'react';
import { Check } from 'lucide-react';

// Touch-friendly multi-select chip picker for linking one fee plan to 1+ seat types.
export const SeatTypeMultiPicker = ({ seatTypes = [], value = [], onChange, label = 'Seat Types (select one or more) *', compact = false }) => {
  const selected = Array.isArray(value) ? value : [];
  const allIds = seatTypes.map(st => st.id);
  const allOn = allIds.length > 0 && allIds.every(id => selected.includes(id));
  const toggle = (id) => onChange(selected.includes(id) ? selected.filter(x => x !== id) : [...selected, id]);

  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '6px', flexWrap: 'wrap' }}>
        <label className="form-label" style={{ fontSize: compact ? '11px' : '12px', fontWeight: 600, marginBottom: 0 }}>{label}</label>
        {seatTypes.length > 1 && (
          <button
            type="button"
            className="btn btn-ghost"
            style={{ fontSize: '11px', padding: '3px 8px', minHeight: '28px', border: '1px solid var(--border-light)' }}
            onClick={() => onChange(allOn ? [] : [...allIds])}
          >
            {allOn ? 'Clear all' : 'Select all'}
          </button>
        )}
      </div>
      {seatTypes.length === 0 ? (
        <div style={{ fontSize: '12px', color: '#dc2626' }}>No seat types available. Add a seat type first.</div>
      ) : (
        <div role="group" aria-label="Seat types" style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          {seatTypes.map(st => {
            const on = selected.includes(st.id);
            return (
              <button
                key={st.id}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(st.id)}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: '6px',
                  minHeight: '38px', padding: '6px 12px', borderRadius: '999px',
                  border: '1.5px solid ' + (on ? 'var(--brand-primary, #2563eb)' : '#cbd5e1'),
                  background: on ? '#eff6ff' : '#fff',
                  color: on ? 'var(--brand-primary, #1d4ed8)' : '#334155',
                  fontSize: '13px', fontWeight: on ? 700 : 500, cursor: 'pointer',
                  maxWidth: '100%', overflowWrap: 'anywhere', textAlign: 'left',
                }}
              >
                <span style={{
                  width: '16px', height: '16px', borderRadius: '4px', flexShrink: 0,
                  border: '1.5px solid ' + (on ? 'var(--brand-primary, #2563eb)' : '#94a3b8'),
                  background: on ? 'var(--brand-primary, #2563eb)' : '#fff',
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                }}>
                  {on && <Check size={12} color="#fff" strokeWidth={3} />}
                </span>
                <span>{st.name}{st.allocationMode ? <span style={{ fontWeight: 400, opacity: 0.75 }}> ({st.allocationMode})</span> : null}</span>
              </button>
            );
          })}
        </div>
      )}
      {seatTypes.length > 0 && selected.length === 0 && (
        <div style={{ fontSize: '11px', color: '#dc2626', marginTop: '6px' }}>Select at least one seat type.</div>
      )}
    </div>
  );
};
