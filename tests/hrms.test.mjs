import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendAttendanceEditLog,
  buildMonthlyAttendanceReport,
  buildMonthlyCalendar,
  calculateLeaveDays,
  clockInEmployee,
  clockOutEmployee,
  collectHrmsNotifications,
  computeAttendanceMetrics,
  computeDailyAttendanceStats,
  computeLeaveBalances,
  formatOnSiteLink,
  getEffectiveDayAttendance,
  getEmployeeShift,
  getOpenAttendanceSession,
  isAdminViewer,
} from '../src/lib/hrms.ts';
import { buildMonthlyAttendanceExcelSheets } from '../src/lib/excel.ts';
import { validateDateRange, validateTimeHHMM } from '../src/lib/validation.ts';
import { validateBackupPayload } from '../src/services/storage.ts';

const empAdmin = {
  id: 'e-admin',
  name: 'Anita Admin',
  mobile: '9876543210',
  email: 'anita@co.in',
  role: 'Admin',
  department: 'Admin',
  attendanceStatus: 'Available',
  active: true,
  joinedDate: '2025-01-01',
  createdAt: '2025-01-01T00:00:00Z',
};

const empTech = {
  id: 'e-tech',
  name: 'Raju Tech',
  mobile: '9876543211',
  email: '',
  role: 'Technician',
  department: 'Service',
  attendanceStatus: 'Available',
  active: true,
  joinedDate: '2025-02-01',
  createdAt: '2025-02-01T00:00:00Z',
  shift: { startTime: '09:00', endTime: '18:00', weeklyOff: 0, graceMinutes: 10, lateLimitPerMonth: 2 },
  leaveQuota: { CL: 10, SL: 5, EL: 8 },
};

test('validateTimeHHMM and validateDateRange reuse shared validation rules', () => {
  assert.deepEqual(validateTimeHHMM('09:30', 'Start'), { ok: true, value: '09:30' });
  assert.equal(validateTimeHHMM('25:00', 'Start').ok, false);
  assert.equal(validateTimeHHMM('9:30', 'Start').ok, false);
  assert.equal(validateTimeHHMM('', 'Start', { required: false }).ok, true);

  assert.equal(validateDateRange('2026-12-20', '2026-12-22'), null);
  assert.ok(validateDateRange('2026-12-25', '2026-12-22'));
});

test('clock in / clock out enforces one open session at a time and links On Site records', () => {
  const r1 = clockInEmployee(empTech, [], '2026-12-21', '09:05', {
    status: 'On Site',
    linkedLeadId: 'l1',
    nowISO: '2026-12-21T03:35:00Z',
  });
  assert.equal(r1.ok, true);
  if (!r1.ok) return;
  assert.equal(r1.record.linkedLeadId, 'l1');

  // Cannot open a second session before clocking out
  const r2 = clockInEmployee(empTech, [r1.record], '2026-12-22', '09:00');
  assert.equal(r2.ok, false);
  assert.ok(getOpenAttendanceSession(empTech.id, [r1.record]));

  const out = clockOutEmployee(empTech, [r1.record], '18:30', '2026-12-21T13:00:00Z');
  assert.equal(out.ok, true);
  if (!out.ok) return;
  assert.equal(out.record.checkOut, '18:30');
  assert.equal(getOpenAttendanceSession(empTech.id, [out.record]), undefined);

  const linkLabel = formatOnSiteLink(out.record, [{ id: 'l1', customerName: 'Apex Panels' }], []);
  assert.equal(linkLabel, 'Lead: Apex Panels');
});

test('computeAttendanceMetrics calculates late, half day, overtime, total hours, and edit audit logs', () => {
  // Legacy employee without shift uses default 09:30-18:30 (9h, 15m grace)
  const defShift = getEmployeeShift(empAdmin);
  assert.equal(defShift.startTime, '09:30');

  const otMetrics = computeAttendanceMetrics({ status: 'Present', checkIn: '09:50', checkOut: '20:00' }, empTech.shift);
  assert.equal(otMetrics.isLate, true);
  assert.equal(otMetrics.lateMinutes, 50);
  assert.equal(otMetrics.totalHours, 10.17);
  assert.equal(otMetrics.overtimeHours, 1.17);
  assert.equal(otMetrics.isHalfDay, false);

  const halfMetrics = computeAttendanceMetrics({ status: 'Present', checkIn: '09:00', checkOut: '13:00' }, empTech.shift);
  assert.equal(halfMetrics.isHalfDay, true);
  assert.equal(halfMetrics.isLate, false);

  const edited = appendAttendanceEditLog(
    {
      id: 'a1', employeeId: empTech.id, date: '2026-12-20', status: 'Present',
      checkIn: '09:00', checkOut: '18:00', createdAt: '', updatedAt: '',
    },
    'Anita Admin',
    'Present 09:00–18:00',
    '2026-12-22T05:00:00Z',
  );
  assert.equal(edited.editedBy, 'Anita Admin');
  assert.equal(edited.editHistory?.length, 1);
});

test('leaves, holidays, calendar, daily stats, role check, and Excel report rows', () => {
  const holidays = [{ id: 'h1', date: '2026-12-25', name: 'Christmas' }];
  // 2026-12-20 is Sunday (weeklyOff 0), 2026-12-25 is holiday -> 20..26 has 5 working days
  assert.equal(calculateLeaveDays('2026-12-20', '2026-12-26', 0, holidays), 5);

  const leaves = [
    {
      id: 'lv1', employeeId: empTech.id, type: 'CL', fromDate: '2026-12-22', toDate: '2026-12-23',
      days: 2, reason: 'Family work', status: 'Approved', createdAt: '2026-12-20T00:00:00Z',
    },
  ];
  const bal = computeLeaveBalances(empTech, leaves, '2026');
  assert.deepEqual(bal.CL, { quota: 10, used: 2, remaining: 8 });

  const att = [
    { id: 'a1', employeeId: empTech.id, date: '2026-12-21', status: 'Present', checkIn: '09:20', checkOut: '18:30', createdAt: '', updatedAt: '' },
    { id: 'a2', employeeId: empTech.id, date: '2026-12-24', status: 'Present', checkIn: '09:25', checkOut: '18:00', createdAt: '', updatedAt: '' },
  ];

  // Approved leave overrides Not Marked on 2026-12-22
  const day22 = getEffectiveDayAttendance(empTech, '2026-12-22', att, leaves, holidays);
  assert.equal(day22.status, 'On Leave');

  const day25 = getEffectiveDayAttendance(empTech, '2026-12-25', att, leaves, holidays);
  assert.equal(day25.status, 'Holiday');

  const cal = buildMonthlyCalendar(empTech, '2026-12', att, leaves, holidays);
  assert.equal(cal.length, 31);

  const stats = computeDailyAttendanceStats([empAdmin, empTech], '2026-12-22', att, leaves, holidays);
  assert.equal(stats.totalActive, 2);
  assert.equal(stats.onLeave, 1);

  assert.equal(isAdminViewer(empAdmin.id, [empAdmin, empTech]), true);
  assert.equal(isAdminViewer(empTech.id, [empAdmin, empTech]), false);

  const report = buildMonthlyAttendanceReport([empTech], '2026-12', att, leaves, holidays);
  assert.equal(report[0].lateCount, 2);
  assert.equal(report[0].onLeave, 2);
  assert.equal(report[0].holidays, 1);

  const sheets = buildMonthlyAttendanceExcelSheets('2026-12', report);
  assert.ok(sheets.summaryRows.some((r) => r[0] === 'Raju Tech'));
  assert.ok(sheets.dailyRows.length > 2);
});

test('collectHrmsNotifications emits missing clock-in, forgot clock-out, late limit, and on-leave alerts', () => {
  const att = [
    // Forgot to clock out from yesterday
    { id: 'open-1', employeeId: empTech.id, date: '2026-12-21', status: 'Present', checkIn: '09:30', createdAt: '', updatedAt: '' },
    // Second late mark in Dec hits lateLimitPerMonth=2
    { id: 'late-2', employeeId: empTech.id, date: '2026-12-18', status: 'Present', checkIn: '09:40', checkOut: '18:00', createdAt: '', updatedAt: '' },
  ];
  const leaves = [
    {
      id: 'lv-a', employeeId: empAdmin.id, type: 'SL', fromDate: '2026-12-22', toDate: '2026-12-22',
      days: 1, reason: 'Fever', status: 'Approved', createdAt: '',
    },
  ];
  const alerts = collectHrmsNotifications(
    { employees: [empAdmin, empTech], attendance: att, leaveRequests: leaves, holidays: [] },
    '2026-12-22',
    '10:15',
  );
  const ids = alerts.map((a) => a.id);
  assert.ok(ids.includes('hrms-leave-e-admin-2026-12-22'));
  assert.ok(ids.includes('hrms-missing-in-e-tech-2026-12-22'));
  assert.ok(ids.includes('hrms-open-open-1'));
  assert.ok(ids.includes('hrms-late-limit-e-tech-2026-12'));

  // Old backups without HRMS kv keys still pass validation
  const oldBackup = validateBackupPayload({
    dbName: 'quotedesk',
    version: 1,
    exportedAt: '2026-12-01T00:00:00Z',
    stores: {
      employees: [{ key: empAdmin.id, value: empAdmin }],
      attendance: [],
    },
  });
  assert.equal(oldBackup.ok, true);
});
