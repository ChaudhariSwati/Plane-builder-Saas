import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../AppContext';
import { FieldError } from '../components/FieldError';
import { exportMonthlyAttendanceExcel } from '../lib/excel';
import { showDate, todayISO, uid } from '../lib/format';
import {
  appendAttendanceEditLog,
  buildMonthlyAttendanceReport,
  buildMonthlyCalendar,
  calculateLeaveDays,
  clockInEmployee,
  clockOutEmployee,
  computeAttendanceMetrics,
  computeDailyAttendanceStats,
  computeLeaveBalances,
  currentTimeHHMM,
  formatMinutesHM,
  formatOnSiteLink,
  getEffectiveDayAttendance,
  getEmployeeShift,
  getOpenAttendanceSession,
  isAdminViewer,
  WEEKDAYS,
  type EffectiveDayStatus,
} from '../lib/hrms';
import {
  focusFirstError,
  normalizeEmail,
  normalizeIndianMobile,
  validateDate,
  validateDateRange,
  validateEmail,
  validateMobile,
  validateQuantity,
  validateText,
  validateTimeHHMM,
} from '../lib/validation';
import type {
  AttendanceMark,
  AttendanceRecord,
  Employee,
  EmployeeRole,
  LeaveRequest,
  LeaveType,
} from '../types';

const ROLES: EmployeeRole[] = ['Admin', 'Sales', 'Site Engineer', 'Dispatch', 'Accounts', 'Technician'];
const MARKS: AttendanceMark[] = ['Present', 'Half Day', 'On Site', 'Absent', 'On Leave'];
type HrmsTab = 'team' | 'register' | 'calendar' | 'leaves' | 'report';

function statusBadgeClass(status: EffectiveDayStatus): string {
  switch (status) {
    case 'Present': return 'green';
    case 'On Site': return 'blue';
    case 'Half Day': return 'amber';
    case 'Absent': return 'red';
    case 'On Leave': return 'purple';
    case 'Holiday': return 'teal';
    default: return 'gray';
  }
}

export default function Hrms() {
  const {
    employees,
    leads,
    complaints,
    attendance,
    leaveRequests,
    holidays,
    activeUserId,
    setActiveUserId,
    upsertEmployee,
    removeEmployee,
    upsertAttendance,
    upsertLeaveRequest,
    removeLeaveRequest,
    upsertHoliday,
    removeHoliday,
    toast,
  } = useApp();

  const today = todayISO();
  const [tab, setTab] = useState<HrmsTab>('team');

  const isAdmin = useMemo(() => isAdminViewer(activeUserId, employees), [activeUserId, employees]);
  const activeEmployee = useMemo(
    () => employees.find((e) => e.id === activeUserId),
    [employees, activeUserId],
  );
  const actorName = activeEmployee?.name || 'Admin';

  const visibleEmployees = useMemo(() => {
    if (isAdmin) return employees;
    return activeEmployee ? [activeEmployee] : [];
  }, [isAdmin, employees, activeEmployee]);

  // Clock-in mode per employee (Present vs On Site + optional link)
  const [clockModeByEmp, setClockModeByEmp] = useState<
    Record<string, { mode: 'Present' | 'On Site'; leadId: string; complaintId: string }>
  >({});

  // Employee form state (Admin only)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<EmployeeRole>('Sales');
  const [department, setDepartment] = useState('Sales');
  const [joinedDate, setJoinedDate] = useState(today);
  const [shiftStart, setShiftStart] = useState('09:30');
  const [shiftEnd, setShiftEnd] = useState('18:30');
  const [weeklyOff, setWeeklyOff] = useState('0');
  const [graceMinutes, setGraceMinutes] = useState('15');
  const [lateLimit, setLateLimit] = useState('3');
  const [quotaCL, setQuotaCL] = useState('12');
  const [quotaSL, setQuotaSL] = useState('6');
  const [quotaEL, setQuotaEL] = useState('12');
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  // Attendance register state
  const [attDate, setAttDate] = useState(today);
  const [attDrafts, setAttDrafts] = useState<
    Record<
      string,
      {
        status: AttendanceMark;
        checkIn: string;
        checkOut: string;
        notes: string;
        linkedLeadId: string;
        linkedComplaintId: string;
      }
    >
  >({});

  // Monthly calendar & report state
  const [calMonth, setCalMonth] = useState(today.slice(0, 7));
  const [calEmpId, setCalEmpId] = useState('');
  const [selectedCalDate, setSelectedCalDate] = useState('');
  const [reportMonth, setReportMonth] = useState(today.slice(0, 7));

  // Leave request state
  const [leaveEmpId, setLeaveEmpId] = useState('');
  const [leaveType, setLeaveType] = useState<LeaveType>('CL');
  const [leaveFrom, setLeaveFrom] = useState(today);
  const [leaveTo, setLeaveTo] = useState(today);
  const [leaveReason, setLeaveReason] = useState('');
  const [leaveSubmitted, setLeaveSubmitted] = useState(false);

  // Holiday form state (Admin only)
  const [holDate, setHolDate] = useState('');
  const [holName, setHolName] = useState('');

  // Keep calendar / leave employee selectors valid under role changes
  useEffect(() => {
    if (!isAdmin && activeEmployee) {
      setCalEmpId(activeEmployee.id);
      setLeaveEmpId(activeEmployee.id);
      return;
    }
    if (!calEmpId && visibleEmployees[0]) setCalEmpId(visibleEmployees[0].id);
    if (!leaveEmpId && visibleEmployees[0]) setLeaveEmpId(visibleEmployees[0].id);
  }, [isAdmin, activeEmployee, visibleEmployees, calEmpId, leaveEmpId]);

  // Sync register drafts from single source of truth
  useEffect(() => {
    const next: typeof attDrafts = {};
    for (const emp of visibleEmployees) {
      const resolved = getEffectiveDayAttendance(emp, attDate, attendance, leaveRequests, holidays);
      const baseStatus: AttendanceMark =
        resolved.record?.status ??
        (resolved.status === 'On Leave' ? 'On Leave' : resolved.status === 'Half Day' ? 'Half Day' : 'Present');
      next[emp.id] = {
        status: baseStatus,
        checkIn: resolved.record?.checkIn ?? '',
        checkOut: resolved.record?.checkOut ?? '',
        notes: resolved.record?.notes ?? '',
        linkedLeadId: resolved.record?.linkedLeadId ?? '',
        linkedComplaintId: resolved.record?.linkedComplaintId ?? '',
      };
    }
    setAttDrafts(next);
  }, [attDate, visibleEmployees, attendance, leaveRequests, holidays]);

  const errors = useMemo(() => {
    const errs: Record<string, string> = {};
    const nameRes = validateText(name, 'Full Name', { required: true, maxLength: 100 });
    if (!nameRes.ok) errs.name = nameRes.error!;
    const mobRes = validateMobile(mobile, { required: true, label: 'Mobile' });
    if (!mobRes.ok) errs.mobile = mobRes.error!;
    const emailRes = validateEmail(email, { required: false });
    if (!emailRes.ok) errs.email = emailRes.error!;
    const deptRes = validateText(department, 'Department', { required: false, maxLength: 60 });
    if (!deptRes.ok) errs.department = deptRes.error!;
    const dateRes = validateDate(joinedDate, 'Joined Date', { required: true });
    if (!dateRes.ok) errs.joinedDate = dateRes.error!;
    const startRes = validateTimeHHMM(shiftStart, 'Shift start', { required: true });
    if (!startRes.ok) errs.shiftStart = startRes.error!;
    const endRes = validateTimeHHMM(shiftEnd, 'Shift end', { required: true });
    if (!endRes.ok) errs.shiftEnd = endRes.error!;
    const graceRes = validateQuantity(graceMinutes, 'Grace minutes', { allowZero: true });
    if (!graceRes.ok) errs.graceMinutes = graceRes.error!;
    const lateRes = validateQuantity(lateLimit, 'Late mark limit', { allowZero: false });
    if (!lateRes.ok) errs.lateLimit = lateRes.error!;
    const clRes = validateQuantity(quotaCL, 'CL quota', { allowZero: true });
    if (!clRes.ok) errs.quotaCL = clRes.error!;
    const slRes = validateQuantity(quotaSL, 'SL quota', { allowZero: true });
    if (!slRes.ok) errs.quotaSL = slRes.error!;
    const elRes = validateQuantity(quotaEL, 'EL quota', { allowZero: true });
    if (!elRes.ok) errs.quotaEL = elRes.error!;
    return errs;
  }, [name, mobile, email, department, joinedDate, shiftStart, shiftEnd, graceMinutes, lateLimit, quotaCL, quotaSL, quotaEL]);

  const showErr = (k: string) => (submitted || touched[k] ? errors[k] : undefined);
  const touch = (k: string) => setTouched((prev) => ({ ...prev, [k]: true }));

  const dailyStats = useMemo(
    () => computeDailyAttendanceStats(visibleEmployees, today, attendance, leaveRequests, holidays),
    [visibleEmployees, today, attendance, leaveRequests, holidays],
  );

  const calendarEmployee = useMemo(
    () => visibleEmployees.find((e) => e.id === calEmpId) ?? visibleEmployees[0],
    [visibleEmployees, calEmpId],
  );

  const calendarCells = useMemo(
    () =>
      calendarEmployee
        ? buildMonthlyCalendar(calendarEmployee, calMonth, attendance, leaveRequests, holidays)
        : [],
    [calendarEmployee, calMonth, attendance, leaveRequests, holidays],
  );

  const selectedCalCell = useMemo(
    () => calendarCells.find((c) => c.date === selectedCalDate),
    [calendarCells, selectedCalDate],
  );

  const monthlyReport = useMemo(
    () => buildMonthlyAttendanceReport(visibleEmployees, reportMonth, attendance, leaveRequests, holidays),
    [visibleEmployees, reportMonth, attendance, leaveRequests, holidays],
  );

  const visibleLeaveRequests = useMemo(() => {
    if (isAdmin) return leaveRequests;
    return activeEmployee ? leaveRequests.filter((r) => r.employeeId === activeEmployee.id) : [];
  }, [isAdmin, activeEmployee, leaveRequests]);

  const selectedLeaveEmp = useMemo(
    () => visibleEmployees.find((e) => e.id === leaveEmpId) ?? visibleEmployees[0],
    [visibleEmployees, leaveEmpId],
  );

  const leavePreviewDays = useMemo(() => {
    if (!selectedLeaveEmp) return 0;
    const shift = getEmployeeShift(selectedLeaveEmp);
    return calculateLeaveDays(leaveFrom, leaveTo, shift.weeklyOff, holidays);
  }, [selectedLeaveEmp, leaveFrom, leaveTo, holidays]);

  const leaveError = useMemo(() => {
    if (!selectedLeaveEmp) return 'Select an employee';
    const rangeErr = validateDateRange(leaveFrom, leaveTo, 'From date', 'To date');
    if (rangeErr) return rangeErr;
    if (leavePreviewDays <= 0) return 'Selected range contains only holidays or weekly offs';
    const reasonRes = validateText(leaveReason, 'Reason', { required: true, maxLength: 200 });
    if (!reasonRes.ok) return reasonRes.error!;
    return '';
  }, [selectedLeaveEmp, leaveFrom, leaveTo, leavePreviewDays, leaveReason]);

  const empName = (id: string) => employees.find((e) => e.id === id)?.name || 'Staff';

  function resetForm() {
    setEditingId(null);
    setName('');
    setMobile('');
    setEmail('');
    setRole('Sales');
    setDepartment('Sales');
    setJoinedDate(today);
    setShiftStart('09:30');
    setShiftEnd('18:30');
    setWeeklyOff('0');
    setGraceMinutes('15');
    setLateLimit('3');
    setQuotaCL('12');
    setQuotaSL('6');
    setQuotaEL('12');
    setTouched({});
    setSubmitted(false);
  }

  function startEdit(emp: Employee) {
    const sh = getEmployeeShift(emp);
    setEditingId(emp.id);
    setName(emp.name);
    setMobile(emp.mobile);
    setEmail(emp.email);
    setRole(emp.role);
    setDepartment(emp.department);
    setJoinedDate(emp.joinedDate);
    setShiftStart(sh.startTime);
    setShiftEnd(sh.endTime);
    setWeeklyOff(String(sh.weeklyOff));
    setGraceMinutes(String(sh.graceMinutes));
    setLateLimit(String(sh.lateLimitPerMonth));
    setQuotaCL(String(emp.leaveQuota?.CL ?? 12));
    setQuotaSL(String(emp.leaveQuota?.SL ?? 6));
    setQuotaEL(String(emp.leaveQuota?.EL ?? 12));
    setTouched({});
    setSubmitted(false);
  }

  async function saveEmployee(e: React.FormEvent) {
    e.preventDefault();
    if (!isAdmin) return;
    setSubmitted(true);
    const first = Object.values(errors)[0];
    if (first) {
      requestAnimationFrame(() => focusFirstError(formRef.current));
      return toast(first);
    }
    const now = new Date().toISOString();
    const existing = editingId ? employees.find((x) => x.id === editingId) : undefined;
    const record: Employee = {
      id: existing?.id ?? uid(),
      name: name.trim(),
      mobile: normalizeIndianMobile(mobile),
      email: normalizeEmail(email),
      role,
      department: department.trim() || role,
      attendanceStatus: existing?.attendanceStatus ?? 'Available',
      active: existing?.active ?? true,
      joinedDate,
      createdAt: existing?.createdAt ?? now,
      shift: {
        startTime: shiftStart.trim(),
        endTime: shiftEnd.trim(),
        weeklyOff: Number(weeklyOff),
        graceMinutes: Number(graceMinutes) || 0,
        lateLimitPerMonth: Math.max(1, Number(lateLimit) || 3),
      },
      leaveQuota: {
        CL: Number(quotaCL) || 0,
        SL: Number(quotaSL) || 0,
        EL: Number(quotaEL) || 0,
      },
    };
    await upsertEmployee(record);
    toast(existing ? 'Employee updated' : 'Employee added');
    resetForm();
  }

  async function handleClockIn(emp: Employee) {
    const cfg = clockModeByEmp[emp.id] ?? { mode: 'Present' as const, leadId: '', complaintId: '' };
    const res = clockInEmployee(emp, attendance, today, currentTimeHHMM(), {
      status: cfg.mode,
      linkedLeadId: cfg.mode === 'On Site' ? cfg.leadId || undefined : undefined,
      linkedComplaintId: cfg.mode === 'On Site' ? cfg.complaintId || undefined : undefined,
    });
    if (!res.ok) return toast(res.error);
    await upsertAttendance(res.record);
    toast(`${emp.name} clocked in at ${res.record.checkIn}${cfg.mode === 'On Site' ? ' (On Site)' : ''}`);
  }

  async function handleClockOut(emp: Employee) {
    const res = clockOutEmployee(emp, attendance, currentTimeHHMM());
    if (!res.ok) return toast(res.error);
    await upsertAttendance(res.record);
    toast(`${emp.name} clocked out at ${res.record.checkOut}`);
  }

  async function saveAttendanceRow(emp: Employee) {
    if (!isAdmin) return toast('Only admins can edit attendance records');
    const draft = attDrafts[emp.id];
    if (!draft) return;
    if (draft.checkIn) {
      const ci = validateTimeHHMM(draft.checkIn, 'Check-in time');
      if (!ci.ok) return toast(ci.error!);
    }
    if (draft.checkOut) {
      const co = validateTimeHHMM(draft.checkOut, 'Check-out time');
      if (!co.ok) return toast(co.error!);
    }
    const now = new Date().toISOString();
    const existing = attendance.find((a) => a.employeeId === emp.id && a.date === attDate);
    let record: AttendanceRecord = {
      id: existing?.id ?? uid(),
      employeeId: emp.id,
      date: attDate,
      status: draft.status,
      checkIn: draft.checkIn || undefined,
      checkOut: draft.checkOut || undefined,
      notes: draft.notes.trim() || undefined,
      linkedLeadId: draft.status === 'On Site' ? draft.linkedLeadId || undefined : undefined,
      linkedComplaintId: draft.status === 'On Site' ? draft.linkedComplaintId || undefined : undefined,
      editedBy: existing?.editedBy,
      editedAt: existing?.editedAt,
      editHistory: existing?.editHistory,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    const isPastOrEdit = Boolean(existing) || attDate < today;
    if (isPastOrEdit) {
      const summary = `${record.status}${record.checkIn ? ` ${record.checkIn}` : ''}${record.checkOut ? `–${record.checkOut}` : ''}`;
      record = appendAttendanceEditLog(record, actorName, summary, now);
    }
    await upsertAttendance(record);
    toast(`${emp.name} (${showDate(attDate)}) saved`);
  }

  async function saveAttendanceRegister() {
    if (!isAdmin) return toast('Only admins can save the register');
    for (const emp of visibleEmployees) {
      await saveAttendanceRow(emp);
    }
    toast(`Attendance saved for ${showDate(attDate)}`);
  }

  async function submitLeaveRequest(e: React.FormEvent) {
    e.preventDefault();
    setLeaveSubmitted(true);
    if (leaveError || !selectedLeaveEmp) return toast(leaveError || 'Check leave fields');
    const req: LeaveRequest = {
      id: uid(),
      employeeId: selectedLeaveEmp.id,
      type: leaveType,
      fromDate: leaveFrom,
      toDate: leaveTo,
      days: leavePreviewDays,
      reason: leaveReason.trim(),
      status: 'Pending',
      createdAt: new Date().toISOString(),
    };
    await upsertLeaveRequest(req);
    setLeaveReason('');
    setLeaveSubmitted(false);
    toast(`Leave request submitted (${leavePreviewDays} day${leavePreviewDays === 1 ? '' : 's'})`);
  }

  async function decideLeave(req: LeaveRequest, decision: 'Approved' | 'Rejected') {
    if (!isAdmin) return;
    await upsertLeaveRequest({
      ...req,
      status: decision,
      decidedBy: actorName,
      decidedAt: new Date().toISOString(),
    });
    toast(`Leave request ${decision.toLowerCase()}`);
  }

  async function addHoliday(e: React.FormEvent) {
    e.preventDefault();
    if (!isAdmin) return;
    const dRes = validateDate(holDate, 'Holiday date', { required: true });
    if (!dRes.ok) return toast(dRes.error!);
    const nRes = validateText(holName, 'Holiday name', { required: true, maxLength: 80 });
    if (!nRes.ok) return toast(nRes.error!);
    await upsertHoliday({ id: uid(), date: dRes.value, name: nRes.value });
    setHolDate('');
    setHolName('');
    toast(`Added holiday: ${nRes.value}`);
  }

  const currentYear = today.slice(0, 4);
  const firstWeekdayOffset = calendarCells[0]?.weekday ?? 0;

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="breadcrumb">People &amp; Admin &gt; HRMS</div>
          <h1>HRMS — Attendance, Shifts &amp; Leaves</h1>
          <p className="muted">
            {isAdmin
              ? 'Admin view: manage staff shifts, clock-ins, approvals, holidays, and monthly reports.'
              : `Employee view (${activeEmployee?.name}): showing only your own records.`}
          </p>
        </div>
        <div className="actions" style={{ marginTop: 0, alignItems: 'center' }}>
          <label className="small muted" style={{ whiteSpace: 'nowrap' }}>View as:</label>
          <select
            aria-label="Acting user role view"
            style={{ minHeight: 36, padding: '4px 10px', width: 'auto', minWidth: 180 }}
            value={activeUserId}
            onChange={(e) => void setActiveUserId(e.target.value)}
          >
            <option value="">Workspace Admin (All)</option>
            {employees.filter((e) => e.active).map((emp) => (
              <option key={emp.id} value={emp.id}>
                {emp.name} ({emp.role})
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card">
          <small>{isAdmin ? 'Active Staff' : 'My Shift'}</small>
          <strong>
            {isAdmin
              ? dailyStats.totalActive
              : activeEmployee
                ? `${getEmployeeShift(activeEmployee).startTime}–${getEmployeeShift(activeEmployee).endTime}`
                : '—'}
          </strong>
        </div>
        <div className="kpi-card">
          <small>Present / Clocked In</small>
          <strong className="green">
            {dailyStats.present + dailyStats.halfDay}
          </strong>
          <div className="kpi-sub">{dailyStats.clockedInNow} active session{dailyStats.clockedInNow === 1 ? '' : 's'}</div>
        </div>
        <div className="kpi-card">
          <small>On Site</small>
          <strong style={{ color: 'var(--brand)' }}>{dailyStats.onSite}</strong>
        </div>
        <div className="kpi-card">
          <small>On Leave / Late</small>
          <strong style={{ color: '#b45309' }}>
            {dailyStats.onLeave} leave · {dailyStats.late} late
          </strong>
        </div>
      </div>

      <div className="hrms-tabs" role="tablist" aria-label="HRMS sections">
        {(
          [
            ['team', isAdmin ? 'Clock & Team' : 'My Attendance'],
            ['register', 'Attendance Register'],
            ['calendar', 'Monthly Calendar'],
            ['leaves', 'Leaves & Holidays'],
            ['report', 'Monthly Report'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={`hrms-tab${tab === key ? ' active' : ''}`}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'team' && (
        <>
          <section className="card">
            <h2>Today&apos;s Clock In / Clock Out ({showDate(today)})</h2>
            {visibleEmployees.length === 0 ? (
              <div className="empty">No active staff records found.</div>
            ) : (
              <div className="table-wrap">
                <table className="items">
                  <thead>
                    <tr>
                      <th>Employee &amp; Shift</th>
                      <th>Today&apos;s Status</th>
                      <th>Session / Hours</th>
                      <th>Clock Action</th>
                      {isAdmin && <th></th>}
                    </tr>
                  </thead>
                  <tbody>
                    {visibleEmployees.map((emp) => {
                      const shift = getEmployeeShift(emp);
                      const todayAtt = getEffectiveDayAttendance(emp, today, attendance, leaveRequests, holidays);
                      const openSession = getOpenAttendanceSession(emp.id, attendance);
                      const modeCfg = clockModeByEmp[emp.id] ?? { mode: 'Present' as const, leadId: '', complaintId: '' };
                      const linkText = formatOnSiteLink(todayAtt.record, leads, complaints);
                      const openLeads = leads.filter((l) => l.status !== 'Won' && l.status !== 'Lost');
                      const openComps = complaints.filter((c) => c.status !== 'Resolved' && c.status !== 'Closed');

                      return (
                        <tr key={emp.id}>
                          <td>
                            <div className="strong">{emp.name} <span className="badge blue">{emp.role}</span></div>
                            <div className="desc">
                              {emp.mobile} · Shift {shift.startTime}–{shift.endTime} (Off: {WEEKDAYS[shift.weeklyOff]})
                            </div>
                          </td>
                          <td>
                            <span className={`badge ${statusBadgeClass(todayAtt.status)}`}>{todayAtt.status}</span>
                            {todayAtt.metrics.isLate && (
                              <span className="badge red" style={{ marginLeft: 4 }}>
                                Late {todayAtt.metrics.lateMinutes}m
                              </span>
                            )}
                            {todayAtt.metrics.isHalfDay && todayAtt.status !== 'Half Day' && (
                              <span className="badge amber" style={{ marginLeft: 4 }}>Half Day</span>
                            )}
                            {linkText && <div className="small muted">{linkText}</div>}
                          </td>
                          <td className="small">
                            {todayAtt.record?.checkIn ? (
                              <>
                                <div>
                                  In: <strong>{todayAtt.record.checkIn}</strong>
                                  {todayAtt.record.checkOut ? <> · Out: <strong>{todayAtt.record.checkOut}</strong></> : ' · Active'}
                                </div>
                                {todayAtt.metrics.totalMinutes > 0 && (
                                  <div className="muted">
                                    {formatMinutesHM(todayAtt.metrics.totalMinutes)}
                                    {todayAtt.metrics.overtimeMinutes > 0 && ` (+${formatMinutesHM(todayAtt.metrics.overtimeMinutes)} OT)`}
                                  </div>
                                )}
                              </>
                            ) : (
                              <span className="muted">Not clocked in</span>
                            )}
                            {openSession && openSession.date < today && (
                              <div className="small" style={{ color: 'var(--red)', fontWeight: 600 }}>
                                Open from {showDate(openSession.date)} ({openSession.checkIn})
                              </div>
                            )}
                          </td>
                          <td>
                            {openSession ? (
                              <button
                                type="button"
                                className="btn small danger"
                                onClick={() => void handleClockOut(emp)}
                              >
                                Clock Out{openSession.date < today ? ` (${showDate(openSession.date)})` : ''}
                              </button>
                            ) : (
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                                <select
                                  aria-label={`Clock in mode for ${emp.name}`}
                                  style={{ minHeight: 34, padding: '4px 8px', width: 'auto' }}
                                  value={modeCfg.mode}
                                  onChange={(e) =>
                                    setClockModeByEmp((prev) => ({
                                      ...prev,
                                      [emp.id]: { ...modeCfg, mode: e.target.value as 'Present' | 'On Site' },
                                    }))
                                  }
                                >
                                  <option value="Present">Office / Present</option>
                                  <option value="On Site">On Site</option>
                                </select>
                                {modeCfg.mode === 'On Site' && (
                                  <>
                                    <select
                                      aria-label={`Link lead for ${emp.name}`}
                                      style={{ minHeight: 34, padding: '4px 8px', width: 130 }}
                                      value={modeCfg.leadId}
                                      onChange={(e) =>
                                        setClockModeByEmp((prev) => ({
                                          ...prev,
                                          [emp.id]: { ...modeCfg, leadId: e.target.value, complaintId: '' },
                                        }))
                                      }
                                    >
                                      <option value="">Lead (opt.)</option>
                                      {openLeads.map((l) => (
                                        <option key={l.id} value={l.id}>{l.customerName}</option>
                                      ))}
                                    </select>
                                    <select
                                      aria-label={`Link complaint for ${emp.name}`}
                                      style={{ minHeight: 34, padding: '4px 8px', width: 130 }}
                                      value={modeCfg.complaintId}
                                      onChange={(e) =>
                                        setClockModeByEmp((prev) => ({
                                          ...prev,
                                          [emp.id]: { ...modeCfg, complaintId: e.target.value, leadId: '' },
                                        }))
                                      }
                                    >
                                      <option value="">Ticket (opt.)</option>
                                      {openComps.map((c) => (
                                        <option key={c.id} value={c.id}>{c.ticketNo}</option>
                                      ))}
                                    </select>
                                  </>
                                )}
                                <button
                                  type="button"
                                  className="btn small primary"
                                  onClick={() => void handleClockIn(emp)}
                                >
                                  Clock In
                                </button>
                              </div>
                            )}
                          </td>
                          {isAdmin && (
                            <td><div className="row-actions">
                              <button type="button" className="btn small" onClick={() => startEdit(emp)}>Edit</button>
                              <button
                                type="button"
                                className="btn small danger"
                                onClick={() => {
                                  if (window.confirm(`Remove ${emp.name} from HRMS?`)) removeEmployee(emp.id);
                                }}
                              >
                                Delete
                              </button>
                            </div></td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {isAdmin && (
            <section className="card">
              <h2>{editingId ? 'Edit Staff & Shift' : 'Add Staff Member'}</h2>
              <form ref={formRef} onSubmit={saveEmployee} noValidate>
                <div className="two-col">
                  <div className={`field${showErr('name') ? ' has-error' : ''}`}>
                    <label>Full Name <span className="req">*</span></label>
                    <input value={name} aria-invalid={Boolean(showErr('name'))} onChange={(e) => setName(e.target.value)} onBlur={() => touch('name')} placeholder="e.g. Rajesh Tiwari" />
                    <FieldError error={showErr('name')} />
                  </div>
                  <div className={`field${showErr('mobile') ? ' has-error' : ''}`}>
                    <label>Mobile <span className="req">*</span></label>
                    <input
                      value={mobile}
                      inputMode="tel"
                      aria-invalid={Boolean(showErr('mobile'))}
                      onChange={(e) => setMobile(e.target.value)}
                      onBlur={() => {
                        touch('mobile');
                        if (mobile.trim()) setMobile(normalizeIndianMobile(mobile));
                      }}
                      placeholder="10-digit mobile"
                    />
                    <FieldError error={showErr('mobile')} />
                  </div>
                  <div className={`field${showErr('email') ? ' has-error' : ''}`}>
                    <label>Email</label>
                    <input
                      type="email"
                      value={email}
                      aria-invalid={Boolean(showErr('email'))}
                      onChange={(e) => setEmail(e.target.value)}
                      onBlur={() => {
                        touch('email');
                        if (email.trim()) setEmail(normalizeEmail(email));
                      }}
                      placeholder="name@company.com"
                    />
                    <FieldError error={showErr('email')} />
                  </div>
                  <div className="field">
                    <label>Role</label>
                    <select value={role} onChange={(e) => { setRole(e.target.value as EmployeeRole); setDepartment(e.target.value); }}>
                      {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
                    </select>
                  </div>
                  <div className={`field${showErr('department') ? ' has-error' : ''}`}>
                    <label>Department</label>
                    <input value={department} aria-invalid={Boolean(showErr('department'))} onChange={(e) => setDepartment(e.target.value)} onBlur={() => touch('department')} />
                    <FieldError error={showErr('department')} />
                  </div>
                  <div className={`field${showErr('joinedDate') ? ' has-error' : ''}`}>
                    <label>Joined Date</label>
                    <input type="date" value={joinedDate} aria-invalid={Boolean(showErr('joinedDate'))} onChange={(e) => setJoinedDate(e.target.value)} onBlur={() => touch('joinedDate')} />
                    <FieldError error={showErr('joinedDate')} />
                  </div>
                  <div className={`field${showErr('shiftStart') ? ' has-error' : ''}`}>
                    <label>Shift Start (HH:MM)</label>
                    <input type="time" value={shiftStart} aria-invalid={Boolean(showErr('shiftStart'))} onChange={(e) => setShiftStart(e.target.value)} onBlur={() => touch('shiftStart')} />
                    <FieldError error={showErr('shiftStart')} />
                  </div>
                  <div className={`field${showErr('shiftEnd') ? ' has-error' : ''}`}>
                    <label>Shift End (HH:MM)</label>
                    <input type="time" value={shiftEnd} aria-invalid={Boolean(showErr('shiftEnd'))} onChange={(e) => setShiftEnd(e.target.value)} onBlur={() => touch('shiftEnd')} />
                    <FieldError error={showErr('shiftEnd')} />
                  </div>
                  <div className="field">
                    <label>Weekly Off</label>
                    <select value={weeklyOff} onChange={(e) => setWeeklyOff(e.target.value)}>
                      {WEEKDAYS.map((day, idx) => <option key={day} value={idx}>{day}</option>)}
                    </select>
                  </div>
                  <div className={`field${showErr('graceMinutes') ? ' has-error' : ''}`}>
                    <label>Late Grace (mins)</label>
                    <input type="number" min={0} value={graceMinutes} aria-invalid={Boolean(showErr('graceMinutes'))} onChange={(e) => setGraceMinutes(e.target.value)} onBlur={() => touch('graceMinutes')} />
                    <FieldError error={showErr('graceMinutes')} />
                  </div>
                  <div className={`field${showErr('lateLimit') ? ' has-error' : ''}`}>
                    <label>Monthly Late-Mark Limit</label>
                    <input type="number" min={1} value={lateLimit} aria-invalid={Boolean(showErr('lateLimit'))} onChange={(e) => setLateLimit(e.target.value)} onBlur={() => touch('lateLimit')} />
                    <FieldError error={showErr('lateLimit')} />
                  </div>
                  <div className="field">
                    <label>Annual Leave Quota (CL / SL / EL)</label>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input type="number" min={0} aria-label="CL Quota" value={quotaCL} onChange={(e) => setQuotaCL(e.target.value)} placeholder="CL" />
                      <input type="number" min={0} aria-label="SL Quota" value={quotaSL} onChange={(e) => setQuotaSL(e.target.value)} placeholder="SL" />
                      <input type="number" min={0} aria-label="EL Quota" value={quotaEL} onChange={(e) => setQuotaEL(e.target.value)} placeholder="EL" />
                    </div>
                    <FieldError error={showErr('quotaCL') || showErr('quotaSL') || showErr('quotaEL')} />
                  </div>
                </div>
                <div className="actions">
                  <button type="submit" className="btn primary">{editingId ? 'Save Staff' : 'Add Staff'}</button>
                  {editingId && <button type="button" className="btn" onClick={resetForm}>Cancel</button>}
                </div>
              </form>
            </section>
          )}
        </>
      )}

      {tab === 'register' && (
        <section className="card">
          <h2>Attendance Register {isAdmin ? '(Admin Edit Mode)' : '(Read-Only)'}</h2>
          <div className="actions" style={{ marginTop: 0, marginBottom: 12, alignItems: 'end' }}>
            <div className="field" style={{ maxWidth: 180 }}>
              <label>Date</label>
              <input type="date" value={attDate} onChange={(e) => setAttDate(e.target.value)} />
            </div>
            {isAdmin && (
              <button type="button" className="btn primary" onClick={() => void saveAttendanceRegister()}>
                Save All Rows
              </button>
            )}
          </div>
          {visibleEmployees.length === 0 ? (
            <div className="empty">No staff records available.</div>
          ) : (
            <div className="table-wrap">
              <table className="items">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Status / Link</th>
                    <th>Check In</th>
                    <th>Check Out</th>
                    <th>Auto Calc</th>
                    <th>Notes &amp; Audit</th>
                    {isAdmin && <th></th>}
                  </tr>
                </thead>
                <tbody>
                  {visibleEmployees.map((emp) => {
                    const draft = attDrafts[emp.id] ?? {
                      status: 'Present' as AttendanceMark,
                      checkIn: '',
                      checkOut: '',
                      notes: '',
                      linkedLeadId: '',
                      linkedComplaintId: '',
                    };
                    const existing = attendance.find((a) => a.employeeId === emp.id && a.date === attDate);
                    const metrics = computeAttendanceMetrics(
                      { status: draft.status, checkIn: draft.checkIn || undefined, checkOut: draft.checkOut || undefined },
                      emp.shift,
                    );
                    const resolved = getEffectiveDayAttendance(emp, attDate, attendance, leaveRequests, holidays);

                    return (
                      <tr key={emp.id}>
                        <td>
                          <div className="strong">{emp.name}</div>
                          <div className="desc">{emp.role} · {getEmployeeShift(emp).startTime}–{getEmployeeShift(emp).endTime}</div>
                          {!existing && (resolved.status === 'Holiday' || resolved.status === 'Weekly Off' || resolved.status === 'On Leave') && (
                            <span className={`badge ${statusBadgeClass(resolved.status)}`} style={{ marginTop: 4 }}>
                              {resolved.status}{resolved.holiday ? `: ${resolved.holiday.name}` : ''}
                            </span>
                          )}
                        </td>
                        <td>
                          <select
                            disabled={!isAdmin}
                            value={draft.status}
                            onChange={(e) =>
                              setAttDrafts((prev) => ({
                                ...prev,
                                [emp.id]: { ...draft, status: e.target.value as AttendanceMark },
                              }))
                            }
                          >
                            {MARKS.map((m) => <option key={m} value={m}>{m}</option>)}
                          </select>
                          {draft.status === 'On Site' && (
                            <div style={{ display: 'flex', gap: 4, marginTop: 6 }}>
                              <select
                                disabled={!isAdmin}
                                aria-label="Linked Lead"
                                style={{ minHeight: 32, fontSize: 12 }}
                                value={draft.linkedLeadId}
                                onChange={(e) =>
                                  setAttDrafts((prev) => ({
                                    ...prev,
                                    [emp.id]: { ...draft, linkedLeadId: e.target.value, linkedComplaintId: '' },
                                  }))
                                }
                              >
                                <option value="">Lead (opt.)</option>
                                {leads.map((l) => <option key={l.id} value={l.id}>{l.customerName}</option>)}
                              </select>
                              <select
                                disabled={!isAdmin}
                                aria-label="Linked Complaint"
                                style={{ minHeight: 32, fontSize: 12 }}
                                value={draft.linkedComplaintId}
                                onChange={(e) =>
                                  setAttDrafts((prev) => ({
                                    ...prev,
                                    [emp.id]: { ...draft, linkedComplaintId: e.target.value, linkedLeadId: '' },
                                  }))
                                }
                              >
                                <option value="">Ticket (opt.)</option>
                                {complaints.map((c) => <option key={c.id} value={c.id}>{c.ticketNo}</option>)}
                              </select>
                            </div>
                          )}
                        </td>
                        <td>
                          <input
                            type="time"
                            disabled={!isAdmin}
                            value={draft.checkIn}
                            onChange={(e) =>
                              setAttDrafts((prev) => ({
                                ...prev,
                                [emp.id]: { ...draft, checkIn: e.target.value },
                              }))
                            }
                          />
                        </td>
                        <td>
                          <input
                            type="time"
                            disabled={!isAdmin}
                            value={draft.checkOut}
                            onChange={(e) =>
                              setAttDrafts((prev) => ({
                                ...prev,
                                [emp.id]: { ...draft, checkOut: e.target.value },
                              }))
                            }
                          />
                        </td>
                        <td className="small">
                          {metrics.totalMinutes > 0 && <div><strong>{formatMinutesHM(metrics.totalMinutes)}</strong></div>}
                          {metrics.isLate && <span className="badge red">Late {metrics.lateMinutes}m</span>}
                          {metrics.isHalfDay && <span className="badge amber" style={{ marginLeft: 4 }}>Half Day</span>}
                          {metrics.overtimeMinutes > 0 && (
                            <div className="green strong">OT +{formatMinutesHM(metrics.overtimeMinutes)}</div>
                          )}
                        </td>
                        <td>
                          <input
                            disabled={!isAdmin}
                            value={draft.notes}
                            onChange={(e) =>
                              setAttDrafts((prev) => ({
                                ...prev,
                                [emp.id]: { ...draft, notes: e.target.value },
                              }))
                            }
                            placeholder="Notes..."
                          />
                          {existing?.editedBy && (
                            <div className="small muted" style={{ marginTop: 4 }}>
                              Edited by {existing.editedBy}
                              {existing.editedAt ? ` · ${new Date(existing.editedAt).toLocaleString('en-IN')}` : ''}
                            </div>
                          )}
                        </td>
                        {isAdmin && (
                          <td>
                            <button type="button" className="btn small" onClick={() => void saveAttendanceRow(emp)}>
                              Save
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {tab === 'calendar' && (
        <section className="card">
          <h2>Monthly Attendance Calendar</h2>
          <div className="actions" style={{ marginTop: 0, marginBottom: 14, alignItems: 'end' }}>
            <div className="field" style={{ maxWidth: 180 }}>
              <label>Month</label>
              <input type="month" value={calMonth} onChange={(e) => { setCalMonth(e.target.value); setSelectedCalDate(''); }} />
            </div>
            {isAdmin && (
              <div className="field" style={{ maxWidth: 260 }}>
                <label>Employee</label>
                <select value={calEmpId} onChange={(e) => { setCalEmpId(e.target.value); setSelectedCalDate(''); }}>
                  {visibleEmployees.map((emp) => (
                    <option key={emp.id} value={emp.id}>{emp.name} ({emp.role})</option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="cal-legend">
            {(['Present', 'On Site', 'Half Day', 'Absent', 'On Leave', 'Holiday', 'Weekly Off', 'Not Marked'] as EffectiveDayStatus[]).map((st) => (
              <span key={st} className={`badge ${statusBadgeClass(st)}`}>{st}</span>
            ))}
          </div>

          {!calendarEmployee ? (
            <div className="empty">Add staff members first to view attendance calendar.</div>
          ) : (
            <>
              <div className="att-cal-grid">
                {WEEKDAYS.map((w) => (
                  <div key={w} className="att-cal-head">{w}</div>
                ))}
                {Array.from({ length: firstWeekdayOffset }).map((_, i) => (
                  <div key={`pad-${i}`} className="att-cal-cell pad" />
                ))}
                {calendarCells.map((cell) => {
                  const cls = cell.status.toLowerCase().replace(/\s+/g, '-');
                  return (
                    <button
                      key={cell.date}
                      type="button"
                      className={`att-cal-cell status-${cls}${selectedCalDate === cell.date ? ' selected' : ''}`}
                      onClick={() => setSelectedCalDate(cell.date)}
                    >
                      <div className="att-cal-day">{cell.day}</div>
                      <div className="att-cal-status">{cell.status}</div>
                      {cell.metrics.isLate && <div className="att-cal-late">Late {cell.metrics.lateMinutes}m</div>}
                      {cell.metrics.totalMinutes > 0 && (
                        <div className="att-cal-hrs">{formatMinutesHM(cell.metrics.totalMinutes)}</div>
                      )}
                    </button>
                  );
                })}
              </div>

              {selectedCalCell && (
                <div className="card" style={{ marginTop: 14, marginBottom: 0, background: '#f9fafb' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                    <div>
                      <strong>{calendarEmployee.name} — {showDate(selectedCalCell.date)}</strong>{' '}
                      <span className={`badge ${statusBadgeClass(selectedCalCell.status)}`}>{selectedCalCell.status}</span>
                    </div>
                    {isAdmin && (
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => {
                          setAttDate(selectedCalCell.date);
                          setTab('register');
                        }}
                      >
                        Edit in Register
                      </button>
                    )}
                  </div>
                  <div className="small muted" style={{ marginTop: 6 }}>
                    {selectedCalCell.record?.checkIn
                      ? `In: ${selectedCalCell.record.checkIn} · Out: ${selectedCalCell.record.checkOut || 'Open'} · Total: ${formatMinutesHM(selectedCalCell.metrics.totalMinutes)} · OT: ${formatMinutesHM(selectedCalCell.metrics.overtimeMinutes)}`
                      : selectedCalCell.holiday
                        ? `Holiday: ${selectedCalCell.holiday.name}`
                        : selectedCalCell.leave
                          ? `Approved ${selectedCalCell.leave.type} leave: ${selectedCalCell.leave.reason}`
                          : 'No punch recorded'}
                  </div>
                  {formatOnSiteLink(selectedCalCell.record, leads, complaints) && (
                    <div className="small" style={{ marginTop: 4 }}>
                      Linked: {formatOnSiteLink(selectedCalCell.record, leads, complaints)}
                    </div>
                  )}
                  {selectedCalCell.record?.editHistory?.length ? (
                    <div className="small muted" style={{ marginTop: 6 }}>
                      Edit log: {selectedCalCell.record.editHistory.map((h) => `${h.editedBy} (${h.summary})`).join(' · ')}
                    </div>
                  ) : null}
                </div>
              )}
            </>
          )}
        </section>
      )}

      {tab === 'leaves' && (
        <>
          <section className="card">
            <h2>Leave Balances ({currentYear})</h2>
            {visibleEmployees.length === 0 ? (
              <div className="empty">No staff records found.</div>
            ) : (
              <div className="table-wrap">
                <table className="items">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th className="r">Casual (CL)</th>
                      <th className="r">Sick (SL)</th>
                      <th className="r">Earned (EL)</th>
                      <th className="r">Unpaid Used</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleEmployees.map((emp) => {
                      const bal = computeLeaveBalances(emp, leaveRequests, currentYear);
                      return (
                        <tr key={emp.id}>
                          <td className="strong">{emp.name} <span className="small muted">({emp.role})</span></td>
                          <td className="r nowrap">{bal.CL.remaining} / {bal.CL.quota} left</td>
                          <td className="r nowrap">{bal.SL.remaining} / {bal.SL.quota} left</td>
                          <td className="r nowrap">{bal.EL.remaining} / {bal.EL.quota} left</td>
                          <td className="r nowrap">{bal.Unpaid.used}d</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <div className="split-view">
            <section className="card">
              <h2>Apply Leave Request</h2>
              <form onSubmit={submitLeaveRequest} noValidate>
                <div className="two-col">
                  {isAdmin && (
                    <div className="field">
                      <label>Employee</label>
                      <select value={leaveEmpId} onChange={(e) => setLeaveEmpId(e.target.value)}>
                        {visibleEmployees.map((emp) => <option key={emp.id} value={emp.id}>{emp.name}</option>)}
                      </select>
                    </div>
                  )}
                  <div className="field">
                    <label>Leave Type</label>
                    <select value={leaveType} onChange={(e) => setLeaveType(e.target.value as LeaveType)}>
                      <option value="CL">Casual Leave (CL)</option>
                      <option value="SL">Sick Leave (SL)</option>
                      <option value="EL">Earned Leave (EL)</option>
                      <option value="Unpaid">Unpaid Leave</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>From Date</label>
                    <input type="date" value={leaveFrom} onChange={(e) => setLeaveFrom(e.target.value)} />
                  </div>
                  <div className="field">
                    <label>To Date</label>
                    <input type="date" value={leaveTo} min={leaveFrom} onChange={(e) => setLeaveTo(e.target.value)} />
                  </div>
                  <div className="field full-span">
                    <label>Reason ({leavePreviewDays} working day{leavePreviewDays === 1 ? '' : 's'})</label>
                    <input value={leaveReason} onChange={(e) => setLeaveReason(e.target.value)} placeholder="Reason for leave..." />
                  </div>
                </div>
                {leaveSubmitted && leaveError && <div className="hint err">{leaveError}</div>}
                <div className="actions">
                  <button type="submit" className="btn primary">Submit Request</button>
                </div>
              </form>
            </section>

            <section className="card">
              <h2>Company Holidays ({holidays.length})</h2>
              {isAdmin && (
                <form onSubmit={addHoliday} className="inline-form" style={{ marginBottom: 12 }}>
                  <div className="field" style={{ maxWidth: 155 }}>
                    <label>Date</label>
                    <input type="date" value={holDate} onChange={(e) => setHolDate(e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Holiday Name</label>
                    <input value={holName} onChange={(e) => setHolName(e.target.value)} placeholder="e.g. Diwali" />
                  </div>
                  <button type="submit" className="btn small primary">+ Add</button>
                </form>
              )}
              {holidays.length === 0 ? (
                <div className="empty">No holidays configured yet.</div>
              ) : (
                <div className="table-wrap">
                  <table className="items">
                    <thead><tr><th>Date</th><th>Holiday</th>{isAdmin && <th></th>}</tr></thead>
                    <tbody>
                      {holidays.map((h) => (
                        <tr key={h.id}>
                          <td className="nowrap">{showDate(h.date)}</td>
                          <td className="strong">{h.name}</td>
                          {isAdmin && (
                            <td><div className="row-actions">
                              <button type="button" className="btn small danger" onClick={() => void removeHoliday(h.id)}>Delete</button>
                            </div></td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          <section className="card">
            <h2>Leave Requests ({visibleLeaveRequests.length})</h2>
            {visibleLeaveRequests.length === 0 ? (
              <div className="empty">No leave requests yet.</div>
            ) : (
              <div className="table-wrap">
                <table className="items">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Type &amp; Dates</th>
                      <th className="r">Days</th>
                      <th>Reason</th>
                      <th>Status</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleLeaveRequests.map((r) => (
                      <tr key={r.id}>
                        <td className="strong">{empName(r.employeeId)}</td>
                        <td className="small">
                          <span className="badge blue">{r.type}</span> {showDate(r.fromDate)} – {showDate(r.toDate)}
                        </td>
                        <td className="r">{r.days}</td>
                        <td className="small">
                          <div>{r.reason}</div>
                          {r.decidedBy && <div className="muted">By {r.decidedBy}</div>}
                        </td>
                        <td>
                          <span className={`badge ${r.status === 'Approved' ? 'green' : r.status === 'Rejected' ? 'red' : 'amber'}`}>
                            {r.status}
                          </span>
                        </td>
                        <td><div className="row-actions">
                          {isAdmin && r.status === 'Pending' && (
                            <>
                              <button type="button" className="btn small" onClick={() => void decideLeave(r, 'Approved')}>Approve</button>
                              <button type="button" className="btn small danger" onClick={() => void decideLeave(r, 'Rejected')}>Reject</button>
                            </>
                          )}
                          {(isAdmin || r.status === 'Pending') && (
                            <button type="button" className="btn small danger" onClick={() => void removeLeaveRequest(r.id)}>Delete</button>
                          )}
                        </div></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {tab === 'report' && (
        <section className="card">
          <h2>Monthly Attendance Report</h2>
          <div className="actions" style={{ marginTop: 0, marginBottom: 12, alignItems: 'end' }}>
            <div className="field" style={{ maxWidth: 180 }}>
              <label>Month</label>
              <input type="month" value={reportMonth} onChange={(e) => setReportMonth(e.target.value)} />
            </div>
            <button
              type="button"
              className="btn primary"
              disabled={monthlyReport.length === 0}
              onClick={() => {
                exportMonthlyAttendanceExcel(reportMonth, monthlyReport);
                toast(`Exported attendance-${reportMonth}.xlsx`);
              }}
            >
              Export Excel
            </button>
          </div>
          {monthlyReport.length === 0 ? (
            <div className="empty">No staff records for this month.</div>
          ) : (
            <div className="table-wrap">
              <table className="items">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th className="r">Present</th>
                    <th className="r">On Site</th>
                    <th className="r">Half</th>
                    <th className="r">Absent</th>
                    <th className="r">Leave</th>
                    <th className="r">Hol/Off</th>
                    <th className="r">Late</th>
                    <th className="r">Total Hrs</th>
                    <th className="r">OT Hrs</th>
                  </tr>
                </thead>
                <tbody>
                  {monthlyReport.map((r) => (
                    <tr key={r.employee.id}>
                      <td>
                        <div className="strong">{r.employee.name}</div>
                        <div className="desc">{r.employee.role}</div>
                      </td>
                      <td className="r">{r.present}</td>
                      <td className="r">{r.onSite}</td>
                      <td className="r">{r.halfDay}</td>
                      <td className="r">{r.absent}</td>
                      <td className="r">{r.onLeave}</td>
                      <td className="r muted">{r.holidays + r.weeklyOffs}</td>
                      <td className="r" style={{ color: r.lateCount > 0 ? 'var(--red)' : undefined, fontWeight: r.lateCount > 0 ? 600 : undefined }}>
                        {r.lateCount}
                      </td>
                      <td className="r strong">{r.totalHours}</td>
                      <td className="r green">{r.overtimeHours}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
