import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { CompanyProfile, Quote } from '../types';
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
