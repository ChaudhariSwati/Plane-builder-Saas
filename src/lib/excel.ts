import * as XLSX from 'xlsx';
import type { PriceRow, Quote } from '../types';
import { catKey, num } from './format';
import { lineTotals, quoteTaxBreakdown } from './pricing';

export interface SheetPreview {
  headers: string[];
  rows: unknown[][];
  guess: { cat: number; desc: number; mrp: number };
}

/** Reads the best matching sheet of an Excel/CSV file and guesses which columns hold Cat No., Description and MRP. */
export async function readPriceFile(file: File): Promise<SheetPreview> {
  const wb = XLSX.read(await file.arrayBuffer());
  const headerRe = /cat|material|item\s*code|part\s*no|order\s*code|sku|desc|mrp|list\s*price|rate/i;
  let aoa: unknown[][] = [];
  let hi = 0;

  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;
    const rows = (XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' }) as unknown[][]).filter((r) =>
      r.some((c) => String(c).trim() !== ''),
    );
    if (!rows.length) continue;
    const foundHeader = rows.findIndex((r) => r.some((c) => headerRe.test(String(c))));
    if (!aoa.length) {
      aoa = rows;
      hi = foundHeader >= 0 ? foundHeader : 0;
    }
    if (foundHeader >= 0) {
      aoa = rows;
      hi = foundHeader;
      break;
    }
  }

  if (!aoa.length) {
    return { headers: [], rows: [], guess: { cat: 0, desc: 1, mrp: 2 } };
  }

  const width = Math.max(1, ...aoa.slice(hi, hi + 50).map((r) => r.length));
  const headerRow = aoa[hi] ?? [];
  const headers = Array.from({ length: width }, (_, i) => String(headerRow[i] ?? '').trim() || `Column ${i + 1}`);
  const find = (res: RegExp[], d: number) => {
    for (const re of res) {
      const i = headers.findIndex((h) => re.test(h));
      if (i >= 0) return i;
    }
    return Math.min(d, width - 1);
  };
  return {
    headers,
    rows: aoa.slice(hi + 1),
    guess: {
      cat: find([/cat/i, /material/i, /part/i, /sku/i, /code/i], 0),
      desc: find([/desc/i, /item/i, /product/i, /name/i], 1),
      mrp: find([/mrp/i, /list\s*price/i, /price/i, /rate/i], 2),
    },
  };
}

export function toPriceRows(p: SheetPreview, cols: { cat: number; desc: number; mrp: number }): PriceRow[] {
  const out: PriceRow[] = [];
  const seen = new Set<string>();
  for (const r of p.rows) {
    const cat = catKey(r[cols.cat]);
    const mrp = num(r[cols.mrp]);
    if (!cat || mrp <= 0 || seen.has(cat)) continue;
    seen.add(cat);
    out.push([cat, String(r[cols.desc] ?? '').trim(), mrp]);
  }
  return out;
}

export function exportPriceList(name: string, rows: PriceRow[]) {
  const cleanRows = rows.map(([cat, desc, mrp]) => [cat, desc, mrp]);
  const ws = XLSX.utils.aoa_to_sheet([['Cat No.', 'Description', 'MRP'], ...cleanRows]);
  ws['!cols'] = [{ wch: 18 }, { wch: 70 }, { wch: 12 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Price List');
  XLSX.writeFile(wb, `${name.replace(/[^\w\- ]+/g, '')}.xlsx`);
}

export function buildQuoteExcelRows(q: Quote, companyGstin?: string): (string | number)[][] {
  const t = quoteTaxBreakdown(q, companyGstin);
  const metaRow: (string | number)[] = ['Quotation', q.number, 'Date', q.date];
  if (q.validUntil) metaRow.push('Valid Until', q.validUntil);
  const taxRows: (string | number)[][] =
    q.gstRate > 0
      ? t.taxType === 'igst'
        ? [['', '', '', '', '', '', '', '', '', '', `IGST ${t.igstRate}%`, t.igst]]
        : [
            ['', '', '', '', '', '', '', '', '', '', `CGST ${t.cgstRate}%`, t.cgst],
            ['', '', '', '', '', '', '', '', '', '', `SGST ${t.sgstRate}%`, t.sgst],
          ]
      : [];
  const termsLines = (q.terms ?? '').split('\n').map((s) => s.trim()).filter(Boolean);

  const itemRows: (string | number)[][] = [];
  let sr = 0;
  for (const it of q.items) {
    if (it.kind === 'section') {
      itemRows.push(['', '', it.desc || 'Section', 'SECTION', '', '', '', '', '', '', '', '']);
      continue;
    }
    sr += 1;
    const lt = lineTotals(it);
    itemRows.push([
      sr,
      it.custom ? 'Custom' : it.cat,
      it.desc,
      it.brand,
      it.hsn || '',
      it.unit || 'Nos',
      it.qty,
      it.mrp,
      lt.mrpTotal,
      it.disc,
      lt.netRate,
      lt.amount,
    ]);
  }

  return [
    metaRow,
    ['Party', q.party.name, ...(q.party.gstin ? ['GSTIN', q.party.gstin] : [])],
    [],
    ['Sr', 'Cat No.', 'Description', 'Brand / Type', 'HSN', 'Unit', 'Qty', 'Rate', 'Total MRP', 'Disc %', 'Net Rate', 'Amount'],
    ...itemRows,
    [],
    ['', '', '', '', '', '', '', '', '', '', 'Net amount', t.net],
    ...taxRows,
    ['', '', '', '', '', '', '', '', '', '', 'Grand total', t.grand],
    ...(q.notes ? [[], ['Notes', q.notes]] : []),
    ...(termsLines.length ? [[], ['Terms & Conditions'], ...termsLines.map((line, i) => [`${i + 1}. ${line}`])] : []),
  ];
}

export function exportQuoteExcel(q: Quote, companyGstin?: string) {
  const rows = buildQuoteExcelRows(q, companyGstin);
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    { wch: 5 },
    { wch: 16 },
    { wch: 50 },
    { wch: 16 },
    { wch: 10 },
    { wch: 8 },
    { wch: 7 },
    { wch: 10 },
    { wch: 11 },
    { wch: 8 },
    { wch: 11 },
    { wch: 12 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Quotation');
  XLSX.writeFile(wb, `${q.number.replace(/[^\w\- ]+/g, '')}.xlsx`);
}
