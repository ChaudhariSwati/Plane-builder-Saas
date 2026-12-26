import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  computeNextDispatchNumber,
  dispatchItemsToRows,
  dispatchToRow,
  paymentToRow,
  rowToDispatch,
  rowToPayment,
} from '../src/lib/supabaseMappers.ts';
import { quotePaymentSummary, reconcileQuoteStockReservation } from '../src/lib/operations.ts';

test('paymentToRow and rowToPayment preserve exact amounts and keep quotePaymentSummary accurate', () => {
  const payment = {
    id: 'p-1',
    quoteId: 'q-1',
    customerName: 'Sharma Electricals',
    amount: 5000.5,
    date: '2026-12-26',
    mode: 'NEFT/RTGS',
    reference: 'UTR123456',
    milestone: 'Advance',
    notes: 'First tranche',
    receivedByEmployeeId: 'e-1',
    createdAt: '2026-12-26T00:00:00Z',
  };

  const row = paymentToRow(payment, 'comp-1', 'user-1');
  assert.equal(row.company_id, 'comp-1');
  assert.equal(row.created_by, 'user-1');
  assert.equal(row.amount, 5000.5);

  const roundTrip = rowToPayment(row);
  assert.deepEqual(roundTrip, payment);

  const quote = {
    id: 'q-1',
    number: 'Q-0001',
    date: '2026-12-20',
    party: { name: 'Sharma Electricals', mobile: '9876543210', address: 'Lucknow', gstin: '' },
    items: [{ id: 'i1', cat: 'DN1-100D', desc: 'MCCB', brand: 'L&T', listId: 'lt', mrp: 10000, qty: 1, disc: 0 }],
    gstRate: 18,
    notes: '',
    status: 'Approved',
    createdAt: '2026-12-20T00:00:00Z',
    updatedAt: '2026-12-20T00:00:00Z',
  };
  const summary = quotePaymentSummary(quote, [roundTrip]);
  assert.equal(summary.orderTotal, 11800);
  assert.equal(summary.totalPaid, 5000.5);
  assert.equal(summary.balanceDue, 6799.5);
  assert.equal(summary.status, 'Partially Paid');
});

test('dispatchToRow, dispatchItemsToRows, and rowToDispatch preserve stock deduction and item order', () => {
  const dispatch = {
    id: 'd-1',
    challanNo: 'DC-0004',
    quoteId: 'q-1',
    customerName: 'Sharma Electricals',
    deliveryAddress: 'Lucknow',
    items: [
      { id: 'dl-1', inventoryItemId: 'inv-1', cat: 'DN1-100D', desc: 'MCCB 100A', qty: 2 },
      { id: 'dl-2', cat: 'XT1', desc: 'MCCB 160A', qty: 1 },
    ],
    driverId: 'drv-1',
    driverName: 'Ramesh',
    driverMobile: '9876543210',
    vehicleNo: 'UP32AB1234',
    ewayBillNo: '123456789012',
    ewayBillDate: '2026-12-26',
    dispatchDate: '2026-12-26',
    status: 'Dispatched',
    stockDeducted: true,
    notes: 'Careful',
    createdAt: '2026-12-26T00:00:00Z',
    updatedAt: '2026-12-26T00:00:00Z',
  };

  const dRow = dispatchToRow(dispatch, 'comp-1', 'user-1');
  assert.equal(dRow.company_id, 'comp-1');
  assert.equal(dRow.created_by, 'user-1');
  assert.equal(dRow.stock_deducted, true);

  const iRows = dispatchItemsToRows(dispatch, 'comp-1', 'user-1');
  assert.equal(iRows.length, 2);

  const roundTrip = rowToDispatch(dRow, [...iRows].reverse());
  assert.deepEqual(roundTrip.items, dispatch.items);
  assert.equal(roundTrip.stockDeducted, true);
  assert.equal(roundTrip.ewayBillNo, '123456789012');

  const inv = [{ id: 'inv-1', cat: 'DN1-100D', name: 'MCCB 100A', brand: 'L&T', unit: 'Nos', stockQty: 3, reservedQty: 2, reorderLevel: 1, unitPrice: 5000, updatedAt: '' }];
  const quote = {
    id: 'q-1', number: 'Q-1', date: '2026-12-20', status: 'Approved',
    party: { name: 'Sharma', mobile: '', address: '', gstin: '' },
    items: [{ id: 'i1', cat: 'DN1-100D', desc: 'MCCB', brand: 'L&T', listId: 'lt', mrp: 10000, qty: 2, disc: 0 }],
    gstRate: 18, notes: '', reservedByCat: { 'DN1-100D': 2 }, createdAt: '', updatedAt: '',
  };
  const rec = reconcileQuoteStockReservation(quote, quote.reservedByCat, [roundTrip], inv);
  assert.deepEqual(rec.nextReservedByCat, {});
  assert.equal(rec.updatedInventory[0].reservedQty, 0);

  assert.equal(computeNextDispatchNumber(['DC-0001', 'DC-0005'], 'DC-', 1), 'DC-0006');
});

test('payments/dispatch migration enforces RLS, role-scoped writes, and revokes anon', () => {
  const sql = fs.readFileSync(
    new URL('../supabase/migrations/20261226010000_payments_dispatch.sql', import.meta.url),
    'utf8',
  );
  for (const tbl of ['payments', 'dispatches', 'dispatch_items']) {
    assert.ok(sql.includes(`alter table public.${tbl} enable row level security;`));
    assert.ok(sql.includes(`revoke all on public.${tbl} from public, anon;`));
    assert.ok(sql.includes(`grant select, insert, update, delete on public.${tbl} to authenticated, service_role;`));
  }
  assert.ok(sql.includes('can_write_sales()'));
  assert.ok(sql.includes('can_write_store()'));
  assert.ok(sql.includes('idx_dispatches_company_challan_unique'));
  assert.ok(sql.includes('next_dispatch_number'));
});
