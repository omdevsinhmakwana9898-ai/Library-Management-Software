import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, CheckCircle2, ChevronRight, RotateCcw, Save, SlidersHorizontal } from 'lucide-react';
import { api } from '../utils/api';

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const todayPlus = (days) => {
  const d = new Date(Date.now() + days * 864e5);
  return new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);
};

const rowStyle = { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', minWidth: 0 };
const btnStyle = { minHeight: 40, whiteSpace: 'normal' };
const banner = (tone) => ({
  margin: '10px 0 0', padding: '10px 12px', borderRadius: 10, fontSize: 14, lineHeight: 1.4, overflowWrap: 'anywhere',
  background: tone === 'error' ? '#fef2f2' : '#ecfdf5',
  border: `1px solid ${tone === 'error' ? '#fecaca' : '#a7f3d0'}`,
  color: tone === 'error' ? '#991b1b' : '#065f46',
});

/** Super Admin → Library Details: custom student limit override. */
export function StudentLimitControl({ libraryId, onChanged }) {
  const [view, setView] = useState(null);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const load = useCallback(async () => {
    try {
      const r = await api.adminStudentLimit(libraryId);
      setView(r.studentLimit);
      setValue(r.studentLimit?.override ? String(r.studentLimit.override) : '');
    } catch (e) { setMsg({ tone: 'error', text: e.message || 'Could not load the student limit' }); }
  }, [libraryId]);
  useEffect(() => { load(); }, [load]);

  const save = async (e) => {
    e.preventDefault();
    const n = Number(value);
    if (!/^d+$/.test(String(value).trim()) || !Number.isInteger(n) || n <= 0) {
      setMsg({ tone: 'error', text: 'Enter a whole number greater than 0.' });
      return;
    }
    setBusy(true); setMsg(null);
    try {
      const r = await api.adminSetStudentLimit(libraryId, n);
      setView(r.studentLimit);
      setMsg({ tone: 'ok', text: `Custom student limit saved: ${r.studentLimit.effective} students.` });
      onChanged?.();
    } catch (err) { setMsg({ tone: 'error', text: err.message }); }
    finally { setBusy(false); }
  };

  const reset = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await api.adminSetStudentLimit(libraryId, null);
      setView(r.studentLimit);
      setValue('');
      setMsg({ tone: 'ok', text: `Reset to plan default${r.studentLimit.effective ? `: ${r.studentLimit.effective} students` : ' (unlimited)'}.` });
      onChanged?.();
    } catch (err) { setMsg({ tone: 'error', text: err.message }); }
    finally { setBusy(false); }
  };

  const sourceText = !view ? '' : view.source === 'override'
    ? 'Custom override for this library'
    : view.source === 'plan' ? `Plan default${view.planName ? ` (${view.planName})` : ''}` : 'Unlimited (no plan limit)';

  return (
    <div id="sa-student-limit-control" style={{ minWidth: 0 }}>
      <p style={{ margin: '0 0 4px', fontSize: 13, color: 'var(--text-secondary)' }}>Current effective limit</p>
      <div style={{ ...rowStyle, marginBottom: 8 }}>
        <strong style={{ fontSize: 20 }} data-testid="sa-student-limit-effective">{view ? (view.effective ?? 'Unlimited') : '…'}</strong>
        {view ? (
          <span className={`badge ${view.source === 'override' ? 'badge-pending' : 'badge-open'}`} data-testid="sa-student-limit-source">{sourceText}</span>
        ) : null}
      </div>
      {view?.override ? (
        <p style={{ margin: '0 0 8px', fontSize: 13, color: 'var(--text-secondary)' }}>
          Plan default: {view.planDefault ?? 'Unlimited'}{view.planName ? ` (${view.planName})` : ''}
        </p>
      ) : null}
      <form onSubmit={save} style={{ minWidth: 0 }}>
        <label className="form-label" htmlFor="sa-student-limit-input">Custom student limit</label>
        <div style={{ ...rowStyle, marginTop: 4 }}>
          <input
            id="sa-student-limit-input"
            className="form-input"
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            placeholder={view?.planDefault ? `Plan default: ${view.planDefault}` : 'e.g. 150'}
            value={value}
            onChange={e => setValue(e.target.value)}
            style={{ flex: '1 1 140px', minWidth: 0, maxWidth: '100%' }}
          />
          <button type="submit" className="btn btn-primary btn-sm" style={btnStyle} disabled={busy || !view}>
            <Save size={16} /> {busy ? 'Saving…' : 'Save limit'}
          </button>
          {view?.override ? (
            <button type="button" className="btn btn-secondary btn-sm" style={btnStyle} disabled={busy} onClick={reset}>
              <RotateCcw size={16} /> Reset to plan default
            </button>
          ) : null}
        </div>
      </form>
      <p style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--text-tertiary)' }}>
        A custom limit replaces the plan’s student limit for this library only. Every change is stored in the audit log.
      </p>
      {msg ? <div role={msg.tone === 'error' ? 'alert' : 'status'} style={banner(msg.tone)}>{msg.text}</div> : null}
    </div>
  );
}

/** Super Admin → Library Details: manual payment confirmation / activate plan. */
export function ManualPaymentControl({ library, onDone }) {
  const libraryId = library.libraryId;
  const [mode, setMode] = useState('add_month');
  const [endDate, setEndDate] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const previewEnd = () => {
    if (mode === 'custom_date') return endDate ? fmtDate(`${endDate}T12:00:00+05:30`) : '—';
    const exp = library.expiry ? new Date(library.expiry) : null;
    const base = exp && exp > new Date() && exp > new Date() ? new Date(exp) : new Date();
    base.setMonth(base.getMonth() + 1);
    return fmtDate(base);
  };

  const startConfirm = (e) => {
    e.preventDefault();
    setMsg(null);
    if (mode === 'custom_date') {
      if (!endDate) { setMsg({ tone: 'error', text: 'Choose a custom end date.' }); return; }
      if (new Date(`${endDate}T23:59:59.999+05:30`) <= new Date()) { setMsg({ tone: 'error', text: 'The custom end date must be in the future.' }); return; }
    }
    setConfirming(true);
  };

  const confirm = async () => {
    setBusy(true);
    try {
      const body = { mode, paymentReference: reference.trim() || undefined, note: note.trim() || undefined };
      if (mode === 'custom_date') body.endDate = endDate;
      const r = await api.adminManualPayment(libraryId, body);
      setConfirming(false);
      setReference(''); setNote('');
      setMsg({ tone: 'ok', text: `Payment confirmed. Plan is Active until ${fmtDate(r.subscription?.currentPeriodEnd)}.` });
      await onDone?.();
    } catch (err) { setMsg({ tone: 'error', text: err.message }); setConfirming(false); }
    finally { setBusy(false); }
  };

  const seg = (active) => ({
    ...btnStyle, flex: '1 1 130px', minWidth: 0,
    ...(active ? {} : { opacity: 0.85 }),
  });

  return (
    <div id="sa-manual-payment-control" style={{ minWidth: 0 }}>
      <div style={{ ...rowStyle, marginBottom: 10 }}>
        <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>Now:</span>
        <strong data-testid="sa-manual-current-status">{library.subscriptionLabel || '—'}</strong>
        <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>· ends {fmtDate(library.expiry)}</span>
      </div>
      <form onSubmit={startConfirm} style={{ minWidth: 0 }}>
        <div role="radiogroup" aria-label="Activation mode" style={{ ...rowStyle, marginBottom: 10 }}>
          <button type="button" role="radio" aria-checked={mode === 'add_month'} className={`btn btn-sm ${mode === 'add_month' ? 'btn-primary' : 'btn-secondary'}`} style={seg(mode === 'add_month')} onClick={() => setMode('add_month')}>+1 Month</button>
          <button type="button" role="radio" aria-checked={mode === 'custom_date'} className={`btn btn-sm ${mode === 'custom_date' ? 'btn-primary' : 'btn-secondary'}`} style={seg(mode === 'custom_date')} onClick={() => setMode('custom_date')}>Custom End Date</button>
        </div>
        {mode === 'custom_date' ? (
          <div style={{ marginBottom: 10, minWidth: 0 }}>
            <label className="form-label" htmlFor="sa-manual-end-date">New plan end date</label>
            <input id="sa-manual-end-date" className="form-input" type="date" min={todayPlus(1)} value={endDate} onChange={e => setEndDate(e.target.value)} style={{ marginTop: 4, maxWidth: '100%', minWidth: 0 }} />
          </div>
        ) : (
          <p style={{ margin: '0 0 10px', fontSize: 13, color: 'var(--text-secondary)' }}>
            Adds one month from the current end date, or from today if the plan has expired.
          </p>
        )}
        <div style={{ marginBottom: 10, minWidth: 0 }}>
          <label className="form-label" htmlFor="sa-manual-reference">Payment reference (optional)</label>
          <input id="sa-manual-reference" className="form-input" maxLength={200} placeholder="Razorpay / UPI reference" value={reference} onChange={e => setReference(e.target.value)} style={{ marginTop: 4, maxWidth: '100%', minWidth: 0 }} />
        </div>
        <div style={{ marginBottom: 10, minWidth: 0 }}>
          <label className="form-label" htmlFor="sa-manual-note">Note (optional)</label>
          <input id="sa-manual-note" className="form-input" maxLength={500} placeholder="e.g. Paid by bank transfer" value={note} onChange={e => setNote(e.target.value)} style={{ marginTop: 4, maxWidth: '100%', minWidth: 0 }} />
        </div>
        <button type="submit" className="btn btn-primary" style={btnStyle} disabled={busy}>
          <CheckCircle2 size={16} /> Confirm Payment / Activate Plan
        </button>
      </form>
      {msg ? <div role={msg.tone === 'error' ? 'alert' : 'status'} style={banner(msg.tone)} data-testid="sa-manual-banner">{msg.text}</div> : null}

      {confirming && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Confirm manual payment" onClick={() => !busy && setConfirming(false)}>
          <div className="modal-content" style={{ maxWidth: 440, padding: 20, width: 'calc(100% - 24px)' }} onClick={e => e.stopPropagation()}>
            <h3 style={{ margin: '0 0 8px' }}>Activate plan for {library.name}?</h3>
            <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: '0 0 8px' }}>
              This marks the subscription <strong>Active</strong> until <strong>{previewEnd()}</strong> ({mode === 'add_month' ? '+1 month' : 'custom end date'}) and unlocks the library if it was locked. No online charge is made.
            </p>
            {reference.trim() ? <p style={{ fontSize: 13, margin: '0 0 4px' }}>Reference: {reference.trim()}</p> : null}
            {note.trim() ? <p style={{ fontSize: 13, margin: '0 0 4px' }}>Note: {note.trim()}</p> : null}
            <p style={{ fontSize: 12, color: 'var(--text-tertiary)', margin: '4px 0 0' }}>This action is stored in the audit log.</p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap', marginTop: 16 }}>
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={confirm}>{busy ? 'Activating…' : 'Yes, activate plan'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Full-page Super Admin view opened from the "Limit & Manual Payment" button on
 * Library Details. Covers the whole viewport; the confirmation dialog (z-index
 * 1000) still renders above it.
 */
export function LimitPaymentPage({ library, onBack, onChanged }) {
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.scrollTo(0, 0);
    return () => { document.body.style.overflow = prev; };
  }, []);
  const page = (
    <div
      id="sa-limit-payment-page"
      role="dialog"
      aria-modal="true"
      aria-label="Limit & Manual Payment"
      style={{ position: 'fixed', inset: 0, zIndex: 900, background: '#f8fafc', overflowY: 'auto', overflowX: 'hidden', WebkitOverflowScrolling: 'touch' }}
    >
      <header style={{ position: 'sticky', top: 0, zIndex: 2, background: '#ffffff', borderBottom: '1px solid #e2e8f0', padding: '10px 12px', display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onBack} style={{ minHeight: 40, flex: '0 0 auto' }} aria-label="Back to library details">
          <ArrowLeft size={16} /> Back
        </button>
        <div style={{ minWidth: 0, flex: '1 1 auto' }}>
          <div style={{ fontSize: 16, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Limit &amp; Manual Payment</div>
          <div style={{ fontSize: 13, color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{library.name}</div>
        </div>
      </header>
      <div style={{ maxWidth: 760, margin: '0 auto', padding: '14px 12px 32px', display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0, boxSizing: 'border-box' }}>
        <section className="premium-card sa-record-section" style={{ minWidth: 0 }}>
          <h3 className="sa-record-section-title">Student Limit</h3>
          <div className="sa-record-facts">
            <StudentLimitControl libraryId={library.libraryId} onChanged={onChanged} />
          </div>
        </section>
        <section className="premium-card sa-record-section" style={{ minWidth: 0 }}>
          <h3 className="sa-record-section-title">Manual Payment Confirmation / Activate Plan</h3>
          <div className="sa-record-facts">
            <ManualPaymentControl library={library} onDone={onChanged} />
          </div>
        </section>
      </div>
    </div>
  );
  return createPortal(page, document.body);
}

/** Compact entry button shown on Library Details. */
export function LimitPaymentEntry({ libraryId, onOpen }) {
  const [view, setView] = useState(null);
  useEffect(() => {
    let cancel = false;
    api.adminStudentLimit(libraryId).then(r => { if (!cancel) setView(r.studentLimit); }).catch(() => { if (!cancel) setView(null); });
    return () => { cancel = true; };
  }, [libraryId]);
  const summary = view
    ? (view.effective == null ? 'Unlimited students' : view.effective + ' students · ' + (view.source === 'override' ? 'custom' : 'plan default'))
    : null;
  return (
    <div id="sa-limit-payment-entry" style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
      <button
        type="button"
        className="btn btn-primary"
        onClick={onOpen}
        style={{ width: '100%', minHeight: 48, justifyContent: 'space-between', display: 'flex', alignItems: 'center', gap: 8, whiteSpace: 'normal', textAlign: 'left' }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}><SlidersHorizontal size={18} /> Limit &amp; Manual Payment</span>
        <ChevronRight size={18} style={{ flex: '0 0 auto' }} />
      </button>
      <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)', overflowWrap: 'anywhere' }}>
        {summary ? 'Current limit: ' + summary + '. ' : ''}Set a custom student limit, or confirm a manual payment and activate the plan.
      </p>
    </div>
  );
}
