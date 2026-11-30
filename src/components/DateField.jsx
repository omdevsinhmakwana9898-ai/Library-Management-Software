import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Calendar } from 'lucide-react';
import {
  applyDateMask,
  commitTypedDate,
  dateInRange,
  formatDisplayDate,
  isoDay,
  monthGrid,
  monthSelectable,
  parseDisplayDate,
  shiftMonth,
  yearOptions,
} from '../utils/dateField';
import { isIsoDate, todayIST } from '../utils/dateUtils.js';
import './DateField.css';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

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
  const [picking, setPicking] = useState(false);
  const [view, setView] = useState(() => yearMonthFrom(value));
  const [popover, setPopover] = useState({ left: 0, width: 280, placement: 'below' });
  const wrapRef = useRef(null);
  const popoverRef = useRef(null);
  const buttonRef = useRef(null);
  const inputRef = useRef(null);
  const focusedRef = useRef(false);
  const openedByPointerRef = useRef(false);
  const pendingCaretRef = useRef(null);

  useEffect(() => {
    if (!focusedRef.current) setText(formatDisplayDate(value));
  }, [value]);

  useLayoutEffect(() => {
    const el = inputRef.current;
    const pos = pendingCaretRef.current;
    if (el && pos != null) {
      el.setSelectionRange(pos, pos);
      pendingCaretRef.current = null;
    }
  }, [text]);

  useEffect(() => {
    if (!open) return undefined;
    // Size and sideways shift only — the popup is position:absolute on the field,
    // so it travels with the field on scroll without a scroll listener (which jumped).
    const place = () => {
      const el = wrapRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const gutter = 8;
      const width = Math.min(320, Math.max(Math.min(r.width, vw - gutter * 2), Math.min(280, vw - gutter * 2)));
      const minLeft = gutter - r.left;
      const maxLeft = (vw - gutter - width) - r.left;
      let left = 0;
      if (left < minLeft) left = minLeft;
      if (left > maxLeft) left = maxLeft;
      const gap = 6;
      const approxHeight = 320;
      const placement = (vh - r.bottom - gap < approxHeight && r.top - gap > vh - r.bottom - gap) ? 'above' : 'below';
      setPopover({ left, width, placement });
    };
    place();
    // Close on a tap/click outside the popover and outside the calendar icon.
    // The text input is intentionally not treated as "inside": tapping it to type
    // must close the calendar (otherwise it stays over the phone keyboard).
    const isCalendarChrome = (target) => {
      const node = target instanceof Node ? target : null;
      if (!node) return false;
      if (popoverRef.current?.contains(node)) return true;
      if (buttonRef.current?.contains(node)) return true;
      return false;
    };
    const isDateInput = (target) => {
      const node = target instanceof Node ? target : null;
      if (!node || !inputRef.current) return false;
      return inputRef.current === node || inputRef.current.contains(node);
    };
    const onDoc = (e) => {
      if (isCalendarChrome(e.target)) return;
      setOpen(false);
      setPicking(false);
      // Tapping the text field should leave it focused so the keyboard can open.
      // Tapping anywhere else closes the calendar and blurs, so the keyboard closes too.
      if (!isDateInput(e.target)) {
        const ae = document.activeElement;
        if (ae && typeof ae.blur === 'function') ae.blur();
      }
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setPicking(false);
        const ae = document.activeElement;
        if (ae && typeof ae.blur === 'function') ae.blur();
      }
    };
    window.addEventListener('resize', place);
    document.addEventListener('pointerdown', onDoc, true);
    document.addEventListener('touchstart', onDoc, true);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('resize', place);
      document.removeEventListener('pointerdown', onDoc, true);
      document.removeEventListener('touchstart', onDoc, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const applyCommit = (raw) => {
    const result = commitTypedDate(raw, { lastValid: value, min, max, allowEmpty });
    setText(result.display);
    // Keep a warning only while the shown text is not a valid in-range date.
    // After a snap-back to today's date (or any other allowed value), clear it.
    const shown = isoDay(result.iso);
    if (shown && dateInRange(shown, { min, max }) && result.display === formatDisplayDate(shown)) {
      setHint('');
    } else {
      setHint(result.hint);
    }
    if (result.iso !== value) onChange?.(result.iso);
  };

  const pickIso = (iso) => {
    if (!dateInRange(iso, { min, max })) return;
    onChange?.(iso);
    setText(formatDisplayDate(iso));
    setHint('');
    setPicking(false);
    setOpen(false);
  };

  const blurActiveInput = () => {
    const ae = document.activeElement;
    if (ae && typeof ae.blur === 'function') ae.blur();
  };

  // The calendar opens only from this icon button — never from focusing the text input.
  const openCalendar = () => {
    if (disabled) return;
    setView(yearMonthFrom(value));
    setPicking(false);
    setOpen((was) => !was);
  };

  const onIconPointerDown = (e) => {
    // preventDefault so the tap cannot refocus the text field (which would close
    // the calendar and keep the mobile keyboard open).
    e.preventDefault();
    blurActiveInput();
    openedByPointerRef.current = true;
    openCalendar();
  };

  const onIconClick = (e) => {
    if (openedByPointerRef.current) {
      openedByPointerRef.current = false;
      e.preventDefault();
      return;
    }
    blurActiveInput();
    openCalendar();
  };

  const goYear = (year) => {
    const y = Number(year);
    setView((v) => {
      const month = monthSelectable(y, v.month, { min, max }) ? v.month : (MONTHS.findIndex((_, i) => monthSelectable(y, i + 1, { min, max })) + 1 || v.month);
      return { year: y, month };
    });
  };

  const goMonth = (month) => {
    if (!monthSelectable(view.year, month, { min, max })) return;
    setView((v) => ({ ...v, month }));
    setPicking(false);
  };

  const years = yearOptions(todayIST(), { min, max });


  const cells = monthGrid(view.year, view.month);

  return (
    <div ref={wrapRef} className={`date-field${open ? ' is-open' : ''}`}>
      <div style={{ display: 'flex', alignItems: 'stretch', gap: 0 }}>
        <input
          ref={inputRef}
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
          onFocus={() => {
            focusedRef.current = true;
            // Typing uses this field; never open the calendar from focus, and
            // close it if it was already open (e.g. after the calendar icon).
            setOpen(false);
            setPicking(false);
          }}
          onPointerDown={() => {
            setOpen(false);
            setPicking(false);
          }}
          onChange={(e) => {
            const input = e.target;
            const { value: next, caret } = applyDateMask(text, input.value, input.selectionStart);
            pendingCaretRef.current = caret;
            if (next === text) {
              input.setSelectionRange(caret, caret);
            } else {
              setText(next);
            }
            const parsed = parseDisplayDate(next);
            if (parsed && dateInRange(parsed, { min, max })) {
              setHint('');
            } else if (hint) {
              // Incomplete values such as "3", "30/1", or "30/11/202" must not
              // keep a range warning. Range is checked only on a complete date.
              setHint('');
            }
          }}
          onBlur={(e) => {
            focusedRef.current = false;
            applyCommit(e.currentTarget.value);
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
              setPicking(false);
              setOpen(false);
            }
          }}
        />
        <button
          type="button"
          ref={buttonRef}
          className="date-field-calendar-btn"
          aria-label="Open calendar"
          aria-expanded={open}
          disabled={disabled}
          onPointerDown={onIconPointerDown}
          onMouseDown={(e) => e.preventDefault()}
          onClick={onIconClick}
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
      {open ? (
          <div
            ref={popoverRef}
            role="dialog"
            aria-label="Choose date"
            className={`date-field-cal is-${popover.placement}`}
            style={{
              left: popover.left,
              width: popover.width,
            }}
          >
            <div className="date-field-cal-nav">
              <button
                type="button"
                aria-label="Previous month"
                className="btn btn-ghost btn-sm date-field-cal-nav-btn"
                onClick={() => setView((v) => shiftMonth(v.year, v.month, -1))}
              >
                ‹
              </button>
              <button
                type="button"
                className="date-field-cal-title"
                aria-label="Choose month and year"
                aria-expanded={picking}
                onClick={() => setPicking((was) => !was)}
              >
                {MONTHS[view.month - 1]} {view.year}
              </button>
              <button
                type="button"
                aria-label="Next month"
                className="btn btn-ghost btn-sm date-field-cal-nav-btn"
                onClick={() => setView((v) => shiftMonth(v.year, v.month, 1))}
              >
                ›
              </button>
            </div>
            {picking ? (
              <div className="date-field-cal-picker">
                <label className="date-field-cal-year-label">
                  Year
                  <select
                    className="date-field-cal-year"
                    aria-label="Year"
                    value={view.year}
                    onChange={(e) => goYear(e.target.value)}
                  >
                    {years.map((y) => (
                      <option key={y} value={y}>{y}</option>
                    ))}
                  </select>
                </label>
                <div className="date-field-cal-months" role="listbox" aria-label="Month">
                  {MONTH_SHORT.map((label, i) => {
                    const month = i + 1;
                    const allowed = monthSelectable(view.year, month, { min, max });
                    const selected = month === view.month;
                    return (
                      <button
                        key={label}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        className={`date-field-cal-month${selected ? ' is-selected' : ''}`}
                        disabled={!allowed}
                        onClick={() => goMonth(month)}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <>
                <div className="date-field-cal-week">
                  {WEEKDAYS.map((d) => <div key={d} className="date-field-cal-dow">{d}</div>)}
                </div>
                <div className="date-field-cal-days">
                  {cells.map((iso, i) => {
                    if (!iso) return <div key={`e-${i}`} className="date-field-cal-empty" />;
                    const day = Number(iso.slice(8, 10));
                    const selected = iso === value;
                    const isToday = iso === todayIST();
                    const out = !dateInRange(iso, { min, max });
                    const classes = [
                      'date-field-cal-day',
                      selected ? 'is-selected' : '',
                      isToday ? 'is-today' : '',
                      out ? 'is-out' : '',
                    ].filter(Boolean).join(' ');
                    return (
                      <button
                        key={iso}
                        type="button"
                        className={classes}
                        disabled={out}
                        onClick={() => pickIso(iso)}
                        aria-label={formatDisplayDate(iso) + (isToday ? ', today' : '')}
                        aria-current={selected ? 'date' : undefined}
                      >
                        {day}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        ) : null}
    </div>
  );
}
