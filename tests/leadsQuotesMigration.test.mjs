import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  computeNextQuoteNumber,
  leadToRow,
  quoteItemsToRows,
  quoteToRow,
  rowToLead,
  rowToQuote,
} from '../src/lib/supabaseMappers.ts';
import { quoteTotals } from '../src/lib/pricing.ts';

test('leadToRow and rowToLead round-trip all fields without data loss', () => {
  const lead = {
    id: 'l-1',
    customerName: 'Apex Switchgear',
    country: 'IN',
    mobileCountry: 'IN',
    mobile: '9876543210',
    alternateCountry: 'IN',
    alternateMobile: '9876543211',
    email: 'sales@apex.in',
    address: 'Plot 7, MIDC',
    city: 'Pune',
    district: 'Pune',
    state: 'Maharashtra',
    pincode: '411001',
    source: 'Referral',
    requirementNotes: 'PCC panel',
    assignedEmployeeId: 'emp-1',
    nextFollowUpDate: '2026-12-30',
    followUpLogs: [{ id: 'f1', date: '2026-12-26', action: 'Scheduled', outcome: 'Pending', note: 'Call back', createdAt: '2026-12-26T00:00:00Z' }],
    siteVisits: [],
    status: 'Follow-Up Scheduled',
    createdAt: '2026-12-20T00:00:00Z',
    updatedAt: '2026-12-26T00:00:00Z',
  };

  const row = leadToRow(lead, 'comp-1', 'user-1');
  assert.equal(row.company_id, 'comp-1');
  assert.equal(row.created_by, 'user-1');
  assert.equal(row.customer_name, 'Apex Switchgear');

  const back = rowToLead(row);
  assert.deepEqual(back, lead);
});

test('quoteToRow, quoteItemsToRows, and rowToQuote preserve exact totals, order, and sections', () => {
  const quote = {
    id: 'q-1',
    number: 'Q-0007',
    date: '2026-12-26',
    validUntil: '2027-01-10',
    paymentDueDate: '2027-01-25',
    party: { name: 'Sharma Electricals', mobile: '9876543210', address: 'Lucknow', gstin: '09AAACH7409R1ZZ' },
    items: [
      { id: 'sec-1', kind: 'section', cat: '', desc: 'Incomer', brand: '', listId: '', mrp: 0, qty: 0, disc: 0 },
      { id: 'it-1', cat: 'DN1-100D', desc: 'MCCB 100A 4P', brand: 'L&T', listId: 'lt', mrp: 12000, qty: 2, disc: 50, unit: 'Nos', hsn: '8536' },
      { id: 'it-2', cat: 'CUSTOM', desc: 'Panel Box', brand: 'Custom', listId: '', mrp: 15000, qty: 1, disc: 10, unit: 'Set', hsn: '8537', custom: true },
    ],
    gstRate: 18,
    taxType: 'cgst_sgst',
    terms: 'Net 30',
    notes: 'Urgent',
    status: 'Approved',
    reservedByCat: { 'DN1-100D': 2 },
    revisionGroupId: 'q-1',
    revisionNo: 0,
    createdAt: '2026-12-26T00:00:00Z',
    updatedAt: '2026-12-26T00:00:00Z',
  };

  const qRow = quoteToRow(quote, 'comp-1', 'user-1', '09XYZAB1234C1Z1');
  const expected = quoteTotals(quote);
  assert.equal(qRow.company_id, 'comp-1');
  assert.equal(qRow.created_by, 'user-1');
  assert.equal(qRow.mrp_total, expected.mrpTotal);
  assert.equal(qRow.discount_total, expected.discount);
  assert.equal(qRow.net_total, expected.net);
  assert.equal(qRow.grand_total, expected.grand);

  const itemRows = quoteItemsToRows(quote, 'comp-1', 'user-1');
  assert.equal(itemRows.length, 3);
  assert.equal(itemRows[0].position, 0);
  assert.equal(itemRows[0].kind, 'section');
  assert.equal(itemRows[2].position, 2);
  assert.equal(itemRows[2].custom, true);

  // Reverse row order before reconstructing to ensure sorting by position
  const roundTrip = rowToQuote(qRow, [...itemRows].reverse());
  assert.deepEqual(quoteTotals(roundTrip), expected);
  assert.equal(roundTrip.items[0].kind, 'section');
  assert.equal(roundTrip.items[1].cat, 'DN1-100D');
  assert.equal(roundTrip.items[2].custom, true);
});

test('computeNextQuoteNumber avoids collisions across existing numbers and revisions', () => {
  assert.equal(computeNextQuoteNumber([], 'Q-', 1), 'Q-0001');
  assert.equal(computeNextQuoteNumber(['Q-0001', 'Q-0003', 'Q-0003 R1', 'Q-0009 R2'], 'Q-', 1), 'Q-0010');
  assert.equal(computeNextQuoteNumber(['INV-0005'], 'Q-', 4), 'Q-0004');
});

test('leads/quotes migration enforces RLS, admin/sales write role, and revokes anon', () => {
  const sql = fs.readFileSync(
    new URL('../supabase/migrations/20261226000000_leads_quotes.sql', import.meta.url),
    'utf8',
  );
  for (const tbl of ['leads', 'quotes', 'quote_items', 'company_counters']) {
    assert.ok(sql.includes(`alter table public.${tbl} enable row level security;`));
    assert.ok(sql.includes(`revoke all on public.${tbl} from public, anon;`));
    assert.ok(sql.includes(`grant select, insert, update, delete on public.${tbl} to authenticated, service_role;`));
  }
  assert.ok(sql.includes('can_write_sales()'));
  assert.ok(sql.includes('idx_quotes_company_number_unique'));
  assert.ok(sql.includes('next_quote_number'));
  assert.ok(sql.includes('company_id uuid not null'));
  assert.ok(sql.includes('created_by uuid'));
});
