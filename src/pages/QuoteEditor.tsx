import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useApp } from '../AppContext';
import CatSearch from '../components/CatSearch';
import ProductFinder from '../components/ProductFinder';
import AccessoryPanel from '../components/AccessoryPanel';
import { inr, num, showDate, todayISO, uid } from '../lib/format';
import { buildPartyFromLead } from '../lib/operations';
import { lineTotals, quoteTotals } from '../lib/pricing';
import { loadDraft, saveDraft } from '../services/storage';
import type { Quote, QuoteItem, QuoteStatus, SearchHit } from '../types';

const QUOTE_STATUSES: QuoteStatus[] = ['Draft', 'Sent', 'Revised', 'Approved', 'Rejected'];

const blankQuote = (gst: number): Quote => ({
  id: uid(),
  number: '',
  date: todayISO(),
  party: { name: '', mobile: '', address: '', gstin: '' },
  items: [],
  gstRate: gst,
  notes: '',
  status: 'Draft',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
});

export default function QuoteEditor() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const leadIdParam = params.get('leadId');
  const nav = useNavigate();
  const { quotes, leads, profile, upsertQuote, upsertLead, takeQuoteNumber, toast } = useApp();
  const [q, setQ] = useState<Quote | null>(null);
  const [bulkDisc, setBulkDisc] = useState('');
  const [mode, setMode] = useState<'cat' | 'find'>('cat');
  const isSaved = !!id;

  // Load: an existing quotation, a Lead-linked quote, or the unsaved draft for "New Quote".
  useEffect(() => {
    if (id) {
      if (q && q.id === id) return;
      const found = quotes.find((x) => x.id === id);
      setQ(found ? structuredClone(found) : null);
    } else if (leadIdParam) {
      if (q && q.leadId === leadIdParam) return;
      const lead = leads.find((l) => l.id === leadIdParam);
      if (lead) {
        const linked: Quote = {
          ...blankQuote(profile.defaultGst),
          leadId: lead.id,
          party: buildPartyFromLead(lead),
          notes: lead.requirementNotes || '',
        };
        setQ(linked);
      } else {
        setQ(blankQuote(profile.defaultGst));
      }
    } else {
      if (q) return;
      loadDraft().then((d) => setQ(d && !quotes.some((x) => x.id === d.id) ? d : blankQuote(profile.defaultGst)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, leadIdParam, quotes, leads]);

  // Keep the draft safe while typing (only for standalone unsaved drafts).
  useEffect(() => {
    if (q && !isSaved && !leadIdParam) saveDraft(q);
  }, [q, isSaved, leadIdParam]);

  if (!q) {
    return <div className="card center muted">{id ? 'Quotation not found.' : 'Loading…'}</div>;
  }

  const t = quoteTotals(q);
  const set = (patch: Partial<Quote>) => setQ({ ...q, ...patch, updatedAt: new Date().toISOString() });
  const setParty = (k: keyof Quote['party'], v: string) => set({ party: { ...q.party, [k]: v } });
  const setItem = (iid: string, patch: Partial<QuoteItem>) =>
    set({ items: q.items.map((it) => (it.id === iid ? { ...it, ...patch } : it)) });

  function addItem(hit: SearchHit, typed: string, qty: number) {
    const cat = (hit.suffix ? hit.row[0] + hit.suffix : typed || hit.row[0]).toUpperCase().replace(/\s+/g, '');
    const existing = q!.items.find((it) => it.cat === cat && it.listId === hit.list.id);
    if (existing) {
      setItem(existing.id, { qty: existing.qty + qty });
      toast(`${cat}: quantity updated`);
      return;
    }
    const item: QuoteItem = {
      id: uid(),
      cat,
      desc: hit.row[1] + (hit.suffix ? ` (suffix ${hit.suffix})` : ''),
      brand: hit.list.brand,
      listId: hit.list.id,
      mrp: hit.row[2],
      qty,
      disc: hit.list.defaultDiscount,
    };
    set({ items: [...q!.items, item] });
    if (cat.includes('□')) toast('Replace □□ in the Cat No. with the coil voltage code');
  }

  async function save(): Promise<Quote> {
    const number = q!.number || (await takeQuoteNumber());
    const saved: Quote = { ...q!, number, status: q!.status ?? 'Draft', updatedAt: new Date().toISOString() };
    await upsertQuote(saved);
    if (saved.leadId) {
      const lead = leads.find((l) => l.id === saved.leadId);
      if (lead) {
        const nextLeadStatus = saved.status === 'Approved' ? 'Won' : saved.status === 'Rejected' ? 'Lost' : 'Quoted';
        if (lead.status !== nextLeadStatus) {
          await upsertLead({ ...lead, status: nextLeadStatus, updatedAt: new Date().toISOString() });
        }
      }
    }
    setQ(saved);
    if (!isSaved) {
      if (!leadIdParam) saveDraft(blankQuote(profile.defaultGst));
      nav('/quotes/' + saved.id, { replace: true });
    }
    return saved;
  }

  async function onPdf() {
    if (!q!.items.length) return toast('Add at least one item first');
    if (!profile.name) toast('Tip: add your company name in Settings');
    const [saved, { downloadQuotePdf }] = await Promise.all([save(), import('../lib/pdf')]);
    downloadQuotePdf(saved, profile);
  }

  async function onWhatsApp() {
    if (!q!.items.length) return toast('Add at least one item first');
    const lines = q!.items.map((it, i) => {
      const lt = lineTotals(it);
      return `${i + 1}. ${it.cat} – ${it.desc}\n   ${it.qty} × ${inr(lt.netRate)} = ${inr(lt.amount)}`;
    });
    const text =
      `*Quotation${q!.number ? ' ' + q!.number : ''}*\n${profile.name ? profile.name + '\n' : ''}` +
      `To: ${q!.party.name || '-'}\nDate: ${showDate(q!.date)}\n\n${lines.join('\n')}\n\n` +
      `Net: ${inr(t.net)}\n${q!.gstRate ? `GST ${q!.gstRate}%: ${inr(t.gst)}\n` : ''}*Grand total: ${inr(t.grand)}*`;
    try {
      await navigator.clipboard.writeText(text);
      toast('Copied – paste it in WhatsApp');
    } catch {
      toast('Copy blocked by the browser');
    }
  }

  const linkedLead = q.leadId ? leads.find((l) => l.id === q.leadId) : undefined;

  return (
    <div className="editor">
      <div className="page-head">
        <div>
          <div className="breadcrumb">Sales &amp; Pre-Sales &gt; Quotations &gt; {isSaved ? q.number : 'New'}</div>
          <h1>{isSaved ? `Quotation ${q.number}` : 'New Quotation'}</h1>
          <p className="muted">
            {linkedLead
              ? `Linked to Lead: ${linkedLead.customerName} (${linkedLead.city})`
              : isSaved
                ? `Last saved ${new Date(q.updatedAt).toLocaleString('en-IN')}`
                : 'Fill party details, add items, download PDF.'}
          </p>
        </div>
        {isSaved && (
          <div className="actions" style={{ marginTop: 0 }}>
            <button className="btn" onClick={() => nav('/payments')}>Payments</button>
            <button className="btn" onClick={() => nav('/dispatch')}>Dispatch</button>
            <button className="btn" onClick={() => nav('/new')}>+ New quote</button>
          </div>
        )}
      </div>

      <section className="card">
        <h2><span className="step">1</span>Party details</h2>
        <div className="grid">
          <div className="field"><label>Party name *</label>
            <input value={q.party.name} onChange={(e) => setParty('name', e.target.value)} placeholder="Customer / contractor" /></div>
          <div className="field"><label>Mobile</label>
            <input value={q.party.mobile} inputMode="tel" onChange={(e) => setParty('mobile', e.target.value)} /></div>
          <div className="field"><label>Date</label>
            <input type="date" value={q.date} onChange={(e) => set({ date: e.target.value })} /></div>
          <div className="field"><label>Quote status</label>
            <select value={q.status ?? 'Draft'} onChange={(e) => set({ status: e.target.value as QuoteStatus })}>
              {QUOTE_STATUSES.map((st) => <option key={st} value={st}>{st}</option>)}
            </select></div>
          <div className="field"><label>Address</label>
            <input value={q.party.address} onChange={(e) => setParty('address', e.target.value)} /></div>
          <div className="field"><label>Party GSTIN</label>
            <input value={q.party.gstin} onChange={(e) => setParty('gstin', e.target.value.toUpperCase())} /></div>
        </div>
      </section>

      <section className="card">
        <h2><span className="step">2</span>Items</h2>
        <div className="seg" role="tablist">
          <button role="tab" aria-selected={mode === 'cat'} className={mode === 'cat' ? 'on' : ''} onClick={() => setMode('cat')}>Type Cat No.</button>
          <button role="tab" aria-selected={mode === 'find'} className={mode === 'find' ? 'on' : ''} onClick={() => setMode('find')}>Search product &amp; filters</button>
        </div>
        {mode === 'cat' ? (
          <CatSearch onAdd={addItem} />
        ) : (
          <ProductFinder onAdd={(h, qty) => { addItem(h, h.row[0], qty); toast(`Added ${h.row[0]}`); }} />
        )}

        {q.items.length === 0 ? (
          <div className="empty">No items yet. Search a Cat No. above to add the first item.</div>
        ) : (
          <>
            <div className="table-wrap">
              <table className="items">
                <thead>
                  <tr>
                    <th>#</th><th>Cat No. / Description</th><th className="r">Qty</th><th className="r">MRP</th>
                    <th className="r">Disc %</th><th className="r">Net rate</th><th className="r">Amount</th><th></th>
                  </tr>
                </thead>
                <tbody>
                  {q.items.map((it, i) => {
                    const lt = lineTotals(it);
                    return (
                      <tr key={it.id}>
                        <td className="muted">{i + 1}</td>
                        <td>
                          <div className="cat">{it.cat}</div>
                          <div className="desc">{it.desc}</div>
                          <span className="tag">{it.brand}</span>
                        </td>
                        <td className="r"><input className="mini" type="number" min={1} value={it.qty}
                          onChange={(e) => setItem(it.id, { qty: Math.max(0, num(e.target.value)) })} aria-label={`Qty ${it.cat}`} /></td>
                        <td className="r nowrap">{inr(it.mrp)}</td>
                        <td className="r"><input className="mini" type="number" step="0.01" value={it.disc}
                          onChange={(e) => setItem(it.id, { disc: num(e.target.value) })} aria-label={`Discount ${it.cat}`} /></td>
                        <td className="r nowrap">{inr(lt.netRate)}</td>
                        <td className="r nowrap strong">{inr(lt.amount)}</td>
                        <td><button className="icon-btn" title="Remove" aria-label={`Remove ${it.cat}`}
                          onClick={() => set({ items: q.items.filter((x) => x.id !== it.id) })}>✕</button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <AccessoryPanel items={q.items} onAdd={(h, qty) => { addItem(h, h.row[0], qty); toast(`Added ${h.row[0]}`); }} />
            <div className="bulk">
              <label htmlFor="bulk">Same discount for all items</label>
              <input id="bulk" className="mini" type="number" step="0.01" placeholder="%" value={bulkDisc} onChange={(e) => setBulkDisc(e.target.value)} />
              <button className="btn small" onClick={() => bulkDisc !== '' && set({ items: q.items.map((it) => ({ ...it, disc: num(bulkDisc) })) })}>Apply</button>
            </div>
          </>
        )}
      </section>

      <section className="card">
        <h2><span className="step">3</span>Total &amp; download</h2>
        <div className="totals-wrap">
          <div className="grid one">
            <div className="field"><label>GST</label>
              <select value={q.gstRate} onChange={(e) => set({ gstRate: num(e.target.value) })}>
                <option value={18}>18% GST extra</option><option value={12}>12% GST extra</option>
                <option value={5}>5% GST extra</option><option value={0}>No GST</option>
              </select></div>
            <div className="field"><label>Notes on quotation (optional)</label>
              <textarea rows={3} value={q.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="e.g. Delivery in 3 days" /></div>
          </div>
          <div className="totals">
            <div><span>Total MRP</span><span>{inr(t.mrpTotal)}</span></div>
            <div><span>Discount</span><span className="green">− {inr(t.discount)}</span></div>
            <div><span>Net amount</span><span>{inr(t.net)}</span></div>
            <div><span>GST {q.gstRate}%</span><span>{inr(t.gst)}</span></div>
            <div className="grand"><span>Grand total</span><span>{inr(t.grand)}</span></div>
          </div>
        </div>
        <div className="actions">
          <button className="btn primary big" onClick={onPdf}>Download PDF</button>
          <button className="btn" onClick={async () => { if (!q.items.length) return toast('Add at least one item first'); await save(); toast('Quotation saved'); }}>Save</button>
          <button className="btn" onClick={onWhatsApp}>Copy for WhatsApp</button>
          <button className="btn" onClick={async () => {
            if (!q.items.length) return toast('Add at least one item first');
            const { exportQuoteExcel } = await import('../lib/excel');
            exportQuoteExcel(q);
          }}>Excel</button>
          {!isSaved && q.items.length > 0 && (
            <button className="btn ghost" onClick={() => setQ(blankQuote(profile.defaultGst))}>Clear</button>
          )}
        </div>
      </section>
    </div>
  );
}
