import React, { useState, useMemo, useEffect, useRef } from 'react';
import { X, ArrowRight, ShieldCheck, AlertCircle, CheckCircle2 } from 'lucide-react';
import { NumericInput } from '../NumericInput';
import {
  CORRECTION_REASONS,
  CORRECTION_PAYMENT_MODES,
  suggestCorrectedExpiry,
  diffEntryCorrection,
  formatInr,
  correctedReceiptAutoSendState,
} from '../../utils/entryCorrection';
import { anchorDayFromStudent } from '../../utils/dateUtils';
import { cycleConfig } from '../../utils/billingCycle';
import {
  requiresReference,
  referenceError,
  trimReference,
  REFERENCE_MAX,
} from '../../utils/paymentReference';

const computeTierNetPrice = (tier) => {
  if (!tier) return 0;
  const base = Number(tier.basePrice || 0);
  if (tier.discountType === 'Percentage') {
    return Math.max(0, Math.round(base - (base * Number(tier.discountValue || 0)) / 100));
  }
  if (tier.discountType === 'Fixed') {
    return Math.max(0, base - Number(tier.discountValue || 0));
  }
  return base;
};

const CorrectEntryModal = ({
  isOpen,
  onClose,
  student,
  record,
  existingPayment,
  plans = [],
  settings = {},
  onSave,
  whatsappState = null,
  studentPhone,
}) => {
  const initialPlanId = record?.planId || student?.planId || plans[0]?.id || '';
  const initialPlan = plans.find((p) => p.id === initialPlanId) || null;
  const initialDuration = Number(record?.durationMonths || 1);
  const initialStart = String(record?.startDate || student?.startDate || '').slice(0, 10);
  const initialExpiry = String(record?.endDate || student?.expiryDate || '').slice(0, 10);
  const initialBase = Number(
    record?.basePrice != null
      ? record.basePrice
      : existingPayment?.amount != null
        ? existingPayment.amount
        : record?.amountPaid || 0
  );
  const initialDiscount = Number(record?.discount ?? existingPayment?.discount ?? 0);
  const initialFine = Number(record?.fine ?? existingPayment?.fine ?? 0);
  const initialMode = existingPayment?.method || record?.method || 'Cash';

  const [planId, setPlanId] = useState(initialPlanId);
  const [planName, setPlanName] = useState(record?.planName || initialPlan?.name || student?.planName || '');
  const [durationMonths, setDurationMonths] = useState(initialDuration);
  const [startDate, setStartDate] = useState(initialStart);
  const [expiryDate, setExpiryDate] = useState(initialExpiry);
  const [amountPaid, setAmountPaid] = useState(initialBase);
  const [discount, setDiscount] = useState(initialDiscount);
  const [fine, setFine] = useState(initialFine);
  const [paymentMethod, setPaymentMethod] = useState(
    CORRECTION_PAYMENT_MODES.includes(initialMode) ? initialMode : initialMode || 'Cash'
  );
  const [referenceNo, setReferenceNo] = useState(existingPayment?.referenceNo || record?.referenceNo || '');
  const [refAttempted, setRefAttempted] = useState(false);
  const [selectedChip, setSelectedChip] = useState('');
  const [customNote, setCustomNote] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const waSend = correctedReceiptAutoSendState({ wa: whatsappState, studentPhone: studentPhone ?? student?.phone });
  const [autoSendWa, setAutoSendWa] = useState(waSend.defaultChecked);

  useEffect(() => {
    if (!isOpen || !record) return;
    const pId = record.planId || student?.planId || plans[0]?.id || '';
    const pObj = plans.find((p) => p.id === pId) || null;
    setPlanId(pId);
    setPlanName(record.planName || pObj?.name || student?.planName || '');
    setDurationMonths(Number(record.durationMonths || 1));
    setStartDate(String(record.startDate || student?.startDate || '').slice(0, 10));
    setExpiryDate(String(record.endDate || student?.expiryDate || '').slice(0, 10));
    setAmountPaid(
      Number(
        record.basePrice != null
          ? record.basePrice
          : existingPayment?.amount != null
            ? existingPayment.amount
            : record.amountPaid || 0
      )
    );
    setDiscount(Number(record.discount ?? existingPayment?.discount ?? 0));
    setFine(Number(record.fine ?? existingPayment?.fine ?? 0));
    setPaymentMethod(existingPayment?.method || record.method || 'Cash');
    setReferenceNo(existingPayment?.referenceNo || record?.referenceNo || '');
    setRefAttempted(false);
    setSelectedChip('');
    setCustomNote('');
    setError('');
    setSaving(false);
    setAutoSendWa(waSend.defaultChecked);
  }, [isOpen, record, student, existingPayment, plans]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectedPlan = useMemo(
    () => plans.find((p) => p.id === planId) || null,
    [plans, planId]
  );

  const durationOptions = useMemo(() => {
    const tiers = Array.isArray(selectedPlan?.durationPricing) ? selectedPlan.durationPricing : [];
    const monthsSet = new Set(tiers.map((t) => Number(t.durationMonths)).filter((n) => n > 0));
    [1, 2, 3, 6, 12].forEach((m) => monthsSet.add(m));
    if (durationMonths > 0) monthsSet.add(Number(durationMonths));
    return Array.from(monthsSet).sort((a, b) => a - b);
  }, [selectedPlan, durationMonths]);

  const cycle = useMemo(() => cycleConfig(settings || {}), [settings]);
  const anchorDay = useMemo(() => anchorDayFromStudent(student), [student]);

  const applyPlanAndDuration = (nextPlanId, nextDuration, nextStart = startDate) => {
    const pObj = plans.find((p) => p.id === nextPlanId) || null;
    if (pObj) {
      setPlanName(pObj.name);
      const tier = (pObj.durationPricing || []).find(
        (t) => Number(t.durationMonths) === Number(nextDuration)
      );
      if (tier) {
        setAmountPaid(computeTierNetPrice(tier));
      } else {
        const oneMonth = (pObj.durationPricing || []).find((t) => Number(t.durationMonths) === 1);
        if (oneMonth) {
          setAmountPaid(computeTierNetPrice(oneMonth) * Math.max(1, Number(nextDuration) || 1));
        }
      }
    }
    if (nextStart) {
      const suggested = suggestCorrectedExpiry(nextStart, nextDuration, { anchorDay, cycle });
      if (suggested) setExpiryDate(suggested);
    }
  };

  const handlePlanChange = (nextPlanId) => {
    setPlanId(nextPlanId);
    applyPlanAndDuration(nextPlanId, durationMonths, startDate);
  };

  const handleDurationChange = (nextDur) => {
    const dur = Math.max(1, Number(nextDur) || 1);
    setDurationMonths(dur);
    applyPlanAndDuration(planId, dur, startDate);
  };

  const handleStartDateChange = (nextStart) => {
    setStartDate(nextStart);
    if (nextStart) {
      const suggested = suggestCorrectedExpiry(nextStart, durationMonths, { anchorDay, cycle });
      if (suggested) setExpiryDate(suggested);
    }
  };

  const netTotal = Math.max(0, Number(amountPaid || 0) - Number(discount || 0) + Number(fine || 0));
  const oldNet = Number(record?.amountPaid ?? existingPayment?.netTotal ?? 0);

  const changes = useMemo(
    () =>
      diffEntryCorrection(
        record,
        {
          planName,
          durationMonths,
          startDate,
          expiryDate,
          amountPaid,
          discount,
          fine,
          paymentMethod,
          referenceNo,
        },
        existingPayment
      ),
    [record, planName, durationMonths, startDate, expiryDate, amountPaid, discount, fine, paymentMethod, referenceNo, existingPayment]
  );

  const autoSendTouchedRef = useRef(false);
  useEffect(() => {
    if (isOpen && !autoSendTouchedRef.current) setAutoSendWa(waSend.defaultChecked);
  }, [isOpen, waSend.defaultChecked]);

  const resolvedReason = useMemo(() => {
    const note = customNote.trim();
    if (selectedChip === 'Other') return note;
    if (selectedChip && note) return `${selectedChip}: ${note}`;
    return selectedChip || note;
  }, [selectedChip, customNote]);

  if (!isOpen || !student || !record) return null;

  // Non-cash payment modes (UPI / Card / Bank Transfer) need a Reference / UTR number (API rule).
  const needsReference = requiresReference(paymentMethod);
  const refErr = needsReference ? referenceError(paymentMethod, referenceNo, { required: true }) : '';

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!resolvedReason) {
      setError('Please select a correction reason or enter a note.');
      return;
    }
    if (!startDate || !expiryDate) {
      setError('Please enter valid start and expiry dates.');
      return;
    }
    if (expiryDate < startDate) {
      setError('Expiry date cannot be earlier than start date.');
      return;
    }
    if (changes.length === 0) {
      setError('No values were changed. Update at least one field to save a correction.');
      return;
    }
    if (needsReference && refErr) {
      setRefAttempted(true);
      setError(refErr);
      return;
    }
    setSaving(true);
    try {
      const res = await onSave({
        autoSendWhatsapp: Boolean(autoSendWa && waSend.canSend),
        planId,
        planName,
        durationMonths,
        startDate,
        expiryDate,
        amountPaid: Number(amountPaid || 0),
        discount: Number(discount || 0),
        fine: Number(fine || 0),
        paymentMethod,
        referenceNo: needsReference ? trimReference(referenceNo) : '',
        reason: resolvedReason,
      });
      if (res?.error) {
        setError(res.message || res.error);
        setSaving(false);
        return;
      }
      onClose();
    } catch (err) {
      setError(err?.message || 'Could not save correction.');
      setSaving(false);
    }
  };

  return (
    <div
      className="modal-overlay"
      data-testid="correct-entry-modal"
      style={{ zIndex: 1200, padding: '12px', alignItems: 'center', justifyContent: 'center' }}
      onClick={(e) => { if (e.target === e.currentTarget && !saving) onClose(); }}
    >
      <div
        className="modal-content"
        style={{
          width: '100%',
          maxWidth: '520px',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          borderRadius: '14px',
          overflow: 'hidden',
          background: '#ffffff',
          color: '#0F172A',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '14px 16px',
            borderBottom: '1px solid #e2e8f0',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: '10px',
            background: '#f8fafc',
          }}
        >
          <div style={{ minWidth: 0 }}>
            <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: '#0F172A' }}>
              Correct Entry
            </h3>
            <p style={{ margin: '2px 0 0', fontSize: '12px', color: '#475569' }}>
              {student.name} · Receipt <strong style={{ color: '#0F172A' }}>{record.receiptNo || '—'}</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close"
            style={{
              background: '#ffffff',
              border: '1px solid #e2e8f0',
              borderRadius: '8px',
              width: '32px',
              height: '32px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              color: '#475569',
              flexShrink: 0,
            }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          <div style={{ padding: '14px 16px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '14px', flex: '1 1 auto', minHeight: 0 }}>
            {/* Seat safety callout */}
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '8px',
                padding: '10px 12px',
                borderRadius: '10px',
                background: '#ecfdf5',
                border: '1px solid #a7f3d0',
                fontSize: '12px',
                color: '#065f46',
                lineHeight: 1.4,
              }}
            >
              <ShieldCheck size={16} style={{ flexShrink: 0, marginTop: '1px', color: '#059669' }} />
              <span>
                Seat <strong>{student.seatNo || 'Non-Fixed'}</strong> stays locked to {student.name}. Old receipt will be marked <strong>Voided (Corrected)</strong> with no fake refund.
              </span>
            </div>

            {/* Plan & Duration */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '10px' }}>
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label" style={{ fontSize: '12px', fontWeight: 600, color: '#334155' }}>
                  Plan
                </label>
                {plans.length > 0 ? (
                  <select
                    data-testid="correct-plan-select"
                    className="form-select"
                    value={planId}
                    onChange={(e) => handlePlanChange(e.target.value)}
                    style={{ width: '100%', fontSize: '13px' }}
                  >
                    {!plans.some((p) => p.id === planId) && planId && (
                      <option value={planId}>{planName || 'Current Plan'}</option>
                    )}
                    {plans.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    className="form-input"
                    value={planName}
                    onChange={(e) => setPlanName(e.target.value)}
                    style={{ width: '100%', fontSize: '13px' }}
                  />
                )}
              </div>

              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label" style={{ fontSize: '12px', fontWeight: 600, color: '#334155' }}>
                  Duration
                </label>
                <select
                  data-testid="correct-duration-select"
                  className="form-select"
                  value={durationMonths}
                  onChange={(e) => handleDurationChange(e.target.value)}
                  style={{ width: '100%', fontSize: '13px' }}
                >
                  {durationOptions.map((m) => (
                    <option key={m} value={m}>
                      {m} {m === 1 ? 'Month' : 'Months'}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Start Date & Expiry Date */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '10px' }}>
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label" style={{ fontSize: '12px', fontWeight: 600, color: '#334155' }}>
                  Start Date
                </label>
                <input
                  data-testid="correct-start-date"
                  type="date"
                  className="form-input"
                  value={startDate}
                  onChange={(e) => handleStartDateChange(e.target.value)}
                  required
                  style={{ width: '100%', fontSize: '13px' }}
                />
              </div>

              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label" style={{ fontSize: '12px', fontWeight: 600, color: '#334155' }}>
                  Expiry Date
                </label>
                <input
                  data-testid="correct-expiry-date"
                  type="date"
                  className="form-input"
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                  required
                  style={{ width: '100%', fontSize: '13px' }}
                />
              </div>
            </div>

            {/* Amount, Discount, Fine */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '8px' }}>
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label" style={{ fontSize: '12px', fontWeight: 600, color: '#334155' }}>
                  Amount (₹)
                </label>
                <NumericInput
                  data-testid="correct-amount"
                  className="form-input"
                  value={amountPaid}
                  onChange={(e) => setAmountPaid(Number(e.target.value) || 0)}
                  style={{ width: '100%', fontSize: '13px' }}
                />
              </div>
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label" style={{ fontSize: '12px', fontWeight: 600, color: '#334155' }}>
                  Discount (₹)
                </label>
                <NumericInput
                  data-testid="correct-discount"
                  className="form-input"
                  value={discount}
                  onChange={(e) => setDiscount(Number(e.target.value) || 0)}
                  style={{ width: '100%', fontSize: '13px' }}
                />
              </div>
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label" style={{ fontSize: '12px', fontWeight: 600, color: '#334155' }}>
                  Fine (₹)
                </label>
                <NumericInput
                  data-testid="correct-fine"
                  className="form-input"
                  value={fine}
                  onChange={(e) => setFine(Number(e.target.value) || 0)}
                  style={{ width: '100%', fontSize: '13px' }}
                />
              </div>
            </div>

            {/* Live Net Total Preview */}
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '10px 12px',
                borderRadius: '10px',
                background: '#f1f5f9',
                border: '1px solid #e2e8f0',
              }}
            >
              <span style={{ fontSize: '12px', fontWeight: 600, color: '#475569' }}>Net Payable</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                {oldNet !== netTotal && (
                  <>
                    <span style={{ fontSize: '13px', color: '#64748b', textDecoration: 'line-through' }}>
                      {formatInr(oldNet)}
                    </span>
                    <ArrowRight size={13} color="#64748b" />
                  </>
                )}
                <span data-testid="correct-net-total" style={{ fontSize: '16px', fontWeight: 800, color: '#059669' }}>
                  {formatInr(netTotal)}
                </span>
              </div>
            </div>

            {/* Payment Mode */}
            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label" style={{ fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '6px', display: 'block' }}>
                Payment Mode
              </label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                {CORRECTION_PAYMENT_MODES.map((mode) => {
                  const active = paymentMethod === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      data-testid={`correct-mode-${mode.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                      onClick={() => { setPaymentMethod(mode); setRefAttempted(false); }}
                      style={{
                        padding: '6px 10px',
                        borderRadius: '8px',
                        fontSize: '12px',
                        fontWeight: 600,
                        cursor: 'pointer',
                        border: active ? '1.5px solid #2563eb' : '1px solid #cbd5e1',
                        background: active ? '#eff6ff' : '#ffffff',
                        color: active ? '#1d4ed8' : '#334155',
                      }}
                    >
                      {mode}
                    </button>
                  );
                })}
              </div>
              {needsReference && (
                <div data-testid="correct-entry-reference" style={{ marginTop: '10px' }}>
                  <label htmlFor="correct-entry-reference-input" className="form-label" style={{ fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '6px', display: 'block' }}>
                    Reference / UTR Number <span style={{ color: '#dc2626' }}>*</span>
                  </label>
                  <input
                    id="correct-entry-reference-input"
                    data-testid="correct-entry-reference-input"
                    type="text"
                    autoComplete="off"
                    className="form-input"
                    value={referenceNo}
                    maxLength={REFERENCE_MAX}
                    placeholder="e.g. UPI UTR / Transaction ID"
                    aria-required="true"
                    aria-invalid={Boolean(refAttempted && refErr)}
                    onChange={(e) => { setReferenceNo(e.target.value); if (refAttempted) setRefAttempted(false); }}
                    style={{ width: '100%', boxSizing: 'border-box', fontSize: '14px', borderColor: refAttempted && refErr ? '#f87171' : undefined }}
                  />
                  {refAttempted && refErr && (
                    <div role="alert" data-testid="correct-entry-reference-error" style={{ fontSize: '12px', color: '#dc2626', marginTop: '6px' }}>{refErr}</div>
                  )}
                </div>
              )}
            </div>

            {/* Correction Reason (Required) */}
            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label" style={{ fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '6px', display: 'block' }}>
                Correction Reason *
              </label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '8px' }}>
                {CORRECTION_REASONS.map((chip) => {
                  const active = selectedChip === chip;
                  return (
                    <button
                      key={chip}
                      type="button"
                      data-testid={`correct-reason-${chip.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                      onClick={() => setSelectedChip(chip)}
                      style={{
                        padding: '5px 10px',
                        borderRadius: '999px',
                        fontSize: '12px',
                        fontWeight: 600,
                        cursor: 'pointer',
                        border: active ? '1.5px solid #4f46e5' : '1px solid #cbd5e1',
                        background: active ? '#eef2ff' : '#ffffff',
                        color: active ? '#3730a3' : '#334155',
                      }}
                    >
                      {chip}
                    </button>
                  );
                })}
              </div>
              <input
                data-testid="correct-reason-note"
                type="text"
                className="form-input"
                placeholder={selectedChip === 'Other' ? 'Enter correction reason (required)...' : 'Optional note (e.g. Entered 2 months instead of 1)...'}
                value={customNote}
                onChange={(e) => setCustomNote(e.target.value)}
                style={{ width: '100%', fontSize: '13px' }}
              />
            </div>

            {/* Old -> New Diff Summary */}
            <div
              data-testid="correct-diff-summary"
              style={{
                padding: '10px 12px',
                borderRadius: '10px',
                background: changes.length > 0 ? '#fffbeb' : '#f8fafc',
                border: changes.length > 0 ? '1px solid #fde68a' : '1px solid #e2e8f0',
              }}
            >
              <div style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: changes.length > 0 ? '#92400e' : '#64748b', marginBottom: '6px' }}>
                {changes.length > 0 ? `Changes to Save (${changes.length})` : 'No Changes Yet'}
              </div>
              {changes.length === 0 ? (
                <div style={{ fontSize: '12px', color: '#64748b' }}>
                  Edit duration, dates, amount, or payment mode above to preview changes.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  {changes.map((c) => (
                    <div
                      key={c.field}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '8px',
                        fontSize: '12px',
                        flexWrap: 'wrap',
                      }}
                    >
                      <span style={{ color: '#78350f', fontWeight: 600 }}>{c.field}</span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', color: '#0F172A' }}>
                        <span style={{ color: '#64748b', textDecoration: 'line-through' }}>{c.from}</span>
                        <ArrowRight size={12} color="#b45309" />
                        <strong style={{ color: '#0F172A' }}>{c.to}</strong>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {error && (
              <div
                data-testid="correct-entry-error"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '8px 10px',
                  borderRadius: '8px',
                  background: '#fef2f2',
                  border: '1px solid #fecaca',
                  color: '#b91c1c',
                  fontSize: '12px',
                  fontWeight: 500,
                }}
              >
                <AlertCircle size={14} style={{ flexShrink: 0 }} />
                <span>{error}</span>
              </div>
            )}
          </div>

          {/* WhatsApp auto-send toggle */}
          <div
            data-testid="correct-entry-whatsapp-row"
            style={{ flexShrink: 0, padding: '10px 16px', borderTop: '1px solid #e2e8f0', background: '#ffffff' }}
          >
            <label
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '8px',
                fontSize: '12px',
                fontWeight: 600,
                color: waSend.canSend ? '#0f172a' : '#94a3b8',
                cursor: waSend.canSend ? 'pointer' : 'not-allowed',
              }}
            >
              <input
                type="checkbox"
                data-testid="correct-entry-whatsapp-toggle"
                checked={Boolean(autoSendWa && waSend.canSend)}
                disabled={!waSend.canSend || saving}
                onChange={(e) => { autoSendTouchedRef.current = true; setAutoSendWa(e.target.checked); }}
                style={{ marginTop: '2px', flexShrink: 0 }}
              />
              <span style={{ minWidth: 0 }}>Auto-send updated receipt PDF on WhatsApp</span>
            </label>
            {waSend.note && (
              <div
                data-testid="correct-entry-whatsapp-note"
                style={{ fontSize: '11px', color: '#64748b', marginTop: '4px', paddingLeft: '22px', lineHeight: 1.4 }}
              >
                {waSend.note}
              </div>
            )}
          </div>

          {/* Footer */}
          <div
            style={{
              padding: '12px 16px',
              borderTop: '1px solid #e2e8f0',
              background: '#f8fafc',
              display: 'flex',
              justifyContent: 'flex-end',
              gap: '8px',
            }}
          >
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onClose}
              disabled={saving}
              style={{ fontSize: '13px', padding: '8px 14px' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              data-testid="correct-entry-submit"
              className="btn btn-primary"
              disabled={saving || changes.length === 0 || !resolvedReason}
              style={{
                fontSize: '13px',
                padding: '8px 16px',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <CheckCircle2 size={15} />
              {saving ? 'Saving...' : 'Save Correction'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default CorrectEntryModal;
