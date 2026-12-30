import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../AppContext';
import { FieldError } from '../components/FieldError';
import { showDate, todayISO, uid } from '../lib/format';
import {
  buildComplaintCustomerUpdate,
  checkComplaintWarranty,
  COMPLAINT_SLA_HOURS,
  getComplaintSlaStatus,
  getRepeatComplaintCount,
} from '../lib/operations';
import {
  focusFirstError,
  normalizeIndianMobile,
  validateMobile,
  validateQuantity,
  validateText,
} from '../lib/validation';
import type { Complaint, ComplaintPriority, ComplaintStatus, DispatchLine } from '../types';

const STATUS_COLOR: Record<ComplaintStatus, string> = {
  Open: 'red',
  Assigned: 'amber',
  'In Progress': 'blue',
  'Waiting for Spares': 'amber',
  Resolved: 'green',
  Closed: 'gray',
};

export default function Complaints() {
  const {
    profile,
    complaints,
    quotes,
    dispatches,
    inventory,
    employees,
    upsertComplaint,
    removeComplaint,
    takeComplaintNumber,
    toast,
  } = useApp();

  const [editingId, setEditingId] = useState<string | null>(null);
  const [customerName, setCustomerName] = useState('');
  const [mobile, setMobile] = useState('');
  const [siteAddress, setSiteAddress] = useState('');
  const [quoteId, setQuoteId] = useState('');
  const [dispatchId, setDispatchId] = useState('');
  const [category, setCategory] = useState('Tripping / Fault');
  const [priority, setPriority] = useState<ComplaintPriority>('Medium');
  const [assignedEmployeeId, setAssignedEmployeeId] = useState('');
  const [status, setStatus] = useState<ComplaintStatus>('Open');
  const [description, setDescription] = useState('');
  const [resolutionNotes, setResolutionNotes] = useState('');
  const [sparesUsed, setSparesUsed] = useState<DispatchLine[]>([]);

  const [spareCat, setSpareCat] = useState('');
  const [spareQty, setSpareQty] = useState('1');
  const [spareQtyErr, setSpareQtyErr] = useState<string | undefined>();
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const formRef = useRef<HTMLFormElement>(null);
  const today = todayISO();

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const empName = (id?: string) => employees.find((e) => e.id === id)?.name || 'Unassigned';

  const formWarranty = useMemo(
    () => checkComplaintWarranty({ quoteId: quoteId || undefined, dispatchId: dispatchId || undefined }, quotes, dispatches, today),
    [quoteId, dispatchId, quotes, dispatches, today],
  );
  const formRepeatCount = useMemo(
    () =>
      customerName.trim() || mobile.trim()
        ? getRepeatComplaintCount({ id: editingId ?? '__new__', mobile, customerName }, complaints)
        : 0,
    [editingId, mobile, customerName, complaints],
  );

  async function copyCustomerUpdate(c: Complaint) {
    const sla = getComplaintSlaStatus(c, nowMs);
    const text = buildComplaintCustomerUpdate(c, sla.label, empName(c.assignedEmployeeId), profile.name);
    try {
      await navigator.clipboard.writeText(text);
      toast('Customer update text copied');
    } catch {
      toast('Copy blocked by browser');
    }
  }

  const errors = useMemo(() => {
    const errs: Record<string, string> = {};
    const nameRes = validateText(customerName, 'Customer Name', { required: true, maxLength: 120 });
    if (!nameRes.ok) errs.customerName = nameRes.error!;
    const mobRes = validateMobile(mobile, { required: true, label: 'Mobile' });
    if (!mobRes.ok) errs.mobile = mobRes.error!;
    const addrRes = validateText(siteAddress, 'Site Address', { required: false, maxLength: 300 });
    if (!addrRes.ok) errs.siteAddress = addrRes.error!;
    const descRes = validateText(description, 'Issue Description', { required: true, maxLength: 500 });
    if (!descRes.ok) errs.description = descRes.error!;
    const resRes = validateText(resolutionNotes, 'Resolution Notes', { required: false, maxLength: 500 });
    if (!resRes.ok) errs.resolutionNotes = resRes.error!;
    return errs;
  }, [customerName, mobile, siteAddress, description, resolutionNotes]);

  const showErr = (k: string) => (submitted || touched[k] ? errors[k] : undefined);
  const touch = (k: string) => setTouched((prev) => ({ ...prev, [k]: true }));

  function resetForm() {
    setEditingId(null);
    setCustomerName('');
    setMobile('');
    setSiteAddress('');
    setQuoteId('');
    setDispatchId('');
    setCategory('Tripping / Fault');
    setPriority('Medium');
    setAssignedEmployeeId('');
    setStatus('Open');
    setDescription('');
    setResolutionNotes('');
    setSparesUsed([]);
    setTouched({});
    setSubmitted(false);
    setSpareQtyErr(undefined);
  }

  function loadEdit(c: Complaint) {
    setEditingId(c.id);
    setCustomerName(c.customerName);
    setMobile(c.mobile);
    setSiteAddress(c.siteAddress);
    setQuoteId(c.quoteId ?? '');
    setDispatchId(c.dispatchId ?? '');
    setCategory(c.category);
    setPriority(c.priority);
    setAssignedEmployeeId(c.assignedEmployeeId ?? '');
    setStatus(c.status);
    setDescription(c.description);
    setResolutionNotes(c.resolutionNotes);
    setSparesUsed(structuredClone(c.sparesUsed));
    setTouched({});
    setSubmitted(false);
    setSpareQtyErr(undefined);
  }

  function addSpare() {
    if (!spareCat.trim()) return toast('Select or enter a spare part Cat No.');
    const qtyRes = validateQuantity(spareQty, 'Spare qty', { allowZero: false });
    setSpareQtyErr(qtyRes.error);
    if (!qtyRes.ok) return toast(qtyRes.error!);
    const inv = inventory.find((i) => i.cat.toUpperCase() === spareCat.trim().toUpperCase());
    setSparesUsed((prev) => [
      ...prev,
      {
        id: uid(),
        inventoryItemId: inv?.id,
        cat: spareCat.trim().toUpperCase(),
        desc: inv?.name || 'Replacement spare',
        qty: qtyRes.value,
      },
    ]);
    setSpareCat('');
    setSpareQty('1');
    setSpareQtyErr(undefined);
  }

  async function saveComplaint(e: React.FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    const first = Object.values(errors)[0];
    if (first) {
      requestAnimationFrame(() => focusFirstError(formRef.current));
      return toast(first);
    }
    const now = new Date().toISOString();
    const existing = editingId ? complaints.find((c) => c.id === editingId) : undefined;
    const ticketNo = existing?.ticketNo || (await takeComplaintNumber());
    const finalStatus: ComplaintStatus =
      status === 'Open' && assignedEmployeeId ? 'Assigned' : status;

    const record: Complaint = {
      id: existing?.id ?? uid(),
      ticketNo,
      customerName: customerName.trim(),
      mobile: normalizeIndianMobile(mobile),
      siteAddress: siteAddress.trim(),
      quoteId: quoteId || undefined,
      dispatchId: dispatchId || undefined,
      category,
      priority,
      description: description.trim(),
      assignedEmployeeId: assignedEmployeeId || undefined,
      status: finalStatus,
      sparesUsed,
      sparesDeducted: existing?.sparesDeducted ?? false,
      resolutionNotes: resolutionNotes.trim(),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      resolvedAt: finalStatus === 'Resolved' || finalStatus === 'Closed' ? existing?.resolvedAt ?? now : undefined,
    };

    await upsertComplaint(record);
    toast(`${ticketNo} saved`);
    resetForm();
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="breadcrumb">Projects &amp; Execution &gt; Complaints</div>
          <h1>Complaints &amp; Service Tickets</h1>
          <p className="muted">Log site issues, assign technicians from HRMS, and track spare-part replacements.</p>
        </div>
        {editingId && <button className="btn" onClick={resetForm}>+ Log New Complaint</button>}
      </div>

      <section className="card">
        <h2>{editingId ? 'Update Ticket' : 'Log New Complaint'}</h2>
        <form ref={formRef} onSubmit={saveComplaint} noValidate>
          <div className="two-col">
            <div className={`field${showErr('customerName') ? ' has-error' : ''}`}>
              <label>Customer Name <span className="req">*</span></label>
              <input value={customerName} aria-invalid={Boolean(showErr('customerName'))} onChange={(e) => setCustomerName(e.target.value)} onBlur={() => touch('customerName')} />
              <FieldError error={showErr('customerName')} />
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
            <div className="field">
              <label>Linked Quotation (optional)</label>
              <select
                value={quoteId}
                onChange={(e) => {
                  setQuoteId(e.target.value);
                  const q = quotes.find((x) => x.id === e.target.value);
                  if (q) {
                    if (!customerName) setCustomerName(q.party.name);
                    if (!mobile) setMobile(q.party.mobile);
                    if (!siteAddress) setSiteAddress(q.party.address);
                  }
                }}
              >
                <option value="">-- None --</option>
                {quotes.map((q) => <option key={q.id} value={q.id}>{q.number} — {q.party.name}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Linked Dispatch (optional)</label>
              <select value={dispatchId} onChange={(e) => setDispatchId(e.target.value)}>
                <option value="">-- None --</option>
                {dispatches.map((d) => <option key={d.id} value={d.id}>{d.challanNo} — {d.customerName}</option>)}
              </select>
            </div>
            <div className={`field full-span${showErr('siteAddress') ? ' has-error' : ''}`}>
              <label>Site Address</label>
              <input value={siteAddress} aria-invalid={Boolean(showErr('siteAddress'))} onChange={(e) => setSiteAddress(e.target.value)} onBlur={() => touch('siteAddress')} />
              <FieldError error={showErr('siteAddress')} />
            </div>
            <div className="field">
              <label>Issue Category</label>
              <select value={category} onChange={(e) => setCategory(e.target.value)}>
                <option>Tripping / Fault</option>
                <option>Component Failure</option>
                <option>Wiring / Loose Connection</option>
                <option>Panel Enclosure / Damage</option>
                <option>Shortage in Dispatch</option>
                <option>Other</option>
              </select>
            </div>
            <div className="field">
              <label>Priority (SLA Target)</label>
              <select value={priority} onChange={(e) => setPriority(e.target.value as ComplaintPriority)}>
                <option value="Low">Low ({COMPLAINT_SLA_HOURS.Low}h SLA)</option>
                <option value="Medium">Medium ({COMPLAINT_SLA_HOURS.Medium}h SLA)</option>
                <option value="High">High ({COMPLAINT_SLA_HOURS.High}h SLA)</option>
                <option value="Critical">Critical ({COMPLAINT_SLA_HOURS.Critical}h SLA)</option>
              </select>
            </div>
            <div className="field">
              <label>Assign Technician (HRMS)</label>
              <select value={assignedEmployeeId} onChange={(e) => setAssignedEmployeeId(e.target.value)}>
                <option value="">-- Unassigned --</option>
                {employees.filter((e) => e.active).map((emp) => (
                  <option key={emp.id} value={emp.id}>{emp.name} ({emp.role})</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Status</label>
              <select value={status} onChange={(e) => setStatus(e.target.value as ComplaintStatus)}>
                {Object.keys(STATUS_COLOR).map((st) => <option key={st} value={st}>{st}</option>)}
              </select>
            </div>
            <div className={`field full-span${showErr('description') ? ' has-error' : ''}`}>
              <label>Issue Description <span className="req">*</span></label>
              <textarea rows={2} value={description} aria-invalid={Boolean(showErr('description'))} onChange={(e) => setDescription(e.target.value)} onBlur={() => touch('description')} />
              <FieldError error={showErr('description')} />
            </div>
            <div className={`field full-span${showErr('resolutionNotes') ? ' has-error' : ''}`}>
              <label>Resolution Notes</label>
              <textarea rows={2} value={resolutionNotes} aria-invalid={Boolean(showErr('resolutionNotes'))} onChange={(e) => setResolutionNotes(e.target.value)} onBlur={() => touch('resolutionNotes')} placeholder="Root cause & action taken" />
              <FieldError error={showErr('resolutionNotes')} />
            </div>
          </div>

          {(formWarranty.status !== 'unknown' || formRepeatCount > 0) && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
              {formWarranty.status === 'in_warranty' && (
                <span className="badge green">
                  In warranty till {showDate(formWarranty.expiryDate)} ({formWarranty.sourceLabel}, {formWarranty.daysRemaining}d left)
                </span>
              )}
              {formWarranty.status === 'expired' && (
                <span className="badge red">
                  Out of warranty (expired {showDate(formWarranty.expiryDate)} · {formWarranty.sourceLabel})
                </span>
              )}
              {formRepeatCount > 0 && (
                <span className="badge amber">
                  Repeat complaint: {formRepeatCount} prior ticket{formRepeatCount === 1 ? '' : 's'} for this customer
                </span>
              )}
            </div>
          )}

          <div style={{ marginTop: 12 }}>
            <div className="small strong" style={{ marginBottom: 6 }}>Spares Used (deducted from Inventory when Resolved/Closed)</div>
            <div className="inline-form">
              <div className="field">
                <input
                  list="inv-spares"
                  value={spareCat}
                  onChange={(e) => setSpareCat(e.target.value.toUpperCase())}
                  placeholder="Enter or pick Inventory Cat No."
                />
                <datalist id="inv-spares">
                  {inventory.map((i) => <option key={i.id} value={i.cat}>{i.name} ({i.stockQty} {i.unit})</option>)}
                </datalist>
              </div>
              <div className={`field${spareQtyErr ? ' has-error' : ''}`} style={{ maxWidth: 110 }}>
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={spareQty}
                  aria-invalid={Boolean(spareQtyErr)}
                  onChange={(e) => {
                    setSpareQty(e.target.value);
                    setSpareQtyErr(undefined);
                  }}
                  onBlur={() => setSpareQtyErr(validateQuantity(spareQty, 'Spare qty', { allowZero: false }).error)}
                />
                <FieldError error={spareQtyErr} />
              </div>
              <button type="button" className="btn small" onClick={addSpare}>+ Add Spare</button>
            </div>
            {sparesUsed.length > 0 && (
              <div className="actions" style={{ marginTop: 8 }}>
                {sparesUsed.map((sp) => (
                  <span key={sp.id} className="pill">
                    {sp.cat} × {sp.qty}{' '}
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ padding: '0 4px' }}
                      onClick={() => setSparesUsed((p) => p.filter((x) => x.id !== sp.id))}
                    >✕</button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="actions">
            <button type="submit" className="btn primary">{editingId ? 'Save Ticket' : 'Create Complaint Ticket'}</button>
            {editingId && <button type="button" className="btn" onClick={resetForm}>Cancel</button>}
          </div>
        </form>
      </section>

      <section className="card">
        <h2>Tickets ({complaints.length})</h2>
        {complaints.length === 0 ? (
          <div className="empty">No complaints logged.</div>
        ) : (
          <div className="table-wrap">
            <table className="items">
              <thead>
                <tr>
                  <th>Ticket</th>
                  <th>Customer</th>
                  <th>Issue &amp; Warranty</th>
                  <th>Technician</th>
                  <th>Priority / SLA</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {complaints.map((c) => {
                  const sla = getComplaintSlaStatus(c, nowMs);
                  const warranty = checkComplaintWarranty(c, quotes, dispatches, today);
                  const repeatCount = getRepeatComplaintCount(c, complaints);
                  return (
                    <tr key={c.id}>
                      <td className="cat">
                        <div>{c.ticketNo}</div>
                        {repeatCount > 0 && (
                          <span className="badge amber" style={{ marginTop: 4 }}>Repeat ×{repeatCount + 1}</span>
                        )}
                      </td>
                      <td>
                        <div className="strong">{c.customerName}</div>
                        <div className="desc">{c.mobile}</div>
                      </td>
                      <td>
                        <div className="strong small">{c.category}</div>
                        <div className="desc">{c.description}</div>
                        {warranty.status !== 'unknown' && (
                          <div style={{ marginTop: 4 }}>
                            <span className={`badge ${warranty.status === 'in_warranty' ? 'green' : 'red'}`}>
                              {warranty.status === 'in_warranty' ? 'In Warranty' : 'Warranty Expired'} · {showDate(warranty.expiryDate)}
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="small">{empName(c.assignedEmployeeId)}</td>
                      <td>
                        <span className={`badge ${c.priority === 'Critical' || c.priority === 'High' ? 'red' : 'gray'}`}>{c.priority}</span>
                        <div
                          className="small"
                          style={{
                            marginTop: 4,
                            fontWeight: 600,
                            color: sla.isClosed ? 'var(--muted)' : sla.isOverdue ? 'var(--red)' : 'var(--green)',
                          }}
                        >
                          {sla.label}
                        </div>
                      </td>
                      <td><span className={`badge ${STATUS_COLOR[c.status]}`}>{c.status}</span></td>
                      <td><div className="row-actions">
                        <button className="btn small" onClick={() => void copyCustomerUpdate(c)}>Copy Update</button>
                        <button className="btn small" onClick={() => loadEdit(c)}>Manage</button>
                        <button
                          className="btn small danger"
                          onClick={() => {
                            if (window.confirm(`Delete ticket ${c.ticketNo}?`)) removeComplaint(c.id);
                          }}
                        >Delete</button>
                      </div></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
