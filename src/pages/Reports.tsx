import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useApp } from '../AppContext';
import { AnimatedNumber } from '../components/DashboardCharts';
import {
  AgingDonutChart,
  MonthlyDualBarChart,
  SalesFunnelChart,
  StaffLeaderboardCard,
  StockByBrandCard,
  TopCustomersCard,
  TopProductsCard,
} from '../components/ReportCharts';
import {
  buildReportsDashboard,
  buildWeeklySummaryWhatsApp,
  type DateRangePreset,
  type KpiComparison,
} from '../lib/analytics';
import { exportReportExcel } from '../lib/excel';
import { addDaysISO, inr, showDate, todayISO } from '../lib/format';
import { buildWhatsAppPaymentReminder, getCompanySetupStatus, type AgingBucketKey } from '../lib/operations';

type SortField = 'customer' | 'dueDate' | 'overdueDays' | 'orderTotal' | 'totalPaid' | 'balanceDue';

const PRESETS: Array<{ key: DateRangePreset; label: string }> = [
  { key: '7d', label: 'Last 7d' },
  { key: '30d', label: 'Last 30d' },
  { key: '90d', label: 'Last 90d' },
  { key: 'this_month', label: 'This Month' },
  { key: 'last_month', label: 'Last Month' },
  { key: 'this_year', label: 'This Year' },
  { key: 'custom', label: 'Custom' },
];

function DeltaBadge({ metric, show }: { metric: KpiComparison; show: boolean }) {
  if (!show) return null;
  const cls =
    metric.delta.direction === 'up'
      ? 'green'
      : metric.delta.direction === 'down'
        ? 'red'
        : 'gray';
  return (
    <span className={`badge ${cls}`} style={{ fontSize: 10.5 }} title={`Previous period: ${metric.prev.toLocaleString('en-IN')}`}>
      {metric.delta.label}
    </span>
  );
}

export default function Reports() {
  const { ready, profile, leads, quotes, payments, inventory, dispatches, complaints, employees, toast } = useApp();
  const nav = useNavigate();
  const today = todayISO();

  // Top filter state
  const [preset, setPreset] = useState<DateRangePreset>('90d');
  const [customFrom, setCustomFrom] = useState(() => addDaysISO(today, -29));
  const [customTo, setCustomTo] = useState(today);
  const [brand, setBrand] = useState('');
  const [staffId, setStaffId] = useState('');
  const [customer, setCustomer] = useState('');
  const [comparePrev, setComparePrev] = useState(true);

  // Interactive chart-to-table cross-filters
  const [monthFilter, setMonthFilter] = useState('');
  const [bucketFilter, setBucketFilter] = useState<'' | AgingBucketKey>('');
  const [tableCustomerFilter, setTableCustomerFilter] = useState('');

  // Pending balances table search & sort
  const [tableSearch, setTableSearch] = useState('');
  const [sortField, setSortField] = useState<SortField>('overdueDays');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const dashboard = useMemo(
    () =>
      buildReportsDashboard(
        { leads, quotes, payments, inventory, dispatches, complaints, employees },
        { preset, customFrom, customTo, brand, staffId, customer },
        today,
      ),
    [leads, quotes, payments, inventory, dispatches, complaints, employees, preset, customFrom, customTo, brand, staffId, customer, today],
  );

  const visibleBalances = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    const list = dashboard.pendingBalances.filter((r) => {
      if (monthFilter && (r.quote.date || r.quote.createdAt).slice(0, 7) !== monthFilter) return false;
      if (bucketFilter && r.bucket !== bucketFilter) return false;
      if (tableCustomerFilter && r.customer !== tableCustomerFilter) return false;
      if (q) {
        const hay = [r.quote.number, r.customer, r.mobile, ...r.brands].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const mult = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortField === 'customer') return a.customer.localeCompare(b.customer) * mult;
      if (sortField === 'dueDate') return a.dueDate.localeCompare(b.dueDate) * mult;
      if (sortField === 'overdueDays') return (a.overdueDays - b.overdueDays) * mult;
      if (sortField === 'orderTotal') return (a.summary.orderTotal - b.summary.orderTotal) * mult;
      if (sortField === 'totalPaid') return (a.summary.totalPaid - b.summary.totalPaid) * mult;
      return (a.summary.balanceDue - b.summary.balanceDue) * mult;
    });
  }, [dashboard.pendingBalances, monthFilter, bucketFilter, tableCustomerFilter, tableSearch, sortField, sortDir]);

  function toggleSort(field: SortField) {
    if (sortField === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir(field === 'customer' || field === 'dueDate' ? 'asc' : 'desc');
    }
  }

  function sortArrow(field: SortField) {
    if (sortField !== field) return '';
    return sortDir === 'asc' ? ' ▲' : ' ▼';
  }

  function clearChartFilters() {
    setMonthFilter('');
    setBucketFilter('');
    setTableCustomerFilter('');
  }

  async function onExportPdf() {
    const setup = getCompanySetupStatus(profile);
    if (!setup.complete) return toast(setup.blockMessage);
    const { downloadReportPdf } = await import('../lib/pdf');
    downloadReportPdf(dashboard, profile);
    toast('Report PDF downloaded');
  }

  function onExportExcel() {
    const setup = getCompanySetupStatus(profile);
    if (!setup.complete) return toast(setup.blockMessage);
    exportReportExcel(dashboard);
    toast('Report Excel downloaded');
  }

  async function onCopyWeeklySummary() {
    const setup = getCompanySetupStatus(profile);
    if (!setup.complete) return toast(setup.blockMessage);
    const text = buildWeeklySummaryWhatsApp(dashboard, profile.name);
    try {
      await navigator.clipboard.writeText(text);
      toast('Weekly summary copied for WhatsApp');
    } catch {
      toast('Copy blocked by browser');
    }
  }

  async function sendReminder(row: (typeof visibleBalances)[number]) {
    const setup = getCompanySetupStatus(profile);
    if (!setup.complete) return toast(setup.blockMessage);
    const text = buildWhatsAppPaymentReminder(
      row.quote,
      row.summary,
      row.dueDate,
      row.overdueDays,
      profile.name,
    );
    try {
      await navigator.clipboard.writeText(text);
      toast(`Reminder copied for ${row.customer}`);
    } catch {
      toast('Copy blocked by browser');
    }
  }

  if (!ready) {
    return (
      <div>
        <div className="page-head">
          <div>
            <div className="skeleton-line" style={{ maxWidth: 220, width: '100%', height: 24 }} />
            <div className="skeleton-line" style={{ maxWidth: 320, width: '100%', height: 14, marginTop: 8 }} />
          </div>
        </div>
        <div className="kpi-grid">
          {[1, 2, 3, 4].map((i) => <div key={i} className="kpi-card skeleton-box" style={{ height: 88 }} />)}
        </div>
        <div className="dash-charts-grid">
          <div className="card skeleton-box" style={{ height: 260 }} />
          <div className="card skeleton-box" style={{ height: 260 }} />
        </div>
      </div>
    );
  }

  const { kpis } = dashboard;
  const hasChartFilter = Boolean(monthFilter || bucketFilter || tableCustomerFilter);

  return (
    <div className="dash-anim">
      <div className="page-head">
        <div>
          <div className="breadcrumb">People &amp; Admin &gt; Reports</div>
          <h1>Business Analytics &amp; Reports</h1>
          <p className="muted">
            {dashboard.range.label} ({showDate(dashboard.range.from)} – {showDate(dashboard.range.to)})
            {comparePrev && ` vs previous ${dashboard.range.dayCount} days`}
          </p>
        </div>
        <div className="actions" style={{ marginTop: 0 }}>
          <button type="button" className="btn small" onClick={() => void onCopyWeeklySummary()}>
            Copy Weekly Summary
          </button>
          <button type="button" className="btn small" onClick={onExportExcel}>
            Export Excel
          </button>
          <button type="button" className="btn small primary" onClick={() => void onExportPdf()}>
            Export PDF
          </button>
        </div>
      </div>

      {/* Top Filter Bar */}
      <section className="card report-filters">
        <div className="filter-presets" role="group" aria-label="Date range presets">
          {PRESETS.map((p) => (
            <button
              key={p.key}
              type="button"
              className={`hrms-tab${preset === p.key ? ' active' : ''}`}
              onClick={() => setPreset(p.key)}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="report-filter-grid">
          {preset === 'custom' && (
            <>
              <div className="field">
                <label>From</label>
                <input type="date" value={customFrom} max={customTo} onChange={(e) => setCustomFrom(e.target.value)} />
              </div>
              <div className="field">
                <label>To</label>
                <input type="date" value={customTo} min={customFrom} onChange={(e) => setCustomTo(e.target.value)} />
              </div>
            </>
          )}
          <div className="field">
            <label>Brand</label>
            <select value={brand} onChange={(e) => setBrand(e.target.value)}>
              <option value="">All Brands</option>
              {dashboard.filterOptions.brands.map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Staff</label>
            <select value={staffId} onChange={(e) => setStaffId(e.target.value)}>
              <option value="">All Staff</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Customer</label>
            <select value={customer} onChange={(e) => setCustomer(e.target.value)}>
              <option value="">All Customers</option>
              {dashboard.filterOptions.customers.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <label className="compare-toggle">
            <input
              type="checkbox"
              style={{ width: 16, minHeight: 16 }}
              checked={comparePrev}
              onChange={(e) => setComparePrev(e.target.checked)}
            />
            Compare with previous period
          </label>
        </div>
      </section>

      {/* Needs Attention Strip */}
      <div className="attention-strip">
        {dashboard.needsAttention.map((item) => (
          <Link
            key={item.key}
            to={item.to}
            className={`attention-chip${item.count > 0 ? ` ${item.severity}` : ' ok'}`}
          >
            <span className={`dash-dot ${item.count > 0 ? (item.severity === 'danger' ? 'red pulse' : 'amber') : 'green'}`} />
            <div>
              <strong>{item.count} {item.label}</strong>
              <small>{item.detail}</small>
            </div>
          </Link>
        ))}
      </div>

      {/* Clickable Animated KPI Cards */}
      <div className="kpi-grid">
        <Link className="kpi-card is-link" to="/leads">
          <div className="kpi-top"><small>Leads</small><DeltaBadge metric={kpis.leads} show={comparePrev} /></div>
          <strong><AnimatedNumber value={kpis.leads.value} /></strong>
          <div className="kpi-sub">Prev: {kpis.leads.prev}</div>
        </Link>
        <Link className="kpi-card is-link" to="/quotes">
          <div className="kpi-top"><small>Quoted Value</small><DeltaBadge metric={kpis.quotedValue} show={comparePrev} /></div>
          <strong><AnimatedNumber value={kpis.quotedValue.value} formatter={inr} /></strong>
          <div className="kpi-sub">Prev: {inr(kpis.quotedValue.prev)}</div>
        </Link>
        <Link className="kpi-card is-link" to="/quotes">
          <div className="kpi-top"><small>Approved Value</small><DeltaBadge metric={kpis.approvedValue} show={comparePrev} /></div>
          <strong className="green"><AnimatedNumber value={kpis.approvedValue.value} formatter={inr} /></strong>
          <div className="kpi-sub">Win rate: {kpis.winRatePct.value}%</div>
        </Link>
        <Link className="kpi-card is-link" to="/payments">
          <div className="kpi-top"><small>Collected</small><DeltaBadge metric={kpis.collected} show={comparePrev} /></div>
          <strong className="green"><AnimatedNumber value={kpis.collected.value} formatter={inr} /></strong>
          <div className="kpi-sub">Prev: {inr(kpis.collected.prev)}</div>
        </Link>
        <Link className="kpi-card is-link" to="/payments">
          <div className="kpi-top"><small>Pending Receivable</small><DeltaBadge metric={kpis.pendingReceivable} show={comparePrev} /></div>
          <strong style={{ color: 'var(--brand)' }}><AnimatedNumber value={kpis.pendingReceivable.value} formatter={inr} /></strong>
          <div className="kpi-sub">Overdue: {inr(dashboard.aging.overdueAmount)}</div>
        </Link>
        <Link className="kpi-card is-link" to="/dispatch">
          <div className="kpi-top"><small>Dispatched</small><DeltaBadge metric={kpis.dispatched} show={comparePrev} /></div>
          <strong><AnimatedNumber value={kpis.dispatched.value} /></strong>
          <div className="kpi-sub">Prev: {kpis.dispatched.prev} challans</div>
        </Link>
        <Link className="kpi-card is-link" to="/quotes">
          <div className="kpi-top"><small>Win Rate</small><DeltaBadge metric={kpis.winRatePct} show={comparePrev} /></div>
          <strong><AnimatedNumber value={kpis.winRatePct.value} formatter={(n) => `${n}%`} /></strong>
          <div className="kpi-sub">Approved / decided</div>
        </Link>
        <Link className="kpi-card is-link" to="/inventory">
          <div className="kpi-top"><small>Low Stock SKUs</small></div>
          <strong style={{ color: kpis.lowStock.value > 0 ? 'var(--red)' : 'var(--green)' }}>
            <AnimatedNumber value={kpis.lowStock.value} />
          </strong>
          <div className="kpi-sub">At or below reorder</div>
        </Link>
      </div>

      {/* Charts Grid */}
      <div className="dash-charts-grid">
        <MonthlyDualBarChart
          title="Monthly Quoted vs Approved"
          subtitle="Click a month bar to filter pending balances below"
          data={dashboard.monthlyTrend}
          seriesA={{ key: 'quoted', label: 'Quoted', color: '#93c5fd', hoverColor: '#1d4ed8' }}
          seriesB={{ key: 'approved', label: 'Approved', color: '#6ee7b7', hoverColor: '#047857' }}
          selectedMonth={monthFilter}
          onSelectMonth={setMonthFilter}
        />
        <MonthlyDualBarChart
          title="Billed vs Collected per Month"
          subtitle="Approved order value vs actual receipts"
          data={dashboard.monthlyTrend}
          seriesA={{ key: 'billed', label: 'Billed', color: '#c4b5fd', hoverColor: '#6d28d9' }}
          seriesB={{ key: 'collected', label: 'Collected', color: '#34d399', hoverColor: '#047857' }}
          selectedMonth={monthFilter}
          onSelectMonth={setMonthFilter}
        />
        <SalesFunnelChart stages={dashboard.funnel} onNavigate={(to) => nav(to)} />
        <AgingDonutChart
          aging={dashboard.aging}
          selectedBucket={bucketFilter}
          onSelectBucket={setBucketFilter}
        />
        <TopCustomersCard
          rows={dashboard.topCustomers}
          selectedCustomer={tableCustomerFilter}
          onSelectCustomer={setTableCustomerFilter}
        />
        <TopProductsCard rows={dashboard.topProducts} />
        <StockByBrandCard
          rows={dashboard.brandStock}
          selectedBrand={brand}
          onSelectBrand={setBrand}
        />
        <StaffLeaderboardCard
          rows={dashboard.staffLeaderboard}
          selectedStaffId={staffId}
          onSelectStaff={setStaffId}
        />
      </div>

      {/* Pending Balances Table (Sortable, Searchable, Chart-Filterable) */}
      <section className="card">
        <div className="dash-card-head" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2>Pending Balances ({visibleBalances.length})</h2>
            <div className="small muted">Sortable, searchable &amp; filtered by clicked chart segments</div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {hasChartFilter && (
              <button type="button" className="btn small ghost" onClick={clearChartFilters}>
                Clear chart filters
              </button>
            )}
            <input
              placeholder="Search quote, customer, brand..."
              value={tableSearch}
              onChange={(e) => setTableSearch(e.target.value)}
              style={{ maxWidth: 260, minHeight: 36, padding: '6px 10px' }}
              aria-label="Search pending balances"
            />
          </div>
        </div>

        {visibleBalances.length === 0 ? (
          <div className="empty">
            {dashboard.pendingBalances.length === 0
              ? 'No pending balances in this filtered period.'
              : 'No rows match the current search or chart filter.'}
          </div>
        ) : (
          <div className="table-wrap">
            <table className="items">
              <thead>
                <tr>
                  <th>Quote</th>
                  <th className="sortable-th" onClick={() => toggleSort('customer')}>Customer{sortArrow('customer')}</th>
                  <th className="sortable-th" onClick={() => toggleSort('dueDate')}>Due Date{sortArrow('dueDate')}</th>
                  <th className="r sortable-th" onClick={() => toggleSort('overdueDays')}>Overdue{sortArrow('overdueDays')}</th>
                  <th className="r sortable-th" onClick={() => toggleSort('orderTotal')}>Total{sortArrow('orderTotal')}</th>
                  <th className="r sortable-th" onClick={() => toggleSort('totalPaid')}>Paid{sortArrow('totalPaid')}</th>
                  <th className="r sortable-th" onClick={() => toggleSort('balanceDue')}>Balance{sortArrow('balanceDue')}</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {visibleBalances.map((row) => (
                  <tr key={row.quote.id}>
                    <td>
                      <Link className="cat" to={`/quotes/${row.quote.id}`}>{row.quote.number || 'Draft'}</Link>
                    </td>
                    <td>
                      <div className="strong">{row.customer}</div>
                      <div className="desc">{row.mobile || row.brands.join(', ') || '—'}</div>
                    </td>
                    <td className="nowrap">{showDate(row.dueDate)}</td>
                    <td className="r nowrap">
                      {row.overdueDays > 0 ? (
                        <span className={`badge ${row.overdueDays > 30 ? 'red' : 'amber'}`}>{row.overdueDays}d</span>
                      ) : (
                        <span className="badge green">Current</span>
                      )}
                    </td>
                    <td className="r nowrap">{inr(row.summary.orderTotal)}</td>
                    <td className="r nowrap green">{inr(row.summary.totalPaid)}</td>
                    <td className="r nowrap strong">{inr(row.summary.balanceDue)}</td>
                    <td><div className="row-actions">
                      <button type="button" className="btn small" onClick={() => void sendReminder(row)}>
                        Send reminder
                      </button>
                      <Link className="btn small" to={`/payments?quoteId=${row.quote.id}`}>
                        Record
                      </Link>
                    </div></td>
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
