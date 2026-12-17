import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyInventoryDelta,
  availableStock,
  buildDashboardAnalytics,
  buildDashboardData,
  buildPartyFromLead,
  buildReportsSummary,
  collectNotifications,
  collectSavedParties,
  createQuoteRevision,
  filterSavedParties,
  followUpUrgency,
  getLatestRevisionQuotes,
  getQuoteRevisionChain,
  isLowStock,
  isQuoteReadOnly,
  markFollowUpDone,
  quotePaymentSummary,
  reconcileQuoteStockReservation,
  remainingQuoteItemsToDispatch,
  rescheduleFollowUp,
  searchWorkspace,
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

  const alerts = collectNotifications(
    { leads: [sampleLead], quotes: [sampleQuote], payments: [], inventory: [invItem], complaints: [comp] },
    '2026-12-11',
  );
  assert.equal(alerts.length, 5);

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
