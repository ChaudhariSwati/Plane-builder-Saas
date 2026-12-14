import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useApp } from '../AppContext';
import { showDate, todayISO, uid } from '../lib/format';
import { followUpUrgency, markFollowUpDone, rescheduleFollowUp } from '../lib/operations';
import type { FollowUpOutcome, Lead, LeadStatus, SiteVisit } from '../types';

const STATUS_BADGE: Record<LeadStatus, string> = {
  New: 'blue',
  Contacted: 'gray',
  'Follow-Up Scheduled': 'amber',
  'Site Visit Scheduled': 'amber',
  Quoted: 'blue',
  Won: 'green',
  Lost: 'red',
};

const emptyLeadForm = () => ({
  customerName: '',
  mobile: '',
  alternateMobile: '',
  email: '',
  address: '',
  city: '',
  district: '',
  state: 'Uttar Pradesh',
  pincode: '',
  source: 'Direct Call',
  requirementNotes: '',
  assignedEmployeeId: '',
  nextFollowUpDate: todayISO(),
  status: 'New' as LeadStatus,
});

export default function Leads() {
  const { leads, employees, quotes, upsertLead, removeLead, toast } = useApp();
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const today = todayISO();

  const [view, setView] = useState<'list' | 'new'>('list');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [selectedId, setSelectedId] = useState<string>(() => params.get('id') ?? '');
  const [form, setForm] = useState(emptyLeadForm);
  const [editingId, setEditingId] = useState<string | null>(null);

  // Follow-up action state
  const [reschedDate, setReschedDate] = useState(today);
  const [reschedNote, setReschedNote] = useState('');
  const [doneOutcome, setDoneOutcome] = useState<FollowUpOutcome>('Interested');
  const [doneNextDate, setDoneNextDate] = useState('');
  const [doneNote, setDoneNote] = useState('');

  // Site visit form state
  const [svDate, setSvDate] = useState(today);
  const [svTime, setSvTime] = useState('11:00');
  const [svEngineerId, setSvEngineerId] = useState('');
  const [svSpec, setSvSpec] = useState('');
  const [svLoad, setSvLoad] = useState('');
  const [svNotes, setSvNotes] = useState('');

  useEffect(() => {
    const qId = params.get('id');
    if (qId) {
      setSelectedId(qId);
      setView('list');
    }
  }, [params]);

  const empName = (id?: string) => employees.find((e) => e.id === id)?.name || 'Unassigned';

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return leads.filter((l) => {
      if (statusFilter !== 'ALL' && l.status !== statusFilter) return false;
      if (!q) return true;
      return [l.customerName, l.mobile, l.alternateMobile, l.city, l.email, empName(l.assignedEmployeeId)]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leads, search, statusFilter, employees]);

  const selected = useMemo(
    () => leads.find((l) => l.id === selectedId) ?? filtered[0] ?? null,
    [leads, filtered, selectedId],
  );

  function openNew() {
    setEditingId(null);
    setForm(emptyLeadForm());
    setView('new');
  }

  function openEdit(lead: Lead) {
    setEditingId(lead.id);
    setForm({
      customerName: lead.customerName,
      mobile: lead.mobile,
      alternateMobile: lead.alternateMobile,
      email: lead.email,
      address: lead.address,
      city: lead.city,
      district: lead.district,
      state: lead.state,
      pincode: lead.pincode,
      source: lead.source,
      requirementNotes: lead.requirementNotes,
      assignedEmployeeId: lead.assignedEmployeeId ?? '',
      nextFollowUpDate: lead.nextFollowUpDate,
      status: lead.status,
    });
    setView('new');
  }

  async function saveLeadForm(e: React.FormEvent) {
    e.preventDefault();
    if (!form.customerName.trim() || !form.mobile.trim() || !form.city.trim()) {
      return toast('Customer name, mobile, and city are required');
    }
    const now = new Date().toISOString();
    const existing = editingId ? leads.find((l) => l.id === editingId) : undefined;
    const record: Lead = existing
      ? {
          ...existing,
          ...form,
          assignedEmployeeId: form.assignedEmployeeId || undefined,
          updatedAt: now,
        }
      : {
          id: uid(),
          ...form,
          assignedEmployeeId: form.assignedEmployeeId || undefined,
          followUpLogs: form.nextFollowUpDate
            ? [
                {
                  id: uid(),
                  date: form.nextFollowUpDate,
                  action: 'Scheduled',
                  outcome: 'Pending',
                  note: 'Initial follow-up scheduled',
                  byEmployeeId: form.assignedEmployeeId || undefined,
                  createdAt: now,
                },
              ]
            : [],
          siteVisits: [],
          createdAt: now,
          updatedAt: now,
        };

    await upsertLead(record);
    setSelectedId(record.id);
    setParams({ id: record.id });
    setView('list');
    toast(existing ? 'Lead updated' : 'Lead created');
  }

  async function onReschedule() {
    if (!selected || !reschedDate) return toast('Pick a follow-up date');
    const updated = rescheduleFollowUp(selected, reschedDate, reschedNote, selected.assignedEmployeeId);
    await upsertLead(updated);
    setReschedNote('');
    toast(`Follow-up rescheduled to ${showDate(reschedDate)}`);
  }

  async function onMarkDone() {
    if (!selected) return;
    const updated = markFollowUpDone(selected, doneOutcome, doneNote, doneNextDate, selected.assignedEmployeeId);
    await upsertLead(updated);
    setDoneNote('');
    setDoneNextDate('');
    toast('Follow-up marked done');
  }

  async function onScheduleVisit(e: React.FormEvent) {
    e.preventDefault();
    if (!selected || !svDate) return toast('Select a site visit date');
    const visit: SiteVisit = {
      id: uid(),
      scheduledDate: svDate,
      scheduledTime: svTime,
      engineerId: svEngineerId || selected.assignedEmployeeId || undefined,
      address: [selected.address, selected.city].filter(Boolean).join(', '),
      panelSpec: svSpec.trim(),
      loadRequirement: svLoad.trim(),
      notes: svNotes.trim(),
      status: 'Scheduled',
    };
    const updated: Lead = {
      ...selected,
      status: 'Site Visit Scheduled',
      siteVisits: [visit, ...selected.siteVisits],
      updatedAt: new Date().toISOString(),
    };
    await upsertLead(updated);
    setSvSpec('');
    setSvLoad('');
    setSvNotes('');
    toast('Site visit scheduled');
  }

  async function updateVisitStatus(visitId: string, status: SiteVisit['status']) {
    if (!selected) return;
    const now = new Date().toISOString();
    const updated: Lead = {
      ...selected,
      siteVisits: selected.siteVisits.map((v) =>
        v.id === visitId ? { ...v, status, completedAt: status === 'Completed' ? now : v.completedAt } : v,
      ),
      updatedAt: now,
    };
    await upsertLead(updated);
    toast(`Site visit marked ${status}`);
  }

  const f = (k: keyof ReturnType<typeof emptyLeadForm>) => (v: string) => setForm((x) => ({ ...x, [k]: v }));

  if (view === 'new') {
    return (
      <div>
        <div className="page-head">
          <div>
            <div className="breadcrumb">Leads &gt; {editingId ? 'Edit' : 'New'}</div>
            <h1>{editingId ? 'Edit lead' : 'New lead'}</h1>
          </div>
          <button className="btn" onClick={() => setView('list')}>← Back to Leads</button>
        </div>

        <form onSubmit={saveLeadForm}>
          <section className="card">
            <h2>Contact details</h2>
            <div className="two-col">
              <div className="field">
                <label>Customer / business name <span className="req">*</span></label>
                <input value={form.customerName} onChange={(e) => f('customerName')(e.target.value)} placeholder="e.g. Suryoday Industrial Panels" />
              </div>
              <div className="field">
                <label>Mobile <span className="req">*</span></label>
                <input value={form.mobile} inputMode="tel" onChange={(e) => f('mobile')(e.target.value)} placeholder="10-digit mobile" />
              </div>
              <div className="field">
                <label>Alternate mobile</label>
                <input value={form.alternateMobile} inputMode="tel" onChange={(e) => f('alternateMobile')(e.target.value)} />
              </div>
              <div className="field">
                <label>Email</label>
                <input type="email" value={form.email} onChange={(e) => f('email')(e.target.value)} />
              </div>
              <div className="field full-span">
                <label>Address</label>
                <textarea rows={2} value={form.address} onChange={(e) => f('address')(e.target.value)} />
              </div>
              <div className="field">
                <label>City <span className="req">*</span></label>
                <input value={form.city} onChange={(e) => f('city')(e.target.value)} placeholder="Lucknow" />
              </div>
              <div className="field">
                <label>District</label>
                <input value={form.district} onChange={(e) => f('district')(e.target.value)} />
              </div>
              <div className="field">
                <label>State</label>
                <input value={form.state} onChange={(e) => f('state')(e.target.value)} />
              </div>
              <div className="field">
                <label>Pincode</label>
                <input value={form.pincode} inputMode="numeric" onChange={(e) => f('pincode')(e.target.value)} />
              </div>
            </div>
          </section>

          <section className="card">
            <h2>Assignment &amp; Follow-up</h2>
            <div className="two-col">
              <div className="field">
                <label>Assign employee (HRMS)</label>
                <select value={form.assignedEmployeeId} onChange={(e) => f('assignedEmployeeId')(e.target.value)}>
                  <option value="">-- Unassigned --</option>
                  {employees.filter((e) => e.active).map((emp) => (
                    <option key={emp.id} value={emp.id}>{emp.name} ({emp.role})</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Follow-up date</label>
                <input type="date" value={form.nextFollowUpDate} onChange={(e) => f('nextFollowUpDate')(e.target.value)} />
              </div>
              <div className="field">
                <label>Lead source</label>
                <select value={form.source} onChange={(e) => f('source')(e.target.value)}>
                  <option>Direct Call</option>
                  <option>Walk-in</option>
                  <option>Channel Partner</option>
                  <option>Referral</option>
                  <option>Website / WhatsApp</option>
                </select>
              </div>
              <div className="field">
                <label>Status</label>
                <select value={form.status} onChange={(e) => f('status')(e.target.value)}>
                  {Object.keys(STATUS_BADGE).map((st) => (
                    <option key={st} value={st}>{st}</option>
                  ))}
                </select>
              </div>
              <div className="field full-span">
                <label>Panel / Project requirement notes</label>
                <textarea rows={2} value={form.requirementNotes} onChange={(e) => f('requirementNotes')(e.target.value)} placeholder="e.g. 400A PCC + APFC panel, 36kA MCCB incomer" />
              </div>
            </div>
          </section>

          <div className="actions sticky">
            <button type="submit" className="btn primary big">{editingId ? 'Save changes' : 'Create lead'}</button>
            <button type="button" className="btn" onClick={() => setView('list')}>Cancel</button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="breadcrumb">Sales &amp; Pre-Sales &gt; Leads</div>
          <h1>Leads &amp; Site Visits</h1>
          <p className="muted">Capture inquiries, assign staff, manage follow-ups, and convert to QuoteDesk quotations.</p>
        </div>
        <button className="btn primary" onClick={openNew}>+ New lead</button>
      </div>

      <div className="split-view">
        <div className="card">
          <div className="inline-form" style={{ marginBottom: 12 }}>
            <div className="field">
              <input placeholder="Search by name, mobile, city or assignee..." value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <div className="field" style={{ maxWidth: 190 }}>
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="ALL">All statuses ({leads.length})</option>
                {Object.keys(STATUS_BADGE).map((st) => (
                  <option key={st} value={st}>{st}</option>
                ))}
              </select>
            </div>
          </div>

          {filtered.length === 0 ? (
            <div className="empty">No leads yet. Click <strong>+ New lead</strong> to add your first inquiry.</div>
          ) : (
            <div className="table-wrap">
              <table className="items">
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th>Assignee</th>
                    <th>Follow-up</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((lead) => {
                    const urgency = followUpUrgency(lead, today);
                    const isSel = selected?.id === lead.id;
                    return (
                      <tr
                        key={lead.id}
                        onClick={() => { setSelectedId(lead.id); setParams({ id: lead.id }); }}
                        style={{ cursor: 'pointer', background: isSel ? '#eff4ff' : undefined }}
                      >
                        <td>
                          <div className="strong">{lead.customerName}</div>
                          <div className="desc">{lead.mobile} · {lead.city}</div>
                        </td>
                        <td className="small">{empName(lead.assignedEmployeeId)}</td>
                        <td className="nowrap small">
                          {lead.nextFollowUpDate ? showDate(lead.nextFollowUpDate) : '—'}
                          {urgency === 'overdue' && <div><span className="badge red">Overdue</span></div>}
                          {urgency === 'today' && <div><span className="badge amber">Today</span></div>}
                        </td>
                        <td><span className={`badge ${STATUS_BADGE[lead.status]}`}>{lead.status}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div>
          {!selected ? (
            <div className="card muted center">Select a lead to manage follow-ups, site visits, or create a quotation.</div>
          ) : (
            <>
              <section className="card">
                <div className="page-head" style={{ marginBottom: 10 }}>
                  <div>
                    <h2 style={{ marginBottom: 2 }}>{selected.customerName}</h2>
                    <div className="small muted">{selected.mobile}{selected.alternateMobile ? ` / ${selected.alternateMobile}` : ''} · {selected.city}</div>
                  </div>
                  <span className={`badge ${STATUS_BADGE[selected.status]}`}>{selected.status}</span>
                </div>
                {selected.address && <p className="small muted" style={{ marginTop: 0 }}>{selected.address}{selected.pincode ? ` - ${selected.pincode}` : ''}</p>}
                {selected.requirementNotes && <p className="small" style={{ background: '#f9fafb', padding: 10, borderRadius: 8 }}>{selected.requirementNotes}</p>}

                <div className="two-col" style={{ marginTop: 10 }}>
                  <div className="field">
                    <label>Assigned Employee</label>
                    <select
                      value={selected.assignedEmployeeId ?? ''}
                      onChange={async (e) => {
                        await upsertLead({ ...selected, assignedEmployeeId: e.target.value || undefined, updatedAt: new Date().toISOString() });
                        toast('Assignee updated');
                      }}
                    >
                      <option value="">-- Unassigned --</option>
                      {employees.filter((e) => e.active).map((emp) => (
                        <option key={emp.id} value={emp.id}>{emp.name} ({emp.role})</option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>Lead Status</label>
                    <select
                      value={selected.status}
                      onChange={async (e) => {
                        await upsertLead({ ...selected, status: e.target.value as LeadStatus, updatedAt: new Date().toISOString() });
                        toast('Status updated');
                      }}
                    >
                      {Object.keys(STATUS_BADGE).map((st) => <option key={st} value={st}>{st}</option>)}
                    </select>
                  </div>
                </div>

                <div className="actions">
                  <button className="btn primary small" onClick={() => nav(`/new?leadId=${selected.id}`)}>Create Quotation →</button>
                  <button className="btn small" onClick={() => openEdit(selected)}>Edit Details</button>
                  <button
                    className="btn small danger"
                    onClick={() => {
                      if (window.confirm(`Delete lead ${selected.customerName}?`)) removeLead(selected.id);
                    }}
                  >Delete</button>
                </div>

                {quotes.some((q) => q.leadId === selected.id) && (
                  <div className="small" style={{ marginTop: 10 }}>
                    <strong>Linked Quotes: </strong>
                    {quotes.filter((q) => q.leadId === selected.id).map((q) => (
                      <button key={q.id} className="btn small ghost" style={{ padding: '0 6px' }} onClick={() => nav(`/quotes/${q.id}`)}>
                        {q.number || 'Draft'}
                      </button>
                    ))}
                  </div>
                )}
              </section>

              <section className="card">
                <h2>Follow-up Actions</h2>
                <div className="small muted" style={{ marginBottom: 10 }}>
                  Current follow-up: <strong>{selected.nextFollowUpDate ? showDate(selected.nextFollowUpDate) : 'None scheduled'}</strong>
                </div>

                <div style={{ borderTop: '1px solid var(--line)', paddingTop: 10, marginBottom: 12 }}>
                  <div className="small strong" style={{ marginBottom: 6 }}>Reschedule Follow-up</div>
                  <div className="inline-form">
                    <div className="field"><label>New Date</label><input type="date" value={reschedDate} onChange={(e) => setReschedDate(e.target.value)} /></div>
                    <div className="field"><label>Reason / Note</label><input value={reschedNote} onChange={(e) => setReschedNote(e.target.value)} placeholder="Customer asked to call back" /></div>
                    <button className="btn small" onClick={onReschedule}>Reschedule</button>
                  </div>
                </div>

                <div style={{ borderTop: '1px solid var(--line)', paddingTop: 10, marginBottom: 12 }}>
                  <div className="small strong" style={{ marginBottom: 6 }}>Mark Follow-up Done</div>
                  <div className="two-col">
                    <div className="field">
                      <label>Outcome</label>
                      <select value={doneOutcome} onChange={(e) => setDoneOutcome(e.target.value as FollowUpOutcome)}>
                        <option value="Interested">Interested</option>
                        <option value="Site Visit Needed">Site Visit Needed</option>
                        <option value="Quote Requested">Quote Requested</option>
                        <option value="Done">Done</option>
                        <option value="Lost">Lost</option>
                      </select>
                    </div>
                    <div className="field">
                      <label>Next Follow-up (optional)</label>
                      <input type="date" value={doneNextDate} onChange={(e) => setDoneNextDate(e.target.value)} />
                    </div>
                  </div>
                  <div className="inline-form" style={{ marginTop: 8 }}>
                    <div className="field"><input value={doneNote} onChange={(e) => setDoneNote(e.target.value)} placeholder="Call outcome summary..." /></div>
                    <button className="btn primary small" onClick={onMarkDone}>Mark Done</button>
                  </div>
                </div>

                {selected.followUpLogs.length > 0 && (
                  <ul className="timeline">
                    {selected.followUpLogs.slice(0, 6).map((log) => (
                      <li key={log.id}>
                        <div className="strong">{log.action} · {showDate(log.date)} <span className="badge gray">{log.outcome}</span></div>
                        <div className="muted">{log.note}</div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="card">
                <h2>Site Visits ({selected.siteVisits.length})</h2>
                <form onSubmit={onScheduleVisit} style={{ marginBottom: 12 }}>
                  <div className="two-col">
                    <div className="field"><label>Visit Date</label><input type="date" value={svDate} onChange={(e) => setSvDate(e.target.value)} /></div>
                    <div className="field"><label>Time</label><input type="time" value={svTime} onChange={(e) => setSvTime(e.target.value)} /></div>
                    <div className="field">
                      <label>Site Engineer</label>
                      <select value={svEngineerId} onChange={(e) => setSvEngineerId(e.target.value)}>
                        <option value="">Default ({empName(selected.assignedEmployeeId)})</option>
                        {employees.filter((e) => e.active).map((emp) => (
                          <option key={emp.id} value={emp.id}>{emp.name} ({emp.role})</option>
                        ))}
                      </select>
                    </div>
                    <div className="field"><label>Panel Spec / Load</label><input value={svSpec} onChange={(e) => setSvSpec(e.target.value)} placeholder="400A PCC / 250 kW" /></div>
                    <div className="field full-span"><label>Site Notes</label><input value={svNotes} onChange={(e) => setSvNotes(e.target.value)} placeholder="Incoming cable entry, room dimensions..." /></div>
                  </div>
                  <div className="actions" style={{ marginTop: 10 }}>
                    <button type="submit" className="btn small primary">+ Schedule Site Visit</button>
                  </div>
                </form>

                {selected.siteVisits.length > 0 && (
                  <ul className="timeline">
                    {selected.siteVisits.map((v) => (
                      <li key={v.id}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                          <strong>{showDate(v.scheduledDate)} {v.scheduledTime}</strong>
                          <span className={`badge ${v.status === 'Completed' ? 'green' : v.status === 'Cancelled' ? 'red' : 'amber'}`}>{v.status}</span>
                        </div>
                        <div className="muted">Engineer: {empName(v.engineerId)} {v.panelSpec ? `· ${v.panelSpec}` : ''}</div>
                        {v.notes && <div>{v.notes}</div>}
                        {v.status === 'Scheduled' && (
                          <div className="actions" style={{ marginTop: 8 }}>
                            <button className="btn small" onClick={() => updateVisitStatus(v.id, 'Completed')}>Mark Completed</button>
                            <button className="btn small danger" onClick={() => updateVisitStatus(v.id, 'Cancelled')}>Cancel</button>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
