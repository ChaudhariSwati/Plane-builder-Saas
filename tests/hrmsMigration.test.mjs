import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  attendanceToRow,
  employeeToRow,
  holidayToRow,
  leaveRequestToRow,
  rowToAttendance,
  rowToEmployee,
  rowToHoliday,
  rowToLeaveRequest,
} from '../src/lib/supabaseMappers.ts';

test('HRMS row mappers round-trip employees, shifts, attendance, leaves, and holidays', () => {
  const emp = {
    id: 'e-1',
    name: 'Rajesh',
    mobile: '9876543210',
    email: 'rajesh@co.in',
    role: 'Technician',
    department: 'Service',
    attendanceStatus: 'Available',
    active: true,
    joinedDate: '2025-05-01',
    shift: { startTime: '09:00', endTime: '18:00', weeklyOff: 0, graceMinutes: 10, lateLimitPerMonth: 3 },
    leaveQuota: { CL: 12, SL: 6, EL: 12 },
    createdAt: '2025-05-01T00:00:00Z',
  };
  const eRow = employeeToRow(emp, 'comp-1', 'user-1', 'prof-1');
  assert.equal(eRow.company_id, 'comp-1');
  assert.equal(eRow.profile_id, 'prof-1');
  assert.deepEqual(rowToEmployee(eRow), emp);

  const att = {
    id: 'a-1',
    employeeId: 'e-1',
    date: '2026-12-26',
    status: 'On Site',
    checkIn: '09:05',
    checkOut: '18:30',
    notes: 'Site visit',
    linkedLeadId: 'l-1',
    editedBy: 'Admin',
    editedAt: '2026-12-26T14:00:00Z',
    editHistory: [{ editedBy: 'Admin', editedAt: '2026-12-26T14:00:00Z', summary: 'Updated check-out' }],
    createdAt: '2026-12-26T03:35:00Z',
    updatedAt: '2026-12-26T14:00:00Z',
  };
  const aRow = attendanceToRow(att, 'comp-1', 'user-1');
  assert.equal(aRow.company_id, 'comp-1');
  assert.deepEqual(rowToAttendance(aRow), att);

  const lv = {
    id: 'lv-1',
    employeeId: 'e-1',
    type: 'CL',
    fromDate: '2026-12-28',
    toDate: '2026-12-29',
    days: 2,
    reason: 'Personal',
    status: 'Pending',
    createdAt: '2026-12-26T00:00:00Z',
  };
  const lRow = leaveRequestToRow(lv, 'comp-1', 'user-1');
  assert.deepEqual(rowToLeaveRequest(lRow), lv);

  const hol = { id: 'h-1', date: '2026-12-25', name: 'Christmas' };
  const hRow = holidayToRow(hol, 'comp-1', 'user-1');
  assert.deepEqual(rowToHoliday(hRow), hol);
});

test('HRMS migration enforces RLS, profile linking, one attendance/day, and revokes anon', () => {
  const sql = fs.readFileSync(
    new URL('../supabase/migrations/20261226030000_hrms.sql', import.meta.url),
    'utf8',
  );
  for (const tbl of ['employees', 'attendance', 'leave_requests', 'holidays']) {
    assert.ok(sql.includes(`alter table public.${tbl} enable row level security;`));
    assert.ok(sql.includes(`revoke all on public.${tbl} from public, anon;`));
    assert.ok(sql.includes(`grant select, insert, update, delete on public.${tbl} to authenticated, service_role;`));
  }
  assert.ok(sql.includes('link_employee_profile()'));
  assert.ok(sql.includes('is_own_employee(text)'));
  assert.ok(sql.includes('unique (company_id, employee_id, date)'));
  assert.ok(sql.includes('profile_id uuid references public.profiles'));
  assert.ok(sql.includes('is_company_admin()'));
});
