import React, { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCircle2, Mail, MessageCircle, RefreshCw, RotateCcw, Save } from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '../utils/api';

const PLACEHOLDERS = [
  '{{ownerName}}',
  '{{libraryName}}',
  '{{planName}}',
  '{{expiryDate}}',
  '{{daysLeft}}',
  '{{renewUrl}}',
];

const STAGE_LABELS = {
  expired_0d: 'Expired (expiry day)',
};

function formatStage(stage, kind) {
  if (STAGE_LABELS[stage]) return STAGE_LABELS[stage];
  const expSoon = /^expiring_(\d+)d$/.exec(stage || '');
  if (expSoon) return `Expiring in ${expSoon[1]} day${expSoon[1] === '1' ? '' : 's'}`;
  const expPast = /^expired_(\d+)d$/.exec(stage || '');
  if (expPast) return `Expired +${expPast[1]} day${expPast[1] === '1' ? '' : 's'}`;
  return kind === 'expired' ? 'Expired' : 'Expiring soon';
}

function formatSentAt(val) {
  if (!val) return '—';
  try {
    return new Date(val).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }) + ' IST';
  } catch {
    return String(val);
  }
}

function statusPillStyle(status) {
  if (status === 'sent') return { background: '#dcfce7', color: '#166534' };
  if (status === 'logged') return { background: '#e0f2fe', color: '#075985' };
  if (status === 'failed') return { background: '#fee2e2', color: '#991b1b' };
  return { background: '#f1f5f9', color: '#475569' };
}

function parseDaysText(raw) {
  const parts = String(raw || '')
    .split(/[,\s]+/)
    .map(s => s.trim())
    .filter(Boolean);
  const nums = [];
  for (const p of parts) {
    const n = Number(p);
    if (!Number.isInteger(n) || n < 1 || n > 60) {
      throw new Error('Days must be whole numbers between 1 and 60 (e.g. 3, 1).');
    }
    if (!nums.includes(n)) nums.push(n);
  }
  return nums;
}

export function PlanExpiryRemindersAdmin() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [logsLoading, setLogsLoading] = useState(false);
  const [defaults, setDefaults] = useState(null);
  const [channelStatus, setChannelStatus] = useState({
    emailConfigured: false,
    whatsappConfigured: false,
    whatsappReady: false,
  });
  const [renewUrl, setRenewUrl] = useState('https://app.mylibraryos.in/?open=renew');
  const [form, setForm] = useState({
    enabled: true,
    email: true,
    whatsapp: true,
    expiringSoonDaysText: '3, 1',
    sendOnExpiryDay: true,
    expiredFollowUpDaysText: '',
    expiringSoonSubject: '',
    expiringSoonTemplate: '',
    expiredSubject: '',
    expiredTemplate: '',
  });
  const [logs, setLogs] = useState([]);
  const [totalLogs, setTotalLogs] = useState(0);

  const hydrateForm = useCallback((s) => {
    if (!s) return;
    setForm({
      enabled: Boolean(s.enabled),
      email: Boolean(s.channels?.email),
      whatsapp: Boolean(s.channels?.whatsapp),
      expiringSoonDaysText: Array.isArray(s.expiringSoonDays) ? s.expiringSoonDays.join(', ') : '3, 1',
      sendOnExpiryDay: Boolean(s.sendOnExpiryDay),
      expiredFollowUpDaysText: Array.isArray(s.expiredFollowUpDays) ? s.expiredFollowUpDays.join(', ') : '',
      expiringSoonSubject: s.expiringSoonSubject || '',
      expiringSoonTemplate: s.expiringSoonTemplate || '',
      expiredSubject: s.expiredSubject || '',
      expiredTemplate: s.expiredTemplate || '',
    });
  }, []);

  const loadAll = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const [cfg, logData] = await Promise.all([
        api.adminPlanExpiryReminderSettings(),
        api.adminPlanExpiryReminderLogs(50),
      ]);
      hydrateForm(cfg?.settings);
      setDefaults(cfg?.defaults || null);
      setChannelStatus(cfg?.channels || { emailConfigured: false, whatsappConfigured: false, whatsappReady: false });
      if (cfg?.renewUrl) setRenewUrl(cfg.renewUrl);
      setLogs(Array.isArray(logData?.logs) ? logData.logs : []);
      setTotalLogs(Number(logData?.total || 0));
    } catch (err) {
      toast.error(err.message || 'Could not load plan expiry reminder settings');
    } finally {
      setLoading(false);
    }
  }, [hydrateForm]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const refreshLogs = async () => {
    setLogsLoading(true);
    try {
      const logData = await api.adminPlanExpiryReminderLogs(50);
      setLogs(Array.isArray(logData?.logs) ? logData.logs : []);
      setTotalLogs(Number(logData?.total || 0));
    } catch (err) {
      toast.error(err.message || 'Could not load reminder logs');
    } finally {
      setLogsLoading(false);
    }
  };

  const handleResetDefaults = () => {
    if (!defaults) return;
    hydrateForm(defaults);
    toast.success('Defaults loaded — click Save settings to apply');
  };

  const handleSave = async (e) => {
    e.preventDefault();
    let expiringSoonDays;
    let expiredFollowUpDays;
    try {
      expiringSoonDays = parseDaysText(form.expiringSoonDaysText);
      expiredFollowUpDays = parseDaysText(form.expiredFollowUpDaysText);
    } catch (err) {
      toast.error(err.message);
      return;
    }

    setSaving(true);
    try {
      const res = await api.adminUpdatePlanExpiryReminderSettings({
        enabled: form.enabled,
        channels: { email: form.email, whatsapp: form.whatsapp },
        expiringSoonDays,
        sendOnExpiryDay: form.sendOnExpiryDay,
        expiredFollowUpDays,
        expiringSoonSubject: form.expiringSoonSubject,
        expiringSoonTemplate: form.expiringSoonTemplate,
        expiredSubject: form.expiredSubject,
        expiredTemplate: form.expiredTemplate,
      });
      hydrateForm(res?.settings);
      if (res?.channels) setChannelStatus(res.channels);
      toast.success('Plan expiry reminder settings saved');
    } catch (err) {
      toast.error(err.message || 'Could not save reminder settings');
    } finally {
      setSaving(false);
    }
  };

  const toggleRowStyle = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    padding: '12px 14px',
    borderRadius: 10,
    border: '1px solid var(--border-color, #e2e8f0)',
    background: 'var(--bg-subtle, #f8fafc)',
    cursor: 'pointer',
    minHeight: 48,
  };

  return (
    <div id="plan-expiry-reminders-admin" style={{ display: 'flex', flexDirection: 'column', gap: 18, minWidth: 0 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
        <div style={{ minWidth: 0, flex: '1 1 240px' }}>
          <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Bell size={18} />
            <span>Plan Expiry Reminders</span>
          </h2>
          <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: 0, lineHeight: 1.45 }}>
            Automatic expiring-soon and expired alerts for library owners via Email and System WhatsApp. Reminders stop immediately as soon as a library renews.
          </p>
        </div>
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '5px 12px',
            borderRadius: 999,
            fontSize: 12,
            fontWeight: 700,
            background: form.enabled ? '#dcfce7' : '#f1f5f9',
            color: form.enabled ? '#166534' : '#475569',
            whiteSpace: 'nowrap',
          }}
        >
          <CheckCircle2 size={14} />
          {form.enabled ? 'Active (Default On)' : 'Paused'}
        </span>
      </div>

      {loading ? (
        <div className="premium-card" style={{ padding: 20, fontSize: 14, color: 'var(--text-secondary)' }}>
          Loading reminder settings…
        </div>
      ) : (
        <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Master switch & Channels */}
          <div className="premium-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Automation &amp; Delivery Channels</h3>

            <label style={toggleRowStyle}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 600 }}>Automatic plan expiry reminders</div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  Runs daily in IST. Sends once per stage per billing period and stops automatically on renewal.
                </div>
              </div>
              <input
                id="reminders-enabled-toggle"
                type="checkbox"
                checked={form.enabled}
                onChange={e => setForm(f => ({ ...f, enabled: e.target.checked }))}
                style={{ width: 20, height: 20, flexShrink: 0, accentColor: '#2563eb' }}
              />
            </label>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
              <label style={toggleRowStyle}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <Mail size={15} />
                    <span>Email</span>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 600,
                        padding: '2px 8px',
                        borderRadius: 999,
                        background: channelStatus.emailConfigured ? '#dcfce7' : '#fef3c7',
                        color: channelStatus.emailConfigured ? '#166534' : '#92400e',
                      }}
                    >
                      {channelStatus.emailConfigured ? 'Configured' : 'Not configured'}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                    Sends to owner&apos;s email when available
                  </div>
                </div>
                <input
                  id="reminders-email-toggle"
                  type="checkbox"
                  checked={form.email}
                  onChange={e => setForm(f => ({ ...f, email: e.target.checked }))}
                  style={{ width: 20, height: 20, flexShrink: 0, accentColor: '#2563eb' }}
                />
              </label>

              <label style={toggleRowStyle}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <MessageCircle size={15} />
                    <span>System WhatsApp</span>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 600,
                        padding: '2px 8px',
                        borderRadius: 999,
                        background: channelStatus.whatsappReady
                          ? '#dcfce7'
                          : channelStatus.whatsappConfigured
                            ? '#fef3c7'
                            : '#f1f5f9',
                        color: channelStatus.whatsappReady
                          ? '#166534'
                          : channelStatus.whatsappConfigured
                            ? '#92400e'
                            : '#475569',
                      }}
                    >
                      {channelStatus.whatsappReady
                        ? 'Connected'
                        : channelStatus.whatsappConfigured
                          ? 'Configured'
                          : 'Not configured'}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                    Sends to owner&apos;s verified or signup mobile
                  </div>
                </div>
                <input
                  id="reminders-whatsapp-toggle"
                  type="checkbox"
                  checked={form.whatsapp}
                  onChange={e => setForm(f => ({ ...f, whatsapp: e.target.checked }))}
                  style={{ width: 20, height: 20, flexShrink: 0, accentColor: '#2563eb' }}
                />
              </label>
            </div>
          </div>

          {/* Schedule */}
          <div className="premium-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Reminder Schedule</h3>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label" htmlFor="reminders-expiring-days">
                  Expiring soon (days before expiry)
                </label>
                <input
                  id="reminders-expiring-days"
                  className="form-input"
                  value={form.expiringSoonDaysText}
                  onChange={e => setForm(f => ({ ...f, expiringSoonDaysText: e.target.value }))}
                  placeholder="3, 1"
                />
                <div style={{ fontSize: 12, color: 'var(--text-tertiary)', marginTop: 4 }}>
                  Comma-separated whole numbers (1–60). Default: 3, 1.
                </div>
              </div>

              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label" htmlFor="reminders-followup-days">
                  Post-expiry follow-ups (days after expiry, optional)
                </label>
                <input
                  id="reminders-followup-days"
                  className="form-input"
                  value={form.expiredFollowUpDaysText}
                  onChange={e => setForm(f => ({ ...f, expiredFollowUpDaysText: e.target.value }))}
                  placeholder="Leave blank for none (e.g. 3, 7)"
                />
                <div style={{ fontSize: 12, color: 'var(--text-tertiary)', marginTop: 4 }}>
                  Only sends if still unrenewed. Stops immediately on renewal.
                </div>
              </div>
            </div>

            <label style={toggleRowStyle}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 600 }}>Send reminder on expiry day</div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  Sends once on the day the plan expires if not yet renewed.
                </div>
              </div>
              <input
                id="reminders-expiry-day-toggle"
                type="checkbox"
                checked={form.sendOnExpiryDay}
                onChange={e => setForm(f => ({ ...f, sendOnExpiryDay: e.target.checked }))}
                style={{ width: 20, height: 20, flexShrink: 0, accentColor: '#2563eb' }}
              />
            </label>
          </div>

          {/* Templates */}
          <div className="premium-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Message Templates</h3>
              <button
                type="button"
                id="reminders-reset-defaults"
                className="btn btn-secondary btn-sm"
                onClick={handleResetDefaults}
                disabled={saving || !defaults}
                style={{ minHeight: 38 }}
              >
                <RotateCcw size={14} />
                <span>Reset to defaults</span>
              </button>
            </div>

            <div style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
              <span style={{ fontWeight: 600 }}>Placeholders:</span>
              {PLACEHOLDERS.map(token => (
                <code
                  key={token}
                  style={{
                    fontSize: 11,
                    padding: '2px 7px',
                    borderRadius: 6,
                    background: '#f1f5f9',
                    color: '#0f172a',
                    wordBreak: 'break-all',
                  }}
                >
                  {token}
                </code>
              ))}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-tertiary)', wordBreak: 'break-all' }}>
              Direct renew link: <code>{renewUrl}</code>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: '#92400e' }}>Expiring Soon</div>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label" htmlFor="reminders-expiring-subject">Email subject</label>
                  <input
                    id="reminders-expiring-subject"
                    className="form-input"
                    value={form.expiringSoonSubject}
                    onChange={e => setForm(f => ({ ...f, expiringSoonSubject: e.target.value }))}
                  />
                </div>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label" htmlFor="reminders-expiring-template">Message body (Email &amp; WhatsApp)</label>
                  <textarea
                    id="reminders-expiring-template"
                    className="form-input"
                    rows={4}
                    value={form.expiringSoonTemplate}
                    onChange={e => setForm(f => ({ ...f, expiringSoonTemplate: e.target.value }))}
                    style={{ resize: 'vertical', lineHeight: 1.45 }}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: '#991b1b' }}>Expired</div>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label" htmlFor="reminders-expired-subject">Email subject</label>
                  <input
                    id="reminders-expired-subject"
                    className="form-input"
                    value={form.expiredSubject}
                    onChange={e => setForm(f => ({ ...f, expiredSubject: e.target.value }))}
                  />
                </div>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label" htmlFor="reminders-expired-template">Message body (Email &amp; WhatsApp)</label>
                  <textarea
                    id="reminders-expired-template"
                    className="form-input"
                    rows={4}
                    value={form.expiredTemplate}
                    onChange={e => setForm(f => ({ ...f, expiredTemplate: e.target.value }))}
                    style={{ resize: 'vertical', lineHeight: 1.45 }}
                  />
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, paddingTop: 4 }}>
              <button
                type="submit"
                id="reminders-save-btn"
                className="btn btn-primary"
                disabled={saving}
                style={{ minHeight: 42 }}
              >
                <Save size={15} />
                <span>{saving ? 'Saving…' : 'Save settings'}</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Recent Reminder Logs */}
      <div className="premium-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>Recent Reminder Logs</h3>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              Showing {logs.length} of {totalLogs} sent reminder{totalLogs === 1 ? '' : 's'}
            </div>
          </div>
          <button
            type="button"
            id="reminders-refresh-logs"
            className="btn btn-secondary btn-sm"
            onClick={refreshLogs}
            disabled={logsLoading}
            style={{ minHeight: 38 }}
          >
            <RefreshCw size={14} />
            <span>{logsLoading ? 'Refreshing…' : 'Refresh logs'}</span>
          </button>
        </div>

        {logs.length === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--text-tertiary)', padding: '12px 0' }}>
            No plan expiry reminders have been sent yet.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {logs.map(log => {
              const emailSt = log.channels?.email?.status || 'skipped';
              const waSt = log.channels?.whatsapp?.status || 'skipped';
              return (
                <div
                  key={log.id}
                  style={{
                    border: '1px solid var(--border-color, #e2e8f0)',
                    borderRadius: 10,
                    padding: 12,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    background: 'var(--bg-surface, #fff)',
                  }}
                >
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <div style={{ fontWeight: 700, fontSize: 14, wordBreak: 'break-word' }}>
                      {log.libraryName || log.libraryId}
                    </div>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        padding: '3px 9px',
                        borderRadius: 999,
                        background: log.kind === 'expired' ? '#fee2e2' : '#fef3c7',
                        color: log.kind === 'expired' ? '#991b1b' : '#92400e',
                      }}
                    >
                      {formatStage(log.stage, log.kind)}
                    </span>
                  </div>

                  <div style={{ fontSize: 12, color: 'var(--text-secondary)', display: 'flex', flexWrap: 'wrap', gap: '4px 12px' }}>
                    <span>Plan: <strong>{log.planName || '—'}</strong></span>
                    <span>Expiry: <strong>{log.expiryDate || log.periodKey}</strong></span>
                    <span>{formatSentAt(log.sentAt)}</span>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <span
                      style={{
                        ...statusPillStyle(emailSt),
                        fontSize: 11,
                        fontWeight: 600,
                        padding: '3px 9px',
                        borderRadius: 999,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                      }}
                    >
                      <Mail size={12} />
                      <span>Email: {emailSt}</span>
                    </span>
                    <span
                      style={{
                        ...statusPillStyle(waSt),
                        fontSize: 11,
                        fontWeight: 600,
                        padding: '3px 9px',
                        borderRadius: 999,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                      }}
                    >
                      <MessageCircle size={12} />
                      <span>WhatsApp: {waSt}</span>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
