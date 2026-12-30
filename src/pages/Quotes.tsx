import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useApp } from '../AppContext';
import { PdfPreviewModal } from '../components/PdfPreviewModal';
import { PaginationBar } from '../components/PaginationBar';
import { ShareQuoteModal } from '../components/ShareQuoteModal';
import { inr, showDate, todayISO, uid } from '../lib/format';
import { getCompanySetupStatus, isQuoteReadOnly, quotePaymentSummary } from '../lib/operations';
import { paginateRows } from '../lib/pagination';
import { quoteTotals } from '../lib/pricing';
import { validateQuoteForAction } from '../lib/validation';
import type { Quote } from '../types';

const STATUS_BADGE: Record<string, string> = {
  Draft: 'gray',
  Sent: 'blue',
  Revised: 'amber',
  Approved: 'green',
  Rejected: 'red',
};

export default function Quotes() {
  const { quotes, salesOrders, payments, profile, removeQuote, upsertQuote, convertQuoteToOrder, takeQuoteNumber, toast } = useApp();
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);
  const [previewQuote, setPreviewQuote] = useState<Quote | null>(null);
  const [shareQuote, setShareQuote] = useState<Quote | null>(null);
  const [convertingId, setConvertingId] = useState<string | null>(null);
  const nav = useNavigate();

  const orderByQuoteId = useMemo(
    () => new Map(salesOrders.map((o) => [o.quoteId, o])),
    [salesOrders],
  );

  const list = useMemo(() => {
    const s = search.trim().toLowerCase();
    return quotes.filter((q) => {
      if (fromDate && q.date < fromDate) return false;
      if (toDate && q.date > toDate) return false;
      if (!s) return true;
      return [q.number, q.party.name, q.party.mobile, q.status ?? '', ...q.items.map((i) => i.cat)]
        .join(' ')
        .toLowerCase()
        .includes(s);
    });
  }, [quotes, search, fromDate, toDate]);

  const paged = useMemo(() => paginateRows(list, page, 25), [list, page]);

  async function duplicate(id: string) {
    const src = quotes.find((q) => q.id === id);
    if (!src) return;
    const now = new Date().toISOString();
    const copy = {
      ...structuredClone(src),
      id: uid(),
      number: await takeQuoteNumber(),
      date: todayISO(),
      status: 'Draft' as const,
      revisionGroupId: undefined,
      revisionNo: undefined,
      parentQuoteId: undefined,
      supersededByQuoteId: undefined,
      reservedByCat: undefined,
      createdAt: now,
      updatedAt: now,
    };
    await upsertQuote(copy);
    toast(`Copied as ${copy.number}`);
    nav('/quotes/' + copy.id);
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="breadcrumb">Sales &amp; Pre-Sales &gt; Quotations</div>
          <h1>Quotations</h1>
          <p className="muted">{quotes.length} saved on this computer</p>
        </div>
        <Link className="btn primary" to="/new">+ New quote</Link>
      </div>
      <div className="card">
        <div className="inline-form" style={{ marginBottom: 12 }}>
          <div className="field">
            <input
              placeholder="Search by party, quote no., mobile, status or cat no."
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            />
          </div>
          <div className="field" style={{ maxWidth: 155 }}>
            <input
              type="date"
              aria-label="From date"
              value={fromDate}
              onChange={(e) => { setFromDate(e.target.value); setPage(1); }}
            />
          </div>
          <div className="field" style={{ maxWidth: 155 }}>
            <input
              type="date"
              aria-label="To date"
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
        {list.length === 0 ? (
          quotes.length ? (
            <div className="empty">No quotation matches your filters.</div>
          ) : (
            <div className="zb-empty-hero">
              <div className="zb-empty-icon" aria-hidden="true">▤</div>
              <h2>Seal the deal.</h2>
              <p className="muted">With quotes, give your customers an offer they can&apos;t refuse!</p>
              <Link className="btn primary" to="/new">+ CREATE NEW QUOTE</Link>
            </div>
          )
        ) : (
          <>
          <div className="table-wrap">
            <table className="items">
              <thead>
                <tr><th>Quote no.</th><th>Date</th><th>Party</th><th>Status</th><th>Payment</th><th className="r">Items</th><th className="r">Grand total</th><th></th></tr>
              </thead>
              <tbody>
                {paged.items.map((q) => {
                  const st = q.status ?? 'Draft';
                  const pay = quotePaymentSummary(q, payments, quotes);
                  const superseded = isQuoteReadOnly(q, quotes);
                  const itemCount = q.items.filter((i) => i.kind !== 'section').length;
                  return (
                    <tr key={q.id}>
                      <td>
                        <Link to={'/quotes/' + q.id} className="cat">{q.number}</Link>
                        {superseded && <div><span className="badge gray">Superseded</span></div>}
                      </td>
                      <td className="nowrap">{showDate(q.date)}</td>
                      <td>{q.party.name || <span className="muted">–</span>}<div className="desc">{q.party.mobile}</div></td>
                      <td><span className={`badge ${STATUS_BADGE[st] ?? 'gray'}`}>{st}</span></td>
                      <td>
                        <span className={`badge ${pay.status === 'Paid' ? 'green' : pay.status === 'Partially Paid' ? 'amber' : 'gray'}`}>
                          {pay.status}
                        </span>
                      </td>
                      <td className="r">{itemCount}</td>
                      <td className="r nowrap strong">{inr(quoteTotals(q).grand)}</td>
                      <td>
                        <div className="row-actions">
                          {(() => {
                            const existingOrder = orderByQuoteId.get(q.id);
                            if (existingOrder) {
                              return (
                                <Link className="btn small" to={`/orders/${existingOrder.id}`}>
                                  {existingOrder.orderNumber}
                                </Link>
                              );
                            }
                            if (st === 'Approved') {
                              return (
                                <button
                                  className="btn small primary"
                                  disabled={convertingId === q.id}
                                  onClick={async () => {
                                    setConvertingId(q.id);
                                    try {
                                      const created = await convertQuoteToOrder(q.id);
                                      toast(`Created ${created.orderNumber}`);
                                      nav(`/orders/${created.id}`);
                                    } finally {
                                      setConvertingId(null);
                                    }
                                  }}
                                >
                                  {convertingId === q.id ? 'Converting…' : 'Convert to Order'}
                                </button>
                              );
                            }
                            return null;
                          })()}
                          <button className="btn small" onClick={() => {
                            const setup = getCompanySetupStatus(profile);
                            if (!setup.complete) return toast(setup.blockMessage);
                            const errs = validateQuoteForAction(q);
                            const firstErr = Object.values(errs)[0];
                            if (firstErr) {
                              return toast(`Fix quotation ${q.number || ''} before exporting PDF: ${firstErr}`);
                            }
                            setPreviewQuote(q);
                          }}>PDF</button>
                          <button className="btn small" onClick={() => setShareQuote(q)}>Share link</button>
                          <button className="btn small" onClick={() => duplicate(q.id)}>Copy</button>
                          <button className="btn small danger" onClick={() => {
                            if (window.confirm(`Delete quotation ${q.number}? This cannot be undone.`)) removeQuote(q.id);
                          }}>Delete</button>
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
      </div>
      {previewQuote && (
        <PdfPreviewModal quote={previewQuote} profile={profile} onClose={() => setPreviewQuote(null)} />
      )}
      {shareQuote && (
        <ShareQuoteModal quote={shareQuote} profile={profile} onClose={() => setShareQuote(null)} onToast={toast} />
      )}
    </div>
  );
}
