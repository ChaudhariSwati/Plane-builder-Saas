import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildSalesOrderFromQuote,
  computeNextOrderNumber,
  customerToRow,
  quoteToRow,
  rowToCustomer,
  rowToQuote,
  rowToSalesOrder,
  salesOrderToRow,
} from '../src/lib/supabaseMappers.ts';
import { canAccessRoute } from '../src/lib/auth.ts';

test('customer mappers round-trip and preserve legacy quotes without customer_id', () => {
  const cust = {
    id: 'cust-1',
    name: 'Apex Switchgear',
    mobile: '9876543210',
    gstin: '09aaach7409r1zz',
    address: 'Sector 63, Noida',
    createdAt: '2026-12-30T10:00:00Z',
    updatedAt: '2026-12-30T10:00:00Z',
  };
  const dbRow = customerToRow(cust, 'co-1', 'u-1');
  assert.equal(dbRow.gstin, '09AAACH7409R1ZZ');
  assert.deepEqual(rowToCustomer(dbRow), { ...cust, gstin: '09AAACH7409R1ZZ' });

  const qRow = quoteToRow(
    {
      id: 'q1',
      number: 'Q-0001',
      date: '2026-12-30',
      customerId: 'cust-1',
      party: { name: 'Apex', mobile: '9876543210', address: 'Noida', gstin: '' },
      items: [],
      gstRate: 18,
      notes: '',
      status: 'Approved',
      createdAt: '2026-12-30T10:00:00Z',
      updatedAt: '2026-12-30T10:00:00Z',
    },
    'co-1',
    'u-1',
  );
  assert.equal(qRow.customer_id, 'cust-1');
  assert.equal(rowToQuote(qRow, []).customerId, 'cust-1');

  const legacyRow = { ...qRow };
  delete legacyRow.customer_id;
  assert.equal('customerId' in rowToQuote(legacyRow, []), false);
});

test('buildSalesOrderFromQuote snapshots items and totals so later quote edits do not mutate the order', () => {
  const quote = {
    id: 'q-100',
    number: 'Q-0100',
    date: '2026-12-28',
    customerId: 'cust-1',
    party: { name: 'Delta Panels', mobile: '9988776655', address: 'Pune', gstin: '' },
    items: [
      { id: 'i1', cat: 'MCB-1', desc: '16A MCB', brand: 'L&T', listId: 'l1', mrp: 1000, qty: 2, disc: 10 },
    ],
    gstRate: 18,
    taxType: 'cgst_sgst',
    terms: 'Net 15',
    notes: 'Urgent',
    status: 'Approved',
    createdAt: '2026-12-28T10:00:00Z',
    updatedAt: '2026-12-28T10:00:00Z',
  };

  const order = buildSalesOrderFromQuote(quote, {
    id: 'so-1',
    orderNumber: computeNextOrderNumber(['SO-0001', 'SO-0004']),
    orderDate: '2026-12-30',
    nowISO: '2026-12-30T12:00:00Z',
  });
  assert.equal(order.orderNumber, 'SO-0005');
  assert.equal(order.quoteId, 'q-100');
  assert.equal(order.customerId, 'cust-1');
  assert.equal(order.status, 'Open');
  assert.equal(order.netTotal, 1800);
  assert.equal(order.grandTotal, 2124);

  // Mutate source quote after conversion — order snapshot must stay unchanged
  quote.items[0].qty = 99;
  quote.party.name = 'Changed Name';
  assert.equal(order.items[0].qty, 2);
  assert.equal(order.party.name, 'Delta Panels');

  const roundTripped = rowToSalesOrder(salesOrderToRow(order, 'co-1', 'u-1'));
  assert.equal(roundTripped.orderNumber, 'SO-0005');
  assert.equal(roundTripped.grandTotal, 2124);
  assert.equal(roundTripped.items[0].qty, 2);
});

test('route permissions and SQL migrations enforce RLS, unique quote_id, and no anon access', () => {
  assert.equal(canAccessRoute('admin', '/customers'), true);
  assert.equal(canAccessRoute('sales', '/customers'), true);
  assert.equal(canAccessRoute('store', '/customers'), false);
  assert.equal(canAccessRoute('technician', '/customers'), false);

  assert.equal(canAccessRoute('admin', '/orders'), true);
  assert.equal(canAccessRoute('sales', '/orders/so-1'), true);
  assert.equal(canAccessRoute('store', '/orders/so-1'), true);
  assert.equal(canAccessRoute('technician', '/orders'), false);

  const custSql = fs.readFileSync(
    new URL('../supabase/migrations/20261230000000_customers.sql', import.meta.url),
    'utf8',
  );
  assert.ok(custSql.includes('alter table public.customers enable row level security;'));
  assert.ok(custSql.includes('revoke all on public.customers from public, anon;'));
  assert.ok(custSql.includes('add column if not exists customer_id text'));

  const soSql = fs.readFileSync(
    new URL('../supabase/migrations/20261230010000_sales_orders.sql', import.meta.url),
    'utf8',
  );
  assert.ok(soSql.includes('quote_id text not null unique'));
  assert.ok(soSql.includes('alter table public.sales_orders enable row level security;'));
  assert.ok(soSql.includes('revoke all on public.sales_orders from public, anon;'));
  assert.ok(soSql.includes("check (status in ('Open', 'In Progress', 'Completed', 'Cancelled'))"));

  // Ensure no <td className="row-actions"> remains in pages
  for (const file of ['Complaints.tsx', 'Dispatch.tsx', 'Hrms.tsx', 'Inventory.tsx', 'Payments.tsx', 'PriceLists.tsx', 'Quotes.tsx', 'Reports.tsx', 'StaffAccess.tsx', 'Customers.tsx', 'SalesOrders.tsx']) {
    const src = fs.readFileSync(new URL(`../src/pages/${file}`, import.meta.url), 'utf8');
    assert.ok(!src.includes('<td className="row-actions">'), `${file} still has row-actions on <td>`);
  }
});
