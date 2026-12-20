import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Check, CreditCard, Wallet } from 'lucide-react';
import '../../auth/account-pages.css';
import toast from 'react-hot-toast';
import { api } from '../../utils/api';
import { PAYMENT_NOT_READY_MESSAGE } from '../../utils/support';
import { DURATION_ROWS, showsTrialOnSubscription, subscriptionCta } from '../../utils/softwarePlanForm';
import {
  cycleLabel, daysLeftUntil, formatPlanDate, historyTypeLabel, statusPillLabel,
} from '../../utils/subscriptionLock';

const inr = (amount) => `₹${Number(amount || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const minorInr = (minor, currency = 'INR') => {
  const n = Number(minor || 0) / 100;
  return `${currency === 'INR' ? '₹' : ''}${n.toLocaleString(currency === 'INR' ? 'en-IN' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const pillClass = (status) => {
  const key = String(status || '').toLowerCase();
  if (key === 'active' || key === 'paid' || key === 'trialing') return 'sub-pill sub-pill-active';
  if (key === 'trial') return 'sub-pill sub-pill-trial';
  if (key === 'expired' || key === 'failed' || key === 'void' || key === 'cancelled' || key === 'locked') return 'sub-pill sub-pill-expired';
  return 'sub-pill sub-pill-open';
};
export function SubscriptionPage({ onBack, onPaid, canPay = true, locked = false }) {
  const [summary, setSummary] = useState(null);
  const [history, setHistory] = useState(null);
  const [plans, setPlans] = useState([]);
  const [planInfo, setPlanInfo] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [useWallet, setUseWallet] = useState(true);
  const [interval, setInterval] = useState('month');
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [planId, setPlanId] = useState('');
  const [quote, setQuote] = useState(null);
  const [quoteError, setQuoteError] = useState('');
  const [busy, setBusy] = useState(false);
  const [payBlocked, setPayBlocked] = useState(false);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const [sum, hist, plan] = await Promise.all([
        api.subscriptionSummary(),
        api.subscriptionHistory(),
        api.softwarePlan().catch(() => null),
      ]);
      setSummary(sum);
      setHistory(hist?.items || []);
      const list = plan?.plans || [];
      setPlanInfo(plan);
      setPlans(list);
      setInterval(sum?.billingCycle === 'year' || sum?.billingCycle === 'quarter' ? sum.billingCycle : 'month');
      setPlanId(prev => prev || list.find(p => p.planId !== sum?.planId)?.planId || list[0]?.planId || '');
    } catch (e) {
      setError(e.message || 'Could not load your subscription');
      setSummary(null);
      setHistory([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!canPay) {
      setLoading(false);
      setSummary(null);
      setHistory(null);
      return undefined;
    }
    load();
  }, [canPay]);

  useEffect(() => {
    if (!canPay) return undefined;
    if (sessionStorage.getItem('libos_checkout_pending') !== '1') return undefined;
    sessionStorage.removeItem('libos_checkout_pending');
    let cancel = false;
    (async () => {
      await onPaid?.();
      if (!cancel) await load();
    })();
    return () => { cancel = true; };
  }, []);

  const quotePlanId = planId || summary?.planId;
  const quoteInterval = interval;
  useEffect(() => {
    if (!canPay || !quotePlanId) { setQuote(null); return undefined; }
    let cancel = false;
    setQuoteError('');
    api.softwarePlanQuote({ planId: quotePlanId, interval: quoteInterval, useWallet })
      .then(q => { if (!cancel) setQuote(q); })
      .catch(e => { if (!cancel) { setQuote(null); setQuoteError(e.message || 'Could not load the quote'); } });
    return () => { cancel = true; };
  }, [canPay, quotePlanId, quoteInterval, useWallet]);

  const expiryText = formatPlanDate(summary?.expiry);
  const left = summary ? daysLeftUntil(summary.expiry) : 0;
  const expired = summary?.status === 'expired' || summary?.locked;
  const open = summary?.status === 'active' || summary?.status === 'trial';
  const billingNotReady = Boolean(
    planInfo?.billingConfig?.configured === false
    || quote?.billingConfig?.configured === false
    || quote?.ready === false
    || payBlocked
  );

  const pay = async (kind) => {
    setBusy(true);
    setError('');
    try {
      const returnUrl = `${window.location.origin}${window.location.pathname}#/profile`;
      const payInterval = kind === 'upgrade' ? interval : (summary?.billingCycle || 'month');
      const body = { interval: payInterval, useWallet, returnUrl };
      let result;
      if (kind === 'early') result = await api.subscriptionRenewEarly(body);
      else if (kind === 'upgrade') result = await api.subscriptionUpgrade({ ...body, planId });
      else result = await api.subscriptionRenew(body);
      const url = result?.checkout?.url;
      if (url) {
        sessionStorage.setItem('libos_checkout_pending', '1');
        window.location.href = url;
        return;
      }
      if (result?.walletOnly) toast.success('Paid from your wallet');
      else if (result?.changeType === 'downgrade') toast.success('Downgrade scheduled for the next period');
      else toast.success('Plan updated');
      await onPaid?.();
      await load();
    } catch (e) {
      if (e.code === 'billing_not_configured') {
        setPayBlocked(true);
        setError(PAYMENT_NOT_READY_MESSAGE);
      } else {
        setError(e.message || 'Payment could not start');
      }
    } finally {
      setBusy(false);
    }
  };

  const page = (
    <div className="sub-page sub-page-fixed" role="dialog" aria-modal="true" aria-label="My Software Plan">
      <div className="sub-topbar">
        <div className="sub-topbar-inner">
          <button type="button" className="sub-back-btn" onClick={onBack} aria-label="Back"><ArrowLeft size={20} /></button>
          <h2 className="sub-topbar-title">My Software Plan</h2>
        </div>
      </div>
      <div className="sub-body">
        <p className="sub-subtitle">Your My Library OS software plan, renewals, upgrades and billing history.</p>
        {!canPay && locked && (
          <div className="sub-alert sub-alert-warn">Your library's plan has expired. Ask the owner to renew.</div>
        )}
        {!canPay && !locked && (
          <div className="sub-card sub-helper">Only the library owner can renew or upgrade. You can still contact support from the profile menu.</div>
        )}
        {canPay && error && error !== PAYMENT_NOT_READY_MESSAGE && <div className="sub-alert sub-alert-error" role="alert">{error}</div>}
        {canPay && loading && <div className="sub-loading">Loading your plan…</div>}
        {canPay && !loading && !summary && !error && <div className="sub-card sub-helper">No subscription on this library yet.</div>}
        {canPay && !loading && summary && (
          <section className="sub-card">
            <div className="sub-card-header" style={{ alignItems: 'flex-start' }}>
              <div style={{ minWidth: 0 }}>
                <div className="sub-eyebrow">Current plan</div>
                <h3 className="sub-plan-name">{summary.planName || 'No plan'}</h3>
                <div className="sub-price">{inr(summary.price)}<span> / {cycleLabel(summary.billingCycle)}</span></div>
              </div>
              {showsTrialOnSubscription() || (summary.status !== 'trial' && summary.status !== 'trialing')
                ? <span className={pillClass(summary.locked ? 'locked' : summary.status)}>{summary.locked && summary.status !== 'expired' ? 'Locked' : statusPillLabel(summary.status)}</span>
                : null}
            </div>
            <div className="sub-grid-2">
              <div className="sub-stat">
                <div className="sub-eyebrow">Billing cycle</div>
                <div className="sub-stat-value" style={{ textTransform: 'capitalize' }}>{summary.billingCycle === 'year' ? 'Yearly' : summary.billingCycle === 'quarter' ? 'Every 3 months' : 'Monthly'}</div>
              </div>
              <div className="sub-stat">
                <div className="sub-eyebrow">{expired ? 'Expired on' : 'Expires on'}</div>
                <div className="sub-stat-value">{expiryText || 'No expiry date'}</div>
                <div className="sub-helper">{left} {left === 1 ? 'day' : 'days'} left</div>
              </div>
            </div>
          </section>
        )}
        {expired && (
          <div className="sub-alert sub-alert-error" role="status">
            {expiryText ? 'Your plan expired on ' + expiryText + '. Renew to unlock your library.' : 'Your plan has expired. Renew to unlock your library.'}
          </div>
        )}
        {canPay && summary && (
          <section className="sub-card">
            <div className="sub-card-header">
              <h3 className="sub-card-title">Renew or change plan</h3>
            </div>
            {billingNotReady && <div className="sub-alert sub-alert-error" role="alert">{PAYMENT_NOT_READY_MESSAGE}</div>}
            <div className="sub-actions">
              {expired && <button type="button" className="sub-btn sub-btn-primary" disabled={busy || billingNotReady} onClick={() => pay('renew')}>Renew</button>}
              {open && (
                <button type="button" className="sub-btn sub-btn-primary" disabled={busy || billingNotReady} onClick={() => pay('early')}>Renew early</button>
              )}
              <button type="button" className="sub-btn sub-btn-secondary" disabled={busy} onClick={() => setUpgradeOpen(true)}>Choose a plan</button>
            </div>
            {open && <p className="sub-helper">Renew early adds a new period after {expiryText || 'the current expiry'}.</p>}
            {(
              <PlanSelector
                plans={plans}
                planId={planId}
                currentPlanId={summary?.planId}
                interval={interval}
                onPlan={setPlanId}
                onInterval={setInterval}
                quote={quote}
                busy={busy}
                billingNotReady={billingNotReady}
                onContinue={() => {
                  const currentInterval = summary?.billingCycle || 'month';
                  const same = planId === summary?.planId && interval === currentInterval;
                  if (same && open) pay('early');
                  else if (same) pay('renew');
                  else pay('upgrade');
                }}
              />
            )}
            <div className="sub-inset">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, color: '#0F172A' }}><Wallet size={16} /> Wallet</div>
              <div className="sub-helper">Balance {inr(summary.walletBalance)}</div>
              <label className="sub-check">
                <input type="checkbox" checked={useWallet} onChange={e => setUseWallet(e.target.checked)} />
                Use wallet balance
              </label>
              {quoteError && <div className="sub-alert sub-alert-error">{quoteError}</div>}
              {quote && (
                <div className="sub-quote">
                  <div><span>Change</span><strong style={{ textTransform: 'capitalize' }}>{quote.changeType}</strong></div>
                  {quote.durationQuote?.available && (
                    <>
                      <div><span>Original</span><span>{minorInr(quote.durationQuote.originalMinor, quote.currency)}</span></div>
                      <div><span>Discount</span><span>-{minorInr(quote.durationQuote.discountMinor, quote.currency)}</span></div>
                    </>
                  )}
                  <div><span>Tax</span><span>{minorInr(quote.taxMinor, quote.currency)}</span></div>
                  <div className="sub-quote-total"><span>Total</span><span>{minorInr(quote.totalMinor, quote.currency)}</span></div>
                  <div><span>Wallet applied</span><span>-{minorInr(quote.walletAppliedMinor, quote.currency)}</span></div>
                  <div><span>Pay now</span><strong>{minorInr(quote.gatewayDueMinor, quote.currency)}</strong></div>
                </div>
              )}
            </div>
          </section>
        )}
        {canPay && <section className="sub-card">
          <h3 className="sub-card-title">Billing history</h3>
          {loading && <div className="sub-helper">Loading history…</div>}
          {!loading && history && history.length === 0 && <div className="sub-helper">No subscription history yet.</div>}
          {!loading && history && history.length > 0 && (
            <div className="sub-history-list">
              {history.map((item, i) => (
                <article key={(item.transactionDate || 't') + '-' + item.type + '-' + i} className="sub-history-item">
                  <div className="sub-history-top">
                    <strong className="sub-history-amount">{inr(item.amount)}</strong>
                    <span className={pillClass(item.status)}>{item.status || '—'}</span>
                  </div>
                  <div className="sub-history-title">{historyTypeLabel(item.type)}</div>
                  <div className="sub-helper">{item.plan || 'Plan'}</div>
                  <div className="sub-helper">{formatPlanDate(item.periodFrom) || '—'} – {formatPlanDate(item.periodTo) || '—'}</div>
                  <div className="sub-helper">Transaction {formatPlanDate(item.transactionDate) || '—'}</div>
                </article>
              ))}
            </div>
          )}
        </section>}
      </div>
    </div>
  );
  return typeof document === 'undefined' ? page : createPortal(page, document.body);
}

function PlanSelector({ plans, planId, currentPlanId, interval, onPlan, onInterval, quote, busy, billingNotReady, onContinue }) {
  const [openId, setOpenId] = useState('');
  const inrMinor = (minor) => '₹' + (Number(minor || 0) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  return (
    <div className="sub-plan-list">
      <div className="sub-eyebrow">Choose a plan</div>
      <div className="sub-segment" role="group" aria-label="Billing duration">
        {DURATION_ROWS.map(([value, label]) => (
          <button key={value} type="button" className="sub-segment-btn" aria-pressed={interval === value} onClick={() => onInterval(value)}>{label}</button>
        ))}
      </div>
      {plans.length === 0 && <div className="sub-helper">No plans are available.</div>}
      {plans.map(plan => {
        const row = (plan.intervals || []).find(item => item.interval === interval && item.available);
        const lines = plan.highlights || [];
        const expanded = openId === plan.planId;
        const selected = planId === plan.planId;
        return (
          <div key={plan.planId} role="button" tabIndex={0} onClick={() => onPlan(plan.planId)} onKeyDown={e => { if (e.key === 'Enter') onPlan(plan.planId); }} aria-pressed={selected} className="sub-plan-card">
            <div className="sub-plan-card-head">
              <CreditCard size={18} aria-hidden />
              <strong>{plan.name}</strong>
              {plan.planId === currentPlanId ? <span className="sub-pill sub-pill-active">Current plan</span> : null}
              {plan.recommended ? <span className="sub-pill sub-pill-recommended">Recommended</span> : null}
            </div>
            {row ? (
              <div>
                <div className="sub-plan-price">{inrMinor(row.finalMinor)}</div>
                {row.savingMinor > 0 && <div className="sub-helper">Save {inrMinor(row.savingMinor)}</div>}
              </div>
            ) : <div className="sub-helper">Not offered for this duration</div>}
            {lines.length > 0 && (
              <ul className="sub-features">
                {lines.slice(0, expanded ? lines.length : 4).map(line => <li key={line}>{line}</li>)}
              </ul>
            )}
            {lines.length > 4 && (
              <button
                type="button"
                className="sub-link-btn"
                onClick={(e) => { e.stopPropagation(); setOpenId(expanded ? '' : plan.planId); }}
              >
                {expanded ? 'Hide what is included' : 'What is included'}
              </button>
            )}
            {selected && <div className="sub-helper" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#1D4ED8', fontWeight: 600 }}><Check size={14} /> Selected</div>}
          </div>
        );
      })}
      <button type="button" className="sub-btn sub-btn-primary sub-btn-block" disabled={busy || !planId || billingNotReady} onClick={onContinue}>{busy ? 'Working…' : subscriptionCta(quote?.changeType)}</button>
    </div>
  );
}
