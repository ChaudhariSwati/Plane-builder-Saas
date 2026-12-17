import { useMemo, useRef, useState } from 'react';
import { useApp } from '../AppContext';
import CatSearch from '../components/CatSearch';
import { FieldError } from '../components/FieldError';
import { inr, uid } from '../lib/format';
import { availableStock, isLowStock } from '../lib/operations';
import {
  focusFirstError,
  validateAmount,
  validateQuantity,
  validateText,
} from '../lib/validation';
import type { InventoryItem, SearchHit } from '../types';

export default function Inventory() {
  const { inventory, movements, upsertInventoryItem, removeInventoryItem, adjustInventory, toast } = useApp();

  const [search, setSearch] = useState('');
  const [lowOnly, setLowOnly] = useState(false);

  const [cat, setCat] = useState('');
  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [unit, setUnit] = useState('Nos');
  const [stockQty, setStockQty] = useState('0');
  const [reorderLevel, setReorderLevel] = useState('5');
  const [unitPrice, setUnitPrice] = useState('0');

  const [adjustQtyById, setAdjustQtyById] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return inventory.filter((item) => {
      if (lowOnly && !isLowStock(item)) return false;
      if (!q) return true;
      return [item.cat, item.name, item.brand].join(' ').toLowerCase().includes(q);
    });
  }, [inventory, search, lowOnly]);

  const kpis = useMemo(() => {
    const totalUnits = inventory.reduce((s, i) => s + i.stockQty, 0);
    const lowCount = inventory.filter(isLowStock).length;
    const totalVal = inventory.reduce((s, i) => s + i.stockQty * i.unitPrice, 0);
    return { totalUnits, lowCount, totalVal };
  }, [inventory]);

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
    <div>
      <div className="page-head">
        <div>
          <div className="breadcrumb">Projects &amp; Execution &gt; Inventory</div>
          <h1>Inventory &amp; Stock Ledger</h1>
          <p className="muted">Track switchgear and panel stock; Dispatch and Complaint spares deduct automatically.</p>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="kpi-card"><small>Total SKUs</small><strong>{inventory.length}</strong></div>
        <div className="kpi-card"><small>Units on Hand</small><strong>{kpis.totalUnits}</strong></div>
        <div className="kpi-card"><small>Low Stock Alerts</small><strong style={{ color: kpis.lowCount ? 'var(--red)' : 'var(--green)' }}>{kpis.lowCount}</strong></div>
        <div className="kpi-card"><small>Stock Value</small><strong>{inr(kpis.totalVal)}</strong></div>
      </div>

      <section className="card">
        <h2>Add Stock Item</h2>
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
          </div>
        </form>
      </section>

      <section className="card">
        <h2>Stock Items ({filtered.length})</h2>
        <div className="inline-form" style={{ marginBottom: 10 }}>
          <div className="field"><input placeholder="Search by Cat No., name or brand..." value={search} onChange={(e) => setSearch(e.target.value)} /></div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
            <input type="checkbox" style={{ width: 16, minHeight: 16 }} checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} />
            Low stock only
          </label>
        </div>

        {filtered.length === 0 ? (
          <div className="empty">No inventory items match your filter.</div>
        ) : (
          <div className="table-wrap">
            <table className="items">
              <thead>
                <tr>
                  <th>Cat No. / Item</th>
                  <th className="r">On Hand</th>
                  <th className="r">Reserved</th>
                  <th className="r">Available</th>
                  <th className="r">Reorder</th>
                  <th className="r">Unit Cost</th>
                  <th>Quick Stock +/-</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((item) => {
                  const low = isLowStock(item);
                  return (
                    <tr key={item.id}>
                      <td>
                        <div className="cat">{item.cat} {low && <span className="badge red">Low stock</span>}</div>
                        <div className="desc">{item.name}</div>
                        <span className="tag">{item.brand}</span>
                      </td>
                      <td className="r nowrap">{item.stockQty} {item.unit}</td>
                      <td className="r nowrap muted">{item.reservedQty} {item.unit}</td>
                      <td className="r nowrap strong">{availableStock(item)} {item.unit}</td>
                      <td className="r nowrap muted">{item.reorderLevel}</td>
                      <td className="r nowrap">{inr(item.unitPrice)}</td>
                      <td>
                        <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                          <input
                            className="mini"
                            type="number"
                            min={1}
                            placeholder="1"
                            value={adjustQtyById[item.id] ?? ''}
                            onChange={(e) => setAdjustQtyById((m) => ({ ...m, [item.id]: e.target.value }))}
                          />
                          <button className="btn small" onClick={() => changeStock(item, 1)}>+ In</button>
                          <button className="btn small" onClick={() => changeStock(item, -1)}>- Out</button>
                        </div>
                      </td>
                      <td className="row-actions">
                        <button
                          className="btn small danger"
                          onClick={() => {
                            if (window.confirm(`Remove ${item.cat} from inventory?`)) removeInventoryItem(item.id);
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

      <section className="card">
        <h2>Recent Stock Movements ({movements.length})</h2>
        {movements.length === 0 ? (
          <div className="empty">No stock movements logged yet.</div>
        ) : (
          <div className="table-wrap">
            <table className="items">
              <thead>
                <tr><th>Time</th><th>Cat No.</th><th>Type</th><th>Reference</th><th className="r">Delta</th><th>Note</th></tr>
              </thead>
              <tbody>
                {movements.slice(0, 25).map((m) => (
                  <tr key={m.id}>
                    <td className="nowrap small muted">{new Date(m.createdAt).toLocaleString('en-IN')}</td>
                    <td className="cat">{m.cat}</td>
                    <td><span className={`badge ${m.delta >= 0 ? 'green' : 'amber'}`}>{m.type}</span></td>
                    <td className="small">{m.referenceId}</td>
                    <td className={`r strong ${m.delta >= 0 ? 'green' : ''}`}>{m.delta > 0 ? `+${m.delta}` : m.delta}</td>
                    <td className="small muted">{m.note}</td>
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
