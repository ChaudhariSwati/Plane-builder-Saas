import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyInventoryDelta,
  availableStock,
  buildComplaintCustomerUpdate,
  buildDashboardAnalytics,
  buildDashboardData,
  buildPartyFromLead,
  buildPaymentAgingBuckets,
  buildReportsSummary,
  buildWhatsAppPaymentReminder,
  checkComplaintWarranty,
  checkDispatchStockShortages,
  collectNotifications,
  collectSavedParties,
  createQuoteRevision,
  filterNotificationsForRole,
  filterSavedParties,
  filterUnreadNotifications,
  findDuplicatePaymentReferences,
  followUpUrgency,
  getComplaintSlaStatus,
  getEwayBillStatus,
  getLatestRevisionQuotes,
  getNotificationTabsForRole,
  getQuotePaymentDueDate,
  getQuoteRevisionChain,
  getRepeatComplaintCount,
  isLowStock,
  isQuoteReadOnly,
  markFollowUpDone,
  nextDispatchStatus,
  pruneDismissedNotifications,
  quoteDispatchProgress,
  quoteOverdueDays,
  quotePaymentSummary,
  reconcileQuoteStockReservation,
  remainingQuoteItemsToDispatch,
  rescheduleFollowUp,
  searchWorkspace,
  stockValueByBrand,
  suggestReorderQty,
} from '../src/lib/operations.ts';
import { validateQuoteForAction } from '../src/lib/validation.ts';
import { validateBackupPayload } from '../src/services/storage.ts';

const sampleQuote = {
  id: 'q1',
  number: 'Q-0001',
  date: '2026-12-10',
  party: { name: 'Sharma Electricals', mobile: '9876543210', address: 'Lucknow', gstin: '' },
  items: [
    { id: 'i1', cat: 'DN1-100D', desc: 'MCCB 100A 4P', brand: 'L&T', listId: 'lt', mrp: 10000, qty: 2, disc: 50 },
  ],
  gstRate: 18,
  notes: '',
  status: 'Approved',
  createdAt: '2026-12-10T00:00:00Z',
  updatedAt: '2026-12-10T00:00:00Z',
};

const sampleLead = {
  id: 'l1',
  customerName: 'Suryoday Panels',
  mobile: '9988776655',
  alternateMobile: '',
  email: 'ops@suryoday.in',
  address: 'Plot 14, Industrial Area',
  city: 'Lucknow',
  district: 'Lucknow',
  state: 'Uttar Pradesh',
  pincode: '226001',
  source: 'Walk-in',
  requirementNotes: '400A PCC panel',
  assignedEmployeeId: 'e1',
  nextFollowUpDate: '2026-12-09',
  followUpLogs: [],
  siteVisits: [
    {
      id: 'sv1',
      scheduledDate: '2026-12-11',
      scheduledTime: '11:00',
      engineerId: 'e1',
      address: 'Plot 14, Lucknow',
      panelSpec: '400A PCC',
      loadRequirement: '250 kW',
      notes: '',
      status: 'Scheduled',
    },
  ],
  status: 'New',
  createdAt: '2026-12-08T00:00:00Z',
  updatedAt: '2026-12-08T00:00:00Z',
};

test('quotePaymentSummary tracks unpaid, partial, and paid balances', () => {
  // 2 * 10000 * 0.5 = 10000 + 18% GST = 11800
  const unpaid = quotePaymentSummary(sampleQuote, []);
  assert.deepEqual(unpaid, { orderTotal: 11800, totalPaid: 0, balanceDue: 11800, status: 'Unpaid' });

  const partial = quotePaymentSummary(sampleQuote, [
    {
      id: 'p1',
      quoteId: 'q1',
      customerName: 'Sharma Electricals',
      amount: 5000,
      date: '2026-12-11',
      mode: 'UPI',
      reference: 'UTR123',
      milestone: 'Advance',
      notes: '',
      createdAt: '2026-12-11T00:00:00Z',
    },
  ]);
  assert.deepEqual(partial, { orderTotal: 11800, totalPaid: 5000, balanceDue: 6800, status: 'Partially Paid' });

  const paid = quotePaymentSummary(sampleQuote, [
    {
      id: 'p1',
      quoteId: 'q1',
      customerName: 'Sharma Electricals',
      amount: 11800,
      date: '2026-12-11',
      mode: 'NEFT/RTGS',
      reference: 'NEFT99',
      milestone: 'Final',
      notes: '',
      createdAt: '2026-12-11T00:00:00Z',
    },
  ]);
  assert.deepEqual(paid, { orderTotal: 11800, totalPaid: 11800, balanceDue: 0, status: 'Paid' });
});

test('lead follow-up reschedule, mark done, and party conversion preserve history', () => {
  assert.equal(followUpUrgency(sampleLead, '2026-12-11'), 'overdue');

  const rescheduled = rescheduleFollowUp(sampleLead, '2026-12-13', 'Customer asked to call Saturday', 'e1', '2026-12-11T10:00:00Z');
  assert.equal(rescheduled.nextFollowUpDate, '2026-12-13');
  assert.equal(rescheduled.status, 'Follow-Up Scheduled');
  assert.equal(rescheduled.followUpLogs.length, 1);
  assert.equal(rescheduled.followUpLogs[0].action, 'Rescheduled');

  const done = markFollowUpDone(rescheduled, 'Site Visit Needed', 'Approved visit', '2026-12-14', 'e1', '2026-12-11T12:00:00Z');
  assert.equal(done.status, 'Site Visit Scheduled');
  assert.equal(done.nextFollowUpDate, '2026-12-14');
  assert.equal(done.followUpLogs.length, 2);
  assert.equal(done.followUpLogs[0].action, 'Completed');

  const party = buildPartyFromLead(sampleLead);
  assert.equal(party.name, 'Suryoday Panels');
  assert.equal(party.mobile, '9988776655');
  assert.ok(party.address.includes('Lucknow'));
  assert.ok(party.address.includes('226001'));
});

test('inventory helpers and partial dispatch calculation work accurately', () => {
  const item = {
    id: 'inv1',
    cat: 'DN1-100D',
    name: 'MCCB 100A',
    brand: 'L&T',
    unit: 'Nos',
    stockQty: 5,
    reservedQty: 2,
    reorderLevel: 3,
    unitPrice: 5000,
    updatedAt: '2026-12-10T00:00:00Z',
  };
  assert.equal(availableStock(item), 3);
  assert.equal(isLowStock(item), true);

  const reduced = applyInventoryDelta(item, -10);
  assert.equal(reduced.stockQty, 0);

  const dispatches = [
    {
      id: 'd1',
      challanNo: 'DC-0001',
      quoteId: 'q1',
      customerName: 'Sharma Electricals',
      deliveryAddress: 'Lucknow',
      items: [{ id: 'dl1', inventoryItemId: 'inv1', cat: 'DN1-100D', desc: 'MCCB 100A 4P', qty: 1 }],
      driverName: 'Ramesh',
      driverMobile: '9000011111',
      vehicleNo: 'UP32AB1234',
      ewayBillNo: 'EWB101',
      ewayBillDate: '2026-12-11',
      dispatchDate: '2026-12-11',
      status: 'Dispatched',
      stockDeducted: true,
      notes: '',
      createdAt: '2026-12-11T00:00:00Z',
      updatedAt: '2026-12-11T00:00:00Z',
    },
  ];
  const remaining = remainingQuoteItemsToDispatch(sampleQuote, dispatches, [item]);
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].qty, 1);
  assert.equal(remaining[0].inventoryItemId, 'inv1');
});

test('global search, notifications, and reports aggregate across modules', () => {
  const invItem = {
    id: 'inv1',
    cat: 'DN1-100D',
    name: 'MCCB 100A',
    brand: 'L&T',
    unit: 'Nos',
    stockQty: 1,
    reservedQty: 0,
    reorderLevel: 2,
    unitPrice: 5000,
    updatedAt: '2026-12-10T00:00:00Z',
  };
  const comp = {
    id: 'c1',
    ticketNo: 'CMP-0001',
    customerName: 'Suryoday Panels',
    mobile: '9988776655',
    siteAddress: 'Lucknow',
    category: 'Tripping',
    priority: 'High',
    description: 'Relay tripping on load',
    status: 'Open',
    sparesUsed: [],
    resolutionNotes: '',
    createdAt: '2026-12-11T00:00:00Z',
    updatedAt: '2026-12-11T00:00:00Z',
  };
  const emp = {
    id: 'e1',
    name: 'Amit Verma',
    mobile: '9111122222',
    email: 'amit@panel.in',
    role: 'Admin',
    department: 'Management',
    attendanceStatus: 'Available',
    active: true,
    joinedDate: '2025-01-01',
    createdAt: '2025-01-01T00:00:00Z',
  };

  const hits = searchWorkspace('Lucknow', {
    leads: [sampleLead],
    quotes: [sampleQuote],
    dispatches: [],
    complaints: [comp],
    employees: [emp],
  });
  assert.equal(hits.length, 3);

  const overdueQuote = { ...sampleQuote, paymentDueDate: '2026-12-08' };
  const slaBreachedComp = { ...comp, createdAt: '2026-12-09T00:00:00Z' }; // High SLA 24h breached on Dec 11
  const alerts = collectNotifications(
    { leads: [sampleLead], quotes: [overdueQuote], payments: [], inventory: [invItem], complaints: [slaBreachedComp] },
    '2026-12-11',
    '2026-12-11T12:00:00Z',
  );
  assert.equal(alerts.length, 4);
  assert.deepEqual(new Set(alerts.map((a) => a.category)), new Set(['followup', 'inventory', 'complaint', 'payment']));

  const summary = buildReportsSummary(
    { leads: [sampleLead], quotes: [sampleQuote], payments: [], inventory: [invItem], dispatches: [], complaints: [comp], employees: [emp] },
    '2026-12-11',
  );
  assert.equal(summary.totalLeads, 1);
  assert.equal(summary.overdueFollowUps, 1);
  assert.equal(summary.scheduledSiteVisits, 1);
  assert.equal(summary.approvedQuotes, 1);
  assert.equal(summary.totalReceivable, 11800);
  assert.equal(summary.lowStockCount, 1);
  assert.equal(summary.openComplaints, 1);
  assert.equal(summary.activeEmployees, 1);
});

test('validateBackupPayload rejects malformed JSON backups and accepts valid IndexedDB snapshots', () => {
  assert.equal(validateBackupPayload(null).ok, false);
  assert.equal(validateBackupPayload({ dbName: 'other', version: 1, stores: {} }).ok, false);
  assert.equal(validateBackupPayload({ dbName: 'quotedesk', version: 1, stores: { unknown: [] } }).ok, false);
  assert.equal(
    validateBackupPayload({ dbName: 'quotedesk', version: 1, stores: { quotes: [{ key: 'q1', value: {} }] } }).ok,
    false,
  );

  const valid = validateBackupPayload({
    dbName: 'quotedesk',
    version: 1,
    exportedAt: '2026-12-14T00:00:00Z',
    stores: {
      kv: [{ key: 'profile', value: { name: 'Panel Co' } }],
      quotes: [{ key: 'q1', value: sampleQuote }],
    },
  });
  assert.equal(valid.ok, true);
  if (valid.ok) assert.equal(valid.recordCount, 2);
});

test('reconcileQuoteStockReservation reserves on Approved and releases on partial dispatch or Rejection', () => {
  const inv = [
    {
      id: 'inv1',
      cat: 'DN1-100D',
      name: 'MCCB 100A 4P',
      brand: 'L&T',
      unit: 'Nos',
      stockQty: 10,
      reservedQty: 0,
      reorderLevel: 2,
      unitPrice: 5000,
      updatedAt: '2026-12-10T00:00:00Z',
    },
  ];

  // 1. Reserve 2 units when Approved
  const r1 = reconcileQuoteStockReservation(sampleQuote, undefined, [], inv, '2026-12-14T00:00:00Z');
  assert.deepEqual(r1.nextReservedByCat, { 'DN1-100D': 2 });
  assert.equal(r1.updatedInventory[0].reservedQty, 2);
  assert.equal(availableStock(r1.updatedInventory[0]), 8);

  // 2. Partial dispatch of 1 unit releases 1 unit of reservation
  const partialDispatch = [
    {
      id: 'd1',
      challanNo: 'DC-0001',
      quoteId: 'q1',
      customerName: 'Sharma Electricals',
      deliveryAddress: 'Lucknow',
      items: [{ id: 'dl1', inventoryItemId: 'inv1', cat: 'DN1-100D', desc: 'MCCB 100A 4P', qty: 1 }],
      driverName: 'Ramesh',
      driverMobile: '9000011111',
      vehicleNo: 'UP32AB1234',
      ewayBillNo: '',
      ewayBillDate: '',
      dispatchDate: '2026-12-14',
      status: 'Dispatched',
      stockDeducted: true,
      notes: '',
      createdAt: '2026-12-14T00:00:00Z',
      updatedAt: '2026-12-14T00:00:00Z',
    },
  ];
  const invAfterDeduct = [{ ...r1.updatedInventory[0], stockQty: 9 }];
  const r2 = reconcileQuoteStockReservation(sampleQuote, r1.nextReservedByCat, partialDispatch, invAfterDeduct);
  assert.deepEqual(r2.nextReservedByCat, { 'DN1-100D': 1 });
  assert.equal(r2.updatedInventory[0].reservedQty, 1);
  assert.equal(availableStock(r2.updatedInventory[0]), 8);

  // 3. Rejecting the quote releases the remaining 1 reserved unit
  const rejectedQuote = { ...sampleQuote, status: 'Rejected' };
  const r3 = reconcileQuoteStockReservation(rejectedQuote, r2.nextReservedByCat, partialDispatch, r2.updatedInventory);
  assert.deepEqual(r3.nextReservedByCat, {});
  assert.equal(r3.updatedInventory[0].reservedQty, 0);
  assert.equal(availableStock(r3.updatedInventory[0]), 9);
});

test('buildDashboardData computes consistent KPIs and sorted operational lists dynamically', () => {
  const leads = [
    { id: 'l1', customerName: 'Beta', mobile: '9999999991', alternateMobile: '', email: '', address: '', city: 'Kanpur', district: 'Kanpur Nagar', state: 'Uttar Pradesh', pincode: '', source: 'Call', requirementNotes: '', nextFollowUpDate: '2026-12-17', followUpLogs: [], siteVisits: [], status: 'Follow-Up Scheduled', createdAt: '', updatedAt: '' },
    { id: 'l2', customerName: 'Alpha', mobile: '9999999992', alternateMobile: '', email: '', address: '', city: 'Lucknow', district: 'Lucknow', state: 'Uttar Pradesh', pincode: '', source: 'Call', requirementNotes: '', nextFollowUpDate: '2026-12-15', followUpLogs: [], siteVisits: [], status: 'New', createdAt: '', updatedAt: '' },
    { id: 'l3', customerName: 'Won Lead', mobile: '9999999993', alternateMobile: '', email: '', address: '', city: 'Varanasi', district: 'Varanasi', state: 'Uttar Pradesh', pincode: '', source: 'Call', requirementNotes: '', nextFollowUpDate: '2026-12-15', followUpLogs: [], siteVisits: [], status: 'Won', createdAt: '', updatedAt: '' },
  ];
  const quotes = [
    sampleQuote, // total = 2 * 5000 * 1.18 = 11800
    { ...sampleQuote, id: 'q2', number: 'Q-0002', status: 'Rejected' }, // excluded
  ];
  const payments = [{ id: 'p1', quoteId: 'q1', customerName: 'Sharma Electricals', amount: 1800, date: '2026-12-16', mode: 'UPI', reference: '', milestone: 'Advance', notes: '', createdAt: '' }];
  const inventory = [
    { id: 'i1', cat: 'MCB-16A', name: 'MCB 16A', unit: 'Nos', stockQty: 4, reservedQty: 2, reorderLevel: 5, unitPrice: 200, updatedAt: '' },
    { id: 'i2', cat: 'MCCB-100', name: 'MCCB 100A', unit: 'Nos', stockQty: 1, reservedQty: 0, reorderLevel: 3, unitPrice: 4000, updatedAt: '' },
    { id: 'i3', cat: 'CAB-4C', name: 'Cable 4C', unit: 'Mtr', stockQty: 50, reservedQty: 0, reorderLevel: 10, unitPrice: 120, updatedAt: '' },
  ];
  const complaints = [
    { id: 'c1', ticketNo: 'CMP-1', customerName: 'A', mobile: '', category: 'Delivery delay', description: '', priority: 'Medium', status: 'Open', createdAt: '2026-12-10T00:00:00Z', updatedAt: '' },
    { id: 'c2', ticketNo: 'CMP-2', customerName: 'B', mobile: '', category: 'Panel tripping', description: '', priority: 'Critical', status: 'In Progress', createdAt: '2026-12-11T00:00:00Z', updatedAt: '' },
    { id: 'c3', ticketNo: 'CMP-3', customerName: 'C', mobile: '', category: 'Closed item', description: '', priority: 'High', status: 'Resolved', createdAt: '2026-12-12T00:00:00Z', updatedAt: '' },
  ];

  const dash = buildDashboardData({ leads, quotes, payments, inventory, complaints }, '2026-12-17');
  assert.deepEqual(dash.dueFollowUps.map((x) => [x.lead.id, x.urgency]), [['l2', 'overdue'], ['l1', 'today']]);
  assert.equal(dash.pendingPayments.length, 1);
  assert.equal(dash.totalPendingAmount, 10000);
  assert.deepEqual(dash.lowStock.map((i) => i.id), ['i2', 'i1']);
  assert.deepEqual(dash.openComplaints.map((c) => c.id), ['c2', 'c1']);

  const analytics = buildDashboardAnalytics({ leads, quotes, payments, inventory, complaints }, '2026-12-17');
  assert.equal(analytics.dailyTrend.length, 7);
  assert.equal(analytics.dailyTrend[6].date, '2026-12-17');
  assert.equal(analytics.dailyTrend[5].collected, 1800);
  assert.deepEqual(analytics.receivables, { collected: 1800, pending: 10000, collectionRatePct: 15 });
  assert.deepEqual(analytics.stockHealth, { healthy: 1, low: 2, outOfStock: 0, total: 3 });
  assert.deepEqual(analytics.complaintPriority, { critical: 1, high: 0, medium: 1, low: 0, total: 2 });
  assert.deepEqual(analytics.leadBreakdown, { overdue: 1, today: 1, upcoming: 0, closed: 1 });
});

test('quote revisions chain R0 -> R1 -> R2, lock earlier revisions, and count only latest in reports/payments/dashboard', () => {
  const baseQ = {
    ...sampleQuote,
    id: 'q2',
    number: 'Q-0002',
    status: 'Approved',
    items: [
      { id: 'sec1', kind: 'section', cat: '', desc: 'Incomer', brand: '', listId: '', mrp: 0, qty: 0, disc: 0 },
      { id: 'i1', cat: 'DN1-100D', desc: 'MCCB 100A 4P', brand: 'L&T', listId: 'lt', mrp: 10000, qty: 2, disc: 50 }, // 10,000 + 18% GST = 11,800
    ],
  };

  const { nextQuote: r1, supersededPrev: r0After } = createQuoteRevision(baseQ, [baseQ], '2026-12-11T00:00:00Z', '2026-12-11');
  assert.equal(r1.number, 'Q-0002 R1');
  assert.equal(r1.revisionNo, 1);
  assert.equal(r1.parentQuoteId, 'q2');
  assert.equal(r0After.supersededByQuoteId, r1.id);

  // Add second item in R1: +5,900 incl GST -> R1 grand = 17,700
  const r1Edited = {
    ...r1,
    status: 'Approved',
    items: [
      ...r1.items,
      { id: 'i2', cat: 'DN1-63D', desc: 'MCCB 63A', brand: 'L&T', listId: 'lt', mrp: 5000, qty: 1, disc: 0 }, // 5,000 * 1.18 = 5,900
    ],
  };
  const { nextQuote: r2Draft, supersededPrev: r1After } = createQuoteRevision(r1Edited, [r0After, r1Edited], '2026-12-12T00:00:00Z', '2026-12-12');
  assert.equal(r2Draft.number, 'Q-0002 R2');
  assert.equal(r2Draft.revisionNo, 2);
  const r2 = { ...r2Draft, status: 'Approved' };

  const allQuotes = [r0After, r1After, r2];
  assert.equal(isQuoteReadOnly(r0After, allQuotes), true);
  assert.equal(isQuoteReadOnly(r1After, allQuotes), true);
  assert.equal(isQuoteReadOnly(r2, allQuotes), false);
  assert.deepEqual(getQuoteRevisionChain('q2', allQuotes).map((q) => q.number), ['Q-0002', 'Q-0002 R1', 'Q-0002 R2']);
  assert.deepEqual(getLatestRevisionQuotes(allQuotes).map((q) => q.id), [r2.id]);

  // Payment remains linked to original R0 quoteId (`q2`), credited to latest revision R2
  const payments = [{ id: 'p1', quoteId: 'q2', amount: 5000, date: '2026-12-11', mode: 'UPI', reference: 'TXN1', notes: '', createdAt: '' }];
  const r2PaySummary = quotePaymentSummary(r2, payments, allQuotes);
  assert.equal(r2PaySummary.orderTotal, 17700);
  assert.equal(r2PaySummary.totalPaid, 5000);
  assert.equal(r2PaySummary.balanceDue, 12700);

  const report = buildReportsSummary({ quotes: allQuotes, leads: [], payments, dispatches: [], inventory: [], complaints: [], employees: [] }, '2026-12-12');
  assert.equal(report.approvedValue, 17700); // not R0 + R1 + R2
  assert.equal(report.totalReceivable, 12700);
  assert.equal(report.totalCollected, 5000);

  const dash = buildDashboardData({ leads: [], quotes: allQuotes, payments, inventory: [], complaints: [] }, '2026-12-12');
  assert.equal(dash.pendingPayments.length, 1);
  assert.equal(dash.pendingPayments[0].quote.id, r2.id);
  assert.equal(dash.totalPendingAmount, 12700);

  // Stock reservation skips section rows & superseded revisions
  const inv = [{ id: 'inv1', cat: 'DN1-100D', name: 'MCCB', unit: 'Nos', stockQty: 10, reservedQty: 0, reorderLevel: 2, unitPrice: 5000, updatedAt: '' }];
  const resSuperseded = reconcileQuoteStockReservation(r0After, undefined, [], inv, '2026-12-12T00:00:00Z');
  assert.equal(resSuperseded.updatedInventory.length, 0);
  const resLatest = reconcileQuoteStockReservation(r2, undefined, [], inv, '2026-12-12T00:00:00Z');
  assert.equal(resLatest.updatedInventory[0].reservedQty, 2);
});

test('collectSavedParties deduplicates parties from quotes/leads and filters by name or mobile', () => {
  const leads = [
    { id: 'l1', customerName: 'Alpha Panels Pvt Ltd', mobile: '9876543210', email: '', city: 'Lucknow', district: 'Lucknow', state: 'Uttar Pradesh', pincode: '226001', address: 'Plot 5', country: 'IN', source: 'Call', status: 'New', assignedTo: '', nextFollowUpDate: '', notes: '', followUpLogs: [], createdAt: '2026-12-10T00:00:00Z', updatedAt: '2026-12-10T00:00:00Z' },
  ];
  const quotes = [
    { ...sampleQuote, id: 'q1', party: { name: 'Alpha Panels Pvt Ltd', mobile: '9876543210', address: 'Plot 5, Gomti Nagar', gstin: '09ABCDE1234F1Z5' }, updatedAt: '2026-12-12T00:00:00Z' },
    { ...sampleQuote, id: 'q2', party: { name: 'Beta Switchgear', mobile: '9123456789', address: 'Noida', gstin: '' }, updatedAt: '2026-12-11T00:00:00Z' },
  ];
  const saved = collectSavedParties(quotes, leads);
  assert.equal(saved.length, 2);
  assert.equal(saved[0].gstin, '09ABCDE1234F1Z5');
  assert.deepEqual(filterSavedParties(saved, '9123').map((p) => p.name), ['Beta Switchgear']);
  assert.deepEqual(filterSavedParties(saved, 'alpha').map((p) => p.mobile), ['9876543210']);
});

test('validateQuoteForAction permits section headings without affecting product checks & validateBackupPayload preserves new fields', () => {
  const sectionOnly = {
    ...sampleQuote,
    items: [{ id: 's1', kind: 'section', cat: '', desc: 'Incomer', brand: '', listId: '', mrp: 0, qty: 0, disc: 0 }],
  };
  assert.ok(validateQuoteForAction(sectionOnly, 'save').items);

  const validWithSections = {
    ...sampleQuote,
    revisionGroupId: 'q1',
    revisionNo: 1,
    parentQuoteId: 'q0',
    validUntil: '2026-12-25',
    terms: 'Custom quote terms',
    taxType: 'CGST_SGST',
    items: [
      { id: 's1', kind: 'section', cat: '', desc: 'Incomer', brand: '', listId: '', mrp: 0, qty: 0, disc: 0 },
      ...sampleQuote.items.map((it) => ({ ...it, hsn: '8536', unit: 'Nos' })),
    ],
  };
  assert.deepEqual(validateQuoteForAction(validWithSections, 'save'), {});

  const backup = validateBackupPayload({
    dbName: 'quotedesk',
    version: 1,
    exportedAt: '2026-12-17T00:00:00Z',
    stores: {
      quotes: [{ key: validWithSections.id, value: validWithSections }],
    },
  });
  assert.equal(backup.ok, true);
  if (backup.ok) {
    assert.equal(backup.backup.stores.quotes[0].value.revisionNo, 1);
    assert.equal(backup.backup.stores.quotes[0].value.items[0].kind, 'section');
    assert.equal(backup.backup.stores.quotes[0].value.items[1].hsn, '8536');
  }
});

test('notification dismiss stays dismissed until underlying item changes', () => {
  const invItem = {
    id: 'inv1', cat: 'DN1-100D', name: 'MCCB', brand: 'L&T', unit: 'Nos',
    stockQty: 2, reservedQty: 0, reorderLevel: 5, unitPrice: 1000, updatedAt: '',
  };
  const first = collectNotifications(
    { leads: [], quotes: [], payments: [], inventory: [invItem], complaints: [] },
    '2026-12-22',
    '2026-12-22T10:00:00Z',
  );
  assert.equal(first.length, 1);

  const dismissed = { [first[0].id]: first[0].fingerprint };
  assert.equal(filterUnreadNotifications(first, dismissed).length, 0);

  // Stock drops further -> fingerprint changes -> alert reappears as unread
  const changed = collectNotifications(
    { leads: [], quotes: [], payments: [], inventory: [{ ...invItem, stockQty: 1 }], complaints: [] },
    '2026-12-22',
    '2026-12-22T10:00:00Z',
  );
  assert.equal(filterUnreadNotifications(changed, dismissed).length, 1);
  assert.deepEqual(pruneDismissedNotifications(changed, dismissed), {});
});

test('payments aging buckets, overdue days, duplicate UTR warning, and WhatsApp reminder', () => {
  const qCurrent = { ...sampleQuote, id: 'qc', date: '2026-12-10' }; // default Net 30 -> 2027-01-09
  const q0_30 = { ...sampleQuote, id: 'q30', number: 'Q-0030', date: '2026-11-01', paymentDueDate: '2026-12-10' }; // 12d overdue
  const q31_60 = { ...sampleQuote, id: 'q60', number: 'Q-0060', date: '2026-10-01', paymentDueDate: '2026-11-10' }; // 42d overdue
  const q60p = { ...sampleQuote, id: 'q90', number: 'Q-0090', date: '2026-09-01', paymentDueDate: '2026-10-01' }; // 82d overdue

  assert.equal(getQuotePaymentDueDate(qCurrent), '2027-01-09');
  assert.equal(quoteOverdueDays(q0_30, 11800, '2026-12-22'), 12);

  const rows = [qCurrent, q0_30, q31_60, q60p].map((q) => ({ quote: q, summary: quotePaymentSummary(q, []) }));
  const aging = buildPaymentAgingBuckets(rows, '2026-12-22');
  assert.equal(aging.current.count, 1);
  assert.equal(aging.bucket0_30.count, 1);
  assert.equal(aging.bucket31_60.count, 1);
  assert.equal(aging.bucket60Plus.count, 1);
  assert.equal(aging.overdueCount, 3);
  assert.equal(aging.overdueAmount, 11800 * 3);

  const dupes = findDuplicatePaymentReferences(
    [{ id: 'p1', quoteId: 'q1', customerName: 'A', amount: 1000, date: '2026-12-10', mode: 'UPI', reference: 'utr 1234', milestone: 'Advance', notes: '', createdAt: '' }],
    'UTR1234',
  );
  assert.equal(dupes.length, 1);

  const msg = buildWhatsAppPaymentReminder(q0_30, rows[1].summary, '2026-12-10', 12, 'Panel Co');
  assert.ok(msg.includes('Q-0030'));
  assert.ok(msg.includes('12 days overdue'));
  assert.ok(msg.includes('Panel Co'));
});

test('dispatch status flow, partial dispatch progress, stock shortage check, and E-Way status', () => {
  assert.equal(nextDispatchStatus('Ready'), 'Dispatched');
  assert.equal(nextDispatchStatus('Dispatched'), 'Delivered');
  assert.equal(nextDispatchStatus('Delivered'), null);

  const dispatches = [
    {
      id: 'd1', challanNo: 'DC-0001', quoteId: 'q1', customerName: 'Sharma', deliveryAddress: 'Lucknow',
      items: [{ id: 'dl1', cat: 'DN1-100D', desc: 'MCCB', qty: 1 }],
      driverName: '', driverMobile: '', vehicleNo: '', ewayBillNo: '', ewayBillDate: '',
      dispatchDate: '2026-12-20', status: 'Dispatched', stockDeducted: true, notes: '', createdAt: '', updatedAt: '',
    },
  ];
  const progress = quoteDispatchProgress(sampleQuote, dispatches);
  assert.deepEqual(progress[0], { cat: 'DN1-100D', desc: 'MCCB 100A 4P', orderedQty: 2, dispatchedQty: 1, remainingQty: 1 });

  const inv = [
    { id: 'i1', cat: 'DN1-100D', name: 'MCCB', brand: 'L&T', unit: 'Nos', stockQty: 2, reservedQty: 2, reorderLevel: 1, unitPrice: 5000, updatedAt: '' },
  ];
  // Usable stock accounts for this quote's own reservation (2 reserved for q1)
  const ownQuote = { ...sampleQuote, reservedByCat: { 'DN1-100D': 2 } };
  assert.equal(checkDispatchStockShortages([{ id: 'x', cat: 'DN1-100D', desc: 'MCCB', qty: 2 }], inv, { quote: ownQuote }).length, 0);
  assert.equal(checkDispatchStockShortages([{ id: 'x', cat: 'DN1-100D', desc: 'MCCB', qty: 3 }], inv, { quote: ownQuote })[0].shortage, 1);

  const badEwb = getEwayBillStatus('12345', '2026-12-22', Date.parse('2026-12-22T12:00:00Z'));
  assert.equal(badEwb.validFormat, false);
  const validEwb = getEwayBillStatus('123456789012', '2026-12-22', Date.parse('2026-12-22T12:00:00Z'));
  assert.equal(validEwb.validFormat, true);
  assert.equal(validEwb.isExpired, false);
  const expiredEwb = getEwayBillStatus('123456789012', '2026-12-19', Date.parse('2026-12-22T12:00:00Z'));
  assert.equal(expiredEwb.isExpired, true);
});

test('inventory reorder suggestion and stock value by brand', () => {
  const inv = [
    { id: 'i1', cat: 'DN1-100D', name: 'MCCB', brand: 'L&T', unit: 'Nos', stockQty: 2, reservedQty: 0, reorderLevel: 5, unitPrice: 4000, updatedAt: '' },
    { id: 'i2', cat: 'XT1', name: 'MCCB', brand: 'ABB', unit: 'Nos', stockQty: 4, reservedQty: 0, reorderLevel: 2, unitPrice: 3000, updatedAt: '' },
  ];
  const dispatches = [
    {
      id: 'd1', challanNo: 'DC-1', quoteId: '', customerName: 'X', deliveryAddress: '',
      items: [{ id: 'l1', inventoryItemId: 'i1', cat: 'DN1-100D', desc: 'MCCB', qty: 10 }],
      driverName: '', driverMobile: '', vehicleNo: '', ewayBillNo: '', ewayBillDate: '',
      dispatchDate: '2026-12-15', status: 'Delivered', stockDeducted: true, notes: '', createdAt: '', updatedAt: '',
    },
  ];
  const reorder = suggestReorderQty(inv[0], dispatches, '2026-12-22');
  assert.equal(reorder.recentDispatched, 10);
  assert.equal(reorder.suggestedQty, 8); // target 10 - avail 2 = 8

  const byBrand = stockValueByBrand(inv);
  assert.equal(byBrand[0].brand, 'ABB');
  assert.equal(byBrand[0].totalValue, 12000);
  assert.equal(byBrand[0].sharePct, 60);
  assert.equal(byBrand[1].brand, 'L&T');
  assert.equal(byBrand[1].totalValue, 8000);
});

test('complaints SLA countdown, warranty check, repeat flag, and customer update text', () => {
  const c1 = {
    id: 'c1', ticketNo: 'CMP-0001', customerName: 'Sharma', mobile: '9876543210',
    siteAddress: 'Lucknow', quoteId: 'q1', category: 'Tripping', priority: 'Critical',
    description: 'Trip', status: 'Open', sparesUsed: [], resolutionNotes: 'Checking relay',
    createdAt: '2026-12-22T06:00:00Z', updatedAt: '2026-12-22T06:00:00Z',
  };
  const c2 = { ...c1, id: 'c2', ticketNo: 'CMP-0002' };

  const slaOk = getComplaintSlaStatus(c1, Date.parse('2026-12-22T08:00:00Z'));
  assert.equal(slaOk.isOverdue, false);
  const slaLate = getComplaintSlaStatus(c1, Date.parse('2026-12-22T12:00:00Z'));
  assert.equal(slaLate.isOverdue, true);

  const inWar = checkComplaintWarranty(c1, [sampleQuote], [], '2026-12-22', 12);
  assert.equal(inWar.status, 'in_warranty');
  const expWar = checkComplaintWarranty(c1, [{ ...sampleQuote, date: '2025-01-01' }], [], '2026-12-22', 12);
  assert.equal(expWar.status, 'expired');

  assert.equal(getRepeatComplaintCount(c1, [c1, c2]), 1);
  const updateMsg = buildComplaintCustomerUpdate(c1, slaLate.label, 'Amit', 'Panel Co');
  assert.ok(updateMsg.includes('CMP-0001'));
  assert.ok(updateMsg.includes('Checking relay'));
  assert.ok(updateMsg.includes('Amit'));
});

test('notification centre includes all 5 alert types and respects role access', () => {
  const overdueQuote = { ...sampleQuote, id: 'q-od', paymentDueDate: '2026-12-01' };
  const lowItem = {
    id: 'inv-low', cat: 'MCB-16', name: 'MCB', brand: 'ABB', unit: 'Nos',
    stockQty: 1, reservedQty: 0, reorderLevel: 5, unitPrice: 200, updatedAt: '',
  };
  const slaComp = {
    id: 'cmp-sla', ticketNo: 'CMP-9', customerName: 'Beta', mobile: '9876543210',
    siteAddress: '', category: 'Fault', priority: 'Critical', description: 'Down',
    status: 'Open', sparesUsed: [], resolutionNotes: '',
    createdAt: '2026-12-22T00:00:00Z', updatedAt: '2026-12-22T00:00:00Z',
  };
  const lateEmp = {
    id: 'emp-1', name: 'Raj', mobile: '9876543210', email: '', role: 'Technician',
    department: 'Service', attendanceStatus: 'Available', active: true,
    joinedDate: '2025-01-01', createdAt: '2025-01-01T00:00:00Z',
    shift: { startTime: '09:00', endTime: '18:00', weeklyOff: 0, graceMinutes: 10, lateLimitPerMonth: 3 },
  };
  // Use local timestamp string (no trailing Z) so local shift check is timezone-independent
  const localNowISO = new Date(2026, 11, 22, 10, 0, 0).toISOString();
  const all = collectNotifications(
    {
      leads: [{ ...sampleLead, nextFollowUpDate: '2026-12-21' }],
      quotes: [overdueQuote],
      payments: [],
      inventory: [lowItem],
      complaints: [slaComp],
      employees: [lateEmp],
      attendance: [],
    },
    '2026-12-22',
    localNowISO,
  );
  assert.deepEqual(
    new Set(all.map((n) => n.category)),
    new Set(['payment', 'inventory', 'followup', 'complaint', 'attendance']),
  );

  // Role filtering & tabs
  assert.equal(filterNotificationsForRole(all, 'admin').length, all.length);
  assert.deepEqual(
    new Set(filterNotificationsForRole(all, 'sales').map((n) => n.category)),
    new Set(['payment', 'followup']),
  );
  assert.deepEqual(
    new Set(filterNotificationsForRole(all, 'store').map((n) => n.category)),
    new Set(['inventory']),
  );
  assert.deepEqual(
    new Set(filterNotificationsForRole(all, 'technician').map((n) => n.category)),
    new Set(['complaint']),
  );

  assert.deepEqual(
    getNotificationTabsForRole('admin').map((t) => t.key),
    ['all', 'quote', 'payment', 'inventory', 'followup', 'complaint', 'attendance'],
  );
  assert.deepEqual(getNotificationTabsForRole('sales').map((t) => t.key), ['all', 'quote', 'payment', 'followup']);
  assert.deepEqual(getNotificationTabsForRole('store').map((t) => t.key), ['all', 'inventory']);
  assert.deepEqual(getNotificationTabsForRole('technician').map((t) => t.key), ['all', 'complaint']);
});
