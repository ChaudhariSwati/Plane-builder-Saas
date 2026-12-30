import { useMemo, useRef, useState } from 'react';
import { useApp } from '../AppContext';
import { FieldError } from '../components/FieldError';
import type { SheetPreview } from '../lib/excel';
import { inr, num, showDate, todayISO, uid } from '../lib/format';
import {
  focusFirstError,
  validateDate,
  validatePercent,
  validateRequiredColumns,
  validateText,
  validateUploadFile,
} from '../lib/validation';

const SPREADSHEET_EXTS = ['.xlsx', '.xls', '.csv'];
const MAX_SHEET_BYTES = 15 * 1024 * 1024;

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
  const [fileErr, setFileErr] = useState<string | undefined>();
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const newCardRef = useRef<HTMLDivElement>(null);

  // Per-list import state
  const [importingId, setImportingId] = useState<string | null>(null);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importPreview, setImportPreview] = useState<SheetPreview | null>(null);
  const [importCols, setImportCols] = useState({ cat: 0, desc: 1, mrp: 2 });
  const [importBusy, setImportBusy] = useState(false);
  const [importFileErr, setImportFileErr] = useState<string | undefined>();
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
    const fRes = validateUploadFile(f, {
      allowedExtensions: SPREADSHEET_EXTS,
      maxBytes: MAX_SHEET_BYTES,
      label: 'Price list file',
    });
    if (!fRes.ok) {
      setFileErr(fRes.error);
      return toast(fRes.error!);
    }
    setFileErr(undefined);
    setBusy(true);
    try {
      const mod = await loadExcel();
      const p = await mod.readPriceFile(f);
      const colErr = validateRequiredColumns(
        p.headers,
        [p.guess.cat, p.guess.desc, p.guess.mrp],
        ['Cat No.', 'Description', 'MRP'],
      );
      if (!p.headers.length || colErr) {
        const msg = colErr || 'No rows found in that file.';
        setFileErr(msg);
        return toast(msg);
      }
      setFile(f);
      setPreview(p);
      setCols(p.guess);
      setName(f.name.replace(/\.[^.]+$/, ''));
      setTouched({});
      setSubmitted(false);
    } catch {
      setFileErr('Could not read that file. Use .xlsx, .xls or .csv');
      toast('Could not read that file. Use .xlsx, .xls or .csv');
    } finally {
      setBusy(false);
    }
  }

  const rows = preview && excelMod ? excelMod.toPriceRows(preview, cols) : [];
  const newErrors = useMemo(() => {
    const errs: Record<string, string> = {};
    const brandRes = validateText(brand, 'Brand', { required: true, maxLength: 80 });
    if (!brandRes.ok) errs.brand = brandRes.error!;
    const nameRes = validateText(name, 'List name', { required: true, maxLength: 120 });
    if (!nameRes.ok) errs.name = nameRes.error!;
    const dateRes = validateDate(date, 'Effective date', { required: true });
    if (!dateRes.ok) errs.date = dateRes.error!;
    const discRes = validatePercent(disc, 'Default discount', { required: true });
    if (!discRes.ok) errs.disc = discRes.error!;
    if (preview) {
      const colErr = validateRequiredColumns(
        preview.headers,
        [cols.cat, cols.desc, cols.mrp],
        ['Cat No.', 'Description', 'MRP'],
      );
      if (colErr) errs.cols = colErr;
    }
    return errs;
  }, [brand, name, date, disc, preview, cols]);

  const showNewErr = (k: string) => (submitted || touched[k] ? newErrors[k] : undefined);
  const touchNew = (k: string) => setTouched((prev) => ({ ...prev, [k]: true }));

  async function save() {
    setSubmitted(true);
    const first = Object.values(newErrors)[0];
    if (first) {
      requestAnimationFrame(() => focusFirstError(newCardRef.current));
      return toast(first);
    }
    if (!rows.length) return toast('No valid rows found. Check the selected columns.');
    const old = lists.find((l) => l.id === replaceId);
    await addList(
      {
        id: old?.id ?? uid(),
        brand: brand.trim(),
        name: name.trim() || 'Price list',
        effectiveDate: date,
        itemCount: rows.length,
        defaultDiscount: validatePercent(disc, 'Default discount').value,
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
    setTouched({});
    setSubmitted(false);
  }

  function startRowImport(listId: string) {
    setImportingId(listId);
    setImportPreview(null);
    setImportFile(null);
    setImportFileErr(undefined);
    window.requestAnimationFrame(() => {
      importCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
    importInputRef.current?.click();
  }

  async function pickImport(f: File | undefined) {
    if (!f) return;
    const fRes = validateUploadFile(f, {
      allowedExtensions: SPREADSHEET_EXTS,
      maxBytes: MAX_SHEET_BYTES,
      label: 'Import file',
    });
    if (!fRes.ok) {
      setImportFileErr(fRes.error);
      return toast(fRes.error!);
    }
    setImportFileErr(undefined);
    setImportBusy(true);
    try {
      const mod = await loadExcel();
      const p = await mod.readPriceFile(f);
      const colErr = validateRequiredColumns(
        p.headers,
        [p.guess.cat, p.guess.desc, p.guess.mrp],
        ['Cat No.', 'Description', 'MRP'],
      );
      if (!p.headers.length || colErr) {
        const msg = colErr || 'No rows found in that file.';
        setImportFileErr(msg);
        return toast(msg);
      }
      setImportFile(f);
      setImportPreview(p);
      setImportCols(p.guess);
    } catch {
      setImportFileErr('Could not read that file. Use .xlsx, .xls or .csv');
      toast('Could not read that file. Use .xlsx, .xls or .csv');
    } finally {
      setImportBusy(false);
    }
  }

  const importRows = importPreview && excelMod ? excelMod.toPriceRows(importPreview, importCols) : [];
  const importColErr = importPreview
    ? validateRequiredColumns(
        importPreview.headers,
        [importCols.cat, importCols.desc, importCols.mrp],
        ['Cat No.', 'Description', 'MRP'],
      )
    : null;

  async function saveImport() {
    if (!importingId) return;
    if (importColErr) return toast(importColErr);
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
    setImportFileErr(undefined);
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
            <span>.xlsx, .xls or .csv (max 15 MB)</span>
          </label>
          <FieldError error={importFileErr ?? importColErr ?? undefined} />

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
                  <td className="r">
                    <input
                      className="mini"
                      type="number"
                      min={0}
                      max={100}
                      step="0.01"
                      value={l.defaultDiscount}
                      aria-invalid={!validatePercent(l.defaultDiscount, 'Discount', { required: true }).ok}
                      onChange={(e) => updateList(l.id, { defaultDiscount: num(e.target.value) })}
                      aria-label={`Default discount ${l.brand}`}
                    />
                  </td>
                  <td><label className="switch"><input type="checkbox" checked={l.enabled} onChange={(e) => updateList(l.id, { enabled: e.target.checked })} /><span /></label></td>
                  <td><div className="row-actions">
                    <button className="btn small" onClick={async () => {
                      const listRows = getListRows(l.id);
                      const dCheck = validatePercent(l.defaultDiscount, 'Default discount', { required: true });
                      if (!dCheck.ok) return toast(dCheck.error!);
                      if (!listRows.length) return toast(`Cannot export empty price list for ${l.brand}`);
                      const mod = await loadExcel();
                      mod.exportPriceList(`${l.brand} ${l.name}`, listRows);
                    }}>Excel</button>
                    <button className="btn small" onClick={() => startRowImport(l.id)}>Import</button>
                    <button className="btn small danger" onClick={() => {
                      if (window.confirm(`Remove ${l.brand} – ${l.name} from this computer? Built-in lists come back on the next reload.`)) removeList(l.id);
                    }}>Remove</button>
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card" ref={newCardRef}>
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
          <span>.xlsx, .xls or .csv (max 15 MB)</span>
        </label>
        <FieldError error={fileErr} />

        {preview && (
          <>
            <div className="grid">
              <div className={`field${showNewErr('brand') ? ' has-error' : ''}`}>
                <label>Brand *</label>
                <input value={brand} aria-invalid={Boolean(showNewErr('brand'))} onChange={(e) => setBrand(e.target.value)} onBlur={() => touchNew('brand')} placeholder="e.g. Havells, Polycab, HPL" />
                <FieldError error={showNewErr('brand')} />
              </div>
              <div className={`field${showNewErr('name') ? ' has-error' : ''}`}>
                <label>List name</label>
                <input value={name} aria-invalid={Boolean(showNewErr('name'))} onChange={(e) => setName(e.target.value)} onBlur={() => touchNew('name')} />
                <FieldError error={showNewErr('name')} />
              </div>
              <div className={`field${showNewErr('date') ? ' has-error' : ''}`}>
                <label>Effective date</label>
                <input type="date" value={date} aria-invalid={Boolean(showNewErr('date'))} onChange={(e) => setDate(e.target.value)} onBlur={() => touchNew('date')} />
                <FieldError error={showNewErr('date')} />
              </div>
              <div className={`field${showNewErr('disc') ? ' has-error' : ''}`}>
                <label>Default discount %</label>
                <input type="number" min={0} max={100} step="0.01" value={disc} aria-invalid={Boolean(showNewErr('disc'))} onChange={(e) => setDisc(e.target.value)} onBlur={() => touchNew('disc')} />
                <FieldError error={showNewErr('disc')} />
              </div>
              <div className="field"><label>Replace an existing list?</label>
                <select value={replaceId} onChange={(e) => setReplaceId(e.target.value)}>
                  <option value="">No, add as new</option>
                  {lists.map((l) => <option key={l.id} value={l.id}>{l.brand} – {l.name}</option>)}
                </select></div>
            </div>
            <FieldError error={showNewErr('cols')} />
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
