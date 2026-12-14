import { useMemo, useState } from 'react';
import { useApp } from '../AppContext';
import { inr, num, showDate, todayISO, uid } from '../lib/format';
import { quotePaymentSummary, remainingQuoteItemsToDispatch } from '../lib/operations';
import type { DispatchLine, DispatchRecord, DispatchStatus } from '../types';

const STATUS_COLOR: Record<DispatchStatus, string> = {
  'Pending Packing': 'gray',
  Ready: 'blue',
  Dispatched: 'amber',
  'In Transit': 'amber',
  Delivered: 'green',
};

export default function Dispatch() {
  const {
    quotes,
    payments,
    inventory,
    dispatches,
    employees,
    upsertDispatch,
    removeDispatch,
    takeDispatchNumber,
    toast,
  } = useApp();

  const [editingId, setEditingId] = useState<string | null>(null);
  const [quoteId, setQuoteId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [driverId, setDriverId] = useState('');
  const [driverName, setDriverName] = useState('');
  const [driverMobile, setDriverMobile] = useState('');
  const [vehicleNo, setVehicleNo] = useState('');
  const [ewayBillNo, setEwayBillNo] = useState('');
  const [ewayBillDate, setEwayBillDate] = useState(todayISO());
  const [dispatchDate, setDispatchDate] = useState(todayISO());
  const [status, setStatus] = useState<DispatchStatus>('Ready');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DispatchLine[]>([]);

  // Manual line adder
  const [manualCat, setManualCat] = useState('');
  const [manualDesc, setManualDesc] = useState('');
  const [manualQty, setManualQty] = useState('1');

  const selectedQuote = useMemo(() => quotes.find((q) => q.id === quoteId), [quotes, quoteId]);
  const paymentCheck = useMemo(
    () => (selectedQuote ? quotePaymentSummary(selectedQuote, payments) : null),
    [selectedQuote, payments],
  );

  function loadFromQuote(qId: string) {
    setQuoteId(qId);
    const q = quotes.find((x) => x.id === qId);
    if (!q) return;
    setCustomerName(q.party.name || '');
    setDeliveryAddress(q.party.address || '');
    const remaining = remainingQuoteItemsToDispatch(q, dispatches, inventory);
    setLines(remaining);
    if (!remaining.length) toast('All items in this quote are already dispatched');
  }

  function resetForm() {
    setEditingId(null);
    setQuoteId('');
    setCustomerName('');
    setDeliveryAddress('');
    setDriverId('');
    setDriverName('');
    setDriverMobile('');
    setVehicleNo('');
    setEwayBillNo('');
    setEwayBillDate(todayISO());
    setDispatchDate(todayISO());
    setStatus('Ready');
    setNotes('');
    setLines([]);
  }

  function editDispatch(d: DispatchRecord) {
    setEditingId(d.id);
    setQuoteId(d.quoteId);
    setCustomerName(d.customerName);
    setDeliveryAddress(d.deliveryAddress);
    setDriverId(d.driverId ?? '');
    setDriverName(d.driverName);
    setDriverMobile(d.driverMobile);
    setVehicleNo(d.vehicleNo);
    setEwayBillNo(d.ewayBillNo);
    setEwayBillDate(d.ewayBillDate);
    setDispatchDate(d.dispatchDate);
    setStatus(d.status);
    setNotes(d.notes);
    setLines(structuredClone(d.items));
  }

  function addManualLine() {
    if (!manualCat.trim() && !manualDesc.trim()) return toast('Enter Cat No. or description');
    const matchInv = inventory.find((i) => i.cat.toUpperCase() === manualCat.trim().toUpperCase());
    setLines((prev) => [
      ...prev,
      {
        id: uid(),
        inventoryItemId: matchInv?.id,
        cat: manualCat.trim().toUpperCase() || 'ITEM',
        desc: manualDesc.trim() || matchInv?.name || 'Dispatch item',
        qty: Math.max(1, num(manualQty)),
      },
    ]);
    setManualCat('');
    setManualDesc('');
    setManualQty('1');
  }

  async function saveDispatch(e: React.FormEvent) {
    e.preventDefault();
    if (!customerName.trim()) return toast('Customer name is required');
    if (!lines.length) return toast('Add at least one item to dispatch ("kya kya dia")');

    const now = new Date().toISOString();
    const existing = editingId ? dispatches.find((d) => d.id === editingId) : undefined;
    const challanNo = existing?.challanNo || (await takeDispatchNumber());

    const record: DispatchRecord = {
      id: existing?.id ?? uid(),
      challanNo,
      quoteId,
      customerName: customerName.trim(),
      deliveryAddress: deliveryAddress.trim(),
      items: lines.filter((l) => l.qty > 0),
      driverId: driverId || undefined,
      driverName: driverName.trim(),
      driverMobile: driverMobile.trim(),
      vehicleNo: vehicleNo.trim().toUpperCase(),
      ewayBillNo: ewayBillNo.trim(),
      ewayBillDate,
      dispatchDate,
      status,
      stockDeducted: existing?.stockDeducted ?? false,
      notes: notes.trim(),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    await upsertDispatch(record);
    toast(
      !existing?.stockDeducted && (status === 'Dispatched' || status === 'In Transit' || status === 'Delivered')
        ? `${challanNo} saved & inventory deducted`
        : `${challanNo} saved`,
    );
    resetForm();
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="breadcrumb">Projects &amp; Execution &gt; Dispatch</div>
          <h1>Dispatch &amp; E-Way Challans</h1>
          <p className="muted">Track itemized packing ("kya kya dia"), driver &amp; mobile, E-Way bill, and automatic inventory deduction.</p>
        </div>
        {editingId && <button className="btn" onClick={resetForm}>+ New Challan</button>}
      </div>

      <section className="card">
        <h2>{editingId ? 'Update Dispatch Challan' : 'Create Dispatch Challan'}</h2>
        <form onSubmit={saveDispatch}>
          <div className="two-col">
            <div className="field">
              <label>Link Quotation (optional)</label>
              <select value={quoteId} onChange={(e) => loadFromQuote(e.target.value)}>
                <option value="">-- Standalone / Manual Dispatch --</option>
                {quotes.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.number || 'Draft'} — {q.party.name || 'Unnamed'} ({q.items.length} items)
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Dispatch Status</label>
              <select value={status} onChange={(e) => setStatus(e.target.value as DispatchStatus)}>
                {Object.keys(STATUS_COLOR).map((st) => <option key={st} value={st}>{st}</option>)}
              </select>
            </div>
            <div className="field">
              <label>Customer / Party Name <span className="req">*</span></label>
              <input value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
            </div>
            <div className="field">
              <label>Dispatch Date</label>
              <input type="date" value={dispatchDate} onChange={(e) => setDispatchDate(e.target.value)} />
            </div>
            <div className="field full-span">
              <label>Delivery Address</label>
              <input value={deliveryAddress} onChange={(e) => setDeliveryAddress(e.target.value)} />
            </div>
          </div>

          {paymentCheck && paymentCheck.balanceDue > 0 && (
            <div className="hint err" style={{ marginBottom: 10 }}>
              Payment gate warning: Balance due on {selectedQuote?.number} is {inr(paymentCheck.balanceDue)} ({paymentCheck.status}).
            </div>
          )}

          <h2 style={{ marginTop: 14 }}>Logistics &amp; E-Way Bill</h2>
          <div className="two-col">
            <div className="field">
              <label>Select Staff Driver (HRMS)</label>
              <select
                value={driverId}
                onChange={(e) => {
                  setDriverId(e.target.value);
                  const emp = employees.find((x) => x.id === e.target.value);
                  if (emp) {
                    setDriverName(emp.name);
                    setDriverMobile(emp.mobile);
                  }
                }}
              >
                <option value="">-- External / Manual driver --</option>
                {employees.filter((e) => e.active).map((emp) => (
                  <option key={emp.id} value={emp.id}>{emp.name} ({emp.role})</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Driver Name</label>
              <input value={driverName} onChange={(e) => setDriverName(e.target.value)} placeholder="Driver full name" />
            </div>
            <div className="field">
              <label>Driver Mobile</label>
              <input value={driverMobile} inputMode="tel" onChange={(e) => setDriverMobile(e.target.value)} placeholder="Driver contact no." />
            </div>
            <div className="field">
              <label>Vehicle Number</label>
              <input value={vehicleNo} onChange={(e) => setVehicleNo(e.target.value.toUpperCase())} placeholder="e.g. UP32AB1234" />
            </div>
            <div className="field">
              <label>E-Way Bill Number</label>
              <input value={ewayBillNo} onChange={(e) => setEwayBillNo(e.target.value)} placeholder="12-digit E-Way bill no." />
            </div>
            <div className="field">
              <label>E-Way Bill Date</label>
              <input type="date" value={ewayBillDate} onChange={(e) => setEwayBillDate(e.target.value)} />
            </div>
          </div>

          <h2 style={{ marginTop: 16 }}>Items Dispatched (Kya Kya Dia)</h2>
          <div className="inline-form" style={{ marginBottom: 10 }}>
            <div className="field"><label>Cat No. / Item</label><input value={manualCat} onChange={(e) => setManualCat(e.target.value)} placeholder="Cat No. or Panel" /></div>
            <div className="field"><label>Description</label><input value={manualDesc} onChange={(e) => setManualDesc(e.target.value)} placeholder="400A PCC Panel / MCCB" /></div>
            <div className="field" style={{ maxWidth: 90 }}><label>Qty</label><input type="number" min={1} value={manualQty} onChange={(e) => setManualQty(e.target.value)} /></div>
            <button type="button" className="btn small" onClick={addManualLine}>+ Add Item</button>
          </div>

          {lines.length === 0 ? (
            <div className="empty">No items added yet. Link a quotation or add items above.</div>
          ) : (
            <div className="table-wrap">
              <table className="items">
                <thead>
                  <tr><th>Cat No.</th><th>Description</th><th className="r">Qty</th><th></th></tr>
                </thead>
                <tbody>
                  {lines.map((line) => (
                    <tr key={line.id}>
                      <td className="cat">{line.cat}</td>
                      <td>{line.desc}</td>
                      <td className="r">
                        <input
                          className="mini"
                          type="number"
                          min={0}
                          value={line.qty}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((x) => (x.id === line.id ? { ...x, qty: Math.max(0, num(e.target.value)) } : x)),
                            )
                          }
                        />
                      </td>
                      <td>
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => setLines((prev) => prev.filter((x) => x.id !== line.id))}
                        >✕</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="field" style={{ marginTop: 12 }}>
            <label>Dispatch Notes</label>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Packing / transporter notes" />
          </div>

          <div className="actions">
            <button type="submit" className="btn primary">{editingId ? 'Save Dispatch' : 'Create Dispatch Challan'}</button>
            {editingId && <button type="button" className="btn" onClick={resetForm}>Cancel</button>}
          </div>
        </form>
      </section>

      <section className="card">
        <h2>Dispatch Register ({dispatches.length})</h2>
        {dispatches.length === 0 ? (
          <div className="empty">No dispatches recorded yet.</div>
        ) : (
          <div className="table-wrap">
            <table className="items">
              <thead>
                <tr>
                  <th>Challan</th>
                  <th>Date</th>
                  <th>Customer</th>
                  <th>Items (Kya Kya Dia)</th>
                  <th>Driver / Vehicle / E-Way</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {dispatches.map((d) => (
                  <tr key={d.id}>
                    <td className="cat">{d.challanNo}</td>
                    <td className="nowrap">{showDate(d.dispatchDate)}</td>
                    <td>
                      <div className="strong">{d.customerName}</div>
                      <div className="desc">{d.deliveryAddress || '—'}</div>
                    </td>
                    <td className="small">
                      {d.items.map((i) => `${i.cat} × ${i.qty}`).join(', ')}
                    </td>
                    <td className="small">
                      <div>{d.driverName || '—'} {d.driverMobile ? `(${d.driverMobile})` : ''}</div>
                      <div className="muted">{d.vehicleNo || 'No vehicle'} {d.ewayBillNo ? `· EWB: ${d.ewayBillNo}` : ''}</div>
                    </td>
                    <td>
                      <span className={`badge ${STATUS_COLOR[d.status]}`}>{d.status}</span>
                      {d.stockDeducted && <div className="small green">Stock deducted</div>}
                    </td>
                    <td className="row-actions">
                      <button className="btn small" onClick={() => editDispatch(d)}>Edit</button>
                      <button
                        className="btn small danger"
                        onClick={() => {
                          if (window.confirm(`Delete dispatch ${d.challanNo}?`)) removeDispatch(d.id);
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
