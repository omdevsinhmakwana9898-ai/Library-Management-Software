import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Wallet, Download } from 'lucide-react';
import './account-pages.css';
import toast from 'react-hot-toast';
import { api } from '../utils/api';
import { PAYMENT_NOT_READY_MESSAGE } from '../utils/support';

const fmt = (minor, currency = 'INR') => `${currency === 'INR' ? '₹' : ''}${(Number(minor || 0) / 100).toLocaleString(currency === 'INR' ? 'en-IN' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${currency === 'INR' ? '' : ` ${currency}`}`;

const dateIST = value => value ? `${new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST` : '—';
const invoiceMoney = (value, currency) => value == null || !currency ? '—' : fmt(value, currency);

export function MySoftwarePlanModal({ onClose }) {
  const [data, setData] = useState(null);
  const [invoices, setInvoices] = useState([]);
  const [deliveringId, setDeliveringId] = useState(null);
  const [planId, setPlanId] = useState('');
  const [interval, setInterval] = useState('month');
  const [offerCode, setOfferCode] = useState('');
  const [useWallet, setUseWallet] = useState(true);
  const [quote, setQuote] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [payBlocked, setPayBlocked] = useState(false);
  const [walletSpend, setWalletSpend] = useState(null);

  const load = async () => {
    try {
      const [r, inv] = await Promise.all([api.softwarePlan(), api.softwarePlanInvoices()]);
      setData(r);
      setInvoices((inv || []).filter(row => row.kind !== 'topup'));
      const preferred = r.planId || r.plans?.[0]?.planId || '';
      setPlanId(prev => prev || preferred);
      setInterval(prev => prev || r.subscription?.interval || 'month');
      return { ...r, planId: preferred };
    } catch (e) { setError(e.code === 'billing_not_configured' ? PAYMENT_NOT_READY_MESSAGE : (e.message || 'Could not load your plan')); return null; }
  };
  useEffect(() => { load(); }, []);

  const currentPlan = useMemo(() => data?.plans?.find(p => p.planId === (data?.planId)) || null, [data]);
  const quoteNow = async (overrides = {}) => {
    if (!data || !planId) return;
    setBusy(true); setError('');
    try {
      const q = await api.softwarePlanQuote({ planId, interval, offerCode: offerCode || undefined, useWallet, walletMinor: useWallet ? (walletSpend == null ? undefined : Math.max(0, Math.round(Number(walletSpend)))) : 0, ...overrides });
      setQuote(q);
    } catch (e) {
      if (e.code === 'billing_not_configured') setPayBlocked(true);
      setError(e.code === 'billing_not_configured' ? PAYMENT_NOT_READY_MESSAGE : e.message);
      setQuote(null);
    } finally { setBusy(false); }
  };
  useEffect(() => { if (data && planId) quoteNow(); }, [data, planId, interval, useWallet]);

  const checkout = async () => {
    if (!quote) return;
    setBusy(true); setError('');
    try {
      const r = await api.softwarePlanCheckout({ planId, interval, offerCode: offerCode || undefined, useWallet, walletMinor: useWallet ? (walletSpend == null ? undefined : Math.max(0, Math.round(Number(walletSpend)))) : 0, returnUrl: typeof window !== 'undefined' ? `${window.location.origin}/#software_plan` : undefined });
      if (r.checkout?.url) { window.location.href = r.checkout.url; return; }
      if (r.changeType === 'downgrade') toast.success('Downgrade scheduled for your next renewal');
      else if (r.walletOnly) toast.success('Paid from wallet');
      else toast.success('Plan updated');
      setQuote(null);
      await load();
    } catch (e) {
      if (e.code === 'billing_not_configured') setPayBlocked(true);
      setError(e.code === 'billing_not_configured' ? PAYMENT_NOT_READY_MESSAGE : e.message);
    } finally { setBusy(false); }
  };

  const deliverReceipt = async (invoiceId) => {
    if (!window.confirm('Send this receipt again using the verified delivery details for this library?')) return;
    setDeliveringId(invoiceId); setError('');
    try {
      const result = await api.softwarePlanDeliverReceipt(invoiceId);
      if (result.ok === false) throw new Error(result.error || 'Receipt delivery failed');
      if (result.delivery) setInvoices(rows => rows.map(inv => inv.invoiceId === invoiceId ? { ...inv, receiptDelivery: result.delivery } : inv));
      if (result.delivery?.status === 'sent') toast.success(result.already ? 'Receipt was already sent' : 'Receipt sent');
      else if (result.delivery?.status === 'failed') toast.error(result.delivery.reason || 'Receipt delivery failed');
      else toast(`Receipt delivery: ${result.delivery?.status || 'not confirmed'}${result.delivery?.reason ? ` — ${result.delivery.reason}` : ''}`);
      setInvoices((await api.softwarePlanInvoices()).filter(row => row.kind !== 'topup'));
    } catch (e) { setError(e.message || 'Could not deliver receipt'); }
    finally { setDeliveringId(null); }
  };
  const w = data?.wallet;
  const walletMax = Math.min(Number(quote?.wallet?.availableMinor ?? w?.availableMinor ?? 0), Number(quote?.totalMinor ?? 0));
  const walletSliderValue = Math.min(Number(walletSpend == null ? (quote?.walletAppliedMinor || 0) : walletSpend), walletMax);
  const gatewayBlocked = Boolean(quote && quote.gatewayDueMinor > 0 && !data?.providersConfigured);
  const billingNotReady = Boolean(
    payBlocked
    || quote?.ready === false
    || (data?.billingConfig?.configured === false && quote?.changeType !== 'downgrade')
  );

  const subStatus = data?.subscription?.status || '';
  const statusKey = String(subStatus).toLowerCase();
  const pill = (status) => {
    const key = String(status || '').toLowerCase();
    if (key === 'active' || key === 'paid') return 'sub-pill sub-pill-active';
    if (key === 'trial' || key === 'trialing') return 'sub-pill sub-pill-trial';
    if (key === 'expired' || key === 'failed' || key === 'cancelled' || key === 'locked') return 'sub-pill sub-pill-expired';
    return 'sub-pill sub-pill-open';
  };
  const statusLabel = { active: 'Active', trialing: 'Trial', trial: 'Trial', pending_payment: 'Unpaid', past_due: 'Unpaid', expired: 'Expired', cancelled: 'Cancelled', locked: 'Locked' };
  const hasYearly = Boolean(data?.plans?.some(p => p.priceYearly));

  const page = (
    <div className="sub-page" role="dialog" aria-modal="true" aria-label="My Software Plan">
      <div className="sub-topbar">
        <div className="sub-topbar-inner">
          <button type="button" className="sub-back-btn" onClick={onClose} aria-label="Back"><ArrowLeft size={20} /></button>
          <h2 className="sub-topbar-title">My Software Plan</h2>
        </div>
      </div>
      <div className="sub-body">
        <p className="sub-subtitle">Plan changes and plan invoices. Wallet and referrals are on the Wallet page.</p>
        {error && <div role="alert" className="sub-alert sub-alert-error">{error}</div>}
        {!data ? <div className="sub-loading">Loading…</div> : (
          <>
            <section className="sub-card">
              <div className="sub-card-header" style={{ alignItems: 'flex-start' }}>
                <div style={{ minWidth: 0 }}>
                  <div className="sub-eyebrow">Current plan</div>
                  <h3 className="sub-plan-name">{currentPlan?.name || data.subscription?.planId || 'No plan'}</h3>
                </div>
                <span className={pill(statusKey)}>{subStatus ? (statusLabel[statusKey] || subStatus.replace(/_/g, ' ')) : 'Not started'}</span>
              </div>
              <div className="sub-grid-2">
                <div className="sub-stat">
                  <div className="sub-eyebrow">Billing cycle</div>
                  <div className="sub-stat-value">{data.subscription?.interval ? (data.subscription.interval === 'year' ? 'Yearly' : data.subscription.interval === 'quarter' ? 'Every 3 months' : 'Monthly') : '—'}</div>
                </div>
                <div className="sub-stat">
                  <div className="sub-eyebrow">Renews on</div>
                  <div className="sub-stat-value">{data.subscription?.currentPeriodEnd ? new Date(data.subscription.currentPeriodEnd).toLocaleDateString() : '—'}</div>
                </div>
              </div>
            </section>

            <div className="sub-grid-2">
              <section className="sub-card">
                <div className="sub-eyebrow" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Wallet size={13} /> Wallet balance</div>
                <div className="sub-stat-value" style={{ fontSize: 18 }}>{fmt(w?.availableMinor, w?.currency)} available</div>
                <div className="sub-meta">Cash {fmt(w?.cashMinor, w?.currency)} · Bonus {fmt(w?.bonusMinor, w?.currency)}</div>
                <div className="sub-helper">Held {fmt((w?.heldCashMinor || 0) + (w?.heldBonusMinor || 0), w?.currency)}</div>
                <div className="sub-helper sub-helper-warn">No withdrawals or cash refunds. Wallet credits are only for plan payments/top-ups; bonus credits expire per policy.</div>
              </section>
              <section className="sub-card">
                <div className="sub-eyebrow">Billing setup</div>
                <div className="sub-stat-value" style={{ fontSize: 18 }}>{data.billingConfig?.configured ? 'Configured' : 'Not configured'}</div>
                <div className="sub-meta">{data.billingConfig?.taxMode === 'none' ? 'No tax' : data.billingConfig?.taxMode ? 'Tax ' + data.billingConfig.taxRatePct + '% (' + data.billingConfig.taxMode + ')' : 'Tax and currency are not set up yet'}</div>
                <div className="sub-helper" style={{ color: data.providersConfigured ? '#047857' : '#92400E', fontWeight: 600 }}>{data.providersConfigured ? 'External payment provider ready' : 'External provider unavailable — wallet-only actions remain available'}</div>
              </section>
            </div>

            <section className="sub-card">
              <div className="sub-card-header">
                <h3 className="sub-card-title">Change plan</h3>
              </div>
              {hasYearly && (
                <div className="sub-segment" role="group" aria-label="Billing interval" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
                  <button type="button" className="sub-segment-btn" aria-pressed={interval !== 'year'} onClick={() => setInterval('month')}>Monthly</button>
                  <button type="button" className="sub-segment-btn" aria-pressed={interval === 'year'} onClick={() => setInterval('year')}>Yearly</button>
                </div>
              )}
              <div className="sub-plan-list">
                {data.plans.map(p => {
                  const selected = planId === p.planId;
                  return (
                    <label key={p.planId} className={'sub-plan-card' + (selected ? ' sub-plan-card-selected' : '')}>
                      <div className="sub-radio-row">
                        <input type="radio" name="software-plan" checked={selected} onChange={() => { setPlanId(p.planId); setQuote(null); }} />
                        <div style={{ display: 'grid', gap: 6, minWidth: 0, flex: 1 }}>
                          <div className="sub-plan-card-head">
                            <strong>{p.name}</strong>
                            {p.planId === data.planId ? <span className="sub-pill sub-pill-active">Current plan</span> : null}
                          </div>
                          <div className="sub-plan-price">{fmt(p.priceMonthly * 100, data.billingConfig?.currency)}<span style={{ fontSize: 13, fontWeight: 600, color: '#475569' }}> / month</span></div>
                          {p.priceYearly ? <div className="sub-meta">or {fmt(p.priceYearly * 100, data.billingConfig?.currency)} / year</div> : null}
                          {p.trialDays ? <div className="sub-helper">{p.trialDays}-day trial</div> : null}
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
              <div className="sub-check-row">
                <label className="sub-check"><input type="checkbox" checked={useWallet} onChange={e => { setUseWallet(e.target.checked); setWalletSpend(null); }} /> Use wallet balance</label>
              </div>
              <div className="sub-offer-row">
                <div className="sub-field">
                  <label className="sub-label" htmlFor="sub-offer-code">Offer code</label>
                  <input id="sub-offer-code" className="sub-input" placeholder="Offer code" value={offerCode} onChange={e => setOfferCode(e.target.value.toUpperCase())} />
                </div>
                <button type="button" className="sub-btn sub-btn-secondary" onClick={() => quoteNow()} disabled={busy} style={{ minHeight: 46 }}>Recalculate</button>
              </div>
              {useWallet && (
                <div className="sub-inset">
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 13, fontWeight: 600, color: '#1E293B' }}><span>Wallet amount to use</span><strong style={{ color: '#0F172A' }}>{fmt(walletSliderValue, quote?.currency || w?.currency)}</strong></div>
                  <input type="range" min="0" max={Math.max(0, walletMax)} step="100" value={walletSliderValue} onChange={e => setWalletSpend(Number(e.target.value))} onPointerUp={() => quoteNow({ walletMinor: walletSliderValue })} onKeyUp={() => quoteNow({ walletMinor: walletSliderValue })} aria-label="Wallet amount to use" />
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#475569' }}><span>0</span><span>Max {fmt(walletMax, quote?.currency || w?.currency)}</span></div>
                </div>
              )}
              {quote && (
                <div className="sub-inset">
                  <div className="sub-quote">
                    <div><span>Change</span><strong style={{ textTransform: 'capitalize' }}>{quote.changeType}</strong></div>
                    <div><span>Plan amount</span><span>{fmt(quote.baseMinor, quote.currency)}</span></div>
                    {quote.discountMinor > 0 && <div><span>Offer discount</span><span>-{fmt(quote.discountMinor, quote.currency)}</span></div>}
                    <div><span>Taxable value</span><span>{fmt(quote.taxableMinor, quote.currency)}</span></div>
                    <div><span>GST {quote.taxIncluded ? '(included in plan price)' : '(added)'}</span><span>{fmt(quote.taxMinor, quote.currency)}</span></div>
                    <div className="sub-quote-total"><strong>Total</strong><strong>{fmt(quote.totalMinor, quote.currency)}</strong></div>
                    <div><span>Wallet applied</span><span>-{fmt(quote.walletAppliedMinor, quote.currency)}</span></div>
                    <div><span>Pay by external gateway</span><strong>{fmt(quote.gatewayDueMinor, quote.currency)}</strong></div>
                  </div>
                  {billingNotReady && <div className="sub-helper sub-helper-warn">{PAYMENT_NOT_READY_MESSAGE}</div>}
                  {gatewayBlocked && !billingNotReady && <div className="sub-helper sub-helper-warn">External payments are unavailable. Ask the Super Admin to configure Razorpay/PayPal, or use wallet credit only.</div>}
                  <button type="button" className="sub-btn sub-btn-primary sub-btn-block" disabled={busy || billingNotReady || gatewayBlocked} onClick={checkout}>
                    {busy ? 'Working…' : quote.changeType === 'downgrade' ? 'Schedule downgrade' : quote.gatewayDueMinor === 0 ? 'Pay from wallet' : 'Continue to payment'}
                  </button>
                </div>
              )}
            </section>

            <section className="sub-card">
              <h3 className="sub-card-title">Invoices & receipts</h3>
              {invoices.length === 0 ? <div className="sub-helper">No invoices yet.</div> : (
                <div className="sub-history-list">
                  {invoices.map(inv => (
                    <article key={inv.invoiceId} className="sub-history-item">
                      <div className="sub-history-top">
                        <span className="sub-history-title">{inv.planId || 'Plan'}</span>
                        <span className={pill(inv.status)}>{inv.status}</span>
                      </div>
                      <div>{dateIST(inv.createdAt)}</div>
                      <div>Invoice: {inv.invoiceId} · Receipt: {inv.receiptNo || '—'}</div>
                      <div className="sub-amounts">
                        {[["Base", inv.baseMinor], ["Discount", inv.discountMinor], ["Taxable value", inv.taxableMinor], [inv.taxIncluded ? 'Tax (included)' : 'Tax (added)', inv.taxMinor], ["Total", inv.totalMinor], ["Wallet", inv.walletMinor], ["Gateway", inv.gatewayMinor]].map(([label, amount]) => <div key={label}>{label}: <strong>{invoiceMoney(amount, inv.currency)}</strong></div>)}
                      </div>
                      <div>Period: {dateIST(inv.periodStart)} – {dateIST(inv.periodEnd)}{inv.interval ? ' · ' + inv.interval : ''}</div>
                      <div>Provider: {inv.provider || '—'} · Reference: {inv.providerRef || '—'}</div>
                      {inv.failureReason && <div style={{ color: '#92400E' }}>{inv.failureReason}</div>}
                      <div>Receipt delivery: <strong>{inv.receiptDelivery?.status || 'not recorded'}</strong>{inv.receiptDelivery?.channel ? ' · ' + inv.receiptDelivery.channel : ''}{inv.receiptDelivery?.attempts != null ? ' · ' + inv.receiptDelivery.attempts + ' attempt(s)' : ''}</div>
                      {inv.receiptDelivery?.reason && <div>Reason: {inv.receiptDelivery.reason}</div>}
                      {inv.receiptDelivery?.status === 'logged' && <div style={{ color: '#92400E' }}>Logged only; delivery is not confirmed.</div>}
                      {inv.receiptDelivery?.sentAt && <div>Sent: {dateIST(inv.receiptDelivery.sentAt)}</div>}
                      <details>
                        <summary>Delivery history ({inv.receiptDelivery?.history?.length || 0})</summary>
                        {inv.receiptDelivery?.history?.length ? <ul style={{ paddingLeft: 20 }}>{inv.receiptDelivery.history.map((h, i) => <li key={h._id || (h.at + '-' + i)}>{dateIST(h.at)} · {h.status} · {h.channel || '—'}{h.target ? ' · ' + h.target : ''}{h.reason ? ' · ' + h.reason : ''}</li>)}</ul> : <div>No delivery attempts recorded.</div>}
                      </details>
                      {inv.status === 'paid' && <div className="sub-history-actions">
                        <button type="button" className="sub-btn sub-btn-secondary sub-btn-sm" onClick={() => api.softwarePlanReceipt(inv.invoiceId).catch(e => setError(e.message))}><Download size={14} /> Download receipt</button>
                        <button type="button" className="sub-btn sub-btn-ghost sub-btn-sm" disabled={deliveringId !== null} onClick={() => deliverReceipt(inv.invoiceId)}>{deliveringId === inv.invoiceId ? 'Requesting…' : 'Resend receipt'}</button>
                      </div>}
                    </article>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
  return typeof document === 'undefined' ? page : createPortal(page, document.body);
}
