import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useApp } from '../AppContext';
import { PdfPreviewModal } from '../components/PdfPreviewModal';
import { inr, showDate, todayISO, uid } from '../lib/format';
import { isQuoteReadOnly, quotePaymentSummary } from '../lib/operations';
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
  const { quotes, payments, profile, removeQuote, upsertQuote, takeQuoteNumber, toast } = useApp();
  const [search, setSearch] = useState('');
  const [previewQuote, setPreviewQuote] = useState<Quote | null>(null);
  const nav = useNavigate();

  const list = useMemo(() => {
    const s = search.trim().toLowerCase();
    return s
      ? quotes.filter((q) => [q.number, q.party.name, q.party.mobile, q.status ?? '', ...q.items.map((i) => i.cat)].join(' ').toLowerCase().includes(s))
      : quotes;
  }, [quotes, search]);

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
        <input className="search-box" placeholder="Search by party, quote no., mobile, status or cat no." value={search} onChange={(e) => setSearch(e.target.value)} />
        {list.length === 0 ? (
          <div className="empty">{quotes.length ? 'No quotation matches your search.' : 'No quotations yet. Make your first one from New Quote.'}</div>
        ) : (
          <div className="table-wrap">
            <table className="items">
              <thead>
                <tr><th>Quote no.</th><th>Date</th><th>Party</th><th>Status</th><th>Payment</th><th className="r">Items</th><th className="r">Grand total</th><th></th></tr>
              </thead>
              <tbody>
                {list.map((q) => {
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
                      <td className="row-actions">
                        <button className="btn small" onClick={() => {
                          const errs = validateQuoteForAction(q);
                          const firstErr = Object.values(errs)[0];
                          if (firstErr) {
                            return toast(`Fix quotation ${q.number || ''} before exporting PDF: ${firstErr}`);
                          }
                          setPreviewQuote(q);
                        }}>PDF</button>
                        <button className="btn small" onClick={() => duplicate(q.id)}>Copy</button>
                        <button className="btn small danger" onClick={() => {
                          if (window.confirm(`Delete quotation ${q.number}? This cannot be undone.`)) removeQuote(q.id);
                        }}>Delete</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {previewQuote && (
        <PdfPreviewModal quote={previewQuote} profile={profile} onClose={() => setPreviewQuote(null)} />
      )}
    </div>
  );
}
