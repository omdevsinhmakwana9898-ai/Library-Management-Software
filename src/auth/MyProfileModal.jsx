import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  Download,
  RefreshCw,
  ShieldCheck,
  Mail,
  Smartphone,
  CheckCircle2,
  Link2Off,
  Printer,
  Share2,
  History,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '../utils/api';
import { ChangePasswordModal } from './ChangePasswordModal';
import { ContactChoices } from '../components/ContactChoices';
import { legalHref } from '../utils/support';
import './my-profile.css';

const escapeHtml = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function ReauthFields({ data, auth, setAuth }) {
  if (!data?.permissions?.sensitiveLibraryReauth && !data?.owner) return null;
  const hasPassword = Boolean(data?.user?.hasPassword);
  return (
    <div className="mp-reauth">
      <div className="mp-reauth-title">Confirm it is you</div>
      {hasPassword ? (
        <label className="mp-field">
          <span className="mp-label">Current password</span>
          <input
            className="mp-input"
            type="password"
            autoComplete="current-password"
            value={auth.currentPassword}
            onChange={(e) => setAuth({ ...auth, currentPassword: e.target.value, reauthToken: '' })}
            placeholder="Required for login email/mobile or library contact changes"
          />
        </label>
      ) : null}
      <div className="mp-row">
        <button type="button" className="mp-btn mp-btn-secondary mp-btn-sm" disabled={auth.busy} onClick={() => auth.startOtp('email')}>
          <Mail size={14} /> Send code to verified email
        </button>
        {data?.user?.mobileVerified && (
          <button type="button" className="mp-btn mp-btn-secondary mp-btn-sm" disabled={auth.busy} onClick={() => auth.startOtp('mobile')}>
            <Smartphone size={14} /> Send SMS
          </button>
        )}
      </div>
      {auth.otpSent && !auth.reauthToken && (
        <div className="mp-row">
          <input
            className="mp-input"
            style={{ maxWidth: 160 }}
            inputMode="numeric"
            maxLength={6}
            placeholder="Security code"
            value={auth.reauthCode}
            onChange={(e) => setAuth({ ...auth, reauthCode: e.target.value.replace(/\D/g, '') })}
          />
          <button
            type="button"
            className="mp-btn mp-btn-primary mp-btn-sm"
            disabled={auth.busy || auth.reauthCode.length !== 6}
            onClick={() => auth.completeOtp()}
          >
            Verify
          </button>
        </div>
      )}
      {auth.reauthToken && (
        <div className="mp-reauth-verified">
          <CheckCircle2 size={15} /> Security check verified. Save your change within 10 minutes.
        </div>
      )}
    </div>
  );
}

export function MyProfileModal({ onClose }) {
  const [data, setData] = useState(null);
  const [history, setHistory] = useState(null);
  const [form, setForm] = useState({ name: '', libraryName: '', city: '', address: '', phone: '', contactEmail: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pwOpen, setPwOpen] = useState(false);
  const [contact, setContact] = useState(null);
  const [authState, setAuthState] = useState({ currentPassword: '', reauthCode: '', reauthToken: '', otpSent: false, busy: false });

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && !pwOpen) onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, pwOpen]);

  const apply = (r) => {
    setData(r);
    setForm({
      name: r.ownerDetails?.name || r.user?.name || '',
      libraryName: r.libraryDetails?.name || '',
      city: r.libraryDetails?.city || '',
      address: r.libraryDetails?.address || '',
      phone: r.libraryDetails?.phone || '',
      contactEmail: r.libraryDetails?.contactEmail || '',
    });
  };
  const load = async () => {
    setError('');
    try {
      const [r, h] = await Promise.all([api.profile(), api.registrationConfirmationHistory().catch(() => null)]);
      apply(r);
      setHistory(h);
    } catch (e) {
      setError(e.message || 'Could not load your profile');
    }
  };
  useEffect(() => { load(); }, []);

  const auth = useMemo(
    () => ({
      ...authState,
      startOtp: async (via) => {
        setAuthState((s) => ({ ...s, busy: true, reauthToken: '', reauthCode: '' }));
        setError('');
        try {
          await api.reauthStart(via);
          setAuthState((s) => ({ ...s, busy: false, otpSent: true }));
          toast.success(`Security code sent to your verified ${via}`);
        } catch (e) {
          setAuthState((s) => ({ ...s, busy: false }));
          setError(e.message);
        }
      },
      completeOtp: async () => {
        setAuthState((s) => ({ ...s, busy: true }));
        setError('');
        try {
          const r = await api.reauthComplete(authState.reauthCode);
          setAuthState((s) => ({ ...s, busy: false, reauthToken: r.reauthToken }));
          toast.success('Security check complete');
        } catch (e) {
          setAuthState((s) => ({ ...s, busy: false }));
          setError(e.message);
        }
      },
    }),
    [authState]
  );
  const authPayload = () =>
    authState.reauthToken ? { reauthToken: authState.reauthToken } : { currentPassword: authState.currentPassword };
  const resetAuth = () => setAuthState({ currentPassword: '', reauthCode: '', reauthToken: '', otpSent: false, busy: false });

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    const sensitive =
      form.phone !== (data?.libraryDetails?.phone || '') ||
      form.contactEmail !== (data?.libraryDetails?.contactEmail || '');
    try {
      const r = await api.updateProfile({
        name: form.name,
        ...(data?.permissions?.canEditLibrary
          ? {
              library: {
                name: form.libraryName,
                city: form.city,
                address: form.address,
                phone: form.phone,
                contactEmail: form.contactEmail,
              },
              ...(sensitive ? authPayload() : {}),
            }
          : {}),
      });
      apply(r);
      resetAuth();
      toast.success('Profile saved');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const startContact = async () => {
    if (!contact) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const r = await api.contactStart({ channel: contact.channel, value: contact.value, ...authPayload() });
      setContact((c) => ({ ...c, stage: 'verify', sentTo: r.sentTo }));
      setNotice(`Verification code sent to ${r.sentTo}.`);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const verifyContact = async () => {
    if (!contact) return;
    setBusy(true);
    setError('');
    try {
      const r = await api.contactVerify({ channel: contact.channel, value: contact.value, code: contact.code });
      apply(r);
      setContact(null);
      resetAuth();
      toast.success('Contact verified');
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const unlink = async (channel) => {
    if (!window.confirm(`Unlink this ${channel}? You must keep another verified login method.`)) return;
    setBusy(true);
    setError('');
    try {
      const r = await api.contactUnlink({ channel, ...authPayload() });
      apply(r);
      resetAuth();
      toast.success('Contact unlinked');
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const retry = async () => {
    setBusy(true);
    setError('');
    try {
      const c = await api.retryRegistrationConfirmation();
      setData((d) => ({ ...d, registrationConfirmation: c }));
      setHistory(await api.registrationConfirmationHistory().catch(() => history));
      toast.success('Confirmation delivery retried');
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const confirmation = data?.registrationConfirmation;
  const confirmationText = () =>
    confirmation
      ? [
          `Registration confirmation ${confirmation.confirmationNumber}`,
          `${confirmation.libraryName} (${confirmation.libraryId})`,
          `Owner: ${confirmation.ownerName || ''}`,
          `Plan: ${confirmation.planName || 'No plan'}${confirmation.interval ? ` (${confirmation.interval})` : ''}`,
          `Account status: ${confirmation.paymentStatus}`,
          'This confirms registration only. It is not a payment receipt.',
        ].join('\n')
      : '';
  const share = async () => {
    try {
      if (navigator.share) await navigator.share({ title: 'My Library OS registration confirmation', text: confirmationText() });
      else await navigator.clipboard.writeText(confirmationText());
      toast.success(navigator.share ? 'Shared' : 'Confirmation copied');
    } catch {
      /* user cancelled */
    }
  };
  const print = () => {
    if (!confirmation) return;
    const w = window.open('', '_blank');
    if (!w) return setError('Allow pop-ups to print the confirmation');
    w.document.write(
      `<!doctype html><title>${escapeHtml(confirmation.confirmationNumber)}</title><h2>My Library OS — Registration Confirmation</h2><p><b>${escapeHtml(confirmation.confirmationNumber)}</b></p><p>${escapeHtml(confirmation.libraryName)} (${escapeHtml(confirmation.libraryId)})</p><p>Owner: ${escapeHtml(confirmation.ownerName || '')}</p><p>Plan: ${escapeHtml(confirmation.planName || 'No plan')} ${escapeHtml(confirmation.interval || '')}</p><p>Account status: ${escapeHtml(confirmation.paymentStatus)}</p><p><b>This confirms registration only. It is not a payment receipt.</b></p>`
    );
    w.document.close();
    w.focus();
    w.print();
  };

  const page = (
    <div className="mp-page" role="dialog" aria-modal="true" aria-label="My Profile">
      <div className="mp-topbar">
        <div className="mp-topbar-inner">
          <button type="button" className="mp-back-btn" onClick={onClose} aria-label="Back">
            <ArrowLeft size={19} />
          </button>
          <h2 className="mp-topbar-title">My Profile</h2>
        </div>
      </div>

      <div className="mp-body">
        <p className="mp-subtitle">Owner login details, library contact details and your registration confirmation.</p>

        {error && (
          <div role="alert" className="mp-alert mp-alert-error">
            {error}
          </div>
        )}
        {notice && (
          <div role="status" className="mp-alert mp-alert-notice">
            {notice}
          </div>
        )}

        {!data ? (
          <div className="mp-loading">Loading…</div>
        ) : (
          <>
            <form onSubmit={save} className="mp-form">
              <section className="mp-card" aria-label="Owner profile">
                <div className="mp-card-header">
                  <h3 className="mp-card-title">Owner profile</h3>
                </div>

                <label className="mp-field">
                  <span className="mp-label">Your name</span>
                  <input
                    className="mp-input"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    required
                  />
                </label>

                <div className="mp-grid-2">
                  <div className="mp-field">
                    <span className="mp-label">Login email</span>
                    <div className="mp-readonly-box">
                      <span className="mp-readonly-value">
                        {data.ownerDetails?.email || <em className="mp-not-linked">Not linked</em>}
                        {data.ownerDetails?.emailVerified && <CheckCircle2 size={15} color="#15803D" aria-label="Verified" />}
                      </span>
                      <button
                        type="button"
                        className="mp-btn mp-btn-secondary mp-btn-sm"
                        onClick={() => setContact({ channel: 'email', value: '', code: '', stage: 'enter' })}
                      >
                        Edit
                      </button>
                    </div>
                  </div>

                  <div className="mp-field">
                    <span className="mp-label">Login mobile</span>
                    <div className="mp-readonly-box">
                      <span className="mp-readonly-value">
                        {data.ownerDetails?.mobile || <em className="mp-not-linked">Not linked</em>}
                        {data.ownerDetails?.mobileVerified && <CheckCircle2 size={15} color="#15803D" aria-label="Verified" />}
                      </span>
                      <button
                        type="button"
                        className="mp-btn mp-btn-secondary mp-btn-sm"
                        onClick={() => setContact({ channel: 'mobile', value: '', code: '', stage: 'enter' })}
                      >
                        Edit
                      </button>
                    </div>
                  </div>
                </div>

                <div className="mp-row">
                  <button type="button" className="mp-btn mp-btn-secondary mp-btn-sm" onClick={() => setPwOpen(true)}>
                    <ShieldCheck size={15} /> {data.user?.hasPassword ? 'Change password' : 'Set password'}
                  </button>
                  {data.ownerDetails?.email && (
                    <button type="button" className="mp-btn mp-btn-danger-ghost mp-btn-sm" onClick={() => unlink('email')}>
                      <Link2Off size={14} /> Unlink email
                    </button>
                  )}
                  {data.ownerDetails?.mobile && (
                    <button type="button" className="mp-btn mp-btn-danger-ghost mp-btn-sm" onClick={() => unlink('mobile')}>
                      <Link2Off size={14} /> Unlink mobile
                    </button>
                  )}
                </div>
              </section>

              {contact && (
                <section className="mp-card mp-card-highlight" aria-label={`Verify new ${contact.channel}`}>
                  <div className="mp-card-header">
                    <h3 className="mp-card-title">Verify new {contact.channel}</h3>
                  </div>
                  {contact.stage === 'enter' ? (
                    <>
                      <label className="mp-field">
                        <span className="mp-label">New {contact.channel}</span>
                        <input
                          className="mp-input"
                          type={contact.channel === 'email' ? 'email' : 'tel'}
                          value={contact.value}
                          onChange={(e) => setContact({ ...contact, value: e.target.value })}
                          placeholder={contact.channel === 'email' ? 'name@example.com' : '10-digit mobile'}
                        />
                      </label>
                      <ReauthFields data={data} auth={auth} setAuth={setAuthState} />
                      <div className="mp-row">
                        <button
                          type="button"
                          className="mp-btn mp-btn-primary mp-btn-sm"
                          disabled={busy || !contact.value}
                          onClick={startContact}
                        >
                          Send verification code
                        </button>
                        <button
                          type="button"
                          className="mp-btn mp-btn-secondary mp-btn-sm"
                          onClick={() => { setContact(null); resetAuth(); }}
                        >
                          Cancel
                        </button>
                      </div>
                      {contact.channel === 'mobile' && !data.services?.mobileVerification && (
                        <p className="mp-helper" style={{ color: '#B45309' }}>
                          Mobile verification is not configured. No email fallback will be used.
                        </p>
                      )}
                    </>
                  ) : (
                    <>
                      <p className="mp-helper">
                        Enter the code sent to <strong>{contact.sentTo}</strong>. It is bound to this account and this new value.
                      </p>
                      <input
                        className="mp-input"
                        style={{ maxWidth: 180 }}
                        inputMode="numeric"
                        maxLength={6}
                        value={contact.code}
                        onChange={(e) => setContact({ ...contact, code: e.target.value.replace(/\D/g, '') })}
                        placeholder="6-digit code"
                      />
                      <div className="mp-row">
                        <button
                          type="button"
                          className="mp-btn mp-btn-primary mp-btn-sm"
                          disabled={busy || contact.code.length !== 6}
                          onClick={verifyContact}
                        >
                          Verify and save
                        </button>
                        <button type="button" className="mp-btn mp-btn-secondary mp-btn-sm" onClick={() => setContact(null)}>
                          Cancel
                        </button>
                      </div>
                    </>
                  )}
                </section>
              )}

              <section className="mp-card" aria-label="Library details">
                <div className="mp-card-header">
                  <h3 className="mp-card-title">Library details</h3>
                  <span className="mp-badge">
                    {data.permissions?.canEditLibrary
                      ? 'Owner-only fields'
                      : data.permissions?.readOnly
                      ? 'Read-only access'
                      : 'Library owner only'}
                  </span>
                </div>

                <div className="mp-grid-2">
                  <label className="mp-field">
                    <span className="mp-label">Library name</span>
                    <input
                      className="mp-input"
                      value={form.libraryName}
                      disabled={!data.permissions?.canEditLibrary}
                      onChange={(e) => setForm({ ...form, libraryName: e.target.value })}
                    />
                  </label>

                  <label className="mp-field">
                    <span className="mp-label">City</span>
                    <input
                      className="mp-input"
                      value={form.city}
                      disabled={!data.permissions?.canEditLibrary}
                      onChange={(e) => setForm({ ...form, city: e.target.value })}
                    />
                  </label>
                </div>

                <label className="mp-field">
                  <span className="mp-label">Address</span>
                  <input
                    className="mp-input"
                    value={form.address}
                    disabled={!data.permissions?.canEditLibrary}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                  />
                </label>

                <div className="mp-grid-2">
                  <label className="mp-field">
                    <span className="mp-label">Library contact mobile</span>
                    <input
                      className="mp-input"
                      value={form.phone}
                      disabled={!data.permissions?.canEditLibrary}
                      onChange={(e) => setForm({ ...form, phone: e.target.value })}
                      placeholder="Public contact number"
                    />
                  </label>

                  <label className="mp-field">
                    <span className="mp-label">Library contact email</span>
                    <input
                      className="mp-input"
                      value={form.contactEmail}
                      disabled={!data.permissions?.canEditLibrary}
                      onChange={(e) => setForm({ ...form, contactEmail: e.target.value })}
                      placeholder="Public contact email"
                    />
                  </label>
                </div>

                <p className="mp-helper">
                  These are public library contact details, separate from your verified login email/mobile. Changing them requires your current password or a security code.
                </p>

                {data.permissions?.canEditLibrary &&
                  (form.phone !== (data.libraryDetails?.phone || '') ||
                    form.contactEmail !== (data.libraryDetails?.contactEmail || '')) && (
                    <ReauthFields data={data} auth={auth} setAuth={setAuthState} />
                  )}

                <div className="mp-form-actions">
                  <button type="submit" className="mp-btn mp-btn-primary" disabled={busy}>
                    {busy ? 'Saving…' : 'Save changes'}
                  </button>
                  <button type="button" className="mp-btn mp-btn-secondary" onClick={() => setPwOpen(true)}>
                    <ShieldCheck size={16} /> {data.user?.hasPassword ? 'Change password' : 'Set password'}
                  </button>
                </div>
              </section>
            </form>

            <section className="mp-card" aria-label="Registration confirmation">
              <div className="mp-card-header">
                <h3 className="mp-card-title">Registration confirmation</h3>
              </div>

              {confirmation ? (
                <>
                  <div className="mp-reg-code">{confirmation.confirmationNumber}</div>
                  <div className="mp-reg-meta">
                    {confirmation.libraryName} · {confirmation.planName || 'No plan'}
                    {confirmation.interval ? ` (${confirmation.interval})` : ''}
                  </div>
                  <div className="mp-pill-row">
                    <span className={`mp-pill${String(confirmation.paymentStatus || '').toLowerCase() === 'active' || String(confirmation.paymentStatus || '').toLowerCase() === 'paid' ? ' mp-pill-ok' : ''}`}>
                      Account: {confirmation.paymentStatus}
                    </span>
                    <span className={`mp-pill${String(confirmation.delivery?.status || '').toLowerCase() === 'sent' || String(confirmation.delivery?.status || '').toLowerCase() === 'delivered' ? ' mp-pill-ok' : ''}`}>
                      Delivery: {confirmation.delivery?.status || 'pending'}
                    </span>
                  </div>
                  <p className="mp-helper">This confirms registration only. It is not a payment receipt.</p>

                  <div className="mp-reg-actions">
                    <div className="mp-reg-actions-row1">
                      <button
                        type="button"
                        className="mp-btn mp-btn-secondary mp-btn-sm"
                        onClick={() => api.downloadRegistrationConfirmation('pdf').catch((e) => setError(e.message))}
                      >
                        <Download size={14} /> PDF
                      </button>
                      <button
                        type="button"
                        className="mp-btn mp-btn-secondary mp-btn-sm"
                        onClick={() => api.downloadRegistrationConfirmation('txt').catch((e) => setError(e.message))}
                      >
                        <Download size={14} /> Text
                      </button>
                      <button type="button" className="mp-btn mp-btn-secondary mp-btn-sm" onClick={print}>
                        <Printer size={14} /> Print
                      </button>
                    </div>
                    <div className="mp-reg-actions-row2">
                      <button type="button" className="mp-btn mp-btn-ghost mp-btn-sm" onClick={share}>
                        <Share2 size={14} /> Share
                      </button>
                      <button type="button" className="mp-btn mp-btn-ghost mp-btn-sm" disabled={busy} onClick={retry}>
                        <RefreshCw size={14} /> Retry delivery
                      </button>
                    </div>
                  </div>

                  {history && (
                    <div className="mp-history">
                      <div className="mp-history-title">
                        <History size={14} /> Delivery attempts ({history.delivery?.attempts || 0})
                      </div>
                      {(history.delivery?.history || []).length === 0 ? (
                        <div>No delivery attempts recorded.</div>
                      ) : (
                        (history.delivery.history || [])
                          .slice(-5)
                          .reverse()
                          .map((h, i) => (
                            <div key={i} className="mp-history-item">
                              {h.at ? new Date(h.at).toLocaleString() : ''} · {h.channel || 'delivery'} · {h.status || h.reason || 'attempt'}
                            </div>
                          ))
                      )}
                    </div>
                  )}
                </>
              ) : (
                <p className="mp-helper">Not available yet.</p>
              )}
            </section>

            <section className="mp-card" aria-label="Contact Us">
              <div className="mp-card-header">
                <h3 className="mp-card-title">Contact Us</h3>
              </div>
              <div className="mp-contact-wrap">
                <ContactChoices />
              </div>
              <p className="mp-legal-links">
                <a href={legalHref('/privacy')}>Privacy Policy</a>
                <a href={legalHref('/terms')}>Terms & Conditions</a>
                <a href={legalHref('/')}>About</a>
                <a href={legalHref('/refund')}>Refund & Cancellation</a>
              </p>
            </section>
          </>
        )}
      </div>

      {pwOpen && (
        <ChangePasswordModal
          onClose={() => {
            setPwOpen(false);
            load();
          }}
          hasPassword={Boolean(data?.user?.hasPassword)}
        />
      )}
    </div>
  );

  return createPortal(page, document.body);
}
