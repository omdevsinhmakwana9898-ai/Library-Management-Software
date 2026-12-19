import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { api } from '../utils/api';
import { SystemWhatsAppAdmin } from './SystemWhatsAppAdmin';

const emptyGmail = { senderName: '', address: '', appPassword: '' };

export function MessagingAdmin({ accountMobile = '' }) {
  const [gmail, setGmail] = useState(emptyGmail);
  const [saved, setSaved] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [testMobile, setTestMobile] = useState('');
  const [oauthNotice, setOauthNotice] = useState(null);
  const [redirectUri, setRedirectUri] = useState('');

  const applyCfg = (cfg) => {
    setSaved(cfg);
    if (cfg?.gmailOauth?.redirectUri) setRedirectUri(cfg.gmailOauth.redirectUri);
  };

  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      const status = url.searchParams.get('gmail_oauth');
      if (!status) return;
      const reason = url.searchParams.get('reason') || '';
      setOauthNotice(status === 'connected'
        ? { ok: true, text: 'Gmail connected. Gmail (Google OAuth) is now the active sender.' }
        : { ok: false, text: `Gmail connection failed${reason ? ` (${reason.replace(/_/g, ' ')})` : ''}. Please try Connect Gmail again.` });
      url.searchParams.delete('gmail_oauth');
      url.searchParams.delete('reason');
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    let cancelled = false;
    api.adminMessagingConfig()
      .then(cfg => {
        if (cancelled) return;
        applyCfg(cfg);
        setGmail({ senderName: cfg?.gmail?.senderName || '', address: cfg?.gmail?.address || '', appPassword: '' });
      })
      .catch(err => { if (!cancelled) toast.error(err.message || 'Could not load messaging settings'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const saveGmail = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const body = {
        gmail: {
          senderName: gmail.senderName,
          address: gmail.address,
          ...(gmail.appPassword ? { appPassword: gmail.appPassword } : {}),
        },
      };
      const cfg = await api.adminUpdateMessagingConfig(body);
      applyCfg(cfg);
      setGmail(g => ({ ...g, appPassword: '' }));
      toast.success(cfg?.gmail?.configured ? 'Gmail sender saved' : 'Gmail sender updated');
    } catch (err) {
      toast.error(err.message || 'Could not save Gmail sender');
    } finally { setBusy(false); }
  };

  const sendTestEmail = async () => {
    setBusy(true);
    try {
      const r = await api.adminTestMessagingEmail();
      toast.success(r?.sent ? `Test email sent to ${r.to}` : `Test email recorded for ${r.to}`);
    } catch (err) {
      toast.error(err.message || 'Test email failed');
    } finally { setBusy(false); }
  };

  const sendTestWhatsapp = async (e) => {
    e?.preventDefault();
    setBusy(true);
    try {
      const r = await api.adminTestMessagingWhatsapp(accountMobile ? {} : { mobile: testMobile });
      toast.success(`Test WhatsApp sent to ${r.to}`);
    } catch (err) {
      toast.error(err.message || 'Test WhatsApp failed');
    } finally { setBusy(false); }
  };

  const activeMode = saved?.emailSenderMode === 'gmail_oauth' ? 'gmail_oauth' : 'smtp';
  const oauth = saved?.gmailOauth || {};

  const run = async (fn) => {
    setBusy(true);
    try { await fn(); } catch (err) {
      toast.error(err.message || 'Something went wrong');
    } finally { setBusy(false); }
  };
  const connectGmail = () => run(async () => {
    const r = await api.adminGmailOauthAuthUrl();
    if (r?.redirectUri) setRedirectUri(r.redirectUri);
    if (!r?.url) throw new Error('Google authorization URL was not returned');
    window.location.assign(r.url);
  });
  const disconnectGmail = () => run(async () => {
    if (!window.confirm('Disconnect Gmail (Google OAuth)? Emails will go back to the SMTP / App Password sender.')) return;
    applyCfg(await api.adminGmailOauthDisconnect());
    setOauthNotice(null);
    toast.success('Gmail disconnected. SMTP / App Password is the active sender.');
  });
  const useMode = (mode) => run(async () => {
    applyCfg(await api.adminUpdateMessagingConfig({ emailSenderMode: mode }));
    toast.success(mode === 'gmail_oauth' ? 'Gmail (Google OAuth) is now the active sender' : 'SMTP / App Password is now the active sender');
  });

  const badge = (active) => (
    <span style={{ fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 999, whiteSpace: 'nowrap', background: active ? '#dcfce7' : '#f1f5f9', color: active ? '#166534' : '#475569', border: `1px solid ${active ? '#86efac' : '#e2e8f0'}` }}>
      {active ? 'Active sender' : 'Saved, not active'}
    </span>
  );
  const cardStyle = (active) => ({ padding: 16, display: 'grid', gap: 12, minWidth: 0, border: active ? '2px solid #22c55e' : undefined });
  const headRow = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' };
  const btnRow = { display: 'flex', gap: 8, flexWrap: 'wrap' };

  return (
    <div id="messaging-settings" style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div>
        <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 4px' }}>Messaging / Sender settings</h2>
        <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: 0 }}>
          Platform email uses this Gmail sender when it is saved. Otherwise My Library OS keeps using the server SMTP sender. WhatsApp uses the connected system number.
        </p>
      </div>

      {oauthNotice && (
        <div id="gmail-oauth-notice" role="status" style={{ padding: '10px 12px', borderRadius: 8, fontSize: 13, background: oauthNotice.ok ? '#dcfce7' : '#fee2e2', color: oauthNotice.ok ? '#166534' : '#991b1b' }}>{oauthNotice.text}</div>
      )}
      <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
        Sender method: both options stay saved. Whichever you saved, connected, or selected last sends the emails.
      </p>

      <form className="premium-card" id="smtp-sender-card" onSubmit={saveGmail} style={cardStyle(activeMode === 'smtp')}>
        <div style={headRow}>
          <h3 style={{ margin: 0, fontSize: 16 }}>SMTP / App Password (Permanent)</h3>
          {!loading && badge(activeMode === 'smtp')}
        </div>
        <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
          {loading ? 'Loading…' : saved?.gmail?.configured
            ? `Saved sender ${saved.gmail.senderName ? `${saved.gmail.senderName} ` : ''}<${saved.gmail.address}>. App password is stored encrypted.`
            : 'No Gmail sender saved. Platform mail still uses the server SMTP settings.'}
        </p>
        <div className="form-group">
          <label className="form-label" htmlFor="gmail-sender-name">Sender name</label>
          <input id="gmail-sender-name" className="form-input" value={gmail.senderName} onChange={e => setGmail(g => ({ ...g, senderName: e.target.value }))} placeholder={saved?.gmail?.senderName || 'My Library OS'} autoComplete="organization" />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="gmail-address">Gmail address</label>
          <input id="gmail-address" className="form-input" type="email" value={gmail.address} onChange={e => setGmail(g => ({ ...g, address: e.target.value }))} placeholder={saved?.gmail?.address || 'sender@gmail.com'} autoComplete="off" />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="gmail-app-password">Gmail app password {saved?.gmail?.appPasswordSet ? '(saved ••••••••)' : ''}</label>
          <input id="gmail-app-password" className="form-input" type="password" value={gmail.appPassword} onChange={e => setGmail(g => ({ ...g, appPassword: e.target.value }))} placeholder={saved?.gmail?.appPasswordSet ? 'Leave blank to keep' : ''} autoComplete="new-password" />
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button id="gmail-save" className="btn btn-primary btn-sm" type="submit" disabled={busy}>Save Gmail sender</button>
          <button id="gmail-test-email" className="btn btn-secondary btn-sm" type="button" onClick={sendTestEmail} disabled={busy}>Send test email</button>
          {activeMode !== 'smtp' && (
            <button id="smtp-use-active" className="btn btn-secondary btn-sm" type="button" onClick={() => useMode('smtp')} disabled={busy}>Use as active sender</button>
          )}
        </div>
        <p style={{ margin: 0, fontSize: 12, color: 'var(--text-tertiary)' }}>The test email goes only to the signed-in Super Admin email address.</p>
      </form>

      <div className="premium-card" id="gmail-oauth-card" style={cardStyle(activeMode === 'gmail_oauth')}>
        <div style={headRow}>
          <h3 style={{ margin: 0, fontSize: 16 }}>Connect Gmail (Google OAuth)</h3>
          {!loading && badge(activeMode === 'gmail_oauth')}
        </div>
        <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)', overflowWrap: 'anywhere' }}>
          {loading ? 'Loading…' : oauth.connected
            ? `Connected Gmail: ${oauth.email}${oauth.connectedAt ? ` (since ${new Date(oauth.connectedAt).toLocaleString()})` : ''}.`
            : 'Not connected. Sign in with Google to let My Library OS send email from that Gmail account.'}
        </p>
        {!loading && oauth.configured === false && (
          <p id="gmail-oauth-missing" style={{ margin: 0, fontSize: 12, color: '#b45309' }}>
            Server is missing {(oauth.missingEnv || []).join(', ') || 'Google OAuth settings'}. Connect Gmail will work once it is added to the backend.
          </p>
        )}
        <div style={btnRow}>
          <button id="gmail-oauth-connect" className="btn btn-primary btn-sm" type="button" onClick={connectGmail} disabled={busy}>{oauth.connected ? 'Reconnect Gmail' : 'Connect Gmail'}</button>
          {oauth.connected && (
            <button id="gmail-oauth-disconnect" className="btn btn-secondary btn-sm" type="button" onClick={disconnectGmail} disabled={busy}>Disconnect</button>
          )}
          {oauth.connected && (
            <button id="gmail-oauth-test-email" className="btn btn-secondary btn-sm" type="button" onClick={sendTestEmail} disabled={busy}>Send test email</button>
          )}
          {oauth.connected && activeMode !== 'gmail_oauth' && (
            <button id="gmail-oauth-use-active" className="btn btn-secondary btn-sm" type="button" onClick={() => useMode('gmail_oauth')} disabled={busy}>Use as active sender</button>
          )}
        </div>
        {(redirectUri || oauth.redirectUri) && (
          <p style={{ margin: 0, fontSize: 12, color: 'var(--text-tertiary)', overflowWrap: 'anywhere' }}>
            Redirect URI for Google Cloud Console: <code id="gmail-oauth-redirect-uri">{redirectUri || oauth.redirectUri}</code>
          </p>
        )}
        <p style={{ margin: 0, fontSize: 12, color: 'var(--text-tertiary)' }}>
          Note: while the Google Cloud app is in Testing mode, Google expires this connection every 7 days (reconnect then); publishing/verifying the app makes it permanent. SMTP / App Password never expires.
        </p>
      </div>

      <SystemWhatsAppAdmin />

      <form className="premium-card" onSubmit={sendTestWhatsapp} style={{ padding: 16, display: 'grid', gap: 12 }}>
        <h3 style={{ margin: 0, fontSize: 16 }}>Send test message</h3>
        <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
          {accountMobile
            ? 'Sends from the connected system WhatsApp to your registered Super Admin mobile.'
            : 'No mobile is registered on this Super Admin account. Enter a number to receive the test.'}
        </p>
        {!accountMobile && (
          <div className="form-group">
            <label className="form-label" htmlFor="system-whatsapp-test-mobile">Mobile number</label>
            <input id="system-whatsapp-test-mobile" className="form-input" type="tel" value={testMobile} onChange={e => setTestMobile(e.target.value)} placeholder="98765 43210" />
          </div>
        )}
        <div>
          <button id="system-whatsapp-test" className="btn btn-secondary btn-sm" type="submit" disabled={busy}>Send test message</button>
        </div>
      </form>
    </div>
  );
}
