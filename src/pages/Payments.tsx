import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useApp } from '../AppContext';
import { FieldError } from '../components/FieldError';
import { PaginationBar } from '../components/PaginationBar';
import { inr, showDate, todayISO, uid } from '../lib/format';
import {
  buildPaymentAgingBuckets,
  buildWhatsAppPaymentReminder,
  findDuplicatePaymentReferences,
  getAgingBucket,
  getCompanySetupStatus,
  getLatestRevisionQuotes,
  getQuotePaymentDueDate,
  quoteOverdueDays,
  quotePaymentSummary,
  type AgingBucketKey,
} from '../lib/operations';
import { paginateRows } from '../lib/pagination';
import {
  focusFirstError,
  validateDate,
  validatePaymentAmount,
  validateText,
} from '../lib/validation';
import type { PaymentMilestone, PaymentMode, PaymentRecord, Quote } from '../types';

export default function Payments() {
  const { profile, quotes, payments, employees, upsertQuote, upsertPayment, removePayment, toast } = useApp();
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
  const [bucketFilter, setBucketFilter] = useState<'all' | AgingBucketKey>('all');
  const [ledgerPage, setLedgerPage] = useState(1);
  const [txFromDate, setTxFromDate] = useState('');
  const [txToDate, setTxToDate] = useState('');
  const [txPage, setTxPage] = useState(1);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const today = todayISO();

  const latestQuotes = useMemo(() => getLatestRevisionQuotes(quotes), [quotes]);

  const ledger = useMemo(
    () =>
      latestQuotes.map((q) => {
        const summary = quotePaymentSummary(q, payments, quotes);
        const dueDate = getQuotePaymentDueDate(q);
        const overdueDays = quoteOverdueDays(q, summary.balanceDue, today);
        const bucket = getAgingBucket(overdueDays);
        return { quote: q, summary, dueDate, overdueDays, bucket };
      }),
    [latestQuotes, quotes, payments, today],
  );

  const aging = useMemo(() => buildPaymentAgingBuckets(ledger, today), [ledger, today]);

  const filteredLedger = useMemo(
    () =>
      bucketFilter === 'all'
        ? ledger
        : ledger.filter(
            (r) => r.quote.status !== 'Rejected' && r.summary.balanceDue > 0 && r.bucket === bucketFilter,
          ),
    [ledger, bucketFilter],
  );

  const pagedLedger = useMemo(() => paginateRows(filteredLedger, ledgerPage, 25), [filteredLedger, ledgerPage]);

  const filteredPayments = useMemo(
    () =>
      payments.filter((p) => {
        if (txFromDate && p.date < txFromDate) return false;
        if (txToDate && p.date > txToDate) return false;
        return true;
      }),
    [payments, txFromDate, txToDate],
  );

  const pagedPayments = useMemo(() => paginateRows(filteredPayments, txPage, 25), [filteredPayments, txPage]);

  const selectedRow = useMemo(
    () => ledger.find((r) => r.quote.id === quoteId),
    [ledger, quoteId],
  );

  const duplicateUtrs = useMemo(
    () => findDuplicatePaymentReferences(payments, reference),
    [payments, reference],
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

  async function updateDueDate(quote: Quote, newDueDate: string) {
    if (!newDueDate) return;
    const res = validateDate(newDueDate, 'Payment due date', {
      required: true,
      minDate: quote.date,
      minLabel: showDate(quote.date),
    });
    if (!res.ok) return toast(res.error!);
    await upsertQuote({ ...quote, paymentDueDate: res.value, updatedAt: new Date().toISOString() });
    toast(`Due date for ${quote.number || 'quote'} updated to ${showDate(res.value)}`);
  }

  async function copyReminder(row: (typeof ledger)[number]) {
    const setup = getCompanySetupStatus(profile);
    if (!setup.complete) return toast(setup.blockMessage);
    const text = buildWhatsAppPaymentReminder(
      row.quote,
      row.summary,
      row.dueDate,
      row.overdueDays,
      profile.name,
    );
    try {
      await navigator.clipboard.writeText(text);
      toast('WhatsApp reminder copied');
    } catch {
      toast('Copy blocked by browser');
    }
  }

  async function downloadReceipt(p: PaymentRecord) {
    const setup = getCompanySetupStatus(profile);
    if (!setup.complete) return toast(setup.blockMessage);
    const linked = quotes.find((q) => q.id === p.quoteId);
    const summary = linked ? quotePaymentSummary(linked, payments, quotes) : undefined;
    const receivedByName = employees.find((e) => e.id === p.receivedByEmployeeId)?.name;
    const { downloadPaymentReceiptPdf } = await import('../lib/pdf');
    downloadPaymentReceiptPdf(p, profile, {
      quoteNumber: linked?.number,
      orderTotal: summary?.orderTotal,
      totalPaid: summary?.totalPaid,
      balanceDue: summary?.balanceDue,
      receivedByName,
    });
    toast('Receipt PDF downloaded');
  }

  async function recordPayment(e: React.FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    const first = Object.values(errors)[0];
    if (first || !selectedRow) {
      requestAnimationFrame(() => focusFirstError(formRef.current));
      return toast(first ?? 'Fix invalid fields before saving');
    }
    const quote = selectedRow.quote;
    const amtCheck = validatePaymentAmount(amount, selectedRow.summary.balanceDue);
    if (!amtCheck.ok) {
      requestAnimationFrame(() => focusFirstError(formRef.current));
      return toast(amtCheck.error!);
    }
    const amt = amtCheck.value;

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
        <h2>
          Receivable Aging Buckets
          {bucketFilter !== 'all' && (
            <button type="button" className="btn small ghost" onClick={() => { setBucketFilter('all'); setLedgerPage(1); }}>
              Clear filter
            </button>
          )}
        </h2>
        <div className="kpi-grid" style={{ marginBottom: 0 }}>
          {(
            [
              ['current', 'Not Yet Due', aging.current, 'var(--green)'],
              ['0-30', '0–30 Days Overdue', aging.bucket0_30, '#b45309'],
              ['31-60', '31–60 Days Overdue', aging.bucket31_60, 'var(--red)'],
              ['60+', '60+ Days Overdue', aging.bucket60Plus, 'var(--red)'],
            ] as const
          ).map(([key, label, stat, color]) => (
            <button
              key={key}
              type="button"
              className="kpi-card is-link"
              style={{
                textAlign: 'left',
                borderColor: bucketFilter === key ? 'var(--brand)' : undefined,
                background: bucketFilter === key ? 'var(--brand-soft)' : undefined,
              }}
              onClick={() => {
                setBucketFilter((cur) => (cur === key ? 'all' : key));
                setLedgerPage(1);
              }}
            >
              <small>{label}</small>
              <strong style={{ color: stat.amount > 0 ? color : 'var(--ink)' }}>{inr(stat.amount)}</strong>
              <div className="kpi-sub">{stat.count} quote{stat.count === 1 ? '' : 's'}</div>
            </button>
          ))}
        </div>
      </section>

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
              {duplicateUtrs.length > 0 && (
                <div className="hint" style={{ color: '#b45309', marginTop: 4 }}>
                  Warning: Duplicate UTR found on {duplicateUtrs.map((d) => `${d.customerName} (${inr(d.amount)} on ${showDate(d.date)})`).join(', ')}. Verify before saving.
                </div>
              )}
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
        <h2>
          Quotation Payment Ledger
          {bucketFilter !== 'all' && <span className="badge blue">{bucketFilter === 'current' ? 'Not Yet Due' : `${bucketFilter} days overdue`}</span>}
        </h2>
        {filteredLedger.length === 0 ? (
          <div className="empty">{ledger.length === 0 ? 'No quotations yet.' : 'No quotes match this aging bucket.'}</div>
        ) : (
          <>
          <div className="table-wrap">
            <table className="items">
              <thead>
                <tr>
                  <th>Quote</th>
                  <th>Customer</th>
                  <th>Due Date</th>
                  <th className="r">Order Total</th>
                  <th className="r">Paid</th>
                  <th className="r">Balance Due</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {pagedLedger.items.map((row) => {
                  const { quote: q, summary, dueDate, overdueDays } = row;
                  return (
                    <tr key={q.id}>
                      <td><Link to={`/quotes/${q.id}`} className="cat">{q.number || 'Draft'}</Link></td>
                      <td>{q.party.name || '—'}</td>
                      <td>
                        <input
                          type="date"
                          aria-label={`Due date for ${q.number || 'quote'}`}
                          style={{ minHeight: 34, padding: '4px 8px', width: 148, fontSize: 13 }}
                          value={q.paymentDueDate ?? dueDate}
                          min={q.date}
                          onChange={(e) => void updateDueDate(q, e.target.value)}
                        />
                        {summary.balanceDue > 0 && overdueDays > 0 && (
                          <div className="small" style={{ color: 'var(--red)', fontWeight: 600 }}>
                            {overdueDays}d overdue
                          </div>
                        )}
                        {summary.balanceDue > 0 && overdueDays === 0 && !q.paymentDueDate && (
                          <div className="small muted">Default Net 30</div>
                        )}
                      </td>
                      <td className="r nowrap">{inr(summary.orderTotal)}</td>
                      <td className="r nowrap green">{inr(summary.totalPaid)}</td>
                      <td className="r nowrap strong">{inr(summary.balanceDue)}</td>
                      <td>
                        <span className={`badge ${summary.status === 'Paid' ? 'green' : summary.status === 'Partially Paid' ? 'amber' : 'red'}`}>
                          {summary.status}
                        </span>
                      </td>
                      <td><div className="row-actions">
                        {summary.balanceDue > 0 && (
                          <>
                            <button className="btn small" onClick={() => { setQuoteId(q.id); setAmount(String(summary.balanceDue)); }}>
                              Pay Due
                            </button>
                            <button className="btn small" onClick={() => void copyReminder(row)}>
                              Copy WhatsApp
                            </button>
                          </>
                        )}
                      </div></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <PaginationBar meta={pagedLedger.meta} onPageChange={setLedgerPage} />
          </>
        )}
      </section>

      <section className="card">
        <h2>Payment Transactions ({filteredPayments.length === payments.length ? payments.length : `${filteredPayments.length} of ${payments.length}`})</h2>
        <div className="inline-form" style={{ marginBottom: 12 }}>
          <div className="field" style={{ maxWidth: 165 }}>
            <label className="small muted">From date</label>
            <input
              type="date"
              aria-label="Transactions from date"
              value={txFromDate}
              onChange={(e) => { setTxFromDate(e.target.value); setTxPage(1); }}
            />
          </div>
          <div className="field" style={{ maxWidth: 165 }}>
            <label className="small muted">To date</label>
            <input
              type="date"
              aria-label="Transactions to date"
              value={txToDate}
              onChange={(e) => { setTxToDate(e.target.value); setTxPage(1); }}
            />
          </div>
          {(txFromDate || txToDate) && (
            <button
              type="button"
              className="btn small ghost"
              onClick={() => { setTxFromDate(''); setTxToDate(''); setTxPage(1); }}
            >
              Clear dates
            </button>
          )}
        </div>
        {filteredPayments.length === 0 ? (
          <div className="empty">{payments.length === 0 ? 'No payments recorded yet.' : 'No payments match the selected date range.'}</div>
        ) : (
          <>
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
                {pagedPayments.items.map((p) => {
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
                      <td><div className="row-actions">
                        <button
                          className="btn small"
                          onClick={() => void downloadReceipt(p)}
                        >Receipt PDF</button>
                        <button
                          className="btn small danger"
                          onClick={() => {
                            if (window.confirm(`Delete payment of ${inr(p.amount)}?`)) removePayment(p.id);
                          }}
                        >Delete</button>
                      </div></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <PaginationBar meta={pagedPayments.meta} onPageChange={setTxPage} />
          </>
        )}
      </section>
    </div>
  );
}
