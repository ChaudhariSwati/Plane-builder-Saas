import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../AppContext';
import { FieldError } from '../components/FieldError';
import { PaginationBar } from '../components/PaginationBar';
import { inr, num, showDate, todayISO, uid } from '../lib/format';
import {
  checkDispatchStockShortages,
  DISPATCH_STATUS_FLOW,
  getCompanySetupStatus,
  getEwayBillStatus,
  nextDispatchStatus,
  quoteDispatchProgress,
  quotePaymentSummary,
  remainingQuoteItemsToDispatch,
} from '../lib/operations';
import { paginateRows } from '../lib/pagination';
import {
  focusFirstError,
  normalizeIndianMobile,
  validateDate,
  validateEwayBillNo,
  validateMobile,
  validateQuantity,
  validateText,
} from '../lib/validation';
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
    profile,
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
  const [manualQtyErr, setManualQtyErr] = useState<string | undefined>();
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const selectedQuote = useMemo(() => quotes.find((q) => q.id === quoteId), [quotes, quoteId]);
  const paymentCheck = useMemo(
    () => (selectedQuote ? quotePaymentSummary(selectedQuote, payments, quotes) : null),
    [selectedQuote, payments, quotes],
  );
  const dispatchProgress = useMemo(
    () => (selectedQuote ? quoteDispatchProgress(selectedQuote, dispatches) : []),
    [selectedQuote, dispatches],
  );
  const existingEditing = useMemo(
    () => (editingId ? dispatches.find((d) => d.id === editingId) : undefined),
    [editingId, dispatches],
  );
  const stockShortages = useMemo(
    () =>
      checkDispatchStockShortages(lines, inventory, {
        quote: selectedQuote,
        alreadyDeducted: existingEditing?.stockDeducted,
      }),
    [lines, inventory, selectedQuote, existingEditing],
  );
  const ewayStatus = useMemo(
    () => getEwayBillStatus(ewayBillNo, ewayBillDate, nowMs),
    [ewayBillNo, ewayBillDate, nowMs],
  );
  const filteredDispatches = useMemo(
    () =>
      dispatches.filter((d) => {
        if (fromDate && d.dispatchDate < fromDate) return false;
        if (toDate && d.dispatchDate > toDate) return false;
        return true;
      }),
    [dispatches, fromDate, toDate],
  );
  const pagedDispatches = useMemo(
    () => paginateRows(filteredDispatches, page, 25),
    [filteredDispatches, page],
  );
  const statusOptions = useMemo<DispatchStatus[]>(() => {
    const base = [...DISPATCH_STATUS_FLOW];
    if (!base.includes(status)) base.unshift(status);
    return base;
  }, [status]);

  const errors = useMemo(() => {
    const errs: Record<string, string> = {};
    const custRes = validateText(customerName, 'Customer / Party Name', { required: true, maxLength: 120 });
    if (!custRes.ok) errs.customerName = custRes.error!;
    const addrRes = validateText(deliveryAddress, 'Delivery Address', { required: false, maxLength: 300 });
    if (!addrRes.ok) errs.deliveryAddress = addrRes.error!;
    const ddRes = validateDate(dispatchDate, 'Dispatch date', {
      required: true,
      minDate: selectedQuote?.date,
      minLabel: selectedQuote ? showDate(selectedQuote.date) : undefined,
    });
    if (!ddRes.ok) errs.dispatchDate = ddRes.error!;
    const dNameRes = validateText(driverName, 'Driver Name', { required: false, maxLength: 100 });
    if (!dNameRes.ok) errs.driverName = dNameRes.error!;
    const dmRes = validateMobile(driverMobile, { required: false, label: 'Driver mobile' });
    if (!dmRes.ok) errs.driverMobile = dmRes.error!;
    if (ewayBillNo.trim()) {
      const ewbNumRes = validateEwayBillNo(ewayBillNo, { required: false });
      if (!ewbNumRes.ok) errs.ewayBillNo = ewbNumRes.error!;
    }
    if (ewayBillNo.trim() || ewayBillDate) {
      const ewRes = validateDate(ewayBillDate, 'E-Way Bill Date', {
        required: Boolean(ewayBillNo.trim()),
        minDate: selectedQuote?.date,
        minLabel: selectedQuote ? showDate(selectedQuote.date) : undefined,
      });
      if (!ewRes.ok) errs.ewayBillDate = ewRes.error!;
    }
    if (!lines.length) {
      errs.lines = 'Add at least one item to dispatch';
    } else {
      for (const l of lines) {
        const qRes = validateQuantity(l.qty, `Qty (${l.cat})`, { allowZero: false });
        if (!qRes.ok) errs[`line_${l.id}`] = qRes.error!;
      }
    }
    return errs;
  }, [customerName, deliveryAddress, dispatchDate, selectedQuote, driverName, driverMobile, ewayBillNo, ewayBillDate, lines]);

  const showErr = (k: string) => (submitted || touched[k] ? errors[k] : undefined);
  const touch = (k: string) => setTouched((prev) => ({ ...prev, [k]: true }));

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
    setTouched({});
    setSubmitted(false);
    setManualQtyErr(undefined);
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
    setTouched({});
    setSubmitted(false);
    setManualQtyErr(undefined);
  }

  function addManualLine() {
    if (!manualCat.trim() && !manualDesc.trim()) return toast('Enter Cat No. or description');
    const qtyRes = validateQuantity(manualQty, 'Quantity', { allowZero: false });
    setManualQtyErr(qtyRes.error);
    if (!qtyRes.ok) return toast(qtyRes.error!);
    const matchInv = inventory.find((i) => i.cat.toUpperCase() === manualCat.trim().toUpperCase());
    setLines((prev) => [
      ...prev,
      {
        id: uid(),
        inventoryItemId: matchInv?.id,
        cat: manualCat.trim().toUpperCase() || 'ITEM',
        desc: manualDesc.trim() || matchInv?.name || 'Dispatch item',
        qty: qtyRes.value,
      },
    ]);
    setManualCat('');
    setManualDesc('');
    setManualQty('1');
    setManualQtyErr(undefined);
  }

  async function downloadChallan(d: DispatchRecord) {
    const setup = getCompanySetupStatus(profile);
    if (!setup.complete) return toast(setup.blockMessage);
    const linked = quotes.find((q) => q.id === d.quoteId);
    const ewb = getEwayBillStatus(d.ewayBillNo, d.ewayBillDate, nowMs);
    const { downloadDispatchChallanPdf } = await import('../lib/pdf');
    downloadDispatchChallanPdf(d, profile, {
      quoteNumber: linked?.number,
      ewayExpiryDate: ewb.expiresDate || undefined,
    });
    toast(`${d.challanNo} PDF downloaded`);
  }

  async function advanceStatus(d: DispatchRecord) {
    const next = nextDispatchStatus(d.status);
    if (!next) return;
    await upsertDispatch({ ...d, status: next, updatedAt: new Date().toISOString() });
    toast(
      !d.stockDeducted && (next === 'Dispatched' || next === 'Delivered')
        ? `${d.challanNo} → ${next} (stock deducted)`
        : `${d.challanNo} → ${next}`,
    );
  }

  async function saveDispatch(e: React.FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    const first = Object.values(errors)[0];
    if (first) {
      requestAnimationFrame(() => focusFirstError(formRef.current));
      return toast(first);
    }

    const now = new Date().toISOString();
    const existing = editingId ? dispatches.find((d) => d.id === editingId) : undefined;
    const challanNo = existing?.challanNo || (await takeDispatchNumber());
    const cleanDriverMobile = driverMobile.trim() ? normalizeIndianMobile(driverMobile) : '';

    const record: DispatchRecord = {
      id: existing?.id ?? uid(),
      challanNo,
      quoteId,
      customerName: customerName.trim(),
      deliveryAddress: deliveryAddress.trim(),
      items: lines.filter((l) => l.qty > 0),
      driverId: driverId || undefined,
      driverName: driverName.trim(),
      driverMobile: cleanDriverMobile,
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
        <form ref={formRef} onSubmit={saveDispatch} noValidate>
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
                {statusOptions.map((st) => <option key={st} value={st}>{st}</option>)}
              </select>
              <div className="small muted">Flow: Ready → Dispatched → Delivered</div>
            </div>
            <div className={`field${showErr('customerName') ? ' has-error' : ''}`}>
              <label>Customer / Party Name <span className="req">*</span></label>
              <input
                value={customerName}
                aria-invalid={Boolean(showErr('customerName'))}
                onChange={(e) => setCustomerName(e.target.value)}
                onBlur={() => touch('customerName')}
              />
              <FieldError error={showErr('customerName')} />
            </div>
            <div className={`field${showErr('dispatchDate') ? ' has-error' : ''}`}>
              <label>Dispatch Date</label>
              <input
                type="date"
                value={dispatchDate}
                aria-invalid={Boolean(showErr('dispatchDate'))}
                onChange={(e) => setDispatchDate(e.target.value)}
                onBlur={() => touch('dispatchDate')}
              />
              <FieldError error={showErr('dispatchDate')} />
            </div>
            <div className={`field full-span${showErr('deliveryAddress') ? ' has-error' : ''}`}>
              <label>Delivery Address</label>
              <input
                value={deliveryAddress}
                aria-invalid={Boolean(showErr('deliveryAddress'))}
                onChange={(e) => setDeliveryAddress(e.target.value)}
                onBlur={() => touch('deliveryAddress')}
              />
              <FieldError error={showErr('deliveryAddress')} />
            </div>
          </div>

          {paymentCheck && paymentCheck.balanceDue > 0 && (
            <div className="hint err" style={{ marginBottom: 10 }}>
              Payment gate warning: Balance due on {selectedQuote?.number} is {inr(paymentCheck.balanceDue)} ({paymentCheck.status}).
            </div>
          )}

          {dispatchProgress.length > 0 && (
            <div style={{ marginBottom: 12, padding: 12, borderRadius: 10, border: '1px solid var(--line)', background: '#f9fafb' }}>
              <div className="small strong" style={{ marginBottom: 6 }}>
                Partial Dispatch Tracker — {selectedQuote?.number || 'Selected Quote'} (Dispatched vs Ordered)
              </div>
              <div className="table-wrap" style={{ marginTop: 0 }}>
                <table className="items">
                  <thead>
                    <tr>
                      <th>Cat No.</th>
                      <th>Description</th>
                      <th className="r">Ordered</th>
                      <th className="r">Dispatched</th>
                      <th className="r">Remaining</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dispatchProgress.map((row) => (
                      <tr key={row.cat}>
                        <td className="cat">{row.cat}</td>
                        <td className="small">{row.desc}</td>
                        <td className="r nowrap">{row.orderedQty}</td>
                        <td className="r nowrap green">{row.dispatchedQty}</td>
                        <td className="r nowrap strong" style={{ color: row.remainingQty > 0 ? '#b45309' : 'var(--green)' }}>
                          {row.remainingQty}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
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
            <div className={`field${showErr('driverName') ? ' has-error' : ''}`}>
              <label>Driver Name</label>
              <input
                value={driverName}
                aria-invalid={Boolean(showErr('driverName'))}
                onChange={(e) => setDriverName(e.target.value)}
                onBlur={() => touch('driverName')}
                placeholder="Driver full name"
              />
              <FieldError error={showErr('driverName')} />
            </div>
            <div className={`field${showErr('driverMobile') ? ' has-error' : ''}`}>
              <label>Driver Mobile</label>
              <input
                value={driverMobile}
                inputMode="tel"
                aria-invalid={Boolean(showErr('driverMobile'))}
                onChange={(e) => setDriverMobile(e.target.value)}
                onBlur={() => {
                  touch('driverMobile');
                  if (driverMobile.trim()) setDriverMobile(normalizeIndianMobile(driverMobile));
                }}
                placeholder="10-digit mobile (optional)"
              />
              <FieldError error={showErr('driverMobile')} />
            </div>
            <div className="field">
              <label>Vehicle Number</label>
              <input value={vehicleNo} onChange={(e) => setVehicleNo(e.target.value.toUpperCase())} placeholder="e.g. UP32AB1234" />
            </div>
            <div className={`field${showErr('ewayBillNo') ? ' has-error' : ''}`}>
              <label>E-Way Bill Number (12 digits)</label>
              <input
                value={ewayBillNo}
                inputMode="numeric"
                maxLength={14}
                aria-invalid={Boolean(showErr('ewayBillNo'))}
                onChange={(e) => setEwayBillNo(e.target.value)}
                onBlur={() => touch('ewayBillNo')}
                placeholder="12-digit E-Way bill no."
              />
              <FieldError error={showErr('ewayBillNo')} />
              {ewayStatus.hasNumber && ewayStatus.validFormat && ewayStatus.label && (
                <div className="small" style={{ color: ewayStatus.isExpired ? 'var(--red)' : 'var(--green)', fontWeight: 600 }}>
                  {ewayStatus.label}{ewayStatus.expiresDate ? ` (valid till ${showDate(ewayStatus.expiresDate)})` : ''}
                </div>
              )}
            </div>
            <div className={`field${showErr('ewayBillDate') ? ' has-error' : ''}`}>
              <label>E-Way Bill Date</label>
              <input
                type="date"
                value={ewayBillDate}
                aria-invalid={Boolean(showErr('ewayBillDate'))}
                onChange={(e) => setEwayBillDate(e.target.value)}
                onBlur={() => touch('ewayBillDate')}
              />
              <FieldError error={showErr('ewayBillDate')} />
            </div>
          </div>

          <h2 style={{ marginTop: 16 }}>Items Dispatched (Kya Kya Dia)</h2>
          <div className="inline-form" style={{ marginBottom: 10 }}>
            <div className="field"><label>Cat No. / Item</label><input value={manualCat} onChange={(e) => setManualCat(e.target.value)} placeholder="Cat No. or Panel" /></div>
            <div className="field"><label>Description</label><input value={manualDesc} onChange={(e) => setManualDesc(e.target.value)} placeholder="400A PCC Panel / MCCB" /></div>
            <div className={`field${manualQtyErr ? ' has-error' : ''}`} style={{ maxWidth: 110 }}>
              <label>Qty</label>
              <input
                type="number"
                min={1}
                step={1}
                value={manualQty}
                aria-invalid={Boolean(manualQtyErr)}
                onChange={(e) => {
                  setManualQty(e.target.value);
                  setManualQtyErr(undefined);
                }}
                onBlur={() => setManualQtyErr(validateQuantity(manualQty, 'Quantity', { allowZero: false }).error)}
              />
              <FieldError error={manualQtyErr} />
            </div>
            <button type="button" className="btn small" onClick={addManualLine}>+ Add Item</button>
          </div>

          {lines.length === 0 ? (
            <div>
              <div className="empty">No items added yet. Link a quotation or add items above.</div>
              {submitted && <FieldError error={errors.lines} />}
            </div>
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
                          min={1}
                          step={1}
                          value={line.qty}
                          aria-invalid={Boolean(errors[`line_${line.id}`])}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((x) => (x.id === line.id ? { ...x, qty: num(e.target.value) } : x)),
                            )
                          }
                          onBlur={() => touch(`line_${line.id}`)}
                        />
                        <FieldError error={showErr(`line_${line.id}`)} />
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

          {stockShortages.length > 0 && (
            <div className="hint" style={{ color: '#b45309', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, padding: '8px 12px', marginTop: 10 }}>
              <strong>Insufficient stock warning:</strong>{' '}
              {stockShortages.map((s) => `${s.cat} needs ${s.requested}, only ${s.available} available (short ${s.shortage})`).join(' · ')}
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
        <h2>Dispatch Register ({filteredDispatches.length === dispatches.length ? dispatches.length : `${filteredDispatches.length} of ${dispatches.length}`})</h2>
        <div className="inline-form" style={{ marginBottom: 12 }}>
          <div className="field" style={{ maxWidth: 165 }}>
            <label className="small muted">From date</label>
            <input
              type="date"
              aria-label="Dispatch from date"
              value={fromDate}
              onChange={(e) => { setFromDate(e.target.value); setPage(1); }}
            />
          </div>
          <div className="field" style={{ maxWidth: 165 }}>
            <label className="small muted">To date</label>
            <input
              type="date"
              aria-label="Dispatch to date"
              value={toDate}
              onChange={(e) => { setToDate(e.target.value); setPage(1); }}
            />
          </div>
          {(fromDate || toDate) && (
            <button
              type="button"
              className="btn small ghost"
              onClick={() => { setFromDate(''); setToDate(''); setPage(1); }}
            >
              Clear dates
            </button>
          )}
        </div>
        {filteredDispatches.length === 0 ? (
          <div className="empty">{dispatches.length === 0 ? 'No dispatches recorded yet.' : 'No dispatches match the selected date range.'}</div>
        ) : (
          <>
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
                {pagedDispatches.items.map((d) => {
                  const ewb = getEwayBillStatus(d.ewayBillNo, d.ewayBillDate, nowMs);
                  const nextSt = nextDispatchStatus(d.status);
                  const shortages = checkDispatchStockShortages(d.items, inventory, {
                    quote: quotes.find((q) => q.id === d.quoteId),
                    alreadyDeducted: d.stockDeducted,
                  });
                  return (
                    <tr key={d.id}>
                      <td className="cat">{d.challanNo}</td>
                      <td className="nowrap">{showDate(d.dispatchDate)}</td>
                      <td>
                        <div className="strong">{d.customerName}</div>
                        <div className="desc">{d.deliveryAddress || '—'}</div>
                      </td>
                      <td className="small">
                        <div>{d.items.map((i) => `${i.cat} × ${i.qty}`).join(', ')}</div>
                        {shortages.length > 0 && (
                          <div className="small" style={{ color: '#b45309' }}>
                            Low stock for {shortages.map((s) => s.cat).join(', ')}
                          </div>
                        )}
                      </td>
                      <td className="small">
                        <div>{d.driverName || '—'} {d.driverMobile ? `(${d.driverMobile})` : ''}</div>
                        <div className="muted">{d.vehicleNo || 'No vehicle'} {d.ewayBillNo ? `· EWB: ${d.ewayBillNo}` : ''}</div>
                        {ewb.hasNumber && (
                          <div className="small" style={{ color: !ewb.validFormat || ewb.isExpired ? 'var(--red)' : 'var(--green)', fontWeight: 600 }}>
                            {!ewb.validFormat ? ewb.error : ewb.label}
                          </div>
                        )}
                      </td>
                      <td>
                        <span className={`badge ${STATUS_COLOR[d.status]}`}>{d.status}</span>
                        {d.stockDeducted && <div className="small green">Stock deducted</div>}
                      </td>
                      <td><div className="row-actions">
                        {nextSt && (
                          <button className="btn small" onClick={() => void advanceStatus(d)}>
                            → {nextSt}
                          </button>
                        )}
                        <button className="btn small" onClick={() => void downloadChallan(d)}>Challan PDF</button>
                        <button className="btn small" onClick={() => editDispatch(d)}>Edit</button>
                        <button
                          className="btn small danger"
                          onClick={() => {
                            if (window.confirm(`Delete dispatch ${d.challanNo}?`)) removeDispatch(d.id);
                          }}
                        >Delete</button>
                      </div></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <PaginationBar meta={pagedDispatches.meta} onPageChange={setPage} />
          </>
        )}
      </section>
    </div>
  );
}
