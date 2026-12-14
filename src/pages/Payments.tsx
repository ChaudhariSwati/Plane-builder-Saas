import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../AppContext';
import { inr, num, showDate, todayISO, uid } from '../lib/format';
import { quotePaymentSummary } from '../lib/operations';
import type { PaymentMilestone, PaymentMode, PaymentRecord } from '../types';

export default function Payments() {
  const { quotes, payments, employees, upsertPayment, removePayment, toast } = useApp();

  const [quoteId, setQuoteId] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayISO());
  const [mode, setMode] = useState<PaymentMode>('UPI');
  const [milestone, setMilestone] = useState<PaymentMilestone>('Advance');
  const [reference, setReference] = useState('');
  const [receivedBy, setReceivedBy] = useState('');
  const [notes, setNotes] = useState('');

  const ledger = useMemo(
    () => quotes.map((q) => ({ quote: q, summary: quotePaymentSummary(q, payments) })),
    [quotes, payments],
  );

  const totals = useMemo(() => {
    const orderValue = ledger.reduce((s, r) => s + r.summary.orderTotal, 0);
    const collected = ledger.reduce((s, r) => s + r.summary.totalPaid, 0);
    const due = ledger.reduce((s, r) => s + r.summary.balanceDue, 0);
    const paidCount = ledger.filter((r) => r.summary.status === 'Paid').length;
    return { orderValue, collected, due, paidCount };
  }, [ledger]);

  async function recordPayment(e: React.FormEvent) {
    e.preventDefault();
    const quote = quotes.find((q) => q.id === quoteId);
    const amt = num(amount);
    if (!quote) return toast('Select a quotation');
    if (amt <= 0) return toast('Enter a valid payment amount');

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
        <div className="kpi-card"><small>Fully Paid Quotes</small><strong>{totals.paidCount} / {quotes.length}</strong></div>
      </div>

      <section className="card">
        <h2>Record Payment</h2>
        <form onSubmit={recordPayment}>
          <div className="two-col">
            <div className="field">
              <label>Quotation <span className="req">*</span></label>
              <select value={quoteId} onChange={(e) => {
                setQuoteId(e.target.value);
                const row = ledger.find((r) => r.quote.id === e.target.value);
                if (row && row.summary.balanceDue > 0) setAmount(String(row.summary.balanceDue));
              }}>
                <option value="">-- Select quotation --</option>
                {ledger.map(({ quote: q, summary }) => (
                  <option key={q.id} value={q.id}>
                    {q.number || 'Draft'} — {q.party.name || 'Unnamed'} (Due {inr(summary.balanceDue)})
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Amount (₹) <span className="req">*</span></label>
              <input type="number" step="0.01" min={1} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
            </div>
            <div className="field">
              <label>Payment Date</label>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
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
            <div className="field">
              <label>UTR / Reference No.</label>
              <input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="UTR / Cheque no." />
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
            <div className="field">
              <label>Notes</label>
              <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional remarks" />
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
                {payments.map((p) => (
                  <tr key={p.id}>
                    <td className="nowrap">{showDate(p.date)}</td>
                    <td>{p.customerName}</td>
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
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
