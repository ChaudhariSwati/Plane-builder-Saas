import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildReportsDashboard,
  buildWeeklySummaryWhatsApp,
  computeDeltaMetric,
  resolveDateRange,
} from '../src/lib/analytics.ts';
import { buildReportExcelSheets } from '../src/lib/excel.ts';
import { buildReportPdf } from '../src/lib/pdf.ts';

const baseData = {
  employees: [
    { id: 'e1', name: 'Amit', mobile: '9876543210', email: '', role: 'Sales', department: 'Sales', attendanceStatus: 'Available', active: true, joinedDate: '2025-01-01', createdAt: '2025-01-01T00:00:00Z' },
    { id: 'e2', name: 'Neha', mobile: '9876543211', email: '', role: 'Sales', department: 'Sales', attendanceStatus: 'Available', active: true, joinedDate: '2025-01-01', createdAt: '2025-01-01T00:00:00Z' },
  ],
  leads: [
    { id: 'l1', customerName: 'Alpha Co', mobile: '9000000001', alternateMobile: '', email: '', address: '', city: 'Lucknow', district: '', state: '', pincode: '', source: 'Call', requirementNotes: '', assignedEmployeeId: 'e1', nextFollowUpDate: '2026-12-10', followUpLogs: [], siteVisits: [], status: 'Quoted', createdAt: '2026-12-05T00:00:00Z', updatedAt: '2026-12-05T00:00:00Z' },
    { id: 'l2', customerName: 'Beta Co', mobile: '9000000002', alternateMobile: '', email: '', address: '', city: 'Noida', district: '', state: '', pincode: '', source: 'Call', requirementNotes: '', assignedEmployeeId: 'e2', nextFollowUpDate: '2026-12-30', followUpLogs: [], siteVisits: [], status: 'New', createdAt: '2026-12-10T00:00:00Z', updatedAt: '2026-12-10T00:00:00Z' },
    { id: 'l-prev', customerName: 'Alpha Co', mobile: '9000000001', alternateMobile: '', email: '', address: '', city: 'Lucknow', district: '', state: '', pincode: '', source: 'Call', requirementNotes: '', assignedEmployeeId: 'e1', nextFollowUpDate: '', followUpLogs: [], siteVisits: [], status: 'Won', createdAt: '2026-11-10T00:00:00Z', updatedAt: '2026-11-10T00:00:00Z' },
  ],
  quotes: [
    {
      id: 'q1', number: 'Q-1', date: '2026-12-06', paymentDueDate: '2026-12-12', leadId: 'l1',
      party: { name: 'Alpha Co', mobile: '9000000001', address: 'Lucknow', gstin: '' },
      items: [{ id: 'i1', cat: 'DN1-100D', desc: 'MCCB 100A', brand: 'L&T', listId: 'lt', mrp: 10000, qty: 2, disc: 0 }],
      gstRate: 18, notes: '', status: 'Approved', createdAt: '2026-12-06T00:00:00Z', updatedAt: '2026-12-06T00:00:00Z',
    },
    {
      id: 'q2', number: 'Q-2', date: '2026-12-12', leadId: 'l2',
      party: { name: 'Beta Co', mobile: '9000000002', address: 'Noida', gstin: '' },
      items: [{ id: 'i2', cat: 'XT1', desc: 'ABB MCCB', brand: 'ABB', listId: 'abb', mrp: 5000, qty: 2, disc: 0 }],
      gstRate: 18, notes: '', status: 'Sent', createdAt: '2026-12-12T00:00:00Z', updatedAt: '2026-12-12T00:00:00Z',
    },
    {
      id: 'q-prev', number: 'Q-0', date: '2026-11-10', leadId: 'l-prev',
      party: { name: 'Alpha Co', mobile: '9000000001', address: 'Lucknow', gstin: '' },
      items: [{ id: 'i0', cat: 'DN1-100D', desc: 'MCCB 100A', brand: 'L&T', listId: 'lt', mrp: 10000, qty: 1, disc: 0 }],
      gstRate: 18, notes: '', status: 'Approved', createdAt: '2026-11-10T00:00:00Z', updatedAt: '2026-11-10T00:00:00Z',
    },
  ],
  payments: [
    { id: 'p1', quoteId: 'q1', customerName: 'Alpha Co', amount: 10000, date: '2026-12-08', mode: 'UPI', reference: 'U1', milestone: 'Advance', notes: '', createdAt: '2026-12-08T00:00:00Z' },
    { id: 'p-prev', quoteId: 'q-prev', customerName: 'Alpha Co', amount: 11800, date: '2026-11-12', mode: 'UPI', reference: 'U0', milestone: 'Final', notes: '', createdAt: '2026-11-12T00:00:00Z' },
  ],
  inventory: [
    { id: 'inv1', cat: 'DN1-100D', name: 'MCCB 100A', brand: 'L&T', unit: 'Nos', stockQty: 2, reservedQty: 0, reorderLevel: 5, unitPrice: 4000, updatedAt: '' },
    { id: 'inv2', cat: 'XT1', name: 'ABB MCCB', brand: 'ABB', unit: 'Nos', stockQty: 10, reservedQty: 0, reorderLevel: 2, unitPrice: 3000, updatedAt: '' },
  ],
  dispatches: [
    {
      id: 'd1', challanNo: 'DC-1', quoteId: 'q1', customerName: 'Alpha Co', deliveryAddress: 'Lucknow',
      items: [{ id: 'dl1', cat: 'DN1-100D', desc: 'MCCB 100A', qty: 1 }],
      driverName: '', driverMobile: '', vehicleNo: '', ewayBillNo: '', ewayBillDate: '',
      dispatchDate: '2026-12-09', status: 'Dispatched', stockDeducted: true, notes: '', createdAt: '2026-12-09T00:00:00Z', updatedAt: '',
    },
  ],
  complaints: [
    {
      id: 'c1', ticketNo: 'CMP-1', customerName: 'Alpha Co', mobile: '9000000001', siteAddress: 'Lucknow',
      category: 'Tripping', priority: 'Critical', description: 'Trip', status: 'Open', sparesUsed: [],
      resolutionNotes: '', createdAt: '2026-12-20T00:00:00Z', updatedAt: '2026-12-20T00:00:00Z',
    },
  ],
};

test('resolveDateRange and computeDeltaMetric handle presets, custom ranges, and zero previous values', () => {
  const r7 = resolveDateRange('7d', '2026-12-22');
  assert.equal(r7.from, '2026-12-16');
  assert.equal(r7.to, '2026-12-22');
  assert.equal(r7.prevFrom, '2026-12-09');
  assert.equal(r7.prevTo, '2026-12-15');
  assert.equal(r7.dayCount, 7);

  const custom = resolveDateRange('custom', '2026-12-22', '2026-12-01', '2026-12-10');
  assert.equal(custom.dayCount, 10);
  assert.equal(custom.prevTo, '2026-11-30');

  assert.deepEqual(computeDeltaMetric(150, 100), { pct: 50, direction: 'up', label: '▲ 50%' });
  assert.deepEqual(computeDeltaMetric(50, 100), { pct: -50, direction: 'down', label: '▼ 50%' });
  assert.deepEqual(computeDeltaMetric(10, 0), { pct: 100, direction: 'up', label: '▲ 100%' });
  assert.deepEqual(computeDeltaMetric(0, 0), { pct: 0, direction: 'flat', label: '0%' });
});

test('buildReportsDashboard computes KPIs, comparisons, funnel, tops, aging, leaderboard, and attention items', () => {
  const dash = buildReportsDashboard(
    baseData,
    { preset: 'this_month', brand: '', staffId: '', customer: '' },
    '2026-12-22',
    Date.parse('2026-12-22T12:00:00Z'),
  );
  assert.equal(dash.kpis.leads.value, 2);
  assert.equal(dash.kpis.approvedValue.value, 23600);
  assert.equal(dash.kpis.collected.value, 10000);
  assert.equal(dash.kpis.dispatched.value, 1);
  assert.equal(dash.kpis.lowStock.value, 1);

  assert.equal(dash.funnel[0].count, 2); // Leads
  assert.equal(dash.funnel[1].count, 2); // Quoted
  assert.equal(dash.funnel[2].count, 1); // Approved
  assert.equal(dash.funnel[2].pctFromPrev, 50);

  assert.equal(dash.topCustomers[0].customer, 'Alpha Co');
  assert.equal(dash.topProducts[0].cat, 'DN1-100D');
  assert.equal(dash.staffLeaderboard[0].name, 'Amit');
  assert.equal(dash.aging.overdueCount, 1);
  assert.equal(dash.pendingBalances.length, 2);

  const attentionKeys = new Map(dash.needsAttention.map((x) => [x.key, x.count]));
  assert.equal(attentionKeys.get('overdue_payments'), 1);
  assert.equal(attentionKeys.get('low_stock'), 1);
  assert.equal(attentionKeys.get('overdue_followups'), 1);
  assert.equal(attentionKeys.get('sla_breached'), 1);

  // Brand filter narrows quotes, inventory, and balances
  const filtered = buildReportsDashboard(
    baseData,
    { preset: 'this_month', brand: 'ABB', staffId: '', customer: '' },
    '2026-12-22',
    Date.parse('2026-12-22T12:00:00Z'),
  );
  assert.equal(filtered.kpis.approvedValue.value, 0);
  assert.equal(filtered.kpis.lowStock.value, 0);
  assert.equal(filtered.pendingBalances.length, 1);
  assert.equal(filtered.pendingBalances[0].customer, 'Beta Co');
});

test('weekly WhatsApp summary, Excel sheets, and PDF export generate valid output', () => {
  const dash = buildReportsDashboard(
    baseData,
    { preset: 'this_month', brand: '', staffId: '', customer: '' },
    '2026-12-22',
    Date.parse('2026-12-22T12:00:00Z'),
  );
  const wa = buildWeeklySummaryWhatsApp(dash, 'Panel Co');
  assert.ok(wa.includes('Panel Co'));
  assert.ok(wa.includes('Needs Attention'));

  const sheets = buildReportExcelSheets(dash);
  assert.ok(sheets.kpiRows.length > 5);
  assert.ok(sheets.balanceRows.length === 3);

  const doc = buildReportPdf(dash, {
    name: 'Panel Co', address: 'Lucknow', phone: '', email: '', gstin: '', logo: '',
    terms: '', bankDetails: '', quotePrefix: 'Q-', nextQuoteNo: 1, defaultGst: 18,
  });
  const bytes = new Uint8Array(doc.output('arraybuffer'));
  assert.equal(String.fromCharCode(...bytes.slice(0, 5)), '%PDF-');
});
