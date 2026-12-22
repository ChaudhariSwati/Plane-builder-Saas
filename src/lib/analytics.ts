import { addDaysISO, catKey, inr, round2, showDate } from './format';
import {
  buildPaymentAgingBuckets,
  diffDaysISO,
  followUpUrgency,
  getAgingBucket,
  getComplaintSlaStatus,
  getLatestRevisionQuotes,
  getQuotePaymentDueDate,
  isLowStock,
  quoteOverdueDays,
  quotePaymentSummary,
  stockValueByBrand,
  type AgingBucketKey,
  type BrandStockValueRow,
  type PaymentAgingSummary,
  type QuotePaymentSummary,
} from './operations';
import { lineTotals, quoteTotals } from './pricing';
import type {
  Complaint,
  DispatchRecord,
  Employee,
  InventoryItem,
  Lead,
  PaymentRecord,
  Quote,
} from '../types';

export type DateRangePreset = '7d' | '30d' | '90d' | 'this_month' | 'last_month' | 'this_year' | 'custom';

export interface ResolvedDateRange {
  preset: DateRangePreset;
  from: string;
  to: string;
  prevFrom: string;
  prevTo: string;
  dayCount: number;
  label: string;
}

export interface ReportFilters {
  preset: DateRangePreset;
  customFrom?: string;
  customTo?: string;
  brand: string; // '' = all
  staffId: string; // '' = all
  customer: string; // '' = all
}

export interface DeltaMetric {
  pct: number | null;
  direction: 'up' | 'down' | 'flat';
  label: string;
}

export interface KpiComparison {
  value: number;
  prev: number;
  delta: DeltaMetric;
}

export interface MonthlyTrendPoint {
  month: string; // YYYY-MM
  label: string; // e.g. Dec 26
  quoted: number;
  approved: number;
  billed: number;
  collected: number;
  quotedCount: number;
  approvedCount: number;
}

export interface FunnelStage {
  key: 'leads' | 'quoted' | 'approved' | 'dispatched' | 'paid';
  label: string;
  count: number;
  pctFromPrev: number;
  pctFromTop: number;
  to: string;
}

export interface TopCustomerRow {
  customer: string;
  amount: number;
  quoteCount: number;
  collected: number;
  balance: number;
}

export interface TopProductRow {
  cat: string;
  desc: string;
  brand: string;
  qty: number;
  revenue: number;
}

export interface StaffLeaderboardRow {
  employeeId: string;
  name: string;
  role: string;
  leads: number;
  quotes: number;
  approvedValue: number;
  collected: number;
  winRatePct: number;
}

export interface NeedsAttentionItem {
  key: 'overdue_payments' | 'low_stock' | 'overdue_followups' | 'sla_breached';
  label: string;
  count: number;
  severity: 'danger' | 'warn';
  detail: string;
  to: string;
}

export interface PendingBalanceRow {
  quote: Quote;
  summary: QuotePaymentSummary;
  customer: string;
  mobile: string;
  dueDate: string;
  overdueDays: number;
  bucket: AgingBucketKey;
  brands: string[];
  staffId?: string;
}

export interface ReportsDashboardData {
  range: ResolvedDateRange;
  kpis: {
    leads: KpiComparison;
    quotedValue: KpiComparison;
    approvedValue: KpiComparison;
    winRatePct: KpiComparison;
    collected: KpiComparison;
    pendingReceivable: KpiComparison;
    dispatched: KpiComparison;
    lowStock: KpiComparison;
  };
  monthlyTrend: MonthlyTrendPoint[];
  funnel: FunnelStage[];
  topCustomers: TopCustomerRow[];
  topProducts: TopProductRow[];
  aging: PaymentAgingSummary;
  brandStock: BrandStockValueRow[];
  staffLeaderboard: StaffLeaderboardRow[];
  needsAttention: NeedsAttentionItem[];
  pendingBalances: PendingBalanceRow[];
  filterOptions: {
    brands: string[];
    customers: string[];
  };
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  return `${SHORT_MONTHS[m - 1] ?? ''} ${String(y).slice(-2)}`.trim();
}

function monthStartISO(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

function monthEndISO(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return `${ym}-28`;
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** Resolves a date preset (or custom range) and computes the equal-length previous comparison period. */
export function resolveDateRange(
  preset: DateRangePreset,
  today: string,
  customFrom?: string,
  customTo?: string,
): ResolvedDateRange {
  let from = today;
  let to = today;
  let label = '';

  if (preset === '7d') {
    from = addDaysISO(today, -6);
    label = 'Last 7 days';
  } else if (preset === '30d') {
    from = addDaysISO(today, -29);
    label = 'Last 30 days';
  } else if (preset === '90d') {
    from = addDaysISO(today, -89);
    label = 'Last 90 days';
  } else if (preset === 'this_month') {
    from = monthStartISO(today);
    label = 'This month';
  } else if (preset === 'last_month') {
    const prevEnd = addDaysISO(monthStartISO(today), -1);
    from = monthStartISO(prevEnd);
    to = monthEndISO(prevEnd.slice(0, 7));
    label = 'Last month';
  } else if (preset === 'this_year') {
    from = `${today.slice(0, 4)}-01-01`;
    label = 'This year';
  } else {
    from = customFrom && customFrom <= (customTo || today) ? customFrom : addDaysISO(today, -29);
    to = customTo && customTo >= from ? customTo : today;
    label = `${showDate(from)} – ${showDate(to)}`;
  }

  const dayCount = Math.max(1, diffDaysISO(from, to) + 1);
  const prevTo = addDaysISO(from, -1);
  const prevFrom = addDaysISO(prevTo, -(dayCount - 1));

  return { preset, from, to, prevFrom, prevTo, dayCount, label };
}

export function computeDeltaMetric(current: number, previous: number): DeltaMetric {
  const c = round2(current);
  const p = round2(previous);
  if (c === p) return { pct: 0, direction: 'flat', label: '0%' };
  if (p === 0) return { pct: 100, direction: c > 0 ? 'up' : 'down', label: c > 0 ? '▲ 100%' : '▼ 100%' };
  const pct = Math.round(((c - p) / Math.abs(p)) * 100);
  if (pct === 0) return { pct: 0, direction: 'flat', label: '0%' };
  return {
    pct,
    direction: pct > 0 ? 'up' : 'down',
    label: `${pct > 0 ? '▲' : '▼'} ${Math.abs(pct)}%`,
  };
}

function makeKpi(value: number, prev: number): KpiComparison {
  return {
    value: round2(value),
    prev: round2(prev),
    delta: computeDeltaMetric(value, prev),
  };
}

function normStr(s?: string): string {
  return (s || '').trim().toLowerCase();
}

function quoteBrands(q: Quote): string[] {
  const set = new Set<string>();
  for (const it of q.items) {
    if (it.kind === 'section') continue;
    const b = it.brand.trim();
    if (b) set.add(b);
  }
  return Array.from(set);
}

function listMonthsBetween(from: string, to: string, maxMonths = 12): string[] {
  const out: string[] = [];
  let [y, m] = from.slice(0, 7).split('-').map(Number);
  const [ey, em] = to.slice(0, 7).split('-').map(Number);
  if (!y || !m || !ey || !em) return [to.slice(0, 7)];
  while ((y < ey || (y === ey && m <= em)) && out.length < maxMonths + 24) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out.length > maxMonths ? out.slice(-maxMonths) : out;
}

/** Pure, memoization-friendly aggregation for the interactive Reports dashboard. */
export function buildReportsDashboard(
  data: {
    leads: Lead[];
    quotes: Quote[];
    payments: PaymentRecord[];
    inventory: InventoryItem[];
    dispatches: DispatchRecord[];
    complaints: Complaint[];
    employees: Employee[];
  },
  filters: ReportFilters,
  today: string,
  nowMs = Date.now(),
): ReportsDashboardData {
  const range = resolveDateRange(filters.preset, today, filters.customFrom, filters.customTo);
  const latestQuotes = getLatestRevisionQuotes(data.quotes);
  const leadById = new Map(data.leads.map((l) => [l.id, l]));
  const quoteById = new Map(data.quotes.map((q) => [q.id, q]));

  // Collect filter dropdown options across entire workspace
  const brandSet = new Set<string>();
  const customerSet = new Set<string>();
  for (const q of latestQuotes) {
    for (const b of quoteBrands(q)) brandSet.add(b);
    if (q.party.name.trim()) customerSet.add(q.party.name.trim());
  }
  for (const i of data.inventory) {
    if (i.brand.trim()) brandSet.add(i.brand.trim());
  }
  for (const l of data.leads) {
    if (l.customerName.trim()) customerSet.add(l.customerName.trim());
  }

  const fBrand = normStr(filters.brand);
  const fStaff = filters.staffId.trim();
  const fCust = normStr(filters.customer);

  const quoteStaffId = (q: Quote): string | undefined =>
    q.leadId ? leadById.get(q.leadId)?.assignedEmployeeId : undefined;

  const matchesQuoteFilters = (q: Quote): boolean => {
    if (fCust && !normStr(q.party.name).includes(fCust)) return false;
    if (fStaff && quoteStaffId(q) !== fStaff) return false;
    if (fBrand && !quoteBrands(q).some((b) => normStr(b) === fBrand)) return false;
    return true;
  };

  const matchesLeadFilters = (l: Lead): boolean => {
    if (fCust && !normStr(l.customerName).includes(fCust)) return false;
    if (fStaff && l.assignedEmployeeId !== fStaff) return false;
    return true;
  };

  const inRange = (isoDate: string, from: string, to: string) => {
    const d = (isoDate || '').slice(0, 10);
    return d >= from && d <= to;
  };

  const computePeriod = (from: string, to: string) => {
    const leadsIn = data.leads.filter((l) => inRange(l.createdAt || l.nextFollowUpDate, from, to) && matchesLeadFilters(l));
    const quotesIn = latestQuotes.filter((q) => inRange(q.date || q.createdAt, from, to) && matchesQuoteFilters(q));
    const approvedIn = quotesIn.filter((q) => q.status === 'Approved');
    const decidedIn = quotesIn.filter((q) => q.status === 'Approved' || q.status === 'Rejected');
    const quotedValue = round2(quotesIn.filter((q) => q.status !== 'Rejected').reduce((s, q) => s + quoteTotals(q).grand, 0));
    const approvedValue = round2(approvedIn.reduce((s, q) => s + quoteTotals(q).grand, 0));
    const winRatePct = decidedIn.length ? Math.round((approvedIn.length / decidedIn.length) * 100) : 0;

    const paymentsIn = data.payments.filter((p) => {
      if (!inRange(p.date || p.createdAt, from, to)) return false;
      const q = quoteById.get(p.quoteId);
      if (fCust && !normStr(p.customerName || q?.party.name).includes(fCust)) return false;
      if (fStaff && (!q || quoteStaffId(q) !== fStaff)) return false;
      if (fBrand && (!q || !quoteBrands(q).some((b) => normStr(b) === fBrand))) return false;
      return true;
    });
    const collected = round2(paymentsIn.reduce((s, p) => s + Math.max(0, p.amount), 0));

    const pendingReceivable = round2(
      quotesIn
        .filter((q) => q.status !== 'Rejected')
        .reduce((s, q) => s + quotePaymentSummary(q, data.payments, data.quotes).balanceDue, 0),
    );

    const dispatchesIn = data.dispatches.filter((d) => {
      if (!inRange(d.dispatchDate || d.createdAt, from, to)) return false;
      const q = d.quoteId ? quoteById.get(d.quoteId) : undefined;
      if (fCust && !normStr(d.customerName || q?.party.name).includes(fCust)) return false;
      if (fStaff && (!q || quoteStaffId(q) !== fStaff)) return false;
      if (fBrand && (!q || !quoteBrands(q).some((b) => normStr(b) === fBrand))) return false;
      return true;
    });

    return {
      leadsIn,
      quotesIn,
      approvedIn,
      paymentsIn,
      dispatchesIn,
      quotedValue,
      approvedValue,
      winRatePct,
      collected,
      pendingReceivable,
    };
  };

  const cur = computePeriod(range.from, range.to);
  const prev = computePeriod(range.prevFrom, range.prevTo);

  const filteredInventory = fBrand
    ? data.inventory.filter((i) => normStr(i.brand) === fBrand)
    : data.inventory;
  const lowStockCount = filteredInventory.filter(isLowStock).length;

  // Monthly Quoted vs Approved & Billed vs Collected trend
  const months = listMonthsBetween(range.from, range.to, 12);
  const trendMap = new Map<string, MonthlyTrendPoint>();
  for (const m of months) {
    trendMap.set(m, {
      month: m,
      label: formatMonthLabel(m),
      quoted: 0,
      approved: 0,
      billed: 0,
      collected: 0,
      quotedCount: 0,
      approvedCount: 0,
    });
  }
  for (const q of cur.quotesIn) {
    const slot = trendMap.get((q.date || q.createdAt).slice(0, 7));
    if (!slot) continue;
    const total = quoteTotals(q).grand;
    if (q.status !== 'Rejected') {
      slot.quoted = round2(slot.quoted + total);
      slot.quotedCount += 1;
    }
    if (q.status === 'Approved') {
      slot.approved = round2(slot.approved + total);
      slot.approvedCount += 1;
      slot.billed = round2(slot.billed + total);
    }
  }
  for (const p of cur.paymentsIn) {
    const slot = trendMap.get((p.date || p.createdAt).slice(0, 7));
    if (slot) slot.collected = round2(slot.collected + Math.max(0, p.amount));
  }

  // Sales Funnel: Leads -> Quoted -> Approved -> Dispatched -> Paid
  const dispatchedQuoteIds = new Set(cur.dispatchesIn.map((d) => d.quoteId).filter(Boolean));
  const paidQuotesCount = cur.quotesIn.filter((q) => {
    if (q.status === 'Rejected') return false;
    return quotePaymentSummary(q, data.payments, data.quotes).status === 'Paid';
  }).length;
  const rawStages: Array<{ key: FunnelStage['key']; label: string; count: number; to: string }> = [
    { key: 'leads', label: 'Leads', count: cur.leadsIn.length, to: '/leads' },
    { key: 'quoted', label: 'Quoted', count: cur.quotesIn.length, to: '/quotes' },
    { key: 'approved', label: 'Approved', count: cur.approvedIn.length, to: '/quotes' },
    { key: 'dispatched', label: 'Dispatched', count: Math.max(dispatchedQuoteIds.size, cur.dispatchesIn.length), to: '/dispatch' },
    { key: 'paid', label: 'Paid', count: paidQuotesCount, to: '/payments' },
  ];
  const topCount = Math.max(1, rawStages[0].count || rawStages[1].count || 1);
  const funnel: FunnelStage[] = rawStages.map((s, i) => ({
    ...s,
    pctFromPrev: i === 0 ? 100 : rawStages[i - 1].count > 0 ? Math.round((s.count / rawStages[i - 1].count) * 100) : 0,
    pctFromTop: Math.round((s.count / topCount) * 100),
  }));

  // Top 5 Customers
  const custMap = new Map<string, TopCustomerRow>();
  for (const q of cur.quotesIn) {
    if (q.status === 'Rejected') continue;
    const label = q.party.name.trim() || 'Unnamed Party';
    const key = label.toLowerCase();
    const sum = quotePaymentSummary(q, data.payments, data.quotes);
    const prevRow = custMap.get(key);
    if (prevRow) {
      prevRow.amount = round2(prevRow.amount + sum.orderTotal);
      prevRow.quoteCount += 1;
      prevRow.collected = round2(prevRow.collected + sum.totalPaid);
      prevRow.balance = round2(prevRow.balance + sum.balanceDue);
    } else {
      custMap.set(key, {
        customer: label,
        amount: sum.orderTotal,
        quoteCount: 1,
        collected: sum.totalPaid,
        balance: sum.balanceDue,
      });
    }
  }
  const topCustomers = Array.from(custMap.values())
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 5);

  // Top 5 Products
  const prodMap = new Map<string, TopProductRow>();
  for (const q of cur.quotesIn) {
    if (q.status === 'Rejected') continue;
    for (const it of q.items) {
      if (it.kind === 'section') continue;
      if (fBrand && normStr(it.brand) !== fBrand) continue;
      const k = catKey(it.cat) || normStr(it.desc);
      if (!k) continue;
      const rev = lineTotals(it).amount;
      const prevRow = prodMap.get(k);
      if (prevRow) {
        prevRow.qty = round2(prevRow.qty + it.qty);
        prevRow.revenue = round2(prevRow.revenue + rev);
      } else {
        prodMap.set(k, {
          cat: it.cat || 'CUSTOM',
          desc: it.desc || it.cat,
          brand: it.brand || 'General',
          qty: it.qty,
          revenue: rev,
        });
      }
    }
  }
  const topProducts = Array.from(prodMap.values())
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 5);

  // Pending balances rows (for aging donut & sortable/searchable table)
  const pendingBalances: PendingBalanceRow[] = cur.quotesIn
    .filter((q) => q.status !== 'Rejected')
    .map((q) => {
      const summary = quotePaymentSummary(q, data.payments, data.quotes);
      const dueDate = getQuotePaymentDueDate(q);
      const overdueDays = quoteOverdueDays(q, summary.balanceDue, today);
      return {
        quote: q,
        summary,
        customer: q.party.name || 'Unnamed Party',
        mobile: q.party.mobile || '',
        dueDate,
        overdueDays,
        bucket: getAgingBucket(overdueDays),
        brands: quoteBrands(q),
        staffId: quoteStaffId(q),
      };
    })
    .filter((r) => r.summary.balanceDue > 0)
    .sort((a, b) => b.overdueDays - a.overdueDays || b.summary.balanceDue - a.summary.balanceDue);

  const aging = buildPaymentAgingBuckets(pendingBalances, today);
  const brandStock = stockValueByBrand(filteredInventory);

  // Staff Leaderboard
  const staffMap = new Map<string, StaffLeaderboardRow & { decided: number; won: number }>();
  for (const emp of data.employees) {
    if (fStaff && emp.id !== fStaff) continue;
    staffMap.set(emp.id, {
      employeeId: emp.id,
      name: emp.name,
      role: emp.role,
      leads: 0,
      quotes: 0,
      approvedValue: 0,
      collected: 0,
      winRatePct: 0,
      decided: 0,
      won: 0,
    });
  }
  for (const l of cur.leadsIn) {
    if (!l.assignedEmployeeId) continue;
    const row = staffMap.get(l.assignedEmployeeId);
    if (row) row.leads += 1;
  }
  for (const q of cur.quotesIn) {
    const sid = quoteStaffId(q);
    if (!sid) continue;
    const row = staffMap.get(sid);
    if (!row) continue;
    row.quotes += 1;
    if (q.status === 'Approved') {
      row.approvedValue = round2(row.approvedValue + quoteTotals(q).grand);
      row.won += 1;
      row.decided += 1;
    } else if (q.status === 'Rejected') {
      row.decided += 1;
    }
  }
  for (const p of cur.paymentsIn) {
    const q = quoteById.get(p.quoteId);
    const sid = q ? quoteStaffId(q) : p.receivedByEmployeeId;
    if (!sid) continue;
    const row = staffMap.get(sid);
    if (row) row.collected = round2(row.collected + Math.max(0, p.amount));
  }
  const staffLeaderboard: StaffLeaderboardRow[] = Array.from(staffMap.values())
    .map(({ decided, won, ...rest }) => ({
      ...rest,
      winRatePct: decided > 0 ? Math.round((won / decided) * 100) : 0,
    }))
    .sort((a, b) => b.approvedValue - a.approvedValue || b.collected - a.collected || b.leads - a.leads);

  // Needs Attention Strip (workspace-wide live urgencies)
  const overdueFollowUpCount = data.leads.filter((l) => followUpUrgency(l, today) === 'overdue').length;
  const slaBreachedCount = data.complaints.filter((c) => getComplaintSlaStatus(c, nowMs).isOverdue).length;
  const needsAttention: NeedsAttentionItem[] = [
    {
      key: 'overdue_payments',
      label: 'Overdue Payments',
      count: aging.overdueCount,
      severity: aging.overdueCount > 0 ? 'danger' : 'warn',
      detail: aging.overdueCount > 0 ? `${inr(aging.overdueAmount)} past due` : 'All current',
      to: '/payments',
    },
    {
      key: 'low_stock',
      label: 'Low Stock SKUs',
      count: lowStockCount,
      severity: lowStockCount > 0 ? 'warn' : 'warn',
      detail: lowStockCount > 0 ? 'At or below reorder' : 'Healthy stock',
      to: '/inventory',
    },
    {
      key: 'overdue_followups',
      label: 'Overdue Follow-Ups',
      count: overdueFollowUpCount,
      severity: overdueFollowUpCount > 0 ? 'danger' : 'warn',
      detail: overdueFollowUpCount > 0 ? 'Calls pending' : 'Up to date',
      to: '/leads',
    },
    {
      key: 'sla_breached',
      label: 'Tickets Past SLA',
      count: slaBreachedCount,
      severity: slaBreachedCount > 0 ? 'danger' : 'warn',
      detail: slaBreachedCount > 0 ? 'Needs escalation' : 'All within SLA',
      to: '/complaints',
    },
  ];

  return {
    range,
    kpis: {
      leads: makeKpi(cur.leadsIn.length, prev.leadsIn.length),
      quotedValue: makeKpi(cur.quotedValue, prev.quotedValue),
      approvedValue: makeKpi(cur.approvedValue, prev.approvedValue),
      winRatePct: makeKpi(cur.winRatePct, prev.winRatePct),
      collected: makeKpi(cur.collected, prev.collected),
      pendingReceivable: makeKpi(cur.pendingReceivable, prev.pendingReceivable),
      dispatched: makeKpi(cur.dispatchesIn.length, prev.dispatchesIn.length),
      lowStock: makeKpi(lowStockCount, lowStockCount),
    },
    monthlyTrend: Array.from(trendMap.values()),
    funnel,
    topCustomers,
    topProducts,
    aging,
    brandStock,
    staffLeaderboard,
    needsAttention,
    pendingBalances,
    filterOptions: {
      brands: Array.from(brandSet).sort((a, b) => a.localeCompare(b)),
      customers: Array.from(customerSet).sort((a, b) => a.localeCompare(b)),
    },
  };
}

/** Builds a concise, copyable weekly/period summary for WhatsApp. */
export function buildWeeklySummaryWhatsApp(
  dashboard: ReportsDashboardData,
  companyName?: string,
): string {
  const { kpis, aging, needsAttention, range } = dashboard;
  const header = companyName ? `*${companyName} — Summary (${range.label})*` : `*Business Summary (${range.label})*`;
  const urgentLines = needsAttention
    .filter((i) => i.count > 0)
    .map((i) => `• ${i.label}: ${i.count} (${i.detail})`)
    .join('\n');
  return (
    `${header}\n` +
    `Period: ${showDate(range.from)} to ${showDate(range.to)}\n\n` +
    `Leads: ${kpis.leads.value} (${kpis.leads.delta.label})\n` +
    `Quoted: ${inr(kpis.quotedValue.value)} (${kpis.quotedValue.delta.label})\n` +
    `Approved: ${inr(kpis.approvedValue.value)} (${kpis.approvedValue.delta.label})\n` +
    `Collected: ${inr(kpis.collected.value)} (${kpis.collected.delta.label})\n` +
    `Pending: ${inr(kpis.pendingReceivable.value)} (Overdue: ${inr(aging.overdueAmount)})\n` +
    `Win Rate: ${kpis.winRatePct.value}% | Dispatched: ${kpis.dispatched.value}` +
    `${urgentLines ? `\n\n*Needs Attention:*\n${urgentLines}` : '\n\nNo urgent alerts.'}`
  );
}
