import { catKey, round2, uid } from './format';
import { quoteTotals } from './pricing';
import type {
  Complaint,
  DispatchLine,
  DispatchRecord,
  Employee,
  FollowUpOutcome,
  InventoryItem,
  Lead,
  Party,
  PaymentRecord,
  Quote,
} from '../types';

export type PaymentStatus = 'Unpaid' | 'Partially Paid' | 'Paid';

export interface QuotePaymentSummary {
  orderTotal: number;
  totalPaid: number;
  balanceDue: number;
  status: PaymentStatus;
}

/** Computes total paid, balance due, and payment status for a single quotation. */
export function quotePaymentSummary(quote: Quote, payments: PaymentRecord[]): QuotePaymentSummary {
  const orderTotal = quoteTotals(quote).grand;
  const totalPaid = round2(
    payments.filter((p) => p.quoteId === quote.id).reduce((sum, p) => sum + Math.max(0, p.amount), 0),
  );
  const balanceDue = round2(Math.max(0, orderTotal - totalPaid));
  const status: PaymentStatus =
    totalPaid <= 0 ? 'Unpaid' : balanceDue <= 0 ? 'Paid' : 'Partially Paid';
  return { orderTotal, totalPaid, balanceDue, status };
}

/** Returns unreserved stock available for dispatch or spares. */
export function availableStock(item: Pick<InventoryItem, 'stockQty' | 'reservedQty'>): number {
  return Math.max(0, item.stockQty - item.reservedQty);
}

/** True when available stock is at or below reorder threshold. */
export function isLowStock(item: Pick<InventoryItem, 'stockQty' | 'reservedQty' | 'reorderLevel'>): boolean {
  return availableStock(item) <= item.reorderLevel;
}

/** Applies a stock delta without allowing negative physical stock. */
export function applyInventoryDelta(item: InventoryItem, delta: number, nowISO = new Date().toISOString()): InventoryItem {
  return {
    ...item,
    stockQty: Math.max(0, round2(item.stockQty + delta)),
    updatedAt: nowISO,
  };
}

/**
 * Reconciles inventory reservations for a quote when it is Approved, modified,
 * dispatched, rejected, or deleted.
 */
export function reconcileQuoteStockReservation(
  quote: Quote | null,
  prevReservedByCat: Record<string, number> | undefined,
  dispatches: DispatchRecord[],
  inventory: InventoryItem[],
  nowISO = new Date().toISOString(),
): { updatedInventory: InventoryItem[]; nextReservedByCat: Record<string, number> } {
  const prev = prevReservedByCat ?? {};
  const next: Record<string, number> = {};
  const invCats = new Set(inventory.map((i) => catKey(i.cat)));

  if (quote && quote.status === 'Approved') {
    const deductedByCat: Record<string, number> = {};
    for (const d of dispatches) {
      if (d.quoteId !== quote.id || !d.stockDeducted) continue;
      for (const line of d.items) {
        const k = catKey(line.cat);
        if (k) deductedByCat[k] = (deductedByCat[k] ?? 0) + Math.max(0, line.qty);
      }
    }

    const quotedByCat: Record<string, number> = {};
    for (const item of quote.items) {
      const k = catKey(item.cat);
      if (k && invCats.has(k)) quotedByCat[k] = (quotedByCat[k] ?? 0) + Math.max(0, item.qty);
    }

    for (const [k, qty] of Object.entries(quotedByCat)) {
      const remaining = round2(Math.max(0, qty - (deductedByCat[k] ?? 0)));
      if (remaining > 0) next[k] = remaining;
    }
  }

  const allCats = new Set([...Object.keys(prev), ...Object.keys(next)]);
  const deltaByCat: Record<string, number> = {};
  for (const k of allCats) {
    const d = round2((next[k] ?? 0) - (prev[k] ?? 0));
    if (d !== 0) deltaByCat[k] = d;
  }

  const updatedInventory: InventoryItem[] = [];
  for (const item of inventory) {
    const d = deltaByCat[catKey(item.cat)];
    if (!d) continue;
    updatedInventory.push({
      ...item,
      reservedQty: Math.max(0, round2(item.reservedQty + d)),
      updatedAt: nowISO,
    });
  }

  return { updatedInventory, nextReservedByCat: next };
}

export type FollowUpUrgency = 'overdue' | 'today' | 'upcoming' | 'none';

/** Classifies a lead's next follow-up date relative to today (YYYY-MM-DD). */
export function followUpUrgency(lead: Pick<Lead, 'nextFollowUpDate' | 'status'>, today: string): FollowUpUrgency {
  if (!lead.nextFollowUpDate || lead.status === 'Won' || lead.status === 'Lost') return 'none';
  if (lead.nextFollowUpDate < today) return 'overdue';
  if (lead.nextFollowUpDate === today) return 'today';
  return 'upcoming';
}

/** Returns an updated lead with a rescheduled follow-up date and appended audit log. */
export function rescheduleFollowUp(
  lead: Lead,
  newDate: string,
  note: string,
  byEmployeeId?: string,
  nowISO = new Date().toISOString(),
): Lead {
  const log = {
    id: uid(),
    date: newDate,
    action: 'Rescheduled' as const,
    outcome: 'Rescheduled' as const,
    note: note.trim() || `Rescheduled to ${newDate}`,
    byEmployeeId,
    createdAt: nowISO,
  };
  return {
    ...lead,
    nextFollowUpDate: newDate,
    status: lead.status === 'New' ? 'Follow-Up Scheduled' : lead.status,
    followUpLogs: [log, ...lead.followUpLogs],
    updatedAt: nowISO,
  };
}

/** Marks the active follow-up complete and optionally schedules the next follow-up date. */
export function markFollowUpDone(
  lead: Lead,
  outcome: FollowUpOutcome,
  note: string,
  nextDate = '',
  byEmployeeId?: string,
  nowISO = new Date().toISOString(),
): Lead {
  const log = {
    id: uid(),
    date: lead.nextFollowUpDate || nowISO.slice(0, 10),
    action: 'Completed' as const,
    outcome,
    note: note.trim() || outcome,
    byEmployeeId,
    createdAt: nowISO,
  };
  let nextStatus = lead.status;
  if (outcome === 'Lost') nextStatus = 'Lost';
  else if (outcome === 'Site Visit Needed') nextStatus = 'Site Visit Scheduled';
  else if (nextDate && nextStatus === 'New') nextStatus = 'Follow-Up Scheduled';
  else if (nextStatus === 'New') nextStatus = 'Contacted';

  return {
    ...lead,
    nextFollowUpDate: outcome === 'Lost' ? '' : nextDate,
    status: nextStatus,
    followUpLogs: [log, ...lead.followUpLogs],
    updatedAt: nowISO,
  };
}

/** Builds a quotation Party record from a Lead without losing address/location details. */
export function buildPartyFromLead(lead: Lead): Party {
  const locationParts = [lead.address, lead.city, lead.district, lead.state, lead.pincode]
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    name: lead.customerName.trim(),
    mobile: lead.mobile.trim(),
    address: locationParts.join(', '),
    gstin: '',
  };
}

/** Aggregates quantities already dispatched for a given quotation by normalised Cat No. */
export function dispatchedQtyByCat(quoteId: string, dispatches: DispatchRecord[]): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const d of dispatches) {
    if (d.quoteId !== quoteId) continue;
    for (const line of d.items) {
      const k = catKey(line.cat);
      if (!k) continue;
      totals[k] = (totals[k] ?? 0) + line.qty;
    }
  }
  return totals;
}

/** Builds dispatch lines for items from a quote that have not yet been fully dispatched. */
export function remainingQuoteItemsToDispatch(
  quote: Quote,
  dispatches: DispatchRecord[],
  inventory: InventoryItem[],
): DispatchLine[] {
  const sent = dispatchedQtyByCat(quote.id, dispatches);
  const invByCat = new Map<string, InventoryItem>();
  for (const item of inventory) invByCat.set(catKey(item.cat), item);

  const lines: DispatchLine[] = [];
  for (const qItem of quote.items) {
    const key = catKey(qItem.cat);
    const alreadySent = sent[key] ?? 0;
    const remaining = Math.max(0, qItem.qty - alreadySent);
    if (remaining <= 0) continue;
    lines.push({
      id: uid(),
      inventoryItemId: invByCat.get(key)?.id,
      cat: qItem.cat,
      desc: qItem.desc,
      qty: remaining,
    });
  }
  return lines;
}

export interface GlobalSearchHit {
  kind: 'Lead' | 'Quote' | 'Dispatch' | 'Complaint' | 'Employee';
  id: string;
  title: string;
  subtitle: string;
  to: string;
}

/** Searches leads, quotes, dispatches, complaints, and employees in one pass. */
export function searchWorkspace(
  query: string,
  data: {
    leads: Lead[];
    quotes: Quote[];
    dispatches: DispatchRecord[];
    complaints: Complaint[];
    employees: Employee[];
  },
  limit = 12,
): GlobalSearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const hits: GlobalSearchHit[] = [];

  for (const lead of data.leads) {
    const hay = [lead.customerName, lead.mobile, lead.alternateMobile, lead.city, lead.email].join(' ').toLowerCase();
    if (hay.includes(q)) {
      hits.push({
        kind: 'Lead',
        id: lead.id,
        title: lead.customerName,
        subtitle: `${lead.mobile} · ${lead.city} (${lead.status})`,
        to: `/leads?id=${lead.id}`,
      });
    }
  }
  for (const quote of data.quotes) {
    const hay = [quote.number, quote.party.name, quote.party.mobile, quote.party.address, ...quote.items.map((i) => i.cat)].join(' ').toLowerCase();
    if (hay.includes(q)) {
      hits.push({
        kind: 'Quote',
        id: quote.id,
        title: `${quote.number || 'Draft'} — ${quote.party.name || 'Unnamed'}`,
        subtitle: quote.party.mobile || `${quote.items.length} items`,
        to: `/quotes/${quote.id}`,
      });
    }
  }
  for (const disp of data.dispatches) {
    const hay = [disp.challanNo, disp.customerName, disp.deliveryAddress, disp.driverName, disp.driverMobile, disp.ewayBillNo].join(' ').toLowerCase();
    if (hay.includes(q)) {
      hits.push({
        kind: 'Dispatch',
        id: disp.id,
        title: `${disp.challanNo} — ${disp.customerName}`,
        subtitle: `${disp.status}${disp.ewayBillNo ? ` · E-Way ${disp.ewayBillNo}` : ''}`,
        to: '/dispatch',
      });
    }
  }
  for (const comp of data.complaints) {
    const hay = [comp.ticketNo, comp.customerName, comp.mobile, comp.siteAddress, comp.category, comp.description].join(' ').toLowerCase();
    if (hay.includes(q)) {
      hits.push({
        kind: 'Complaint',
        id: comp.id,
        title: `${comp.ticketNo} — ${comp.customerName}`,
        subtitle: `${comp.priority} · ${comp.status}`,
        to: '/complaints',
      });
    }
  }
  for (const emp of data.employees) {
    const hay = [emp.name, emp.mobile, emp.role, emp.department].join(' ').toLowerCase();
    if (hay.includes(q)) {
      hits.push({
        kind: 'Employee',
        id: emp.id,
        title: emp.name,
        subtitle: `${emp.role} · ${emp.mobile}`,
        to: '/hrms',
      });
    }
  }

  return hits.slice(0, limit);
}

export interface WorkspaceNotification {
  id: string;
  severity: 'warn' | 'info' | 'danger';
  title: string;
  detail: string;
  to: string;
}

/** Collects actionable operational notifications across all CRM modules. */
export function collectNotifications(
  data: {
    leads: Lead[];
    quotes: Quote[];
    payments: PaymentRecord[];
    inventory: InventoryItem[];
    complaints: Complaint[];
  },
  today: string,
): WorkspaceNotification[] {
  const alerts: WorkspaceNotification[] = [];

  for (const lead of data.leads) {
    const urgency = followUpUrgency(lead, today);
    if (urgency === 'overdue' || urgency === 'today') {
      alerts.push({
        id: `fu-${lead.id}`,
        severity: urgency === 'overdue' ? 'danger' : 'warn',
        title: urgency === 'overdue' ? `Overdue follow-up: ${lead.customerName}` : `Follow-up today: ${lead.customerName}`,
        detail: `${lead.city} · Due ${lead.nextFollowUpDate}`,
        to: `/leads?id=${lead.id}`,
      });
    }
    for (const visit of lead.siteVisits) {
      if (visit.status === 'Scheduled' && visit.scheduledDate <= today) {
        alerts.push({
          id: `sv-${visit.id}`,
          severity: 'info',
          title: `Site visit scheduled: ${lead.customerName}`,
          detail: `${visit.scheduledDate} ${visit.scheduledTime || ''} · ${visit.address || lead.city}`.trim(),
          to: `/leads?id=${lead.id}`,
        });
      }
    }
  }

  for (const item of data.inventory) {
    if (isLowStock(item)) {
      alerts.push({
        id: `inv-${item.id}`,
        severity: 'warn',
        title: `Low stock: ${item.cat}`,
        detail: `${item.name} (${availableStock(item)} ${item.unit} left)`,
        to: '/inventory',
      });
    }
  }

  for (const comp of data.complaints) {
    if (comp.status !== 'Resolved' && comp.status !== 'Closed' && (comp.priority === 'High' || comp.priority === 'Critical')) {
      alerts.push({
        id: `cmp-${comp.id}`,
        severity: 'danger',
        title: `${comp.priority} complaint: ${comp.ticketNo}`,
        detail: `${comp.customerName} · ${comp.category}`,
        to: '/complaints',
      });
    }
  }

  for (const quote of data.quotes) {
    if (quote.status !== 'Approved') continue;
    const summary = quotePaymentSummary(quote, data.payments);
    if (summary.balanceDue > 0) {
      alerts.push({
        id: `pay-${quote.id}`,
        severity: 'info',
        title: `Payment pending: ${quote.number}`,
        detail: `${quote.party.name || 'Customer'} · Due ₹${summary.balanceDue.toLocaleString('en-IN')}`,
        to: '/payments',
      });
    }
  }

  return alerts;
}

export interface ReportsSummary {
  totalLeads: number;
  overdueFollowUps: number;
  scheduledSiteVisits: number;
  totalQuotes: number;
  approvedQuotes: number;
  winRatePct: number;
  approvedValue: number;
  totalCollected: number;
  totalReceivable: number;
  lowStockCount: number;
  inventoryValue: number;
  totalDispatches: number;
  deliveredDispatches: number;
  openComplaints: number;
  resolvedComplaints: number;
  activeEmployees: number;
}

/** Aggregates cross-module KPIs for the Reports dashboard. */
export function buildReportsSummary(
  data: {
    leads: Lead[];
    quotes: Quote[];
    payments: PaymentRecord[];
    inventory: InventoryItem[];
    dispatches: DispatchRecord[];
    complaints: Complaint[];
    employees: Employee[];
  },
  today: string,
): ReportsSummary {
  const overdueFollowUps = data.leads.filter((l) => followUpUrgency(l, today) === 'overdue').length;
  const scheduledSiteVisits = data.leads.reduce(
    (sum, l) => sum + l.siteVisits.filter((v) => v.status === 'Scheduled').length,
    0,
  );
  const approved = data.quotes.filter((q) => q.status === 'Approved');
  const decided = data.quotes.filter((q) => q.status === 'Approved' || q.status === 'Rejected');
  const winRatePct = decided.length ? Math.round((approved.length / decided.length) * 100) : 0;

  const approvedValue = round2(approved.reduce((sum, q) => sum + quoteTotals(q).grand, 0));
  const totalCollected = round2(data.payments.reduce((sum, p) => sum + Math.max(0, p.amount), 0));
  const totalReceivable = round2(
    approved.reduce((sum, q) => sum + quotePaymentSummary(q, data.payments).balanceDue, 0),
  );

  const lowStockCount = data.inventory.filter(isLowStock).length;
  const inventoryValue = round2(data.inventory.reduce((sum, i) => sum + i.stockQty * i.unitPrice, 0));

  const deliveredDispatches = data.dispatches.filter((d) => d.status === 'Delivered').length;
  const resolvedComplaints = data.complaints.filter((c) => c.status === 'Resolved' || c.status === 'Closed').length;
  const openComplaints = data.complaints.length - resolvedComplaints;
  const activeEmployees = data.employees.filter((e) => e.active).length;

  return {
    totalLeads: data.leads.length,
    overdueFollowUps,
    scheduledSiteVisits,
    totalQuotes: data.quotes.length,
    approvedQuotes: approved.length,
    winRatePct,
    approvedValue,
    totalCollected,
    totalReceivable,
    lowStockCount,
    inventoryValue,
    totalDispatches: data.dispatches.length,
    deliveredDispatches,
    openComplaints,
    resolvedComplaints,
    activeEmployees,
  };
}
