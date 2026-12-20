import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('My Profile is a full-page high-contrast view with all editable fields and actions', () => {
  const modal = read('../src/auth/MyProfileModal.jsx');
  const css = read('../src/auth/my-profile.css');

  assert.match(modal, /createPortal\(/);
  assert.match(modal, /className="mp-topbar"/);
  assert.match(modal, /aria-label="Back"/);
  assert.match(modal, /Your name/);
  assert.match(modal, /Login email/);
  assert.match(modal, /Login mobile/);
  assert.match(modal, /Unlink email/);
  assert.match(modal, /Unlink mobile/);
  assert.match(modal, /Library name/);
  assert.match(modal, /City/);
  assert.match(modal, /Address/);
  assert.match(modal, /Library contact mobile/);
  assert.match(modal, /Library contact email/);
  assert.match(modal, /Save changes/);
  assert.match(modal, /Change password/);
  assert.match(modal, /Registration confirmation/);
  assert.match(modal, /Retry delivery/);
  assert.match(modal, /Delivery attempts/);
  assert.match(modal, /<ContactChoices \/>/);

  assert.match(css, /background:\s*#F3F5F8/);
  assert.match(css, /color:\s*#0F172A/);
  assert.match(css, /grid-template-columns:\s*1fr 1fr/);
});

test('My Library OS Profile hero card is clickable and opens My Profile', () => {
  const profile = read('../src/components/profile/LibraryOsProfile.jsx');
  const css = read('../src/components/profile/profile.css');

  assert.match(profile, /import \{ MyProfileModal \} from '\.\.\/\.\.\/auth\/MyProfileModal'/);
  assert.match(profile, /id="os-profile-hero-btn"/);
  assert.match(profile, /aria-label="Open My Profile"/);
  assert.match(profile, /<MyProfileModal onClose=\{\(\) => setMyProfileOpen\(false\)\} \/>/);
  assert.match(css, /\.os-profile-hero-btn/);
});

test('Mobile top header is consolidated into a single-row white bar with avatar button', () => {
  const header = read('../src/components/Header.jsx');
  const app = read('../src/App.jsx');
  const resp = read('../src/responsive.css');

  assert.match(header, /id="mobile-profile-avatar"/);
  assert.match(header, /className="mobile-only mobile-header-actions"/);
  assert.match(app, /session-bar-standard/);
  assert.match(resp, /#session-bar\.session-bar-standard \{ display: none !important; \}/);
  assert.match(resp, /\.mobile-avatar-btn/);
});
