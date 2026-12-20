import React from 'react';
import { AlertTriangle, Clock } from 'lucide-react';
import { formatIndianMobile, formatHoldRemaining } from '../../utils/enquiry';

/**
 * Confirmation modal shown when staff/owner assigns a seat that currently has
 * an active QR enquiry hold from another applicant. Authorities can either
 * choose another seat or override and book the seat anyway.
 */
export function SeatHoldOverrideModal({ hold, seatNo, onChooseAnother, onProceed, busy = false }) {
  if (!hold) return null;
  const remaining = formatHoldRemaining(hold.seatHoldUntil);
  const mobileDisplay = formatIndianMobile(hold.mobile);
  const seatLabel = seatNo
    ? (/^seat\b/i.test(String(seatNo)) ? String(seatNo) : `Seat ${seatNo}`)
    : 'This seat';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="seat-hold-override-title"
      data-testid="seat-hold-override-modal"
      onClick={() => !busy && onChooseAnother?.()}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.55)',
        zIndex: 1400,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 420,
          background: '#ffffff',
          borderRadius: 16,
          padding: 20,
          boxShadow: '0 20px 40px rgba(15, 23, 42, 0.24)',
          border: '1px solid #e2e8f0',
          color: '#0f172a',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <div
            style={{
              width: 38,
              height: 38,
              borderRadius: 10,
              background: '#fef3c7',
              color: '#b45309',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <AlertTriangle size={20} />
          </div>
          <h3 id="seat-hold-override-title" style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#0f172a' }}>
            {seatLabel} is Demanded in an Enquiry
          </h3>
        </div>

        <p style={{ margin: '0 0 12px', fontSize: 14, lineHeight: 1.5, color: '#334155' }}>
          This seat is demanded in an enquiry by{' '}
          <strong style={{ color: '#0f172a' }}>{hold.name}</strong>{' '}
          (<strong style={{ color: '#0f172a' }}>{mobileDisplay}</strong>), held for{' '}
          <strong style={{ color: '#6d28d9' }}>{remaining.label || 'active hold'}</strong>.
        </p>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '10px 12px',
            borderRadius: 10,
            background: '#f5f3ff',
            border: '1px solid #ddd6fe',
            color: '#5b21b6',
            fontSize: 12,
            marginBottom: 16,
          }}
        >
          <Clock size={15} style={{ flexShrink: 0 }} />
          <span>Proceeding will book this seat for the new student and release the enquiry hold.</span>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="btn btn-secondary"
            data-testid="seat-hold-choose-another"
            disabled={busy}
            onClick={onChooseAnother}
            style={{ flex: '1 1 150px', justifyContent: 'center', minHeight: 42 }}
          >
            Choose Another Seat
          </button>
          <button
            type="button"
            className="btn btn-primary"
            data-testid="seat-hold-proceed"
            disabled={busy}
            onClick={onProceed}
            style={{ flex: '1 1 150px', justifyContent: 'center', minHeight: 42 }}
          >
            {busy ? 'Booking…' : 'Proceed & Book Seat'}
          </button>
        </div>
      </div>
    </div>
  );
}
