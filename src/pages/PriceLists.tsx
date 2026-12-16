import { useRef, useState } from 'react';
import { useApp } from '../AppContext';
import type { SheetPreview } from '../lib/excel';
import { inr, num, showDate, todayISO, uid } from '../lib/format';

export default function PriceLists() {
  const { lists, addList, updateList, removeList, getListRows, toast } = useApp();
  const [excelMod, setExcelMod] = useState<typeof import('../lib/excel') | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<SheetPreview | null>(null);
  const [cols, setCols] = useState({ cat: 0, desc: 1, mrp: 2 });
  const [brand, setBrand] = useState('');
  const [name, setName] = useState('');
  const [date, setDate] = useState(todayISO());
  const [disc, setDisc] = useState('0');
  const [replaceId, setReplaceId] = useState('');
  const [busy, setBusy] = useState(false);

  // Per-list import state
  const [importingId, setImportingId] = useState<string | null>(null);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importPreview, setImportPreview] = useState<SheetPreview | null>(null);
  const [importCols, setImportCols] = useState({ cat: 0, desc: 1, mrp: 2 });
  const [importBusy, setImportBusy] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);
  const importCardRef = useRef<HTMLDivElement>(null);

  const loadExcel = async () => {
    if (excelMod) return excelMod;
    const mod = await import('../lib/excel');
    setExcelMod(mod);
    return mod;
  };

  async function pick(f: File | undefined) {
    if (!f) return;
    setBusy(true);
    try {
      const mod = await loadExcel();
      const p = await mod.readPriceFile(f);
      if (!p.headers.length) return toast('No rows found in that file.');
      setFile(f);
      setPreview(p);
      setCols(p.guess);
      setName(f.name.replace(/\.[^.]+$/, ''));
    } catch {
      toast('Could not read that file. Use .xlsx, .xls or .csv');
    } finally {
      setBusy(false);
    }
  }

  const rows = preview && excelMod ? excelMod.toPriceRows(preview, cols) : [];

  async function save() {
    if (!brand.trim()) return toast('Enter the brand name');
    if (!rows.length) return toast('No valid rows found. Check the selected columns.');
    const old = lists.find((l) => l.id === replaceId);
    await addList(
      {
        id: old?.id ?? uid(),
        brand: brand.trim(),
        name: name.trim() || 'Price list',
        effectiveDate: date,
        itemCount: rows.length,
        defaultDiscount: num(disc),
        enabled: true,
        source: 'import',
        importedAt: new Date().toISOString(),
      },
      rows,
    );
    toast(`${rows.length.toLocaleString('en-IN')} items saved for ${brand}`);
    setPreview(null);
    setFile(null);
    setBrand('');
    setReplaceId('');
  }

  function startRowImport(listId: string) {
    setImportingId(listId);
    setImportPreview(null);
    setImportFile(null);
    window.requestAnimationFrame(() => {
      importCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
    importInputRef.current?.click();
  }

  async function pickImport(f: File | undefined) {
    if (!f) return;
    setImportBusy(true);
    try {
      const mod = await loadExcel();
      const p = await mod.readPriceFile(f);
      if (!p.headers.length) return toast('No rows found in that file.');
      setImportFile(f);
      setImportPreview(p);
      setImportCols(p.guess);
    } catch {
      toast('Could not read that file. Use .xlsx, .xls or .csv');
    } finally {
      setImportBusy(false);
    }
  }

  const importRows = importPreview && excelMod ? excelMod.toPriceRows(importPreview, importCols) : [];

  async function saveImport() {
    if (!importingId) return;
    if (!importRows.length) return toast('No valid rows found. Check the selected columns.');
    const l = lists.find((x) => x.id === importingId);
    if (!l) return;
    await addList(
      {
        ...l,
        itemCount: importRows.length,
        importedAt: new Date().toISOString(),
        source: 'import',
      },
      importRows,
    );
    toast(`${importRows.length.toLocaleString('en-IN')} items imported into ${l.brand}`);
    setImportingId(null);
    setImportPreview(null);
    setImportFile(null);
  }

  const sample = preview?.rows.slice(0, 5) ?? [];
  const importingList = importingId ? lists.find((l) => l.id === importingId) : undefined;

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Price Lists</h1>
          <p className="muted">Add a price list for every brand you sell. Quotes search all active lists together.</p>
        </div>
      </div>

      <input
        ref={importInputRef}
        hidden
        type="file"
        accept=".xlsx,.xls,.csv"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          e.target.value = '';
          void pickImport(picked);
        }}
      />

      {importingList && (
        <div className="card" ref={importCardRef}>
          <div className="page-head" style={{ marginBottom: 8 }}>
            <div>
              <h2 style={{ margin: 0 }}>Import into {importingList.brand}</h2>
              <p className="muted small">Upload an Excel/CSV file to replace the rows in {importingList.name}. Cat No., Description and MRP columns are matched automatically.</p>
            </div>
            <button className="btn small ghost" onClick={() => { setImportingId(null); setImportPreview(null); setImportFile(null); }}>Cancel</button>
          </div>
          <label className="drop">
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={(e) => {
                const picked = e.target.files?.[0];
                e.target.value = '';
                void pickImport(picked);
              }}
            />
            <strong>{importBusy ? 'Reading…' : importFile ? importFile.name : 'Choose Excel file'}</strong>
            <span>.xlsx, .xls or .csv</span>
          </label>

          {importPreview && (
            <>
              <div className="grid">
                {(['cat', 'desc', 'mrp'] as const).map((k) => (
                  <div className="field" key={k}>
                    <label>{k === 'cat' ? 'Cat No. column' : k === 'desc' ? 'Description column' : 'MRP column'}</label>
                    <select value={importCols[k]} onChange={(e) => setImportCols({ ...importCols, [k]: Number(e.target.value) })}>
                      {importPreview.headers.map((h, i) => <option key={i} value={i}>{String.fromCharCode(65 + (i % 26))}: {h}</option>)}
                    </select>
                  </div>
                ))}
              </div>
              <p className="small"><strong>{importRows.length.toLocaleString('en-IN')}</strong> valid items found (rows without a Cat No. or MRP are skipped). Preview:</p>
              <div className="table-wrap">
                <table className="items">
                  <thead><tr><th>Cat No.</th><th>Description</th><th className="r">MRP</th></tr></thead>
                  <tbody>
                    {importPreview.rows.slice(0, 5).map((r, i) => (
                      <tr key={i}><td className="cat">{String(r[importCols.cat] ?? '')}</td><td>{String(r[importCols.desc] ?? '')}</td><td className="r">{inr(num(r[importCols.mrp]))}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="actions">
                <button className="btn primary" onClick={saveImport}>Import into price list</button>
                <button className="btn ghost" onClick={() => { setImportingId(null); setImportPreview(null); setImportFile(null); }}>Cancel</button>
              </div>
            </>
          )}
        </div>
      )}

      <div className="card">
        <div className="table-wrap">
          <table className="items">
            <thead>
              <tr><th>Brand</th><th>List</th><th>Effective</th><th className="r">Items</th><th className="r">Default disc %</th><th>Active</th><th></th></tr>
            </thead>
            <tbody>
              {lists.map((l) => (
                <tr key={l.id}>
                  <td className="strong">{l.brand}</td>
                  <td>{l.name}<div className="desc">{l.source === 'builtin' ? 'Built in' : 'Imported from Excel'}</div></td>
                  <td className="nowrap">{showDate(l.effectiveDate)}</td>
                  <td className="r">{l.itemCount.toLocaleString('en-IN')}</td>
                  <td className="r"><input className="mini" type="number" step="0.01" value={l.defaultDiscount}
                    onChange={(e) => updateList(l.id, { defaultDiscount: num(e.target.value) })} aria-label={`Default discount ${l.brand}`} /></td>
                  <td><label className="switch"><input type="checkbox" checked={l.enabled} onChange={(e) => updateList(l.id, { enabled: e.target.checked })} /><span /></label></td>
                  <td className="row-actions">
                    <button className="btn small" onClick={async () => {
                      const mod = await loadExcel();
                      mod.exportPriceList(`${l.brand} ${l.name}`, getListRows(l.id));
                    }}>Excel</button>
                    <button className="btn small" onClick={() => startRowImport(l.id)}>Import</button>
                    <button className="btn small danger" onClick={() => {
                      if (window.confirm(`Remove ${l.brand} – ${l.name} from this computer? Built-in lists come back on the next reload.`)) removeList(l.id);
                    }}>Remove</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <h2>Add a brand price list</h2>
        <p className="muted small">Upload the company's Excel/CSV price list. It needs three columns: Cat No., Description and MRP. You will confirm the columns before saving.</p>
        <label className="drop">
          <input
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={(e) => {
              const picked = e.target.files?.[0];
              e.target.value = '';
              void pick(picked);
            }}
          />
          <strong>{busy ? 'Reading…' : file ? file.name : 'Choose Excel file'}</strong>
          <span>.xlsx, .xls or .csv</span>
        </label>

        {preview && (
          <>
            <div className="grid">
              <div className="field"><label>Brand *</label><input value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="e.g. Havells, Polycab, HPL" /></div>
              <div className="field"><label>List name</label><input value={name} onChange={(e) => setName(e.target.value)} /></div>
              <div className="field"><label>Effective date</label><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
              <div className="field"><label>Default discount %</label><input type="number" step="0.01" value={disc} onChange={(e) => setDisc(e.target.value)} /></div>
              <div className="field"><label>Replace an existing list?</label>
                <select value={replaceId} onChange={(e) => setReplaceId(e.target.value)}>
                  <option value="">No, add as new</option>
                  {lists.map((l) => <option key={l.id} value={l.id}>{l.brand} – {l.name}</option>)}
                </select></div>
            </div>
            <div className="grid">
              {(['cat', 'desc', 'mrp'] as const).map((k) => (
                <div className="field" key={k}>
                  <label>{k === 'cat' ? 'Cat No. column' : k === 'desc' ? 'Description column' : 'MRP column'}</label>
                  <select value={cols[k]} onChange={(e) => setCols({ ...cols, [k]: Number(e.target.value) })}>
                    {preview.headers.map((h, i) => <option key={i} value={i}>{String.fromCharCode(65 + (i % 26))}: {h}</option>)}
                  </select>
                </div>
              ))}
            </div>
            <p className="small"><strong>{rows.length.toLocaleString('en-IN')}</strong> valid items found (rows without a Cat No. or MRP are skipped). Preview:</p>
            <div className="table-wrap">
              <table className="items">
                <thead><tr><th>Cat No.</th><th>Description</th><th className="r">MRP</th></tr></thead>
                <tbody>
                  {sample.map((r, i) => (
                    <tr key={i}><td className="cat">{String(r[cols.cat] ?? '')}</td><td>{String(r[cols.desc] ?? '')}</td><td className="r">{inr(num(r[cols.mrp]))}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="actions">
              <button className="btn primary" onClick={save}>Save price list</button>
              <button className="btn ghost" onClick={() => { setPreview(null); setFile(null); }}>Cancel</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
