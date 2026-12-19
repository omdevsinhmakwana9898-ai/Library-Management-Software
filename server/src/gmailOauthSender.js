// Super Admin "Connect Gmail (Google OAuth)" email sender — optional second sender next to SMTP / App Password.
// Both configs are stored independently in platform_messaging_config; whichever was saved/connected/selected last is active.
import crypto from 'crypto';
import express from 'express';
import mongoose from 'mongoose';
import nodemailer from 'nodemailer';
import { encryptSecret, decryptSecret } from './cryptoSecrets.js';
import { requireRole } from './auth.js';
import { audit, AuditLog } from './audit.js';
import { maskEmail } from './identity.js';
import { PlatformMessagingConfig, getPlatformMessagingConfig } from './platformMessaging.js';

export const GMAIL_OAUTH_SCOPES = 'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/userinfo.email';
export const GMAIL_CALLBACK_PATH = '/api/admin/messaging/gmail/callback';
const STATE_TTL_MS = 10 * 60 * 1000;
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo';
const SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';

const defaultFetch = (...args) => globalThis.fetch(...args);
let fetchImpl = defaultFetch;
/** Test hook: mock Google HTTP calls. Pass null to restore global fetch. */
export function setGmailOauthFetch(fn) { fetchImpl = typeof fn === 'function' ? fn : defaultFetch; }

function oauthEnv(env = process.env) {
  return {
    clientId: (env.GOOGLE_CLIENT_ID || '').trim(),
    clientSecret: (env.GOOGLE_CLIENT_SECRET || '').trim(),
  };
}

export function gmailOauthConfigured(env = process.env) {
  const { clientId, clientSecret } = oauthEnv(env);
  return Boolean(clientId && clientSecret);
}

/** Exact redirect URI that must be registered in Google Cloud Console. */
export function gmailOauthRedirectUri(env = process.env) {
  const explicit = (env.GMAIL_OAUTH_CALLBACK_URL || '').trim();
  if (explicit) return explicit;
  const login = (env.GOOGLE_CALLBACK_URL || '').trim();
  if (/\/api\/auth\/google\/callback\/?$/.test(login)) return login.replace(/\/api\/auth\/google\/callback\/?$/, GMAIL_CALLBACK_PATH);
  try { if (login) return new URL(login).origin + GMAIL_CALLBACK_PATH; } catch { /* ignore */ }
  return `http://localhost:${env.PORT || 5000}${GMAIL_CALLBACK_PATH}`;
}

function frontendBase(env = process.env) {
  return (env.FRONTEND_URL || env.APP_URL || '').trim().replace(/\/+$/, '');
}

// ---------------------------------------------------------------- signed state
const stateKey = () => crypto.createHash('sha256').update(`gmail-oauth-state:${process.env.JWT_SECRET || 'dev-secret'}`).digest();

export function signOauthState(payload) {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + STATE_TTL_MS, n: crypto.randomBytes(8).toString('base64url') })).toString('base64url');
  const sig = crypto.createHmac('sha256', stateKey()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyOauthState(state) {
  const [body, sig] = String(state || '').split('.');
  if (!body || !sig) return null;
  const expected = crypto.createHmac('sha256', stateKey()).update(body).digest();
  let given;
  try { given = Buffer.from(sig, 'base64url'); } catch { return null; }
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!data?.exp || data.exp < Date.now()) return null;
    return data;
  } catch { return null; }
}

export function buildGmailConsentUrl(state) {
  const params = new URLSearchParams({
    client_id: oauthEnv().clientId,
    redirect_uri: gmailOauthRedirectUri(),
    response_type: 'code',
    scope: GMAIL_OAUTH_SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

// ---------------------------------------------------------------- config helpers
export function oauthPublicView(doc) {
  const d = doc?.toObject ? doc.toObject() : (doc || {});
  const o = d.gmailOauth || {};
  const connected = Boolean(o.refreshTokenEnc && o.email);
  const mode = d.emailSenderMode === 'gmail_oauth' && connected ? 'gmail_oauth' : 'smtp';
  return {
    emailSenderMode: mode,
    gmailOauth: {
      connected,
      email: o.email || '',
      connectedAt: o.connectedAt || null,
      configured: gmailOauthConfigured(),
      redirectUri: gmailOauthRedirectUri(),
      missingEnv: [
        ...(oauthEnv().clientId ? [] : ['GOOGLE_CLIENT_ID']),
        ...(oauthEnv().clientSecret ? [] : ['GOOGLE_CLIENT_SECRET']),
      ],
    },
  };
}

export async function setEmailSenderMode(mode) {
  if (!['smtp', 'gmail_oauth'].includes(mode)) {
    throw Object.assign(new Error('emailSenderMode must be smtp or gmail_oauth'), { status: 400, code: 'invalid_sender_mode' });
  }
  const doc = await getPlatformMessagingConfig();
  if (mode === 'gmail_oauth' && !doc.gmailOauth?.refreshTokenEnc) {
    throw Object.assign(new Error('Connect Gmail first before making it the active sender'), { status: 400, code: 'gmail_oauth_not_connected' });
  }
  doc.emailSenderMode = mode;
  doc.emailSenderModeAt = new Date();
  await doc.save();
  return doc;
}

/** Called after an SMTP sender save: last modified sender becomes active. */
export async function markSmtpSenderSaved() {
  await PlatformMessagingConfig.updateOne({ _id: 'default' }, { $set: { emailSenderMode: 'smtp', emailSenderModeAt: new Date() } }, { upsert: true });
}

/** Decrypted OAuth sender for the mailer only, when Gmail OAuth is the active mode. */
export async function getActiveGmailOauth() {
  try {
    if (mongoose.connection.readyState !== 1) return null;
    const doc = await PlatformMessagingConfig.findById('default').lean();
    if (doc?.emailSenderMode !== 'gmail_oauth') return null;
    const o = doc.gmailOauth;
    if (!o?.refreshTokenEnc || !o?.email) return null;
    const refreshToken = decryptSecret(o.refreshTokenEnc);
    if (!refreshToken) return null;
    return { email: o.email, refreshToken, senderName: doc.gmail?.senderName || '' };
  } catch (e) {
    console.error('[mail] Gmail OAuth sender could not be read:', e?.message || 'decrypt_failed');
    return null;
  }
}

// ---------------------------------------------------------------- Google calls
async function readJson(res) {
  try { return await res.json(); } catch { return {}; }
}

export async function exchangeOauthCode(code) {
  const { clientId, clientSecret } = oauthEnv();
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: gmailOauthRedirectUri(), grant_type: 'authorization_code' }).toString(),
    signal: AbortSignal.timeout(15000),
  });
  const data = await readJson(res);
  if (!res.ok || !data.access_token) {
    throw Object.assign(new Error(`Google token exchange failed (${res.status})`), { code: 'token_exchange_failed' });
  }
  return data;
}

export async function fetchOauthEmail(accessToken) {
  const res = await fetchImpl(USERINFO_URL, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15000) });
  const data = await readJson(res);
  if (!res.ok || !data.email) throw Object.assign(new Error('Could not read the connected Gmail address'), { code: 'userinfo_failed' });
  return String(data.email).toLowerCase();
}

let tokenCache = { key: '', token: '', expiresAt: 0 };
export function resetGmailOauthTokenCache() { tokenCache = { key: '', token: '', expiresAt: 0 }; }

export async function refreshGmailAccessToken(refreshToken) {
  const key = crypto.createHash('sha256').update(refreshToken).digest('hex');
  if (tokenCache.key === key && tokenCache.token && tokenCache.expiresAt > Date.now() + 60e3) return tokenCache.token;
  const { clientId, clientSecret } = oauthEnv();
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret, grant_type: 'refresh_token' }).toString(),
    signal: AbortSignal.timeout(15000),
  });
  const data = await readJson(res);
  if (!res.ok || !data.access_token) {
    throw new Error(`Gmail OAuth token refresh failed (${res.status}${data.error ? ` ${data.error}` : ''})`);
  }
  tokenCache = { key, token: data.access_token, expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000 };
  return data.access_token;
}

const mimeTransport = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' });

/** Builds an RFC 2822 message (text/HTML/attachments) and sends it through the Gmail API. */
export async function sendViaGmailApi({ refreshToken, from, to, subject, text, html, attachments }) {
  const info = await mimeTransport.sendMail({ from, to, subject, text, html, ...(attachments?.length ? { attachments } : {}) });
  const raw = Buffer.from(info.message).toString('base64url');
  const accessToken = await refreshGmailAccessToken(refreshToken);
  const res = await fetchImpl(SEND_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    const data = await readJson(res);
    throw new Error(`Gmail API send failed (${res.status}${data?.error?.message ? ` ${String(data.error.message).slice(0, 120)}` : ''})`);
  }
  return true;
}

// ---------------------------------------------------------------- routes
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** Public callback (Google redirects the browser here without a bearer token); protected by the signed state. Mount before requireAuth. */
export function createGmailOauthCallbackRouter() {
  const r = express.Router();
  r.get('/admin/messaging/gmail/callback', wrap(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('Referrer-Policy', 'no-referrer');
    const back = (status, reason) => {
      const q = new URLSearchParams({ gmail_oauth: status, ...(reason ? { reason } : {}) });
      return res.redirect(302, `${frontendBase()}/?${q.toString()}#/messaging`);
    };
    const state = verifyOauthState(req.query.state);
    if (!state) return back('error', 'invalid_state');
    if (req.query.error) return back('error', String(req.query.error).slice(0, 60));
    if (!req.query.code) return back('error', 'missing_code');
    try {
      const tokens = await exchangeOauthCode(String(req.query.code));
      const email = await fetchOauthEmail(tokens.access_token);
      const doc = await getPlatformMessagingConfig();
      const refreshToken = tokens.refresh_token || (doc.gmailOauth?.refreshTokenEnc ? decryptSecret(doc.gmailOauth.refreshTokenEnc) : '');
      if (!refreshToken) return back('error', 'no_refresh_token');
      const granted = String(tokens.scope || '');
      if (granted && !granted.includes('gmail.send')) return back('error', 'send_permission_missing');
      const now = new Date();
      doc.gmailOauth = { email, refreshTokenEnc: encryptSecret(refreshToken), connectedAt: now, connectedBy: state.email || null };
      doc.emailSenderMode = 'gmail_oauth';
      doc.emailSenderModeAt = now;
      doc.markModified('gmailOauth');
      await doc.save();
      resetGmailOauthTokenCache();
      await AuditLog.create({
        tenantId: null, actorId: state.uid, actorEmail: state.email, actorRole: 'superadmin',
        action: 'messaging.gmail_oauth_connected', target: maskEmail(email), detail: { activeMode: 'gmail_oauth' },
      }).catch(() => {});
      return back('connected');
    } catch (e) {
      console.error('[messaging] Gmail OAuth callback failed:', e?.code || e?.message || 'failed');
      return back('error', e?.code || 'callback_failed');
    }
  }));
  return r;
}

/** Super Admin routes. Mounted inside the /api/admin router. */
export function createGmailOauthAdminRouter() {
  const r = express.Router();
  r.use(requireRole('superadmin'));

  r.get('/messaging/gmail/auth-url', wrap(async (req, res) => {
    const redirectUri = gmailOauthRedirectUri();
    if (!gmailOauthConfigured()) {
      const missing = oauthPublicView(null).gmailOauth.missingEnv;
      return res.status(503).json({
        error: `Google OAuth is not fully configured on the server (missing ${missing.join(', ')}). Add it to the backend environment, and add the redirect URI below to the Google Cloud OAuth client.`,
        code: 'gmail_oauth_not_configured',
        redirectUri,
        missingEnv: missing,
      });
    }
    const state = signOauthState({ uid: String(req.user.id || ''), email: req.user.email || '' });
    res.json({ url: buildGmailConsentUrl(state), redirectUri });
  }));

  r.post('/messaging/gmail/disconnect', wrap(async (req, res) => {
    const doc = await getPlatformMessagingConfig();
    const prev = doc.gmailOauth?.email || '';
    doc.gmailOauth = { email: '', refreshTokenEnc: '', connectedAt: null, connectedBy: null };
    doc.emailSenderMode = 'smtp';
    doc.emailSenderModeAt = new Date();
    doc.markModified('gmailOauth');
    await doc.save();
    resetGmailOauthTokenCache();
    const { resetMailTransport } = await import('./mailer.js');
    resetMailTransport();
    await audit(req, 'messaging.gmail_oauth_disconnected', { target: prev ? maskEmail(prev) : undefined, detail: { activeMode: 'smtp' } });
    const { publicView } = await import('./platformMessaging.js');
    res.json(publicView(doc));
  }));

  return r;
}
