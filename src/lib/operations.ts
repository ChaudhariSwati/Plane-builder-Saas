import { canAccessRoute, type AppRole } from './auth';
import { addDaysISO, catKey, inr, round2, showDate, todayISO, uid } from './format';
import { collectHrmsNotifications, currentTimeHHMM } from './hrms';
import { quoteTotals } from './pricing';
import { validateEwayBillNo, validateGstin } from './validation';
import type {
  AttendanceRecord,
  CompanyProfile,
  Complaint,
  ComplaintPriority,
  DispatchLine,
  DispatchRecord,
  DispatchStatus,
  Employee,
  FollowUpOutcome,
  Holiday,
  InventoryItem,
  Lead,
  LeaveRequest,
  Party,
  PaymentRecord,
  Quote,
  QuoteStatus,
} from '../types';

export type PaymentStatus = 'Unpaid' | 'Partially Paid' | 'Paid';

export interface QuotePaymentSummary {
  orderTotal: number;
  totalPaid: number;
  balanceDue: number;
  status: PaymentStatus;
}

/* ---------- quotation revisions & saved party directory ---------- */

export function getQuoteGroupId(q: Pick<Quote, 'id' | 'revisionGroupId'>): string {
  return q.revisionGroupId || q.id;
}

export function getQuoteRevisionNo(q: Pick<Quote, 'revisionNo' | 'number'>): number {
  if (typeof q.revisionNo === 'number' && Number.isFinite(q.revisionNo)) return q.revisionNo;
  const m = /\bR(\d+)$/i.exec((q.number || '').trim());
  return m ? Number(m[1]) : 0;
}

/** Returns all quotes belonging to the same revision chain sorted R0 -> R1 -> R2... */
export function getQuoteRevisionChain(quoteId: string, quotes: Quote[]): Quote[] {
  const target = quotes.find((q) => q.id === quoteId);
  if (!target) return [];
  const groupId = getQuoteGroupId(target);
  return quotes
    .filter((q) => getQuoteGroupId(q) === groupId)
    .sort(
      (a, b) =>
        getQuoteRevisionNo(a) - getQuoteRevisionNo(b) || a.createdAt.localeCompare(b.createdAt),
    );
}

/** Returns only the latest revision per quotation group (used by payments, balances, reports, and dashboard). */
export function getLatestRevisionQuotes(quotes: Quote[]): Quote[] {
  const byGroup = new Map<string, Quote>();
  for (const q of quotes) {
    const gid = getQuoteGroupId(q);
    const prev = byGroup.get(gid);
    if (!prev) {
      byGroup.set(gid, q);
      continue;
    }
    const rNew = getQuoteRevisionNo(q);
    const rOld = getQuoteRevisionNo(prev);
    if (rNew > rOld || (rNew === rOld && q.createdAt > prev.createdAt)) {
      byGroup.set(gid, q);
    }
  }
  return Array.from(byGroup.values());
}

/** True when an earlier revision has been superseded by a newer revision. */
export function isQuoteReadOnly(quote: Quote, quotes: Quote[]): boolean {
  if (quote.supersededByQuoteId) return true;
  const chain = getQuoteRevisionChain(quote.id, quotes);
  if (chain.length <= 1) return false;
  return chain[chain.length - 1].id !== quote.id;
}

/** Creates the next revision (Q-0002 R1, R2...) and returns both the new revision and updated previous quotes. */
export function createQuoteRevision(
  source: Quote,
  allQuotes: Quote[],
  nowISO = new Date().toISOString(),
  dateToday = todayISO(),
): { nextQuote: Quote; supersededPrev: Quote } {
  const groupId = getQuoteGroupId(source);
  const chain = getQuoteRevisionChain(source.id, allQuotes);
  const latest = chain[chain.length - 1] ?? source;
  const nextRev = getQuoteRevisionNo(latest) + 1;
  const baseNumber = (latest.number || source.number || 'Q').replace(/\s+R\d+$/i, '').trim();
  const nextNumber = `${baseNumber} R${nextRev}`;

  const nextId = uid();
  const copiedItems = source.items.map((it) => ({ ...structuredClone(it), id: uid() }));
  const nextQuote: Quote = {
    ...structuredClone(source),
    id: nextId,
    number: nextNumber,
    date: dateToday,
    validUntil: addDaysISO(dateToday, 15),
    items: copiedItems,
    status: 'Draft',
    reservedByCat: undefined,
    revisionGroupId: groupId,
    revisionNo: nextRev,
    parentQuoteId: latest.id,
    supersededByQuoteId: undefined,
    createdAt: nowISO,
    updatedAt: nowISO,
  };

  const supersededPrev: Quote = {
    ...latest,
    revisionGroupId: groupId,
    revisionNo: getQuoteRevisionNo(latest),
    supersededByQuoteId: nextId,
    status: latest.status === 'Approved' ? 'Revised' : latest.status,
    updatedAt: nowISO,
  };

  return { nextQuote, supersededPrev };
}

/** Collects deduplicated saved customer parties from past quotes and leads for autocomplete. */
export function collectSavedParties(quotes: Quote[], leads: Lead[]): Party[] {
  const byKey = new Map<string, Party>();
  const add = (p: Party) => {
    const name = p.name.trim();
    const mobile = p.mobile.trim();
    if (!name && !mobile) return;
    const key = `${name.toLowerCase()}|${mobile}`;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, {
        name,
        mobile,
        address: p.address.trim(),
        gstin: p.gstin.trim().toUpperCase(),
      });
      return;
    }
    byKey.set(key, {
      name: prev.name || name,
      mobile: prev.mobile || mobile,
      address: (p.address.trim().length > prev.address.length ? p.address.trim() : prev.address),
      gstin: prev.gstin || p.gstin.trim().toUpperCase(),
    });
  };
  for (const q of quotes) add(q.party);
  for (const l of leads) add(buildPartyFromLead(l));
  return Array.from(byKey.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function filterSavedParties(parties: Party[], query: string, limit = 8): Party[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const digits = q.replace(/\D/g, '');
  const out: Party[] = [];
  for (const p of parties) {
    const nameMatch = p.name.toLowerCase().includes(q);
    const mobMatch = digits ? p.mobile.includes(digits) : p.mobile.toLowerCase().includes(q);
    if (nameMatch || mobMatch) {
      out.push(p);
      if (out.length >= limit) break;
    }
  }
  return out;
}

/** Computes total paid, balance due, and payment status for a single quotation (including payments linked to earlier revisions). */
export function quotePaymentSummary(
  quote: Quote,
  payments: PaymentRecord[],
  allQuotes?: Quote[],
): QuotePaymentSummary {
  const orderTotal = quoteTotals(quote).grand;
  const linkedIds = allQuotes
    ? new Set(getQuoteRevisionChain(quote.id, allQuotes).map((x) => x.id))
    : new Set([quote.id]);
  if (!linkedIds.size) linkedIds.add(quote.id);
  const totalPaid = round2(
    payments.filter((p) => linkedIds.has(p.quoteId)).reduce((sum, p) => sum + Math.max(0, p.amount), 0),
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

  if (quote && quote.status === 'Approved' && !quote.supersededByQuoteId) {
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
      if (item.kind === 'section') continue;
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
    if (qItem.kind === 'section') continue;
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
  category: 'payment' | 'inventory' | 'followup' | 'complaint' | 'attendance' | 'quote';
  severity: 'warn' | 'info' | 'danger';
  title: string;
  detail: string;
  to: string;
  fingerprint: string;
}

export interface CompanySetupItem {
  key: 'name' | 'gstin' | 'bankDetails';
  label: string;
  done: boolean;
  error?: string;
}

export interface CompanySetupStatus {
  complete: boolean;
  items: CompanySetupItem[];
  missingLabels: string[];
  blockMessage: string;
}

/** Checks whether required company details (name, valid GSTIN, bank details) are set for exports. */
export function getCompanySetupStatus(
  profile: Pick<CompanyProfile, 'name' | 'gstin' | 'bankDetails'>,
): CompanySetupStatus {
  const nameDone = Boolean((profile.name ?? '').trim());
  const gstinCheck = validateGstin(profile.gstin, { required: true });
  const bankDone = Boolean((profile.bankDetails ?? '').trim());

  const items: CompanySetupItem[] = [
    { key: 'name', label: 'Company Name', done: nameDone, error: nameDone ? undefined : 'Required' },
    {
      key: 'gstin',
      label: 'Valid GSTIN',
      done: gstinCheck.ok,
      error: gstinCheck.ok ? undefined : gstinCheck.error || 'Required',
    },
    { key: 'bankDetails', label: 'Bank Details', done: bankDone, error: bankDone ? undefined : 'Required' },
  ];
  const missingLabels = items.filter((i) => !i.done).map((i) => i.label);
  const complete = missingLabels.length === 0;
  return {
    complete,
    items,
    missingLabels,
    blockMessage: complete
      ? ''
      : `Complete Company Profile in Settings before exporting (missing: ${missingLabels.join(', ')}).`,
  };
}

/** Collects actionable operational notifications across all CRM modules. */
export function collectNotifications(
  data: {
    leads: Lead[];
    quotes: Quote[];
    payments: PaymentRecord[];
    inventory: InventoryItem[];
    complaints: Complaint[];
    employees?: Employee[];
    attendance?: AttendanceRecord[];
    leaveRequests?: LeaveRequest[];
    holidays?: Holiday[];
  },
  today: string,
  nowISO?: string,
): WorkspaceNotification[] {
  const alerts: WorkspaceNotification[] = [];
  const nowMs = nowISO ? Date.parse(nowISO) : Date.parse(`${today}T23:59:59Z`);

  for (const lead of data.leads) {
    const urgency = followUpUrgency(lead, today);
    if (urgency === 'overdue' || urgency === 'today') {
      alerts.push({
        id: `fu-${lead.id}`,
        category: 'followup',
        severity: urgency === 'overdue' ? 'danger' : 'warn',
        title: urgency === 'overdue' ? `Overdue follow-up: ${lead.customerName}` : `Follow-up today: ${lead.customerName}`,
        detail: `${lead.city || 'No city'} · Due ${showDate(lead.nextFollowUpDate)}`,
        to: `/leads?id=${lead.id}`,
        fingerprint: `fu:${lead.id}:${lead.nextFollowUpDate}:${urgency}`,
      });
    }
  }

  for (const item of data.inventory) {
    if (isLowStock(item)) {
      const avail = availableStock(item);
      alerts.push({
        id: `inv-${item.id}`,
        category: 'inventory',
        severity: avail <= 0 ? 'danger' : 'warn',
        title: `Low stock: ${item.cat}`,
        detail: `${item.name} (${avail} ${item.unit} left, reorder ${item.reorderLevel})`,
        to: '/inventory',
        fingerprint: `inv:${item.id}:${avail}:${item.reorderLevel}`,
      });
    }
  }

  for (const comp of data.complaints) {
    const sla = getComplaintSlaStatus(comp, nowMs);
    if (sla.isOverdue) {
      alerts.push({
        id: `cmp-${comp.id}`,
        category: 'complaint',
        severity: 'danger',
        title: `SLA breached: ${comp.ticketNo} (${comp.priority})`,
        detail: `${comp.customerName} · ${sla.label}`,
        to: '/complaints',
        fingerprint: `cmp:${comp.id}:${comp.priority}:${comp.status}:${sla.deadlineISO}`,
      });
    }
  }

  const latestQuotes = getLatestRevisionQuotes(data.quotes);
  for (const quote of latestQuotes) {
    if (quote.customerResponseStatus === 'accepted' || quote.customerResponseStatus === 'rejected') {
      const accepted = quote.customerResponseStatus === 'accepted';
      const note = (quote.customerResponseNote ?? '').trim();
      alerts.push({
        id: `qresp-${quote.id}`,
        category: 'quote',
        severity: accepted ? 'info' : 'warn',
        title: accepted ? `Quote accepted: ${quote.number}` : `Quote rejected: ${quote.number}`,
        detail: `${quote.party.name || 'Customer'}${note ? ` · "${note}"` : ''}`,
        to: `/quotes/${quote.id}`,
        fingerprint: `qresp:${quote.id}:${quote.customerResponseStatus}:${quote.customerRespondedAt ?? ''}`,
      });
    }
    if (quote.status !== 'Approved') continue;
    const summary = quotePaymentSummary(quote, data.payments, data.quotes);
    if (summary.balanceDue <= 0) continue;
    const dueDate = getQuotePaymentDueDate(quote);
    const overdueDays = quoteOverdueDays(quote, summary.balanceDue, today);
    if (overdueDays > 0) {
      alerts.push({
        id: `pay-${quote.id}`,
        category: 'payment',
        severity: overdueDays > 30 ? 'danger' : 'warn',
        title: `Overdue payment: ${quote.number}`,
        detail: `${quote.party.name || 'Customer'} · ${inr(summary.balanceDue)} (${overdueDays}d overdue, due ${showDate(dueDate)})`,
        to: `/payments?quoteId=${quote.id}`,
        fingerprint: `pay:${quote.id}:${dueDate}:${summary.balanceDue}`,
      });
    }
  }

  if (data.employees && data.employees.length > 0) {
    const nowHHMM = nowISO ? currentTimeHHMM(new Date(nowISO)) : undefined;
    alerts.push(
      ...collectHrmsNotifications(
        {
          employees: data.employees,
          attendance: data.attendance ?? [],
          leaveRequests: data.leaveRequests ?? [],
          holidays: data.holidays ?? [],
        },
        today,
        nowHHMM,
      ),
    );
  }

  return alerts;
}

/** Filters notifications to only routes the given role is allowed to access. */
export function filterNotificationsForRole(
  notifications: WorkspaceNotification[],
  role: AppRole | null | undefined,
): WorkspaceNotification[] {
  return notifications.filter((n) => canAccessRoute(role, n.to));
}

const ALL_NOTIFICATION_TABS: ReadonlyArray<{
  key: WorkspaceNotification['category'];
  label: string;
  route: string;
}> = [
  { key: 'quote', label: 'Quotes', route: '/quotes' },
  { key: 'payment', label: 'Payments', route: '/payments' },
  { key: 'inventory', label: 'Stock', route: '/inventory' },
  { key: 'followup', label: 'Follow-ups', route: '/leads' },
  { key: 'complaint', label: 'SLA', route: '/complaints' },
  { key: 'attendance', label: 'HRMS', route: '/hrms' },
];

/** Returns only the notification category tabs accessible to the given role. */
export function getNotificationTabsForRole(
  role: AppRole | null | undefined,
): Array<{ key: 'all' | WorkspaceNotification['category']; label: string }> {
  return [
    { key: 'all', label: 'All' },
    ...ALL_NOTIFICATION_TABS.filter((t) => canAccessRoute(role, t.route)).map(({ key, label }) => ({ key, label })),
  ];
}

/** Filters out notifications whose current fingerprint has been dismissed. */
export function filterUnreadNotifications(
  notifications: WorkspaceNotification[],
  dismissed: Record<string, string>,
): WorkspaceNotification[] {
  return notifications.filter((n) => dismissed[n.id] !== n.fingerprint);
}

/** Drops stale dismissed fingerprints for notifications that are resolved or changed. */
export function pruneDismissedNotifications(
  notifications: WorkspaceNotification[],
  dismissed: Record<string, string>,
): Record<string, string> {
  const active = new Map(notifications.map((n) => [n.id, n.fingerprint]));
  const next: Record<string, string> = {};
  for (const [id, fp] of Object.entries(dismissed)) {
    if (active.get(id) === fp) next[id] = fp;
  }
  return next;
}

/* ---------- Date utilities ---------- */

/** Returns whole calendar days between fromISO and toISO (toISO - fromISO). */
export function diffDaysISO(fromISO: string, toISO: string): number {
  const a = fromISO.slice(0, 10).split('-').map(Number);
  const b = toISO.slice(0, 10).split('-').map(Number);
  if (a.length !== 3 || b.length !== 3 || a.some((n) => !Number.isFinite(n)) || b.some((n) => !Number.isFinite(n))) {
    return 0;
  }
  const msA = Date.UTC(a[0], a[1] - 1, a[2]);
  const msB = Date.UTC(b[0], b[1] - 1, b[2]);
  return Math.round((msB - msA) / 86_400_000);
}

function addMonthsISO(iso: string, months: number): string {
  const parts = iso.slice(0, 10).split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return iso;
  const targetMonth = parts[1] - 1 + months;
  const year = parts[0] + Math.floor(targetMonth / 12);
  const month = ((targetMonth % 12) + 12) % 12;
  const maxDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const day = Math.min(parts[2], maxDay);
  return new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
}

/* ---------- Payments: due dates, aging, duplicate UTR, WhatsApp reminder ---------- */

export const DEFAULT_PAYMENT_TERM_DAYS = 30;

export function getQuotePaymentDueDate(quote: Pick<Quote, 'date' | 'paymentDueDate'>): string {
  const explicit = quote.paymentDueDate?.trim();
  if (explicit) return explicit;
  return addDaysISO(quote.date, DEFAULT_PAYMENT_TERM_DAYS);
}

export function quoteOverdueDays(
  quote: Pick<Quote, 'date' | 'paymentDueDate'>,
  balanceDue: number,
  today: string,
): number {
  if (balanceDue <= 0) return 0;
  const dueDate = getQuotePaymentDueDate(quote);
  return Math.max(0, diffDaysISO(dueDate, today));
}

export type AgingBucketKey = 'current' | '0-30' | '31-60' | '60+';

export function getAgingBucket(overdueDays: number): AgingBucketKey {
  if (overdueDays <= 0) return 'current';
  if (overdueDays <= 30) return '0-30';
  if (overdueDays <= 60) return '31-60';
  return '60+';
}

export interface AgingBucketStat {
  count: number;
  amount: number;
}

export interface PaymentAgingSummary {
  current: AgingBucketStat;
  bucket0_30: AgingBucketStat;
  bucket31_60: AgingBucketStat;
  bucket60Plus: AgingBucketStat;
  overdueCount: number;
  overdueAmount: number;
}

/** Groups outstanding receivables (excluding Rejected and Paid quotes) into aging buckets. */
export function buildPaymentAgingBuckets(
  rows: Array<{ quote: Quote; summary: QuotePaymentSummary }>,
  today: string,
): PaymentAgingSummary {
  const out: PaymentAgingSummary = {
    current: { count: 0, amount: 0 },
    bucket0_30: { count: 0, amount: 0 },
    bucket31_60: { count: 0, amount: 0 },
    bucket60Plus: { count: 0, amount: 0 },
    overdueCount: 0,
    overdueAmount: 0,
  };
  for (const { quote, summary } of rows) {
    if (quote.status === 'Rejected' || summary.balanceDue <= 0) continue;
    const days = quoteOverdueDays(quote, summary.balanceDue, today);
    const bucket = getAgingBucket(days);
    if (bucket === 'current') {
      out.current.count += 1;
      out.current.amount = round2(out.current.amount + summary.balanceDue);
    } else if (bucket === '0-30') {
      out.bucket0_30.count += 1;
      out.bucket0_30.amount = round2(out.bucket0_30.amount + summary.balanceDue);
      out.overdueCount += 1;
      out.overdueAmount = round2(out.overdueAmount + summary.balanceDue);
    } else if (bucket === '31-60') {
      out.bucket31_60.count += 1;
      out.bucket31_60.amount = round2(out.bucket31_60.amount + summary.balanceDue);
      out.overdueCount += 1;
      out.overdueAmount = round2(out.overdueAmount + summary.balanceDue);
    } else {
      out.bucket60Plus.count += 1;
      out.bucket60Plus.amount = round2(out.bucket60Plus.amount + summary.balanceDue);
      out.overdueCount += 1;
      out.overdueAmount = round2(out.overdueAmount + summary.balanceDue);
    }
  }
  return out;
}

/** Finds existing payment records with the same UTR/reference (case- and space-insensitive). */
export function findDuplicatePaymentReferences(
  payments: PaymentRecord[],
  reference: string,
  excludeId?: string,
): PaymentRecord[] {
  const norm = reference.trim().replace(/\s+/g, '').toUpperCase();
  if (!norm) return [];
  return payments.filter(
    (p) =>
      p.id !== excludeId &&
      p.reference.trim().replace(/\s+/g, '').toUpperCase() === norm,
  );
}

/** Builds a ready-to-copy WhatsApp payment reminder message. */
export function buildWhatsAppPaymentReminder(
  quote: Quote,
  summary: QuotePaymentSummary,
  dueDate: string,
  overdueDays: number,
  companyName?: string,
): string {
  const name = quote.party.name || 'Sir/Madam';
  const sender = companyName ? `\n\nRegards,\n${companyName}` : '';
  const dueLine =
    overdueDays > 0
      ? `Due Date: ${showDate(dueDate)} (*${overdueDays} day${overdueDays === 1 ? '' : 's'} overdue*)`
      : `Due Date: ${showDate(dueDate)}`;
  return (
    `Hello ${name},\n` +
    `This is a gentle reminder for payment against Quotation *${quote.number || 'Draft'}*.\n` +
    `Total Order Value: ${inr(summary.orderTotal)}\n` +
    `Paid So Far: ${inr(summary.totalPaid)}\n` +
    `*Balance Due: ${inr(summary.balanceDue)}*\n` +
    `${dueLine}\n` +
    `Kindly share the payment UTR once transferred.${sender}`
  );
}

/* ---------- Dispatch: status flow, progress, stock warnings, E-Way expiry ---------- */

export const DISPATCH_STATUS_FLOW: readonly DispatchStatus[] = ['Ready', 'Dispatched', 'Delivered'];

export function nextDispatchStatus(current: DispatchStatus): DispatchStatus | null {
  if (current === 'Pending Packing') return 'Ready';
  if (current === 'Ready') return 'Dispatched';
  if (current === 'Dispatched' || current === 'In Transit') return 'Delivered';
  return null;
}

export interface QuoteDispatchProgressRow {
  cat: string;
  desc: string;
  orderedQty: number;
  dispatchedQty: number;
  remainingQty: number;
}

export function quoteDispatchProgress(
  quote: Quote,
  dispatches: DispatchRecord[],
): QuoteDispatchProgressRow[] {
  const sent = dispatchedQtyByCat(quote.id, dispatches);
  const grouped = new Map<string, { cat: string; desc: string; orderedQty: number }>();
  for (const it of quote.items) {
    if (it.kind === 'section') continue;
    const k = catKey(it.cat);
    if (!k) continue;
    const prev = grouped.get(k);
    if (prev) {
      prev.orderedQty = round2(prev.orderedQty + Math.max(0, it.qty));
    } else {
      grouped.set(k, { cat: it.cat, desc: it.desc, orderedQty: Math.max(0, it.qty) });
    }
  }
  return Array.from(grouped.entries()).map(([k, v]) => {
    const dispatchedQty = round2(sent[k] ?? 0);
    return {
      cat: v.cat,
      desc: v.desc,
      orderedQty: v.orderedQty,
      dispatchedQty,
      remainingQty: round2(Math.max(0, v.orderedQty - dispatchedQty)),
    };
  });
}

export interface DispatchStockShortage {
  cat: string;
  desc: string;
  requested: number;
  available: number;
  shortage: number;
}

/** Warns when requested dispatch quantities exceed usable stock (accounting for this quote's own reservation). */
export function checkDispatchStockShortages(
  lines: DispatchLine[],
  inventory: InventoryItem[],
  opts: { quote?: Quote; alreadyDeducted?: boolean } = {},
): DispatchStockShortage[] {
  if (opts.alreadyDeducted) return [];
  const requestedByKey = new Map<string, { cat: string; desc: string; qty: number; inv?: InventoryItem }>();
  for (const line of lines) {
    if (line.qty <= 0) continue;
    const inv =
      (line.inventoryItemId ? inventory.find((i) => i.id === line.inventoryItemId) : undefined) ??
      inventory.find((i) => catKey(i.cat) === catKey(line.cat));
    if (!inv) continue;
    const k = inv.id;
    const prev = requestedByKey.get(k);
    if (prev) prev.qty = round2(prev.qty + line.qty);
    else requestedByKey.set(k, { cat: inv.cat, desc: line.desc || inv.name, qty: line.qty, inv });
  }
  const shortages: DispatchStockShortage[] = [];
  for (const entry of requestedByKey.values()) {
    const inv = entry.inv!;
    const reservedByThisQuote = opts.quote?.reservedByCat?.[catKey(inv.cat)] ?? 0;
    const reservedByOthers = Math.max(0, inv.reservedQty - reservedByThisQuote);
    const usable = Math.max(0, round2(inv.stockQty - reservedByOthers));
    if (entry.qty > usable) {
      shortages.push({
        cat: entry.cat,
        desc: entry.desc,
        requested: entry.qty,
        available: usable,
        shortage: round2(entry.qty - usable),
      });
    }
  }
  return shortages;
}

export interface EwayBillStatus {
  hasNumber: boolean;
  validFormat: boolean;
  error?: string;
  expiresDate: string;
  remainingMs: number;
  isExpired: boolean;
  label: string;
}

function formatDurationCompact(absMs: number): string {
  const totalMins = Math.max(1, Math.floor(absMs / 60_000));
  const days = Math.floor(totalMins / (60 * 24));
  const hours = Math.floor((totalMins % (60 * 24)) / 60);
  const mins = totalMins % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

/** Validates 12-digit E-Way bill number and computes expiry countdown from E-Way bill date. */
export function getEwayBillStatus(
  ewayBillNo: string,
  ewayBillDate: string,
  nowMs = Date.now(),
  validityDays = 1,
): EwayBillStatus {
  const trimmed = ewayBillNo.trim();
  if (!trimmed) {
    return {
      hasNumber: false,
      validFormat: true,
      expiresDate: '',
      remainingMs: 0,
      isExpired: false,
      label: '',
    };
  }
  const check = validateEwayBillNo(trimmed);
  if (!ewayBillDate.trim()) {
    return {
      hasNumber: true,
      validFormat: check.ok,
      error: check.error,
      expiresDate: '',
      remainingMs: 0,
      isExpired: false,
      label: check.ok ? 'Set E-Way date' : check.error || 'Invalid E-Way bill',
    };
  }
  const expiresDate = addDaysISO(ewayBillDate, validityDays);
  const [y, mo, d] = expiresDate.split('-').map(Number);
  const expiryMs = Date.UTC(y, mo - 1, d, 23, 59, 59);
  const remainingMs = expiryMs - nowMs;
  const isExpired = remainingMs < 0;
  const label = isExpired
    ? `Expired ${formatDurationCompact(-remainingMs)} ago`
    : `Expires in ${formatDurationCompact(remainingMs)}`;
  return {
    hasNumber: true,
    validFormat: check.ok,
    error: check.error,
    expiresDate,
    remainingMs,
    isExpired,
    label,
  };
}

/* ---------- Inventory: reorder suggestion & stock value by brand ---------- */

export interface ReorderSuggestion {
  recentDispatched: number;
  avgDailyUsage: number;
  suggestedQty: number;
}

/** Suggests reorder quantity based on recent dispatch velocity vs available stock. */
export function suggestReorderQty(
  item: Pick<InventoryItem, 'id' | 'cat' | 'stockQty' | 'reservedQty' | 'reorderLevel'>,
  dispatches: DispatchRecord[],
  today: string,
  lookbackDays = 30,
  targetDays = 30,
): ReorderSuggestion {
  const cutoff = addDaysISO(today, -lookbackDays);
  const itemKey = catKey(item.cat);
  let recentDispatched = 0;

  for (const d of dispatches) {
    if (!d.dispatchDate || d.dispatchDate < cutoff || d.dispatchDate > today) continue;
    for (const line of d.items) {
      if (line.qty <= 0) continue;
      if (line.inventoryItemId === item.id || (itemKey && catKey(line.cat) === itemKey)) {
        recentDispatched = round2(recentDispatched + line.qty);
      }
    }
  }

  const avgDailyUsage = lookbackDays > 0 ? round2(recentDispatched / lookbackDays) : 0;
  const demandCover = Math.ceil((recentDispatched / Math.max(1, lookbackDays)) * targetDays);
  const targetStock = Math.max(item.reorderLevel, demandCover);
  const avail = availableStock(item);
  const suggestedQty = Math.max(0, Math.ceil(targetStock - avail));

  return { recentDispatched, avgDailyUsage, suggestedQty };
}

export interface BrandStockValueRow {
  brand: string;
  skuCount: number;
  totalUnits: number;
  totalValue: number;
  sharePct: number;
}

/** Aggregates physical stock value grouped by brand. */
export function stockValueByBrand(inventory: InventoryItem[]): BrandStockValueRow[] {
  const map = new Map<string, { brand: string; skuCount: number; totalUnits: number; totalValue: number }>();
  let grandTotal = 0;
  for (const item of inventory) {
    const label = item.brand.trim() || 'General';
    const key = label.toLowerCase();
    const val = round2(item.stockQty * item.unitPrice);
    grandTotal = round2(grandTotal + val);
    const prev = map.get(key);
    if (prev) {
      prev.skuCount += 1;
      prev.totalUnits = round2(prev.totalUnits + item.stockQty);
      prev.totalValue = round2(prev.totalValue + val);
    } else {
      map.set(key, { brand: label, skuCount: 1, totalUnits: item.stockQty, totalValue: val });
    }
  }
  return Array.from(map.values())
    .map((r) => ({
      ...r,
      sharePct: grandTotal > 0 ? Math.round((r.totalValue / grandTotal) * 100) : 0,
    }))
    .sort((a, b) => b.totalValue - a.totalValue || a.brand.localeCompare(b.brand));
}

/* ---------- Complaints: SLA deadline, warranty check, repeat flag, customer update ---------- */

export const COMPLAINT_SLA_HOURS: Record<ComplaintPriority, number> = {
  Critical: 4,
  High: 24,
  Medium: 48,
  Low: 96,
};

export interface ComplaintSlaStatus {
  targetHours: number;
  deadlineISO: string;
  deadlineMs: number;
  remainingMs: number;
  isClosed: boolean;
  isOverdue: boolean;
  label: string;
}

export function getComplaintSlaStatus(
  complaint: Pick<Complaint, 'priority' | 'status' | 'createdAt' | 'resolvedAt'>,
  nowMs = Date.now(),
): ComplaintSlaStatus {
  const targetHours = COMPLAINT_SLA_HOURS[complaint.priority] ?? 48;
  const createdMs = Date.parse(complaint.createdAt);
  const baseMs = Number.isFinite(createdMs) ? createdMs : nowMs;
  const deadlineMs = baseMs + targetHours * 3_600_000;
  const deadlineISO = new Date(deadlineMs).toISOString();
  const isClosed = complaint.status === 'Resolved' || complaint.status === 'Closed';
  if (isClosed) {
    const resolvedMs = complaint.resolvedAt ? Date.parse(complaint.resolvedAt) : NaN;
    const late = Number.isFinite(resolvedMs) && resolvedMs > deadlineMs;
    return {
      targetHours,
      deadlineISO,
      deadlineMs,
      remainingMs: 0,
      isClosed: true,
      isOverdue: false,
      label: late ? 'Resolved after SLA' : 'Resolved within SLA',
    };
  }
  const remainingMs = deadlineMs - nowMs;
  const isOverdue = remainingMs < 0;
  return {
    targetHours,
    deadlineISO,
    deadlineMs,
    remainingMs,
    isClosed: false,
    isOverdue,
    label: isOverdue
      ? `Overdue by ${formatDurationCompact(-remainingMs)}`
      : `${formatDurationCompact(remainingMs)} left`,
  };
}

export interface WarrantyCheckResult {
  status: 'in_warranty' | 'expired' | 'unknown';
  sourceLabel: string;
  startDate: string;
  expiryDate: string;
  daysRemaining: number;
}

export function checkComplaintWarranty(
  complaint: Pick<Complaint, 'quoteId' | 'dispatchId'>,
  quotes: Quote[],
  dispatches: DispatchRecord[],
  today: string,
  warrantyMonths = 12,
): WarrantyCheckResult {
  const disp = complaint.dispatchId ? dispatches.find((d) => d.id === complaint.dispatchId) : undefined;
  const quote =
    (complaint.quoteId ? quotes.find((q) => q.id === complaint.quoteId) : undefined) ??
    (disp?.quoteId ? quotes.find((q) => q.id === disp.quoteId) : undefined);

  let startDate = '';
  let sourceLabel = '';
  if (disp?.dispatchDate) {
    startDate = disp.dispatchDate;
    sourceLabel = `Dispatch ${disp.challanNo}`;
  } else if (quote?.date) {
    startDate = quote.date;
    sourceLabel = `Quote ${quote.number || 'Draft'}`;
  }
  if (!startDate) {
    return {
      status: 'unknown',
      sourceLabel: 'No linked quote/dispatch',
      startDate: '',
      expiryDate: '',
      daysRemaining: 0,
    };
  }
  const expiryDate = addMonthsISO(startDate, warrantyMonths);
  const daysRemaining = diffDaysISO(today, expiryDate);
  return {
    status: daysRemaining >= 0 ? 'in_warranty' : 'expired',
    sourceLabel,
    startDate,
    expiryDate,
    daysRemaining,
  };
}

/** Counts other complaints from the same customer (by mobile or customer name). */
export function getRepeatComplaintCount(
  complaint: Pick<Complaint, 'id' | 'mobile' | 'customerName'>,
  allComplaints: Array<Pick<Complaint, 'id' | 'mobile' | 'customerName'>>,
): number {
  const mob = complaint.mobile.replace(/\D/g, '').slice(-10);
  const name = complaint.customerName.trim().toLowerCase();
  let count = 0;
  for (const other of allComplaints) {
    if (other.id === complaint.id) continue;
    const otherMob = other.mobile.replace(/\D/g, '').slice(-10);
    const otherName = other.customerName.trim().toLowerCase();
    if ((mob && otherMob && mob === otherMob) || (!mob && name && otherName && name === otherName)) {
      count += 1;
    }
  }
  return count;
}

/** Builds a ready-to-copy customer status update message for a complaint ticket. */
export function buildComplaintCustomerUpdate(
  complaint: Complaint,
  slaLabel: string,
  technicianName?: string,
  companyName?: string,
): string {
  const tech = technicianName && technicianName !== 'Unassigned' ? technicianName : 'To be assigned';
  const note = complaint.resolutionNotes.trim()
    ? `\nUpdate: ${complaint.resolutionNotes.trim()}`
    : '';
  const sender = companyName ? `\n\nRegards,\n${companyName}` : '';
  return (
    `Hello ${complaint.customerName},\n` +
    `Service ticket *${complaint.ticketNo}* update:\n` +
    `Issue: ${complaint.category} (${complaint.priority} priority)\n` +
    `Status: *${complaint.status}*\n` +
    `Technician: ${tech}\n` +
    `SLA: ${slaLabel}${note}${sender}`
  );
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
  const latestQuotes = getLatestRevisionQuotes(data.quotes);
  const approved = latestQuotes.filter((q) => q.status === 'Approved');
  const decided = latestQuotes.filter((q) => q.status === 'Approved' || q.status === 'Rejected');
  const winRatePct = decided.length ? Math.round((approved.length / decided.length) * 100) : 0;

  const approvedValue = round2(approved.reduce((sum, q) => sum + quoteTotals(q).grand, 0));
  const totalCollected = round2(data.payments.reduce((sum, p) => sum + Math.max(0, p.amount), 0));
  const totalReceivable = round2(
    approved.reduce((sum, q) => sum + quotePaymentSummary(q, data.payments, data.quotes).balanceDue, 0),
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
    totalQuotes: latestQuotes.length,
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

export interface DashboardData {
  dueFollowUps: Array<{ lead: Lead; urgency: 'overdue' | 'today' }>;
  pendingPayments: Array<{ quote: Quote; summary: QuotePaymentSummary }>;
  totalPendingAmount: number;
  lowStock: InventoryItem[];
  openComplaints: Complaint[];
}

const COMPLAINT_PRIORITY_ORDER: Record<Complaint['priority'], number> = {
  Critical: 0,
  High: 1,
  Medium: 2,
  Low: 3,
};

/** Computes live, consistently sorted operational lists and KPI totals for the Dashboard. */
export function buildDashboardData(
  data: {
    leads: Lead[];
    quotes: Quote[];
    payments: PaymentRecord[];
    inventory: InventoryItem[];
    complaints: Complaint[];
  },
  today: string,
): DashboardData {
  const dueFollowUps = data.leads
    .map((lead) => ({ lead, urgency: followUpUrgency(lead, today) }))
    .filter((x): x is { lead: Lead; urgency: 'overdue' | 'today' } => x.urgency === 'overdue' || x.urgency === 'today')
    .sort((a, b) => a.lead.nextFollowUpDate.localeCompare(b.lead.nextFollowUpDate));

  const latestQuotes = getLatestRevisionQuotes(data.quotes);
  const pendingPayments = latestQuotes
    .filter((q) => q.status !== 'Rejected')
    .map((quote) => ({ quote, summary: quotePaymentSummary(quote, data.payments, data.quotes) }))
    .filter((x) => x.summary.balanceDue > 0)
    .sort((a, b) => b.summary.balanceDue - a.summary.balanceDue);

  const totalPendingAmount = round2(pendingPayments.reduce((sum, x) => sum + x.summary.balanceDue, 0));

  const lowStock = data.inventory
    .filter(isLowStock)
    .sort((a, b) => availableStock(a) - availableStock(b) || a.name.localeCompare(b.name));

  const openComplaints = data.complaints
    .filter((c) => c.status !== 'Resolved' && c.status !== 'Closed')
    .sort(
      (a, b) =>
        (COMPLAINT_PRIORITY_ORDER[a.priority] ?? 9) - (COMPLAINT_PRIORITY_ORDER[b.priority] ?? 9) ||
        b.createdAt.localeCompare(a.createdAt),
    );

  return {
    dueFollowUps,
    pendingPayments,
    totalPendingAmount,
    lowStock,
    openComplaints,
  };
}

export interface DailyActivityPoint {
  date: string;
  label: string;
  collected: number;
  quoted: number;
  followUps: number;
}

export interface PipelineSlice {
  status: QuoteStatus;
  count: number;
  amount: number;
}

export interface DashboardAnalytics {
  dailyTrend: DailyActivityPoint[];
  quotePipeline: PipelineSlice[];
  leadBreakdown: { overdue: number; today: number; upcoming: number; closed: number };
  receivables: { collected: number; pending: number; collectionRatePct: number };
  stockHealth: { healthy: number; low: number; outOfStock: number; total: number };
  complaintPriority: { critical: number; high: number; medium: number; low: number; total: number };
}

function addUtcDays(isoDate: string, deltaDays: number): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return isoDate;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
  return dt.toISOString().slice(0, 10);
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function shortDayLabel(isoDate: string): string {
  const [, mm, dd] = isoDate.split('-').map(Number);
  if (!mm || !dd) return isoDate;
  return `${dd} ${SHORT_MONTHS[mm - 1] ?? ''}`.trim();
}

/** Builds time-series, pipeline, receivables, stock health, and complaint priority datasets for Dashboard charts. */
export function buildDashboardAnalytics(
  data: {
    leads: Lead[];
    quotes: Quote[];
    payments: PaymentRecord[];
    inventory: InventoryItem[];
    complaints: Complaint[];
  },
  today: string,
  days = 7,
): DashboardAnalytics {
  const dateMap = new Map<string, DailyActivityPoint>();
  const dayDates: string[] = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = addUtcDays(today, -i);
    dayDates.push(d);
    dateMap.set(d, { date: d, label: shortDayLabel(d), collected: 0, quoted: 0, followUps: 0 });
  }

  for (const pay of data.payments) {
    const slot = dateMap.get((pay.date || '').slice(0, 10));
    if (slot) slot.collected = round2(slot.collected + Math.max(0, pay.amount));
  }

  const latestQuotes = getLatestRevisionQuotes(data.quotes);
  for (const q of latestQuotes) {
    if (q.status === 'Rejected') continue;
    const d = (q.date || q.createdAt || '').slice(0, 10);
    const slot = dateMap.get(d);
    if (slot) slot.quoted = round2(slot.quoted + quoteTotals(q).grand);
  }

  const leadBreakdown = { overdue: 0, today: 0, upcoming: 0, closed: 0 };
  for (const lead of data.leads) {
    const u = followUpUrgency(lead, today);
    if (u === 'overdue') leadBreakdown.overdue += 1;
    else if (u === 'today') leadBreakdown.today += 1;
    else if (u === 'upcoming') leadBreakdown.upcoming += 1;
    else leadBreakdown.closed += 1;

    for (const log of lead.followUpLogs) {
      const slot = dateMap.get((log.createdAt || log.date || '').slice(0, 10));
      if (slot) slot.followUps += 1;
    }
  }

  const pipelineMap: Record<QuoteStatus, PipelineSlice> = {
    Draft: { status: 'Draft', count: 0, amount: 0 },
    Sent: { status: 'Sent', count: 0, amount: 0 },
    Revised: { status: 'Revised', count: 0, amount: 0 },
    Approved: { status: 'Approved', count: 0, amount: 0 },
    Rejected: { status: 'Rejected', count: 0, amount: 0 },
  };
  let activeBalanceDue = 0;
  for (const q of latestQuotes) {
    const st: QuoteStatus = q.status ?? 'Draft';
    const slot = pipelineMap[st] ?? pipelineMap.Draft;
    slot.count += 1;
    slot.amount = round2(slot.amount + quoteTotals(q).grand);
    if (st !== 'Rejected') {
      activeBalanceDue = round2(activeBalanceDue + quotePaymentSummary(q, data.payments, data.quotes).balanceDue);
    }
  }

  const collected = round2(data.payments.reduce((sum, p) => sum + Math.max(0, p.amount), 0));
  const pending = activeBalanceDue;
  const totalExposure = collected + pending;
  const collectionRatePct = totalExposure > 0 ? Math.round((collected / totalExposure) * 100) : 0;

  const stockHealth = { healthy: 0, low: 0, outOfStock: 0, total: data.inventory.length };
  for (const item of data.inventory) {
    const avail = availableStock(item);
    if (avail <= 0) stockHealth.outOfStock += 1;
    else if (isLowStock(item)) stockHealth.low += 1;
    else stockHealth.healthy += 1;
  }

  const complaintPriority = { critical: 0, high: 0, medium: 0, low: 0, total: 0 };
  for (const c of data.complaints) {
    if (c.status === 'Resolved' || c.status === 'Closed') continue;
    complaintPriority.total += 1;
    if (c.priority === 'Critical') complaintPriority.critical += 1;
    else if (c.priority === 'High') complaintPriority.high += 1;
    else if (c.priority === 'Medium') complaintPriority.medium += 1;
    else complaintPriority.low += 1;
  }

  return {
    dailyTrend: dayDates.map((d) => dateMap.get(d)!),
    quotePipeline: Object.values(pipelineMap),
    leadBreakdown,
    receivables: { collected, pending, collectionRatePct },
    stockHealth,
    complaintPriority,
  };
}
