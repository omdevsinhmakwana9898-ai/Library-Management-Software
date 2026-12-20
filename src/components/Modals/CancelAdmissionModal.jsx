import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { AlertTriangle, X } from 'lucide-react';
import {
  CANCEL_REASON_CHIPS,
  REFUND_PAYMENT_MODES,
  DEFAULT_REFUND_METHOD,
  validateCancelAdmissionForm,
  formatRupees,
  normalizeRefundMethod,
} from '../../utils/cancelAdmission.js';
import {
  requiresReference,
  referenceError,
  trimReference,
  REFERENCE_MAX,
} from '../../utils/paymentReference.js';

/**
 * Clean, mobile-friendly Cancel Admission dialog (single student or bulk).
 * onConfirm({ reason, refundAmount, refundMethod, refundReferenceNo }) must return true on success; the modal stays open otherwise.
 */
export const CancelAdmissionModal = ({ isOpen, students = [], paidTotal = 0, paidModeLabel = '', canRefund = false, onClose, onConfirm }) => {
  const [chip, setChip] = useState('');
  const [text, setText] = useState('');
  const [refundAmount, setRefundAmount] = useState('0');
  const [refundMethod, setRefundMethod] = useState(DEFAULT_REFUND_METHOD);
  const [refundReferenceNo, setRefundReferenceNo] = useState('');
  const [refAttempted, setRefAttempted] = useState(false);
  const [errors, setErrors] = useState({});

  useEffect(() => {
    if (isOpen) {
      setChip('');
      setText('');
      setRefundAmount('0');
      setRefundMethod(DEFAULT_REFUND_METHOD);
      setRefundReferenceNo('');
      setRefAttempted(false);
      setErrors({});
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const list = (students || []).filter(Boolean);
  const bulk = list.length > 1;
  const first = list[0];
  const amountNum = Number(refundAmount);
  const paid = Math.max(0, Number(paidTotal) || 0);
  const exceedsPaid = Number.isFinite(amountNum) && amountNum > 0 && (bulk ? amountNum * list.length : amountNum) > paid;
  const modeLabel = String(paidModeLabel || '').trim();
  const paidWithMode = `${formatRupees(paid)}${modeLabel ? ` (${modeLabel})` : ''}`;
  const showModes = canRefund && Number.isFinite(amountNum) && amountNum > 0;
  // Non-cash refund (UPI / Card / Bank Transfer) with an amount needs a Reference / UTR number (API rule).
  const normalizedRefundMethod = normalizeRefundMethod(refundMethod);
  const needsReference = showModes && requiresReference(normalizedRefundMethod);
  const refErr = needsReference ? referenceError(normalizedRefundMethod, refundReferenceNo, { required: true }) : '';

  const submit = (e) => {
    e?.preventDefault?.();
    const res = validateCancelAdmissionForm({ chip, text, refundAmount, refundMethod, canRefund });
    setErrors(res.errors);
    if (needsReference && refErr) {
      setRefAttempted(true);
      return;
    }
    if (!res.ok) return;
    const ref = needsReference ? trimReference(refundReferenceNo) : '';
    onConfirm?.({ reason: res.reason, refundAmount: res.refundAmount, refundMethod: res.refundMethod, refundReferenceNo: ref });
  };

  const labelStyle = { display: 'block', fontSize: '13px', fontWeight: 600, color: '#0F172A', marginBottom: '8px' };
  const inputStyle = {
    width: '100%', boxSizing: 'border-box', padding: '11px 12px', fontSize: '15px', borderRadius: '10px',
    border: '1px solid #E2E8F0', background: '#fff', color: '#0F172A', outline: 'none',
  };

  return (
    <motion.div
      className="modal-overlay"
      data-testid="cancel-admission-modal"
      style={{ zIndex: 1200, background: 'rgba(15,23,42,0.45)' }}
      onClick={onClose}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
    >
      <motion.div
        className="modal-content"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cancel-admission-title"
        onClick={(e) => e.stopPropagation()}
        initial={{ scale: 0.96, opacity: 0, y: 16 }} animate={{ scale: 1, opacity: 1, y: 0 }} exit={{ scale: 0.96, opacity: 0 }}
        style={{ maxWidth: '440px', width: '100%', padding: 0, background: '#fff', borderRadius: '16px', overflow: 'hidden', display: 'flex', flexDirection: 'column', maxHeight: '92vh' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '16px 18px', borderBottom: '1px solid #EEF2F6' }}>
          <div style={{ width: '38px', height: '38px', borderRadius: '10px', background: '#FEF2F2', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
            <AlertTriangle size={20} color="#DC2626" />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h3 id="cancel-admission-title" style={{ margin: 0, fontSize: '17px', fontWeight: 700, color: '#0F172A' }}>
              {bulk ? 'Cancel Admissions' : 'Cancel Admission'}
            </h3>
            <div style={{ fontSize: '12px', color: '#64748B' }}>The seat is freed immediately and the record moves to Archived.</div>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: '6px', color: '#64748B' }}>
            <X size={20} />
          </button>
        </div>

        <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <div style={{ padding: '16px 18px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div data-testid="cancel-admission-target" style={{ background: '#F8FAFC', border: '1px solid #EEF2F6', borderRadius: '12px', padding: '12px 14px' }}>
              {bulk ? (
                <>
                  <div style={{ fontSize: '14px', fontWeight: 700, color: '#0F172A' }}>{list.length} students selected</div>
                  <div style={{ fontSize: '12px', color: '#64748B', marginTop: '4px', overflowWrap: 'anywhere' }}>
                    {list.map(s => `${s.name}${s.seatNo ? ` (Seat ${s.seatNo})` : ''}`).join(', ')}
                  </div>
                </>
              ) : (
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Student</div>
                    <div style={{ fontSize: '15px', fontWeight: 700, color: '#0F172A', overflowWrap: 'anywhere' }}>{first?.name || '-'}</div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Seat freed</div>
                    <div style={{ fontSize: '15px', fontWeight: 700, color: '#0F172A' }}>{first?.seatNo || 'No seat'}</div>
                  </div>
                </div>
              )}
            </div>

            <div>
              <label style={labelStyle}>Cancellation Reason <span style={{ color: '#DC2626' }}>*</span></label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '10px' }}>
                {CANCEL_REASON_CHIPS.map(c => {
                  const active = chip === c;
                  return (
                    <button
                      key={c}
                      type="button"
                      data-testid={`cancel-reason-${c.toLowerCase().replace(/\s+/g, '-')}`}
                      aria-pressed={active}
                      onClick={() => { setChip(active ? '' : c); setErrors(er => ({ ...er, reason: undefined })); }}
                      style={{
                        padding: '7px 13px', borderRadius: '999px', fontSize: '13px', fontWeight: 600, cursor: 'pointer',
                        border: active ? '1px solid #DC2626' : '1px solid #E2E8F0',
                        background: active ? '#FEF2F2' : '#fff',
                        color: active ? '#B91C1C' : '#334155',
                      }}
                    >
                      {c}
                    </button>
                  );
                })}
              </div>
              <textarea
                data-testid="cancel-reason-text"
                value={text}
                onChange={(e) => { setText(e.target.value); setErrors(er => ({ ...er, reason: undefined })); }}
                placeholder={chip && chip !== 'Other' ? 'Add more details (optional)' : 'Write the reason for cancellation'}
                rows={2}
                style={{ ...inputStyle, resize: 'vertical', minHeight: '60px', fontFamily: 'inherit', borderColor: errors.reason ? '#F87171' : '#E2E8F0' }}
              />
              {errors.reason && <div role="alert" style={{ fontSize: '12px', color: '#DC2626', marginTop: '6px' }}>{errors.reason}</div>}
            </div>

            {canRefund && (
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' }}>
                  <label htmlFor="cancel-refund-amount" style={{ ...labelStyle, marginBottom: 0 }}>
                    Refund Amount (₹){bulk ? ' per student' : ''} <span style={{ fontWeight: 400, color: '#64748B' }}>· optional</span>
                  </label>
                  <span data-testid="cancel-paid-badge" style={{ fontSize: '12px', fontWeight: 700, color: '#047857', background: '#ECFDF5', border: '1px solid #A7F3D0', borderRadius: '12px', padding: '3px 10px', maxWidth: '100%', overflowWrap: 'anywhere', lineHeight: 1.4 }}>
                    {bulk ? 'Total paid' : 'Paid'}: {paidWithMode}
                  </span>
                </div>
                <input
                  id="cancel-refund-amount"
                  data-testid="cancel-refund-amount"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  value={refundAmount}
                  onChange={(e) => { setRefundAmount(e.target.value); setErrors(er => ({ ...er, refundAmount: undefined })); }}
                  style={{ ...inputStyle, borderColor: errors.refundAmount ? '#F87171' : '#E2E8F0' }}
                />
                {errors.refundAmount && <div role="alert" style={{ fontSize: '12px', color: '#DC2626', marginTop: '6px' }}>{errors.refundAmount}</div>}
                {Number.isFinite(amountNum) && amountNum > 0 && (
                  <div data-testid="cancel-refund-of-paid" style={{ fontSize: '12px', marginTop: '6px', color: '#475569', overflowWrap: 'anywhere' }}>
                    Refunding <strong style={{ color: '#0F172A' }}>{formatRupees(amountNum)}</strong>{bulk ? ' per student' : ''} out of <strong style={{ color: '#0F172A' }}>{formatRupees(paid)}</strong> paid{bulk ? ` by ${list.length} students` : ''}{modeLabel ? ` (${modeLabel})` : ''}
                  </div>
                )}
                {exceedsPaid && (
                  <div role="alert" data-testid="cancel-refund-exceeds" style={{ display: 'flex', gap: '8px', alignItems: 'flex-start', marginTop: '8px', padding: '9px 11px', borderRadius: '10px', background: '#FFFBEB', border: '1px solid #FDE68A', color: '#92400E', fontSize: '12px', fontWeight: 600, lineHeight: 1.45, overflowWrap: 'anywhere' }}>
                    <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: '1px' }} />
                    <span>
                      Warning: Refund amount ({formatRupees(bulk ? amountNum * list.length : amountNum)}) exceeds {formatRupees(paid)} paid{bulk ? ` by ${list.length} students` : ' by the student'}.
                    </span>
                  </div>
                )}
              </div>
            )}

            {showModes && (
              <div data-testid="cancel-refund-modes">
                <label style={labelStyle}>Refund Payment Mode</label>
                <div className="cancel-refund-mode-grid" style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {REFUND_PAYMENT_MODES.map(m => {
                    const active = refundMethod === m.value;
                    return (
                      <button
                        key={m.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => { setRefundMethod(m.value); setRefAttempted(false); if (!requiresReference(normalizeRefundMethod(m.value))) setRefundReferenceNo(''); }}
                        style={{
                          flex: '1 1 calc(50% - 4px)', minWidth: 0, padding: '10px 6px', borderRadius: '10px', fontSize: '13px', fontWeight: 600, cursor: 'pointer', textAlign: 'center', whiteSpace: 'nowrap',
                          border: active ? '1.5px solid #2563EB' : '1px solid #E2E8F0',
                          background: active ? '#EFF6FF' : '#fff',
                          color: active ? '#1D4ED8' : '#334155',
                        }}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>
                {needsReference && (
                  <div data-testid="cancel-refund-reference" style={{ marginTop: '12px' }}>
                    <label htmlFor="cancel-refund-reference-input" style={labelStyle}>
                      Reference / UTR Number <span style={{ color: '#DC2626' }}>*</span>
                    </label>
                    <input
                      id="cancel-refund-reference-input"
                      data-testid="cancel-refund-reference-input"
                      type="text"
                      autoComplete="off"
                      value={refundReferenceNo}
                      maxLength={REFERENCE_MAX}
                      placeholder="e.g. UPI UTR / Transaction ID"
                      aria-required="true"
                      aria-invalid={Boolean(refAttempted && refErr)}
                      onChange={(e) => setRefundReferenceNo(e.target.value)}
                      style={{ ...inputStyle, borderColor: refAttempted && refErr ? '#F87171' : '#E2E8F0' }}
                    />
                    {refAttempted && refErr && (
                      <div role="alert" data-testid="cancel-refund-reference-error" style={{ fontSize: '12px', color: '#DC2626', marginTop: '6px' }}>{refErr}</div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div style={{ display: 'flex', gap: '10px', padding: '14px 18px', borderTop: '1px solid #EEF2F6', background: '#fff' }}>
            <button type="button" className="btn btn-secondary" onClick={onClose} style={{ flex: 1, justifyContent: 'center', padding: '11px 12px' }}>
              Go Back
            </button>
            <button
              type="submit"
              data-testid="cancel-admission-confirm"
              className="btn"
              style={{ flex: 1.4, justifyContent: 'center', padding: '11px 12px', background: '#DC2626', borderColor: '#DC2626', color: '#fff', fontWeight: 700 }}
            >
              {bulk ? 'Confirm Cancel Admissions' : 'Confirm Cancel Admission'}
            </button>
          </div>
        </form>
      </motion.div>
    </motion.div>
  );
};

export default CancelAdmissionModal;
