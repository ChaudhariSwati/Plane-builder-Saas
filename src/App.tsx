import { Component, Suspense, lazy, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useApp } from './AppContext';
import { useAuth } from './AuthContext';
import { ROLE_LABELS, canAccessRoute, isAdminRole } from './lib/auth';
import { todayISO } from './lib/format';
import {
  collectNotifications,
  filterNotificationsForRole,
  filterUnreadNotifications,
  getNotificationTabsForRole,
  searchWorkspace,
  type WorkspaceNotification,
} from './lib/operations';

const AcceptInvite = lazy(() => import('./pages/AcceptInvite'));
const ActivityLog = lazy(() => import('./pages/ActivityLog'));
const Complaints = lazy(() => import('./pages/Complaints'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Dispatch = lazy(() => import('./pages/Dispatch'));
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'));
const Hrms = lazy(() => import('./pages/Hrms'));
const Inventory = lazy(() => import('./pages/Inventory'));
const Leads = lazy(() => import('./pages/Leads'));
const Login = lazy(() => import('./pages/Login'));
const Payments = lazy(() => import('./pages/Payments'));
const PriceLists = lazy(() => import('./pages/PriceLists'));
const PublicQuote = lazy(() => import('./pages/PublicQuote'));
const QuoteEditor = lazy(() => import('./pages/QuoteEditor'));
const Quotes = lazy(() => import('./pages/Quotes'));
const Reports = lazy(() => import('./pages/Reports'));
const ResetPassword = lazy(() => import('./pages/ResetPassword'));
const Settings = lazy(() => import('./pages/Settings'));
const StaffAccess = lazy(() => import('./pages/StaffAccess'));

class PageErrorBoundary extends Component<{ resetKey: string; children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidUpdate(prevProps: { resetKey: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (this.state.error) {
      return (
        <div className="card">
          <h2>Something went wrong on this page</h2>
          <p className="muted small">{this.state.error.message}</p>
          <button type="button" className="btn small" onClick={() => this.setState({ error: null })}>
            Retry
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function ProtectedWorkspace() {
  const { loading, session, profile, company, role, profileError, signOut } = useAuth();
  const location = useLocation();
  const nav = useNavigate();

  if (loading) {
    return (
      <div className="auth-shell">
        <div className="auth-card center muted">Checking session…</div>
      </div>
    );
  }

  if (!session) {
    const from = `${location.pathname}${location.search}`;
    return <Navigate to="/login" state={{ from }} replace />;
  }

  if (!profile || !role) {
    return (
      <div className="auth-shell">
        <div className="auth-card">
          <h2>Account not active</h2>
          <p className="muted small">{profileError || 'No active company profile is linked to this login.'}</p>
          <button
            type="button"
            className="btn primary"
            onClick={async () => {
              await signOut();
              nav('/login', { replace: true });
            }}
          >
            Back to Sign In
          </button>
        </div>
      </div>
    );
  }

  return <WorkspaceShell userRoleKey={role} companyName={company?.name} />;
}

export default function App() {
  return (
    <Suspense fallback={<div className="auth-shell"><div className="auth-card center muted">Loading…</div></div>}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/accept-invite" element={<AcceptInvite />} />
        <Route path="/q/:token" element={<PublicQuote />} />
        <Route path="/*" element={<ProtectedWorkspace />} />
      </Routes>
    </Suspense>
  );
}

function WorkspaceShell({ userRoleKey, companyName }: { userRoleKey: NonNullable<ReturnType<typeof useAuth>['role']>; companyName?: string }) {
  const { profile: authProfile, signOut } = useAuth();
  const {
    ready,
    salesLoading,
    salesError,
    localImport,
    importLocalData,
    localOpsImport,
    importLocalOpsData,
    localInvCompImport,
    importLocalInvCompData,
    localHrmsImport,
    importLocalHrmsData,
    reloadWorkspace,
    index,
    profile,
    leads,
    quotes,
    payments,
    inventory,
    dispatches,
    complaints,
    employees,
    attendance,
    leaveRequests,
    holidays,
    dismissedNotifications,
    dismissNotification,
    dismissAllNotifications,
  } = useApp();
  const nav = useNavigate();
  const location = useLocation();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [globalQuery, setGlobalQuery] = useState('');
  const [showNotifs, setShowNotifs] = useState(false);
  const [notifFilter, setNotifFilter] = useState<'all' | WorkspaceNotification['category']>('all');
  const [clockTick, setClockTick] = useState(() => new Date().toISOString());
  const notifWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const id = window.setInterval(() => setClockTick(new Date().toISOString()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!showNotifs) return;
    const onDown = (e: MouseEvent) => {
      if (notifWrapRef.current && !notifWrapRef.current.contains(e.target as Node)) {
        setShowNotifs(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [showNotifs]);

  const today = todayISO();

  const searchHits = useMemo(
    () =>
      searchWorkspace(globalQuery, { leads, quotes, dispatches, complaints, employees }).filter((h) =>
        canAccessRoute(userRoleKey, h.to),
      ),
    [globalQuery, leads, quotes, dispatches, complaints, employees, userRoleKey],
  );

  const notifTabs = useMemo(() => getNotificationTabsForRole(userRoleKey), [userRoleKey]);

  useEffect(() => {
    if (!notifTabs.some((t) => t.key === notifFilter)) setNotifFilter('all');
  }, [notifTabs, notifFilter]);

  const notifications = useMemo(
    () =>
      filterNotificationsForRole(
        collectNotifications(
          { leads, quotes, payments, inventory, complaints, employees, attendance, leaveRequests, holidays },
          today,
          clockTick,
        ),
        userRoleKey,
      ),
    [leads, quotes, payments, inventory, complaints, employees, attendance, leaveRequests, holidays, today, clockTick, userRoleKey],
  );

  const unreadNotifications = useMemo(
    () => filterUnreadNotifications(notifications, dismissedNotifications),
    [notifications, dismissedNotifications],
  );

  const visibleNotifications = useMemo(
    () =>
      notifFilter === 'all'
        ? unreadNotifications
        : unreadNotifications.filter((n) => n.category === notifFilter),
    [unreadNotifications, notifFilter],
  );

  const admin = isAdminRole(userRoleKey);
  const can = (path: string) => canAccessRoute(userRoleKey, path);
  const userName = authProfile?.full_name || authProfile?.email || profile.name || 'Workspace User';
  const userRole = ROLE_LABELS[userRoleKey];
  const initials = userName
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() ?? '')
    .join('') || 'PB';

  const openComplaintsCount = complaints.filter((c) => c.status !== 'Resolved' && c.status !== 'Closed').length;

  const navLinkClass = ({ isActive }: { isActive: boolean }) => `sb-link${isActive ? ' active' : ''}`;
  const closeMobile = () => setMobileOpen(false);
  const routeAllowed = canAccessRoute(userRoleKey, location.pathname);

  return (
    <div className="crm-shell">
      <div className={`sb-backdrop${mobileOpen ? ' open' : ''}`} onClick={closeMobile} />

      <aside className={`sidebar${collapsed ? ' collapsed' : ''}${mobileOpen ? ' mobile-open' : ''}`}>
        <div className="sb-brand">
          <span className="logo-dot">P</span>
          <div className="sb-brand-text">
            <strong>Panel Builder</strong>
            <small>{companyName || profile.name || 'QuoteDesk SaaS'}</small>
          </div>
        </div>

        <nav className="sb-nav" aria-label="Main navigation">
          <NavLink to="/dashboard" className={navLinkClass} onClick={closeMobile} title="Dashboard">
            <span className="sb-icon">⌂</span>
            <span className="sb-label">Dashboard</span>
          </NavLink>

          {(can('/leads') || can('/new') || can('/quotes')) && (
            <>
              <div className="sb-group-title">Sales &amp; Pre-Sales</div>
              {can('/leads') && (
                <NavLink to="/leads" className={navLinkClass} onClick={closeMobile} title="Leads">
                  <span className="sb-icon">◎</span>
                  <span className="sb-label">Leads</span>
                  {leads.length > 0 && <span className="sb-badge">{leads.length}</span>}
                </NavLink>
              )}
              {can('/new') && (
                <NavLink to="/new" className={navLinkClass} onClick={closeMobile} title="New Quote">
                  <span className="sb-icon">＋</span>
                  <span className="sb-label">New Quote</span>
                </NavLink>
              )}
              {can('/quotes') && (
                <NavLink to="/quotes" className={navLinkClass} onClick={closeMobile} title="Quotations">
                  <span className="sb-icon">▤</span>
                  <span className="sb-label">Quotations</span>
                  {quotes.length > 0 && <span className="sb-badge">{quotes.length}</span>}
                </NavLink>
              )}
            </>
          )}

          <div className="sb-group-title">Projects &amp; Execution</div>
          {can('/payments') && (
            <NavLink to="/payments" className={navLinkClass} onClick={closeMobile} title="Payments">
              <span className="sb-icon">₹</span>
              <span className="sb-label">Payments</span>
            </NavLink>
          )}
          {can('/dispatch') && (
            <NavLink to="/dispatch" className={navLinkClass} onClick={closeMobile} title="Dispatch">
              <span className="sb-icon">⛟</span>
              <span className="sb-label">Dispatch</span>
              {dispatches.length > 0 && <span className="sb-badge">{dispatches.length}</span>}
            </NavLink>
          )}
          {can('/inventory') && (
            <NavLink to="/inventory" className={navLinkClass} onClick={closeMobile} title="Inventory">
              <span className="sb-icon">◫</span>
              <span className="sb-label">Inventory</span>
            </NavLink>
          )}
          {can('/complaints') && (
            <NavLink to="/complaints" className={navLinkClass} onClick={closeMobile} title="Complaints">
              <span className="sb-icon">⚑</span>
              <span className="sb-label">Complaints</span>
              {openComplaintsCount > 0 && <span className="sb-badge">{openComplaintsCount}</span>}
            </NavLink>
          )}

          {admin && (
            <>
              <div className="sb-group-title">People &amp; Admin</div>
              <NavLink to="/hrms" className={navLinkClass} onClick={closeMobile} title="HRMS">
                <span className="sb-icon">👥</span>
                <span className="sb-label">HRMS</span>
              </NavLink>
              <NavLink to="/reports" className={navLinkClass} onClick={closeMobile} title="Reports">
                <span className="sb-icon">📊</span>
                <span className="sb-label">Reports</span>
              </NavLink>
              <NavLink to="/price-lists" className={navLinkClass} onClick={closeMobile} title="Price Lists">
                <span className="sb-icon">☰</span>
                <span className="sb-label">Price Lists</span>
              </NavLink>
              <NavLink to="/team" className={navLinkClass} onClick={closeMobile} title="Team Access">
                <span className="sb-icon">🔐</span>
                <span className="sb-label">Team Access</span>
              </NavLink>
              <NavLink to="/activity-log" className={navLinkClass} onClick={closeMobile} title="Activity Log">
                <span className="sb-icon">🕒</span>
                <span className="sb-label">Activity Log</span>
              </NavLink>
              <NavLink to="/settings" className={navLinkClass} onClick={closeMobile} title="Settings">
                <span className="sb-icon">⚙</span>
                <span className="sb-label">Settings</span>
              </NavLink>
            </>
          )}
        </nav>

        <div className="sb-footer" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <button
            type="button"
            className="sb-collapse-btn"
            onClick={async () => {
              await signOut();
              nav('/login', { replace: true });
            }}
            aria-label="Sign out"
          >
            <span className="sb-icon">↪</span>
            <span className="sb-label">Sign out</span>
          </button>
          <button
            type="button"
            className="sb-collapse-btn"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            <span className="sb-icon">{collapsed ? '»' : '«'}</span>
            <span className="sb-label">Collapse</span>
          </button>
        </div>
      </aside>

      <div className="crm-body">
        <header className="crm-topbar">
          <button
            type="button"
            className="mob-menu-btn"
            onClick={() => setMobileOpen((o) => !o)}
            aria-label="Open menu"
          >
            ☰
          </button>

          <div className="global-search">
            <input
              value={globalQuery}
              onChange={(e) => setGlobalQuery(e.target.value)}
              placeholder="Search leads, quotes, mobile, city, challan..."
              aria-label="Global search"
            />
            {globalQuery.trim() && (
              <div className="global-search-pop">
                {searchHits.length === 0 ? (
                  <div className="small muted" style={{ padding: 10 }}>No matching records found.</div>
                ) : (
                  searchHits.map((hit) => (
                    <button
                      key={`${hit.kind}-${hit.id}`}
                      type="button"
                      className="gs-item"
                      onClick={() => {
                        setGlobalQuery('');
                        nav(hit.to);
                      }}
                    >
                      <div>
                        <div className="strong small">{hit.title}</div>
                        <div className="desc">{hit.subtitle}</div>
                      </div>
                      <span className="gs-kind">{hit.kind}</span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          <div className="topbar-right">
            <span className="pill">{ready ? `${index.size.toLocaleString('en-IN')} items` : 'Loading…'}</span>
            <span className="plan-pill">{profile.planName || 'Pro plan'}</span>

            <div className="notif-wrap" ref={notifWrapRef}>
              <button
                type="button"
                className="notif-btn"
                onClick={() => setShowNotifs((s) => !s)}
                aria-label={`Notifications (${unreadNotifications.length} unread)`}
              >
                🔔
                {unreadNotifications.length > 0 && <span className="notif-dot">{unreadNotifications.length}</span>}
              </button>
              {showNotifs && (
                <div className="notif-pop" role="region" aria-label="Notification centre">
                  <div className="notif-head">
                    <span className="small strong">Notifications ({unreadNotifications.length} unread)</span>
                    {unreadNotifications.length > 0 && (
                      <button
                        type="button"
                        className="notif-clear-btn"
                        onClick={() => void dismissAllNotifications(notifications)}
                      >
                        Dismiss all
                      </button>
                    )}
                  </div>
                  <div className="notif-tabs">
                    {notifTabs.map((t) => (
                      <button
                        key={t.key}
                        type="button"
                        className={`notif-tab${notifFilter === t.key ? ' active' : ''}`}
                        onClick={() => setNotifFilter(t.key)}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                  {visibleNotifications.length === 0 ? (
                    <div className="small muted" style={{ padding: 12 }}>
                      {unreadNotifications.length === 0 ? "You're all caught up." : 'No unread alerts in this category.'}
                    </div>
                  ) : (
                    visibleNotifications.map((n) => (
                      <div key={n.id} className="notif-row">
                        <button
                          type="button"
                          className="notif-item"
                          onClick={() => {
                            setShowNotifs(false);
                            nav(n.to);
                          }}
                        >
                          <div className="notif-title-line">
                            <span className={`dash-dot ${n.severity === 'danger' ? 'red' : n.severity === 'warn' ? 'amber' : 'blue'}`} />
                            <span className="strong small">{n.title}</span>
                          </div>
                          <div className="desc">{n.detail}</div>
                        </button>
                        <button
                          type="button"
                          className="notif-dismiss"
                          title="Dismiss until this item changes"
                          aria-label={`Dismiss ${n.title}`}
                          onClick={() => void dismissNotification(n, notifications)}
                        >
                          ✕
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            <div className="user-chip">
              <div className="avatar">{initials}</div>
              <div className="user-chip-text">
                <strong>{userName}</strong>
                <small>{userRole}</small>
              </div>
            </div>
          </div>
        </header>

        <main className="crm-main">
          {salesError && (
            <div className="auth-alert err" role="alert" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <span>{salesError}</span>
              <button type="button" className="btn small" onClick={() => void reloadWorkspace()}>Retry</button>
            </div>
          )}
          {salesLoading && ready && (
            <div className="auth-alert warn" role="status">
              Syncing company records from Supabase…
            </div>
          )}
          {(userRoleKey === 'admin' || userRoleKey === 'sales') && !localImport.done && (localImport.leadsCount > 0 || localImport.quotesCount > 0) && (
            <div className="auth-alert warn" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <span>
                Found <strong>{localImport.leadsCount}</strong> local lead{localImport.leadsCount === 1 ? '' : 's'} and{' '}
                <strong>{localImport.quotesCount}</strong> local quotation{localImport.quotesCount === 1 ? '' : 's'} in this browser.
              </span>
              <button
                type="button"
                className="btn small primary"
                disabled={localImport.importing}
                onClick={() => void importLocalData()}
              >
                {localImport.importing ? 'Importing…' : 'Import local data'}
              </button>
            </div>
          )}
          {(userRoleKey === 'admin' || userRoleKey === 'sales' || userRoleKey === 'store') &&
            !localOpsImport.done &&
            ((userRoleKey !== 'store' && localOpsImport.paymentsCount > 0) ||
              (userRoleKey !== 'sales' && localOpsImport.dispatchesCount > 0)) && (
            <div className="auth-alert warn" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <span>
                Found{' '}
                {userRoleKey !== 'store' && (
                  <><strong>{localOpsImport.paymentsCount}</strong> local payment{localOpsImport.paymentsCount === 1 ? '' : 's'}</>
                )}
                {userRoleKey === 'admin' && ' and '}
                {userRoleKey !== 'sales' && (
                  <><strong>{localOpsImport.dispatchesCount}</strong> local dispatch{localOpsImport.dispatchesCount === 1 ? '' : 'es'}</>
                )}{' '}
                in this browser.
              </span>
              <button
                type="button"
                className="btn small primary"
                disabled={localOpsImport.importing}
                onClick={() => void importLocalOpsData()}
              >
                {localOpsImport.importing ? 'Importing…' : 'Import local payments & dispatches'}
              </button>
            </div>
          )}
          {(userRoleKey === 'admin' || userRoleKey === 'store' || userRoleKey === 'sales') &&
            !localInvCompImport.done &&
            (((userRoleKey === 'admin' || userRoleKey === 'store') && localInvCompImport.inventoryCount > 0) ||
              localInvCompImport.complaintsCount > 0) && (
            <div className="auth-alert warn" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <span>
                Found{' '}
                {(userRoleKey === 'admin' || userRoleKey === 'store') && (
                  <><strong>{localInvCompImport.inventoryCount}</strong> local inventory item{localInvCompImport.inventoryCount === 1 ? '' : 's'}</>
                )}
                {(userRoleKey === 'admin' || userRoleKey === 'store') && localInvCompImport.complaintsCount > 0 && ' and '}
                {localInvCompImport.complaintsCount > 0 && (
                  <><strong>{localInvCompImport.complaintsCount}</strong> local complaint{localInvCompImport.complaintsCount === 1 ? '' : 's'}</>
                )}{' '}
                in this browser.
              </span>
              <button
                type="button"
                className="btn small primary"
                disabled={localInvCompImport.importing}
                onClick={() => void importLocalInvCompData()}
              >
                {localInvCompImport.importing ? 'Importing…' : 'Import local inventory & complaints'}
              </button>
            </div>
          )}
          {admin &&
            !localHrmsImport.done &&
            (localHrmsImport.employeesCount + localHrmsImport.attendanceCount + localHrmsImport.leavesCount + localHrmsImport.holidaysCount > 0) && (
            <div className="auth-alert warn" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <span>
                Found local HRMS data ({localHrmsImport.employeesCount} staff, {localHrmsImport.attendanceCount} attendance, {localHrmsImport.leavesCount} leaves, {localHrmsImport.holidaysCount} holidays) in this browser.
              </span>
              <button
                type="button"
                className="btn small primary"
                disabled={localHrmsImport.importing}
                onClick={() => void importLocalHrmsData()}
              >
                {localHrmsImport.importing ? 'Importing…' : 'Import local HRMS data'}
              </button>
            </div>
          )}
          {!ready ? (
            <div className="card center muted">Loading workspace &amp; price lists…</div>
          ) : !routeAllowed ? (
            <div className="card center">
              <h2>Access Restricted</h2>
              <p className="muted small">
                Your role (<strong>{userRole}</strong>) does not have permission to view this page.
              </p>
              <button type="button" className="btn primary small" onClick={() => nav('/dashboard')}>
                Back to Dashboard
              </button>
            </div>
          ) : (
            <PageErrorBoundary resetKey={location.pathname}>
              <Suspense fallback={<div className="card center muted">Loading page…</div>}>
                <Routes>
                  <Route path="/" element={<Navigate to="/dashboard" replace />} />
                  <Route path="/dashboard" element={<Dashboard />} />
                  <Route path="/leads" element={<Leads />} />
                  <Route path="/new" element={<QuoteEditor key="new" />} />
                  <Route path="/quotes/:id" element={<QuoteEditor />} />
                  <Route path="/quotes" element={<Quotes />} />
                  <Route path="/payments" element={<Payments />} />
                  <Route path="/dispatch" element={<Dispatch />} />
                  <Route path="/inventory" element={<Inventory />} />
                  <Route path="/complaints" element={<Complaints />} />
                  <Route path="/hrms" element={<Hrms />} />
                  <Route path="/reports" element={<Reports />} />
                  <Route path="/price-lists" element={<PriceLists />} />
                  <Route path="/team" element={<StaffAccess />} />
                  <Route path="/activity-log" element={<ActivityLog />} />
                  <Route path="/settings" element={<Settings />} />
                  <Route path="*" element={<Navigate to="/dashboard" replace />} />
                </Routes>
              </Suspense>
            </PageErrorBoundary>
          )}
        </main>
      </div>
    </div>
  );
}
