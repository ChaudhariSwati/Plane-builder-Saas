import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useApp } from '../AppContext';
import CatSearch from '../components/CatSearch';
import { FieldError } from '../components/FieldError';
import { PdfPreviewModal } from '../components/PdfPreviewModal';
import { ShareQuoteModal } from '../components/ShareQuoteModal';
import ProductFinder from '../components/ProductFinder';
import AccessoryPanel from '../components/AccessoryPanel';
import { addDaysISO, inr, num, showDate, todayISO, uid } from '../lib/format';
import {
  buildPartyFromLead,
  collectSavedParties,
  createQuoteRevision,
  filterSavedParties,
  getCompanySetupStatus,
  getQuoteRevisionChain,
  isQuoteReadOnly,
} from '../lib/operations';
import { formatCatalogueDescription, lineTotals, quoteTaxBreakdown } from '../lib/pricing';
import {
  focusFirstError,
  normalizeIndianMobile,
  validateAmount,
  validateHsn,
  validatePercent,
  validateQuantity,
  validateQuoteForAction,
  validateText,
} from '../lib/validation';
import { clearDraft, loadDraft, saveDraft } from '../services/storage';
import type { Party, Quote, QuoteItem, QuoteStatus, QuoteTaxType, SearchHit } from '../types';

const QUOTE_STATUSES: QuoteStatus[] = ['Draft', 'Sent', 'Revised', 'Approved', 'Rejected'];

const blankQuote = (gst: number, terms = ''): Quote => {
  const date = todayISO();
  return {
    id: uid(),
    number: '',
    date,
    validUntil: addDaysISO(date, 15),
    party: { name: '', mobile: '', address: '', gstin: '' },
    items: [],
    gstRate: gst,
    taxType: 'cgst_sgst',
    terms,
    notes: '',
    status: 'Draft',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
};

export default function QuoteEditor() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const leadIdParam = params.get('leadId');
  const nav = useNavigate();
  const { quotes, salesOrders, customers, leads, profile, upsertQuote, upsertCustomer, convertQuoteToOrder, upsertLead, takeQuoteNumber, toast } = useApp();
  const [q, setQ] = useState<Quote | null>(null);
  const [bulkDisc, setBulkDisc] = useState('');
  const [bulkDiscErr, setBulkDiscErr] = useState<string | undefined>();
  const [mode, setMode] = useState<'cat' | 'find' | 'custom'>('cat');
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const [previewQuote, setPreviewQuote] = useState<Quote | null>(null);
  const [showShareModal, setShowShareModal] = useState(false);
  const [savingCustomer, setSavingCustomer] = useState(false);
  const [convertingOrder, setConvertingOrder] = useState(false);
  const [partySuggestField, setPartySuggestField] = useState<'name' | 'mobile' | null>(null);
  const [sectionTitle, setSectionTitle] = useState('');
  const editorRef = useRef<HTMLDivElement>(null);
  const isSaved = !!id;

  // Custom line item form state
  const [cDesc, setCDesc] = useState('');
  const [cUnit, setCUnit] = useState('Nos');
  const [cQty, setCQty] = useState('1');
  const [cRate, setCRate] = useState('');
  const [cDisc, setCDisc] = useState('0');
  const [cHsn, setCHsn] = useState('');
  const [cTouched, setCTouched] = useState<Record<string, boolean>>({});
  const [cSubmitted, setCSubmitted] = useState(false);

  // Autosave, restore, and offline retry state
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'draft' | 'offline'>('idle');
  const [restoreDraft, setRestoreDraft] = useState<Quote | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const dirtyRef = useRef(false);
  const draftKey = id || undefined;

  // Load: an existing quotation, a Lead-linked quote, or the unsaved draft for "New Quote".
  useEffect(() => {
    dirtyRef.current = false;
    setRestoreDraft(null);
    if (id) {
      if (q && q.id === id) return;
      const found = quotes.find((x) => x.id === id);
      if (found) {
        setQ(structuredClone(found));
        loadDraft(id).then((d) => {
          if (d && d.id === id && d.updatedAt > found.updatedAt) {
            setRestoreDraft(d);
          }
        });
      } else {
        loadDraft(id).then((d) => setQ(d ?? null));
      }
    } else if (leadIdParam) {
      if (q && q.leadId === leadIdParam) return;
      const lead = leads.find((l) => l.id === leadIdParam);
      if (lead) {
        const linked: Quote = {
          ...blankQuote(profile.defaultGst, profile.terms),
          leadId: lead.id,
          party: buildPartyFromLead(lead),
          notes: lead.requirementNotes || '',
        };
        setQ(linked);
      } else {
        setQ(blankQuote(profile.defaultGst, profile.terms));
      }
    } else {
      if (q) return;
      loadDraft().then((d) => {
        if (d && !quotes.some((x) => x.id === d.id)) {
          setQ(d);
          setSaveState('draft');
        } else {
          setQ(blankQuote(profile.defaultGst, profile.terms));
        }
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, leadIdParam, quotes, leads]);

  // Autosave drafts to IndexedDB (both new quotes and edits to existing quotes)
  useEffect(() => {
    if (!q || leadIdParam) return;
    if (isSaved && !dirtyRef.current) return;
    const timer = window.setTimeout(() => {
      const stamped: Quote = { ...q, updatedAt: new Date().toISOString() };
      saveDraft(stamped, draftKey)
        .then(() => setSaveState((s) => (s === 'offline' ? 'offline' : 'draft')))
        .catch(() => {});
    }, 500);
    return () => window.clearTimeout(timer);
  }, [q, isSaved, leadIdParam, draftKey]);

  // Mark dirty whenever user mutates q after load
  const origSetRef = useRef<string>('');
  useEffect(() => {
    if (!q) return;
    const snap = JSON.stringify({ p: q.party, i: q.items, g: q.gstRate, t: q.terms, n: q.notes, d: q.date, v: q.validUntil, pd: q.paymentDueDate, s: q.status });
    if (!origSetRef.current) {
      origSetRef.current = snap;
      return;
    }
    if (snap !== origSetRef.current) {
      dirtyRef.current = true;
      origSetRef.current = snap;
    }
  }, [q]);

  // Clean retry timer on unmount and retry automatically when coming back online
  useEffect(() => {
    const onOnline = () => {
      if (saveState === 'offline' && q) {
        void save().catch(() => {});
      }
    };
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('online', onOnline);
      if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saveState, q]);

  const quoteErrors = useMemo(() => (q ? validateQuoteForAction(q) : {}), [q]);
  const showErr = (k: string) => (submitted || touched[k] ? quoteErrors[k] : undefined);
  const touch = (k: string) => setTouched((prev) => ({ ...prev, [k]: true }));

  const customErrors = useMemo(() => {
    const errs: Record<string, string> = {};
    const dRes = validateText(cDesc, 'Description', { required: true, maxLength: 250 });
    if (!dRes.ok) errs.cDesc = dRes.error!;
    const uRes = validateText(cUnit, 'Unit', { required: false, maxLength: 20 });
    if (!uRes.ok) errs.cUnit = uRes.error!;
    const qRes = validateQuantity(cQty, 'Qty', { allowZero: false });
    if (!qRes.ok) errs.cQty = qRes.error!;
    const rRes = validateAmount(cRate, 'Rate', { required: true, allowZero: true });
    if (!rRes.ok) errs.cRate = rRes.error!;
    const discRes = validatePercent(cDisc, 'Discount %', { required: false });
    if (!discRes.ok) errs.cDisc = discRes.error!;
    const hRes = validateHsn(cHsn);
    if (!hRes.ok) errs.cHsn = hRes.error!;
    return errs;
  }, [cDesc, cUnit, cQty, cRate, cDisc, cHsn]);
  const showCErr = (k: string) => (cSubmitted || cTouched[k] ? customErrors[k] : undefined);
  const touchC = (k: string) => setCTouched((prev) => ({ ...prev, [k]: true }));

  const savedParties = useMemo(() => collectSavedParties(quotes, leads), [quotes, leads]);
  const partySuggestions = useMemo(() => {
    if (!q || !partySuggestField) return [];
    const term = partySuggestField === 'mobile' ? q.party.mobile : q.party.name;
    return filterSavedParties(savedParties, term, 6);
  }, [savedParties, q, partySuggestField]);

  const revChain = useMemo(() => (q && isSaved ? getQuoteRevisionChain(q.id, quotes) : []), [q, isSaved, quotes]);
  const readOnly = useMemo(() => (q && isSaved ? isQuoteReadOnly(q, quotes) : false), [q, isSaved, quotes]);
  const existingOrder = useMemo(
    () => (q ? salesOrders.find((o) => o.quoteId === q.id) : undefined),
    [q, salesOrders],
  );

  if (!q) {
    return <div className="card center muted">{id ? 'Quotation not found.' : 'Loading…'}</div>;
  }

  const t = quoteTaxBreakdown(q, profile.gstin);
  const set = (patch: Partial<Quote>) => {
    if (readOnly) return;
    setQ({ ...q, ...patch, updatedAt: new Date().toISOString() });
  };
  const setParty = (k: keyof Quote['party'], v: string) => set({ party: { ...q.party, [k]: v } });
  const setItem = (iid: string, patch: Partial<QuoteItem>) =>
    set({ items: q.items.map((it) => (it.id === iid ? { ...it, ...patch } : it)) });

  function pickSavedParty(p: Party) {
    const matched = customers.find(
      (c) =>
        c.name.trim().toLowerCase() === p.name.trim().toLowerCase() &&
        (!c.mobile || !p.mobile || c.mobile === p.mobile),
    );
    set({
      customerId: matched?.id,
      party: { name: p.name, mobile: p.mobile, address: p.address, gstin: p.gstin },
    });
    setPartySuggestField(null);
  }

  function pickMasterCustomer(customerId: string) {
    if (!customerId) {
      set({ customerId: undefined });
      return;
    }
    const cust = customers.find((c) => c.id === customerId);
    if (!cust) return;
    set({
      customerId: cust.id,
      party: {
        name: cust.name,
        mobile: cust.mobile,
        address: cust.address,
        gstin: cust.gstin,
      },
    });
    toast(`Loaded customer ${cust.name}`);
  }

  async function saveNewCustomerFromParty() {
    if (!q) return;
    const cleanName = q.party.name.trim();
    if (!cleanName) {
      touch('partyName');
      return toast('Enter customer name first');
    }
    setSavingCustomer(true);
    try {
      const now = new Date().toISOString();
      const newCust = {
        id: uid(),
        name: cleanName,
        mobile: q.party.mobile.trim() ? normalizeIndianMobile(q.party.mobile) : '',
        gstin: q.party.gstin.trim().toUpperCase(),
        address: q.party.address.trim(),
        createdAt: now,
        updatedAt: now,
      };
      await upsertCustomer(newCust);
      set({
        customerId: newCust.id,
        party: {
          name: newCust.name,
          mobile: newCust.mobile,
          gstin: newCust.gstin,
          address: newCust.address,
        },
      });
      toast(`Saved "${newCust.name}" to Customers`);
    } finally {
      setSavingCustomer(false);
    }
  }

  function moveItem(index: number, delta: -1 | 1) {
    if (readOnly) return;
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= q!.items.length) return;
    const next = [...q!.items];
    const [moved] = next.splice(index, 1);
    next.splice(nextIdx, 0, moved);
    set({ items: next });
  }

  function addSectionHeading(titleInput?: string) {
    if (readOnly) return;
    const title = (titleInput ?? sectionTitle).trim();
    if (!title) return toast('Enter a section heading name');
    const sec: QuoteItem = {
      id: uid(),
      cat: 'SECTION',
      desc: title,
      brand: '',
      listId: '',
      mrp: 0,
      qty: 0,
      disc: 0,
      kind: 'section',
    };
    set({ items: [...q!.items, sec] });
    if (!titleInput) setSectionTitle('');
  }

  function ensureValidQuote(): boolean {
    setSubmitted(true);
    const errs = validateQuoteForAction(q!);
    const first = Object.values(errs)[0];
    if (first) {
      toast(first);
      requestAnimationFrame(() => focusFirstError(editorRef.current));
      return false;
    }
    return true;
  }

  function addItem(hit: SearchHit, typed: string, qty: number) {
    const cat = (hit.suffix ? hit.row[0] + hit.suffix : typed || hit.row[0]).toUpperCase().replace(/\s+/g, '');
    const existing = q!.items.find((it) => !it.custom && it.cat === cat && it.listId === hit.list.id);
    if (existing) {
      setItem(existing.id, { qty: existing.qty + qty });
      toast(`${cat}: quantity updated`);
      return;
    }
    const item: QuoteItem = {
      id: uid(),
      cat,
      desc: formatCatalogueDescription(hit.row[1], hit.row[3], hit.suffix),
      brand: hit.list.brand,
      listId: hit.list.id,
      mrp: hit.row[2],
      qty,
      disc: hit.list.defaultDiscount,
      unit: 'Nos',
      hsn: '',
    };
    set({ items: [...q!.items, item] });
    if (cat.includes('□')) toast('Replace □□ in the Cat No. with the coil voltage code');
  }

  function addCustomItem() {
    setCSubmitted(true);
    const first = Object.values(customErrors)[0];
    if (first) {
      toast(first);
      return;
    }
    const item: QuoteItem = {
      id: uid(),
      cat: 'CUSTOM',
      desc: cDesc.trim(),
      brand: 'Custom',
      listId: '',
      mrp: validateAmount(cRate, 'Rate', { allowZero: true }).value,
      qty: validateQuantity(cQty, 'Qty').value,
      disc: validatePercent(cDisc, 'Discount %').value,
      unit: cUnit.trim() || 'Nos',
      hsn: cHsn.trim(),
      custom: true,
    };
    set({ items: [...q!.items, item] });
    setCDesc('');
    setCUnit('Nos');
    setCQty('1');
    setCRate('');
    setCDisc('0');
    setCHsn('');
    setCTouched({});
    setCSubmitted(false);
    toast('Custom item added');
  }

  async function save(retryAttempt = 0): Promise<Quote> {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    setSaveState('saving');
    try {
      const number = q!.number || (await takeQuoteNumber());
      const cleanMobile = q!.party.mobile.trim() ? normalizeIndianMobile(q!.party.mobile) : '';
      const saved: Quote = {
        ...q!,
        number,
        party: {
          name: q!.party.name.trim(),
          mobile: cleanMobile,
          address: q!.party.address.trim(),
          gstin: q!.party.gstin.trim().toUpperCase(),
        },
        taxType: t.taxType,
        terms: q!.terms,
        status: q!.status ?? 'Draft',
        updatedAt: new Date().toISOString(),
      };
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
      dirtyRef.current = false;
      setRestoreDraft(null);
      setQ(saved);
      setSaveState('saved');
      await clearDraft(draftKey);
      if (!isSaved) {
        nav('/quotes/' + saved.id, { replace: true });
      }
      return saved;
    } catch (err) {
      const offline =
        (typeof navigator !== 'undefined' && !navigator.onLine) ||
        (err instanceof Error && /fetch|network|offline|timeout/i.test(err.message));
      if (offline) {
        setSaveState('offline');
        await saveDraft({ ...q!, updatedAt: new Date().toISOString() }, draftKey).catch(() => {});
        const delayMs = Math.min(30_000, 5_000 * Math.pow(2, retryAttempt));
        retryTimerRef.current = window.setTimeout(() => {
          void save(retryAttempt + 1).catch(() => {});
        }, delayMs);
      } else {
        setSaveState('draft');
      }
      throw err;
    }
  }

  function ensureCompanySetupForExport(): boolean {
    const setup = getCompanySetupStatus(profile);
    if (!setup.complete) {
      toast(setup.blockMessage);
      return false;
    }
    return true;
  }

  async function onPdf() {
    if (!ensureCompanySetupForExport()) return;
    if (!ensureValidQuote()) return;
    try {
      const target = readOnly ? q! : await save();
      setPreviewQuote(target);
    } catch {
      /* offline retry / error toast handled in save() and AppContext */
    }
  }

  async function onCreateRevision() {
    if (!isSaved) return;
    const { nextQuote, supersededPrev } = createQuoteRevision(q!, quotes);
    await upsertQuote(supersededPrev);
    await upsertQuote(nextQuote);
    setTouched({});
    setSubmitted(false);
    toast(`Created ${nextQuote.number}`);
    nav('/quotes/' + nextQuote.id);
  }

  async function onExcel() {
    if (!ensureCompanySetupForExport()) return;
    if (!ensureValidQuote()) return;
    try {
      const target = readOnly ? q! : await save();
      const { exportQuoteExcel } = await import('../lib/excel');
      exportQuoteExcel(target, profile.gstin);
    } catch {
      /* offline retry / error toast handled in save() and AppContext */
    }
  }

  async function onWhatsApp() {
    if (!ensureCompanySetupForExport()) return;
    if (!ensureValidQuote()) return;
    let sr = 0;
    const lines = q!.items.map((it) => {
      if (it.kind === 'section') {
        return `\n*${it.desc}*`;
      }
      sr += 1;
      const lt = lineTotals(it);
      const label = it.custom ? it.desc : `${it.cat} – ${it.desc}`;
      const unitStr = it.unit || 'Nos';
      const hsnStr = it.hsn ? ` [HSN ${it.hsn}]` : '';
      return `${sr}. ${label}${hsnStr}\n   ${it.qty} ${unitStr} × ${inr(lt.netRate)} = ${inr(lt.amount)}`;
    });
    const taxLines =
      q!.gstRate > 0
        ? t.taxType === 'igst'
          ? `IGST ${t.igstRate}%: ${inr(t.igst)}\n`
          : `CGST ${t.cgstRate}%: ${inr(t.cgst)}\nSGST ${t.sgstRate}%: ${inr(t.sgst)}\n`
        : '';
    const termsText = (q!.terms !== undefined ? q!.terms : profile.terms).trim();
    const text =
      `*Quotation${q!.number ? ' ' + q!.number : ''}*\n${profile.name ? profile.name + '\n' : ''}` +
      `To: ${q!.party.name.trim() || '-'}\nDate: ${showDate(q!.date)}` +
      `${q!.validUntil ? `\nValid until: ${showDate(q!.validUntil)}` : ''}` +
      `\n\n${lines.join('\n')}\n\n` +
      `Net: ${inr(t.net)}\n${taxLines}*Grand total: ${inr(t.grand)}*` +
      `${termsText ? `\n\n*Terms:*\n${termsText}` : ''}`;
    try {
      await navigator.clipboard.writeText(text);
      toast('Copied – paste it in WhatsApp');
    } catch {
      toast('Copy blocked by the browser');
    }
  }

  const linkedLead = q.leadId ? leads.find((l) => l.id === q.leadId) : undefined;

  return (
    <div className="editor qe-page" ref={editorRef}>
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
            {' '}
            {saveState === 'saving' && <span className="badge blue">Saving…</span>}
            {saveState === 'saved' && <span className="badge green">Saved</span>}
            {saveState === 'draft' && <span className="badge gray">Draft autosaved locally</span>}
            {saveState === 'offline' && (
              <span className="badge amber" role="status">
                Offline, retrying…{' '}
                <button
                  type="button"
                  style={{ border: 0, background: 'transparent', color: 'inherit', fontWeight: 700, cursor: 'pointer', textDecoration: 'underline', padding: 0 }}
                  onClick={() => void save().catch(() => {})}
                >
                  Retry
                </button>
              </span>
            )}
          </p>
        </div>
        {isSaved && (
          <div className="actions" style={{ marginTop: 0 }}>
            {existingOrder ? (
              <button className="btn primary" onClick={() => nav(`/orders/${existingOrder.id}`)}>
                View Order {existingOrder.orderNumber}
              </button>
            ) : q.status === 'Approved' ? (
              <button
                className="btn primary"
                disabled={convertingOrder}
                onClick={async () => {
                  setConvertingOrder(true);
                  try {
                    const order = await convertQuoteToOrder(q.id);
                    toast(`Created sales order ${order.orderNumber}`);
                    nav(`/orders/${order.id}`);
                  } finally {
                    setConvertingOrder(false);
                  }
                }}
              >
                {convertingOrder ? 'Converting…' : 'Convert to Order'}
              </button>
            ) : null}
            <button className="btn" onClick={() => setShowShareModal(true)}>Share link</button>
            <button className="btn" onClick={onCreateRevision}>Create revision</button>
            <button className="btn" onClick={() => nav('/payments')}>Payments</button>
            <button className="btn" onClick={() => nav('/dispatch')}>Dispatch</button>
            <button className="btn" onClick={() => nav('/new')}>+ New quote</button>
          </div>
        )}
      </div>

      {restoreDraft && (
        <div className="auth-alert warn" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span>An unsaved local draft from {new Date(restoreDraft.updatedAt).toLocaleString('en-IN')} was found for this quote.</span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="btn small primary"
              onClick={() => {
                setQ(restoreDraft);
                setRestoreDraft(null);
                dirtyRef.current = true;
                setSaveState('draft');
                toast('Draft restored');
              }}
            >
              Restore draft
            </button>
            <button
              type="button"
              className="btn small"
              onClick={() => {
                setRestoreDraft(null);
                void clearDraft(draftKey);
              }}
            >
              Discard
            </button>
          </div>
        </div>
      )}

      {(revChain.length > 1 || readOnly) && (
        <div className={`rev-strip${readOnly ? ' readonly' : ''}`}>
          <strong>{readOnly ? 'Read-only version:' : 'Revisions:'}</strong>
          {revChain.map((rev) => (
            <button
              key={rev.id}
              type="button"
              className={`rev-pill${rev.id === q.id ? ' active' : ''}`}
              onClick={() => nav('/quotes/' + rev.id)}
            >
              {rev.number}
            </button>
          ))}
          {readOnly && <span className="muted">Superseded by newer revision.</span>}
        </div>
      )}

      <section className="card qe-party-band">
        <div className="dash-card-head" style={{ marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>Customer Details</h2>
          {!readOnly && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {customers.length > 0 && (
                <select
                  aria-label="Select existing customer"
                  style={{ width: 'auto', maxWidth: '100%', minWidth: 180, minHeight: 38 }}
                  value={q.customerId ?? ''}
                  onChange={(e) => pickMasterCustomer(e.target.value)}
                >
                  <option value="">Pick saved customer…</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}{c.mobile ? ` (${c.mobile})` : ''}
                    </option>
                  ))}
                </select>
              )}
              {!q.customerId && q.party.name.trim() && (
                <button
                  type="button"
                  className="btn small"
                  disabled={savingCustomer}
                  onClick={() => void saveNewCustomerFromParty()}
                >
                  {savingCustomer ? 'Saving…' : '+ Save to Customers'}
                </button>
              )}
              {q.customerId && (
                <span className="badge green">Linked customer</span>
              )}
            </div>
          )}
        </div>
        <div className="grid qe-party-grid">
          <div className={`field party-field${showErr('partyName') ? ' has-error' : ''}`}>
            <label>Customer / Party name <span className="req">*</span></label>
            <input
              value={q.party.name}
              disabled={readOnly}
              aria-invalid={Boolean(showErr('partyName'))}
              onFocus={() => setPartySuggestField('name')}
              onChange={(e) => {
                setParty('name', e.target.value);
                setPartySuggestField('name');
              }}
              onBlur={() => {
                touch('partyName');
                window.setTimeout(() => setPartySuggestField((cur) => (cur === 'name' ? null : cur)), 150);
              }}
              placeholder="Customer / contractor"
            />
            {partySuggestField === 'name' && partySuggestions.length > 0 && !readOnly && (
              <ul className="party-suggest" role="listbox" aria-label="Saved customers">
                {partySuggestions.map((p, idx) => (
                  <li
                    key={`${p.name}-${p.mobile}-${idx}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pickSavedParty(p);
                    }}
                  >
                    <strong>{p.name}</strong>
                    <small>{[p.mobile, p.gstin, p.address].filter(Boolean).join(' · ') || 'Saved party'}</small>
                  </li>
                ))}
              </ul>
            )}
            <FieldError error={showErr('partyName')} />
          </div>
          <div className={`field party-field${showErr('partyMobile') ? ' has-error' : ''}`}>
            <label>Mobile</label>
            <input
              value={q.party.mobile}
              inputMode="tel"
              disabled={readOnly}
              aria-invalid={Boolean(showErr('partyMobile'))}
              onFocus={() => setPartySuggestField('mobile')}
              onChange={(e) => {
                setParty('mobile', e.target.value);
                setPartySuggestField('mobile');
              }}
              onBlur={() => {
                touch('partyMobile');
                if (q.party.mobile.trim()) {
                  setParty('mobile', normalizeIndianMobile(q.party.mobile));
                }
                window.setTimeout(() => setPartySuggestField((cur) => (cur === 'mobile' ? null : cur)), 150);
              }}
              placeholder="10-digit mobile (optional)"
            />
            {partySuggestField === 'mobile' && partySuggestions.length > 0 && !readOnly && (
              <ul className="party-suggest" role="listbox" aria-label="Saved customer mobiles">
                {partySuggestions.map((p, idx) => (
                  <li
                    key={`${p.name}-${p.mobile}-${idx}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pickSavedParty(p);
                    }}
                  >
                    <strong>{p.mobile || p.name}</strong>
                    <small>{[p.name, p.gstin, p.address].filter(Boolean).join(' · ')}</small>
                  </li>
                ))}
              </ul>
            )}
            <FieldError error={showErr('partyMobile')} />
          </div>
          <div className={`field${showErr('quoteDate') ? ' has-error' : ''}`}>
            <label>Date</label>
            <input
              type="date"
              disabled={readOnly}
              value={q.date}
              aria-invalid={Boolean(showErr('quoteDate'))}
              onChange={(e) => set({ date: e.target.value })}
              onBlur={() => touch('quoteDate')}
            />
            <FieldError error={showErr('quoteDate')} />
          </div>
          <div className={`field${showErr('validUntil') ? ' has-error' : ''}`}>
            <label>Valid until</label>
            <input
              type="date"
              disabled={readOnly}
              value={q.validUntil ?? ''}
              aria-invalid={Boolean(showErr('validUntil'))}
              onChange={(e) => set({ validUntil: e.target.value })}
              onBlur={() => touch('validUntil')}
            />
            <FieldError error={showErr('validUntil')} />
          </div>
          <div className={`field${showErr('paymentDueDate') ? ' has-error' : ''}`}>
            <label>Payment due date</label>
            <input
              type="date"
              disabled={readOnly}
              value={q.paymentDueDate ?? ''}
              min={q.date}
              aria-invalid={Boolean(showErr('paymentDueDate'))}
              onChange={(e) => set({ paymentDueDate: e.target.value || undefined })}
              onBlur={() => touch('paymentDueDate')}
            />
            <FieldError error={showErr('paymentDueDate')} />
          </div>
          <div className="field"><label>Quote status</label>
            <select disabled={readOnly} value={q.status ?? 'Draft'} onChange={(e) => set({ status: e.target.value as QuoteStatus })}>
              {QUOTE_STATUSES.map((st) => <option key={st} value={st}>{st}</option>)}
            </select></div>
          <div className={`field${showErr('partyAddress') ? ' has-error' : ''}`}>
            <label>Address</label>
            <input
              disabled={readOnly}
              value={q.party.address}
              aria-invalid={Boolean(showErr('partyAddress'))}
              onChange={(e) => setParty('address', e.target.value)}
              onBlur={() => touch('partyAddress')}
            />
            <FieldError error={showErr('partyAddress')} />
          </div>
          <div className={`field${showErr('partyGstin') ? ' has-error' : ''}`}>
            <label>Party GSTIN</label>
            <input
              disabled={readOnly}
              value={q.party.gstin}
              aria-invalid={Boolean(showErr('partyGstin'))}
              maxLength={15}
              onChange={(e) => setParty('gstin', e.target.value.toUpperCase())}
              onBlur={() => touch('partyGstin')}
              placeholder="15-character GSTIN (optional)"
            />
            <FieldError error={showErr('partyGstin')} />
          </div>
        </div>
      </section>

      <section className="card qe-section">
        <h2>Item Table</h2>
        {!readOnly && (
          <>
            <div className="seg" role="tablist">
              <button role="tab" aria-selected={mode === 'cat'} className={mode === 'cat' ? 'on' : ''} onClick={() => setMode('cat')}>Type Cat No.</button>
              <button role="tab" aria-selected={mode === 'find'} className={mode === 'find' ? 'on' : ''} onClick={() => setMode('find')}>Search product &amp; filters</button>
              <button role="tab" aria-selected={mode === 'custom'} className={mode === 'custom' ? 'on' : ''} onClick={() => setMode('custom')}>+ Custom item</button>
            </div>
            {mode === 'cat' ? (
              <CatSearch onAdd={addItem} />
            ) : mode === 'find' ? (
              <ProductFinder onAdd={(h, qty) => { addItem(h, h.row[0], qty); toast(`Added ${h.row[0]}`); }} />
            ) : (
          <div className="two-col" style={{ background: '#f9fafb', padding: 14, borderRadius: 10, border: '1px solid var(--line)', marginBottom: 12 }}>
            <div className={`field full-span${showCErr('cDesc') ? ' has-error' : ''}`}>
              <label>Description <span className="req">*</span></label>
              <input
                value={cDesc}
                aria-invalid={Boolean(showCErr('cDesc'))}
                onChange={(e) => setCDesc(e.target.value)}
                onBlur={() => touchC('cDesc')}
                placeholder="e.g. 400A Main PCC Panel Enclosure, Powder Coated"
              />
              <FieldError error={showCErr('cDesc')} />
            </div>
            <div className={`field${showCErr('cUnit') ? ' has-error' : ''}`}>
              <label>Unit</label>
              <input value={cUnit} aria-invalid={Boolean(showCErr('cUnit'))} onChange={(e) => setCUnit(e.target.value)} onBlur={() => touchC('cUnit')} placeholder="Nos / Set / Mtr / Lot" />
              <FieldError error={showCErr('cUnit')} />
            </div>
            <div className={`field${showCErr('cHsn') ? ' has-error' : ''}`}>
              <label>HSN</label>
              <input value={cHsn} maxLength={8} aria-invalid={Boolean(showCErr('cHsn'))} onChange={(e) => setCHsn(e.target.value)} onBlur={() => touchC('cHsn')} placeholder="e.g. 8537 (optional)" />
              <FieldError error={showCErr('cHsn')} />
            </div>
            <div className={`field${showCErr('cQty') ? ' has-error' : ''}`}>
              <label>Qty <span className="req">*</span></label>
              <input type="number" min={1} step={1} value={cQty} aria-invalid={Boolean(showCErr('cQty'))} onChange={(e) => setCQty(e.target.value)} onBlur={() => touchC('cQty')} />
              <FieldError error={showCErr('cQty')} />
            </div>
            <div className={`field${showCErr('cRate') ? ' has-error' : ''}`}>
              <label>Rate (₹) <span className="req">*</span></label>
              <input type="number" min={0} step="0.01" value={cRate} aria-invalid={Boolean(showCErr('cRate'))} onChange={(e) => setCRate(e.target.value)} onBlur={() => touchC('cRate')} placeholder="0.00" />
              <FieldError error={showCErr('cRate')} />
            </div>
            <div className={`field${showCErr('cDisc') ? ' has-error' : ''}`}>
              <label>Discount %</label>
              <input type="number" min={0} max={100} step="0.01" value={cDisc} aria-invalid={Boolean(showCErr('cDisc'))} onChange={(e) => setCDisc(e.target.value)} onBlur={() => touchC('cDisc')} />
              <FieldError error={showCErr('cDisc')} />
            </div>
            <div className="field" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn primary" onClick={addCustomItem}>+ Add custom item</button>
            </div>
          </div>
        )}
            <div className="inline-form" style={{ marginBottom: 10 }}>
              <div className="field" style={{ maxWidth: 280 }}>
                <input
                  value={sectionTitle}
                  onChange={(e) => setSectionTitle(e.target.value)}
                  placeholder="Section heading (e.g. Incomer, Outgoing)"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addSectionHeading();
                    }
                  }}
                />
              </div>
              <button type="button" className="btn small" onClick={() => addSectionHeading()}>+ Add section</button>
              <button type="button" className="btn small ghost" onClick={() => addSectionHeading('Incomer')}>+ Incomer</button>
              <button type="button" className="btn small ghost" onClick={() => addSectionHeading('Outgoing')}>+ Outgoing</button>
            </div>
          </>
        )}

        {q.items.length === 0 ? (
          <div>
            <div className="empty">No items yet. Search a Cat No. above to add the first item.</div>
            {submitted && <FieldError error={quoteErrors.items} />}
          </div>
        ) : (
          <>
            <div className="table-wrap">
              <table className="items">
                <thead>
                  <tr>
                    <th>#</th><th>Cat No. / Description</th><th>HSN</th><th>Unit</th><th className="r">Qty</th><th className="r">Rate</th>
                    <th className="r">Disc %</th><th className="r">Net rate</th><th className="r">Amount</th><th>Order</th><th></th>
                  </tr>
                </thead>
                <tbody>
                  {(() => {
                    let sr = 0;
                    return q.items.map((it, i) => {
                      const moveControls = (
                        <div className="move-btns">
                          <button type="button" className="move-btn" disabled={readOnly || i === 0} title="Move up" aria-label={`Move up ${it.desc}`} onClick={() => moveItem(i, -1)}>↑</button>
                          <button type="button" className="move-btn" disabled={readOnly || i === q.items.length - 1} title="Move down" aria-label={`Move down ${it.desc}`} onClick={() => moveItem(i, 1)}>↓</button>
                        </div>
                      );
                      if (it.kind === 'section') {
                        return (
                          <tr key={it.id} className="section-row">
                            <td className="muted">—</td>
                            <td colSpan={8}>
                              <input
                                disabled={readOnly}
                                value={it.desc}
                                aria-label="Section heading"
                                aria-invalid={Boolean(showErr(`desc_${it.id}`))}
                                onChange={(e) => setItem(it.id, { desc: e.target.value })}
                                onBlur={() => touch(`desc_${it.id}`)}
                              />
                              <FieldError error={showErr(`desc_${it.id}`)} />
                            </td>
                            <td>{moveControls}</td>
                            <td>
                              {!readOnly && (
                                <button className="icon-btn" title="Remove" aria-label={`Remove section ${it.desc}`}
                                  onClick={() => set({ items: q.items.filter((x) => x.id !== it.id) })}>✕</button>
                              )}
                            </td>
                          </tr>
                        );
                      }
                      sr += 1;
                      const lt = lineTotals(it);
                      return (
                        <tr key={it.id}>
                          <td className="muted">{sr}</td>
                          <td>
                            <div className="cat">{it.custom ? 'Custom Item' : it.cat}</div>
                            {it.custom ? (
                              <div>
                                <input
                                  disabled={readOnly}
                                  value={it.desc}
                                  aria-invalid={Boolean(showErr(`desc_${it.id}`))}
                                  onChange={(e) => setItem(it.id, { desc: e.target.value })}
                                  onBlur={() => touch(`desc_${it.id}`)}
                                  style={{ marginTop: 4 }}
                                />
                                <FieldError error={showErr(`desc_${it.id}`)} />
                              </div>
                            ) : (
                              <div className="desc">{it.desc}</div>
                            )}
                            <span className="tag">{it.brand}</span>
                          </td>
                          <td>
                            <input
                              disabled={readOnly}
                              className="mini"
                              style={{ width: 78 }}
                              maxLength={8}
                              value={it.hsn ?? ''}
                              placeholder="HSN"
                              aria-invalid={Boolean(quoteErrors[`hsn_${it.id}`])}
                              onChange={(e) => setItem(it.id, { hsn: e.target.value })}
                              onBlur={() => touch(`hsn_${it.id}`)}
                              aria-label={`HSN ${it.cat}`}
                            />
                            <FieldError error={showErr(`hsn_${it.id}`)} />
                          </td>
                          <td>
                            <input
                              disabled={readOnly}
                              className="mini"
                              style={{ width: 64 }}
                              maxLength={20}
                              value={it.unit ?? 'Nos'}
                              onChange={(e) => setItem(it.id, { unit: e.target.value })}
                              aria-label={`Unit ${it.cat}`}
                            />
                          </td>
                          <td className="r">
                            <input
                              disabled={readOnly}
                              className="mini"
                              type="number"
                              min={1}
                              step={1}
                              value={it.qty}
                              aria-invalid={!validateQuantity(it.qty, 'Qty').ok}
                              onChange={(e) => setItem(it.id, { qty: Math.max(0, num(e.target.value)) })}
                              onBlur={() => touch(`qty_${it.id}`)}
                              aria-label={`Qty ${it.cat}`}
                            />
                            <FieldError error={showErr(`qty_${it.id}`)} />
                          </td>
                          <td className="r nowrap">
                            {it.custom ? (
                              <>
                                <input
                                  disabled={readOnly}
                                  className="mini"
                                  style={{ width: 88 }}
                                  type="number"
                                  min={0}
                                  step="0.01"
                                  value={it.mrp}
                                  aria-invalid={Boolean(quoteErrors[`rate_${it.id}`])}
                                  onChange={(e) => setItem(it.id, { mrp: Math.max(0, num(e.target.value)) })}
                                  onBlur={() => touch(`rate_${it.id}`)}
                                  aria-label={`Rate ${it.desc}`}
                                />
                                <FieldError error={showErr(`rate_${it.id}`)} />
                              </>
                            ) : (
                              inr(it.mrp)
                            )}
                          </td>
                          <td className="r">
                            <input
                              disabled={readOnly}
                              className="mini"
                              type="number"
                              min={0}
                              max={100}
                              step="0.01"
                              value={it.disc}
                              aria-invalid={!validatePercent(it.disc, 'Discount', { required: true }).ok}
                              onChange={(e) => setItem(it.id, { disc: num(e.target.value) })}
                              onBlur={() => touch(`disc_${it.id}`)}
                              aria-label={`Discount ${it.cat}`}
                            />
                            <FieldError error={showErr(`disc_${it.id}`)} />
                          </td>
                          <td className="r nowrap">{inr(lt.netRate)}</td>
                          <td className="r nowrap strong">{inr(lt.amount)}</td>
                          <td>{moveControls}</td>
                          <td>
                            {!readOnly && (
                              <button className="icon-btn" title="Remove" aria-label={`Remove ${it.cat}`}
                                onClick={() => set({ items: q.items.filter((x) => x.id !== it.id) })}>✕</button>
                            )}
                          </td>
                        </tr>
                      );
                    });
                  })()}
                </tbody>
              </table>
            </div>
            {!readOnly && (
              <>
                <AccessoryPanel items={q.items} onAdd={(h, qty) => { addItem(h, h.row[0], qty); toast(`Added ${h.row[0]}`); }} />
                <div className="bulk">
                  <label htmlFor="bulk">Same discount for all items</label>
                  <input
                    id="bulk"
                    className="mini"
                    type="number"
                    min={0}
                    max={100}
                    step="0.01"
                    placeholder="%"
                    value={bulkDisc}
                    aria-invalid={Boolean(bulkDiscErr)}
                    onChange={(e) => {
                      setBulkDisc(e.target.value);
                      setBulkDiscErr(undefined);
                    }}
                    onBlur={() => {
                      if (bulkDisc.trim()) {
                        setBulkDiscErr(validatePercent(bulkDisc, 'Bulk discount').error);
                      }
                    }}
                  />
                  <button
                    className="btn small"
                    onClick={() => {
                      const res = validatePercent(bulkDisc, 'Bulk discount', { required: true });
                      if (!res.ok) {
                        setBulkDiscErr(res.error);
                        return toast(res.error!);
                      }
                      setBulkDiscErr(undefined);
                      set({ items: q.items.map((it) => (it.kind === 'section' ? it : { ...it, disc: res.value })) });
                    }}
                  >
                    Apply
                  </button>
                  <FieldError error={bulkDiscErr} />
                </div>
              </>
            )}
          </>
        )}
      </section>

      <section className="card qe-section qe-total-section">
        <h2>Summary &amp; Terms</h2>
        <div className="totals-wrap">
          <div className="grid one">
            <div className="two-col">
              <div className="field"><label>GST</label>
                <select disabled={readOnly} value={q.gstRate} onChange={(e) => set({ gstRate: num(e.target.value) })}>
                  <option value={18}>18% GST extra</option><option value={12}>12% GST extra</option>
                  <option value={5}>5% GST extra</option><option value={0}>No GST</option>
                </select>
              </div>
              <div className="field">
                <label>GST Split ({t.isAuto ? 'Auto from GSTINs' : 'Selectable'})</label>
                <select
                  value={t.taxType}
                  disabled={readOnly || t.isAuto}
                  onChange={(e) => set({ taxType: e.target.value as QuoteTaxType })}
                >
                  <option value="cgst_sgst">CGST + SGST (Intra-state)</option>
                  <option value="igst">IGST (Inter-state)</option>
                </select>
              </div>
            </div>
            <div className="field"><label>Terms &amp; conditions</label>
              <textarea
                rows={4}
                disabled={readOnly}
                value={q.terms !== undefined ? q.terms : profile.terms}
                onChange={(e) => set({ terms: e.target.value })}
                placeholder="One term per line (prefilled from Settings)"
              />
            </div>
            <div className="field"><label>Customer notes (optional)</label>
              <textarea rows={2} disabled={readOnly} value={q.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Looking forward for your business." /></div>
          </div>
          <div className="totals qe-totals-card">
            <div><span>Total MRP</span><span>{inr(t.mrpTotal)}</span></div>
            <div><span>Discount</span><span className="green">− {inr(t.discount)}</span></div>
            <div><span>Net amount</span><span>{inr(t.net)}</span></div>
            {q.gstRate > 0 ? (
              t.taxType === 'igst' ? (
                <div><span>IGST {t.igstRate}%</span><span>{inr(t.igst)}</span></div>
              ) : (
                <>
                  <div><span>CGST {t.cgstRate}%</span><span>{inr(t.cgst)}</span></div>
                  <div><span>SGST {t.sgstRate}%</span><span>{inr(t.sgst)}</span></div>
                </>
              )
            ) : (
              <div><span>GST 0%</span><span>{inr(0)}</span></div>
            )}
            <div className="grand"><span>Total ( ₹ )</span><span>{inr(t.grand)}</span></div>
          </div>
        </div>
      </section>
      <div className="actions sticky qe-sticky-bar">
        {!readOnly && (
          <button
            className="btn"
            onClick={async () => {
              if (!ensureValidQuote()) return;
              try {
                await save();
                toast('Quotation saved');
              } catch {
                /* offline retry / error toast handled in save() and AppContext */
              }
            }}
          >
            Save as Draft
          </button>
        )}
        <button className="btn primary" onClick={onPdf}>Preview &amp; Download PDF</button>
        {isSaved && (
          <button className="btn" onClick={onCreateRevision}>Create revision</button>
        )}
        <button className="btn" onClick={onWhatsApp}>Copy for WhatsApp</button>
        <button className="btn" onClick={onExcel}>Excel</button>
        {!isSaved && !readOnly && q.items.length > 0 && (
          <button className="btn" onClick={() => { setQ(blankQuote(profile.defaultGst, profile.terms)); setTouched({}); setSubmitted(false); }}>Clear</button>
        )}
        <span className="qe-footer-hint small muted">
          {q.items.filter((i) => i.kind !== 'section').length} item{q.items.filter((i) => i.kind !== 'section').length === 1 ? '' : 's'} · Grand total: <strong>{inr(t.grand)}</strong>
        </span>
      </div>
      {previewQuote && (
        <PdfPreviewModal quote={previewQuote} profile={profile} onClose={() => setPreviewQuote(null)} />
      )}
      {showShareModal && isSaved && (
        <ShareQuoteModal quote={q} profile={profile} onClose={() => setShowShareModal(false)} onToast={toast} />
      )}
    </div>
  );
}
