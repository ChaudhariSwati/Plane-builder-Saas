import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useApp } from '../AppContext';
import { useOptionalAuth } from '../AuthContext';
import { amountInWords, inr, showDate } from '../lib/format';
import { lineTotals } from '../lib/pricing';
import type { SalesOrderStatus } from '../types';

const STATUS_BADGE: Record<SalesOrderStatus, string> = {
  Open: 'blue',
  'In Progress': 'amber',
  Completed: 'green',
  Cancelled: 'red',
};

const ORDER_STATUSES: SalesOrderStatus[] = ['Open', 'In Progress', 'Completed', 'Cancelled'];

interface TimelineItem {
  id: string;
  kind: 'Quote' | 'Order' | 'Payment' | 'Dispatch' | 'Complaint';
  badge: string;
  date: string;
  sortKey: string;
  title: string;
  detail: string;
  amount?: string;
  to: string;
}

export default function SalesOrderDetail() {
  const { id = '' } = useParams<{ id: string }>();
  const auth = useOptionalAuth();
  const { salesOrders, quotes, payments, dispatches, complaints, upsertSalesOrder, toast } = useApp();

  const order = useMemo(() => salesOrders.find((o) => o.id === id), [salesOrders, id]);
  const [notesDraft, setNotesDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const canWrite = !auth?.role || auth.role === 'admin' || auth.role === 'sales';

  const linkedQuote = useMemo(
    () => (order ? quotes.find((q) => q.id === order.quoteId) : undefined),
    [order, quotes],
  );
  const linkedPayments = useMemo(
    () => (order ? payments.filter((p) => p.quoteId === order.quoteId) : []),
    [order, payments],
  );
  const linkedDispatches = useMemo(
    () => (order ? dispatches.filter((d) => d.quoteId === order.quoteId) : []),
    [order, dispatches],
  );
  const linkedComplaints = useMemo(
    () =>
      order
        ? complaints.filter(
            (c) =>
              c.quoteId === order.quoteId ||
              linkedDispatches.some((d) => d.id === c.dispatchId),
          )
        : [],
    [order, complaints, linkedDispatches],
  );

  const totalPaid = useMemo(
    () => linkedPayments.reduce((sum, p) => sum + p.amount, 0),
    [linkedPayments],
  );
  const balanceDue = order ? Math.max(0, order.grandTotal - totalPaid) : 0;

  const timeline = useMemo<TimelineItem[]>(() => {
    if (!order) return [];
    const items: TimelineItem[] = [];

    if (linkedQuote) {
      items.push({
        id: `q-${linkedQuote.id}`,
        kind: 'Quote',
        badge: 'blue',
        date: linkedQuote.date,
        sortKey: linkedQuote.createdAt || linkedQuote.date,
        title: `Quotation ${linkedQuote.number || 'Draft'} (${linkedQuote.status || 'Draft'})`,
        detail: `${linkedQuote.party.name || 'Customer'} · ${linkedQuote.items.filter((i) => i.kind !== 'section').length} items`,
        to: `/quotes/${linkedQuote.id}`,
      });
    }

    items.push({
      id: `so-${order.id}`,
      kind: 'Order',
      badge: STATUS_BADGE[order.status],
      date: order.orderDate,
      sortKey: order.createdAt || order.orderDate,
      title: `Sales Order ${order.orderNumber} (${order.status})`,
      detail: 'Immutable snapshot created from approved quotation',
      amount: inr(order.grandTotal),
      to: `/orders/${order.id}`,
    });

    for (const p of linkedPayments) {
      items.push({
        id: `p-${p.id}`,
        kind: 'Payment',
        badge: 'green',
        date: p.date,
        sortKey: p.createdAt || p.date,
        title: `Payment received — ${p.milestone} (${p.mode})`,
        detail: [p.reference && `Ref: ${p.reference}`, p.notes].filter(Boolean).join(' · ') || 'Recorded payment',
        amount: inr(p.amount),
        to: `/payments?quoteId=${order.quoteId}`,
      });
    }

    for (const d of linkedDispatches) {
      const qtySummary = d.items.map((i) => `${i.cat} × ${i.qty}`).join(', ');
      items.push({
        id: `d-${d.id}`,
        kind: 'Dispatch',
        badge: d.status === 'Delivered' ? 'green' : 'amber',
        date: d.dispatchDate,
        sortKey: d.createdAt || d.dispatchDate,
        title: `Dispatch ${d.challanNo} (${d.status})`,
        detail: qtySummary || d.deliveryAddress || 'Dispatch challan',
        to: '/dispatch',
      });
    }

    for (const c of linkedComplaints) {
      items.push({
        id: `c-${c.id}`,
        kind: 'Complaint',
        badge: c.status === 'Resolved' || c.status === 'Closed' ? 'green' : c.priority === 'Critical' || c.priority === 'High' ? 'red' : 'amber',
        date: c.createdAt.slice(0, 10),
        sortKey: c.createdAt,
        title: `Complaint ${c.ticketNo} — ${c.category} (${c.status})`,
        detail: `${c.priority} priority${c.description ? ` · ${c.description}` : ''}`,
        to: '/complaints',
      });
    }

    return items.sort((a, b) => b.sortKey.localeCompare(a.sortKey));
  }, [order, linkedQuote, linkedPayments, linkedDispatches, linkedComplaints]);

  if (!order) {
    return (
      <div className="card center">
        <h2>Sales order not found</h2>
        <p className="muted small">It may have been removed or belongs to another company.</p>
        <Link className="btn primary small" to="/orders">Back to Sales Orders</Link>
      </div>
    );
  }

  async function updateStatus(nextStatus: SalesOrderStatus) {
    if (!order || nextStatus === order.status) return;
    setSaving(true);
    try {
      await upsertSalesOrder({ ...order, status: nextStatus, updatedAt: new Date().toISOString() });
      toast(`${order.orderNumber} marked ${nextStatus}`);
    } finally {
      setSaving(false);
    }
  }

  async function saveNotes() {
    if (!order || notesDraft === null) return;
    setSaving(true);
    try {
      await upsertSalesOrder({ ...order, notes: notesDraft.trim(), updatedAt: new Date().toISOString() });
      setNotesDraft(null);
      toast('Order notes saved');
    } finally {
      setSaving(false);
    }
  }

  let sr = 0;

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="breadcrumb">Sales &gt; <Link to="/orders">Sales Orders</Link> &gt; {order.orderNumber}</div>
          <h1>
            {order.orderNumber}{' '}
            <span className={`badge ${STATUS_BADGE[order.status]}`} style={{ verticalAlign: 'middle' }}>
              {order.status}
            </span>
          </h1>
          <p className="muted">
            Order Date: {showDate(order.orderDate)} · Source Quote:{' '}
            <Link to={`/quotes/${order.quoteId}`}>{order.quoteNumber || 'Open quote'}</Link>
          </p>
        </div>
        <div className="actions" style={{ marginTop: 0 }}>
          {canWrite && (
            <select
              aria-label="Order status"
              style={{ width: 'auto', minHeight: 36 }}
              value={order.status}
              disabled={saving}
              onChange={(e) => void updateStatus(e.target.value as SalesOrderStatus)}
            >
              {ORDER_STATUSES.map((st) => (
                <option key={st} value={st}>{st}</option>
              ))}
            </select>
          )}
          <Link className="btn small" to={`/payments?quoteId=${order.quoteId}`}>Record Payment</Link>
          <Link className="btn small" to="/orders">← Back to Orders</Link>
        </div>
      </div>

      {/* Balance Due Summary */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <small>Order Total (Snapshot)</small>
          <strong>{inr(order.grandTotal)}</strong>
        </div>
        <div className="kpi-card">
          <small>Total Paid</small>
          <strong className="green">{inr(totalPaid)}</strong>
          <div className="kpi-sub">{linkedPayments.length} payment{linkedPayments.length === 1 ? '' : 's'}</div>
        </div>
        <div className="kpi-card">
          <small>Balance Due</small>
          <strong style={{ color: balanceDue > 0 ? 'var(--red)' : 'var(--green)' }}>{inr(balanceDue)}</strong>
          <div className="kpi-sub">{balanceDue <= 0 ? 'Fully settled' : 'Pending collection'}</div>
        </div>
        <div className="kpi-card">
          <small>Dispatches / Complaints</small>
          <strong>{linkedDispatches.length} / {linkedComplaints.length}</strong>
        </div>
      </div>

      {/* Unified Quote -> Payments -> Dispatches -> Complaints Timeline */}
      <section className="card">
        <div className="dash-card-head" style={{ marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>Order Activity Timeline</h2>
          <span className="small muted">{timeline.length} event{timeline.length === 1 ? '' : 's'} linked via {order.quoteNumber || 'quote'}</span>
        </div>

        <ul className="timeline">
          {timeline.map((ev) => (
            <li key={ev.id}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span className={`badge ${ev.badge}`}>{ev.kind}</span>
                    <strong>{ev.title}</strong>
                  </div>
                  <div className="muted small" style={{ marginTop: 3 }}>{ev.detail}</div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  {ev.amount && <div className="strong nowrap">{ev.amount}</div>}
                  <div className="small muted nowrap">{showDate(ev.date)}</div>
                  <Link to={ev.to} className="small">Open →</Link>
                </div>
              </div>
            </li>
          ))}
        </ul>

        {(linkedPayments.length === 0 || linkedDispatches.length === 0 || linkedComplaints.length === 0) && (
          <div className="small muted" style={{ marginTop: 10, display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            {linkedPayments.length === 0 && <span>• No payments recorded yet.</span>}
            {linkedDispatches.length === 0 && <span>• No dispatches logged yet.</span>}
            {linkedComplaints.length === 0 && <span>• No complaints raised.</span>}
          </div>
        )}
      </section>

      {/* Immutable Snapshot Details */}
      <section className="card">
        <h2>Customer &amp; Snapshot Items</h2>
        <div style={{ marginBottom: 14, fontSize: 13.5 }}>
          <div className="strong">{order.party.name || '—'}</div>
          <div className="muted">
            {[order.party.mobile, order.party.gstin && `GSTIN: ${order.party.gstin}`, order.party.address]
              .filter(Boolean)
              .join(' · ') || 'No contact details'}
          </div>
        </div>

        <div className="table-wrap">
          <table className="items">
            <thead>
              <tr>
                <th>#</th>
                <th>Item</th>
                <th className="r">Qty</th>
                <th className="r">Rate</th>
                <th className="r">Disc %</th>
                <th className="r">Net Rate</th>
                <th className="r">Amount</th>
              </tr>
            </thead>
            <tbody>
              {order.items.map((it) => {
                if (it.kind === 'section') {
                  return (
                    <tr key={it.id} style={{ background: '#eff6ff' }}>
                      <td colSpan={7} className="strong" style={{ color: 'var(--brand)' }}>{it.desc}</td>
                    </tr>
                  );
                }
                sr += 1;
                const lt = lineTotals(it);
                return (
                  <tr key={it.id}>
                    <td>{sr}</td>
                    <td>
                      <div className="strong">{it.custom ? it.desc : it.cat}</div>
                      {!it.custom && <div className="desc">{it.desc}</div>}
                    </td>
                    <td className="r nowrap">{it.qty} {it.unit || 'Nos'}</td>
                    <td className="r nowrap">{inr(it.mrp)}</td>
                    <td className="r nowrap">{it.disc}%</td>
                    <td className="r nowrap">{inr(lt.netRate)}</td>
                    <td className="r nowrap strong">{inr(lt.amount)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="totals-wrap" style={{ marginTop: 16 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="small muted">
              <strong>Amount in words:</strong> {amountInWords(order.grandTotal)}
            </div>
            {order.terms && (
              <div>
                <div className="small strong">Terms (Snapshot)</div>
                <div className="small muted" style={{ whiteSpace: 'pre-line' }}>{order.terms}</div>
              </div>
            )}
            <div className="field">
              <label htmlFor="so-notes">Order Notes</label>
              <textarea
                id="so-notes"
                rows={2}
                disabled={!canWrite}
                value={notesDraft ?? order.notes}
                onChange={(e) => setNotesDraft(e.target.value)}
                placeholder="Internal notes for this sales order"
              />
              {canWrite && notesDraft !== null && (
                <div className="actions" style={{ marginTop: 8 }}>
                  <button type="button" className="btn small primary" disabled={saving} onClick={() => void saveNotes()}>
                    Save Notes
                  </button>
                  <button type="button" className="btn small" onClick={() => setNotesDraft(null)}>Cancel</button>
                </div>
              )}
            </div>
          </div>

          <div className="totals qe-totals-card">
            <div><span>Total MRP</span><span>{inr(order.mrpTotal)}</span></div>
            <div><span>Discount</span><span className="green">− {inr(order.discountTotal)}</span></div>
            <div><span>Net amount</span><span>{inr(order.netTotal)}</span></div>
            <div><span>GST ({order.gstRate}%)</span><span>{inr(order.taxTotal)}</span></div>
            <div className="grand"><span>Total ( ₹ )</span><span>{inr(order.grandTotal)}</span></div>
          </div>
        </div>
      </section>
    </div>
  );
}
