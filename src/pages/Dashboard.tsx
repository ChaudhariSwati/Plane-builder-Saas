import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../AppContext';
import { inr, showDate, todayISO } from '../lib/format';
import { availableStock, followUpUrgency, isLowStock, quotePaymentSummary } from '../lib/operations';

export default function Dashboard() {
  const { leads, quotes, payments, inventory, complaints, employees } = useApp();
  const today = todayISO();

  const empName = (id?: string) => employees.find((e) => e.id === id)?.name || 'Unassigned';

  const dueFollowUps = useMemo(
    () =>
      leads
        .map((lead) => ({ lead, urgency: followUpUrgency(lead, today) }))
        .filter((x) => x.urgency === 'overdue' || x.urgency === 'today')
        .sort((a, b) => a.lead.nextFollowUpDate.localeCompare(b.lead.nextFollowUpDate)),
    [leads, today],
  );

  const pendingPayments = useMemo(
    () =>
      quotes
        .map((quote) => ({ quote, summary: quotePaymentSummary(quote, payments) }))
        .filter((x) => x.summary.balanceDue > 0),
    [quotes, payments],
  );

  const lowStock = useMemo(() => inventory.filter(isLowStock), [inventory]);

  const openComplaints = useMemo(
    () => complaints.filter((c) => c.status !== 'Resolved' && c.status !== 'Closed'),
    [complaints],
  );

  const totalPendingAmt = pendingPayments.reduce((sum, x) => sum + x.summary.balanceDue, 0);

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="breadcrumb">Workspace &gt; Dashboard</div>
          <h1>Operations Dashboard</h1>
          <p className="muted">Today&apos;s due follow-ups, pending payments, low-stock alerts, and open complaints.</p>
        </div>
        <div className="actions" style={{ marginTop: 0 }}>
          <Link className="btn primary" to="/leads">+ New Lead</Link>
          <Link className="btn" to="/new">+ New Quote</Link>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <small>Due Follow-Ups</small>
          <strong style={{ color: dueFollowUps.length ? 'var(--red)' : 'var(--green)' }}>{dueFollowUps.length}</strong>
          <div className="kpi-sub">Overdue &amp; scheduled today</div>
        </div>
        <div className="kpi-card">
          <small>Pending Payments</small>
          <strong style={{ color: 'var(--brand)' }}>{inr(totalPendingAmt)}</strong>
          <div className="kpi-sub">{pendingPayments.length} open quote balances</div>
        </div>
        <div className="kpi-card">
          <small>Low Stock Alerts</small>
          <strong style={{ color: lowStock.length ? '#b45309' : 'var(--green)' }}>{lowStock.length}</strong>
          <div className="kpi-sub">Items at or below reorder</div>
        </div>
        <div className="kpi-card">
          <small>Open Complaints</small>
          <strong style={{ color: openComplaints.length ? 'var(--red)' : 'var(--green)' }}>{openComplaints.length}</strong>
          <div className="kpi-sub">Active service tickets</div>
        </div>
      </div>

      <div className="split-view">
        <section className="card">
          <div className="page-head" style={{ marginBottom: 10 }}>
            <h2 style={{ margin: 0 }}>Due Follow-Ups ({dueFollowUps.length})</h2>
            <Link className="btn small" to="/leads">View all</Link>
          </div>
          {dueFollowUps.length === 0 ? (
            <div className="empty">No follow-ups due today or overdue.</div>
          ) : (
            <div className="table-wrap">
              <table className="items">
                <thead><tr><th>Lead</th><th>Assignee</th><th>Due</th><th></th></tr></thead>
                <tbody>
                  {dueFollowUps.map(({ lead, urgency }) => (
                    <tr key={lead.id}>
                      <td>
                        <div className="strong">{lead.customerName}</div>
                        <div className="desc">{lead.mobile} · {lead.city}</div>
                      </td>
                      <td className="small">{empName(lead.assignedEmployeeId)}</td>
                      <td className="nowrap">
                        <span className={`badge ${urgency === 'overdue' ? 'red' : 'amber'}`}>
                          {showDate(lead.nextFollowUpDate)}
                        </span>
                      </td>
                      <td className="row-actions">
                        <Link className="btn small" to={`/leads?id=${lead.id}`}>Open</Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="card">
          <div className="page-head" style={{ marginBottom: 10 }}>
            <h2 style={{ margin: 0 }}>Pending Payments ({pendingPayments.length})</h2>
            <Link className="btn small" to="/payments">Record payment</Link>
          </div>
          {pendingPayments.length === 0 ? (
            <div className="empty">All quotations are settled.</div>
          ) : (
            <div className="table-wrap">
              <table className="items">
                <thead><tr><th>Quote</th><th>Customer</th><th className="r">Balance Due</th><th></th></tr></thead>
                <tbody>
                  {pendingPayments.map(({ quote, summary }) => (
                    <tr key={quote.id}>
                      <td><Link className="cat" to={`/quotes/${quote.id}`}>{quote.number || 'Draft'}</Link></td>
                      <td>
                        <div className="strong">{quote.party.name || '—'}</div>
                        <span className="badge gray">{quote.status ?? 'Draft'}</span>
                      </td>
                      <td className="r nowrap strong">{inr(summary.balanceDue)}</td>
                      <td className="row-actions">
                        <Link className="btn small" to="/payments">Pay</Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <div className="split-view">
        <section className="card">
          <div className="page-head" style={{ marginBottom: 10 }}>
            <h2 style={{ margin: 0 }}>Low Stock ({lowStock.length})</h2>
            <Link className="btn small" to="/inventory">Manage stock</Link>
          </div>
          {lowStock.length === 0 ? (
            <div className="empty">All inventory items are above reorder level.</div>
          ) : (
            <div className="table-wrap">
              <table className="items">
                <thead><tr><th>Cat No.</th><th className="r">Available</th><th className="r">Reserved</th><th className="r">Reorder</th></tr></thead>
                <tbody>
                  {lowStock.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <div className="cat">{item.cat}</div>
                        <div className="desc">{item.name}</div>
                      </td>
                      <td className="r nowrap strong" style={{ color: 'var(--red)' }}>{availableStock(item)} {item.unit}</td>
                      <td className="r nowrap muted">{item.reservedQty}</td>
                      <td className="r nowrap muted">{item.reorderLevel}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="card">
          <div className="page-head" style={{ marginBottom: 10 }}>
            <h2 style={{ margin: 0 }}>Open Complaints ({openComplaints.length})</h2>
            <Link className="btn small" to="/complaints">Manage tickets</Link>
          </div>
          {openComplaints.length === 0 ? (
            <div className="empty">No open complaints.</div>
          ) : (
            <div className="table-wrap">
              <table className="items">
                <thead><tr><th>Ticket</th><th>Customer</th><th>Priority</th><th>Status</th></tr></thead>
                <tbody>
                  {openComplaints.map((c) => (
                    <tr key={c.id}>
                      <td className="cat">{c.ticketNo}</td>
                      <td>
                        <div className="strong">{c.customerName}</div>
                        <div className="desc">{c.category} · {empName(c.assignedEmployeeId)}</div>
                      </td>
                      <td><span className={`badge ${c.priority === 'Critical' || c.priority === 'High' ? 'red' : 'gray'}`}>{c.priority}</span></td>
                      <td><span className="badge amber">{c.status}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
