import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { buildQuotePdf } from '../src/lib/pdf.ts';
import { readPriceFile, toPriceRows } from '../src/lib/excel.ts';

const sampleQuote = {
  id: 'q1',
  number: 'Q-0001',
  date: '2026-12-14',
  party: { name: 'Sharma Electricals', mobile: '9876543210', address: 'Lucknow', gstin: '09ABCDE1234F1Z5' },
  items: [
    { id: 'i1', cat: 'DN1-100D', desc: 'MCCB 100A 4P 36kA', brand: 'L&T', listId: 'lt', mrp: 12000, qty: 2, disc: 50 },
  ],
  gstRate: 18,
  notes: 'Delivery within 5 days',
  createdAt: '2026-12-14T00:00:00Z',
  updatedAt: '2026-12-14T00:00:00Z',
};

const sampleCompany = {
  name: 'Panel Builder Pvt Ltd',
  address: 'Lucknow, UP',
  phone: '9999988888',
  email: 'sales@panel.in',
  gstin: '09XYZAB1234C1Z1',
  logo: '',
  terms: 'GST extra as applicable.',
  bankDetails: 'HDFC Bank',
  quotePrefix: 'Q-',
  nextQuoteNo: 2,
  defaultGst: 18,
};

test('buildQuotePdf generates valid PDF bytes with jspdf v4 and jspdf-autotable v5', () => {
  const doc = buildQuotePdf(sampleQuote, sampleCompany);
  assert.ok(doc.getNumberOfPages() >= 1);
  const bytes = new Uint8Array(doc.output('arraybuffer'));
  assert.ok(bytes.byteLength > 1000);
  const header = String.fromCharCode(...bytes.slice(0, 5));
  assert.equal(header, '%PDF-');
});

test('xlsx 0.20.3 reads price list workbook and maps Cat No., Description, and MRP', async () => {
  const ws = XLSX.utils.aoa_to_sheet([
    ['Cat No.', 'Description', 'MRP'],
    ['CS97009', '4 Pole Power Contactor 18A', 2220],
    ['DN1-100D', 'MCCB 100A 4P', 12000],
  ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });

  const preview = await readPriceFile({ arrayBuffer: async () => buf });
  assert.deepEqual(preview.guess, { cat: 0, desc: 1, mrp: 2 });
  const rows = toPriceRows(preview, preview.guess);
  assert.deepEqual(rows, [
    ['CS97009', '4 Pole Power Contactor 18A', 2220],
    ['DN1-100D', 'MCCB 100A 4P', 12000],
  ]);

  // Multi-sheet workbook where sheet 1 is a cover note and sheet 2 holds the price table
  const cover = XLSX.utils.aoa_to_sheet([['Index'], ['Welcome']]);
  const multi = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(multi, cover, 'Cover');
  XLSX.utils.book_append_sheet(multi, ws, 'Items');
  const multiBuf = XLSX.write(multi, { type: 'array', bookType: 'xlsx' });
  const multiPreview = await readPriceFile({ arrayBuffer: async () => multiBuf });
  assert.equal(toPriceRows(multiPreview, multiPreview.guess).length, 2);

  // Empty sheet does not crash
  const emptyWb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(emptyWb, XLSX.utils.aoa_to_sheet([]), 'Empty');
  const emptyBuf = XLSX.write(emptyWb, { type: 'array', bookType: 'xlsx' });
  const emptyPreview = await readPriceFile({ arrayBuffer: async () => emptyBuf });
  assert.deepEqual(emptyPreview.headers, []);
});
