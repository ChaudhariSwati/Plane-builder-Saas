import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../AppContext';
import { FieldError } from '../components/FieldError';
import { showDate, todayISO, uid } from '../lib/format';
import {
  focusFirstError,
  normalizeEmail,
  normalizeIndianMobile,
  validateDate,
  validateEmail,
  validateMobile,
  validateText,
} from '../lib/validation';
import type { AttendanceMark, AttendanceRecord, AttendanceStatus, Employee, EmployeeRole } from '../types';

const ROLES: EmployeeRole[] = ['Admin', 'Sales', 'Site Engineer', 'Dispatch', 'Accounts', 'Technician'];
const ATTENDANCE: AttendanceStatus[] = ['Available', 'On Site', 'On Leave'];

export default function Hrms() {
  const { employees, leads, complaints, attendance, upsertEmployee, removeEmployee, upsertAttendance, toast } = useApp();

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<EmployeeRole>('Sales');
  const [department, setDepartment] = useState('Sales');
  const [joinedDate, setJoinedDate] = useState(todayISO());
  const [attendanceStatus, setAttendanceStatus] = useState<AttendanceStatus>('Available');

  // Manual attendance register
  const [attDate, setAttDate] = useState(todayISO());
  const [attRecords, setAttRecords] = useState<Record<string, { status: AttendanceMark; checkIn: string; checkOut: string; notes: string }>>({});
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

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
    return errs;
  }, [name, mobile, email, department, joinedDate]);

  const showErr = (k: string) => (submitted || touched[k] ? errors[k] : undefined);
  const touch = (k: string) => setTouched((prev) => ({ ...prev, [k]: true }));

  const stats = useMemo(() => {
    const active = employees.filter((e) => e.active);
    return {
      total: active.length,
      available: active.filter((e) => e.attendanceStatus === 'Available').length,
      onSite: active.filter((e) => e.attendanceStatus === 'On Site').length,
      onLeave: active.filter((e) => e.attendanceStatus === 'On Leave').length,
    };
  }, [employees]);

  function resetForm() {
    setEditingId(null);
    setName('');
    setMobile('');
    setEmail('');
    setRole('Sales');
    setDepartment('Sales');
    setJoinedDate(todayISO());
    setAttendanceStatus('Available');
    setTouched({});
    setSubmitted(false);
  }

  function startEdit(emp: Employee) {
    setEditingId(emp.id);
    setName(emp.name);
    setMobile(emp.mobile);
    setEmail(emp.email);
    setRole(emp.role);
    setDepartment(emp.department);
    setJoinedDate(emp.joinedDate);
    setAttendanceStatus(emp.attendanceStatus);
    setTouched({});
    setSubmitted(false);
  }

  async function saveEmployee(e: React.FormEvent) {
    e.preventDefault();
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
      attendanceStatus,
      active: existing?.active ?? true,
      joinedDate,
      createdAt: existing?.createdAt ?? now,
    };
    await upsertEmployee(record);
    toast(existing ? 'Employee updated' : 'Employee added');
    resetForm();
  }

  useEffect(() => {
    const next: Record<string, { status: AttendanceMark; checkIn: string; checkOut: string; notes: string }> = {};
    employees.forEach((emp) => {
      const existing = attendance.find((a) => a.employeeId === emp.id && a.date === attDate);
      next[emp.id] = {
        status: existing?.status ?? 'Present',
        checkIn: existing?.checkIn ?? '',
        checkOut: existing?.checkOut ?? '',
        notes: existing?.notes ?? '',
      };
    });
    setAttRecords(next);
  }, [attDate, employees, attendance]);

  async function saveAttendanceRegister() {
    const now = new Date().toISOString();
    for (const emp of employees) {
      const r = attRecords[emp.id] ?? { status: 'Present' as AttendanceMark, checkIn: '', checkOut: '', notes: '' };
      const existing = attendance.find((a) => a.employeeId === emp.id && a.date === attDate);
      const record: AttendanceRecord = {
        id: existing?.id ?? uid(),
        employeeId: emp.id,
        date: attDate,
        status: r.status,
        checkIn: r.checkIn || undefined,
        checkOut: r.checkOut || undefined,
        notes: r.notes || undefined,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      await upsertAttendance(record);
    }
    toast(`Attendance saved for ${showDate(attDate)}`);
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="breadcrumb">People &amp; Admin &gt; HRMS</div>
          <h1>HRMS — Staff, Roles &amp; Attendance</h1>
          <p className="muted">Manage sales executives, site engineers, dispatch drivers, accounts, and service technicians.</p>
        </div>
        {editingId && <button className="btn" onClick={resetForm}>+ Add Staff</button>}
      </div>

      <div className="kpi-grid">
        <div className="kpi-card"><small>Active Staff</small><strong>{stats.total}</strong></div>
        <div className="kpi-card"><small>Available</small><strong className="green">{stats.available}</strong></div>
        <div className="kpi-card"><small>On Site</small><strong style={{ color: 'var(--brand)' }}>{stats.onSite}</strong></div>
        <div className="kpi-card"><small>On Leave</small><strong style={{ color: '#b45309' }}>{stats.onLeave}</strong></div>
      </div>

      <section className="card">
        <h2>{editingId ? 'Edit Staff Member' : 'Add Staff Member'}</h2>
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
            <div className="field">
              <label>Today&apos;s Attendance</label>
              <select value={attendanceStatus} onChange={(e) => setAttendanceStatus(e.target.value as AttendanceStatus)}>
                {ATTENDANCE.map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
            </div>
          </div>
          <div className="actions">
            <button type="submit" className="btn primary">{editingId ? 'Save Staff' : 'Add Staff'}</button>
            {editingId && <button type="button" className="btn" onClick={resetForm}>Cancel</button>}
          </div>
        </form>
      </section>

      <section className="card">
        <h2>Staff Directory ({employees.length})</h2>
        {employees.length === 0 ? (
          <div className="empty">No staff added yet. Add your sales, engineering, driver, and technician team above.</div>
        ) : (
          <div className="table-wrap">
            <table className="items">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Role / Dept</th>
                  <th>Workload</th>
                  <th>Attendance</th>
                  <th>Joined</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {employees.map((emp) => {
                  const leadCount = leads.filter((l) => l.assignedEmployeeId === emp.id && l.status !== 'Won' && l.status !== 'Lost').length;
                  const ticketCount = complaints.filter((c) => c.assignedEmployeeId === emp.id && c.status !== 'Resolved' && c.status !== 'Closed').length;
                  return (
                    <tr key={emp.id}>
                      <td>
                        <div className="strong">{emp.name}</div>
                        <div className="desc">{emp.mobile}{emp.email ? ` · ${emp.email}` : ''}</div>
                      </td>
                      <td>
                        <span className="badge blue">{emp.role}</span>
                        <div className="desc">{emp.department}</div>
                      </td>
                      <td className="small">{leadCount} leads · {ticketCount} tickets</td>
                      <td>
                        <select
                          value={emp.attendanceStatus}
                          style={{ minHeight: 34, padding: '4px 8px', width: 'auto' }}
                          onChange={async (e) => {
                            await upsertEmployee({ ...emp, attendanceStatus: e.target.value as AttendanceStatus });
                            toast(`${emp.name}: ${e.target.value}`);
                          }}
                        >
                          {ATTENDANCE.map((a) => <option key={a} value={a}>{a}</option>)}
                        </select>
                      </td>
                      <td className="nowrap small">{showDate(emp.joinedDate)}</td>
                      <td className="row-actions">
                        <button className="btn small" onClick={() => startEdit(emp)}>Edit</button>
                        <button
                          className="btn small danger"
                          onClick={() => {
                            if (window.confirm(`Remove ${emp.name} from HRMS?`)) removeEmployee(emp.id);
                          }}
                        >Delete</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card">
        <h2>Manual Attendance Register</h2>
        <div className="field" style={{ maxWidth: 160, marginBottom: 10 }}>
          <label>Date</label>
          <input type="date" value={attDate} onChange={(e) => setAttDate(e.target.value)} />
        </div>
        {employees.length === 0 ? (
          <div className="empty">Add staff first to mark attendance.</div>
        ) : (
          <div className="table-wrap">
            <table className="items">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Check In</th>
                  <th>Check Out</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {employees.map((emp) => {
                  const r = attRecords[emp.id] ?? { status: 'Present' as AttendanceMark, checkIn: '', checkOut: '', notes: '' };
                  return (
                    <tr key={emp.id}>
                      <td>
                        <div className="strong">{emp.name}</div>
                        <div className="desc small">{emp.mobile}</div>
                      </td>
                      <td className="small">{emp.role}</td>
                      <td>
                        <select
                          value={r.status}
                          onChange={(e) =>
                            setAttRecords((prev) => ({
                              ...prev,
                              [emp.id]: { ...(prev[emp.id] ?? r), status: e.target.value as AttendanceMark },
                            }))
                          }
                        >
                          {['Present', 'Absent', 'On Site', 'On Leave'].map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <input
                          type="time"
                          value={r.checkIn}
                          onChange={(e) =>
                            setAttRecords((prev) => ({
                              ...prev,
                              [emp.id]: { ...(prev[emp.id] ?? r), checkIn: e.target.value },
                            }))
                          }
                        />
                      </td>
                      <td>
                        <input
                          type="time"
                          value={r.checkOut}
                          onChange={(e) =>
                            setAttRecords((prev) => ({
                              ...prev,
                              [emp.id]: { ...(prev[emp.id] ?? r), checkOut: e.target.value },
                            }))
                          }
                        />
                      </td>
                      <td>
                        <input
                          value={r.notes}
                          onChange={(e) =>
                            setAttRecords((prev) => ({
                              ...prev,
                              [emp.id]: { ...(prev[emp.id] ?? r), notes: e.target.value },
                            }))
                          }
                          placeholder="Notes..."
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="actions" style={{ marginTop: 10 }}>
          <button className="btn primary" onClick={saveAttendanceRegister}>Save Attendance</button>
        </div>
      </section>
    </div>
  );
}
