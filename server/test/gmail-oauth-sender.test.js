// Gmail OAuth sender option next to SMTP / App Password. All Google calls are mocked.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, call, ctx } from './helpers.js';
import { outbox, sendMail } from '../src/mailer.js';
import { PlatformMessagingConfig } from '../src/platformMessaging.js';
import { setGmailOauthFetch, signOauthState, verifyOauthState, resetGmailOauthTokenCache } from '../src/gmailOauthSender.js';
import { AuditLog } from '../src/audit.js';

const REFRESH = 'refresh-token-secret-xyz';
const google = { tokenCalls: 0, sends: [], refreshOk: true };

function mockGoogle(url, opts = {}) {
  const u = String(url);
  const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
  if (u === 'https://oauth2.googleapis.com/token') {
    const p = new URLSearchParams(String(opts.body));
    if (p.get('grant_type') === 'authorization_code') {
      assert.equal(p.get('code'), 'auth-code-1');
      return json(200, { access_token: 'at-1', refresh_token: REFRESH, scope: 'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/userinfo.email' });
    }
    google.tokenCalls += 1;
    assert.equal(p.get('refresh_token'), REFRESH);
    return google.refreshOk ? json(200, { access_token: 'at-live', expires_in: 3600 }) : json(400, { error: 'invalid_grant' });
  }
  if (u.startsWith('https://www.googleapis.com/oauth2/v3/userinfo')) return json(200, { email: 'Mylibraryosadmin@gmail.com' });
  if (u === 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send') {
    assert.equal(opts.headers.Authorization, 'Bearer at-live');
    google.sends.push(Buffer.from(JSON.parse(opts.body).raw, 'base64url').toString('utf8'));
    return json(200, { id: 'm1' });
  }
  throw new Error(`unexpected fetch ${u}`);
}

const raw = async (path) => {
  const res = await fetch(ctx.base + path, { redirect: 'manual' });
  return { status: res.status, location: res.headers.get('location') || '' };
};

before(async () => {
  await setup('gmail-oauth');
  process.env.GOOGLE_CLIENT_ID = 'client-id-1';
  process.env.GOOGLE_CLIENT_SECRET = 'client-secret-1';
  process.env.GOOGLE_CALLBACK_URL = 'https://api.example.test/api/auth/google/callback';
  process.env.FRONTEND_URL = 'https://app.example.test';
  setGmailOauthFetch(mockGoogle);
});
after(async () => {
  setGmailOauthFetch(null);
  process.env.NODE_ENV = 'test';
  await teardown();
});

test('auth URL requires superadmin, reports missing secret, and signs state', async () => {
  assert.equal((await call('GET', '/api/admin/messaging/gmail/auth-url', { token: ctx.tokens.a })).status, 403);
  assert.equal((await call('POST', '/api/admin/messaging/gmail/disconnect', { token: ctx.tokens.a, body: {} })).status, 403);
  assert.equal((await call('GET', '/api/admin/messaging/gmail/auth-url')).status, 401);

  const secret = process.env.GOOGLE_CLIENT_SECRET;
  delete process.env.GOOGLE_CLIENT_SECRET;
  const missing = await call('GET', '/api/admin/messaging/gmail/auth-url', { token: ctx.tokens.sa });
  assert.equal(missing.status, 503);
  assert.deepEqual(missing.body.missingEnv, ['GOOGLE_CLIENT_SECRET']);
  assert.equal(missing.body.redirectUri, 'https://api.example.test/api/admin/messaging/gmail/callback');
  process.env.GOOGLE_CLIENT_SECRET = secret;

  const ok = await call('GET', '/api/admin/messaging/gmail/auth-url', { token: ctx.tokens.sa });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const url = new URL(ok.body.url);
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.equal(url.searchParams.get('prompt'), 'consent');
  assert.equal(url.searchParams.get('scope'), 'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/userinfo.email');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://api.example.test/api/admin/messaging/gmail/callback');
  const state = url.searchParams.get('state');
  assert.ok(verifyOauthState(state));
  assert.equal(verifyOauthState(state.slice(0, -2) + 'xx'), null);
  assert.equal(verifyOauthState('garbage'), null);
});

let oauthState;
test('SMTP save first, then callback connects Gmail OAuth, stores refresh token encrypted and makes it active', async () => {
  const saved = await call('PUT', '/api/admin/messaging/config', { token: ctx.tokens.sa, body: { gmail: { senderName: 'Library OS', address: 'sender@gmail.com', appPassword: 'smtp-app-pass' } } });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.emailSenderMode, 'smtp');

  const bad = await raw('/api/admin/messaging/gmail/callback?code=auth-code-1&state=bad.state');
  assert.equal(bad.status, 302);
  assert.match(bad.location, /gmail_oauth=error&reason=invalid_state/);

  const auth = await call('GET', '/api/admin/messaging/gmail/auth-url', { token: ctx.tokens.sa });
  oauthState = new URL(auth.body.url).searchParams.get('state');
  const cb = await raw(`/api/admin/messaging/gmail/callback?code=auth-code-1&state=${encodeURIComponent(oauthState)}`);
  assert.equal(cb.status, 302);
  assert.equal(cb.location, 'https://app.example.test/?gmail_oauth=connected#/messaging');

  const doc = await PlatformMessagingConfig.findById('default').lean();
  assert.equal(doc.gmailOauth.email, 'mylibraryosadmin@gmail.com');
  assert.ok(doc.gmailOauth.refreshTokenEnc && !doc.gmailOauth.refreshTokenEnc.includes(REFRESH));
  assert.ok(doc.gmailOauth.connectedAt);
  assert.equal(doc.gmail.address, 'sender@gmail.com', 'SMTP config preserved');
  assert.ok(doc.gmail.appPasswordEnc, 'SMTP password preserved');

  const view = await call('GET', '/api/admin/messaging/config', { token: ctx.tokens.sa });
  assert.equal(view.body.emailSenderMode, 'gmail_oauth');
  assert.equal(view.body.gmailOauth.connected, true);
  assert.equal(view.body.gmail.configured, true);
  assert.equal(JSON.stringify(view.body).includes(REFRESH), false);
  assert.equal(JSON.stringify(view.body).includes('refreshTokenEnc'), false);
  assert.ok(await AuditLog.findOne({ action: 'messaging.gmail_oauth_connected' }));
});

test('Gmail API sends raw MIME with HTML and PDF attachment when OAuth is active', async () => {
  process.env.NODE_ENV = 'production';
  resetGmailOauthTokenCache();
  try {
    const pdf = Buffer.from('%PDF-1.4 test receipt');
    assert.equal(await sendMail({ to: 'owner@test.local', subject: 'Receipt', text: 'plain body', html: '<p>html body</p>', attachments: [{ filename: 'receipt.pdf', content: pdf, contentType: 'application/pdf' }] }), true);
  } finally { process.env.NODE_ENV = 'test'; }
  assert.equal(google.sends.length, 1);
  const mime = google.sends[0];
  assert.match(mime, /From: "?Library OS"? <mylibraryosadmin@gmail\.com>/);
  assert.match(mime, /plain body/);
  assert.match(mime, /html body/);
  assert.match(mime, /filename=receipt\.pdf/);
  assert.ok(mime.replace(/\r?\n/g, '').includes(Buffer.from('%PDF-1.4 test receipt').toString('base64')));
});

test('last modified wins: SMTP save switches active to SMTP; OAuth select switches back; both configs kept', async () => {
  const smtp = await call('PUT', '/api/admin/messaging/config', { token: ctx.tokens.sa, body: { gmail: { senderName: 'Library OS 2' } } });
  assert.equal(smtp.body.emailSenderMode, 'smtp');
  assert.equal(smtp.body.gmailOauth.connected, true);
  outbox.length = 0;
  await sendMail({ to: 'x@test.local', subject: 's', text: 't' });
  assert.equal(outbox.at(-1).via, 'gmail');

  const notConnectedMode = await call('PUT', '/api/admin/messaging/config', { token: ctx.tokens.sa, body: { emailSenderMode: 'bogus' } });
  assert.equal(notConnectedMode.status, 400);

  const oauth = await call('PUT', '/api/admin/messaging/config', { token: ctx.tokens.sa, body: { emailSenderMode: 'gmail_oauth' } });
  assert.equal(oauth.status, 200, JSON.stringify(oauth.body));
  assert.equal(oauth.body.emailSenderMode, 'gmail_oauth');
  assert.equal(oauth.body.gmail.configured, true, 'SMTP config kept');
  outbox.length = 0;
  await sendMail({ to: 'x@test.local', subject: 's', text: 't' });
  assert.equal(outbox.at(-1).via, 'gmail_oauth');

  const back = await call('PUT', '/api/admin/messaging/config', { token: ctx.tokens.sa, body: { emailSenderMode: 'smtp' } });
  assert.equal(back.body.emailSenderMode, 'smtp');
  const again = await call('PUT', '/api/admin/messaging/config', { token: ctx.tokens.sa, body: { emailSenderMode: 'gmail_oauth' } });
  assert.equal(again.body.emailSenderMode, 'gmail_oauth');
});

test('disconnect clears OAuth tokens, returns to SMTP, keeps SMTP config, and audits', async () => {
  const res = await call('POST', '/api/admin/messaging/gmail/disconnect', { token: ctx.tokens.sa, body: {} });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.emailSenderMode, 'smtp');
  assert.equal(res.body.gmailOauth.connected, false);
  assert.equal(res.body.gmail.configured, true);
  const doc = await PlatformMessagingConfig.findById('default').lean();
  assert.equal(doc.gmailOauth.refreshTokenEnc, '');
  const noOauth = await call('PUT', '/api/admin/messaging/config', { token: ctx.tokens.sa, body: { emailSenderMode: 'gmail_oauth' } });
  assert.equal(noOauth.status, 400);
  assert.ok(await AuditLog.findOne({ action: 'messaging.gmail_oauth_disconnected' }));
});

test('failed DB sender falls back to env SMTP for normal sends, but test email reports the failure', async () => {
  const cb = await (async () => {
    const auth = await call('GET', '/api/admin/messaging/gmail/auth-url', { token: ctx.tokens.sa });
    const st = new URL(auth.body.url).searchParams.get('state');
    return raw(`/api/admin/messaging/gmail/callback?code=auth-code-1&state=${encodeURIComponent(st)}`);
  })();
  assert.match(cb.location, /gmail_oauth=connected/);
  const cfg = await call('GET', '/api/admin/messaging/config', { token: ctx.tokens.sa });
  assert.equal(cfg.body.emailSenderMode, 'gmail_oauth');

  const envSends = [];
  const { setMailTransportFactory } = await import('../src/mailer.js');
  setMailTransportFactory((opts) => ({ sendMail: async (m) => { envSends.push({ user: opts.auth?.user, from: m.from }); return { messageId: 'e' }; }, close() {} }));
  process.env.SMTP_HOST = 'smtp.env.test';
  process.env.SMTP_USER = 'env-user';
  process.env.SMTP_PASS = 'env-pass';
  google.refreshOk = false;
  resetGmailOauthTokenCache();
  process.env.NODE_ENV = 'production';
  try {
    assert.equal(await sendMail({ to: 'owner@test.local', subject: 'Fallback', text: 'x' }), true);
    assert.equal(envSends.length, 1);
    const t = await call('POST', '/api/admin/messaging/test-email', { token: ctx.tokens.sa, body: {} });
    assert.equal(t.status, 502, JSON.stringify(t.body));
    assert.equal(envSends.length, 1, 'test email does not silently fall back');
  } finally {
    process.env.NODE_ENV = 'test';
    google.refreshOk = true;
    setMailTransportFactory(null);
    delete process.env.SMTP_HOST; delete process.env.SMTP_USER; delete process.env.SMTP_PASS;
  }
});
