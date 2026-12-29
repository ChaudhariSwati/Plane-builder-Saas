import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useApp } from '../AppContext';
import {
  AnimatedNumber,
  CashflowPipelineChart,
} from '../components/DashboardCharts';
import { inr, showDate, todayISO } from '../lib/format';
import { computeDailyAttendanceStats } from '../lib/hrms';
import {
  availableStock,
  buildDashboardAnalytics,
  buildDashboardData,
  getCompanySetupStatus,
  getQuotePaymentDueDate,
  markFollowUpDone,
  quoteOverdueDays,
} from '../lib/operations';
import { useOptionalAuth } from '../AuthContext';

type DashTab = 'dashboard' | 'getting-started' | 'updates';

export default function Dashboard() {
  const auth = useOptionalAuth();
  const {
    profile,
    index,
    leads,
    quotes,
    payments,
    inventory,
    complaints,
    employees,
    attendance,
    leaveRequests,
    holidays,
    upsertLead,
    toast,
  } = useApp();
  const nav = useNavigate();
  const [today, setToday] = useState(() => todayISO());
  const [activeTab, setActiveTab] = useState<DashTab>('dashboard');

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
  const companyTitle = auth?.company?.name || profile.name || 'Panel Builder Workspace';

  const { dueFollowUps, pendingPayments, totalPendingAmount, lowStock, openComplaints } = useMemo(
    () => buildDashboardData({ leads, quotes, payments, inventory, complaints }, today),
    [leads, quotes, payments, inventory, complaints, today],
  );

  const analytics = useMemo(
    () => buildDashboardAnalytics({ leads, quotes, payments, inventory, complaints }, today),
    [leads, quotes, payments, inventory, complaints, today],
  );

  const attStats = useMemo(
    () => computeDailyAttendanceStats(employees, today, attendance, leaveRequests, holidays),
    [employees, today, attendance, leaveRequests, holidays],
  );
  const setupStatus = useMemo(() => getCompanySetupStatus(profile), [profile]);
  const isAdmin = auth?.role === 'admin' || !auth?.role;

  // Split receivables into Current vs Overdue matching Zoho Books summary bar
  const receivablesSplit = useMemo(() => {
    let current = 0;
    let overdue = 0;
    for (const { quote, summary } of pendingPayments) {
      const days = quoteOverdueDays(quote, summary.balanceDue, today);
      if (days > 0) overdue += summary.balanceDue;
      else current += summary.balanceDue;
    }
    const total = current + overdue;
    return { current, overdue, total };
  }, [pendingPayments, today]);

  const totalQuotedExposed = analytics.receivables.collected + analytics.receivables.pending;
  const collectedPct =
    totalQuotedExposed > 0 ? Math.round((analytics.receivables.collected / totalQuotedExposed) * 100) : 0;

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

  const overdueBarPct =
    receivablesSplit.total > 0 ? Math.min(100, (receivablesSplit.overdue / receivablesSplit.total) * 100) : 0;
  const currentBarPct =
    receivablesSplit.total > 0 ? Math.max(0, 100 - overdueBarPct) : 0;

  return (
    <div className="dash-anim zb-dashboard">
      {/* Zoho Books style greeting banner & underline tabs */}
      <div className="zb-hero">
        <div className="zb-hero-top">
          <div className="zb-hero-id">
            <div className="zb-hero-icon" aria-hidden="true">⌂</div>
            <div>
              <h1>Hello, {greetingName}</h1>
              <p className="muted small" style={{ margin: '2px 0 0' }}>{companyTitle}</p>
            </div>
          </div>
          <div className="zb-hero-right">
            <div className="small muted zb-hero-stat">
              {index.size.toLocaleString('en-IN')} price list items · {showDate(today)}
            </div>
            <div className="actions" style={{ marginTop: 0 }}>
              <Link className="btn primary small" to="/leads?new=1">+ New Lead</Link>
              <Link className="btn small" to="/new">+ New Quote</Link>
            </div>
          </div>
        </div>

        <div className="zb-hero-tabs" role="tablist" aria-label="Dashboard sections">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'dashboard'}
            className={`zb-tab${activeTab === 'dashboard' ? ' active' : ''}`}
            onClick={() => setActiveTab('dashboard')}
          >
            Dashboard
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'getting-started'}
            className={`zb-tab${activeTab === 'getting-started' ? ' active' : ''}`}
            onClick={() => setActiveTab('getting-started')}
          >
            Getting Started
            {!setupStatus.complete && <span className="zb-tab-dot" aria-label="Incomplete setup" />}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'updates'}
            className={`zb-tab${activeTab === 'updates' ? ' active' : ''}`}
            onClick={() => setActiveTab('updates')}
          >
            Recent Updates
          </button>
        </div>
      </div>

      {activeTab === 'getting-started' ? (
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
      ) : activeTab === 'updates' ? (
        <div className="zb-content-pad">
          <section className="zb-card">
            <div className="zb-card-head">
              <h2 className="zb-dashed-title">Recent Updates</h2>
              <span className="small muted">{recentUpdates.length} latest records</span>
            </div>
            {recentUpdates.length === 0 ? (
              <div className="empty">No recent workspace activity yet.</div>
            ) : (
              <ul className="dash-list" style={{ maxHeight: 520 }}>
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
      ) : (
        <div className="zb-content-pad">
          {!setupStatus.complete && (
            <section className="zb-setup-banner">
              <div className="zb-setup-banner-main">
                <div className="zb-setup-badge" aria-hidden="true">!</div>
                <div>
                  <strong>Complete your company profile</strong>
                  <div className="small muted">
                    PDF, Excel, and WhatsApp exports are locked until Company Name, valid GSTIN, and Bank Details are set.
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                    {setupStatus.items.map((item) => (
                      <span key={item.key} className={`badge ${item.done ? 'green' : 'amber'}`}>
                        {item.done ? '✓' : '○'} {item.label}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
              <div className="actions" style={{ marginTop: 0 }}>
                {isAdmin ? (
                  <Link className="btn primary small" to="/settings">Complete in Settings</Link>
                ) : (
                  <span className="badge amber">Ask an Admin to complete Settings</span>
                )}
              </div>
            </section>
          )}

          {/* Top 2 Zoho Books Summary Cards */}
          <div className="zb-summary-pair">
            <section className="zb-card">
              <div className="zb-card-head">
                <h2 className="zb-dashed-title">Total Receivables</h2>
                <Link className="zb-new-link" to="/payments">⊕ New</Link>
              </div>
              <div className="small muted">Total Unpaid Quotes ({pendingPayments.length})</div>
              <div className="zb-big-amount">
                <AnimatedNumber value={totalPendingAmount} formatter={inr} />
              </div>
              <div className="zb-progress-track" aria-hidden="true">
                {receivablesSplit.total > 0 && (
                  <>
                    <div className="zb-progress-seg blue" style={{ width: `${currentBarPct}%` }} />
                    <div className="zb-progress-seg orange" style={{ width: `${overdueBarPct}%` }} />
                  </>
                )}
              </div>
              <div className="zb-split-footer">
                <Link to="/payments" className="zb-split-stat">
                  <span className="zb-sq blue" />
                  <span className="muted">Current :</span>
                  <strong>{inr(receivablesSplit.current)}</strong>
                </Link>
                <Link to="/payments" className="zb-split-stat">
                  <span className="zb-sq orange" />
                  <span className="muted">Overdue :</span>
                  <strong style={{ color: receivablesSplit.overdue > 0 ? '#c2410c' : undefined }}>
                    {inr(receivablesSplit.overdue)}
                  </strong>
                </Link>
              </div>
            </section>

            <section className="zb-card">
              <div className="zb-card-head">
                <h2 className="zb-dashed-title">Pipeline &amp; Operations</h2>
                <Link className="zb-new-link" to="/new">⊕ New</Link>
              </div>
              <div className="small muted">Total Quoted Value ({collectedPct}% collected)</div>
              <div className="zb-big-amount">
                <AnimatedNumber value={totalQuotedExposed} formatter={inr} />
              </div>
              <div className="zb-progress-track" aria-hidden="true">
                {totalQuotedExposed > 0 && (
                  <>
                    <div className="zb-progress-seg green" style={{ width: `${collectedPct}%` }} />
                    <div className="zb-progress-seg blue" style={{ width: `${Math.max(0, 100 - collectedPct)}%` }} />
                  </>
                )}
              </div>
              <div className="zb-split-footer">
                <Link to="/leads" className="zb-split-stat">
                  <span className="zb-sq red" />
                  <span className="muted">Follow-Ups :</span>
                  <strong>{dueFollowUps.length}</strong>
                </Link>
                <Link to="/inventory" className="zb-split-stat">
                  <span className="zb-sq orange" />
                  <span className="muted">Low Stock :</span>
                  <strong>{lowStock.length}</strong>
                </Link>
                <Link to="/complaints" className="zb-split-stat">
                  <span className="zb-sq purple" />
                  <span className="muted">Tickets :</span>
                  <strong>{openComplaints.length}</strong>
                </Link>
                <Link to="/hrms" className="zb-split-stat">
                  <span className="zb-sq green" />
                  <span className="muted">Team :</span>
                  <strong>{attStats.present + attStats.onSite + attStats.halfDay}/{attStats.totalActive}</strong>
                </Link>
              </div>
            </section>
          </div>

          {/* Full-width Zoho Books Cash Flow & Quotes Card */}
          <CashflowPipelineChart analytics={analytics} />

          {/* 2x2 Operational Cards */}
          <div className="dash-grid">
            <section className="dash-card">
              <div className="dash-card-head">
                <h2 className="zb-dashed-title">Due Follow-Ups</h2>
                <Link className="btn small" to="/leads">View all</Link>
              </div>
              {dueFollowUps.length === 0 ? (
                <div className="empty">No follow-ups due today or overdue.</div>
              ) : (
                <ul className="dash-list">
                  {dueFollowUps.map(({ lead, urgency }, idx) => (
                    <li
                      key={lead.id}
                      className="dash-row clickable"
                      style={{ animationDelay: `${idx * 45}ms` }}
                      onClick={() => nav(`/leads?id=${lead.id}`)}
                    >
                      <div className="dash-row-main">
                        <div className="dash-row-title">{lead.customerName}</div>
                        <div className="dash-row-meta">
                          <span className={`dash-dot ${urgency === 'overdue' ? 'red pulse' : 'blue'}`} />
                          <span>
                            {[lead.city, empName(lead.assignedEmployeeId), showDate(lead.nextFollowUpDate)]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </div>
                      </div>
                      <div className={`dash-row-right ${urgency === 'overdue' ? 'danger' : ''}`}>
                        <span>{urgency === 'overdue' ? 'Overdue' : 'Today'}</span>
                        <button
                          type="button"
                          className="btn small"
                          title="Mark follow-up done"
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

            <section className="dash-card">
              <div className="dash-card-head">
                <h2 className="zb-dashed-title">Pending Payments</h2>
                <Link className="btn small" to="/payments">Record payment</Link>
              </div>
              {pendingPayments.length === 0 ? (
                <div className="empty">All quotations are settled.</div>
              ) : (
                <ul className="dash-list">
                  {pendingPayments.map(({ quote, summary }, idx) => {
                    const paidPct =
                      summary.orderTotal > 0
                        ? Math.round((summary.totalPaid / summary.orderTotal) * 100)
                        : 0;
                    const dueDate = getQuotePaymentDueDate(quote);
                    const overdue = quoteOverdueDays(quote, summary.balanceDue, today);
                    return (
                      <li
                        key={quote.id}
                        className="dash-row clickable"
                        style={{ animationDelay: `${idx * 45}ms` }}
                        onClick={() => nav(`/payments?quoteId=${quote.id}`)}
                      >
                        <div className="dash-row-main">
                          <div className="dash-row-title">{quote.number || 'Draft'}</div>
                          <div className="dash-row-meta">
                            <span className={`dash-dot ${overdue > 0 ? 'red' : 'blue'}`} />
                            <span>
                              {quote.party.name || 'Unnamed party'} · {paidPct}% paid
                              {overdue > 0 ? ` · ${overdue}d overdue` : ` · Due ${showDate(dueDate)}`}
                            </span>
                          </div>
                        </div>
                        <div className="dash-row-right primary" style={{ flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
                          <span>{inr(summary.balanceDue)}</span>
                          <div className="row-meter" title={`${paidPct}% collected`}>
                            <div className={`meter-fill ${overdue > 0 ? 'amber' : 'blue'}`} style={{ width: `${Math.max(4, paidPct)}%` }} />
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="dash-card">
              <div className="dash-card-head">
                <h2 className="zb-dashed-title">Low Stock</h2>
                <Link className="btn small" to="/inventory">Manage stock</Link>
              </div>
              {lowStock.length === 0 ? (
                <div className="empty">All inventory items are above reorder level.</div>
              ) : (
                <ul className="dash-list">
                  {lowStock.map((item, idx) => {
                    const avail = availableStock(item);
                    const dotClass = avail <= 0 ? 'red pulse' : avail < item.reorderLevel ? 'amber' : 'green';
                    const ratio =
                      item.reorderLevel > 0 ? Math.min(100, Math.round((avail / item.reorderLevel) * 100)) : 0;
                    const meterTone = avail <= 0 ? 'red' : avail < item.reorderLevel ? 'amber' : 'green';
                    return (
                      <li
                        key={item.id}
                        className="dash-row clickable"
                        style={{ animationDelay: `${idx * 45}ms` }}
                        onClick={() => nav('/inventory')}
                      >
                        <div className="dash-row-main">
                          <div className="dash-row-title">{item.name || item.cat}</div>
                          <div className="dash-row-meta">
                            <span className={`dash-dot ${dotClass}`} />
                            <span>{item.cat} · Reorder {item.reorderLevel}</span>
                          </div>
                        </div>
                        <div
                          className={`dash-row-right ${avail <= 0 ? 'danger' : ''}`}
                          style={{ flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}
                        >
                          <span>{avail} left</span>
                          <div className="row-meter">
                            <div className={`meter-fill ${meterTone}`} style={{ width: `${Math.max(avail > 0 ? 8 : 0, ratio)}%` }} />
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="dash-card">
              <div className="dash-card-head">
                <h2 className="zb-dashed-title">Open Complaints</h2>
                <Link className="btn small" to="/complaints">Manage tickets</Link>
              </div>
              {openComplaints.length === 0 ? (
                <div className="empty">No open complaints.</div>
              ) : (
                <ul className="dash-list">
                  {openComplaints.map((c, idx) => {
                    const urgent = c.priority === 'Critical' || c.priority === 'High';
                    const dotClass = urgent ? 'red pulse' : 'green';
                    return (
                      <li
                        key={c.id}
                        className="dash-row clickable"
                        style={{ animationDelay: `${idx * 45}ms` }}
                        onClick={() => nav('/complaints')}
                      >
                        <div className="dash-row-main">
                          <div className="dash-row-title">{c.category}</div>
                          <div className="dash-row-meta">
                            <span className={`dash-dot ${dotClass}`} />
                            <span>
                              {c.customerName} · {c.ticketNo}
                            </span>
                          </div>
                        </div>
                        <div className="dash-row-right">{c.status}</div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
