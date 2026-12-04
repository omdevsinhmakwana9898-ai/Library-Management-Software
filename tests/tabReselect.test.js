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
  assert.match(app, /tab === 'students' && \(selectedStudent/);
  assert.match(app, /setSelectedStudent\(null\)/);
  assert.match(app, /isNewStudentModalOpen \|\| isSetupWizardOpen/);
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
  assert.match(expenses, /if \(!amount && !notes\) setIsAddExpenseModalOpen\(false\)/);
  assert.match(settings, /useTabReselect\('settings'/);
  assert.match(archives, /useTabReselect\('archives'/);
});

test('re-tap never closes a form that may hold typed input', () => {
  const app = read('../src/App.jsx');
  const students = read('../src/components/StudentManager.jsx');
  const settings = read('../src/components/LibrarySettings.jsx');
  const seats = read('../src/components/SeatMap.jsx');
  // The admission form and setup wizard are swallowed, not closed.
  const handler = app.slice(app.indexOf('const onReselect'), app.indexOf("window.addEventListener('libos:reselect-tab'"));
  assert.doesNotMatch(handler, /setIsNewStudentModalOpen\(false\)/);
  assert.doesNotMatch(handler, /setIsSetupWizardOpen\(false\)/);
  const stu = students.slice(students.indexOf("useTabReselect('students'"), students.indexOf("useTabReselect('students'") + 700);
  assert.doesNotMatch(stu, /setIsRenewModalOpen\(false\)|setIsEditStudentModalOpen\(false\)/);
  const set = settings.slice(settings.indexOf("useTabReselect('settings'"), settings.indexOf("useTabReselect('settings'") + 900);
  assert.doesNotMatch(set, /setIsPlanModalOpen\(false\)|setIsStaffModalOpen\(false\)/);
  const seat = seats.slice(seats.indexOf("useTabReselect('seats'"), seats.indexOf("useTabReselect('seats'") + 400);
  assert.doesNotMatch(seat, /setIsAddSeatsModalOpen\(false\)/);
});

test('logout drops the saved page and the hash so the next sign-in opens the dashboard', () => {
  const auth = read('../src/auth/AuthContext.jsx');
  const logout = auth.slice(auth.indexOf('const logout = useCallback'), auth.indexOf('const refreshSession'));
  assert.match(logout, /clearStoredPages\(\)/);
  assert.match(logout, /window\.history\.replaceState\(window\.history\.state, '', window\.location\.pathname \+ window\.location\.search\)/);
});
