import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useApp } from '../AppContext';
import { FieldError } from '../components/FieldError';
import { inr, showDate, todayISO, uid } from '../lib/format';
import { getLatestRevisionQuotes, quotePaymentSummary } from '../lib/operations';
import {
  focusFirstError,
  validateDate,
  validatePaymentAmount,
  validateText,
} from '../lib/validation';
import type { PaymentMilestone, PaymentMode, PaymentRecord } from '../types';

export default function Payments() {
  const { quotes, payments, employees, upsertPayment, removePayment, toast } = useApp();
  const [params] = useSearchParams();

  const [quoteId, setQuoteId] = useState(() => params.get('quoteId') ?? '');
  useEffect(() => {
    const qId = params.get('quoteId');
    if (qId) setQuoteId(qId);
  }, [params]);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayISO());
  const [mode, setMode] = useState<PaymentMode>('UPI');
  const [milestone, setMilestone] = useState<PaymentMilestone>('Advance');
  const [reference, setReference] = useState('');
  const [receivedBy, setReceivedBy] = useState('');
  const [notes, setNotes] = useState('');
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  const latestQuotes = useMemo(() => getLatestRevisionQuotes(quotes), [quotes]);

  const ledger = useMemo(
    () => latestQuotes.map((q) => ({ quote: q, summary: quotePaymentSummary(q, payments, quotes) })),
    [latestQuotes, quotes, payments],
  );

  const selectedRow = useMemo(
    () => ledger.find((r) => r.quote.id === quoteId),
    [ledger, quoteId],
  );

  const errors = useMemo(() => {
    const errs: Record<string, string> = {};
    if (!quoteId || !selectedRow) {
      errs.quoteId = 'Select a quotation';
    }
    const amtRes = selectedRow
      ? validatePaymentAmount(amount, selectedRow.summary.balanceDue)
      : validatePaymentAmount(amount, Number.MAX_SAFE_INTEGER);
    if (!amtRes.ok) errs.amount = amtRes.error!;
    const dateRes = validateDate(date, 'Payment date', {
      required: true,
      minDate: selectedRow?.quote.date,
      minLabel: selectedRow ? showDate(selectedRow.quote.date) : undefined,
    });
    if (!dateRes.ok) errs.date = dateRes.error!;
    const refRes = validateText(reference, 'Reference', { required: false, maxLength: 60 });
    if (!refRes.ok) errs.reference = refRes.error!;
    const noteRes = validateText(notes, 'Notes', { required: false, maxLength: 200 });
    if (!noteRes.ok) errs.notes = noteRes.error!;
    return errs;
  }, [quoteId, selectedRow, amount, date, reference, notes]);

  const showErr = (k: string) => (submitted || touched[k] ? errors[k] : undefined);
  const touch = (k: string) => setTouched((prev) => ({ ...prev, [k]: true }));

  const totals = useMemo(() => {
    const orderValue = ledger.reduce((s, r) => s + r.summary.orderTotal, 0);
    const collected = ledger.reduce((s, r) => s + r.summary.totalPaid, 0);
    const due = ledger.reduce((s, r) => s + r.summary.balanceDue, 0);
    const paidCount = ledger.filter((r) => r.summary.status === 'Paid').length;
    return { orderValue, collected, due, paidCount };
  }, [ledger]);

  async function recordPayment(e: React.FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    const first = Object.values(errors)[0];
    if (first || !selectedRow) {
      requestAnimationFrame(() => focusFirstError(formRef.current));
      return toast(first ?? 'Fix invalid fields before saving');
    }
    const quote = selectedRow.quote;
    const amt = validatePaymentAmount(amount, selectedRow.summary.balanceDue).value;

    const record: PaymentRecord = {
      id: uid(),
      quoteId: quote.id,
      customerName: quote.party.name || 'Unnamed party',
      amount: amt,
      date,
      mode,
      reference: reference.trim(),
      milestone,
      notes: notes.trim(),
      receivedByEmployeeId: receivedBy || undefined,
      createdAt: new Date().toISOString(),
    };
    await upsertPayment(record);
    setAmount('');
    setReference('');
    setNotes('');
    setTouched({});
    setSubmitted(false);
    toast(`Payment of ${inr(amt)} recorded`);
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="breadcrumb">Projects &amp; Execution &gt; Payments</div>
          <h1>Payments &amp; Receivables</h1>
          <p className="muted">Track advance, pre-dispatch, and final milestone payments against quotations.</p>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card"><small>Total Quoted Value</small><strong>{inr(totals.orderValue)}</strong></div>
        <div className="kpi-card"><small>Total Collected</small><strong className="green">{inr(totals.collected)}</strong></div>
        <div className="kpi-card"><small>Balance Receivable</small><strong style={{ color: 'var(--brand)' }}>{inr(totals.due)}</strong></div>
        <div className="kpi-card"><small>Fully Paid Quotes</small><strong>{totals.paidCount} / {latestQuotes.length}</strong></div>
      </div>

      <section className="card">
        <h2>Record Payment</h2>
        <form ref={formRef} onSubmit={recordPayment} noValidate>
          <div className="two-col">
            <div className={`field${showErr('quoteId') ? ' has-error' : ''}`}>
              <label>Quotation <span className="req">*</span></label>
              <select
                value={quoteId}
                aria-invalid={Boolean(showErr('quoteId'))}
                onChange={(e) => {
                  setQuoteId(e.target.value);
                  const row = ledger.find((r) => r.quote.id === e.target.value);
                  if (row && row.summary.balanceDue > 0) setAmount(String(row.summary.balanceDue));
                }}
                onBlur={() => touch('quoteId')}
              >
                  <option value="">-- Select quotation --</option>
                  {ledger.map(({ quote: q, summary }) => (
                  <option key={q.id} value={q.id}>
                    {q.number || 'Draft'} — {q.party.name || 'Unnamed'} (Due {inr(summary.balanceDue)})
                  </option>
                ))}
              </select>
              <FieldError error={showErr('quoteId')} />
            </div>
            <div className={`field${showErr('amount') ? ' has-error' : ''}`}>
              <label>Amount (₹) <span className="req">*</span></label>
              <input
                type="number"
                step="0.01"
                min={0.01}
                value={amount}
                aria-invalid={Boolean(showErr('amount'))}
                onChange={(e) => setAmount(e.target.value)}
                onBlur={() => touch('amount')}
                placeholder="0.00"
              />
              <FieldError error={showErr('amount')} />
            </div>
            <div className={`field${showErr('date') ? ' has-error' : ''}`}>
              <label>Payment Date</label>
              <input
                type="date"
                value={date}
                aria-invalid={Boolean(showErr('date'))}
                onChange={(e) => setDate(e.target.value)}
                onBlur={() => touch('date')}
              />
              <FieldError error={showErr('date')} />
            </div>
            <div className="field">
              <label>Mode</label>
              <select value={mode} onChange={(e) => setMode(e.target.value as PaymentMode)}>
                <option value="UPI">UPI</option>
                <option value="NEFT/RTGS">NEFT/RTGS</option>
                <option value="Cheque">Cheque</option>
                <option value="Cash">Cash</option>
              </select>
            </div>
            <div className="field">
              <label>Milestone</label>
              <select value={milestone} onChange={(e) => setMilestone(e.target.value as PaymentMilestone)}>
                <option value="Advance">Advance</option>
                <option value="Before Dispatch">Before Dispatch</option>
                <option value="On Delivery">On Delivery</option>
                <option value="Final">Final</option>
              </select>
            </div>
            <div className={`field${showErr('reference') ? ' has-error' : ''}`}>
              <label>UTR / Reference No.</label>
              <input
                value={reference}
                aria-invalid={Boolean(showErr('reference'))}
                onChange={(e) => setReference(e.target.value)}
                onBlur={() => touch('reference')}
                placeholder="UTR / Cheque no."
              />
              <FieldError error={showErr('reference')} />
            </div>
            <div className="field">
              <label>Collected By</label>
              <select value={receivedBy} onChange={(e) => setReceivedBy(e.target.value)}>
                <option value="">-- Select staff --</option>
                {employees.filter((e) => e.active).map((emp) => (
                  <option key={emp.id} value={emp.id}>{emp.name}</option>
                ))}
              </select>
            </div>
            <div className={`field${showErr('notes') ? ' has-error' : ''}`}>
              <label>Notes</label>
              <input
                value={notes}
                aria-invalid={Boolean(showErr('notes'))}
                onChange={(e) => setNotes(e.target.value)}
                onBlur={() => touch('notes')}
                placeholder="Optional remarks"
              />
              <FieldError error={showErr('notes')} />
            </div>
          </div>
          <div className="actions">
            <button type="submit" className="btn primary">Save Payment</button>
          </div>
        </form>
      </section>

      <section className="card">
        <h2>Quotation Payment Ledger</h2>
        {ledger.length === 0 ? (
          <div className="empty">No quotations yet.</div>
        ) : (
          <div className="table-wrap">
            <table className="items">
              <thead>
                <tr>
                  <th>Quote</th>
                  <th>Customer</th>
                  <th className="r">Order Total</th>
                  <th className="r">Paid</th>
                  <th className="r">Balance Due</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {ledger.map(({ quote: q, summary }) => (
                  <tr key={q.id}>
                    <td><Link to={`/quotes/${q.id}`} className="cat">{q.number || 'Draft'}</Link></td>
                    <td>{q.party.name || '—'}</td>
                    <td className="r nowrap">{inr(summary.orderTotal)}</td>
                    <td className="r nowrap green">{inr(summary.totalPaid)}</td>
                    <td className="r nowrap strong">{inr(summary.balanceDue)}</td>
                    <td>
                      <span className={`badge ${summary.status === 'Paid' ? 'green' : summary.status === 'Partially Paid' ? 'amber' : 'red'}`}>
                        {summary.status}
                      </span>
                    </td>
                    <td className="row-actions">
                      {summary.balanceDue > 0 && (
                        <button className="btn small" onClick={() => { setQuoteId(q.id); setAmount(String(summary.balanceDue)); }}>
                          Pay Due
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card">
        <h2>Payment Transactions ({payments.length})</h2>
        {payments.length === 0 ? (
          <div className="empty">No payments recorded yet.</div>
        ) : (
          <div className="table-wrap">
            <table className="items">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Customer</th>
                  <th>Milestone / Mode</th>
                  <th>Reference</th>
                  <th className="r">Amount</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => {
                  const linkedQuote = quotes.find((q) => q.id === p.quoteId);
                  return (
                    <tr key={p.id}>
                      <td className="nowrap">{showDate(p.date)}</td>
                      <td>
                        <div>{p.customerName}</div>
                        {linkedQuote && <Link to={`/quotes/${linkedQuote.id}`} className="small muted">{linkedQuote.number}</Link>}
                      </td>
                      <td><span className="badge blue">{p.milestone}</span> <span className="small muted">{p.mode}</span></td>
                      <td className="small">{p.reference || '—'}</td>
                      <td className="r nowrap strong green">{inr(p.amount)}</td>
                      <td className="row-actions">
                        <button
                          className="btn small danger"
                          onClick={() => {
                            if (window.confirm(`Delete payment of ${inr(p.amount)}?`)) removePayment(p.id);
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
    </div>
  );
}
