import { addDaysISO, round2, showDate, uid } from './format';
import type {
  AttendanceMark,
  AttendanceRecord,
  Complaint,
  Employee,
  EmployeeShift,
  Holiday,
  Lead,
  LeaveQuota,
  LeaveRequest,
  LeaveType,
} from '../types';
import type { WorkspaceNotification } from './operations';

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export const DEFAULT_SHIFT: Required<EmployeeShift> = {
  startTime: '09:30',
  endTime: '18:30',
  weeklyOff: 0, // Sunday
  graceMinutes: 15,
  lateLimitPerMonth: 3,
};

export const DEFAULT_LEAVE_QUOTA: LeaveQuota = {
  CL: 12,
  SL: 6,
  EL: 12,
};

export function getEmployeeShift(emp: Pick<Employee, 'shift'>): Required<EmployeeShift> {
  return {
    startTime: emp.shift?.startTime || DEFAULT_SHIFT.startTime,
    endTime: emp.shift?.endTime || DEFAULT_SHIFT.endTime,
    weeklyOff:
      typeof emp.shift?.weeklyOff === 'number' && emp.shift.weeklyOff >= 0 && emp.shift.weeklyOff <= 6
        ? emp.shift.weeklyOff
        : DEFAULT_SHIFT.weeklyOff,
    graceMinutes:
      typeof emp.shift?.graceMinutes === 'number' && emp.shift.graceMinutes >= 0
        ? emp.shift.graceMinutes
        : DEFAULT_SHIFT.graceMinutes,
    lateLimitPerMonth:
      typeof emp.shift?.lateLimitPerMonth === 'number' && emp.shift.lateLimitPerMonth >= 1
        ? emp.shift.lateLimitPerMonth
        : DEFAULT_SHIFT.lateLimitPerMonth,
  };
}

export function getEmployeeLeaveQuota(emp: Pick<Employee, 'leaveQuota'>): LeaveQuota {
  return {
    CL: typeof emp.leaveQuota?.CL === 'number' && emp.leaveQuota.CL >= 0 ? emp.leaveQuota.CL : DEFAULT_LEAVE_QUOTA.CL,
    SL: typeof emp.leaveQuota?.SL === 'number' && emp.leaveQuota.SL >= 0 ? emp.leaveQuota.SL : DEFAULT_LEAVE_QUOTA.SL,
    EL: typeof emp.leaveQuota?.EL === 'number' && emp.leaveQuota.EL >= 0 ? emp.leaveQuota.EL : DEFAULT_LEAVE_QUOTA.EL,
  };
}

export function parseTimeMinutes(hhmm?: string): number | null {
  if (!hhmm) return null;
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

export function currentTimeHHMM(date = new Date()): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function getDayOfWeekUTC(isoDate: string): number {
  const parts = isoDate.slice(0, 10).split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return 0;
  return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])).getUTCDay();
}

export function formatMinutesHM(totalMinutes: number): string {
  const mins = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

export interface AttendanceMetrics {
  shiftMinutes: number;
  totalMinutes: number;
  totalHours: number;
  lateMinutes: number;
  isLate: boolean;
  isHalfDay: boolean;
  overtimeMinutes: number;
  overtimeHours: number;
}

/** Computes late, half-day, overtime, and total hours from a record and shift. */
export function computeAttendanceMetrics(
  record: Pick<AttendanceRecord, 'status' | 'checkIn' | 'checkOut'> | undefined,
  shiftInput?: EmployeeShift,
): AttendanceMetrics {
  const shift = getEmployeeShift({ shift: shiftInput });
  const shiftStart = parseTimeMinutes(shift.startTime) ?? 570;
  const shiftEnd = parseTimeMinutes(shift.endTime) ?? 1110;
  let shiftMinutes = shiftEnd - shiftStart;
  if (shiftMinutes <= 0) shiftMinutes += 1440; // overnight shift

  if (!record) {
    return {
      shiftMinutes,
      totalMinutes: 0,
      totalHours: 0,
      lateMinutes: 0,
      isLate: false,
      isHalfDay: false,
      overtimeMinutes: 0,
      overtimeHours: 0,
    };
  }

  const checkInMin = parseTimeMinutes(record.checkIn);
  const checkOutMin = parseTimeMinutes(record.checkOut);
  const isWorkingStatus =
    record.status === 'Present' || record.status === 'On Site' || record.status === 'Half Day';

  let totalMinutes = 0;
  if (checkInMin !== null && checkOutMin !== null && isWorkingStatus) {
    totalMinutes = checkOutMin - checkInMin;
    if (totalMinutes < 0) totalMinutes += 1440;
  }

  let lateMinutes = 0;
  let isLate = false;
  if (checkInMin !== null && (record.status === 'Present' || record.status === 'On Site')) {
    const diff = checkInMin - shiftStart;
    if (diff > shift.graceMinutes) {
      lateMinutes = diff;
      isLate = true;
    }
  }

  const isHalfDay =
    record.status === 'Half Day' ||
    (isWorkingStatus && totalMinutes > 0 && totalMinutes < Math.round(shiftMinutes * 0.6));

  const overtimeMinutes =
    isWorkingStatus && totalMinutes > shiftMinutes ? totalMinutes - shiftMinutes : 0;

  return {
    shiftMinutes,
    totalMinutes,
    totalHours: round2(totalMinutes / 60),
    lateMinutes,
    isLate,
    isHalfDay,
    overtimeMinutes,
    overtimeHours: round2(overtimeMinutes / 60),
  };
}

/** Returns the employee's currently open attendance session (clocked in without clock out). */
export function getOpenAttendanceSession(
  employeeId: string,
  attendance: AttendanceRecord[],
): AttendanceRecord | undefined {
  return attendance
    .filter((a) => a.employeeId === employeeId && Boolean(a.checkIn) && !a.checkOut && a.status !== 'Absent' && a.status !== 'On Leave')
    .sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt))[0];
}

export function getApprovedLeaveForDay(
  employeeId: string,
  date: string,
  leaveRequests: LeaveRequest[],
): LeaveRequest | undefined {
  return leaveRequests.find(
    (r) =>
      r.employeeId === employeeId &&
      r.status === 'Approved' &&
      r.fromDate <= date &&
      r.toDate >= date,
  );
}

export function getHolidayForDay(date: string, holidays: Holiday[]): Holiday | undefined {
  return holidays.find((h) => h.date === date);
}

export type EffectiveDayStatus = AttendanceMark | 'Holiday' | 'Weekly Off' | 'Not Marked';

export interface ResolvedDayAttendance {
  date: string;
  status: EffectiveDayStatus;
  record?: AttendanceRecord;
  leave?: LeaveRequest;
  holiday?: Holiday;
  metrics: AttendanceMetrics;
}

/** Single source of truth for an employee's attendance on a specific day. */
export function getEffectiveDayAttendance(
  emp: Pick<Employee, 'id' | 'shift'>,
  date: string,
  attendance: AttendanceRecord[],
  leaveRequests: LeaveRequest[],
  holidays: Holiday[],
): ResolvedDayAttendance {
  const shift = getEmployeeShift(emp);
  const record = attendance.find((a) => a.employeeId === emp.id && a.date === date);
  const leave = getApprovedLeaveForDay(emp.id, date, leaveRequests);
  const holiday = getHolidayForDay(date, holidays);

  if (record) {
    const metrics = computeAttendanceMetrics(record, shift);
    let status: EffectiveDayStatus = record.status;
    if (record.status === 'Present' && metrics.isHalfDay) status = 'Half Day';
    return { date, status, record, leave, holiday, metrics };
  }
  if (leave) {
    return { date, status: 'On Leave', leave, holiday, metrics: computeAttendanceMetrics(undefined, shift) };
  }
  if (holiday) {
    return { date, status: 'Holiday', holiday, metrics: computeAttendanceMetrics(undefined, shift) };
  }
  if (getDayOfWeekUTC(date) === shift.weeklyOff) {
    return { date, status: 'Weekly Off', metrics: computeAttendanceMetrics(undefined, shift) };
  }
  return { date, status: 'Not Marked', metrics: computeAttendanceMetrics(undefined, shift) };
}

/** Clocks an employee in for `date`, strictly enforcing one open session at a time. */
export function clockInEmployee(
  emp: Employee,
  attendance: AttendanceRecord[],
  date: string,
  timeHHMM: string,
  opts: {
    status?: 'Present' | 'On Site';
    notes?: string;
    linkedLeadId?: string;
    linkedComplaintId?: string;
    nowISO?: string;
  } = {},
): { ok: true; record: AttendanceRecord } | { ok: false; error: string } {
  const open = getOpenAttendanceSession(emp.id, attendance);
  if (open) {
    return {
      ok: false,
      error: `${emp.name} already has an open session from ${showDate(open.date)} (${open.checkIn}). Clock out first.`,
    };
  }
  const nowISO = opts.nowISO ?? new Date().toISOString();
  const existing = attendance.find((a) => a.employeeId === emp.id && a.date === date);
  const nextStatus: AttendanceMark = opts.status ?? 'Present';
  const record: AttendanceRecord = {
    id: existing?.id ?? uid(),
    employeeId: emp.id,
    date,
    status: nextStatus,
    checkIn: timeHHMM,
    checkOut: undefined,
    notes: opts.notes?.trim() || existing?.notes || undefined,
    linkedLeadId: nextStatus === 'On Site' ? opts.linkedLeadId || undefined : undefined,
    linkedComplaintId: nextStatus === 'On Site' ? opts.linkedComplaintId || undefined : undefined,
    editedBy: existing?.editedBy,
    editedAt: existing?.editedAt,
    editHistory: existing?.editHistory,
    createdAt: existing?.createdAt ?? nowISO,
    updatedAt: nowISO,
  };
  return { ok: true, record };
}

/** Clocks out the employee's currently open session. */
export function clockOutEmployee(
  emp: Employee,
  attendance: AttendanceRecord[],
  timeHHMM: string,
  nowISO = new Date().toISOString(),
): { ok: true; record: AttendanceRecord } | { ok: false; error: string } {
  const open = getOpenAttendanceSession(emp.id, attendance);
  if (!open) {
    return { ok: false, error: `${emp.name} has no open clock-in session.` };
  }
  const record: AttendanceRecord = {
    ...open,
    checkOut: timeHHMM,
    updatedAt: nowISO,
  };
  return { ok: true, record };
}

/** Appends an edit audit log entry when an admin edits an attendance record. */
export function appendAttendanceEditLog(
  record: AttendanceRecord,
  editedBy: string,
  summary: string,
  nowISO = new Date().toISOString(),
): AttendanceRecord {
  const entry = { editedBy, editedAt: nowISO, summary };
  return {
    ...record,
    editedBy,
    editedAt: nowISO,
    editHistory: [entry, ...(record.editHistory ?? [])].slice(0, 20),
    updatedAt: nowISO,
  };
}

/** Counts working days in [fromDate, toDate] excluding the employee's weekly off and holidays. */
export function calculateLeaveDays(
  fromDate: string,
  toDate: string,
  weeklyOff: number,
  holidays: Holiday[],
): number {
  if (!fromDate || !toDate || fromDate > toDate) return 0;
  const holidaySet = new Set(holidays.map((h) => h.date));
  let days = 0;
  let cursor = fromDate;
  let guard = 0;
  while (cursor <= toDate && guard < 366) {
    if (getDayOfWeekUTC(cursor) !== weeklyOff && !holidaySet.has(cursor)) {
      days += 1;
    }
    cursor = addDaysISO(cursor, 1);
    guard += 1;
  }
  return days;
}

export interface LeaveBalanceMap {
  CL: { quota: number; used: number; remaining: number };
  SL: { quota: number; used: number; remaining: number };
  EL: { quota: number; used: number; remaining: number };
  Unpaid: { used: number };
}

export function computeLeaveBalances(
  emp: Pick<Employee, 'id' | 'leaveQuota'>,
  leaveRequests: LeaveRequest[],
  year: string,
): LeaveBalanceMap {
  const quota = getEmployeeLeaveQuota(emp);
  const used: Record<LeaveType, number> = { CL: 0, SL: 0, EL: 0, Unpaid: 0 };
  for (const r of leaveRequests) {
    if (r.employeeId !== emp.id || r.status !== 'Approved') continue;
    if (!r.fromDate.startsWith(year)) continue;
    used[r.type] = round2(used[r.type] + Math.max(0, r.days));
  }
  return {
    CL: { quota: quota.CL, used: used.CL, remaining: Math.max(0, round2(quota.CL - used.CL)) },
    SL: { quota: quota.SL, used: used.SL, remaining: Math.max(0, round2(quota.SL - used.SL)) },
    EL: { quota: quota.EL, used: used.EL, remaining: Math.max(0, round2(quota.EL - used.EL)) },
    Unpaid: { used: used.Unpaid },
  };
}

export interface MonthlyCalendarCell extends ResolvedDayAttendance {
  day: number;
  weekday: number;
}

export function daysInMonthISO(monthYYYYMM: string): number {
  const [y, m] = monthYYYYMM.split('-').map(Number);
  if (!y || !m) return 30;
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function buildMonthlyCalendar(
  emp: Pick<Employee, 'id' | 'shift'>,
  monthYYYYMM: string,
  attendance: AttendanceRecord[],
  leaveRequests: LeaveRequest[],
  holidays: Holiday[],
): MonthlyCalendarCell[] {
  const count = daysInMonthISO(monthYYYYMM);
  const cells: MonthlyCalendarCell[] = [];
  for (let d = 1; d <= count; d += 1) {
    const date = `${monthYYYYMM}-${String(d).padStart(2, '0')}`;
    const resolved = getEffectiveDayAttendance(emp, date, attendance, leaveRequests, holidays);
    cells.push({
      ...resolved,
      day: d,
      weekday: getDayOfWeekUTC(date),
    });
  }
  return cells;
}

export interface MonthlyAttendanceSummaryRow {
  employee: Employee;
  present: number;
  onSite: number;
  halfDay: number;
  absent: number;
  onLeave: number;
  holidays: number;
  weeklyOffs: number;
  notMarked: number;
  lateCount: number;
  totalHours: number;
  overtimeHours: number;
  days: MonthlyCalendarCell[];
}

export function buildMonthlyAttendanceReport(
  employees: Employee[],
  monthYYYYMM: string,
  attendance: AttendanceRecord[],
  leaveRequests: LeaveRequest[],
  holidays: Holiday[],
): MonthlyAttendanceSummaryRow[] {
  return employees.map((emp) => {
    const days = buildMonthlyCalendar(emp, monthYYYYMM, attendance, leaveRequests, holidays);
    let present = 0;
    let onSite = 0;
    let halfDay = 0;
    let absent = 0;
    let onLeave = 0;
    let holidayCount = 0;
    let weeklyOffs = 0;
    let notMarked = 0;
    let lateCount = 0;
    let totalMinutes = 0;
    let overtimeMinutes = 0;

    for (const cell of days) {
      if (cell.status === 'Present') present += 1;
      else if (cell.status === 'On Site') onSite += 1;
      else if (cell.status === 'Half Day') halfDay += 1;
      else if (cell.status === 'Absent') absent += 1;
      else if (cell.status === 'On Leave') onLeave += 1;
      else if (cell.status === 'Holiday') holidayCount += 1;
      else if (cell.status === 'Weekly Off') weeklyOffs += 1;
      else notMarked += 1;

      if (cell.metrics.isLate) lateCount += 1;
      totalMinutes += cell.metrics.totalMinutes;
      overtimeMinutes += cell.metrics.overtimeMinutes;
    }

    return {
      employee: emp,
      present,
      onSite,
      halfDay,
      absent,
      onLeave,
      holidays: holidayCount,
      weeklyOffs,
      notMarked,
      lateCount,
      totalHours: round2(totalMinutes / 60),
      overtimeHours: round2(overtimeMinutes / 60),
      days,
    };
  });
}

export interface DailyAttendanceStats {
  totalActive: number;
  present: number;
  onSite: number;
  halfDay: number;
  onLeave: number;
  absent: number;
  notMarked: number;
  holidayOrOff: number;
  late: number;
  clockedInNow: number;
}

/** Single source of truth for daily HRMS stats (used by HRMS KPI cards and Dashboard). */
export function computeDailyAttendanceStats(
  employees: Employee[],
  date: string,
  attendance: AttendanceRecord[],
  leaveRequests: LeaveRequest[],
  holidays: Holiday[],
): DailyAttendanceStats {
  const active = employees.filter((e) => e.active);
  const out: DailyAttendanceStats = {
    totalActive: active.length,
    present: 0,
    onSite: 0,
    halfDay: 0,
    onLeave: 0,
    absent: 0,
    notMarked: 0,
    holidayOrOff: 0,
    late: 0,
    clockedInNow: 0,
  };
  for (const emp of active) {
    const day = getEffectiveDayAttendance(emp, date, attendance, leaveRequests, holidays);
    if (day.status === 'Present') out.present += 1;
    else if (day.status === 'On Site') out.onSite += 1;
    else if (day.status === 'Half Day') out.halfDay += 1;
    else if (day.status === 'On Leave') out.onLeave += 1;
    else if (day.status === 'Absent') out.absent += 1;
    else if (day.status === 'Holiday' || day.status === 'Weekly Off') out.holidayOrOff += 1;
    else out.notMarked += 1;

    if (day.metrics.isLate) out.late += 1;
    if (day.record?.checkIn && !day.record.checkOut && (day.status === 'Present' || day.status === 'On Site' || day.status === 'Half Day')) {
      out.clockedInNow += 1;
    }
  }
  return out;
}

export function isAdminViewer(activeUserId: string, employees: Employee[]): boolean {
  if (!employees.length || !activeUserId) return true;
  const emp = employees.find((e) => e.id === activeUserId);
  if (!emp) return true;
  return emp.role === 'Admin';
}

export function formatOnSiteLink(
  record: Pick<AttendanceRecord, 'linkedLeadId' | 'linkedComplaintId'> | undefined,
  leads: Lead[],
  complaints: Complaint[],
): string {
  if (!record) return '';
  if (record.linkedLeadId) {
    const l = leads.find((x) => x.id === record.linkedLeadId);
    return l ? `Lead: ${l.customerName}` : 'Linked Lead';
  }
  if (record.linkedComplaintId) {
    const c = complaints.find((x) => x.id === record.linkedComplaintId);
    return c ? `Ticket: ${c.ticketNo}` : 'Linked Complaint';
  }
  return '';
}

/** Generates HRMS attendance alerts for the Notification Centre. */
export function collectHrmsNotifications(
  data: {
    employees: Employee[];
    attendance: AttendanceRecord[];
    leaveRequests: LeaveRequest[];
    holidays: Holiday[];
  },
  today: string,
  nowHHMM?: string,
): WorkspaceNotification[] {
  const alerts: WorkspaceNotification[] = [];
  const month = today.slice(0, 7);
  const currentMin = nowHHMM ? parseTimeMinutes(nowHHMM) : null;

  for (const emp of data.employees) {
    if (!emp.active) continue;
    const shift = getEmployeeShift(emp);
    const shiftStart = parseTimeMinutes(shift.startTime) ?? 570;
    const shiftEnd = parseTimeMinutes(shift.endTime) ?? 1110;
    const todayAtt = getEffectiveDayAttendance(emp, today, data.attendance, data.leaveRequests, data.holidays);

    // 4. Who is on leave today
    if (todayAtt.status === 'On Leave') {
      const reason = todayAtt.leave ? `${todayAtt.leave.type} leave (${showDate(todayAtt.leave.fromDate)}–${showDate(todayAtt.leave.toDate)})` : 'Marked On Leave';
      alerts.push({
        id: `hrms-leave-${emp.id}-${today}`,
        category: 'attendance',
        severity: 'info',
        title: `On leave today: ${emp.name}`,
        detail: `${emp.role} · ${reason}`,
        to: '/hrms',
        fingerprint: `leave:${emp.id}:${today}:${todayAtt.leave?.id ?? 'manual'}`,
      });
    }

    // 1. Not clocked in 30 minutes after shift start (working days only)
    const isWorkingDay =
      todayAtt.status !== 'On Leave' &&
      todayAtt.status !== 'Holiday' &&
      todayAtt.status !== 'Weekly Off' &&
      todayAtt.status !== 'Absent';
    if (
      currentMin !== null &&
      isWorkingDay &&
      !todayAtt.record?.checkIn &&
      currentMin >= shiftStart + 30
    ) {
      alerts.push({
        id: `hrms-missing-in-${emp.id}-${today}`,
        category: 'attendance',
        severity: 'warn',
        title: `Not clocked in: ${emp.name}`,
        detail: `Shift started at ${shift.startTime} (>30 min elapsed)`,
        to: '/hrms',
        fingerprint: `missing-in:${emp.id}:${today}:${shift.startTime}`,
      });
    }

    // 2. Forgot to clock out (open session from past day, or today > 60 min past shift end)
    const openSession = getOpenAttendanceSession(emp.id, data.attendance);
    if (openSession) {
      const isPastDay = openSession.date < today;
      const isLateToday = openSession.date === today && currentMin !== null && currentMin >= shiftEnd + 60;
      if (isPastDay || isLateToday) {
        alerts.push({
          id: `hrms-open-${openSession.id}`,
          category: 'attendance',
          severity: isPastDay ? 'danger' : 'warn',
          title: `Forgot to clock out: ${emp.name}`,
          detail: `Open session from ${showDate(openSession.date)} (${openSession.checkIn})`,
          to: '/hrms',
          fingerprint: `open:${openSession.id}:${openSession.date}:${openSession.checkIn}`,
        });
      }
    }

    // 3. Late-mark limit reached for the current month
    const monthDays = buildMonthlyCalendar(emp, month, data.attendance, data.leaveRequests, data.holidays);
    const lateCount = monthDays.filter((d) => d.metrics.isLate).length;
    if (lateCount >= shift.lateLimitPerMonth) {
      alerts.push({
        id: `hrms-late-limit-${emp.id}-${month}`,
        category: 'attendance',
        severity: 'danger',
        title: `Late-mark limit reached: ${emp.name}`,
        detail: `${lateCount} late mark${lateCount === 1 ? '' : 's'} in ${month} (limit ${shift.lateLimitPerMonth})`,
        to: '/hrms',
        fingerprint: `late-limit:${emp.id}:${month}:${lateCount}`,
      });
    }
  }

  return alerts;
}
