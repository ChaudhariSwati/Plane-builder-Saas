import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { buildDispatchChallanPdf, buildPaymentReceiptPdf, buildQuotePdf } from '../src/lib/pdf.ts';
import { buildQuoteExcelRows, readInventoryImportFile, readPriceFile, toPriceRows } from '../src/lib/excel.ts';
import { quoteTotals } from '../src/lib/pricing.ts';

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

test('custom line items, HSN, IGST/CGST split, validUntil, and per-quote terms export cleanly to Excel and PDF', () => {
  const richQuote = {
    ...sampleQuote,
    validUntil: '2026-12-29',
    party: { ...sampleQuote.party, gstin: '27ABCDE1234F1Z5' }, // different state from company 09 -> IGST
    items: [
      ...sampleQuote.items.map((it) => ({ ...it, unit: 'Nos', hsn: '8536' })),
      { id: 'c1', cat: 'CUSTOM', desc: '400A PCC Panel Enclosure', brand: 'Custom', listId: '', mrp: 25000, qty: 1, disc: 10, unit: 'Set', hsn: '8537', custom: true },
    ],
    terms: 'Delivery ex-works.\n100% advance before dispatch.',
  };

  const doc = buildQuotePdf(richQuote, sampleCompany);
  assert.ok(doc.getNumberOfPages() >= 1);

  const excelRows = buildQuoteExcelRows(richQuote, sampleCompany.gstin);
  assert.ok(excelRows[0].includes('2026-12-29'));
  const customRow = excelRows.find((r) => r.includes('400A PCC Panel Enclosure'));
  assert.ok(customRow);
  assert.ok(customRow.includes('8537'));
  assert.ok(customRow.includes('Set'));
  assert.ok(excelRows.some((r) => r.includes('IGST 18%')));
  assert.ok(excelRows.some((r) => r.includes('1. Delivery ex-works.')));
});

test('section headings render in PDF and Excel without affecting totals or item numbering', () => {
  const baseTotals = quoteTotals(sampleQuote);
  const sectionedQuote = {
    ...sampleQuote,
    number: 'Q-0001 R1',
    items: [
      { id: 's1', kind: 'section', cat: '', desc: 'Incomer', brand: '', listId: '', mrp: 0, qty: 0, disc: 0 },
      sampleQuote.items[0],
      { id: 's2', kind: 'section', cat: '', desc: 'Outgoing', brand: '', listId: '', mrp: 0, qty: 0, disc: 0 },
    ],
  };

  assert.deepEqual(quoteTotals(sectionedQuote), baseTotals);
  const doc = buildQuotePdf(sectionedQuote, sampleCompany);
  assert.ok(doc.getNumberOfPages() >= 1);

  const excelRows = buildQuoteExcelRows(sectionedQuote, sampleCompany.gstin);
  assert.ok(excelRows.some((r) => r[2] === 'Incomer' && r[3] === 'SECTION'));
  assert.ok(excelRows.some((r) => r[2] === 'Outgoing' && r[3] === 'SECTION'));
  const productRow = excelRows.find((r) => r[1] === 'DN1-100D');
  assert.ok(productRow);
  assert.equal(productRow[0], 1);
});

test('buildPaymentReceiptPdf and buildDispatchChallanPdf generate valid PDFs', () => {
  const receiptDoc = buildPaymentReceiptPdf(
    {
      id: 'pay-abcdef',
      quoteId: 'q1',
      customerName: 'Sharma Electricals',
      amount: 5000,
      date: '2026-12-15',
      mode: 'UPI',
      reference: 'UTR998877',
      milestone: 'Advance',
      notes: 'Received on UPI',
      createdAt: '2026-12-15T10:00:00Z',
    },
    sampleCompany,
    { quoteNumber: 'Q-0001', orderTotal: 14160, totalPaid: 5000, balanceDue: 9160, receivedByName: 'Amit' },
  );
  const receiptBytes = new Uint8Array(receiptDoc.output('arraybuffer'));
  assert.equal(String.fromCharCode(...receiptBytes.slice(0, 5)), '%PDF-');

  const challanDoc = buildDispatchChallanPdf(
    {
      id: 'd1',
      challanNo: 'DC-0001',
      quoteId: 'q1',
      customerName: 'Sharma Electricals',
      deliveryAddress: 'Lucknow',
      items: [{ id: 'dl1', cat: 'DN1-100D', desc: 'MCCB 100A 4P', qty: 2 }],
      driverName: 'Ramesh',
      driverMobile: '9876543210',
      vehicleNo: 'UP32AB1234',
      ewayBillNo: '123456789012',
      ewayBillDate: '2026-12-15',
      dispatchDate: '2026-12-15',
      status: 'Dispatched',
      stockDeducted: true,
      notes: 'Handle with care',
      createdAt: '2026-12-15T10:00:00Z',
      updatedAt: '2026-12-15T10:00:00Z',
    },
    sampleCompany,
    { quoteNumber: 'Q-0001', ewayExpiryDate: '2026-12-16' },
  );
  const challanBytes = new Uint8Array(challanDoc.output('arraybuffer'));
  assert.equal(String.fromCharCode(...challanBytes.slice(0, 5)), '%PDF-');
});

test('readInventoryImportFile validates headers, duplicates, and row values', async () => {
  const ws = XLSX.utils.aoa_to_sheet([
    ['Cat No.', 'Name', 'Brand', 'Unit', 'Stock Qty', 'Reorder Level', 'Unit Cost'],
    ['NEW-100', 'MCCB 100A', 'ABB', 'Nos', 12, 4, 4500],
    ['EXIST-1', 'Duplicate Existing', 'L&T', 'Nos', 5, 2, 1000],
    ['BAD-QTY', 'Bad Quantity', 'L&T', 'Nos', -3, 2, 1000],
    ['', 'Missing Cat', 'L&T', 'Nos', 5, 2, 1000],
    ['NEW-100', 'Duplicate In File', 'ABB', 'Nos', 2, 1, 4500],
  ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Inventory');
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });

  const preview = await readInventoryImportFile({ arrayBuffer: async () => buf }, new Set(['EXIST-1']), '2026-12-22T00:00:00Z');
  assert.equal(preview.headerError, null);
  assert.equal(preview.validItems.length, 1);
  assert.equal(preview.validItems[0].cat, 'NEW-100');
  assert.equal(preview.validItems[0].stockQty, 12);
  assert.equal(preview.skippedDuplicates, 2);
  assert.equal(preview.issues.length, 4);

  const badWb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(badWb, XLSX.utils.aoa_to_sheet([['Foo', 'Bar']]), 'Bad');
  const badBuf = XLSX.write(badWb, { type: 'array', bookType: 'xlsx' });
  const badPreview = await readInventoryImportFile({ arrayBuffer: async () => badBuf });
  assert.ok(badPreview.headerError);
});
