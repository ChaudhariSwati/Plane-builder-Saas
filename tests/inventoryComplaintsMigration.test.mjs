import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  complaintToRow,
  computeNextComplaintNumber,
  inventoryItemToRow,
  movementToRow,
  rowToComplaint,
  rowToInventoryItem,
  rowToMovement,
} from '../src/lib/supabaseMappers.ts';

test('inventoryItemToRow, movementToRow, and complaintToRow round-trip accurately', () => {
  const item = {
    id: 'inv-1',
    cat: 'DN1-100D',
    name: 'MCCB 100A 4P',
    brand: 'L&T',
    unit: 'Nos',
    stockQty: 10,
    reservedQty: 2,
    reorderLevel: 4,
    unitPrice: 4800,
    updatedAt: '2026-12-26T00:00:00Z',
  };
  const iRow = inventoryItemToRow(item, 'comp-1', 'user-1');
  assert.equal(iRow.company_id, 'comp-1');
  assert.equal(iRow.created_by, 'user-1');
  assert.deepEqual(rowToInventoryItem(iRow), item);

  const mov = {
    id: 'mov-1',
    itemId: 'inv-1',
    cat: 'DN1-100D',
    type: 'Complaint Spare',
    delta: -1,
    referenceId: 'CMP-0001',
    note: 'Replaced breaker',
    createdAt: '2026-12-26T00:00:00Z',
  };
  const mRow = movementToRow(mov, 'comp-1', 'user-1');
  assert.equal(mRow.company_id, 'comp-1');
  assert.deepEqual(rowToMovement(mRow), mov);

  const comp = {
    id: 'c-1',
    ticketNo: 'CMP-0001',
    customerName: 'Sharma',
    mobile: '9876543210',
    siteAddress: 'Lucknow',
    quoteId: 'q-1',
    dispatchId: 'd-1',
    category: 'Tripping / Fault',
    priority: 'High',
    description: 'Frequent trip',
    assignedEmployeeId: 'e-tech',
    status: 'Resolved',
    sparesUsed: [{ id: 's-1', inventoryItemId: 'inv-1', cat: 'DN1-100D', desc: 'MCCB 100A', qty: 1 }],
    sparesDeducted: true,
    resolutionNotes: 'Replaced',
    resolvedAt: '2026-12-26T02:00:00Z',
    createdAt: '2026-12-26T00:00:00Z',
    updatedAt: '2026-12-26T02:00:00Z',
  };
  const cRow = complaintToRow(comp, 'comp-1', 'user-1', 'auth-tech-uuid');
  assert.equal(cRow.assigned_user_id, 'auth-tech-uuid');
  assert.equal(cRow.spares_deducted, true);
  assert.deepEqual(rowToComplaint(cRow), comp);

  assert.equal(computeNextComplaintNumber(['CMP-0001', 'CMP-0008'], 'CMP-', 1), 'CMP-0009');
});

test('inventory/complaints migration enforces RLS, atomic non-negative stock RPC, and technician self-update', () => {
  const sql = fs.readFileSync(
    new URL('../supabase/migrations/20261226020000_inventory_complaints.sql', import.meta.url),
    'utf8',
  );
  for (const tbl of ['inventory_items', 'inventory_movements', 'complaints']) {
    assert.ok(sql.includes(`alter table public.${tbl} enable row level security;`));
    assert.ok(sql.includes(`revoke all on public.${tbl} from public, anon;`));
    assert.ok(sql.includes(`grant select, insert, update, delete on public.${tbl} to authenticated, service_role;`));
  }
  assert.ok(sql.includes('adjust_inventory_stock'));
  assert.ok(sql.includes('for update;'));
  assert.ok(sql.includes('if v_new_qty < 0 then'));
  assert.ok(sql.includes('assigned_user_id = auth.uid()'));
  assert.ok(sql.includes('can_write_store()'));
  assert.ok(sql.includes('next_complaint_number'));
});
