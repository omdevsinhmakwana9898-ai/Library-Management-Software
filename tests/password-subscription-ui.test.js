import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('Change Password is a full-page PR #52 style view with eye toggles and keeps every flow', () => {
  const src = read('../src/auth/ChangePasswordModal.jsx');
  const css = read('../src/auth/account-pages.css');
  assert.match(src, /createPortal\(/);
  assert.match(src, /className="cp-page"/);
  assert.match(src, /className="cp-topbar"/);
  assert.match(src, /aria-label="Back"/);
  assert.match(src, /'Change Password' : 'Set Password'/);
  assert.match(src, /'Current password'/);
  assert.match(src, /'New password'/);
  assert.match(src, /'Confirm new password'/);
  assert.match(src, /cp-eye-btn/);
  assert.match(src, /Password requirements/);
  assert.match(src, />Cancel<\/button>/);
  // preserved behaviour
  assert.match(src, /export const ChangePasswordModal = \(\{ onClose, hasPassword = true \}\)/);
  assert.match(src, /api\.changePassword\(f\.cur, f\.next\)/);
  assert.match(src, /api\.setupPasswordStart\(\)/);
  assert.match(src, /api\.setupPasswordComplete\(f\.code\.trim\(\), f\.next\)/);
  assert.match(src, /id="password-setup-resend"/);
  assert.match(src, /New password must be at least 8 characters/);
  assert.match(src, /New passwords do not match/);
  assert.match(src, /New password must be different from the current one/);
  assert.match(src, /Enter the 6-digit code/);
  assert.match(css, /\.cp-page/);
  assert.match(css, /background: #F3F5F8/);
  assert.match(css, /max-width: 680px/);
});

test('My Software Plan (profile Subscription) is a full-page grouped-card view and keeps payment flows', () => {
  const src = read('../src/components/profile/SubscriptionPage.jsx');
  assert.match(src, /createPortal\(/);
  assert.match(src, /sub-page sub-page-fixed/);
  assert.match(src, /<h2 className="sub-topbar-title">My Software Plan<\/h2>/);
  assert.match(src, /Current plan/);
  assert.match(src, /Billing history/);
  assert.match(src, /DURATION_ROWS\.map/);
  assert.match(src, /api\.subscriptionSummary\(\)/);
  assert.match(src, /api\.subscriptionHistory\(\)/);
  assert.match(src, /api\.softwarePlanQuote\(/);
  assert.match(src, /api\.subscriptionRenewEarly\(body\)/);
  assert.match(src, /api\.subscriptionUpgrade\(\{ \.\.\.body, planId \}\)/);
  assert.match(src, /api\.subscriptionRenew\(body\)/);
  assert.match(src, /libos_checkout_pending/);
  assert.match(src, /Use wallet balance/);
  assert.match(src, /Only the library owner can renew or upgrade/);
  assert.match(src, /disabled=\{busy \|\| billingNotReady\}/);
  assert.match(src, /disabled=\{busy \|\| !planId \|\| billingNotReady\}/);
  assert.doesNotMatch(src, /modal-overlay/);
});

test('Header My Software Plan modal is a full-page grouped-card view and keeps checkout, offer and receipt flows', () => {
  const src = read('../src/auth/MySoftwarePlanModal.jsx');
  const css = read('../src/auth/account-pages.css');
  assert.match(src, /createPortal\(/);
  assert.match(src, /className="sub-page"/);
  assert.match(src, /<h2 className="sub-topbar-title">My Software Plan<\/h2>/);
  assert.match(src, /api\.softwarePlan\(\)/);
  assert.match(src, /api\.softwarePlanInvoices\(\)/);
  assert.match(src, /api\.softwarePlanCheckout\(/);
  assert.match(src, /api\.softwarePlanDeliverReceipt\(invoiceId\)/);
  assert.match(src, /api\.softwarePlanReceipt\(inv\.invoiceId\)/);
  assert.match(src, /Offer code/);
  assert.match(src, /Use wallet balance/);
  assert.match(src, /Wallet amount to use/);
  assert.match(src, /disabled=\{busy \|\| billingNotReady \|\| gatewayBlocked\}/);
  assert.match(src, /Invoices & receipts/);
  assert.match(css, /\.sub-page/);
  assert.match(css, /\.sub-card/);
});
