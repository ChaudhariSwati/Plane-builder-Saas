import { useMemo, useRef, useState } from 'react';
import { useApp } from '../AppContext';
import { useOptionalI18n } from '../I18nContext';
import CatSearch from '../components/CatSearch';
import { FieldError } from '../components/FieldError';
import { downloadInventoryTemplateCsv, readInventoryImportFile, type InventoryImportPreview } from '../lib/excel';
import { catKey, inr, round2, showDate, todayISO, uid } from '../lib/format';
import { availableStock, isLowStock, stockValueByBrand, suggestReorderQty } from '../lib/operations';
import {
  focusFirstError,
  validateAmount,
  validateQuantity,
  validateText,
  validateUploadFile,
} from '../lib/validation';
import type { InventoryItem, MovementType, SearchHit } from '../types';

type StockFilter = 'all' | 'low' | 'out';

const fmtInr = (n: number) =>
  Math.abs(n - Math.round(n)) < 0.005
    ? '₹' + Math.round(n).toLocaleString('en-IN')
    : inr(n);

const MOVEMENT_LABEL: Record<MovementType, string> = {
  Inward: 'Stock in',
  Dispatch: 'Dispatch',
  'Complaint Spare': 'Complaint spare',
  Adjustment: 'Adjustment',
};

function fmtQtyWithUnit(qty: number, unit: string): string {
  const cleanUnit = unit.trim() || 'Nos';
  return `${qty} ${cleanUnit}`;
}

export default function Inventory() {
  const { inventory, dispatches, movements, upsertInventoryItem, removeInventoryItem, adjustInventory, toast } = useApp();
  const i18n = useOptionalI18n();
  const tr = (key: Parameters<NonNullable<typeof i18n>['t']>[0], fallback: string) =>
    i18n ? i18n.t(key, fallback) : fallback;

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StockFilter>('all');
  const [showAddForm, setShowAddForm] = useState(false);
  const [showImportPanel, setShowImportPanel] = useState(false);

  const [cat, setCat] = useState('');
  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [unit, setUnit] = useState('Nos');
  const [stockQty, setStockQty] = useState('0');
  const [reorderLevel, setReorderLevel] = useState('5');
  const [unitPrice, setUnitPrice] = useState('0');

  const [adjustQtyById, setAdjustQtyById] = useState<Record<string, string>>({});
  const [importPreview, setImportPreview] = useState<InventoryImportPreview | null>(null);
  const [importError, setImportError] = useState('');
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const itemsSectionRef = useRef<HTMLElement>(null);
  const today = todayISO();

  const errors = useMemo(() => {
    const errs: Record<string, string> = {};
    const catRes = validateText(cat, 'Cat No. / SKU', { required: true, maxLength: 40 });
    if (!catRes.ok) errs.cat = catRes.error!;
    const nameRes = validateText(name, 'Item Name', { required: true, maxLength: 140 });
    if (!nameRes.ok) errs.name = nameRes.error!;
    const brandRes = validateText(brand, 'Brand', { required: false, maxLength: 80 });
    if (!brandRes.ok) errs.brand = brandRes.error!;
    const unitRes = validateText(unit, 'Unit', { required: false, maxLength: 20 });
    if (!unitRes.ok) errs.unit = unitRes.error!;
    const stockRes = validateQuantity(stockQty, 'Opening Stock Qty', { allowZero: true });
    if (!stockRes.ok) errs.stockQty = stockRes.error!;
    const reorderRes = validateQuantity(reorderLevel, 'Reorder Level', { allowZero: true });
    if (!reorderRes.ok) errs.reorderLevel = reorderRes.error!;
    const priceRes = validateAmount(unitPrice, 'Unit Cost', { required: false, allowZero: true });
    if (!priceRes.ok) errs.unitPrice = priceRes.error!;
    return errs;
  }, [cat, name, brand, unit, stockQty, reorderLevel, unitPrice]);

  const showErr = (k: string) => (submitted || touched[k] ? errors[k] : undefined);
  const touch = (k: string) => setTouched((prev) => ({ ...prev, [k]: true }));

  const itemStatus = (item: InventoryItem): 'out' | 'low' | 'ok' => {
    if (item.stockQty <= 0) return 'out';
    if (isLowStock(item)) return 'low';
    return 'ok';
  };

  const kpis = useMemo(() => {
    let lowCount = 0;
    let outCount = 0;
    let totalVal = 0;
    for (const item of inventory) {
      totalVal += item.stockQty * item.unitPrice;
      if (item.stockQty <= 0) outCount += 1;
      else if (isLowStock(item)) lowCount += 1;
    }
    return { lowCount, outCount, totalVal };
  }, [inventory]);

  const brandValues = useMemo(() => stockValueByBrand(inventory), [inventory]);

  const reorderQueue = useMemo(() => {
    return inventory
      .filter((item) => item.stockQty <= 0 || isLowStock(item))
      .sort((a, b) => {
        const aOut = a.stockQty <= 0 ? 0 : 1;
        const bOut = b.stockQty <= 0 ? 0 : 1;
        if (aOut !== bOut) return aOut - bOut;
        const aRatio = a.reorderLevel > 0 ? availableStock(a) / a.reorderLevel : availableStock(a);
        const bRatio = b.reorderLevel > 0 ? availableStock(b) / b.reorderLevel : availableStock(b);
        return aRatio - bRatio;
      });
  }, [inventory]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return inventory.filter((item) => {
      const st = itemStatus(item);
      if (statusFilter === 'low' && st !== 'low') return false;
      if (statusFilter === 'out' && st !== 'out') return false;
      if (!q) return true;
      return [item.cat, item.name, item.brand].join(' ').toLowerCase().includes(q);
    });
  }, [inventory, search, statusFilter]);

  const ledgerRows = useMemo(() => {
    const sorted = [...movements].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const itemById = new Map(inventory.map((i) => [i.id, i]));
    const itemByCat = new Map(inventory.map((i) => [catKey(i.cat), i]));
    const runningByKey = new Map<string, number>();

    for (const item of inventory) {
      runningByKey.set(`id:${item.id}`, item.stockQty);
      runningByKey.set(`cat:${catKey(item.cat)}`, item.stockQty);
    }

    return sorted.slice(0, 40).map((m) => {
      const matched = itemById.get(m.itemId) || itemByCat.get(catKey(m.cat));
      const key = matched ? `id:${matched.id}` : `cat:${catKey(m.cat)}`;
      const currentBal = runningByKey.has(key) ? runningByKey.get(key)! : null;
      if (currentBal !== null) {
        runningByKey.set(key, Math.max(0, round2(currentBal - m.delta)));
        if (matched) runningByKey.set(`cat:${catKey(matched.cat)}`, Math.max(0, round2(currentBal - m.delta)));
      }
      return {
        movement: m,
        date: showDate(m.createdAt.slice(0, 10)),
        label: MOVEMENT_LABEL[m.type] || m.type,
        refText: m.referenceId && m.referenceId !== 'MANUAL' ? m.referenceId : (m.note || 'Manual adjustment'),
        subNote: m.referenceId && m.referenceId !== 'MANUAL' && m.note ? m.note : '',
        qtyIn: m.delta > 0 ? m.delta : null,
        qtyOut: m.delta < 0 ? Math.abs(m.delta) : null,
        balance: currentBal,
      };
    });
  }, [movements, inventory]);

  function jumpToFilter(filter: StockFilter) {
    setStatusFilter(filter);
    itemsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function onPickImportFile(file: File | undefined) {
    setImportError('');
    setImportPreview(null);
    if (!file) return;
    const fileRes = validateUploadFile(file, {
      allowedExtensions: ['.xlsx', '.xls', '.csv'],
      maxBytes: 5 * 1024 * 1024,
      label: 'Inventory sheet',
    });
    if (!fileRes.ok) {
      setImportError(fileRes.error!);
      return toast(fileRes.error!);
    }
    try {
      const existingCats = new Set(inventory.map((i) => catKey(i.cat)));
      const preview = await readInventoryImportFile(file, existingCats);
      if (preview.headerError) {
        setImportError(preview.headerError);
        return toast(preview.headerError);
      }
      setImportPreview(preview);
    } catch {
      setImportError('Could not read Excel/CSV file. Please verify the format.');
      toast('Failed to parse file');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function confirmImport() {
    if (!importPreview || !importPreview.validItems.length) return;
    for (const item of importPreview.validItems) {
      await upsertInventoryItem(item);
    }
    const count = importPreview.validItems.length;
    setImportPreview(null);
    setImportError('');
    setShowImportPanel(false);
    toast(`Imported ${count} inventory item${count === 1 ? '' : 's'}`);
  }

  function onPickFromCatalogue(hit: SearchHit, typed: string, qty: number) {
    const chosenCat = (hit.suffix ? hit.row[0] + hit.suffix : typed || hit.row[0]).toUpperCase().replace(/\s+/g, '');
    setCat(chosenCat);
    setName(hit.row[1]);
    setBrand(hit.list.brand);
    setStockQty(String(qty));
    setUnitPrice(String(Math.round(hit.row[2] * (1 - hit.list.defaultDiscount / 100))));
    toast(`Loaded ${chosenCat} from price list`);
  }

  async function addItem(e: React.FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    const first = Object.values(errors)[0];
    if (first) {
      requestAnimationFrame(() => focusFirstError(formRef.current));
      return toast(first);
    }
    const now = new Date().toISOString();
    const qty = validateQuantity(stockQty, 'Opening Stock Qty', { allowZero: true }).value;
    const reorder = validateQuantity(reorderLevel, 'Reorder Level', { allowZero: true }).value;
    const price = validateAmount(unitPrice, 'Unit Cost', { required: false, allowZero: true }).value;
    const item: InventoryItem = {
      id: uid(),
      cat: cat.trim().toUpperCase(),
      name: name.trim(),
      brand: brand.trim() || 'General',
      unit: unit.trim() || 'Nos',
      stockQty: 0,
      reservedQty: 0,
      reorderLevel: reorder,
      unitPrice: price,
      updatedAt: now,
    };
    await upsertInventoryItem({ ...item, stockQty: qty });
    setCat('');
    setName('');
    setBrand('');
    setStockQty('0');
    setUnitPrice('0');
    setTouched({});
    setSubmitted(false);
    setShowAddForm(false);
    toast(`Added ${item.cat} to inventory`);
  }

  async function changeStock(item: InventoryItem, sign: 1 | -1) {
    const rawStr = adjustQtyById[item.id] ?? '1';
    const qtyRes = validateQuantity(rawStr || '1', 'Adjustment quantity', { allowZero: false });
    if (!qtyRes.ok) return toast(qtyRes.error!);
    const qty = qtyRes.value;
    await adjustInventory(
      item.id,
      sign * qty,
      sign > 0 ? 'Inward' : 'Adjustment',
      'MANUAL',
      sign > 0 ? 'Stock inward / purchase' : 'Manual stock adjustment',
    );
    setAdjustQtyById((m) => ({ ...m, [item.id]: '' }));
    toast(`${item.cat}: stock ${sign > 0 ? '+' : '-'}${qty}`);
  }

  return (
    <div className="pd-dashboard inv-page">
      {/* Header */}
      <div className="pd-head">
        <div>
          <h1>{tr('inv.title', 'Inventory & Stock Ledger')}</h1>
          <p className="muted">{tr('inv.subtitle', 'What is in stock, what to reorder and where it moved.')}</p>
        </div>
        <div className="actions" style={{ marginTop: 0 }}>
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              setShowAddForm((v) => !v);
              setShowImportPanel(false);
            }}
          >
            {showAddForm ? 'Close form' : tr('inv.addItem', '+ Add item')}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setShowImportPanel((v) => !v);
              setShowAddForm(false);
            }}
          >
            {showImportPanel ? 'Close import' : tr('inv.importExcel', 'Import Excel')}
          </button>
        </div>
      </div>

      {/* Collapsible Import Excel Panel */}
      {showImportPanel && (
        <section className="pd-card inv-drawer">
          <div className="pd-card-head">
            <h2>Import Inventory (Excel / CSV)</h2>
            <button type="button" className="btn small" onClick={() => setShowImportPanel(false)}>Close</button>
          </div>
          <p className="muted small" style={{ margin: '0 0 10px' }}>
            Required columns: <strong>Cat No.</strong>, <strong>Name</strong>, <strong>Stock Qty</strong>. Optional: Brand, Unit, Reorder Level, Unit Cost.
          </p>
          <div className="actions" style={{ marginTop: 0 }}>
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              aria-label="Import inventory Excel or CSV file"
              style={{ maxWidth: 320, minHeight: 40, padding: '6px 10px' }}
              onChange={(e) => void onPickImportFile(e.target.files?.[0])}
            />
            <button type="button" className="btn small" onClick={downloadInventoryTemplateCsv}>
              Download Template
            </button>
          </div>
          {importError && <div className="hint err">{importError}</div>}
          {importPreview && (
            <div className="inv-import-preview">
              <div className="small strong">
                Preview: {importPreview.validItems.length} valid row{importPreview.validItems.length === 1 ? '' : 's'}
                {importPreview.issues.length > 0 && ` · ${importPreview.issues.length} issue${importPreview.issues.length === 1 ? '' : 's'} skipped`}
              </div>
              {importPreview.issues.length > 0 && (
                <ul className="small" style={{ color: 'var(--red)', margin: '8px 0', paddingLeft: 18 }}>
                  {importPreview.issues.slice(0, 10).map((iss, idx) => (
                    <li key={`${iss.rowNo}-${idx}`}>Row {iss.rowNo} ({iss.cat}): {iss.error}</li>
                  ))}
                  {importPreview.issues.length > 10 && <li>…and {importPreview.issues.length - 10} more</li>}
                </ul>
              )}
              <div className="actions" style={{ marginTop: 10 }}>
                <button
                  type="button"
                  className="btn primary small"
                  disabled={importPreview.validItems.length === 0}
                  onClick={() => void confirmImport()}
                >
                  Import {importPreview.validItems.length} Valid Item{importPreview.validItems.length === 1 ? '' : 's'}
                </button>
                <button type="button" className="btn small" onClick={() => setImportPreview(null)}>Cancel</button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Collapsible Add Item Form */}
      {showAddForm && (
        <section className="pd-card inv-drawer">
          <div className="pd-card-head">
            <h2>Add Stock Item</h2>
            <button type="button" className="btn small" onClick={() => setShowAddForm(false)}>Close</button>
          </div>
          <div style={{ marginBottom: 14 }}>
            <div className="small muted" style={{ marginBottom: 6 }}>Quick-fill from built-in price lists (optional):</div>
            <CatSearch onAdd={onPickFromCatalogue} />
          </div>
          <form ref={formRef} onSubmit={addItem} noValidate>
            <div className="two-col">
              <div className={`field${showErr('cat') ? ' has-error' : ''}`}>
                <label>Cat No. / SKU <span className="req">*</span></label>
                <input value={cat} aria-invalid={Boolean(showErr('cat'))} onChange={(e) => setCat(e.target.value.toUpperCase())} onBlur={() => touch('cat')} placeholder="e.g. DN1-100D" />
                <FieldError error={showErr('cat')} />
              </div>
              <div className={`field${showErr('name') ? ' has-error' : ''}`}>
                <label>Item Name / Description <span className="req">*</span></label>
                <input value={name} aria-invalid={Boolean(showErr('name'))} onChange={(e) => setName(e.target.value)} onBlur={() => touch('name')} placeholder="MCCB 100A 4P 36kA" />
                <FieldError error={showErr('name')} />
              </div>
              <div className={`field${showErr('brand') ? ' has-error' : ''}`}>
                <label>Brand</label>
                <input value={brand} aria-invalid={Boolean(showErr('brand'))} onChange={(e) => setBrand(e.target.value)} onBlur={() => touch('brand')} placeholder="L&T / ABB / Siemens" />
                <FieldError error={showErr('brand')} />
              </div>
              <div className={`field${showErr('unit') ? ' has-error' : ''}`}>
                <label>Unit</label>
                <input value={unit} aria-invalid={Boolean(showErr('unit'))} onChange={(e) => setUnit(e.target.value)} onBlur={() => touch('unit')} placeholder="Nos / Mtr / Set" />
                <FieldError error={showErr('unit')} />
              </div>
              <div className={`field${showErr('stockQty') ? ' has-error' : ''}`}>
                <label>Opening Stock Qty</label>
                <input type="number" min={0} step={1} value={stockQty} aria-invalid={Boolean(showErr('stockQty'))} onChange={(e) => setStockQty(e.target.value)} onBlur={() => touch('stockQty')} />
                <FieldError error={showErr('stockQty')} />
              </div>
              <div className={`field${showErr('reorderLevel') ? ' has-error' : ''}`}>
                <label>Reorder Alert Level</label>
                <input type="number" min={0} step={1} value={reorderLevel} aria-invalid={Boolean(showErr('reorderLevel'))} onChange={(e) => setReorderLevel(e.target.value)} onBlur={() => touch('reorderLevel')} />
                <FieldError error={showErr('reorderLevel')} />
              </div>
              <div className={`field${showErr('unitPrice') ? ' has-error' : ''}`}>
                <label>Unit Cost (₹)</label>
                <input type="number" min={0} step="0.01" value={unitPrice} aria-invalid={Boolean(showErr('unitPrice'))} onChange={(e) => setUnitPrice(e.target.value)} onBlur={() => touch('unitPrice')} />
                <FieldError error={showErr('unitPrice')} />
              </div>
            </div>
            <div className="actions">
              <button type="submit" className="btn primary">+ Add Inventory Item</button>
              <button type="button" className="btn" onClick={() => setShowAddForm(false)}>Cancel</button>
            </div>
          </form>
        </section>
      )}

      {/* Row 1: 4 KPI Cards */}
      <div className="pd-kpi-row">
        <button type="button" className="pd-kpi pd-kpi-featured inv-kpi-btn" onClick={() => jumpToFilter('all')}>
          <div className="pd-kpi-label">{tr('inv.stockValue', 'Stock value')}</div>
          <div className="pd-kpi-value">{fmtInr(kpis.totalVal)}</div>
          <div className="pd-kpi-sub">At unit cost</div>
        </button>

        <button type="button" className="pd-kpi inv-kpi-btn" onClick={() => jumpToFilter('all')}>
          <div className="pd-kpi-label">{tr('inv.totalSkus', 'Total SKUs')}</div>
          <div className="pd-kpi-value">{inventory.length}</div>
          <div className="pd-kpi-sub">
            Across {brandValues.length} brand{brandValues.length === 1 ? '' : 's'}
          </div>
        </button>

        <button type="button" className="pd-kpi inv-kpi-btn" onClick={() => jumpToFilter('low')}>
          <div className="pd-kpi-label">{tr('inv.lowStock', 'Low stock')}</div>
          <div className="pd-kpi-value">{kpis.lowCount}</div>
          <div className="pd-kpi-sub">At or below reorder level</div>
        </button>

        <button type="button" className="pd-kpi inv-kpi-btn" onClick={() => jumpToFilter('out')}>
          <div className="pd-kpi-label">{tr('inv.outOfStock', 'Out of stock')}</div>
          <div className="pd-kpi-value">{kpis.outCount}</div>
          <div className="pd-kpi-sub">Needs purchase</div>
        </button>
      </div>

      {/* Row 2: Stock value by brand + Reorder queue */}
      <div className="inv-mid-grid">
        <section className="pd-card">
          <h2>{tr('inv.stockByBrand', 'Stock value by brand')}</h2>
          {brandValues.length === 0 ? (
            <div className="empty">Add inventory items to see valuation breakdown by brand.</div>
          ) : (
            <div className="inv-brand-bars">
              {brandValues.map((b) => (
                <div key={b.brand} className="inv-brand-row">
                  <div className="inv-brand-meta">
                    <span className="inv-brand-name">{b.brand}</span>
                    <span className="inv-brand-val">
                      {fmtInr(b.totalValue)} · {b.sharePct}%
                    </span>
                  </div>
                  <div className="inv-brand-track">
                    <div
                      className="inv-brand-fill"
                      style={{ width: `${Math.min(100, Math.max(b.totalValue > 0 ? 3 : 0, b.sharePct))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="pd-card">
          <h2>{tr('inv.reorderQueue', 'Reorder queue')}</h2>
          {reorderQueue.length === 0 ? (
            <div className="empty">All items are above their reorder levels.</div>
          ) : (
            <div className="table-wrap">
              <table className="inv-table inv-reorder-table">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className="c">Stock</th>
                    <th className="r">Reorder at</th>
                  </tr>
                </thead>
                <tbody>
                  {reorderQueue.slice(0, 6).map((item) => {
                    const out = item.stockQty <= 0;
                    const suggest = suggestReorderQty(item, dispatches, today);
                    const stockLabel =
                      item.unit && item.unit.toLowerCase() !== 'nos'
                        ? fmtQtyWithUnit(item.stockQty, item.unit)
                        : String(item.stockQty);
                    const reorderLabel =
                      item.unit && item.unit.toLowerCase() !== 'nos'
                        ? fmtQtyWithUnit(item.reorderLevel, item.unit)
                        : String(item.reorderLevel);
                    return (
                      <tr key={item.id}>
                        <td>
                          <div className="inv-cell-primary">{item.name}</div>
                          {suggest.suggestedQty > 0 && (
                            <div className="inv-cell-sub">
                              Suggest PO: +{fmtQtyWithUnit(suggest.suggestedQty, item.unit)}
                              {suggest.recentDispatched > 0 ? ` (${suggest.recentDispatched} sent / 30d)` : ''}
                            </div>
                          )}
                        </td>
                        <td className="c">
                          <span className={`inv-pill ${out ? 'out' : 'low'}`}>{stockLabel}</span>
                        </td>
                        <td className="r nowrap">{reorderLabel}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Row 3: Stock items */}
      <section className="pd-card inv-section" ref={itemsSectionRef}>
        <h2>{tr('inv.stockItems', 'Stock items')}</h2>
        <div className="inv-toolbar">
          <div className="inv-filter-pills" role="tablist" aria-label="Filter stock items">
            <button
              type="button"
              role="tab"
              aria-selected={statusFilter === 'all'}
              className={`inv-filter-pill all${statusFilter === 'all' ? ' active' : ''}`}
              onClick={() => setStatusFilter('all')}
            >
              All ({inventory.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={statusFilter === 'low'}
              className={`inv-filter-pill low${statusFilter === 'low' ? ' active' : ''}`}
              onClick={() => setStatusFilter('low')}
            >
              Low ({kpis.lowCount})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={statusFilter === 'out'}
              className={`inv-filter-pill out${statusFilter === 'out' ? ' active' : ''}`}
              onClick={() => setStatusFilter('out')}
            >
              Out ({kpis.outCount})
            </button>
          </div>
          <div className="inv-search-wrap">
            <input
              placeholder="Search Cat No., name or brand"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search inventory items"
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="empty">No inventory items match your filter.</div>
        ) : (
          <div className="table-wrap">
            <table className="inv-table">
              <thead>
                <tr>
                  <th>Cat No.</th>
                  <th>Item</th>
                  <th>Brand</th>
                  <th className="r">In stock</th>
                  <th className="r">Reorder</th>
                  <th className="r">Unit cost</th>
                  <th className="r">Value</th>
                  <th>Status</th>
                  <th className="r">Adjust</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((item) => {
                  const st = itemStatus(item);
                  const totalVal = item.stockQty * item.unitPrice;
                  return (
                    <tr key={item.id}>
                      <td className="nowrap inv-cat">{item.cat}</td>
                      <td>
                        <div className="inv-cell-primary">{item.name}</div>
                        {item.reservedQty > 0 && (
                          <div className="inv-cell-sub">
                            {item.reservedQty} reserved · {availableStock(item)} available
                          </div>
                        )}
                      </td>
                      <td className="nowrap">{item.brand}</td>
                      <td className="r nowrap">{fmtQtyWithUnit(item.stockQty, item.unit)}</td>
                      <td className="r nowrap muted">{item.reorderLevel}</td>
                      <td className="r nowrap">{fmtInr(item.unitPrice)}</td>
                      <td className="r nowrap">{fmtInr(totalVal)}</td>
                      <td className="nowrap">
                        {st === 'out' && <span className="inv-pill out">Out</span>}
                        {st === 'low' && <span className="inv-pill low">Low</span>}
                        {st === 'ok' && <span className="inv-pill ok">In stock</span>}
                      </td>
                      <td>
                        <div className="row-actions inv-adjust-actions">
                          <input
                            className="mini"
                            type="number"
                            min={1}
                            placeholder="1"
                            aria-label={`Adjust quantity for ${item.cat}`}
                            value={adjustQtyById[item.id] ?? ''}
                            onChange={(e) => setAdjustQtyById((m) => ({ ...m, [item.id]: e.target.value }))}
                          />
                          <button type="button" className="btn small" title="Stock in" onClick={() => changeStock(item, 1)}>+</button>
                          <button type="button" className="btn small" title="Stock out" onClick={() => changeStock(item, -1)}>−</button>
                          <button
                            type="button"
                            className="btn small danger"
                            onClick={() => {
                              if (window.confirm(`Remove ${item.cat} from inventory?`)) removeInventoryItem(item.id);
                            }}
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Row 4: Stock ledger */}
      <section className="pd-card inv-section">
        <div className="pd-card-head">
          <h2>{tr('inv.stockLedger', 'Stock ledger')}</h2>
          <span className="small muted">{movements.length} movement{movements.length === 1 ? '' : 's'}</span>
        </div>
        {ledgerRows.length === 0 ? (
          <div className="empty">No stock movements logged yet.</div>
        ) : (
          <div className="table-wrap">
            <table className="inv-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Cat No.</th>
                  <th>Movement</th>
                  <th>Reference</th>
                  <th className="r">In</th>
                  <th className="r">Out</th>
                  <th className="r">Balance</th>
                </tr>
              </thead>
              <tbody>
                {ledgerRows.map((row) => (
                  <tr key={row.movement.id}>
                    <td className="nowrap">{row.date}</td>
                    <td className="nowrap inv-cat">{row.movement.cat}</td>
                    <td className="nowrap">{row.label}</td>
                    <td>
                      <div>{row.refText}</div>
                      {row.subNote && <div className="inv-cell-sub">{row.subNote}</div>}
                    </td>
                    <td className="r nowrap inv-qty-in">{row.qtyIn !== null ? row.qtyIn : '—'}</td>
                    <td className="r nowrap inv-qty-out">{row.qtyOut !== null ? row.qtyOut : '—'}</td>
                    <td className="r nowrap strong">{row.balance !== null ? row.balance : '—'}</td>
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
