import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar } from 'lucide-react';
import {
  commitTypedDate,
  formatDisplayDate,
  formatTypingDate,
  monthGrid,
  shiftMonth,
} from '../utils/dateField';
import { isIsoDate } from '../utils/dateUtils';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function yearMonthFrom(iso, fallback = new Date()) {
  const v = String(iso || '').slice(0, 10);
  if (isIsoDate(v)) {
    const [y, m] = v.split('-').map(Number);
    return { year: y, month: m };
  }
  return { year: fallback.getFullYear(), month: fallback.getMonth() + 1 };
}

/**
 * Day/month/year text field plus our own calendar popover.
 * Do not use a native browser date input or the phone date dialog here: on
 * Android Chrome that dialog can open in text-entry mode and show "Invalid
 * format, use mm/dd/yyyy", which blocks admission.
 */
export function DateField({
  value = '',
  onChange,
  min,
  max,
  allowEmpty = false,
  className = 'form-input',
  style,
  id,
  name,
  disabled = false,
  required = false,
  'aria-label': ariaLabel,
}) {
  const [text, setText] = useState(() => formatDisplayDate(value));
  const [hint, setHint] = useState('');
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(() => yearMonthFrom(value));
  const [popover, setPopover] = useState({ top: 0, left: 0, width: 280 });
  const wrapRef = useRef(null);
  const popoverRef = useRef(null);
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current) setText(formatDisplayDate(value));
  }, [value]);

  useEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const el = wrapRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const width = Math.max(280, Math.min(320, r.width));
      let left = r.left;
      if (left + width > window.innerWidth - 8) left = Math.max(8, window.innerWidth - width - 8);
      if (left < 8) left = 8;
      let top = r.bottom + 6;
      const approxHeight = 320;
      if (top + approxHeight > window.innerHeight - 8 && r.top > approxHeight) {
        top = r.top - approxHeight - 6;
      }
      setPopover({ top, left, width });
    };
    place();
    const onDoc = (e) => {
      if (wrapRef.current?.contains(e.target)) return;
      if (popoverRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const applyCommit = (raw) => {
    const result = commitTypedDate(raw, { lastValid: value, min, max, allowEmpty });
    setText(result.display);
    setHint(result.hint);
    if (result.iso !== value) onChange?.(result.iso);
  };

  const pickIso = (iso) => {
    if (min && iso < min) return;
    if (max && iso > max) return;
    onChange?.(iso);
    setText(formatDisplayDate(iso));
    setHint('');
    setOpen(false);
  };

  const openCalendar = () => {
    if (disabled) return;
    setView(yearMonthFrom(value));
    setOpen((was) => !was);
  };

  const cells = monthGrid(view.year, view.month);

  return (
    <div ref={wrapRef} className="date-field" style={{ position: 'relative', width: '100%' }}>
      <div style={{ display: 'flex', alignItems: 'stretch', gap: 0 }}>
        <input
          type="text"
          inputMode="numeric"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="dd/mm/yyyy"
          className={className}
          style={{ ...style, flex: 1, minWidth: 0, borderTopRightRadius: 0, borderBottomRightRadius: 0 }}
          id={id}
          name={name}
          value={text}
          disabled={disabled}
          required={required}
          aria-label={ariaLabel}
          aria-invalid={hint ? 'true' : 'false'}
          aria-describedby={hint ? `${id || name || 'date'}-hint` : undefined}
          onFocus={() => { focusedRef.current = true; }}
          onChange={(e) => {
            setText(formatTypingDate(e.target.value));
            if (hint) setHint('');
          }}
          onBlur={() => {
            focusedRef.current = false;
            applyCommit(text);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              focusedRef.current = false;
              applyCommit(e.currentTarget.value);
              e.currentTarget.blur();
            }
            if (e.key === 'Escape') {
              setText(formatDisplayDate(value));
              setHint('');
              setOpen(false);
            }
          }}
        />
        <button
          type="button"
          className="date-field-calendar-btn"
          aria-label="Open calendar"
          aria-expanded={open}
          disabled={disabled}
          onMouseDown={(e) => e.preventDefault()}
          onClick={openCalendar}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            minWidth: 40,
            width: 40,
            padding: 0,
            border: '1px solid var(--border-strong, #cbd5e1)',
            borderLeft: 'none',
            borderTopRightRadius: 'var(--radius-sm, 6px)',
            borderBottomRightRadius: 'var(--radius-sm, 6px)',
            background: '#fff',
            color: 'var(--text-secondary, #475569)',
            cursor: disabled ? 'not-allowed' : 'pointer',
          }}
        >
          <Calendar size={16} aria-hidden="true" />
        </button>
      </div>
      {hint ? (
        <span
          id={`${id || name || 'date'}-hint`}
          style={{ color: '#b45309', fontSize: '11px', display: 'block', marginTop: '4px' }}
        >
          {hint}
        </span>
      ) : null}
      {open && typeof document !== 'undefined'
        ? createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label="Choose date"
            style={{
              position: 'fixed',
              top: popover.top,
              left: popover.left,
              width: popover.width,
              zIndex: 10000,
              background: '#fff',
              border: '1px solid var(--border-strong, #cbd5e1)',
              borderRadius: 10,
              boxShadow: '0 12px 40px rgba(15, 23, 42, 0.18)',
              padding: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <button
                type="button"
                aria-label="Previous month"
                className="btn btn-ghost btn-sm"
                onClick={() => setView((v) => shiftMonth(v.year, v.month, -1))}
                style={{ minWidth: 36, padding: '4px 8px' }}
              >
                ‹
              </button>
              <div style={{ fontSize: 13, fontWeight: 600 }}>
                {MONTHS[view.month - 1]} {view.year}
              </div>
              <button
                type="button"
                aria-label="Next month"
                className="btn btn-ghost btn-sm"
                onClick={() => setView((v) => shiftMonth(v.year, v.month, 1))}
                style={{ minWidth: 36, padding: '4px 8px' }}
              >
                ›
              </button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2, textAlign: 'center', fontSize: 11, color: 'var(--text-secondary, #64748b)', marginBottom: 4 }}>
              {WEEKDAYS.map((d) => <div key={d}>{d}</div>)}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2 }}>
              {cells.map((iso, i) => {
                if (!iso) return <div key={`e-${i}`} />;
                const day = Number(iso.slice(8, 10));
                const selected = iso === value;
                const out = Boolean((min && iso < min) || (max && iso > max));
                return (
                  <button
                    key={iso}
                    type="button"
                    disabled={out}
                    onClick={() => pickIso(iso)}
                    aria-label={formatDisplayDate(iso)}
                    aria-current={selected ? 'date' : undefined}
                    style={{
                      minHeight: 36,
                      border: 'none',
                      borderRadius: 8,
                      background: selected ? 'var(--brand-primary, #0f172a)' : 'transparent',
                      color: out ? '#cbd5e1' : selected ? '#fff' : 'var(--text-primary, #0f172a)',
                      fontWeight: selected ? 700 : 500,
                      fontSize: 13,
                      cursor: out ? 'not-allowed' : 'pointer',
                    }}
                  >
                    {day}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body,
        )
        : null}
    </div>
  );
}
