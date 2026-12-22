import * as XLSX from 'xlsx';
import type { InventoryItem, PriceRow, Quote } from '../types';
import { catKey, num, showDate, uid } from './format';
import type { ReportsDashboardData } from './analytics';
import type { MonthlyAttendanceSummaryRow } from './hrms';
import { lineTotals, quoteTaxBreakdown } from './pricing';
import { validateAmount, validateQuantity, validateRequiredColumns, validateText } from './validation';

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

export interface InventoryImportIssue {
  rowNo: number; // 1-based data row number in spreadsheet (excluding header)
  cat: string;
  error: string;
}

export interface InventoryImportPreview {
  headers: string[];
  validItems: InventoryItem[];
  skippedDuplicates: number;
  issues: InventoryImportIssue[];
  headerError: string | null;
}

/** Reads an Excel/CSV file and validates inventory rows using shared validators. */
export async function readInventoryImportFile(
  file: Pick<File, 'arrayBuffer'>,
  existingCats: ReadonlySet<string> = new Set(),
  nowISO = new Date().toISOString(),
): Promise<InventoryImportPreview> {
  const wb = XLSX.read(await file.arrayBuffer());
  const firstSheetName = wb.SheetNames[0];
  const ws = firstSheetName ? wb.Sheets[firstSheetName] : undefined;
  const aoa = ws
    ? (XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' }) as unknown[][]).filter((r) =>
        r.some((c) => String(c).trim() !== ''),
      )
    : [];

  if (!aoa.length) {
    return {
      headers: [],
      validItems: [],
      skippedDuplicates: 0,
      issues: [],
      headerError: 'Spreadsheet is empty. Include headers: Cat No., Name, Stock Qty (optional: Brand, Unit, Reorder Level, Unit Price).',
    };
  }

  const headers = (aoa[0] ?? []).map((h, i) => String(h ?? '').trim() || `Column ${i + 1}`);
  const findCol = (res: RegExp[]) => {
    for (const re of res) {
      const idx = headers.findIndex((h) => re.test(h));
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const catIdx = findCol([/cat/i, /sku/i, /part\s*no/i, /item\s*code/i, /material/i]);
  const nameIdx = findCol([/name/i, /desc/i, /item/i, /product/i]);
  const brandIdx = findCol([/brand/i, /make/i, /mfg/i]);
  const unitIdx = findCol([/^unit$/i, /uom/i]);
  const stockIdx = findCol([/stock/i, /qty/i, /quantity/i, /on\s*hand/i]);
  const reorderIdx = findCol([/reorder/i, /min\s*stock/i, /alert/i]);
  const priceIdx = findCol([/unit\s*price/i, /unit\s*cost/i, /cost/i, /rate/i, /price/i, /mrp/i]);

  const headerError = validateRequiredColumns(
    headers,
    [catIdx, nameIdx, stockIdx],
    ['Cat No. / SKU', 'Item Name', 'Stock Qty'],
  );
  if (headerError) {
    return { headers, validItems: [], skippedDuplicates: 0, issues: [], headerError };
  }

  const validItems: InventoryItem[] = [];
  const issues: InventoryImportIssue[] = [];
  const seenCats = new Set(Array.from(existingCats).map((c) => catKey(c)));
  let skippedDuplicates = 0;

  for (let i = 1; i < aoa.length; i += 1) {
    const r = aoa[i] ?? [];
    const rowNo = i + 1;
    const rawCat = String(r[catIdx] ?? '').trim().toUpperCase();
    const catRes = validateText(rawCat, 'Cat No. / SKU', { required: true, maxLength: 40 });
    if (!catRes.ok) {
      issues.push({ rowNo, cat: rawCat || '—', error: catRes.error! });
      continue;
    }
    const key = catKey(catRes.value);
    if (seenCats.has(key)) {
      skippedDuplicates += 1;
      issues.push({ rowNo, cat: catRes.value, error: 'Duplicate Cat No. (already exists or repeated in file)' });
      continue;
    }
    const nameRes = validateText(r[nameIdx], 'Item Name', { required: true, maxLength: 140 });
    if (!nameRes.ok) {
      issues.push({ rowNo, cat: catRes.value, error: nameRes.error! });
      continue;
    }
    const stockRes = validateQuantity(r[stockIdx], 'Stock Qty', { allowZero: true, required: true });
    if (!stockRes.ok) {
      issues.push({ rowNo, cat: catRes.value, error: stockRes.error! });
      continue;
    }
    const reorderRes =
      reorderIdx >= 0 && String(r[reorderIdx] ?? '').trim() !== ''
        ? validateQuantity(r[reorderIdx], 'Reorder Level', { allowZero: true, required: false })
        : { ok: true, value: 5 };
    if (!reorderRes.ok) {
      issues.push({ rowNo, cat: catRes.value, error: reorderRes.error! });
      continue;
    }
    const priceRes =
      priceIdx >= 0 && String(r[priceIdx] ?? '').trim() !== ''
        ? validateAmount(r[priceIdx], 'Unit Cost', { allowZero: true, required: false })
        : { ok: true, value: 0 };
    if (!priceRes.ok) {
      issues.push({ rowNo, cat: catRes.value, error: priceRes.error! });
      continue;
    }
    const brandVal = brandIdx >= 0 ? String(r[brandIdx] ?? '').trim() : '';
    const brandRes = validateText(brandVal, 'Brand', { required: false, maxLength: 80 });
    if (!brandRes.ok) {
      issues.push({ rowNo, cat: catRes.value, error: brandRes.error! });
      continue;
    }
    const unitVal = unitIdx >= 0 ? String(r[unitIdx] ?? '').trim() : '';
    const unitRes = validateText(unitVal, 'Unit', { required: false, maxLength: 20 });
    if (!unitRes.ok) {
      issues.push({ rowNo, cat: catRes.value, error: unitRes.error! });
      continue;
    }

    seenCats.add(key);
    validItems.push({
      id: uid(),
      cat: catRes.value,
      name: nameRes.value,
      brand: brandRes.value || 'General',
      unit: unitRes.value || 'Nos',
      stockQty: stockRes.value,
      reservedQty: 0,
      reorderLevel: reorderRes.value,
      unitPrice: priceRes.value,
      updatedAt: nowISO,
    });
  }

  return { headers, validItems, skippedDuplicates, issues, headerError: null };
}

export function downloadInventoryTemplateCsv() {
  const ws = XLSX.utils.aoa_to_sheet([
    ['Cat No.', 'Name', 'Brand', 'Unit', 'Stock Qty', 'Reorder Level', 'Unit Cost'],
    ['DN1-100D', 'MCCB 100A 4P 36kA', 'L&T', 'Nos', 10, 4, 4800],
  ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Inventory');
  XLSX.writeFile(wb, 'inventory-import-template.xlsx');
}

export function buildMonthlyAttendanceExcelSheets(
  monthYYYYMM: string,
  rows: MonthlyAttendanceSummaryRow[],
): { summaryRows: (string | number)[][]; dailyRows: (string | number)[][] } {
  const summaryRows: (string | number)[][] = [
    ['Month', monthYYYYMM],
    [],
    [
      'Employee',
      'Role',
      'Department',
      'Present',
      'On Site',
      'Half Day',
      'Absent',
      'On Leave',
      'Holidays',
      'Weekly Offs',
      'Late Marks',
      'Total Hours',
      'Overtime Hours',
    ],
    ...rows.map((r) => [
      r.employee.name,
      r.employee.role,
      r.employee.department,
      r.present,
      r.onSite,
      r.halfDay,
      r.absent,
      r.onLeave,
      r.holidays,
      r.weeklyOffs,
      r.lateCount,
      r.totalHours,
      r.overtimeHours,
    ]),
  ];

  const dailyRows: (string | number)[][] = [
    ['Date', 'Employee', 'Role', 'Status', 'Check In', 'Check Out', 'Late (min)', 'Total Hrs', 'OT Hrs', 'Edited By', 'Notes'],
  ];
  for (const r of rows) {
    for (const d of r.days) {
      if (d.status === 'Not Marked') continue;
      dailyRows.push([
        showDate(d.date),
        r.employee.name,
        r.employee.role,
        d.status,
        d.record?.checkIn ?? '',
        d.record?.checkOut ?? '',
        d.metrics.lateMinutes,
        d.metrics.totalHours,
        d.metrics.overtimeHours,
        d.record?.editedBy ?? '',
        d.record?.notes ?? (d.holiday ? d.holiday.name : d.leave ? `${d.leave.type}: ${d.leave.reason}` : ''),
      ]);
    }
  }
  return { summaryRows, dailyRows };
}

export function exportMonthlyAttendanceExcel(monthYYYYMM: string, rows: MonthlyAttendanceSummaryRow[]) {
  const { summaryRows, dailyRows } = buildMonthlyAttendanceExcelSheets(monthYYYYMM, rows);
  const wb = XLSX.utils.book_new();
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary['!cols'] = [
    { wch: 22 }, { wch: 14 }, { wch: 14 }, { wch: 9 }, { wch: 9 }, { wch: 9 },
    { wch: 9 }, { wch: 9 }, { wch: 9 }, { wch: 11 }, { wch: 10 }, { wch: 12 }, { wch: 13 },
  ];
  const wsDaily = XLSX.utils.aoa_to_sheet(dailyRows);
  wsDaily['!cols'] = [
    { wch: 12 }, { wch: 20 }, { wch: 14 }, { wch: 12 }, { wch: 10 }, { wch: 10 },
    { wch: 10 }, { wch: 10 }, { wch: 9 }, { wch: 16 }, { wch: 28 },
  ];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Summary');
  XLSX.utils.book_append_sheet(wb, wsDaily, 'Daily Log');
  XLSX.writeFile(wb, `attendance-${monthYYYYMM}.xlsx`);
}

export function buildReportExcelSheets(dashboard: ReportsDashboardData) {
  const { range, kpis, monthlyTrend, funnel, topCustomers, topProducts, staffLeaderboard, pendingBalances } = dashboard;
  const kpiRows: (string | number)[][] = [
    ['Report Period', `${range.label} (${range.from} to ${range.to})`],
    ['Previous Period', `${range.prevFrom} to ${range.prevTo}`],
    [],
    ['KPI', 'Current', 'Previous', 'Change'],
    ['Leads', kpis.leads.value, kpis.leads.prev, kpis.leads.delta.label],
    ['Quoted Value', kpis.quotedValue.value, kpis.quotedValue.prev, kpis.quotedValue.delta.label],
    ['Approved Value', kpis.approvedValue.value, kpis.approvedValue.prev, kpis.approvedValue.delta.label],
    ['Win Rate %', kpis.winRatePct.value, kpis.winRatePct.prev, kpis.winRatePct.delta.label],
    ['Collected', kpis.collected.value, kpis.collected.prev, kpis.collected.delta.label],
    ['Pending Receivable', kpis.pendingReceivable.value, kpis.pendingReceivable.prev, kpis.pendingReceivable.delta.label],
    ['Dispatched', kpis.dispatched.value, kpis.dispatched.prev, kpis.dispatched.delta.label],
    ['Low Stock SKUs', kpis.lowStock.value, kpis.lowStock.prev, '-'],
  ];

  const trendRows: (string | number)[][] = [
    ['Month', 'Quoted', 'Approved', 'Billed', 'Collected'],
    ...monthlyTrend.map((m) => [m.label, m.quoted, m.approved, m.billed, m.collected]),
    [],
    ['Funnel Stage', 'Count', 'Conversion vs Prev %'],
    ...funnel.map((f) => [f.label, f.count, f.pctFromPrev]),
  ];

  const topRows: (string | number)[][] = [
    ['Top Customers', 'Quotes', 'Order Value', 'Collected', 'Balance'],
    ...topCustomers.map((c) => [c.customer, c.quoteCount, c.amount, c.collected, c.balance]),
    [],
    ['Top Products', 'Brand', 'Qty', 'Revenue'],
    ...topProducts.map((p) => [`${p.cat} - ${p.desc}`, p.brand, p.qty, p.revenue]),
    [],
    ['Staff Leaderboard', 'Role', 'Leads', 'Quotes', 'Approved Value', 'Collected', 'Win Rate %'],
    ...staffLeaderboard.map((s) => [s.name, s.role, s.leads, s.quotes, s.approvedValue, s.collected, s.winRatePct]),
  ];

  const balanceRows: (string | number)[][] = [
    ['Quote', 'Customer', 'Mobile', 'Due Date', 'Overdue Days', 'Bucket', 'Order Total', 'Paid', 'Balance Due'],
    ...pendingBalances.map((r) => [
      r.quote.number || 'Draft',
      r.customer,
      r.mobile,
      r.dueDate,
      r.overdueDays,
      r.bucket,
      r.summary.orderTotal,
      r.summary.totalPaid,
      r.summary.balanceDue,
    ]),
  ];

  return { kpiRows, trendRows, topRows, balanceRows };
}

export function exportReportExcel(dashboard: ReportsDashboardData) {
  const { kpiRows, trendRows, topRows, balanceRows } = buildReportExcelSheets(dashboard);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(kpiRows), 'KPIs');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(trendRows), 'Trends & Funnel');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(topRows), 'Top & Staff');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(balanceRows), 'Pending Balances');
  XLSX.writeFile(wb, `business-report-${dashboard.range.from}-to-${dashboard.range.to}.xlsx`);
}
