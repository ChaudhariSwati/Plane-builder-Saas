import { Component, Suspense, lazy, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useApp } from './AppContext';
import { todayISO } from './lib/format';
import {
  collectNotifications,
  filterUnreadNotifications,
  searchWorkspace,
  type WorkspaceNotification,
} from './lib/operations';

const Complaints = lazy(() => import('./pages/Complaints'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Dispatch = lazy(() => import('./pages/Dispatch'));
const Hrms = lazy(() => import('./pages/Hrms'));
const Inventory = lazy(() => import('./pages/Inventory'));
const Leads = lazy(() => import('./pages/Leads'));
const Payments = lazy(() => import('./pages/Payments'));
const PriceLists = lazy(() => import('./pages/PriceLists'));
const QuoteEditor = lazy(() => import('./pages/QuoteEditor'));
const Quotes = lazy(() => import('./pages/Quotes'));
const Reports = lazy(() => import('./pages/Reports'));
const Settings = lazy(() => import('./pages/Settings'));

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

export default function App() {
  const {
    ready,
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
    activeUserId,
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
    () => searchWorkspace(globalQuery, { leads, quotes, dispatches, complaints, employees }),
    [globalQuery, leads, quotes, dispatches, complaints, employees],
  );

  const notifications = useMemo(
    () =>
      collectNotifications(
        { leads, quotes, payments, inventory, complaints, employees, attendance, leaveRequests, holidays },
        today,
        clockTick,
      ),
    [leads, quotes, payments, inventory, complaints, employees, attendance, leaveRequests, holidays, today, clockTick],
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

  const activeUser = useMemo(
    () =>
      (activeUserId ? employees.find((e) => e.id === activeUserId) : undefined) ??
      employees.find((e) => e.active && e.role === 'Admin') ??
      employees.find((e) => e.active),
    [employees, activeUserId],
  );

  const userName = activeUser?.name || profile.name || 'Workspace Admin';
  const userRole = activeUser?.role || 'Admin';
  const initials = userName
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() ?? '')
    .join('') || 'PB';

  const openComplaintsCount = complaints.filter((c) => c.status !== 'Resolved' && c.status !== 'Closed').length;

  const navLinkClass = ({ isActive }: { isActive: boolean }) => `sb-link${isActive ? ' active' : ''}`;
  const closeMobile = () => setMobileOpen(false);

  return (
    <div className="crm-shell">
      <div className={`sb-backdrop${mobileOpen ? ' open' : ''}`} onClick={closeMobile} />

      <aside className={`sidebar${collapsed ? ' collapsed' : ''}${mobileOpen ? ' mobile-open' : ''}`}>
        <div className="sb-brand">
          <span className="logo-dot">P</span>
          <div className="sb-brand-text">
            <strong>Panel Builder</strong>
            <small>{profile.name || 'QuoteDesk SaaS'}</small>
          </div>
        </div>

        <nav className="sb-nav" aria-label="Main navigation">
          <NavLink to="/dashboard" className={navLinkClass} onClick={closeMobile} title="Dashboard">
            <span className="sb-icon">⌂</span>
            <span className="sb-label">Dashboard</span>
          </NavLink>

          <div className="sb-group-title">Sales &amp; Pre-Sales</div>
          <NavLink to="/leads" className={navLinkClass} onClick={closeMobile} title="Leads">
            <span className="sb-icon">◎</span>
            <span className="sb-label">Leads</span>
            {leads.length > 0 && <span className="sb-badge">{leads.length}</span>}
          </NavLink>
          <NavLink to="/new" className={navLinkClass} onClick={closeMobile} title="New Quote">
            <span className="sb-icon">＋</span>
            <span className="sb-label">New Quote</span>
          </NavLink>
          <NavLink to="/quotes" className={navLinkClass} onClick={closeMobile} title="Quotations">
            <span className="sb-icon">▤</span>
            <span className="sb-label">Quotations</span>
            {quotes.length > 0 && <span className="sb-badge">{quotes.length}</span>}
          </NavLink>

          <div className="sb-group-title">Projects &amp; Execution</div>
          <NavLink to="/payments" className={navLinkClass} onClick={closeMobile} title="Payments">
            <span className="sb-icon">₹</span>
            <span className="sb-label">Payments</span>
          </NavLink>
          <NavLink to="/dispatch" className={navLinkClass} onClick={closeMobile} title="Dispatch">
            <span className="sb-icon">⛟</span>
            <span className="sb-label">Dispatch</span>
            {dispatches.length > 0 && <span className="sb-badge">{dispatches.length}</span>}
          </NavLink>
          <NavLink to="/inventory" className={navLinkClass} onClick={closeMobile} title="Inventory">
            <span className="sb-icon">◫</span>
            <span className="sb-label">Inventory</span>
          </NavLink>
          <NavLink to="/complaints" className={navLinkClass} onClick={closeMobile} title="Complaints">
            <span className="sb-icon">⚑</span>
            <span className="sb-label">Complaints</span>
            {openComplaintsCount > 0 && <span className="sb-badge">{openComplaintsCount}</span>}
          </NavLink>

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
          <NavLink to="/settings" className={navLinkClass} onClick={closeMobile} title="Settings">
            <span className="sb-icon">⚙</span>
            <span className="sb-label">Settings</span>
          </NavLink>
        </nav>

        <div className="sb-footer">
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
                    {(
                      [
                        ['all', 'All'],
                        ['payment', 'Payments'],
                        ['inventory', 'Stock'],
                        ['followup', 'Follow-ups'],
                        ['complaint', 'SLA'],
                        ['attendance', 'HRMS'],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        className={`notif-tab${notifFilter === key ? ' active' : ''}`}
                        onClick={() => setNotifFilter(key)}
                      >
                        {label}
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
          {!ready ? (
            <div className="card center muted">Loading workspace &amp; price lists…</div>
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
