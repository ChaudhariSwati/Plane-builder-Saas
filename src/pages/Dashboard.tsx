import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useApp } from '../AppContext';
import {
  AnimatedNumber,
  CashflowPipelineChart,
  HealthDonutChart,
  KpiSparkline,
} from '../components/DashboardCharts';
import { inr, showDate, todayISO } from '../lib/format';
import { computeDailyAttendanceStats } from '../lib/hrms';
import {
  availableStock,
  buildDashboardAnalytics,
  buildDashboardData,
  getCompanySetupStatus,
  markFollowUpDone,
} from '../lib/operations';
import { useOptionalAuth } from '../AuthContext';

export default function Dashboard() {
  const auth = useOptionalAuth();
  const { profile, leads, quotes, payments, inventory, complaints, employees, attendance, leaveRequests, holidays, upsertLead, toast } = useApp();
  const nav = useNavigate();
  const [today, setToday] = useState(() => todayISO());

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

  const followUpSpark = useMemo(
    () => analytics.dailyTrend.map((d) => d.followUps),
    [analytics.dailyTrend],
  );
  const paymentSpark = useMemo(
    () => analytics.dailyTrend.map((d) => d.collected || d.quoted),
    [analytics.dailyTrend],
  );
  const stockSpark = useMemo(
    () => [analytics.stockHealth.healthy, analytics.stockHealth.low, analytics.stockHealth.outOfStock, lowStock.length],
    [analytics.stockHealth, lowStock.length],
  );
  const complaintSpark = useMemo(
    () => [
      analytics.complaintPriority.low,
      analytics.complaintPriority.medium,
      analytics.complaintPriority.high,
      analytics.complaintPriority.critical,
    ],
    [analytics.complaintPriority],
  );

  async function quickMarkFollowUpDone(leadId: string) {
    const lead = leads.find((l) => l.id === leadId);
    if (!lead) return;
    const updated = markFollowUpDone(lead, 'Done', 'Marked done from Dashboard', '', lead.assignedEmployeeId);
    await upsertLead(updated);
    toast(`Follow-up completed for ${lead.customerName}`);
  }

  return (
    <div className="dash-anim">
      <div className="page-head">
        <div>
          <h1>Operations Dashboard</h1>
          <p className="muted" style={{ margin: '4px 0 0' }}>
            Today&apos;s follow-ups, payments, stock and complaints · Live workspace
          </p>
        </div>
        <div className="actions" style={{ marginTop: 0 }}>
          <Link className="btn primary" to="/leads?new=1">+ New Lead</Link>
          <Link className="btn" to="/new">+ New Quote</Link>
        </div>
      </div>

      {!setupStatus.complete && (
        <section className="card" style={{ borderColor: '#fde68a', background: '#fffbeb', marginBottom: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <h2 style={{ margin: '0 0 4px' }}>Company Setup Checklist</h2>
              <p className="small muted" style={{ margin: 0 }}>
                PDF, Excel, and WhatsApp exports are locked until these company details are completed.
              </p>
            </div>
            {isAdmin ? (
              <Link className="btn small primary" to="/settings">Complete in Settings</Link>
            ) : (
              <span className="badge amber">Ask an Admin to complete Settings</span>
            )}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
            {setupStatus.items.map((item) => (
              <span key={item.key} className={`badge ${item.done ? 'green' : 'amber'}`}>
                {item.done ? '✓' : '○'} {item.label}
              </span>
            ))}
          </div>
        </section>
      )}

      <div className="kpi-grid">
        <Link className="kpi-card is-link" to="/leads">
          <small>Due Follow-Ups</small>
          <div className="kpi-val-row">
            <strong style={{ color: dueFollowUps.length ? 'var(--red)' : 'var(--green)' }}>
              <AnimatedNumber value={dueFollowUps.length} />
            </strong>
            <KpiSparkline values={followUpSpark} color={dueFollowUps.length ? '#dc2626' : '#047857'} />
          </div>
          <div className="kpi-sub">Overdue &amp; scheduled today</div>
        </Link>
        <Link className="kpi-card is-link" to="/payments">
          <small>Pending Payments</small>
          <div className="kpi-val-row">
            <strong style={{ color: 'var(--brand)' }}>
              <AnimatedNumber value={totalPendingAmount} formatter={inr} />
            </strong>
            <KpiSparkline values={paymentSpark} color="#1d4ed8" />
          </div>
          <div className="kpi-sub">
            {pendingPayments.length} open quote {pendingPayments.length === 1 ? 'balance' : 'balances'}
          </div>
        </Link>
        <Link className="kpi-card is-link" to="/inventory">
          <small>Low Stock Alerts</small>
          <div className="kpi-val-row">
            <strong style={{ color: lowStock.length ? '#b45309' : 'var(--green)' }}>
              <AnimatedNumber value={lowStock.length} />
            </strong>
            <KpiSparkline values={stockSpark} color={lowStock.length ? '#d97706' : '#047857'} />
          </div>
          <div className="kpi-sub">Items at or below reorder</div>
        </Link>
        <Link className="kpi-card is-link" to="/complaints">
          <small>Open Complaints</small>
          <div className="kpi-val-row">
            <strong style={{ color: openComplaints.length ? 'var(--red)' : 'var(--green)' }}>
              <AnimatedNumber value={openComplaints.length} />
            </strong>
            <KpiSparkline values={complaintSpark} color={openComplaints.length ? '#dc2626' : '#047857'} />
          </div>
          <div className="kpi-sub">Active service tickets</div>
        </Link>
        <Link className="kpi-card is-link" to="/hrms">
          <small>Team Attendance</small>
          <div className="kpi-val-row">
            <strong style={{ color: 'var(--brand)' }}>
              <AnimatedNumber value={attStats.present + attStats.onSite + attStats.halfDay} /> / {attStats.totalActive}
            </strong>
          </div>
          <div className="kpi-sub">
            {attStats.onSite} on site · {attStats.onLeave} on leave · {attStats.late} late
          </div>
        </Link>
      </div>

      <div className="dash-charts-grid">
        <CashflowPipelineChart analytics={analytics} />
        <HealthDonutChart analytics={analytics} />
      </div>

      <div className="dash-grid">
        <section className="dash-card">
          <div className="dash-card-head">
            <h2>Due Follow-Ups</h2>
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
                      <span
                        className={`dash-dot ${urgency === 'overdue' ? 'red pulse' : 'blue'}`}
                      />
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
            <h2>Pending Payments</h2>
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
                        <span className="dash-dot blue" />
                        <span>
                          {quote.party.name || 'Unnamed party'} · {paidPct}% paid
                        </span>
                      </div>
                    </div>
                    <div className="dash-row-right primary" style={{ flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
                      <span>{inr(summary.balanceDue)}</span>
                      <div className="row-meter" title={`${paidPct}% collected`}>
                        <div className="meter-fill blue" style={{ width: `${Math.max(4, paidPct)}%` }} />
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
            <h2>Low Stock</h2>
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
            <h2>Open Complaints</h2>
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
  );
}
