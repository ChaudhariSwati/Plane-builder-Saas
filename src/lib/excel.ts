import * as XLSX from 'xlsx';
import type { PriceRow, Quote } from '../types';
import { catKey, num } from './format';
import { lineTotals, quoteTotals } from './pricing';

export interface SheetPreview {
  headers: string[];
  rows: unknown[][];
  guess: { cat: number; desc: number; mrp: number };
}

/** Reads the first sheet of an Excel/CSV file and guesses which columns hold Cat No., Description and MRP. */
export async function readPriceFile(file: File): Promise<SheetPreview> {
  const wb = XLSX.read(await file.arrayBuffer());
  const ws = wb.Sheets[wb.SheetNames[0]];
  const aoa = (XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' }) as unknown[][]).filter((r) =>
    r.some((c) => String(c).trim() !== ''),
  );
  let hi = aoa.findIndex((r) => r.some((c) => /cat|material|item\s*code|desc|mrp/i.test(String(c))));
  if (hi < 0) hi = 0;
  const width = Math.max(...aoa.slice(hi, hi + 50).map((r) => r.length));
  const headers = Array.from({ length: width }, (_, i) => String(aoa[hi][i] ?? '').trim() || `Column ${i + 1}`);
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
      cat: find([/cat/i, /material/i, /code/i], 0),
      desc: find([/desc/i, /item/i, /product/i], 1),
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
  const ws = XLSX.utils.aoa_to_sheet([['Cat No.', 'Description', 'MRP'], ...rows]);
  ws['!cols'] = [{ wch: 18 }, { wch: 70 }, { wch: 12 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Price List');
  XLSX.writeFile(wb, `${name.replace(/[^\w\- ]+/g, '')}.xlsx`);
}

export function exportQuoteExcel(q: Quote) {
  const t = quoteTotals(q);
  const rows: (string | number)[][] = [
    ['Quotation', q.number, 'Date', q.date],
    ['Party', q.party.name],
    [],
    ['Sr', 'Cat No.', 'Description', 'Brand', 'Qty', 'MRP', 'Total MRP', 'Disc %', 'Net Rate', 'Amount'],
    ...q.items.map((it, i) => {
      const lt = lineTotals(it);
      return [i + 1, it.cat, it.desc, it.brand, it.qty, it.mrp, lt.mrpTotal, it.disc, lt.netRate, lt.amount];
    }),
    [],
    ['', '', '', '', '', '', '', '', 'Net amount', t.net],
    ['', '', '', '', '', '', '', '', `GST ${q.gstRate}%`, t.gst],
    ['', '', '', '', '', '', '', '', 'Grand total', t.grand],
  ];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{ wch: 5 }, { wch: 16 }, { wch: 50 }, { wch: 18 }, { wch: 6 }, { wch: 10 }, { wch: 11 }, { wch: 8 }, { wch: 11 }, { wch: 12 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Quotation');
  XLSX.writeFile(wb, `${q.number.replace(/[^\w\- ]+/g, '')}.xlsx`);
}
