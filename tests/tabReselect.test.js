import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('tapping the already-active nav icon reselects any module, not only WhatsApp', () => {
  const header = read('../src/components/Header.jsx');
  const app = read('../src/App.jsx');
  assert.match(header, /const selectTab = \(id\) => \{/);
  assert.match(header, /if \(id === activeTab\) \{/);
  assert.match(header, /libos:reselect-tab/);
  assert.match(header, /detail: \{ tab: id \}/);
  assert.doesNotMatch(header, /id === 'whatsapp' && activeTab === 'whatsapp'/);
  assert.match(header, /activeTab === 'profile'/);
  assert.match(header, /detail: \{ tab: 'profile' \}/);

  assert.match(app, /libos:reselect-tab/);
  assert.match(app, /tab === 'students'/);
  assert.match(app, /setSelectedStudent\(null\)/);
  assert.match(app, /tab === 'dashboard' && isSetupWizardOpen/);
  assert.match(app, /tab === 'whatsapp' && whatsappPage !== 'messages'/);
  assert.match(app, /tab === 'profile' && profileScreen !== 'home'/);
  assert.match(app, /scrollPageToTop\(\{ behavior: 'smooth' \}\)/);
  assert.doesNotMatch(app, /e\.detail\?\.tab !== 'whatsapp'/);
});

test('module lists close their own details or waiting views before the page scrolls', () => {
  const students = read('../src/components/StudentManager.jsx');
  const seats = read('../src/components/SeatMap.jsx');
  const payments = read('../src/components/PaymentManager.jsx');
  const expenses = read('../src/components/ExpenseManager.jsx');
  const settings = read('../src/components/LibrarySettings.jsx');
  const archives = read('../src/components/PreviousStudentRecords.jsx');
  const hook = read('../src/utils/useTabReselect.js');

  assert.match(hook, /addEventListener\('libos:reselect-tab', onReselect, true\)/);
  assert.match(students, /useTabReselect\('students'/);
  assert.match(students, /viewMode !== 'active'/);
  assert.match(seats, /useTabReselect\('seats'/);
  assert.match(seats, /setSelectedDesk\(null\)/);
  assert.match(payments, /useTabReselect\('payments'/);
  assert.match(payments, /setViewPayment\(null\)/);
  assert.match(expenses, /useTabReselect\('expenses'/);
  assert.match(settings, /useTabReselect\('settings'/);
  assert.match(archives, /useTabReselect\('archives'/);
});
