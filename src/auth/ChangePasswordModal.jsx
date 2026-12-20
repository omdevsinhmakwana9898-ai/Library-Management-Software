import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Check, Eye, EyeOff, ShieldCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '../utils/api';
import './account-pages.css';

// Issue #15: current password is mandatory when one exists. Google-only users must prove a
// verified email/mobile with an OTP before setting their first password.
export const ChangePasswordModal = ({ onClose, hasPassword = true }) => {
  const [f, setF] = useState({ cur: '', next: '', confirm: '', code: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [resendWait, setResendWait] = useState(0);
  const [shown, setShown] = useState({ cur: false, next: false, confirm: false });

  useEffect(() => {
    if (resendWait <= 0) return undefined;
    const timer = setTimeout(() => setResendWait((seconds) => seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendWait]);

  const sendCode = async () => {
    setBusy(true); setError('');
    try {
      const r = await api.setupPasswordStart();
      setSentTo(r.sentTo || r.via || 'your verified contact');
      setResendWait(30);
      toast.success('Verification code sent');
    } catch (err) { setError(err.message || 'Could not send code'); }
    finally { setBusy(false); }
  };

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    if (f.next.length < 8) return setError('New password must be at least 8 characters');
    if (f.next !== f.confirm) return setError('New passwords do not match');
    if (hasPassword && f.next === f.cur) return setError('New password must be different from the current one');
    if (!hasPassword && !/^\d{6}$/.test(f.code.trim())) return setError('Enter the 6-digit code');
    setBusy(true);
    try {
      if (hasPassword) await api.changePassword(f.cur, f.next);
      else await api.setupPasswordComplete(f.code.trim(), f.next);
      toast.success(hasPassword ? 'Password changed' : 'Password set');
      onClose();
    } catch (err) { setError(err.message || 'Could not save password'); }
    finally { setBusy(false); }
  };
  const title = hasPassword ? 'Change Password' : 'Set Password';
  const field = (k, label, ac) => (
    <div className="cp-field">
      <label className="cp-label" htmlFor={'cp-' + k}>{label}</label>
      <span className="cp-input-wrap">
        <input id={'cp-' + k} className="cp-input" type={shown[k] ? 'text' : 'password'} autoComplete={ac} value={f[k]} onChange={e => setF({ ...f, [k]: e.target.value })} required={k !== 'cur' || hasPassword} />
        <button type="button" className="cp-eye-btn" onClick={() => setShown(s => ({ ...s, [k]: !s[k] }))} aria-label={(shown[k] ? 'Hide ' : 'Show ') + label.toLowerCase()} aria-pressed={shown[k]}>
          {shown[k] ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </span>
    </div>
  );
  const rules = [
    ['At least 8 characters', f.next.length >= 8],
    ['New password and confirmation match', f.next.length > 0 && f.next === f.confirm],
    ...(hasPassword ? [['Different from your current password', f.next.length > 0 && f.cur.length > 0 && f.next !== f.cur]] : []),
  ];
  const page = (
    <div className="cp-page" role="dialog" aria-modal="true" aria-label={hasPassword ? 'Change password' : 'Set password'}>
      <div className="cp-topbar">
        <div className="cp-topbar-inner">
          <button type="button" className="cp-back-btn" onClick={onClose} aria-label="Back"><ArrowLeft size={20} /></button>
          <h2 className="cp-topbar-title">{title}</h2>
        </div>
      </div>
      <div className="cp-body">
        <p className="cp-subtitle">{hasPassword ? 'Update the password you use to sign in to My Library OS.' : 'Create a password so you can also sign in with your email or mobile and password.'}</p>
        <form onSubmit={submit} className="cp-form">
          <section className="cp-card">
            <div className="cp-card-header">
              <h3 className="cp-card-title">{hasPassword ? 'Password details' : 'Verify and set password'}</h3>
            </div>
            {hasPassword && field('cur', 'Current password', 'current-password')}
            {!hasPassword && (
              <div className="cp-verify">
                <p className="cp-helper">We will send a 6-digit code to your verified email or mobile.</p>
                <div>
                  <button id="password-setup-resend" type="button" className="cp-btn cp-btn-secondary cp-btn-sm" onClick={sendCode} disabled={busy || resendWait > 0}>{sentTo ? (resendWait > 0 ? 'Resend code in ' + resendWait + 's' : 'Resend code') : 'Send code'}</button>
                </div>
                {sentTo && <div className="cp-sent">Sent to {sentTo}</div>}
                <div className="cp-field">
                  <label className="cp-label" htmlFor="cp-code">6-digit code</label>
                  <input id="cp-code" className="cp-input cp-code-input" inputMode="numeric" maxLength={6} value={f.code} onChange={e => setF({ ...f, code: e.target.value.replace(/\D/g, '') })} required />
                </div>
              </div>
            )}
            {field('next', 'New password', 'new-password')}
            {field('confirm', 'Confirm new password', 'new-password')}
            <div className="cp-shield">
              <div className="cp-shield-title"><ShieldCheck size={16} /> Password requirements</div>
              <ul className="cp-rules">
                {rules.map(([text, ok]) => (
                  <li key={text} className={'cp-rule' + (ok ? ' cp-rule-ok' : '')}>
                    <span className="cp-rule-dot">{ok && <Check size={11} strokeWidth={3} />}</span>{text}
                  </li>
                ))}
              </ul>
            </div>
            {error && <div role="alert" className="cp-alert cp-alert-error">{error}</div>}
          </section>
          <div className="cp-form-actions">
            <button type="submit" className="cp-btn cp-btn-primary" disabled={busy}>{busy ? 'Saving…' : hasPassword ? 'Change password' : 'Set password'}</button>
            <button type="button" className="cp-btn cp-btn-secondary" onClick={onClose}>Cancel</button>
          </div>
        </form>
      </div>
    </div>
  );
  return typeof document === 'undefined' ? page : createPortal(page, document.body);
};
