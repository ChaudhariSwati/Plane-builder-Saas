import { useMemo, useState } from 'react';
import { useApp } from '../AppContext';
import CatSearch from '../components/CatSearch';
import { inr, num, uid } from '../lib/format';
import { availableStock, isLowStock } from '../lib/operations';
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
    if (!cat.trim() || !name.trim()) return toast('Cat No. and item name are required');
    const now = new Date().toISOString();
    const qty = Math.max(0, num(stockQty));
    const item: InventoryItem = {
      id: uid(),
      cat: cat.trim().toUpperCase(),
      name: name.trim(),
      brand: brand.trim() || 'General',
      unit: unit.trim() || 'Nos',
      stockQty: 0,
      reservedQty: 0,
      reorderLevel: Math.max(0, num(reorderLevel)),
      unitPrice: Math.max(0, num(unitPrice)),
      updatedAt: now,
    };
    await upsertInventoryItem({ ...item, stockQty: qty });
    setCat('');
    setName('');
    setBrand('');
    setStockQty('0');
    setUnitPrice('0');
    toast(`Added ${item.cat} to inventory`);
  }

  async function changeStock(item: InventoryItem, sign: 1 | -1) {
    const raw = num(adjustQtyById[item.id] ?? 1);
    const qty = raw > 0 ? raw : 1;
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
        <form onSubmit={addItem}>
          <div className="two-col">
            <div className="field"><label>Cat No. / SKU <span className="req">*</span></label><input value={cat} onChange={(e) => setCat(e.target.value.toUpperCase())} placeholder="e.g. DN1-100D" /></div>
            <div className="field"><label>Item Name / Description <span className="req">*</span></label><input value={name} onChange={(e) => setName(e.target.value)} placeholder="MCCB 100A 4P 36kA" /></div>
            <div className="field"><label>Brand</label><input value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="L&T / ABB / Siemens" /></div>
            <div className="field"><label>Unit</label><input value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="Nos / Mtr / Set" /></div>
            <div className="field"><label>Opening Stock Qty</label><input type="number" min={0} value={stockQty} onChange={(e) => setStockQty(e.target.value)} /></div>
            <div className="field"><label>Reorder Alert Level</label><input type="number" min={0} value={reorderLevel} onChange={(e) => setReorderLevel(e.target.value)} /></div>
            <div className="field"><label>Unit Cost (₹)</label><input type="number" min={0} step="0.01" value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} /></div>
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
