import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../AppContext';
import { inr, showDate, todayISO } from '../lib/format';
import { availableStock, buildReportsSummary, followUpUrgency, getLatestRevisionQuotes, isLowStock, quotePaymentSummary } from '../lib/operations';

export default function Reports() {
  const { leads, quotes, payments, inventory, dispatches, complaints, employees } = useApp();
  const today = todayISO();

  const summary = useMemo(
    () =>
      buildReportsSummary(
        { leads, quotes, payments, inventory, dispatches, complaints, employees },
        today,
      ),
    [leads, quotes, payments, inventory, dispatches, complaints, employees, today],
  );

  const overdueLeads = useMemo(
    () => leads.filter((l) => followUpUrgency(l, today) === 'overdue'),
    [leads, today],
  );

  const receivableQuotes = useMemo(
    () =>
      getLatestRevisionQuotes(quotes)
        .map((q) => ({ quote: q, summary: quotePaymentSummary(q, payments, quotes) }))
        .filter((x) => x.summary.balanceDue > 0),
    [quotes, payments],
  );

  const lowStockItems = useMemo(() => inventory.filter(isLowStock), [inventory]);

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="breadcrumb">People &amp; Admin &gt; Reports</div>
          <h1>Business Reports &amp; Operations Overview</h1>
          <p className="muted">Live pipeline, revenue collection, inventory health, dispatch register, and service SLAs.</p>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <small>Sales Pipeline</small>
          <strong>{summary.totalLeads} Leads</strong>
          <div className="kpi-sub">{summary.overdueFollowUps} overdue · {summary.scheduledSiteVisits} site visits</div>
        </div>
        <div className="kpi-card">
          <small>Quotations</small>
          <strong>{summary.totalQuotes} Quotes</strong>
          <div className="kpi-sub">{summary.approvedQuotes} approved · {summary.winRatePct}% win rate</div>
        </div>
        <div className="kpi-card">
          <small>Approved Order Value</small>
          <strong>{inr(summary.approvedValue)}</strong>
          <div className="kpi-sub">Collected: {inr(summary.totalCollected)}</div>
        </div>
        <div className="kpi-card">
          <small>Pending Receivables</small>
          <strong style={{ color: 'var(--brand)' }}>{inr(summary.totalReceivable)}</strong>
          <div className="kpi-sub">Across approved quotes</div>
        </div>
        <div className="kpi-card">
          <small>Inventory Value</small>
          <strong>{inr(summary.inventoryValue)}</strong>
          <div className="kpi-sub">{summary.lowStockCount} low-stock alerts</div>
        </div>
        <div className="kpi-card">
          <small>Dispatches &amp; Service</small>
          <strong>{summary.deliveredDispatches} / {summary.totalDispatches} Delivered</strong>
          <div className="kpi-sub">{summary.openComplaints} open complaints · {summary.activeEmployees} staff</div>
        </div>
      </div>

      <div className="split-view">
        <section className="card">
          <h2>Overdue Follow-ups ({overdueLeads.length})</h2>
          {overdueLeads.length === 0 ? (
            <div className="empty">All lead follow-ups are up to date.</div>
          ) : (
            <div className="table-wrap">
              <table className="items">
                <thead><tr><th>Lead</th><th>City</th><th>Due Date</th><th></th></tr></thead>
                <tbody>
                  {overdueLeads.map((l) => (
                    <tr key={l.id}>
                      <td><div className="strong">{l.customerName}</div><div className="desc">{l.mobile}</div></td>
                      <td>{l.city}</td>
                      <td><span className="badge red">{showDate(l.nextFollowUpDate)}</span></td>
                      <td><Link className="btn small" to={`/leads?id=${l.id}`}>Open</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="card">
          <h2>Low Stock Alerts ({lowStockItems.length})</h2>
          {lowStockItems.length === 0 ? (
            <div className="empty">No items below reorder level.</div>
          ) : (
            <div className="table-wrap">
              <table className="items">
                <thead><tr><th>Cat No.</th><th className="r">Available</th><th className="r">Reorder</th></tr></thead>
                <tbody>
                  {lowStockItems.map((i) => (
                    <tr key={i.id}>
                      <td><div className="cat">{i.cat}</div><div className="desc">{i.name}</div></td>
                      <td className="r strong" style={{ color: 'var(--red)' }}>{availableStock(i)} {i.unit}</td>
                      <td className="r muted">{i.reorderLevel}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <section className="card">
        <h2>Pending Balances by Quotation ({receivableQuotes.length})</h2>
        {receivableQuotes.length === 0 ? (
          <div className="empty">No outstanding quotation balances.</div>
        ) : (
          <div className="table-wrap">
            <table className="items">
              <thead>
                <tr><th>Quote</th><th>Customer</th><th>Status</th><th className="r">Total</th><th className="r">Paid</th><th className="r">Balance</th></tr>
              </thead>
              <tbody>
                {receivableQuotes.map(({ quote: q, summary: s }) => (
                  <tr key={q.id}>
                    <td><Link className="cat" to={`/quotes/${q.id}`}>{q.number || 'Draft'}</Link></td>
                    <td>{q.party.name || '—'}</td>
                    <td><span className="badge gray">{q.status || 'Draft'}</span></td>
                    <td className="r nowrap">{inr(s.orderTotal)}</td>
                    <td className="r nowrap green">{inr(s.totalPaid)}</td>
                    <td className="r nowrap strong">{inr(s.balanceDue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
