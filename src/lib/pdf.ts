import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { ReportsDashboardData } from './analytics';
import type { CompanyProfile, DispatchRecord, PaymentRecord, Quote } from '../types';
import { amountInWords, money, showDate } from './format';
import { lineTotals, quoteTaxBreakdown } from './pricing';

const BLUE: [number, number, number] = [29, 78, 216];
const rs = (n: number) => 'Rs. ' + money(n); // built-in PDF fonts have no ₹ glyph

export function buildQuotePdf(q: Quote, co: CompanyProfile): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = 210;
  const M = 14;
  const t = quoteTaxBreakdown(q, co.gstin);
  const companyName = co.name || 'Your Company';

  // Header band
  doc.setFillColor(...BLUE);
  doc.rect(0, 0, W, 32, 'F');
  let x = M;
  if (co.logo) {
    try {
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(M, 5, 22, 22, 2, 2, 'F');
      doc.addImage(co.logo, M + 1, 6, 20, 20, undefined, 'FAST');
      x = M + 26;
    } catch {
      /* unsupported logo format: skip it */
    }
  }
  doc.setTextColor(255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text(companyName, x, 13);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const coLines = [
    co.address,
    [co.phone && 'Ph: ' + co.phone, co.email].filter(Boolean).join('  |  '),
    co.gstin && 'GSTIN: ' + co.gstin,
  ].filter(Boolean) as string[];
  doc.text(doc.splitTextToSize(coLines.join('\n'), 120), x, 18.5);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('QUOTATION', W - M, 13, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  const dateLines = [`No: ${q.number}`, `Date: ${showDate(q.date)}`];
  if (q.validUntil) dateLines.push(`Valid Until: ${showDate(q.validUntil)}`);
  doc.text(dateLines.join('\n'), W - M, 18.5, { align: 'right' });

  // Party
  doc.setTextColor(110);
  doc.setFontSize(8.5);
  doc.text('QUOTATION FOR', M, 41);
  doc.setTextColor(20);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(q.party.name || '-', M, 47);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  const partyLines = [q.party.address, q.party.mobile && 'Mobile: ' + q.party.mobile, q.party.gstin && 'GSTIN: ' + q.party.gstin]
    .filter(Boolean) as string[];
  const pl = doc.splitTextToSize(partyLines.join('\n'), 120);
  doc.text(pl, M, 52);
  const startY = 52 + pl.length * 4 + 4;

  // Items (keep sequential numbering for actual items; render section headings across full row)
  let itemSr = 0;
  const bodyRows = q.items.map((it) => {
    if (it.kind === 'section') {
      return [
        {
          content: it.desc || 'Section',
          colSpan: 9,
          styles: {
            fillColor: [232, 240, 254] as [number, number, number],
            textColor: BLUE,
            fontStyle: 'bold' as const,
            halign: 'left' as const,
          },
        },
      ];
    }
    itemSr += 1;
    const lt = lineTotals(it);
    const qtyStr = `${it.qty} ${it.unit || 'Nos'}`;
    return [
      itemSr,
      it.custom ? 'Custom' : it.cat,
      `${it.desc}\n${it.brand}`,
      it.hsn || '-',
      qtyStr,
      money(it.mrp),
      money(it.disc),
      money(lt.netRate),
      money(lt.amount),
    ];
  });

  autoTable(doc, {
    startY,
    margin: { left: M, right: M },
    head: [['#', 'Cat No.', 'Description', 'HSN', 'Qty', 'Rate', 'Disc %', 'Net Rate', 'Amount']],
    body: bodyRows,
    styles: { fontSize: 8.1, cellPadding: 2, valign: 'middle', lineColor: [225, 230, 240], lineWidth: 0.1 },
    headStyles: { fillColor: BLUE, textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [246, 248, 252] },
    columnStyles: {
      0: { cellWidth: 7 },
      1: { cellWidth: 23, fontStyle: 'bold' },
      2: { cellWidth: 'auto' },
      3: { cellWidth: 14 },
      4: { halign: 'right', cellWidth: 16 },
      5: { halign: 'right', cellWidth: 18 },
      6: { halign: 'right', cellWidth: 13 },
      7: { halign: 'right', cellWidth: 18 },
      8: { halign: 'right', cellWidth: 22 },
    },
  });

  // Totals
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let y = ((doc as any).lastAutoTable?.finalY ?? startY) + 6;
  if (y > 230) {
    doc.addPage();
    y = 20;
  }
  const rows: [string, string][] = [
    ['Total MRP', rs(t.mrpTotal)],
    ['Less discount', rs(t.discount)],
    ['Net amount', rs(t.net)],
  ];
  if (q.gstRate > 0) {
    if (t.taxType === 'igst') {
      rows.push([`IGST @ ${t.igstRate}%`, rs(t.igst)]);
    } else {
      rows.push([`CGST @ ${t.cgstRate}%`, rs(t.cgst)]);
      rows.push([`SGST @ ${t.sgstRate}%`, rs(t.sgst)]);
    }
  }
  doc.setFontSize(9.5);
  for (const [l, v] of rows) {
    doc.text(l, W - M - 62, y);
    doc.text(v, W - M, y, { align: 'right' });
    y += 5.5;
  }
  doc.setFillColor(...BLUE);
  doc.rect(W - M - 66, y - 3.5, 66, 9, 'F');
  doc.setTextColor(255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('Grand Total', W - M - 62, y + 2.5);
  doc.text(rs(t.grand), W - M - 2, y + 2.5, { align: 'right' });
  doc.setTextColor(20);
  y += 13;

  doc.setFontSize(9);
  doc.text('Amount in words:', M, y);
  doc.setFont('helvetica', 'normal');
  const wl = doc.splitTextToSize(amountInWords(t.grand), W - 2 * M - 30);
  doc.text(wl, M + 30, y);
  y += wl.length * 4.5 + 4;

  const block = (title: string, text: string, numbered: boolean) => {
    const lines = text.split('\n').map((s) => s.trim()).filter(Boolean);
    if (!lines.length) return;
    if (y > 255) {
      doc.addPage();
      y = 20;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text(title, M, y);
    y += 5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    lines.forEach((l, i) => {
      const wrapped = doc.splitTextToSize(numbered ? `${i + 1}. ${l}` : l, W - 2 * M - 70);
      doc.text(wrapped, M, y);
      y += wrapped.length * 4.2;
    });
    y += 3;
  };
  if (q.notes) block('Notes', q.notes, false);
  block('Terms & Conditions', q.terms !== undefined ? q.terms : co.terms, true);
  block('Bank Details', co.bankDetails, false);

  // Signature
  const sy = Math.min(Math.max(y + 6, 250), 282);
  if (y > 275) {
    doc.addPage();
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('For ' + companyName, W - M, sy - 12, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.text('Authorised Signatory', W - M, sy, { align: 'right' });

  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFontSize(7.5);
    doc.setTextColor(140);
    doc.text(`${q.number}  ·  Page ${p} of ${pages}`, W / 2, 292, { align: 'center' });
  }
  return doc;
}

export function downloadQuotePdf(q: Quote, co: CompanyProfile) {
  const safe = (s: string) => s.replace(/[^\w\- ]+/g, '').trim();
  const name = `${safe(q.number) || 'Quotation'} ${safe(q.party.name) || 'Customer'}.pdf`;
  buildQuotePdf(q, co).save(name);
}

/** Builds a payment receipt PDF for a recorded payment transaction. */
export function buildPaymentReceiptPdf(
  payment: PaymentRecord,
  co: CompanyProfile,
  opts: {
    quoteNumber?: string;
    orderTotal?: number;
    totalPaid?: number;
    balanceDue?: number;
    receivedByName?: string;
  } = {},
): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = 210;
  const M = 14;
  const companyName = co.name || 'Your Company';
  const receiptNo = `RCP-${payment.id.slice(0, 6).toUpperCase()}`;

  doc.setFillColor(...BLUE);
  doc.rect(0, 0, W, 30, 'F');
  doc.setTextColor(255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(companyName, M, 12);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const coLines = [
    co.address,
    [co.phone && 'Ph: ' + co.phone, co.email].filter(Boolean).join('  |  '),
    co.gstin && 'GSTIN: ' + co.gstin,
  ].filter(Boolean) as string[];
  if (coLines.length) doc.text(doc.splitTextToSize(coLines.join('\n'), 120), M, 17.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text('PAYMENT RECEIPT', W - M, 12, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text([`Receipt: ${receiptNo}`, `Date: ${showDate(payment.date)}`].join('\n'), W - M, 18, { align: 'right' });

  doc.setTextColor(20);
  const rows: [string, string][] = [
    ['Received From', payment.customerName || '-'],
    ['Quotation No.', opts.quoteNumber || '-'],
    ['Payment Mode', payment.mode],
    ['Milestone', payment.milestone],
    ['UTR / Reference No.', payment.reference || '-'],
    ['Payment Date', showDate(payment.date)],
    ['Amount Received', rs(payment.amount)],
  ];
  if (opts.orderTotal !== undefined) rows.push(['Order Total', rs(opts.orderTotal)]);
  if (opts.totalPaid !== undefined) rows.push(['Total Paid to Date', rs(opts.totalPaid)]);
  if (opts.balanceDue !== undefined) rows.push(['Remaining Balance', rs(opts.balanceDue)]);
  if (opts.receivedByName) rows.push(['Collected By', opts.receivedByName]);
  if (payment.notes) rows.push(['Notes', payment.notes]);

  autoTable(doc, {
    startY: 42,
    margin: { left: M, right: M },
    head: [['Particulars', 'Details']],
    body: rows,
    styles: { fontSize: 10, cellPadding: 3.5, lineColor: [225, 230, 240], lineWidth: 0.1 },
    headStyles: { fillColor: BLUE, textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [246, 248, 252] },
    columnStyles: {
      0: { cellWidth: 62, fontStyle: 'bold' },
      1: { cellWidth: 'auto' },
    },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let y = ((doc as any).lastAutoTable?.finalY ?? 120) + 10;
  doc.setFillColor(239, 244, 255);
  doc.rect(M, y - 5, W - 2 * M, 14, 'F');
  doc.setTextColor(...BLUE);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(`Amount Received: ${rs(payment.amount)}`, M + 4, y + 3);
  doc.setTextColor(20);
  y += 16;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('Amount in words:', M, y);
  doc.setFont('helvetica', 'normal');
  const wl = doc.splitTextToSize(amountInWords(payment.amount), W - 2 * M - 32);
  doc.text(wl, M + 32, y);
  y += wl.length * 4.5 + 18;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('For ' + companyName, W - M, Math.min(y, 265), { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.text('Authorised Signatory', W - M, Math.min(y + 12, 277), { align: 'right' });

  doc.setFontSize(7.5);
  doc.setTextColor(140);
  doc.text(`${receiptNo}  ·  Computer-generated receipt`, W / 2, 292, { align: 'center' });
  return doc;
}

export function downloadPaymentReceiptPdf(
  payment: PaymentRecord,
  co: CompanyProfile,
  opts: Parameters<typeof buildPaymentReceiptPdf>[2] = {},
) {
  const safe = (s: string) => s.replace(/[^\w\- ]+/g, '').trim();
  const name = `Receipt ${safe(opts.quoteNumber || payment.id.slice(0, 6))} ${safe(payment.customerName) || 'Customer'}.pdf`;
  buildPaymentReceiptPdf(payment, co, opts).save(name);
}

/** Builds a delivery challan PDF for a dispatch record. */
export function buildDispatchChallanPdf(
  dispatch: DispatchRecord,
  co: CompanyProfile,
  opts: { quoteNumber?: string; ewayExpiryDate?: string } = {},
): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = 210;
  const M = 14;
  const companyName = co.name || 'Your Company';

  doc.setFillColor(...BLUE);
  doc.rect(0, 0, W, 30, 'F');
  doc.setTextColor(255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(companyName, M, 12);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const coLines = [
    co.address,
    [co.phone && 'Ph: ' + co.phone, co.email].filter(Boolean).join('  |  '),
    co.gstin && 'GSTIN: ' + co.gstin,
  ].filter(Boolean) as string[];
  if (coLines.length) doc.text(doc.splitTextToSize(coLines.join('\n'), 120), M, 17.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text('DELIVERY CHALLAN', W - M, 12, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  const metaLines = [`Challan No: ${dispatch.challanNo}`, `Date: ${showDate(dispatch.dispatchDate)}`];
  if (opts.quoteNumber) metaLines.push(`Quote: ${opts.quoteNumber}`);
  doc.text(metaLines.join('\n'), W - M, 18, { align: 'right' });

  doc.setTextColor(110);
  doc.setFontSize(8.5);
  doc.text('DELIVER TO', M, 39);
  doc.setTextColor(20);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text(dispatch.customerName || '-', M, 45);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  const addrLines = doc.splitTextToSize(dispatch.deliveryAddress || '-', 105);
  doc.text(addrLines, M, 50);

  // Logistics block on the right
  const logLines = [
    `Status: ${dispatch.status}`,
    dispatch.driverName && `Driver: ${dispatch.driverName}${dispatch.driverMobile ? ` (${dispatch.driverMobile})` : ''}`,
    dispatch.vehicleNo && `Vehicle: ${dispatch.vehicleNo}`,
    dispatch.ewayBillNo && `E-Way Bill: ${dispatch.ewayBillNo}`,
    dispatch.ewayBillNo && dispatch.ewayBillDate && `EWB Date: ${showDate(dispatch.ewayBillDate)}${opts.ewayExpiryDate ? ` (Valid till ${showDate(opts.ewayExpiryDate)})` : ''}`,
  ].filter(Boolean) as string[];
  doc.setFontSize(8.5);
  doc.text(logLines.join('\n'), W - M, 42, { align: 'right' });

  const startY = Math.max(50 + addrLines.length * 4.5, 42 + logLines.length * 4.2) + 6;

  autoTable(doc, {
    startY,
    margin: { left: M, right: M },
    head: [['#', 'Cat No.', 'Description', 'Qty']],
    body: dispatch.items.map((it, idx) => [idx + 1, it.cat || '-', it.desc || '-', it.qty]),
    styles: { fontSize: 9, cellPadding: 2.5, lineColor: [225, 230, 240], lineWidth: 0.1 },
    headStyles: { fillColor: BLUE, textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [246, 248, 252] },
    columnStyles: {
      0: { cellWidth: 10 },
      1: { cellWidth: 38, fontStyle: 'bold' },
      2: { cellWidth: 'auto' },
      3: { cellWidth: 20, halign: 'right' },
    },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let y = ((doc as any).lastAutoTable?.finalY ?? startY) + 8;
  const totalQty = dispatch.items.reduce((s, it) => s + it.qty, 0);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(`Total Items: ${dispatch.items.length}   |   Total Quantity: ${totalQty}`, W - M, y, { align: 'right' });
  y += 8;

  if (dispatch.notes.trim()) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text('Dispatch Notes:', M, y);
    y += 4.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    const nl = doc.splitTextToSize(dispatch.notes.trim(), W - 2 * M);
    doc.text(nl, M, y);
    y += nl.length * 4.2 + 6;
  }

  const sy = Math.min(Math.max(y + 18, 245), 278);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text('Receiver Signature', M, sy);
  doc.setFont('helvetica', 'bold');
  doc.text('For ' + companyName, W - M, sy - 10, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.text('Authorised Signatory', W - M, sy, { align: 'right' });

  doc.setFontSize(7.5);
  doc.setTextColor(140);
  doc.text(`${dispatch.challanNo}  ·  Delivery Challan`, W / 2, 292, { align: 'center' });
  return doc;
}

export function downloadDispatchChallanPdf(
  dispatch: DispatchRecord,
  co: CompanyProfile,
  opts: Parameters<typeof buildDispatchChallanPdf>[2] = {},
) {
  const safe = (s: string) => s.replace(/[^\w\- ]+/g, '').trim();
  const name = `${safe(dispatch.challanNo) || 'Challan'} ${safe(dispatch.customerName) || 'Customer'}.pdf`;
  buildDispatchChallanPdf(dispatch, co, opts).save(name);
}

/** Builds a summary PDF for the currently filtered Reports view. */
export function buildReportPdf(dashboard: ReportsDashboardData, co: CompanyProfile): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = 210;
  const M = 14;
  const companyName = co.name || 'Your Company';
  const { range, kpis, funnel, pendingBalances, topCustomers } = dashboard;

  doc.setFillColor(...BLUE);
  doc.rect(0, 0, W, 28, 'F');
  doc.setTextColor(255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('BUSINESS REPORT', M, 12);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`${companyName}  ·  ${range.label} (${showDate(range.from)} – ${showDate(range.to)})`, M, 19);

  autoTable(doc, {
    startY: 36,
    margin: { left: M, right: M },
    head: [['Metric', 'Current', 'Previous', 'Change']],
    body: [
      ['Leads', String(kpis.leads.value), String(kpis.leads.prev), kpis.leads.delta.label],
      ['Quoted Value', rs(kpis.quotedValue.value), rs(kpis.quotedValue.prev), kpis.quotedValue.delta.label],
      ['Approved Value', rs(kpis.approvedValue.value), rs(kpis.approvedValue.prev), kpis.approvedValue.delta.label],
      ['Win Rate', `${kpis.winRatePct.value}%`, `${kpis.winRatePct.prev}%`, kpis.winRatePct.delta.label],
      ['Collected', rs(kpis.collected.value), rs(kpis.collected.prev), kpis.collected.delta.label],
      ['Pending Receivable', rs(kpis.pendingReceivable.value), rs(kpis.pendingReceivable.prev), kpis.pendingReceivable.delta.label],
      ['Dispatched', String(kpis.dispatched.value), String(kpis.dispatched.prev), kpis.dispatched.delta.label],
      ['Low Stock SKUs', String(kpis.lowStock.value), String(kpis.lowStock.prev), '-'],
    ],
    styles: { fontSize: 9, cellPadding: 2.5 },
    headStyles: { fillColor: BLUE, textColor: 255, fontStyle: 'bold' },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let y = ((doc as any).lastAutoTable?.finalY ?? 90) + 8;
  autoTable(doc, {
    startY: y,
    margin: { left: M, right: M },
    head: [['Funnel Stage', 'Count', 'Conversion vs Prev']],
    body: funnel.map((f) => [f.label, f.count, `${f.pctFromPrev}%`]),
    styles: { fontSize: 8.5, cellPadding: 2 },
    headStyles: { fillColor: [30, 64, 175], textColor: 255 },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  y = ((doc as any).lastAutoTable?.finalY ?? 140) + 8;
  if (topCustomers.length) {
    autoTable(doc, {
      startY: y,
      margin: { left: M, right: M },
      head: [['Top Customer', 'Quotes', 'Order Value', 'Balance']],
      body: topCustomers.map((c) => [c.customer, c.quoteCount, rs(c.amount), rs(c.balance)]),
      styles: { fontSize: 8.5, cellPadding: 2 },
      headStyles: { fillColor: [4, 120, 87], textColor: 255 },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    y = ((doc as any).lastAutoTable?.finalY ?? 190) + 8;
  }

  if (pendingBalances.length) {
    if (y > 235) {
      doc.addPage();
      y = 18;
    }
    autoTable(doc, {
      startY: y,
      margin: { left: M, right: M },
      head: [['Quote', 'Customer', 'Due Date', 'Overdue', 'Balance Due']],
      body: pendingBalances.slice(0, 25).map((r) => [
        r.quote.number || 'Draft',
        r.customer,
        showDate(r.dueDate),
        r.overdueDays > 0 ? `${r.overdueDays}d` : '-',
        rs(r.summary.balanceDue),
      ]),
      styles: { fontSize: 8.2, cellPadding: 2 },
      headStyles: { fillColor: [185, 28, 28], textColor: 255 },
    });
  }

  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p += 1) {
    doc.setPage(p);
    doc.setFontSize(7.5);
    doc.setTextColor(140);
    doc.text(`${companyName}  ·  Page ${p} of ${pages}`, W / 2, 292, { align: 'center' });
  }
  return doc;
}

export function downloadReportPdf(dashboard: ReportsDashboardData, co: CompanyProfile) {
  buildReportPdf(dashboard, co).save(`business-report-${dashboard.range.from}-to-${dashboard.range.to}.pdf`);
}
