import { quoteTaxBreakdown } from './pricing';
import type {
  AttendanceEditLog,
  AttendanceMark,
  AttendanceRecord,
  AttendanceStatus,
  Complaint,
  ComplaintPriority,
  ComplaintStatus,
  Customer,
  DispatchLine,
  DispatchRecord,
  DispatchStatus,
  Employee,
  EmployeeRole,
  EmployeeShift,
  FollowUpLog,
  Holiday,
  InventoryItem,
  InventoryMovement,
  Lead,
  LeadStatus,
  LeaveQuota,
  LeaveRequest,
  LeaveRequestStatus,
  LeaveType,
  MovementType,
  PaymentMilestone,
  PaymentMode,
  PaymentRecord,
  Quote,
  QuoteItem,
  QuoteStatus,
  QuoteTaxType,
  SalesOrder,
  SalesOrderStatus,
  SiteVisit,
} from '../types';

export interface LeadDbRow {
  id: string;
  company_id: string;
  created_by: string | null;
  customer_id?: string | null;
  customer_name: string;
  country: string;
  mobile_country: string;
  mobile: string;
  alternate_country: string;
  alternate_mobile: string;
  email: string;
  address: string;
  city: string;
  district: string;
  state: string;
  pincode: string;
  source: string;
  requirement_notes: string;
  assigned_employee_id: string | null;
  next_follow_up_date: string;
  follow_up_logs: FollowUpLog[];
  site_visits: SiteVisit[];
  status: string;
  created_at: string;
  updated_at: string;
}

export interface QuoteDbRow {
  id: string;
  company_id: string;
  created_by: string | null;
  number: string;
  date: string;
  valid_until: string | null;
  payment_due_date: string | null;
  party_name: string;
  party_mobile: string;
  party_address: string;
  party_gstin: string;
  gst_rate: number;
  tax_type: string | null;
  mrp_total: number;
  discount_total: number;
  net_total: number;
  tax_total: number;
  grand_total: number;
  terms: string | null;
  notes: string;
  lead_id: string | null;
  customer_id?: string | null;
  status: string;
  reserved_by_cat: Record<string, number> | null;
  revision_group_id: string | null;
  revision_no: number | null;
  parent_quote_id: string | null;
  superseded_by_quote_id: string | null;
  customer_response_status?: 'accepted' | 'rejected' | null;
  customer_response_note?: string | null;
  customer_responded_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface QuoteItemDbRow {
  id: string;
  quote_id: string;
  company_id: string;
  created_by: string | null;
  position: number;
  kind: 'item' | 'section';
  cat: string;
  description: string;
  brand: string;
  list_id: string;
  mrp: number;
  qty: number;
  disc: number;
  unit: string | null;
  hsn: string | null;
  custom: boolean;
  created_at?: string;
  updated_at?: string;
}

export function leadToRow(lead: Lead, companyId: string, userId: string): LeadDbRow {
  const row: LeadDbRow = {
    id: lead.id,
    company_id: companyId,
    created_by: userId,
    customer_name: lead.customerName ?? '',
    country: lead.country ?? 'IN',
    mobile_country: lead.mobileCountry ?? 'IN',
    mobile: lead.mobile ?? '',
    alternate_country: lead.alternateCountry ?? 'IN',
    alternate_mobile: lead.alternateMobile ?? '',
    email: lead.email ?? '',
    address: lead.address ?? '',
    city: lead.city ?? '',
    district: lead.district ?? '',
    state: lead.state ?? '',
    pincode: lead.pincode ?? '',
    source: lead.source ?? '',
    requirement_notes: lead.requirementNotes ?? '',
    assigned_employee_id: lead.assignedEmployeeId ?? null,
    next_follow_up_date: lead.nextFollowUpDate ?? '',
    follow_up_logs: Array.isArray(lead.followUpLogs) ? lead.followUpLogs : [],
    site_visits: Array.isArray(lead.siteVisits) ? lead.siteVisits : [],
    status: lead.status ?? 'New',
    created_at: lead.createdAt || new Date().toISOString(),
    updated_at: lead.updatedAt || new Date().toISOString(),
  };
  if (lead.customerId) row.customer_id = lead.customerId;
  return row;
}

export function rowToLead(row: LeadDbRow): Lead {
  const lead: Lead = {
    id: row.id,
    customerName: row.customer_name ?? '',
    country: row.country || undefined,
    mobileCountry: row.mobile_country || undefined,
    mobile: row.mobile ?? '',
    alternateCountry: row.alternate_country || undefined,
    alternateMobile: row.alternate_mobile ?? '',
    email: row.email ?? '',
    address: row.address ?? '',
    city: row.city ?? '',
    district: row.district ?? '',
    state: row.state ?? '',
    pincode: row.pincode ?? '',
    source: row.source ?? '',
    requirementNotes: row.requirement_notes ?? '',
    assignedEmployeeId: row.assigned_employee_id || undefined,
    nextFollowUpDate: row.next_follow_up_date ?? '',
    followUpLogs: Array.isArray(row.follow_up_logs) ? row.follow_up_logs : [],
    siteVisits: Array.isArray(row.site_visits) ? row.site_visits : [],
    status: (row.status || 'New') as LeadStatus,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (row.customer_id) lead.customerId = row.customer_id;
  return lead;
}

export function quoteToRow(quote: Quote, companyId: string, userId: string, companyGstin?: string): QuoteDbRow {
  const totals = quoteTaxBreakdown(quote, companyGstin);
  const row: QuoteDbRow = {
    id: quote.id,
    company_id: companyId,
    created_by: userId,
    number: quote.number ?? '',
    date: quote.date,
    valid_until: quote.validUntil ?? null,
    payment_due_date: quote.paymentDueDate ?? null,
    party_name: quote.party?.name ?? '',
    party_mobile: quote.party?.mobile ?? '',
    party_address: quote.party?.address ?? '',
    party_gstin: quote.party?.gstin ?? '',
    gst_rate: Number(quote.gstRate ?? 0),
    tax_type: quote.taxType ?? null,
    mrp_total: totals.mrpTotal,
    discount_total: totals.discount,
    net_total: totals.net,
    tax_total: totals.gst,
    grand_total: totals.grand,
    terms: quote.terms ?? null,
    notes: quote.notes ?? '',
    lead_id: quote.leadId ?? null,
    status: quote.status ?? 'Draft',
    reserved_by_cat: quote.reservedByCat ?? null,
    revision_group_id: quote.revisionGroupId ?? null,
    revision_no: typeof quote.revisionNo === 'number' ? quote.revisionNo : null,
    parent_quote_id: quote.parentQuoteId ?? null,
    superseded_by_quote_id: quote.supersededByQuoteId ?? null,
    created_at: quote.createdAt || new Date().toISOString(),
    updated_at: quote.updatedAt || new Date().toISOString(),
  };
  if (quote.customerId) row.customer_id = quote.customerId;
  return row;
}

export function quoteItemsToRows(quote: Quote, companyId: string, userId: string): QuoteItemDbRow[] {
  return (quote.items ?? []).map((it, idx) => ({
    id: it.id,
    quote_id: quote.id,
    company_id: companyId,
    created_by: userId,
    position: idx,
    kind: it.kind === 'section' ? 'section' : 'item',
    cat: it.cat ?? '',
    description: it.desc ?? '',
    brand: it.brand ?? '',
    list_id: it.listId ?? '',
    mrp: Number(it.mrp ?? 0),
    qty: Number(it.qty ?? 0),
    disc: Number(it.disc ?? 0),
    unit: it.unit ?? null,
    hsn: it.hsn ?? null,
    custom: Boolean(it.custom),
  }));
}

export function rowToQuote(row: QuoteDbRow, itemRows: QuoteItemDbRow[]): Quote {
  const items: QuoteItem[] = [...itemRows]
    .sort((a, b) => a.position - b.position)
    .map((ir) => ({
      id: ir.id,
      cat: ir.cat ?? '',
      desc: ir.description ?? '',
      brand: ir.brand ?? '',
      listId: ir.list_id ?? '',
      mrp: Number(ir.mrp ?? 0),
      qty: Number(ir.qty ?? 0),
      disc: Number(ir.disc ?? 0),
      unit: ir.unit || undefined,
      hsn: ir.hsn || undefined,
      custom: ir.custom || undefined,
      kind: ir.kind === 'section' ? 'section' : undefined,
    }));

  const mapped: Quote = {
    id: row.id,
    number: row.number ?? '',
    date: row.date,
    validUntil: row.valid_until || undefined,
    paymentDueDate: row.payment_due_date || undefined,
    party: {
      name: row.party_name ?? '',
      mobile: row.party_mobile ?? '',
      address: row.party_address ?? '',
      gstin: row.party_gstin ?? '',
    },
    items,
    gstRate: Number(row.gst_rate ?? 0),
    taxType: (row.tax_type as QuoteTaxType | null) || undefined,
    terms: row.terms ?? undefined,
    notes: row.notes ?? '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    leadId: row.lead_id || undefined,
    status: (row.status || 'Draft') as QuoteStatus,
    reservedByCat: row.reserved_by_cat ?? undefined,
    revisionGroupId: row.revision_group_id || undefined,
    revisionNo: typeof row.revision_no === 'number' ? row.revision_no : undefined,
    parentQuoteId: row.parent_quote_id || undefined,
    supersededByQuoteId: row.superseded_by_quote_id || undefined,
  };
  if (row.customer_id) mapped.customerId = row.customer_id;
  if (row.customer_response_status === 'accepted' || row.customer_response_status === 'rejected') {
    mapped.customerResponseStatus = row.customer_response_status;
  }
  if (row.customer_response_note) mapped.customerResponseNote = row.customer_response_note;
  if (row.customer_responded_at) mapped.customerRespondedAt = row.customer_responded_at;
  return mapped;
}

/* ---------- Customer Master ---------- */
export interface CustomerDbRow {
  id: string;
  company_id: string;
  created_by: string | null;
  name: string;
  mobile: string;
  gstin: string;
  address: string;
  created_at: string;
  updated_at: string;
}

export function customerToRow(c: Customer, companyId: string, userId: string): CustomerDbRow {
  return {
    id: c.id,
    company_id: companyId,
    created_by: userId,
    name: c.name.trim(),
    mobile: c.mobile.trim(),
    gstin: c.gstin.trim().toUpperCase(),
    address: c.address.trim(),
    created_at: c.createdAt || new Date().toISOString(),
    updated_at: c.updatedAt || new Date().toISOString(),
  };
}

export function rowToCustomer(row: CustomerDbRow): Customer {
  return {
    id: row.id,
    name: row.name ?? '',
    mobile: row.mobile ?? '',
    gstin: row.gstin ?? '',
    address: row.address ?? '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/* ---------- Sales Orders (immutable snapshot from Approved quote) ---------- */
export interface SalesOrderDbRow {
  id: string;
  company_id: string;
  created_by: string | null;
  quote_id: string;
  quote_number: string;
  customer_id: string | null;
  order_number: string;
  order_date: string;
  party_name: string;
  party_mobile: string;
  party_address: string;
  party_gstin: string;
  items: QuoteItem[];
  gst_rate: number;
  tax_type: string | null;
  mrp_total: number;
  discount_total: number;
  net_total: number;
  tax_total: number;
  grand_total: number;
  terms: string | null;
  notes: string;
  status: string;
  created_at: string;
  updated_at: string;
}

/** Builds an immutable SalesOrder snapshot from an Approved quote. */
export function buildSalesOrderFromQuote(
  quote: Quote,
  params: { id: string; orderNumber: string; orderDate: string; companyGstin?: string; nowISO?: string },
): SalesOrder {
  const totals = quoteTaxBreakdown(quote, params.companyGstin);
  const now = params.nowISO ?? new Date().toISOString();
  const snapshotItems: QuoteItem[] = (quote.items ?? []).map((it) => ({ ...it }));
  const order: SalesOrder = {
    id: params.id,
    quoteId: quote.id,
    quoteNumber: quote.number ?? '',
    orderNumber: params.orderNumber,
    orderDate: params.orderDate,
    party: {
      name: quote.party?.name ?? '',
      mobile: quote.party?.mobile ?? '',
      address: quote.party?.address ?? '',
      gstin: quote.party?.gstin ?? '',
    },
    items: snapshotItems,
    gstRate: Number(quote.gstRate ?? 0),
    taxType: quote.taxType ?? totals.taxType,
    mrpTotal: totals.mrpTotal,
    discountTotal: totals.discount,
    netTotal: totals.net,
    taxTotal: totals.gst,
    grandTotal: totals.grand,
    terms: quote.terms,
    notes: quote.notes ?? '',
    status: 'Open',
    createdAt: now,
    updatedAt: now,
  };
  if (quote.customerId) order.customerId = quote.customerId;
  return order;
}

export function salesOrderToRow(order: SalesOrder, companyId: string, userId: string): SalesOrderDbRow {
  return {
    id: order.id,
    company_id: companyId,
    created_by: userId,
    quote_id: order.quoteId,
    quote_number: order.quoteNumber ?? '',
    customer_id: order.customerId ?? null,
    order_number: order.orderNumber ?? '',
    order_date: order.orderDate,
    party_name: order.party?.name ?? '',
    party_mobile: order.party?.mobile ?? '',
    party_address: order.party?.address ?? '',
    party_gstin: order.party?.gstin ?? '',
    items: (order.items ?? []).map((it) => ({ ...it })),
    gst_rate: Number(order.gstRate ?? 0),
    tax_type: order.taxType ?? null,
    mrp_total: Number(order.mrpTotal ?? 0),
    discount_total: Number(order.discountTotal ?? 0),
    net_total: Number(order.netTotal ?? 0),
    tax_total: Number(order.taxTotal ?? 0),
    grand_total: Number(order.grandTotal ?? 0),
    terms: order.terms ?? null,
    notes: order.notes ?? '',
    status: order.status ?? 'Open',
    created_at: order.createdAt || new Date().toISOString(),
    updated_at: order.updatedAt || new Date().toISOString(),
  };
}

export function rowToSalesOrder(row: SalesOrderDbRow): SalesOrder {
  const order: SalesOrder = {
    id: row.id,
    quoteId: row.quote_id,
    quoteNumber: row.quote_number ?? '',
    orderNumber: row.order_number ?? '',
    orderDate: row.order_date,
    party: {
      name: row.party_name ?? '',
      mobile: row.party_mobile ?? '',
      address: row.party_address ?? '',
      gstin: row.party_gstin ?? '',
    },
    items: Array.isArray(row.items) ? row.items.map((it) => ({ ...it })) : [],
    gstRate: Number(row.gst_rate ?? 0),
    taxType: (row.tax_type as QuoteTaxType | null) || undefined,
    mrpTotal: Number(row.mrp_total ?? 0),
    discountTotal: Number(row.discount_total ?? 0),
    netTotal: Number(row.net_total ?? 0),
    taxTotal: Number(row.tax_total ?? 0),
    grandTotal: Number(row.grand_total ?? 0),
    terms: row.terms ?? undefined,
    notes: row.notes ?? '',
    status: (row.status || 'Open') as SalesOrderStatus,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (row.customer_id) order.customerId = row.customer_id;
  return order;
}

export function computeNextOrderNumber(
  existingNumbers: readonly string[],
  prefix = 'SO-',
  fallbackNextNo = 1,
): string {
  const cleanPrefix = prefix || 'SO-';
  const escaped = cleanPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^${escaped}(\\d+)$`, 'i');
  let maxNo = Math.max(0, Math.floor(fallbackNextNo) - 1);
  for (const raw of existingNumbers) {
    const m = re.exec((raw || '').trim());
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxNo) maxNo = n;
    }
  }
  return `${cleanPrefix}${String(maxNo + 1).padStart(4, '0')}`;
}

/** Computes the next sequential quote number (e.g. Q-0001) avoiding collisions with existing numbers. */
export function computeNextQuoteNumber(
  existingNumbers: readonly string[],
  prefix = 'Q-',
  fallbackNextNo = 1,
): string {
  const cleanPrefix = prefix || 'Q-';
  const escaped = cleanPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^${escaped}(\\d+)(?:\\s+R\\d+)?$`, 'i');
  let maxNo = Math.max(0, Math.floor(fallbackNextNo) - 1);
  for (const raw of existingNumbers) {
    const m = re.exec((raw || '').trim());
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxNo) maxNo = n;
    }
  }
  return `${cleanPrefix}${String(maxNo + 1).padStart(4, '0')}`;
}

/* ---------- Payments & Dispatches ---------- */

export interface PaymentDbRow {
  id: string;
  company_id: string;
  created_by: string | null;
  quote_id: string;
  customer_name: string;
  amount: number;
  date: string;
  mode: string;
  reference: string;
  milestone: string;
  notes: string;
  received_by_employee_id: string | null;
  created_at: string;
  updated_at?: string;
}

export interface DispatchDbRow {
  id: string;
  company_id: string;
  created_by: string | null;
  challan_no: string;
  quote_id: string;
  customer_name: string;
  delivery_address: string;
  driver_id: string | null;
  driver_name: string;
  driver_mobile: string;
  vehicle_no: string;
  eway_bill_no: string;
  eway_bill_date: string;
  dispatch_date: string;
  status: string;
  stock_deducted: boolean;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface DispatchItemDbRow {
  id: string;
  dispatch_id: string;
  company_id: string;
  created_by: string | null;
  position: number;
  inventory_item_id: string | null;
  cat: string;
  description: string;
  qty: number;
  created_at?: string;
  updated_at?: string;
}

export function paymentToRow(p: PaymentRecord, companyId: string, userId: string): PaymentDbRow {
  return {
    id: p.id,
    company_id: companyId,
    created_by: userId,
    quote_id: p.quoteId ?? '',
    customer_name: p.customerName ?? '',
    amount: Number(p.amount ?? 0),
    date: p.date,
    mode: p.mode ?? 'UPI',
    reference: p.reference ?? '',
    milestone: p.milestone ?? 'Advance',
    notes: p.notes ?? '',
    received_by_employee_id: p.receivedByEmployeeId ?? null,
    created_at: p.createdAt || new Date().toISOString(),
  };
}

export function rowToPayment(row: PaymentDbRow): PaymentRecord {
  return {
    id: row.id,
    quoteId: row.quote_id ?? '',
    customerName: row.customer_name ?? '',
    amount: Number(row.amount ?? 0),
    date: row.date,
    mode: (row.mode || 'UPI') as PaymentMode,
    reference: row.reference ?? '',
    milestone: (row.milestone || 'Advance') as PaymentMilestone,
    notes: row.notes ?? '',
    receivedByEmployeeId: row.received_by_employee_id || undefined,
    createdAt: row.created_at,
  };
}

export function dispatchToRow(d: DispatchRecord, companyId: string, userId: string): DispatchDbRow {
  return {
    id: d.id,
    company_id: companyId,
    created_by: userId,
    challan_no: d.challanNo ?? '',
    quote_id: d.quoteId ?? '',
    customer_name: d.customerName ?? '',
    delivery_address: d.deliveryAddress ?? '',
    driver_id: d.driverId ?? null,
    driver_name: d.driverName ?? '',
    driver_mobile: d.driverMobile ?? '',
    vehicle_no: d.vehicleNo ?? '',
    eway_bill_no: d.ewayBillNo ?? '',
    eway_bill_date: d.ewayBillDate ?? '',
    dispatch_date: d.dispatchDate,
    status: d.status ?? 'Ready',
    stock_deducted: Boolean(d.stockDeducted),
    notes: d.notes ?? '',
    created_at: d.createdAt || new Date().toISOString(),
    updated_at: d.updatedAt || new Date().toISOString(),
  };
}

export function dispatchItemsToRows(d: DispatchRecord, companyId: string, userId: string): DispatchItemDbRow[] {
  return (d.items ?? []).map((it, idx) => ({
    id: it.id,
    dispatch_id: d.id,
    company_id: companyId,
    created_by: userId,
    position: idx,
    inventory_item_id: it.inventoryItemId ?? null,
    cat: it.cat ?? '',
    description: it.desc ?? '',
    qty: Number(it.qty ?? 0),
  }));
}

export function rowToDispatch(row: DispatchDbRow, itemRows: DispatchItemDbRow[]): DispatchRecord {
  const items: DispatchLine[] = [...itemRows]
    .sort((a, b) => a.position - b.position)
    .map((ir) => {
      const line: DispatchLine = {
        id: ir.id,
        cat: ir.cat ?? '',
        desc: ir.description ?? '',
        qty: Number(ir.qty ?? 0),
      };
      if (ir.inventory_item_id) line.inventoryItemId = ir.inventory_item_id;
      return line;
    });

  return {
    id: row.id,
    challanNo: row.challan_no ?? '',
    quoteId: row.quote_id ?? '',
    customerName: row.customer_name ?? '',
    deliveryAddress: row.delivery_address ?? '',
    items,
    driverId: row.driver_id || undefined,
    driverName: row.driver_name ?? '',
    driverMobile: row.driver_mobile ?? '',
    vehicleNo: row.vehicle_no ?? '',
    ewayBillNo: row.eway_bill_no ?? '',
    ewayBillDate: row.eway_bill_date ?? '',
    dispatchDate: row.dispatch_date,
    status: (row.status || 'Ready') as DispatchStatus,
    stockDeducted: Boolean(row.stock_deducted),
    notes: row.notes ?? '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function computeNextDispatchNumber(
  existingNumbers: readonly string[],
  prefix = 'DC-',
  fallbackNextNo = 1,
): string {
  return computeNextQuoteNumber(existingNumbers, prefix || 'DC-', fallbackNextNo);
}

/* ---------- Inventory, Movements & Complaints ---------- */

export interface InventoryItemDbRow {
  id: string;
  company_id: string;
  created_by: string | null;
  cat: string;
  name: string;
  brand: string;
  unit: string;
  stock_qty: number;
  reserved_qty: number;
  reorder_level: number;
  unit_price: number;
  created_at?: string;
  updated_at: string;
}

export interface InventoryMovementDbRow {
  id: string;
  company_id: string;
  created_by: string | null;
  item_id: string;
  cat: string;
  type: string;
  delta: number;
  reference_id: string;
  note: string;
  created_at: string;
  updated_at?: string;
}

export interface ComplaintDbRow {
  id: string;
  company_id: string;
  created_by: string | null;
  ticket_no: string;
  customer_name: string;
  mobile: string;
  site_address: string;
  quote_id: string | null;
  dispatch_id: string | null;
  category: string;
  priority: string;
  description: string;
  assigned_employee_id: string | null;
  assigned_user_id: string | null;
  status: string;
  spares_used: DispatchLine[];
  spares_deducted: boolean;
  resolution_notes: string;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

export function inventoryItemToRow(item: InventoryItem, companyId: string, userId: string): InventoryItemDbRow {
  return {
    id: item.id,
    company_id: companyId,
    created_by: userId,
    cat: item.cat ?? '',
    name: item.name ?? '',
    brand: item.brand ?? 'General',
    unit: item.unit ?? 'Nos',
    stock_qty: Math.max(0, Number(item.stockQty ?? 0)),
    reserved_qty: Math.max(0, Number(item.reservedQty ?? 0)),
    reorder_level: Math.max(0, Number(item.reorderLevel ?? 0)),
    unit_price: Math.max(0, Number(item.unitPrice ?? 0)),
    updated_at: item.updatedAt || new Date().toISOString(),
  };
}

export function rowToInventoryItem(row: InventoryItemDbRow): InventoryItem {
  return {
    id: row.id,
    cat: row.cat ?? '',
    name: row.name ?? '',
    brand: row.brand ?? 'General',
    unit: row.unit ?? 'Nos',
    stockQty: Number(row.stock_qty ?? 0),
    reservedQty: Number(row.reserved_qty ?? 0),
    reorderLevel: Number(row.reorder_level ?? 0),
    unitPrice: Number(row.unit_price ?? 0),
    updatedAt: row.updated_at,
  };
}

export function movementToRow(m: InventoryMovement, companyId: string, userId: string): InventoryMovementDbRow {
  return {
    id: m.id,
    company_id: companyId,
    created_by: userId,
    item_id: m.itemId,
    cat: m.cat ?? '',
    type: m.type,
    delta: Number(m.delta ?? 0),
    reference_id: m.referenceId ?? '',
    note: m.note ?? '',
    created_at: m.createdAt || new Date().toISOString(),
  };
}

export function rowToMovement(row: InventoryMovementDbRow): InventoryMovement {
  return {
    id: row.id,
    itemId: row.item_id,
    cat: row.cat ?? '',
    type: row.type as MovementType,
    delta: Number(row.delta ?? 0),
    referenceId: row.reference_id ?? '',
    note: row.note ?? '',
    createdAt: row.created_at,
  };
}

export function complaintToRow(
  c: Complaint,
  companyId: string,
  userId: string,
  assignedUserId?: string | null,
): ComplaintDbRow {
  return {
    id: c.id,
    company_id: companyId,
    created_by: userId,
    ticket_no: c.ticketNo ?? '',
    customer_name: c.customerName ?? '',
    mobile: c.mobile ?? '',
    site_address: c.siteAddress ?? '',
    quote_id: c.quoteId ?? null,
    dispatch_id: c.dispatchId ?? null,
    category: c.category ?? '',
    priority: c.priority ?? 'Medium',
    description: c.description ?? '',
    assigned_employee_id: c.assignedEmployeeId ?? null,
    assigned_user_id: assignedUserId ?? null,
    status: c.status ?? 'Open',
    spares_used: Array.isArray(c.sparesUsed) ? c.sparesUsed : [],
    spares_deducted: Boolean(c.sparesDeducted),
    resolution_notes: c.resolutionNotes ?? '',
    resolved_at: c.resolvedAt ?? null,
    created_at: c.createdAt || new Date().toISOString(),
    updated_at: c.updatedAt || new Date().toISOString(),
  };
}

export function rowToComplaint(row: ComplaintDbRow): Complaint {
  const out: Complaint = {
    id: row.id,
    ticketNo: row.ticket_no ?? '',
    customerName: row.customer_name ?? '',
    mobile: row.mobile ?? '',
    siteAddress: row.site_address ?? '',
    category: row.category ?? '',
    priority: (row.priority || 'Medium') as ComplaintPriority,
    description: row.description ?? '',
    status: (row.status || 'Open') as ComplaintStatus,
    sparesUsed: Array.isArray(row.spares_used) ? row.spares_used : [],
    resolutionNotes: row.resolution_notes ?? '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (row.quote_id) out.quoteId = row.quote_id;
  if (row.dispatch_id) out.dispatchId = row.dispatch_id;
  if (row.assigned_employee_id) out.assignedEmployeeId = row.assigned_employee_id;
  if (row.spares_deducted) out.sparesDeducted = true;
  if (row.resolved_at) out.resolvedAt = row.resolved_at;
  return out;
}

export function computeNextComplaintNumber(
  existingNumbers: readonly string[],
  prefix = 'CMP-',
  fallbackNextNo = 1,
): string {
  return computeNextQuoteNumber(existingNumbers, prefix || 'CMP-', fallbackNextNo);
}

/* ---------- HRMS (Employees, Attendance, Leave Requests, Holidays) ---------- */

export interface EmployeeDbRow {
  id: string;
  company_id: string;
  created_by: string | null;
  profile_id: string | null;
  name: string;
  mobile: string;
  email: string;
  role: string;
  department: string;
  attendance_status: string;
  active: boolean;
  joined_date: string;
  shift: EmployeeShift | null;
  leave_quota: Partial<LeaveQuota> | null;
  created_at: string;
  updated_at?: string;
}

export interface AttendanceDbRow {
  id: string;
  company_id: string;
  created_by: string | null;
  employee_id: string;
  date: string;
  status: string;
  check_in: string | null;
  check_out: string | null;
  notes: string | null;
  linked_lead_id: string | null;
  linked_complaint_id: string | null;
  edited_by: string | null;
  edited_at: string | null;
  edit_history: AttendanceEditLog[];
  created_at: string;
  updated_at: string;
}

export interface LeaveRequestDbRow {
  id: string;
  company_id: string;
  created_by: string | null;
  employee_id: string;
  type: string;
  from_date: string;
  to_date: string;
  days: number;
  reason: string;
  status: string;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  created_at: string;
  updated_at?: string;
}

export interface HolidayDbRow {
  id: string;
  company_id: string;
  created_by: string | null;
  date: string;
  name: string;
  created_at?: string;
  updated_at?: string;
}

export function employeeToRow(
  e: Employee,
  companyId: string,
  userId: string,
  profileId?: string | null,
): EmployeeDbRow {
  return {
    id: e.id,
    company_id: companyId,
    created_by: userId,
    profile_id: profileId ?? null,
    name: e.name ?? '',
    mobile: e.mobile ?? '',
    email: e.email ?? '',
    role: e.role ?? 'Sales',
    department: e.department ?? e.role ?? 'Sales',
    attendance_status: e.attendanceStatus ?? 'Available',
    active: Boolean(e.active),
    joined_date: e.joinedDate,
    shift: e.shift ?? null,
    leave_quota: e.leaveQuota ?? null,
    created_at: e.createdAt || new Date().toISOString(),
  };
}

export function rowToEmployee(row: EmployeeDbRow): Employee {
  const emp: Employee = {
    id: row.id,
    name: row.name ?? '',
    mobile: row.mobile ?? '',
    email: row.email ?? '',
    role: (row.role || 'Sales') as EmployeeRole,
    department: row.department ?? '',
    attendanceStatus: (row.attendance_status || 'Available') as AttendanceStatus,
    active: Boolean(row.active),
    joinedDate: row.joined_date,
    createdAt: row.created_at,
  };
  if (row.shift) emp.shift = row.shift;
  if (row.leave_quota) emp.leaveQuota = row.leave_quota;
  return emp;
}

export function attendanceToRow(a: AttendanceRecord, companyId: string, userId: string): AttendanceDbRow {
  return {
    id: a.id,
    company_id: companyId,
    created_by: userId,
    employee_id: a.employeeId,
    date: a.date,
    status: a.status ?? 'Present',
    check_in: a.checkIn ?? null,
    check_out: a.checkOut ?? null,
    notes: a.notes ?? null,
    linked_lead_id: a.linkedLeadId ?? null,
    linked_complaint_id: a.linkedComplaintId ?? null,
    edited_by: a.editedBy ?? null,
    edited_at: a.editedAt ?? null,
    edit_history: Array.isArray(a.editHistory) ? a.editHistory : [],
    created_at: a.createdAt || new Date().toISOString(),
    updated_at: a.updatedAt || new Date().toISOString(),
  };
}

export function rowToAttendance(row: AttendanceDbRow): AttendanceRecord {
  const out: AttendanceRecord = {
    id: row.id,
    employeeId: row.employee_id,
    date: row.date,
    status: (row.status || 'Present') as AttendanceMark,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (row.check_in) out.checkIn = row.check_in;
  if (row.check_out) out.checkOut = row.check_out;
  if (row.notes) out.notes = row.notes;
  if (row.linked_lead_id) out.linkedLeadId = row.linked_lead_id;
  if (row.linked_complaint_id) out.linkedComplaintId = row.linked_complaint_id;
  if (row.edited_by) out.editedBy = row.edited_by;
  if (row.edited_at) out.editedAt = row.edited_at;
  if (Array.isArray(row.edit_history) && row.edit_history.length > 0) out.editHistory = row.edit_history;
  return out;
}

export function leaveRequestToRow(r: LeaveRequest, companyId: string, userId: string): LeaveRequestDbRow {
  return {
    id: r.id,
    company_id: companyId,
    created_by: userId,
    employee_id: r.employeeId,
    type: r.type,
    from_date: r.fromDate,
    to_date: r.toDate,
    days: Number(r.days),
    reason: r.reason ?? '',
    status: r.status ?? 'Pending',
    decided_by: r.decidedBy ?? null,
    decided_at: r.decidedAt ?? null,
    decision_note: r.decisionNote ?? null,
    created_at: r.createdAt || new Date().toISOString(),
  };
}

export function rowToLeaveRequest(row: LeaveRequestDbRow): LeaveRequest {
  const out: LeaveRequest = {
    id: row.id,
    employeeId: row.employee_id,
    type: row.type as LeaveType,
    fromDate: row.from_date,
    toDate: row.to_date,
    days: Number(row.days),
    reason: row.reason ?? '',
    status: (row.status || 'Pending') as LeaveRequestStatus,
    createdAt: row.created_at,
  };
  if (row.decided_by) out.decidedBy = row.decided_by;
  if (row.decided_at) out.decidedAt = row.decided_at;
  if (row.decision_note) out.decisionNote = row.decision_note;
  return out;
}

export function holidayToRow(h: Holiday, companyId: string, userId: string): HolidayDbRow {
  return {
    id: h.id,
    company_id: companyId,
    created_by: userId,
    date: h.date,
    name: h.name ?? '',
  };
}

export function rowToHoliday(row: HolidayDbRow): Holiday {
  return {
    id: row.id,
    date: row.date,
    name: row.name ?? '',
  };
}
