import { useState } from 'react';
import { useApp } from '../AppContext';
import { num, uid } from '../lib/format';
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

  const empName = (id?: string) => employees.find((e) => e.id === id)?.name || 'Unassigned';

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
  }

  function addSpare() {
    if (!spareCat.trim()) return toast('Select or enter a spare part Cat No.');
    const inv = inventory.find((i) => i.cat.toUpperCase() === spareCat.trim().toUpperCase());
    setSparesUsed((prev) => [
      ...prev,
      {
        id: uid(),
        inventoryItemId: inv?.id,
        cat: spareCat.trim().toUpperCase(),
        desc: inv?.name || 'Replacement spare',
        qty: Math.max(1, num(spareQty)),
      },
    ]);
    setSpareCat('');
    setSpareQty('1');
  }

  async function saveComplaint(e: React.FormEvent) {
    e.preventDefault();
    if (!customerName.trim() || !mobile.trim() || !description.trim()) {
      return toast('Customer name, mobile, and issue description are required');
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
      mobile: mobile.trim(),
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
        <form onSubmit={saveComplaint}>
          <div className="two-col">
            <div className="field">
              <label>Customer Name <span className="req">*</span></label>
              <input value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
            </div>
            <div className="field">
              <label>Mobile <span className="req">*</span></label>
              <input value={mobile} inputMode="tel" onChange={(e) => setMobile(e.target.value)} />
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
            <div className="field full-span">
              <label>Site Address</label>
              <input value={siteAddress} onChange={(e) => setSiteAddress(e.target.value)} />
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
              <label>Priority</label>
              <select value={priority} onChange={(e) => setPriority(e.target.value as ComplaintPriority)}>
                <option value="Low">Low</option>
                <option value="Medium">Medium</option>
                <option value="High">High</option>
                <option value="Critical">Critical</option>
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
            <div className="field full-span">
              <label>Issue Description <span className="req">*</span></label>
              <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
            </div>
            <div className="field full-span">
              <label>Resolution Notes</label>
              <textarea rows={2} value={resolutionNotes} onChange={(e) => setResolutionNotes(e.target.value)} placeholder="Root cause & action taken" />
            </div>
          </div>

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
              <div className="field" style={{ maxWidth: 90 }}>
                <input type="number" min={1} value={spareQty} onChange={(e) => setSpareQty(e.target.value)} />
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
                  <th>Issue</th>
                  <th>Technician</th>
                  <th>Priority</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {complaints.map((c) => (
                  <tr key={c.id}>
                    <td className="cat">{c.ticketNo}</td>
                    <td>
                      <div className="strong">{c.customerName}</div>
                      <div className="desc">{c.mobile}</div>
                    </td>
                    <td>
                      <div className="strong small">{c.category}</div>
                      <div className="desc">{c.description}</div>
                    </td>
                    <td className="small">{empName(c.assignedEmployeeId)}</td>
                    <td><span className={`badge ${c.priority === 'Critical' || c.priority === 'High' ? 'red' : 'gray'}`}>{c.priority}</span></td>
                    <td><span className={`badge ${STATUS_COLOR[c.status]}`}>{c.status}</span></td>
                    <td className="row-actions">
                      <button className="btn small" onClick={() => loadEdit(c)}>Manage</button>
                      <button
                        className="btn small danger"
                        onClick={() => {
                          if (window.confirm(`Delete ticket ${c.ticketNo}?`)) removeComplaint(c.id);
                        }}
                      >Delete</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
