import React, { useState } from 'react';
import { LibraryProvider } from './context/LibraryContext';
import { Header } from './components/Header';
import { Dashboard } from './components/Dashboard';
import { StudentManager } from './components/StudentManager';
import { SeatMap } from './components/SeatMap';
import { PaymentManager } from './components/PaymentManager';
import { ExpenseManager } from './components/ExpenseManager';
import { ReportsManager } from './components/ReportsManager';
import { LibrarySettings } from './components/LibrarySettings';
import { NewStudentModal } from './components/Modals/NewStudentModal';
import { PrintReceiptModal } from './components/Modals/PrintReceiptModal';
import { motion, AnimatePresence } from 'framer-motion';
import toast, { Toaster } from 'react-hot-toast';
import { ShieldAlert, ArrowLeft, LogOut, Eye, WifiOff, Cloud, KeyRound, UserRound, Sparkles, CircleUser } from 'lucide-react';
import { ChangePasswordModal } from './auth/ChangePasswordModal';
import { MySubscriptionModal } from './auth/MySubscriptionModal';
import { MyProfileModal } from './auth/MyProfileModal';
import { MySoftwarePlanModal } from './auth/MySoftwarePlanModal';
import { initHistory, navTab, TAB_FROM_HASH, leaveNested } from './utils/appHistory';
import {
  readStoredPages,
  writeStoredPage,
  writeStoredDrill,
  clearStoredDrill,
  resolveLibraryStartPage,
  resolveSuperAdminWorkspace,
  isLibraryTabPermitted,
  toWorkspaceDrill,
  LIBRARY_TABS,
} from './utils/pagePersistence';
import { useHistoryLayer } from './utils/useBackClose';
import { NotificationsCenter } from './components/NotificationsCenter';
import { PreviousStudentRecords } from './components/PreviousStudentRecords';
import { SetupWizard } from './components/SetupWizard';
import { useLibrary } from './context/LibraryContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthProvider, useAuth, prepareLocalCacheFor } from './auth/AuthContext';
import { setCacheScope, clearCacheScope } from './utils/tenantCache';
import { LoginScreen } from './auth/LoginScreen';
import { readInviteToken } from './utils/inviteToken';
import { SuperAdminDashboard } from './auth/SuperAdminDashboard';
import { PartnerPortal } from './auth/PartnerPortal';
import { api, setTenantContext } from './utils/api';
import { refreshWaitingEnquiryCount } from './components/enquiry/useWaitingEnquiryCount';
import { WhatsAppHub } from './components/WhatsAppHub';
import { WhatsAppBanner } from './components/WhatsAppBanner';
import { LibraryOsProfile } from './components/profile/LibraryOsProfile';
import { LockScreen, LockedDashboard } from './components/profile/LockScreen';
import { isLibraryLocked, isSectionAllowedWhenLocked } from './utils/subscriptionLock';
import { resetPageScroll, scrollPageToTop } from './utils/resetPageScroll';

function hashHasTicket() {
  try {
    const hash = window.location.hash || '';
    if (new URLSearchParams(hash.slice(1)).get('ticket')) return true;
    return /(?:^|[?&#])ticket=/.test(hash);
  } catch {
    return false;
  }
}

function openSupportInProfile(setActiveTab, setProfileScreen) {
  setProfileScreen('contact');
  setActiveTab('profile');
}

const pageVariants = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0 }
};


function readLibraryStartPage() {
  return resolveLibraryStartPage({
    hashTab: TAB_FROM_HASH(),
    hashHasTicket: hashHasTicket(),
    stored: readStoredPages().library,
  });
}

function readRestoredSaDrill() {
  const pages = readStoredPages();
  const historyScope = (typeof window !== 'undefined' && window.history?.state?.libos)
    ? window.history.state.scope
    : null;
  const decided = resolveSuperAdminWorkspace({
    hashTab: TAB_FROM_HASH(),
    historyScope,
    drill: pages.drill,
  });
  return decided.workspace === 'library' ? toWorkspaceDrill(decided.drill) : null;
}

export const AppContent = ({ onLeaveLibrary = null } = {}) => {
  const { settings, hasPermission, currentStaff } = useLibrary();
  const { user, subscriptionAccess, refreshSession } = useAuth();
  const locked = isLibraryLocked(subscriptionAccess, user);
  const canRenew = user?.role === 'client_admin' || user?.role === 'superadmin';
  const KNOWN_TABS = LIBRARY_TABS;
  const [startPage] = useState(readLibraryStartPage);
  const [activeTab, setActiveTab] = useState(startPage.tab);
  const [profileScreen, setProfileScreen] = useState(startPage.payload?.screen || 'home');
  const [whatsappPage, setWhatsappPage] = useState(startPage.payload?.page || 'messages');
  // Issue #1: browser Back/Forward move between screens. Old #/support links open Contact Us.
  const leaveLibRef = React.useRef(onLeaveLibrary);
  leaveLibRef.current = onLeaveLibrary;
  React.useEffect(() => initHistory(activeTab, (t, payload) => {
    if (t === 'support') { openSupportInProfile(setActiveTab, setProfileScreen); return; }
    if (t === 'profile') {
      setActiveTab('profile');
      setProfileScreen(payload?.screen || 'home');
      return;
    }
    if (t === 'whatsapp') {
      setActiveTab('whatsapp');
      if (payload?.page) setWhatsappPage(payload.page);
      return;
    }
    if (KNOWN_TABS.includes(t)) setActiveTab(t);
  }, onLeaveLibrary ? { onLeave: () => leaveLibRef.current && leaveLibRef.current(), scope: 'library' } : { scope: 'library' }), []); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => {
    const payload = activeTab === 'profile'
      ? { screen: profileScreen }
      : (activeTab === 'whatsapp' ? { page: whatsappPage } : undefined);
    navTab(activeTab, payload);
    writeStoredPage('library', activeTab, payload);
  }, [activeTab, profileScreen, whatsappPage]);
  React.useEffect(() => {
    if (activeTab !== 'support') return;
    openSupportInProfile(setActiveTab, setProfileScreen);
  }, [activeTab]);
  React.useEffect(() => {
    if (sessionStorage.getItem('libos_wallet_topup_pending') === '1') {
      setActiveTab('profile');
      setProfileScreen('wallet');
    } else if (sessionStorage.getItem('libos_checkout_pending') === '1') {
      setActiveTab('profile');
      setProfileScreen('subscription');
    }
  }, []);
  React.useEffect(() => {
    if (onLeaveLibrary) return undefined;
    const onStart = () => toast('You are on the first screen. Use Sign out to leave.', { id: 'back-at-start' });
    window.addEventListener('libos:back-at-start', onStart);
    return () => window.removeEventListener('libos:back-at-start', onStart);
  }, [onLeaveLibrary]);
  const canManageWhatsapp = !currentStaff || currentStaff.role === 'Admin' || currentStaff.role === 'Manager' || hasPermission('settings', 'manage') || hasPermission('settings', 'edit');
  React.useEffect(() => {
    if (isLibraryTabPermitted(activeTab, { hasPermission, canManageWhatsapp, locked })) return;
    setActiveTab('dashboard');
  }, [activeTab, hasPermission, canManageWhatsapp, locked]);
  // Deep links from anywhere (banner Reconnect, Settings shortcuts): navigateTo(tab, sub)
  React.useEffect(() => {
    const onNav = (e) => {
      const { tab, sub, screen } = e.detail || {};
      if (tab === 'whatsapp' && sub) setWhatsappPage(sub);
      if (tab === 'support') { openSupportInProfile(setActiveTab, setProfileScreen); return; }
      if (tab === 'profile') setProfileScreen(screen === 'support' ? 'contact' : (screen || 'home'));
      if (tab) setActiveTab(tab);
    };
    window.addEventListener('libos:navigate', onNav);
    return () => window.removeEventListener('libos:navigate', onNav);
  }, []);
  const [isNewStudentModalOpen, setIsNewStudentModalOpen] = useState(false);
  const [waitlistPayload, setWaitlistPayload] = useState(null);
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [renewActionStudent, setRenewActionStudent] = useState(null);
  const [relocateActionStudent, setRelocateActionStudent] = useState(null);
  const [activeReceiptToPrint, setActiveReceiptToPrint] = useState(null);
  // Back closes these first (issue #1).
  useHistoryLayer(isNewStudentModalOpen, setIsNewStudentModalOpen);
  useHistoryLayer(selectedStudent, setSelectedStudent);
  useHistoryLayer(activeReceiptToPrint, setActiveReceiptToPrint);
  
  // Integrity deep-link action & Setup Wizard state
  const [settingsAction, setSettingsAction] = useState(null);
  const [isSetupWizardOpen, setIsSetupWizardOpen] = useState(false);
  const [isSetupWizardEditMode, setIsSetupWizardEditMode] = useState(false);
  useHistoryLayer(isSetupWizardOpen, setIsSetupWizardOpen);

  React.useEffect(() => {
    // Re-tapping the current module's nav icon: close a read-only detail or sub-view first,
    // then scroll to the top. Forms that may hold typed input (admission, setup wizard) are
    // never closed from here, so nothing is lost; the tap just does nothing while one is open.
    const onReselect = (e) => {
      const tab = e.detail?.tab;
      if (!tab || tab !== activeTab) return;
      if (e.detail?.closed) return;
      const consume = () => { if (e.detail) e.detail.closed = true; };
      if (isNewStudentModalOpen || isSetupWizardOpen) { consume(); return; }
      if (activeReceiptToPrint) { setActiveReceiptToPrint(null); consume(); return; }
      if (tab === 'students' && (selectedStudent || renewActionStudent || relocateActionStudent)) {
        setSelectedStudent(null);
        setRenewActionStudent(null);
        setRelocateActionStudent(null);
        consume();
        return;
      }
      if (tab === 'whatsapp' && whatsappPage !== 'messages') { setWhatsappPage('messages'); consume(); return; }
      if (tab === 'profile' && profileScreen !== 'home') { setProfileScreen('home'); consume(); return; }
      scrollPageToTop({ behavior: 'smooth' });
    };
    window.addEventListener('libos:reselect-tab', onReselect);
    return () => window.removeEventListener('libos:reselect-tab', onReselect);
  }, [activeTab, isNewStudentModalOpen, activeReceiptToPrint, selectedStudent, renewActionStudent, relocateActionStudent, isSetupWizardOpen, whatsappPage, profileScreen]);

  const handlePrintReceipt = (receipt) => {
    setActiveReceiptToPrint(receipt);
  };

  const handleIntegrityAction = (issue) => {
    setSettingsAction(issue);
    setActiveTab('settings');
  };

  const handleOpenSetupWizard = (isEdit = false) => {
    setIsSetupWizardEditMode(isEdit);
    setIsSetupWizardOpen(true);
  };

  const openProfile = (screen) => {
    setProfileScreen(screen);
    setActiveTab('profile');
  };
  const afterPayment = async () => {
    try { await refreshSession?.(); } catch { /* auth event also refreshes */ }
    window.dispatchEvent(new CustomEvent('libos:reload-library'));
  };
  const sectionBlocked = locked && !isSectionAllowedWhenLocked(activeTab);
  const admitEnquiry = async (enquiryId) => {
    await api.updateEnquiry(enquiryId, 'admitted');
    refreshWaitingEnquiryCount();
    window.dispatchEvent(new CustomEvent('libos:enquiries-changed'));
  };

  return (
    <div className="app-container">
      {/* Header Bar */}
      <Header
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onOpenNewStudent={(payload) => {
          if (payload) setWaitlistPayload(payload);
          setIsNewStudentModalOpen(true);
        }}
      />

      {!locked && <WhatsAppBanner />}
      {/* Main Page Body Container */}
      <div className="page-body-wrapper" style={{ flex: 1, position: 'relative', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        
        {/* Scroller for the main content */}
        <div className="page-scroller" style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
          <main className="main-content">
            <AnimatePresence mode="wait">
              <motion.div
                key={activeTab}
                variants={pageVariants}
                initial="initial"
                animate="animate"
                exit="exit"
                transition={{ type: 'spring', stiffness: 260, damping: 20 }}
                style={{ flex: 1, display: 'flex', flexDirection: 'column' }}
              >
                <ErrorBoundary componentName="Active Module">
            {sectionBlocked ? (
              <LockScreen
                message={subscriptionAccess?.message}
                canRenew={canRenew}
                onRenew={() => openProfile('subscription')}
                onContact={() => openProfile('contact')}
              />
            ) : activeTab === 'profile' ? null : !hasPermission(activeTab, 'view') && activeTab !== 'dashboard' && activeTab !== 'archives' && activeTab !== 'notifications' && activeTab !== 'support' && activeTab !== 'whatsapp' ? (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '64px 24px', textAlign: 'center', minHeight: '400px' }}>
                <div style={{ width: '64px', height: '64px', borderRadius: '50%', background: '#fee2e2', color: '#dc2626', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '16px' }}>
                  <ShieldAlert size={32} />
                </div>
                <h3 style={{ fontSize: '20px', fontWeight: 700, color: 'var(--text-primary)', marginBottom: '8px' }}>Access Denied</h3>
                <p style={{ color: 'var(--text-secondary)', fontSize: '14px', maxWidth: '420px', marginBottom: '24px' }}>
                  You do not have permission to view the {activeTab.charAt(0).toUpperCase() + activeTab.slice(1)} module. Please contact your system administrator.
                </p>
                <button className="btn btn-primary" onClick={() => setActiveTab('dashboard')}>
                  Return to Dashboard
                </button>
              </div>
            ) : (
              <>
                {activeTab === 'notifications' && <NotificationsCenter setActiveTab={setActiveTab} />}

                {activeTab === 'dashboard' && locked && (
                  <LockedDashboard
                    message={subscriptionAccess?.message}
                    canRenew={canRenew}
                    onRenew={() => openProfile('subscription')}
                    onContact={() => openProfile('contact')}
                  />
                )}
                {activeTab === 'dashboard' && !locked && (
                  <Dashboard
                    setActiveTab={setActiveTab}
                    onOpenNewStudent={(payload) => {
                      if (payload) setWaitlistPayload(payload);
                      setIsNewStudentModalOpen(true);
                    }}
                    onSelectStudent={(s) => setSelectedStudent(s)}
                    onTriggerRenew={(s) => {
                      setSelectedStudent(s);
                      setRenewActionStudent(s);
                      setActiveTab('students');
                    }}
                    onHandleIntegrityAction={handleIntegrityAction}
                    onOpenSetupWizard={handleOpenSetupWizard}
                  />
                )}

                {activeTab === 'students' && (
                  <StudentManager
                    onOpenNewStudent={(payload) => {
                      if (payload) setWaitlistPayload(payload);
                      setIsNewStudentModalOpen(true);
                    }}
                    selectedStudent={selectedStudent}
                    setSelectedStudent={setSelectedStudent}
                    setActiveTab={setActiveTab}
                    renewActionStudent={renewActionStudent}
                    setRenewActionStudent={setRenewActionStudent}
                    relocateActionStudent={relocateActionStudent}
                    setRelocateActionStudent={setRelocateActionStudent}
                    onPrintReceipt={handlePrintReceipt}
                  />
                )}

                {activeTab === 'seats' && (
                  <SeatMap
                    onSelectStudent={(s) => { setSelectedStudent(s); setActiveTab('students'); }}
                    onRelocateStudent={(s) => { setSelectedStudent(s); setRelocateActionStudent(s); setActiveTab('students'); }}
                    onOpenNewStudent={(payload) => {
                      if (payload) setWaitlistPayload(payload);
                      setIsNewStudentModalOpen(true);
                    }}
                  />
                )}

                {activeTab === 'payments' && (
                  <PaymentManager
                    onPrintReceipt={handlePrintReceipt}
                  />
                )}

                {activeTab === 'expenses' && (
                  <ExpenseManager />
                )}

                {activeTab === 'reports' && (
                  <ReportsManager />
                )}

                {activeTab === 'settings' && (
                  <LibrarySettings 
                    settingsAction={settingsAction}
                    onClearSettingsAction={() => setSettingsAction(null)}
                    onOpenSetupWizard={handleOpenSetupWizard}
                  />
                )}

                {activeTab === 'whatsapp' && (
                  <WhatsAppHub page={whatsappPage} setPage={setWhatsappPage} canManage={canManageWhatsapp} />
                )}
                {activeTab === 'archives' && (
                  <PreviousStudentRecords setActiveTab={setActiveTab} />
                )}
              </>
            )}
                </ErrorBoundary>
              </motion.div>
            </AnimatePresence>
          </main>
        </div>

        {/* Modals placed here or nested deeply will be bounded by page-body-wrapper */}
        <NewStudentModal
          isOpen={isNewStudentModalOpen}
          onClose={() => {
            setIsNewStudentModalOpen(false);
            setWaitlistPayload(null);
          }}
          onPrintReceipt={handlePrintReceipt}
          waitlistPayload={waitlistPayload}
          onAdmitted={admitEnquiry}
        />

        <PrintReceiptModal
          receipt={activeReceiptToPrint}
          onClose={() => setActiveReceiptToPrint(null)}
        />

        {isSetupWizardOpen && (
          <SetupWizard
            isOpen={isSetupWizardOpen}
            onClose={() => setIsSetupWizardOpen(false)}
            isEditMode={isSetupWizardEditMode}
          />
        )}
        
        <Toaster position="bottom-right" />
      </div>
      {activeTab === 'profile' && (
        <LibraryOsProfile
          screen={profileScreen}
          onScreenChange={setProfileScreen}
          onClose={() => setActiveTab('dashboard')}
          onPaid={afterPayment}
        />
      )}
    </div>
  );
};

const OPEN_RENEW_STORAGE_KEY = 'libos_open_renew';

function readAndClearOpenRenewParam() {
  if (typeof window === 'undefined') return false;
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get('open') !== 'renew') return false;
    url.searchParams.delete('open');
    const cleanUrl = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState(window.history.state, '', cleanUrl || '/');
    return true;
  } catch {
    return false;
  }
}

function capturePendingRenewIntent() {
  if (readAndClearOpenRenewParam()) {
    try { sessionStorage.setItem(OPEN_RENEW_STORAGE_KEY, '1'); } catch { /* private mode */ }
    return true;
  }
  return false;
}

function consumePendingRenewIntent() {
  const fromUrl = readAndClearOpenRenewParam();
  let fromStorage = false;
  try {
    if (sessionStorage.getItem(OPEN_RENEW_STORAGE_KEY) === '1') {
      fromStorage = true;
      sessionStorage.removeItem(OPEN_RENEW_STORAGE_KEY);
    }
  } catch { /* private mode */ }
  return fromUrl || fromStorage;
}

/** Thin bar above the app showing who is signed in, read-only state, offline mode, and navigation. */
const SessionBar = ({ libraryName, readOnly, onBack, isOffline = false, onSwitchToCloud }) => {
  const { user, logout } = useAuth();
  const [pwOpen, setPwOpen] = useState(false);
  const [subOpen, setSubOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [softwareOpen, setSoftwareOpen] = useState(false);
  useHistoryLayer(pwOpen, setPwOpen);
  useHistoryLayer(profileOpen, setProfileOpen);
  useHistoryLayer(softwareOpen, setSoftwareOpen);
  React.useEffect(() => {
    if (isOffline || onBack) return;
    if (user?.role === 'client_admin') {
      if (consumePendingRenewIntent()) setSoftwareOpen(true);
    } else if (user) {
      consumePendingRenewIntent();
    }
  }, [user, isOffline, onBack]);
  return (
    <>
    <div id="session-bar" className={readOnly || onBack || isOffline ? 'session-bar-special' : 'session-bar-standard'} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '6px 16px', fontSize: 12, background: readOnly ? '#fef3c7' : isOffline ? '#1e293b' : '#111827', color: readOnly ? '#92400e' : '#e5e7eb' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        {onBack && <button className="btn btn-ghost btn-sm" onClick={onBack} style={{ color: 'inherit' }}><ArrowLeft size={14} /> <span>All libraries</span></button>}
        <span style={{ fontWeight: 600 }}>{libraryName || 'Library'}</span>
        {readOnly && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 600 }}><Eye size={12} /> Read-only view</span>}
        {isOffline && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: 'rgba(56, 189, 248, 0.15)', padding: '2px 8px', borderRadius: 4, color: '#38bdf8', fontWeight: 600 }}>
            <WifiOff size={12} /> Local Offline Mode
          </span>
        )}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        {isOffline ? (
          <button className="btn btn-ghost btn-sm" onClick={onSwitchToCloud} style={{ color: '#38bdf8' }}>
            <Cloud size={14} /> <span>Connect / Sign In</span>
          </button>
        ) : (
          <>
            <span><span className="session-email">{user?.email} · </span>{user?.role === 'superadmin' ? 'Super Admin' : user?.role === 'client_admin' ? 'Client Admin' : user?.role === 'partner' ? 'Partner' : user?.role === 'agent' ? 'Agent' : 'Staff'}</span>
            {!onBack && <button className="btn btn-ghost btn-sm" onClick={() => setProfileOpen(true)} style={{ color: 'inherit' }} aria-label="My Profile"><UserRound size={14} /> <span>My Profile</span></button>}
            {!onBack && user?.role === 'client_admin' && <button className="btn btn-ghost btn-sm" onClick={() => setSoftwareOpen(true)} style={{ color: 'inherit' }} aria-label="My Software Plan"><Sparkles size={14} /> <span>My Software Plan</span></button>}
            {!onBack && <button className="btn btn-ghost btn-sm os-profile-btn" onClick={() => window.dispatchEvent(new CustomEvent('libos:navigate', { detail: { tab: 'profile', screen: 'home' } }))} style={{ color: 'inherit' }} aria-label="My Library OS Profile"><CircleUser size={14} /> <span>My Library OS Profile</span></button>}
            {!onBack && <button className="btn btn-ghost btn-sm" onClick={() => setPwOpen(true)} style={{ color: 'inherit' }} aria-label="Change password"><KeyRound size={14} /> <span>Password</span></button>}
            <button className="btn btn-ghost btn-sm" onClick={logout} style={{ color: 'inherit' }}><LogOut size={14} /> <span>Sign out</span></button>
            {subOpen && <MySubscriptionModal libraryName={libraryName} onClose={() => setSubOpen(false)} />}
            {profileOpen && <MyProfileModal onClose={() => setProfileOpen(false)} />}
            {softwareOpen && <MySoftwarePlanModal onClose={() => setSoftwareOpen(false)} />}
            {pwOpen && <ChangePasswordModal onClose={() => setPwOpen(false)} hasPassword={!(user?.authProviders?.length && !user.authProviders.includes('password'))} />}
          </>
        )}
      </div>
    </div>
    </>
  );
};

const LibraryWorkspace = ({ libraryId, libraryName, readOnly = false, lockedStaffId = null, onBack, onLeaveLibrary, isOffline = false, onSwitchToCloud }) => {
  const [ready, setReady] = useState(false);
  React.useLayoutEffect(() => {
    if (isOffline) {
      setCacheScope({ offline: true }); // offline mode keeps its original local cache
    } else if (libraryId) {
      setTenantContext(onBack ? { libraryId, readOnly } : {});
      prepareLocalCacheFor(libraryId, { readOnly });
    } else {
      clearCacheScope();
    }
    resetPageScroll();
    setReady(true);
  }, [libraryId, readOnly, onBack, isOffline]);

  // Phone layouts scroll the document (not .page-scroller). Opening a library
  // from the Super Admin list must not keep that list's scroll position.
  React.useLayoutEffect(() => {
    if (ready) resetPageScroll();
  }, [ready, libraryId]);

  if (!ready) return null;
  return (
    <div className="lib-workspace" style={{ display: 'flex', flexDirection: 'column' }}>
      <SessionBar libraryName={libraryName} readOnly={readOnly} onBack={onBack} isOffline={isOffline} onSwitchToCloud={onSwitchToCloud} />
      <div style={{ flex: 1, minHeight: 0 }}>
        <ErrorBoundary>
          <LibraryProvider key={`${libraryId || 'local'}-${readOnly}-${isOffline}`} readOnly={readOnly} lockedStaffId={lockedStaffId}>
            <AppContent onLeaveLibrary={onLeaveLibrary || onBack || undefined} />
          </LibraryProvider>
        </ErrorBoundary>
      </div>
    </div>
  );
};

const RoleRouter = () => {
  const { status, user, library } = useAuth();
  const [drill, setDrill] = useState(readRestoredSaDrill); // super admin / partner: { library, readOnly }
  React.useEffect(() => {
    if (user?.role !== 'superadmin' && user?.role !== 'partner' && user?.role !== 'agent') return;
    if (drill?.library?.libraryId) {
      writeStoredDrill({
        libraryId: drill.library.libraryId,
        name: drill.library.name,
        readOnly: !!drill.readOnly,
      });
    } else {
      clearStoredDrill();
    }
  }, [drill, user?.role]);

  // Older builds stored this when someone chose local mode. Do not honour it:
  // login and the connecting screen no longer offer that path.
  React.useEffect(() => {
    try { localStorage.removeItem('library_mode_preference'); } catch { /* private mode */ }
    // Preserve ?open=renew across login so owners arriving from reminder links land directly on Renew.
    capturePendingRenewIntent();
  }, []);

  // An invite link must work even if another user is already signed in in this browser.
  // Don't wait on that session, and don't send the signed-in user into the app first.
  if (readInviteToken()) {
    return <LoginScreen existingUser={status === 'authenticated' ? user : null} />;
  }

  if (status === 'loading') {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16, background: 'var(--bg-primary, #f8fafc)' }}>
        <div style={{ fontSize: 36 }}>📖</div>
        <div style={{ fontSize: 16, fontWeight: 600 }}>Connecting to My Library OS…</div>
      </div>
    );
  }

  if (status !== 'authenticated' || !user) {
    return <LoginScreen />;
  }

  if (user.role === 'superadmin') {
    return (
      <>
        <div hidden={!!drill} aria-hidden={!!drill || undefined}>
          <SuperAdminDashboard onOpenLibrary={(lib, readOnly) => setDrill({ library: lib, readOnly })} />
        </div>
        {drill ? (
          <LibraryWorkspace
            libraryId={drill.library.libraryId}
            libraryName={drill.library.name}
            readOnly={drill.readOnly}
            onBack={() => { if (!leaveNested()) { setTenantContext({}); setDrill(null); } }}
            onLeaveLibrary={() => { setTenantContext({}); setDrill(null); }}
          />
        ) : null}
      </>
    );
  }

  if (user.role === 'partner' || user.role === 'agent') {
    return (
      <>
        <div hidden={!!drill} aria-hidden={!!drill || undefined}>
          <PartnerPortal onOpenLibrary={(lib) => setDrill({ library: lib, readOnly: true })} />
        </div>
        {drill ? (
          <LibraryWorkspace
            libraryId={drill.library.libraryId}
            libraryName={drill.library.name}
            readOnly
            onBack={() => { if (!leaveNested()) { setTenantContext({}); setDrill(null); } }}
            onLeaveLibrary={() => { setTenantContext({}); setDrill(null); }}
          />
        ) : null}
      </>
    );
  }

  return (
    <LibraryWorkspace
      libraryId={user.libraryId}
      libraryName={library?.name || user.libraryId}
      lockedStaffId={user.role === 'staff' ? user.staffId : null}
    />
  );
};

export default function App() {
  return (
    <AuthProvider>
      <RoleRouter />
    </AuthProvider>
  );
}
