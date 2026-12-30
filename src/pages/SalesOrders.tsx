import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../AppContext';
import { PaginationBar } from '../components/PaginationBar';
import { inr, showDate } from '../lib/format';
import { paginateRows } from '../lib/pagination';
import type { SalesOrderStatus } from '../types';

const STATUS_BADGE: Record<SalesOrderStatus, string> = {
  Open: 'blue',
  'In Progress': 'amber',
  Completed: 'green',
  Cancelled: 'red',
};

export default function SalesOrders() {
  const { salesOrders, payments } = useApp();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | SalesOrderStatus>('ALL');
  const [page, setPage] = useState(1);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return salesOrders.filter((o) => {
      if (statusFilter !== 'ALL' && o.status !== statusFilter) return false;
      if (!q) return true;
      return [o.orderNumber, o.quoteNumber, o.party.name, o.party.mobile, o.status]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [salesOrders, search, statusFilter]);

  const paged = useMemo(() => paginateRows(filtered, page, 25), [filtered, page]);

  const paidByQuote = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of payments) {
      map.set(p.quoteId, (map.get(p.quoteId) ?? 0) + p.amount);
    }
    return map;
  }, [payments]);

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="breadcrumb">Sales &gt; Sales Orders</div>
          <h1>Sales Orders</h1>
          <p className="muted">Locked snapshots created from approved quotations.</p>
        </div>
        <Link className="btn" to="/quotes">View Quotations</Link>
      </div>

      <section className="card">
        <div className="inline-form" style={{ marginBottom: 12 }}>
          <div className="field">
            <input
              placeholder="Search by order no., quote no., customer or status..."
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            />
          </div>
          <div className="field" style={{ maxWidth: 190 }}>
            <select
              value={statusFilter}
              onChange={(e) => { setStatusFilter(e.target.value as 'ALL' | SalesOrderStatus); setPage(1); }}
            >
              <option value="ALL">All statuses ({salesOrders.length})</option>
              <option value="Open">Open</option>
              <option value="In Progress">In Progress</option>
              <option value="Completed">Completed</option>
              <option value="Cancelled">Cancelled</option>
            </select>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="empty">
            {salesOrders.length === 0
              ? 'No sales orders yet. Open an Approved quotation and click "Convert to Order".'
              : 'No sales orders match your filters.'}
          </div>
        ) : (
          <>
            <div className="table-wrap">
              <table className="items">
                <thead>
                  <tr>
                    <th>Order No.</th>
                    <th>Date</th>
                    <th>Source Quote</th>
                    <th>Customer</th>
                    <th>Status</th>
                    <th className="r">Order Total</th>
                    <th className="r">Balance Due</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {paged.items.map((o) => {
                    const paid = paidByQuote.get(o.quoteId) ?? 0;
                    const balance = Math.max(0, o.grandTotal - paid);
                    return (
                      <tr key={o.id}>
                        <td>
                          <Link to={`/orders/${o.id}`} className="cat">{o.orderNumber}</Link>
                        </td>
                        <td className="nowrap">{showDate(o.orderDate)}</td>
                        <td>
                          <Link to={`/quotes/${o.quoteId}`} className="small">{o.quoteNumber || 'Quote'}</Link>
                        </td>
                        <td>
                          <div className="strong">{o.party.name || '—'}</div>
                          <div className="desc">{o.party.mobile}</div>
                        </td>
                        <td><span className={`badge ${STATUS_BADGE[o.status]}`}>{o.status}</span></td>
                        <td className="r nowrap strong">{inr(o.grandTotal)}</td>
                        <td className="r nowrap" style={{ color: balance > 0 ? 'var(--red)' : 'var(--green)' }}>
                          {inr(balance)}
                        </td>
                        <td>
                          <div className="row-actions">
                            <Link className="btn small" to={`/orders/${o.id}`}>View</Link>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <PaginationBar meta={paged.meta} onPageChange={setPage} />
          </>
        )}
      </section>
    </div>
  );
}
