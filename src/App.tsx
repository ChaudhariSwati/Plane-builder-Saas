import { Component, Suspense, lazy, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useApp } from './AppContext';
import { useAuth } from './AuthContext';
import { useI18n } from './I18nContext';
import { ROLE_LABELS, canAccessRoute, isAdminRole } from './lib/auth';
import type { AppLanguage } from './lib/i18n';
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
const Customers = lazy(() => import('./pages/Customers'));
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
const SalesOrderDetail = lazy(() => import('./pages/SalesOrderDetail'));
const SalesOrders = lazy(() => import('./pages/SalesOrders'));
const Settings = lazy(() => import('./pages/Settings'));
const StaffAccess = lazy(() => import('./pages/StaffAccess'));

function NavIcon({ name }: { name: string }) {
  const props = { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.85, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true as const };
  switch (name) {
    case 'home':
      return <svg {...props}><path d="M3 10.5 12 3l9 7.5" /><path d="M5 9.5V20h14V9.5" /></svg>;
    case 'leads':
      return <svg {...props}><circle cx="12" cy="8" r="3.5" /><path d="M5 20c0-3.5 3.1-6 7-6s7 2.5 7 6" /></svg>;
    case 'plus':
      return <svg {...props}><path d="M12 5v14M5 12h14" /></svg>;
    case 'quotes':
      return <svg {...props}><path d="M6 3h9l4 4v14H6z" /><path d="M14 3v5h5" /><path d="M9 13h6M9 17h4" /></svg>;
    case 'payments':
      return <svg {...props}><rect x="3" y="6" width="18" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /></svg>;
    case 'dispatch':
      return <svg {...props}><path d="M3 6h11v10H3zM14 10h4l3 3v3h-7z" /><circle cx="7.5" cy="17.5" r="1.8" /><circle cx="17.5" cy="17.5" r="1.8" /></svg>;
    case 'inventory':
      return <svg {...props}><path d="M12 3 4 7.5v9L12 21l8-4.5v-9z" /><path d="M12 12 4 7.5M12 12l8-4.5M12 12v9" /></svg>;
    case 'complaints':
      return <svg {...props}><path d="M5 3v18" /><path d="M5 4h11l-2 4 2 4H5" /></svg>;
    case 'hrms':
      return <svg {...props}><circle cx="9" cy="8" r="3" /><path d="M3 19c0-3 2.7-5 6-5s6 2 6 5" /><path d="M16 11a2.5 2.5 0 1 0 0-5M17.5 14c2 .4 3.5 1.9 3.5 4" /></svg>;
    case 'reports':
      return <svg {...props}><path d="M4 20h16" /><path d="M7 16v-5M12 16V7M17 16v-3" /></svg>;
    case 'lists':
      return <svg {...props}><path d="M4 7h16M4 12h16M4 17h10" /></svg>;
    case 'team':
      return <svg {...props}><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>;
    case 'activity':
      return <svg {...props}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5v5l3.5 2" /></svg>;
    case 'settings':
      return <svg {...props}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1-2 2-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21h-2.8v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1-2-2 .1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3v-2.8h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1 2-2 .1.1a1.6 1.6 0 0 0 1.8.3 1.6 1.6 0 0 0 1-1.5V3h2.8v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1 2 2-.1.1a1.6 1.6 0 0 0-.3 1.8 1.6 1.6 0 0 0 1.5 1H21v2.8h-.1a1.6 1.6 0 0 0-1.5 1z" /></svg>;
    case 'logout':
      return <svg {...props}><path d="M10 17l5-5-5-5" /><path d="M15 12H3" /><path d="M15 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" /></svg>;
    case 'collapse':
      return <svg {...props}><path d="M15 6l-6 6 6 6" /></svg>;
    case 'expand':
      return <svg {...props}><path d="M9 6l6 6-6 6" /></svg>;
    case 'bell':
      return <svg {...props}><path d="M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8" /><path d="M13.7 20a2 2 0 0 1-3.4 0" /></svg>;
    case 'search':
      return <svg {...props} width={14} height={14}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>;
    case 'menu':
      return <svg {...props}><path d="M4 7h16M4 12h16M4 17h16" /></svg>;
    default:
      return null;
  }
}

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
  const { lang, setLang, t, languages } = useI18n();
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
    customers,
    salesOrders,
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
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [openGroups, setOpenGroups] = useState<{ sales: boolean; ops: boolean; admin: boolean }>({
    sales: true,
    ops: true,
    admin: true,
  });
  const [notifFilter, setNotifFilter] = useState<'all' | WorkspaceNotification['category']>('all');
  const [clockTick, setClockTick] = useState(() => new Date().toISOString());
  const notifWrapRef = useRef<HTMLDivElement>(null);
  const quickAddRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const toggleGroup = (key: 'sales' | 'ops' | 'admin') =>
    setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }));

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
        const editable = (e.target as HTMLElement | null)?.isContentEditable;
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || editable) return;
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'Escape' && document.activeElement === searchInputRef.current) {
        setGlobalQuery('');
        searchInputRef.current?.blur();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setClockTick(new Date().toISOString()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!showNotifs && !showQuickAdd && !showUserMenu) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (showNotifs && notifWrapRef.current && !notifWrapRef.current.contains(target)) {
        setShowNotifs(false);
      }
      if (showQuickAdd && quickAddRef.current && !quickAddRef.current.contains(target)) {
        setShowQuickAdd(false);
      }
      if (showUserMenu && userMenuRef.current && !userMenuRef.current.contains(target)) {
        setShowUserMenu(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [showNotifs, showQuickAdd, showUserMenu]);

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
  const pth = location.pathname;
  const salesGroupActive =
    pth.startsWith('/customers') ||
    pth.startsWith('/leads') ||
    pth === '/new' ||
    pth.startsWith('/quotes') ||
    pth.startsWith('/orders');
  const opsGroupActive =
    pth.startsWith('/payments') ||
    pth.startsWith('/dispatch') ||
    pth.startsWith('/inventory') ||
    pth.startsWith('/complaints');
  const adminGroupActive =
    pth.startsWith('/hrms') ||
    pth.startsWith('/reports') ||
    pth.startsWith('/price-lists') ||
    pth.startsWith('/team') ||
    pth.startsWith('/activity-log') ||
    pth.startsWith('/settings');
  const quickCreateItems = [
    { label: 'New Quotation', to: '/new', desc: 'Create a customer quote' },
    { label: 'New Lead', to: '/leads?new=1', desc: 'Add an inquiry or visit' },
    { label: 'Record Payment', to: '/payments', desc: 'Log advance or balance' },
    { label: 'New Dispatch', to: '/dispatch', desc: 'Generate challan & E-Way' },
    { label: 'Add Inventory Item', to: '/inventory', desc: 'Track stock & reorder' },
    { label: 'Log Complaint', to: '/complaints', desc: 'Open a service ticket' },
  ].filter((item) => canAccessRoute(userRoleKey, item.to));

  return (
    <div className="zb-shell">
      <header className="zb-topbar">
        <div className="zb-topbar-left">
          <button
            type="button"
            className="mob-menu-btn zb-icon-btn"
            onClick={() => setMobileOpen((o) => !o)}
            aria-label="Open menu"
          >
            <NavIcon name="menu" />
          </button>
          <NavLink to="/home" className="zb-brand" onClick={closeMobile}>
            <span className="zb-logo-mark">P</span>
            <span className="zb-brand-name">Panel Builder</span>
          </NavLink>
        </div>

        <div className="global-search zb-search">
          <span className="zb-search-icon" aria-hidden="true"><NavIcon name="search" /></span>
          <input
            ref={searchInputRef}
            value={globalQuery}
            onChange={(e) => setGlobalQuery(e.target.value)}
            placeholder="Search leads, quotes, mobile, city ( / )"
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

        <div className="topbar-right zb-topbar-right">
          <span className="zb-plan-text">{profile.planName || 'Pro plan'}</span>
          <span className="zb-org-text">{companyName || profile.name || 'Workspace'}</span>

          <label className="zb-lang-picker" htmlFor="header-language-select" title={t('footer.language')}>
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10" />
              <path d="M2 12h20" />
              <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
            </svg>
            <select
              id="header-language-select"
              value={lang}
              aria-label={t('footer.language')}
              onChange={(e) => setLang(e.target.value as AppLanguage)}
            >
              {languages.map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {opt.code === 'en' ? opt.nativeName : `${opt.nativeName} (${opt.englishName})`}
                </option>
              ))}
            </select>
          </label>

          {quickCreateItems.length > 0 && (
            <div className="zb-pop-wrap" ref={quickAddRef}>
              <button
                type="button"
                className="zb-quick-add"
                aria-label="Quick create"
                title="Quick create"
                onClick={() => {
                  setShowQuickAdd((s) => !s);
                  setShowNotifs(false);
                  setShowUserMenu(false);
                }}
              >
                +
              </button>
              {showQuickAdd && (
                <div className="zb-menu-pop" role="menu" aria-label="Quick create menu">
                  <div className="zb-menu-head">Quick Create</div>
                  {quickCreateItems.map((item) => (
                    <button
                      key={item.to}
                      type="button"
                      className="zb-menu-item"
                      role="menuitem"
                      onClick={() => {
                        setShowQuickAdd(false);
                        nav(item.to);
                      }}
                    >
                      <strong>+ {item.label}</strong>
                      <small>{item.desc}</small>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="notif-wrap" ref={notifWrapRef}>
            <button
              type="button"
              className="notif-btn zb-icon-btn"
              onClick={() => {
                setShowNotifs((s) => !s);
                setShowQuickAdd(false);
                setShowUserMenu(false);
              }}
              aria-label={`Notifications (${unreadNotifications.length} unread)`}
              title="Notifications"
            >
              <NavIcon name="bell" />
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

          {admin && (
            <button
              type="button"
              className="zb-icon-btn zb-hide-mobile"
              title="Settings"
              aria-label="Settings"
              onClick={() => nav('/settings')}
            >
              <NavIcon name="settings" />
            </button>
          )}

          <div className="zb-pop-wrap" ref={userMenuRef}>
            <button
              type="button"
              className="zb-avatar-btn"
              aria-label="Account menu"
              onClick={() => {
                setShowUserMenu((s) => !s);
                setShowNotifs(false);
                setShowQuickAdd(false);
              }}
            >
              {initials}
            </button>
            {showUserMenu && (
              <div className="zb-menu-pop zb-user-pop" role="menu">
                <div className="zb-user-pop-head">
                  <strong>{userName}</strong>
                  <small>{userRole} · {companyName || profile.name || 'Workspace'}</small>
                  <small className="muted">{ready ? `${index.size.toLocaleString('en-IN')} price list items` : 'Loading…'}</small>
                </div>
                {admin && (
                  <button type="button" className="zb-menu-item" onClick={() => { setShowUserMenu(false); nav('/settings'); }}>
                    <strong>Settings</strong>
                    <small>Company profile &amp; GST</small>
                  </button>
                )}
                {admin && (
                  <button type="button" className="zb-menu-item" onClick={() => { setShowUserMenu(false); nav('/team'); }}>
                    <strong>Team Access</strong>
                    <small>Invite &amp; manage roles</small>
                  </button>
                )}
                <button
                  type="button"
                  className="zb-menu-item danger"
                  onClick={async () => {
                    setShowUserMenu(false);
                    await signOut();
                    nav('/login', { replace: true });
                  }}
                >
                  <strong>Sign out</strong>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="crm-shell zb-body-wrap">
        <div className={`sb-backdrop${mobileOpen ? ' open' : ''}`} onClick={closeMobile} />

        <aside className={`sidebar zb-sidebar${collapsed ? ' collapsed' : ''}${mobileOpen ? ' mobile-open' : ''}`}>
          <nav className="sb-nav" aria-label="Main navigation">
            <NavLink to="/home" className={navLinkClass} onClick={closeMobile} title={t('nav.home')}>
              <span className="sb-icon"><NavIcon name="home" /></span>
              <span className="sb-label">{t('nav.home')}</span>
            </NavLink>
            <NavLink to="/dashboard" className={navLinkClass} onClick={closeMobile} title={t('nav.dashboard')}>
              <span className="sb-icon"><NavIcon name="reports" /></span>
              <span className="sb-label">{t('nav.dashboard')}</span>
            </NavLink>
            <NavLink to="/recent-updates" className={navLinkClass} onClick={closeMobile} title={t('nav.recentUpdates')}>
              <span className="sb-icon"><NavIcon name="activity" /></span>
              <span className="sb-label">{t('nav.recentUpdates')}</span>
            </NavLink>

            {(can('/customers') || can('/leads') || can('/new') || can('/quotes') || can('/orders')) && (
              <div className={`zb-nav-group${salesGroupActive ? ' has-active' : ''}`}>
                <button
                  type="button"
                  className="zb-group-toggle"
                  aria-expanded={collapsed || openGroups.sales}
                  onClick={() => toggleGroup('sales')}
                >
                  <span className="sb-chevron" aria-hidden="true">{openGroups.sales ? '▾' : '▸'}</span>
                  <span className="sb-label">{t('nav.sales')}</span>
                </button>
                {(collapsed || openGroups.sales) && (
                  <div className="zb-group-items">
                    {can('/customers') && (
                      <NavLink to="/customers" className={navLinkClass} onClick={closeMobile} title={t('nav.customers')}>
                        <span className="sb-icon"><NavIcon name="hrms" /></span>
                        <span className="sb-label">{t('nav.customers')}</span>
                        {customers.length > 0 && <span className="sb-badge">{customers.length}</span>}
                      </NavLink>
                    )}
                    {can('/leads') && (
                      <div className="zb-link-row">
                        <NavLink to="/leads" className={navLinkClass} onClick={closeMobile} title={t('nav.leads')}>
                          <span className="sb-icon"><NavIcon name="leads" /></span>
                          <span className="sb-label">{t('nav.leads')}</span>
                          {leads.length > 0 && <span className="sb-badge">{leads.length}</span>}
                        </NavLink>
                        {!collapsed && (
                          <button type="button" className="zb-row-plus" title="New Lead" aria-label="New Lead" onClick={() => { closeMobile(); nav('/leads?new=1'); }}>+</button>
                        )}
                      </div>
                    )}
                    {can('/quotes') && (
                      <div className="zb-link-row">
                        <NavLink
                          to="/quotes"
                          className={({ isActive }) => `sb-link${isActive || pth === '/new' ? ' active' : ''}`}
                          onClick={closeMobile}
                          title={t('nav.quotations')}
                        >
                          <span className="sb-icon"><NavIcon name="quotes" /></span>
                          <span className="sb-label">{t('nav.quotations')}</span>
                          {quotes.length > 0 && <span className="sb-badge">{quotes.length}</span>}
                        </NavLink>
                        {!collapsed && can('/new') && (
                          <button type="button" className="zb-row-plus" title="New Quote" aria-label="New Quote" onClick={() => { closeMobile(); nav('/new'); }}>+</button>
                        )}
                      </div>
                    )}
                    {can('/orders') && (
                      <NavLink to="/orders" className={navLinkClass} onClick={closeMobile} title={t('nav.salesOrders')}>
                        <span className="sb-icon"><NavIcon name="lists" /></span>
                        <span className="sb-label">{t('nav.salesOrders')}</span>
                        {salesOrders.length > 0 && <span className="sb-badge">{salesOrders.length}</span>}
                      </NavLink>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className={`zb-nav-group${opsGroupActive ? ' has-active' : ''}`}>
              <button
                type="button"
                className="zb-group-toggle"
                aria-expanded={collapsed || openGroups.ops}
                onClick={() => toggleGroup('ops')}
              >
                <span className="sb-chevron" aria-hidden="true">{openGroups.ops ? '▾' : '▸'}</span>
                <span className="sb-label">{t('nav.operations')}</span>
              </button>
              {(collapsed || openGroups.ops) && (
                <div className="zb-group-items">
                  {can('/payments') && (
                    <NavLink to="/payments" className={navLinkClass} onClick={closeMobile} title={t('nav.payments')}>
                      <span className="sb-icon"><NavIcon name="payments" /></span>
                      <span className="sb-label">{t('nav.payments')}</span>
                    </NavLink>
                  )}
                  {can('/dispatch') && (
                    <NavLink to="/dispatch" className={navLinkClass} onClick={closeMobile} title={t('nav.dispatch')}>
                      <span className="sb-icon"><NavIcon name="dispatch" /></span>
                      <span className="sb-label">{t('nav.dispatch')}</span>
                      {dispatches.length > 0 && <span className="sb-badge">{dispatches.length}</span>}
                    </NavLink>
                  )}
                  {can('/inventory') && (
                    <NavLink to="/inventory" className={navLinkClass} onClick={closeMobile} title={t('nav.inventory')}>
                      <span className="sb-icon"><NavIcon name="inventory" /></span>
                      <span className="sb-label">{t('nav.inventory')}</span>
                    </NavLink>
                  )}
                  {can('/complaints') && (
                    <NavLink to="/complaints" className={navLinkClass} onClick={closeMobile} title={t('nav.complaints')}>
                      <span className="sb-icon"><NavIcon name="complaints" /></span>
                      <span className="sb-label">{t('nav.complaints')}</span>
                      {openComplaintsCount > 0 && <span className="sb-badge">{openComplaintsCount}</span>}
                    </NavLink>
                  )}
                </div>
              )}
            </div>

            {admin && (
              <div className={`zb-nav-group${adminGroupActive ? ' has-active' : ''}`}>
                <button
                  type="button"
                  className="zb-group-toggle"
                  aria-expanded={collapsed || openGroups.admin}
                  onClick={() => toggleGroup('admin')}
                >
                  <span className="sb-chevron" aria-hidden="true">{openGroups.admin ? '▾' : '▸'}</span>
                  <span className="sb-label">{t('nav.admin')}</span>
                </button>
                {(collapsed || openGroups.admin) && (
                  <div className="zb-group-items">
                    <NavLink to="/hrms" className={navLinkClass} onClick={closeMobile} title={t('nav.hrms')}>
                      <span className="sb-icon"><NavIcon name="hrms" /></span>
                      <span className="sb-label">{t('nav.hrms')}</span>
                    </NavLink>
                    <NavLink to="/reports" className={navLinkClass} onClick={closeMobile} title={t('nav.reports')}>
                      <span className="sb-icon"><NavIcon name="reports" /></span>
                      <span className="sb-label">{t('nav.reports')}</span>
                    </NavLink>
                    <NavLink to="/price-lists" className={navLinkClass} onClick={closeMobile} title={t('nav.priceLists')}>
                      <span className="sb-icon"><NavIcon name="lists" /></span>
                      <span className="sb-label">{t('nav.priceLists')}</span>
                    </NavLink>
                    <NavLink to="/team" className={navLinkClass} onClick={closeMobile} title={t('nav.teamAccess')}>
                      <span className="sb-icon"><NavIcon name="team" /></span>
                      <span className="sb-label">{t('nav.teamAccess')}</span>
                    </NavLink>
                    <NavLink to="/activity-log" className={navLinkClass} onClick={closeMobile} title={t('nav.activityLog')}>
                      <span className="sb-icon"><NavIcon name="activity" /></span>
                      <span className="sb-label">{t('nav.activityLog')}</span>
                    </NavLink>
                    <NavLink to="/settings" className={navLinkClass} onClick={closeMobile} title={t('nav.settings')}>
                      <span className="sb-icon"><NavIcon name="settings" /></span>
                      <span className="sb-label">{t('nav.settings')}</span>
                    </NavLink>
                  </div>
                )}
              </div>
            )}
          </nav>

          <div className="sb-footer" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <button
              type="button"
              className="sb-collapse-btn"
              onClick={async () => {
                await signOut();
                nav('/login', { replace: true });
              }}
              aria-label={t('nav.signOut')}
            >
              <span className="sb-icon"><NavIcon name="logout" /></span>
              <span className="sb-label">{t('nav.signOut')}</span>
            </button>
            <button
              type="button"
              className="sb-collapse-btn"
              onClick={() => setCollapsed((c) => !c)}
              aria-label={collapsed ? t('nav.expand') : t('nav.collapse')}
            >
              <span className="sb-icon"><NavIcon name={collapsed ? 'expand' : 'collapse'} /></span>
              <span className="sb-label">{collapsed ? t('nav.expand') : t('nav.collapse')}</span>
            </button>
          </div>
        </aside>

        <div className="crm-body">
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
                  <Route path="/" element={<Navigate to="/home" replace />} />
                  <Route path="/home" element={<Dashboard section="getting-started" />} />
                  <Route path="/dashboard" element={<Dashboard section="dashboard" />} />
                  <Route path="/recent-updates" element={<Dashboard section="updates" />} />
                  <Route path="/customers" element={<Customers />} />
                  <Route path="/leads" element={<Leads />} />
                  <Route path="/new" element={<QuoteEditor key="new" />} />
                  <Route path="/quotes/:id" element={<QuoteEditor />} />
                  <Route path="/quotes" element={<Quotes />} />
                  <Route path="/orders" element={<SalesOrders />} />
                  <Route path="/orders/:id" element={<SalesOrderDetail />} />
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
                  <Route path="*" element={<Navigate to="/home" replace />} />
                </Routes>
              </Suspense>
            </PageErrorBoundary>
          )}
        </main>
        </div>
      </div>
    </div>
  );
}
