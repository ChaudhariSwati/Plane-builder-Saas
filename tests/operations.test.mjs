import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyInventoryDelta,
  availableStock,
  buildPartyFromLead,
  buildReportsSummary,
  collectNotifications,
  followUpUrgency,
  isLowStock,
  markFollowUpDone,
  quotePaymentSummary,
  reconcileQuoteStockReservation,
  remainingQuoteItemsToDispatch,
  rescheduleFollowUp,
  searchWorkspace,
} from '../src/lib/operations.ts';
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
