import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useApp } from '../AppContext';
import {
  AnimatedNumber,
  CollectionGauge,
  QuotedVsCollectedChart,
  type MonthlyQuotedCollectedPoint,
} from '../components/DashboardCharts';
import { inr, showDate, todayISO } from '../lib/format';
import {
  availableStock,
  buildDashboardData,
  getCompanySetupStatus,
  getLatestRevisionQuotes,
  markFollowUpDone,
} from '../lib/operations';
import { quoteTotals } from '../lib/pricing';
import { useOptionalAuth } from '../AuthContext';
import { useOptionalI18n } from '../I18nContext';

type DashTab = 'dashboard' | 'getting-started' | 'updates';

interface DashboardProps {
  section?: DashTab;
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function buildSixMonthTrend(
  today: string,
  quotes: ReturnType<typeof useApp>['quotes'],
  payments: ReturnType<typeof useApp>['payments'],
): MonthlyQuotedCollectedPoint[] {
  const [y, m] = today.slice(0, 7).split('-').map(Number);
  const buckets: MonthlyQuotedCollectedPoint[] = [];
  const byKey = new Map<string, MonthlyQuotedCollectedPoint>();

  for (let offset = 5; offset >= 0; offset -= 1) {
    const d = new Date(Date.UTC(y, (m - 1) - offset, 1));
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const pt: MonthlyQuotedCollectedPoint = {
      monthKey: key,
      label: MONTH_SHORT[d.getUTCMonth()],
      quoted: 0,
      collected: 0,
    };
    buckets.push(pt);
    byKey.set(key, pt);
  }

  for (const q of getLatestRevisionQuotes(quotes)) {
    const b = byKey.get(q.date.slice(0, 7));
    if (b) b.quoted += quoteTotals(q).grand;
  }
  for (const p of payments) {
    const b = byKey.get(p.date.slice(0, 7));
    if (b) b.collected += p.amount;
  }
  return buckets;
}

export default function Dashboard({ section = 'getting-started' }: DashboardProps) {
  const auth = useOptionalAuth();
  const i18n = useOptionalI18n();
  const tr = (key: Parameters<NonNullable<typeof i18n>['t']>[0], fallback: string) =>
    i18n ? i18n.t(key, fallback) : fallback;
  const {
    profile,
    index,
    leads,
    quotes,
    salesOrders,
    dispatches,
    payments,
    inventory,
    complaints,
    employees,
    upsertLead,
    toast,
  } = useApp();
  const nav = useNavigate();
  const [today, setToday] = useState(() => todayISO());
  const activeTab: DashTab = section;

  useEffect(() => {
    const refreshDate = () => {
      const next = todayISO();
      setToday((prev) => (prev === next ? prev : next));
    };
    const onVis = () => {
      if (document.visibilityState === 'visible') refreshDate();
    };
    window.addEventListener('focus', refreshDate);
    document.addEventListener('visibilitychange', onVis);
    const id = window.setInterval(refreshDate, 60_000);
    return () => {
      window.removeEventListener('focus', refreshDate);
      document.removeEventListener('visibilitychange', onVis);
      window.clearInterval(id);
    };
  }, []);

  const empName = (id?: string) => employees.find((e) => e.id === id)?.name || 'Unassigned';
  const greetingName = auth?.profile?.full_name || auth?.profile?.email || profile.name || 'User';
  const greetingInitials = greetingName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() ?? '')
    .join('') || 'PB';
  const companyTitle = auth?.company?.name || profile.name || 'Panel Builder Workspace';

  const { dueFollowUps, pendingPayments, totalPendingAmount, lowStock } = useMemo(
    () => buildDashboardData({ leads, quotes, payments, inventory, complaints }, today),
    [leads, quotes, payments, inventory, complaints, today],
  );

  const setupStatus = useMemo(() => getCompanySetupStatus(profile), [profile]);
  const isAdmin = auth?.role === 'admin' || !auth?.role;

  const latestQuotes = useMemo(() => getLatestRevisionQuotes(quotes), [quotes]);

  const openOrders = useMemo(
    () => salesOrders.filter((o) => o.status === 'Open' || o.status === 'In Progress'),
    [salesOrders],
  );
  const readyToDispatchCount = useMemo(
    () => dispatches.filter((d) => d.status === 'Ready' || d.status === 'Pending Packing').length,
    [dispatches],
  );

  const awaitingApproval = useMemo(() => {
    const list = latestQuotes.filter((q) => {
      const st = q.status ?? 'Draft';
      return st === 'Draft' || st === 'Sent' || st === 'Revised';
    });
    const total = list.reduce((sum, q) => sum + quoteTotals(q).grand, 0);
    return { count: list.length, total };
  }, [latestQuotes]);

  const monthlyTrend = useMemo(
    () => buildSixMonthTrend(today, quotes, payments),
    [today, quotes, payments],
  );

  const collectionThisMonth = useMemo(() => {
    const ym = today.slice(0, 7);
    const monthQuoted = latestQuotes
      .filter((q) => q.date.slice(0, 7) === ym && q.status !== 'Rejected')
      .reduce((s, q) => s + quoteTotals(q).grand, 0);
    const monthPaid = payments
      .filter((p) => p.date.slice(0, 7) === ym)
      .reduce((s, p) => s + p.amount, 0);
    if (monthQuoted > 0) {
      return { collected: monthPaid, target: monthQuoted, label: 'Collection this month' };
    }
    const totalQuoted = latestQuotes
      .filter((q) => q.status !== 'Rejected')
      .reduce((s, q) => s + quoteTotals(q).grand, 0);
    const totalPaid = payments.reduce((s, p) => s + p.amount, 0);
    return { collected: totalPaid, target: totalQuoted, label: 'Collection overall' };
  }, [latestQuotes, payments, today]);

  const recentUpdates = useMemo(() => {
    const items: Array<{ id: string; kind: string; title: string; meta: string; at: string; tone: string; to: string }> = [];
    for (const q of quotes.slice(0, 6)) {
      items.push({
        id: `q-${q.id}`,
        kind: 'Quote',
        title: `${q.number || 'Draft'} — ${q.party.name || 'Unnamed party'}`,
        meta: `Status: ${q.status || 'Draft'}${q.customerResponseStatus ? ` · Customer ${q.customerResponseStatus}` : ''}`,
        at: q.updatedAt || q.createdAt,
        tone: q.status === 'Approved' ? 'green' : q.status === 'Rejected' ? 'red' : 'blue',
        to: `/quotes/${q.id}`,
      });
    }
    for (const p of payments.slice(0, 5)) {
      items.push({
        id: `p-${p.id}`,
        kind: 'Payment',
        title: `${inr(p.amount)} received from ${p.customerName}`,
        meta: `${p.milestone} · ${p.mode}`,
        at: p.createdAt,
        tone: 'green',
        to: '/payments',
      });
    }
    for (const l of leads.slice(0, 5)) {
      items.push({
        id: `l-${l.id}`,
        kind: 'Lead',
        title: `${l.customerName} (${l.status})`,
        meta: [l.city, l.nextFollowUpDate ? `Follow-up ${showDate(l.nextFollowUpDate)}` : ''].filter(Boolean).join(' · '),
        at: l.updatedAt || l.createdAt,
        tone: 'blue',
        to: `/leads?id=${l.id}`,
      });
    }
    for (const c of complaints.slice(0, 4)) {
      items.push({
        id: `c-${c.id}`,
        kind: 'Ticket',
        title: `${c.ticketNo} — ${c.customerName}`,
        meta: `${c.category} · ${c.status}`,
        at: c.createdAt,
        tone: c.priority === 'Critical' || c.priority === 'High' ? 'red' : 'amber',
        to: '/complaints',
      });
    }
    return items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 14);
  }, [quotes, payments, leads, complaints]);

  async function quickMarkFollowUpDone(leadId: string) {
    const lead = leads.find((l) => l.id === leadId);
    if (!lead) return;
    const updated = markFollowUpDone(lead, 'Done', 'Marked done from Dashboard', '', lead.assignedEmployeeId);
    await upsertLead(updated);
    toast(`Follow-up completed for ${lead.customerName}`);
  }

  /* ---- Home (/home): Getting Started only ---- */
  if (activeTab === 'getting-started') {
    return (
      <div className="dash-anim zb-dashboard">
        <div className="zb-hero" style={{ paddingBottom: 18 }}>
          <div className="zb-hero-top">
            <div className="zb-hero-id">
              <div className="zb-hero-icon zb-hero-avatar" aria-hidden="true">{greetingInitials}</div>
              <div>
                <h1>{tr('home.hello', 'Hello')}, {greetingName}</h1>
                <p className="muted small" style={{ margin: '2px 0 0' }}>Getting Started · {companyTitle}</p>
              </div>
            </div>
            <div className="zb-hero-right">
              <div className="small muted zb-hero-stat">
                {index.size.toLocaleString('en-IN')} price list items · {showDate(today)}
              </div>
              <div className="actions" style={{ marginTop: 0 }}>
                <Link className="btn primary small" to="/new">+ New Quote</Link>
                <Link className="btn small" to="/leads?new=1">+ New Lead</Link>
              </div>
            </div>
          </div>
        </div>

        <div className="zb-content-pad">
          <section className="card">
            <div className="zb-card-head">
              <div>
                <h2 className="zb-dashed-title" style={{ margin: 0 }}>Company Setup Checklist</h2>
                <p className="small muted" style={{ margin: '4px 0 0' }}>
                  Complete these essentials to unlock PDF, Excel, and WhatsApp exports across the workspace.
                </p>
              </div>
              {isAdmin && <Link className="btn primary small" to="/settings">Open Settings</Link>}
            </div>
            <div className="zb-checklist">
              {setupStatus.items.map((item) => (
                <div key={item.key} className={`zb-check-item${item.done ? ' done' : ''}`}>
                  <span className={`badge ${item.done ? 'green' : 'amber'}`}>
                    {item.done ? '✓ Done' : 'Pending'}
                  </span>
                  <div className="strong small">{item.label}</div>
                  {item.error && <span className="small muted">{item.error}</span>}
                </div>
              ))}
            </div>
          </section>

          <div className="zb-summary-pair">
            <section className="zb-card">
              <div className="zb-card-head">
                <h2 className="zb-dashed-title">Quick Actions</h2>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <Link className="btn small primary" to="/new">Create First Quote</Link>
                <Link className="btn small" to="/leads?new=1">Add a Lead</Link>
                <Link className="btn small" to="/inventory">Manage Inventory</Link>
                {isAdmin && <Link className="btn small" to="/team">Invite Staff</Link>}
                {isAdmin && <Link className="btn small" to="/price-lists">Price Lists</Link>}
              </div>
            </section>
            <section className="zb-card">
              <div className="zb-card-head">
                <h2 className="zb-dashed-title">Workspace Health</h2>
              </div>
              <div className="zb-split-metrics">
                <div><span className="zb-sq blue" /> <span>Quotes</span> <strong>{quotes.length}</strong></div>
                <div><span className="zb-sq green" /> <span>Leads</span> <strong>{leads.length}</strong></div>
                <div><span className="zb-sq orange" /> <span>Inventory SKUs</span> <strong>{inventory.length}</strong></div>
                <div><span className="zb-sq purple" /> <span>Staff</span> <strong>{employees.filter((e) => e.active).length}</strong></div>
              </div>
            </section>
          </div>
        </div>
      </div>
    );
  }

  /* ---- Recent Updates (/recent-updates) ---- */
  if (activeTab === 'updates') {
    return (
      <div className="dash-anim zb-dashboard">
        <div className="zb-hero" style={{ paddingBottom: 18 }}>
          <div className="zb-hero-top">
            <div className="zb-hero-id">
              <div className="zb-hero-icon" aria-hidden="true">🕒</div>
              <div>
                <h1>Recent Updates</h1>
                <p className="muted small" style={{ margin: '2px 0 0' }}>{companyTitle} · Latest quotes, payments, leads and tickets</p>
              </div>
            </div>
          </div>
        </div>

        <div className="zb-content-pad">
          <section className="zb-card">
            <div className="zb-card-head">
              <h2 className="zb-dashed-title">Activity Feed</h2>
              <span className="small muted">{recentUpdates.length} latest records</span>
            </div>
            {recentUpdates.length === 0 ? (
              <div className="empty">No recent workspace activity yet.</div>
            ) : (
              <ul className="dash-list" style={{ maxHeight: 560 }}>
                {recentUpdates.map((item) => (
                  <li key={item.id} className="dash-row clickable" onClick={() => nav(item.to)}>
                    <div className="dash-row-main">
                      <div className="dash-row-title">
                        <span className={`badge ${item.tone}`} style={{ marginRight: 8 }}>{item.kind}</span>
                        {item.title}
                      </div>
                      <div className="dash-row-meta">
                        <span>{item.meta || 'Updated'}</span>
                      </div>
                    </div>
                    <div className="dash-row-right small muted">
                      {new Date(item.at).toLocaleDateString('en-IN')}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    );
  }

  /* ---- Dashboard (/dashboard): Navy + Royal Blue + Copper layout ---- */
  return (
    <div className="dash-anim pd-dashboard">
      <div className="pd-head">
        <div>
          <h1>{tr('dash.title', 'Dashboard')}</h1>
          <p className="muted">{tr('dash.subtitle', "Today's money, orders and follow-ups.")}</p>
        </div>
        <div className="actions" style={{ marginTop: 0 }}>
          <Link className="btn primary" to="/new">{tr('dash.newQuote', '+ New Quote')}</Link>
          <Link className="btn" to="/leads?new=1">{tr('dash.newLead', '+ New Lead')}</Link>
        </div>
      </div>

      {!setupStatus.complete && (
        <section className="zb-setup-banner" style={{ marginBottom: 18 }}>
          <div className="zb-setup-banner-main">
            <div className="zb-setup-badge" aria-hidden="true">!</div>
            <div>
              <strong>Complete your company profile</strong>
              <div className="small muted">
                PDF, Excel, and WhatsApp exports are locked until Company Name, valid GSTIN, and Bank Details are set.
              </div>
            </div>
          </div>
          {isAdmin ? (
            <Link className="btn primary small" to="/settings">Complete in Settings</Link>
          ) : (
            <span className="badge amber">Ask an Admin to complete Settings</span>
          )}
        </section>
      )}

      {/* Row 1: 4 KPI Cards (featured dark navy Pending Payments with copper bar) */}
      <div className="pd-kpi-row">
        <Link className="pd-kpi pd-kpi-featured" to="/payments">
          <div className="pd-kpi-label">Pending payments</div>
          <div className="pd-kpi-value">
            <AnimatedNumber value={totalPendingAmount} formatter={inr} />
          </div>
          <div className="pd-kpi-sub">
            Across {pendingPayments.length} quote{pendingPayments.length === 1 ? '' : 's'}
          </div>
        </Link>

        <Link className="pd-kpi" to="/orders">
          <div className="pd-kpi-label">Open sales orders</div>
          <div className="pd-kpi-value">
            <AnimatedNumber value={openOrders.length} />
          </div>
          <div className="pd-kpi-sub">{readyToDispatchCount} ready to dispatch</div>
        </Link>

        <Link className="pd-kpi" to="/quotes">
          <div className="pd-kpi-label">Quotes awaiting approval</div>
          <div className="pd-kpi-value">
            <AnimatedNumber value={awaitingApproval.count} />
          </div>
          <div className="pd-kpi-sub">Worth {inr(awaitingApproval.total)}</div>
        </Link>

        <Link className="pd-kpi" to="/inventory">
          <div className="pd-kpi-label">Low stock items</div>
          <div className="pd-kpi-value">
            <AnimatedNumber value={lowStock.length} />
          </div>
          <div className="pd-kpi-sub">
            {lowStock.length > 0 ? 'Reorder this week' : 'All stock healthy'}
          </div>
        </Link>
      </div>

      {/* Row 2: Quoted vs collected (6m) + Today's follow-ups */}
      <div className="pd-mid-grid">
        <section className="pd-card">
          <h2>Quoted vs collected</h2>
          <QuotedVsCollectedChart data={monthlyTrend} />
        </section>

        <section className="pd-card">
          <div className="pd-card-head">
            <h2>Today&apos;s follow-ups</h2>
            <Link className="small" to="/leads">View all</Link>
          </div>
          {dueFollowUps.length === 0 ? (
            <div className="empty">All caught up — no follow-ups due today.</div>
          ) : (
            <ul className="pd-list">
              {dueFollowUps.slice(0, 6).map(({ lead, urgency }) => (
                <li
                  key={lead.id}
                  className="pd-list-row"
                  onClick={() => nav(`/leads?id=${lead.id}`)}
                >
                  <div className="pd-list-main">
                    <div className="pd-list-title">{lead.customerName}</div>
                    <div className="pd-list-sub">
                      {[lead.city || 'No city', empName(lead.assignedEmployeeId)].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  <div className="pd-list-right">
                    <span className={`badge ${urgency === 'overdue' ? 'red' : 'blue'}`}>
                      {urgency === 'overdue' ? 'Overdue' : 'Today'}
                    </span>
                    <button
                      type="button"
                      className="btn small"
                      onClick={(e) => {
                        e.stopPropagation();
                        void quickMarkFollowUpDone(lead.id);
                      }}
                    >
                      Done
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Row 3: Orders in progress + Collection gauge + Stock alerts */}
      <div className="pd-bot-grid">
        <section className="pd-card">
          <div className="pd-card-head">
            <h2>Orders in progress</h2>
            <Link className="small" to="/orders">View all</Link>
          </div>
          {openOrders.length === 0 ? (
            <div className="empty">
              No open sales orders yet. Convert an approved quote to start tracking.
            </div>
          ) : (
            <ul className="pd-list">
              {openOrders.slice(0, 5).map((o) => {
                const firstItem = o.items.find((i) => i.kind !== 'section');
                return (
                  <li
                    key={o.id}
                    className="pd-list-row"
                    onClick={() => nav(`/orders/${o.id}`)}
                  >
                    <div className="pd-list-main">
                      <div className="pd-list-title">{firstItem?.desc || o.party.name || o.orderNumber}</div>
                      <div className="pd-list-sub">{o.party.name || 'Customer'} · {o.orderNumber}</div>
                    </div>
                    <span className={`badge ${o.status === 'In Progress' ? 'amber' : 'blue'}`}>
                      {o.status}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="pd-card pd-gauge-card">
          <h2>{collectionThisMonth.label}</h2>
          <CollectionGauge
            collected={collectionThisMonth.collected}
            target={collectionThisMonth.target}
          />
        </section>

        <section className="pd-card">
          <div className="pd-card-head">
            <h2>Stock alerts</h2>
            <Link className="small" to="/inventory">Manage</Link>
          </div>
          {lowStock.length === 0 ? (
            <div className="empty">All inventory items are above reorder level.</div>
          ) : (
            <ul className="pd-list">
              {lowStock.slice(0, 5).map((item) => {
                const avail = availableStock(item);
                const urgent = avail <= 0 || avail < Math.ceil(item.reorderLevel / 2);
                return (
                  <li
                    key={item.id}
                    className="pd-list-row"
                    onClick={() => nav('/inventory')}
                  >
                    <div className="pd-list-main">
                      <div className="pd-list-title">{item.name || item.cat}</div>
                      <div className="pd-list-sub">
                        {avail} {item.unit || 'left'} · reorder at {item.reorderLevel}
                      </div>
                    </div>
                    <span className={`badge ${urgent ? 'red' : 'amber'}`}>
                      {avail <= 0 ? 'Out' : urgent ? 'Low' : 'Soon'}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
