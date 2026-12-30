/**
 * Storage layer. Everything the app saves goes through this file.
 *
 * Uses IndexedDB in the browser (works offline, no server needed).
 * Preserves existing `quotedesk` v1 stores (`kv`, `priceItems`, `quotes`)
 * while adding v2 operational stores (`leads`, `payments`, `inventory`,
 * `movements`, `dispatches`, `complaints`, `employees`).
 */
import type {
  CompanyProfile,
  Complaint,
  Customer,
  DispatchRecord,
  Employee,
  AttendanceRecord,
  Holiday,
  InventoryItem,
  InventoryMovement,
  Lead,
  LeaveRequest,
  PaymentRecord,
  PriceListMeta,
  PriceRow,
  PublicQuotePayload,
  Quote,
  QuoteShareLink,
  SalesOrder,
} from '../types';
import { assertValidLeadContact } from '../lib/leadValidation';
import { buildCompanyShareSnapshot, generateShareToken } from '../lib/quoteShare';
import { supabase } from '../lib/supabase';
import {
  attendanceToRow,
  complaintToRow,
  computeNextComplaintNumber,
  computeNextDispatchNumber,
  computeNextOrderNumber,
  computeNextQuoteNumber,
  customerToRow,
  dispatchItemsToRows,
  dispatchToRow,
  employeeToRow,
  holidayToRow,
  inventoryItemToRow,
  leadToRow,
  leaveRequestToRow,
  movementToRow,
  paymentToRow,
  quoteItemsToRows,
  quoteToRow,
  rowToAttendance,
  rowToComplaint,
  rowToCustomer,
  rowToDispatch,
  rowToEmployee,
  rowToHoliday,
  rowToInventoryItem,
  rowToLead,
  rowToLeaveRequest,
  rowToMovement,
  rowToPayment,
  rowToQuote,
  rowToSalesOrder,
  salesOrderToRow,
  type AttendanceDbRow,
  type ComplaintDbRow,
  type CustomerDbRow,
  type DispatchDbRow,
  type DispatchItemDbRow,
  type EmployeeDbRow,
  type HolidayDbRow,
  type InventoryItemDbRow,
  type InventoryMovementDbRow,
  type LeadDbRow,
  type LeaveRequestDbRow,
  type PaymentDbRow,
  type QuoteDbRow,
  type QuoteItemDbRow,
  type SalesOrderDbRow,
} from '../lib/supabaseMappers';
const DB_NAME = 'quotedesk';
const DB_VERSION = 3;
const STORES = [
  'kv',
  'priceItems',
  'quotes',
  'leads',
  'payments',
  'inventory',
  'movements',
  'dispatches',
  'complaints',
  'employees',
  'attendance',
] as const;
type StoreName = (typeof STORES)[number];

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function tx<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const get = <T>(store: StoreName, key: string) => tx<T | undefined>(store, 'readonly', (s) => s.get(key));
const put = (store: StoreName, key: string, value: unknown) => tx(store, 'readwrite', (s) => s.put(value, key));
const del = (store: StoreName, key: string) => tx(store, 'readwrite', (s) => s.delete(key));
const all = <T>(store: StoreName) => tx<T[]>(store, 'readonly', (s) => s.getAll());

async function loadSorted<T extends { createdAt: string }>(store: StoreName): Promise<T[]> {
  const rows = await all<T>(store);
  return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/* ---------- company profile ---------- */
export const defaultProfile: CompanyProfile = {
  name: '',
  address: '',
  phone: '',
  email: '',
  gstin: '',
  logo: '',
  terms: 'Prices are as per the manufacturer MRP list mentioned.\nGST extra as applicable.\nValidity: 15 days from the date of quotation.\nPayment: 100% against delivery.\nDelivery: subject to stock availability.',
  bankDetails: '',
  quotePrefix: 'Q-',
  nextQuoteNo: 1,
  defaultGst: 18,
  planName: 'Pro plan',
  dispatchPrefix: 'DC-',
  nextDispatchNo: 1,
  complaintPrefix: 'CMP-',
  nextComplaintNo: 1,
};

export async function loadProfile(): Promise<CompanyProfile> {
  return { ...defaultProfile, ...((await get<CompanyProfile>('kv', 'profile')) ?? {}) };
}
export const saveProfile = (p: CompanyProfile) => put('kv', 'profile', p);

/* ---------- price lists ---------- */
export async function loadListMetas(): Promise<PriceListMeta[]> {
  return (await get<PriceListMeta[]>('kv', 'priceLists')) ?? [];
}
export const saveListMetas = (lists: PriceListMeta[]) => put('kv', 'priceLists', lists);
export const loadListItems = async (id: string) => (await get<PriceRow[]>('priceItems', id)) ?? [];
export const saveListItems = (id: string, rows: PriceRow[]) => put('priceItems', id, rows);
export const deleteListItems = (id: string) => del('priceItems', id);

/* ---------- Supabase context helper (Leads & Quotes) ---------- */
interface SupabaseUserCtx {
  companyId: string;
  userId: string;
  role: string;
}

let cachedCtx: SupabaseUserCtx | null = null;

/** Keeps current authenticated user/company context cached for storage calls. */
export function setStorageAuthContext(ctx: SupabaseUserCtx | null): void {
  cachedCtx = ctx;
}

async function requireSupabaseCtx(): Promise<SupabaseUserCtx> {
  if (!supabase) {
    throw new Error('Supabase is not configured. Check VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.');
  }
  if (cachedCtx) return cachedCtx;

  const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
  if (sessionErr || !sessionData.session?.user) {
    throw new Error('Please sign in to access company leads and quotations.');
  }
  const userId = sessionData.session.user.id;
  const { data: prof, error: profErr } = await supabase
    .from('profiles')
    .select('company_id, role, active')
    .eq('id', userId)
    .maybeSingle();

  if (profErr || !prof || !prof.active) {
    throw new Error(profErr?.message || 'Active company profile not found.');
  }
  cachedCtx = {
    companyId: String(prof.company_id),
    userId,
    role: String(prof.role),
  };
  return cachedCtx;
}

function formatSupabaseError(err: { code?: string; message?: string }, fallback: string): Error {
  if (err.code === '23505') {
    return new Error('A record with this number already exists for your company.');
  }
  if (err.code === '42501') {
    return new Error('Permission denied: your role does not allow modifying this record.');
  }
  return new Error(err.message || fallback);
}

/* ---------- quotations (Supabase: quotes + quote_items) ---------- */
export const loadLocalQuotes = () => loadSorted<Quote>('quotes');

export async function loadQuotes(): Promise<Quote[]> {
  const ctx = await requireSupabaseCtx();
  const { data: qRows, error: qErr } = await supabase!
    .from('quotes')
    .select('*')
    .eq('company_id', ctx.companyId)
    .order('created_at', { ascending: false });
  if (qErr) throw formatSupabaseError(qErr, 'Failed to load quotations.');

  const quotesList = (qRows as QuoteDbRow[]) ?? [];
  if (!quotesList.length) return [];

  const { data: iRows, error: iErr } = await supabase!
    .from('quote_items')
    .select('*')
    .eq('company_id', ctx.companyId)
    .order('position', { ascending: true });
  if (iErr) throw formatSupabaseError(iErr, 'Failed to load quotation line items.');

  const itemsByQuote = new Map<string, QuoteItemDbRow[]>();
  for (const row of (iRows as QuoteItemDbRow[]) ?? []) {
    const arr = itemsByQuote.get(row.quote_id) ?? [];
    arr.push(row);
    itemsByQuote.set(row.quote_id, arr);
  }

  return quotesList.map((qr) => rowToQuote(qr, itemsByQuote.get(qr.id) ?? []));
}

export async function saveQuote(q: Quote, companyGstin?: string): Promise<void> {
  const ctx = await requireSupabaseCtx();
  const qRow = quoteToRow(q, ctx.companyId, ctx.userId, companyGstin);
  const { error: qErr } = await supabase!.from('quotes').upsert(qRow, { onConflict: 'id' });
  if (qErr) throw formatSupabaseError(qErr, 'Failed to save quotation.');

  const itemRows = quoteItemsToRows(q, ctx.companyId, ctx.userId);
  const keepIds = itemRows.map((it) => it.id);

  // Remove items deleted from the quotation
  const { data: existingItems, error: listErr } = await supabase!
    .from('quote_items')
    .select('id')
    .eq('quote_id', q.id)
    .eq('company_id', ctx.companyId);
  if (listErr) throw formatSupabaseError(listErr, 'Failed to reconcile quotation items.');

  const toDelete = ((existingItems as Array<{ id: string }>) ?? [])
    .map((x) => x.id)
    .filter((id) => !keepIds.includes(id));

  if (toDelete.length) {
    const { error: delErr } = await supabase!
      .from('quote_items')
      .delete()
      .in('id', toDelete)
      .eq('company_id', ctx.companyId);
    if (delErr) throw formatSupabaseError(delErr, 'Failed to remove old quotation items.');
  }

  if (itemRows.length) {
    const { error: upErr } = await supabase!.from('quote_items').upsert(itemRows, { onConflict: 'id' });
    if (upErr) throw formatSupabaseError(upErr, 'Failed to save quotation items.');
  }
}

export async function deleteQuote(id: string): Promise<void> {
  const ctx = await requireSupabaseCtx();
  const { error } = await supabase!.from('quotes').delete().eq('id', id).eq('company_id', ctx.companyId);
  if (error) throw formatSupabaseError(error, 'Failed to delete quotation.');
}

export async function nextQuoteNumberFromSupabase(prefix = 'Q-', fallbackNextNo = 1): Promise<string> {
  const ctx = await requireSupabaseCtx();
  const rpcRes = await supabase!.rpc('next_quote_number', { p_prefix: prefix });
  if (!rpcRes.error && typeof rpcRes.data === 'string' && rpcRes.data.trim()) {
    return rpcRes.data.trim();
  }
  // Fallback if RPC migration has not been applied yet: compute from existing numbers
  const { data } = await supabase!
    .from('quotes')
    .select('number')
    .eq('company_id', ctx.companyId);
  const existing = ((data as Array<{ number: string }>) ?? []).map((r) => r.number);
  return computeNextQuoteNumber(existing, prefix, fallbackNextNo);
}

/* ---------- small UI state (current drafts & dismissed notifications) ---------- */
const draftStorageKey = (quoteId?: string) => (quoteId ? `draft:${quoteId}` : 'draft');
export const loadDraft = (quoteId?: string) => get<Quote>('kv', draftStorageKey(quoteId));
export const saveDraft = (q: Quote, quoteId?: string) => put('kv', draftStorageKey(quoteId), q);
export const clearDraft = (quoteId?: string) => del('kv', draftStorageKey(quoteId));

/* ---------- paginated / date-range Supabase loaders ---------- */
export interface PageQueryOptions {
  page?: number; // 1-based
  pageSize?: number;
  fromDate?: string; // YYYY-MM-DD
  toDate?: string; // YYYY-MM-DD
}

export interface PagedResult<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

function pageRange(opts: PageQueryOptions) {
  const page = Math.max(1, Math.floor(opts.page ?? 1));
  const pageSize = Math.min(200, Math.max(1, Math.floor(opts.pageSize ?? 50)));
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  return { page, pageSize, from, to };
}

export async function loadLeadsPage(opts: PageQueryOptions = {}): Promise<PagedResult<Lead>> {
  const ctx = await requireSupabaseCtx();
  const { page, pageSize, from, to } = pageRange(opts);
  let q = supabase!
    .from('leads')
    .select('*', { count: 'exact' })
    .eq('company_id', ctx.companyId)
    .order('created_at', { ascending: false });
  if (opts.fromDate) q = q.gte('created_at', `${opts.fromDate}T00:00:00Z`);
  if (opts.toDate) q = q.lte('created_at', `${opts.toDate}T23:59:59Z`);
  const { data, error, count } = await q.range(from, to);
  if (error) throw formatSupabaseError(error, 'Failed to load leads.');
  const total = count ?? (data?.length ?? 0);
  return {
    rows: ((data as LeadDbRow[]) ?? []).map(rowToLead),
    total,
    page,
    pageSize,
    hasMore: to + 1 < total,
  };
}

export async function loadQuotesPage(opts: PageQueryOptions = {}): Promise<PagedResult<Quote>> {
  const ctx = await requireSupabaseCtx();
  const { page, pageSize, from, to } = pageRange(opts);
  let q = supabase!
    .from('quotes')
    .select('*', { count: 'exact' })
    .eq('company_id', ctx.companyId)
    .order('created_at', { ascending: false });
  if (opts.fromDate) q = q.gte('date', opts.fromDate);
  if (opts.toDate) q = q.lte('date', opts.toDate);
  const { data: qRows, error: qErr, count } = await q.range(from, to);
  if (qErr) throw formatSupabaseError(qErr, 'Failed to load quotations.');

  const list = (qRows as QuoteDbRow[]) ?? [];
  const total = count ?? list.length;
  if (!list.length) return { rows: [], total, page, pageSize, hasMore: false };

  const quoteIds = list.map((r) => r.id);
  const { data: iRows, error: iErr } = await supabase!
    .from('quote_items')
    .select('*')
    .eq('company_id', ctx.companyId)
    .in('quote_id', quoteIds)
    .order('position', { ascending: true });
  if (iErr) throw formatSupabaseError(iErr, 'Failed to load quotation line items.');

  const byQuote = new Map<string, QuoteItemDbRow[]>();
  for (const row of (iRows as QuoteItemDbRow[]) ?? []) {
    const arr = byQuote.get(row.quote_id) ?? [];
    arr.push(row);
    byQuote.set(row.quote_id, arr);
  }
  return {
    rows: list.map((qr) => rowToQuote(qr, byQuote.get(qr.id) ?? [])),
    total,
    page,
    pageSize,
    hasMore: to + 1 < total,
  };
}

export async function loadPaymentsPage(opts: PageQueryOptions = {}): Promise<PagedResult<PaymentRecord>> {
  const ctx = await requireSupabaseCtx();
  const { page, pageSize, from, to } = pageRange(opts);
  let q = supabase!
    .from('payments')
    .select('*', { count: 'exact' })
    .eq('company_id', ctx.companyId)
    .order('created_at', { ascending: false });
  if (opts.fromDate) q = q.gte('date', opts.fromDate);
  if (opts.toDate) q = q.lte('date', opts.toDate);
  const { data, error, count } = await q.range(from, to);
  if (error) throw formatSupabaseError(error, 'Failed to load payments.');
  const total = count ?? (data?.length ?? 0);
  return {
    rows: ((data as PaymentDbRow[]) ?? []).map(rowToPayment),
    total,
    page,
    pageSize,
    hasMore: to + 1 < total,
  };
}

export async function loadDispatchesPage(opts: PageQueryOptions = {}): Promise<PagedResult<DispatchRecord>> {
  const ctx = await requireSupabaseCtx();
  const { page, pageSize, from, to } = pageRange(opts);
  let q = supabase!
    .from('dispatches')
    .select('*', { count: 'exact' })
    .eq('company_id', ctx.companyId)
    .order('created_at', { ascending: false });
  if (opts.fromDate) q = q.gte('dispatch_date', opts.fromDate);
  if (opts.toDate) q = q.lte('dispatch_date', opts.toDate);
  const { data: dRows, error: dErr, count } = await q.range(from, to);
  if (dErr) throw formatSupabaseError(dErr, 'Failed to load dispatches.');

  const list = (dRows as DispatchDbRow[]) ?? [];
  const total = count ?? list.length;
  if (!list.length) return { rows: [], total, page, pageSize, hasMore: false };

  const dispIds = list.map((r) => r.id);
  const { data: iRows, error: iErr } = await supabase!
    .from('dispatch_items')
    .select('*')
    .eq('company_id', ctx.companyId)
    .in('dispatch_id', dispIds)
    .order('position', { ascending: true });
  if (iErr) throw formatSupabaseError(iErr, 'Failed to load dispatch items.');

  const byDisp = new Map<string, DispatchItemDbRow[]>();
  for (const row of (iRows as DispatchItemDbRow[]) ?? []) {
    const arr = byDisp.get(row.dispatch_id) ?? [];
    arr.push(row);
    byDisp.set(row.dispatch_id, arr);
  }
  return {
    rows: list.map((dr) => rowToDispatch(dr, byDisp.get(dr.id) ?? [])),
    total,
    page,
    pageSize,
    hasMore: to + 1 < total,
  };
}

export async function loadActivityLogsPage<T = Record<string, unknown>>(
  opts: PageQueryOptions & { category?: string } = {},
): Promise<PagedResult<T>> {
  const ctx = await requireSupabaseCtx();
  const { page, pageSize, from, to } = pageRange(opts);
  let q = supabase!
    .from('activity_logs')
    .select('id, company_id, user_id, user_email, user_name, action, entity_type, entity_id, details, created_at', {
      count: 'exact',
    })
    .eq('company_id', ctx.companyId)
    .order('created_at', { ascending: false });
  if (opts.category && opts.category !== 'all') q = q.like('action', `${opts.category}.%`);
  if (opts.fromDate) q = q.gte('created_at', `${opts.fromDate}T00:00:00Z`);
  if (opts.toDate) q = q.lte('created_at', `${opts.toDate}T23:59:59Z`);
  const { data, error, count } = await q.range(from, to);
  if (error) throw formatSupabaseError(error, 'Failed to load activity log.');
  const total = count ?? (data?.length ?? 0);
  return {
    rows: (data as T[]) ?? [],
    total,
    page,
    pageSize,
    hasMore: to + 1 < total,
  };
}
const dismissedKey = (userId?: string) => (userId ? `dismissedNotifications:${userId}` : 'dismissedNotifications');
export const loadDismissedNotifications = async (userId?: string): Promise<Record<string, string>> =>
  (await get<Record<string, string>>('kv', dismissedKey(userId))) ?? {};
export const saveDismissedNotifications = (map: Record<string, string>, userId?: string) =>
  put('kv', dismissedKey(userId), map);
/* ---------- leave requests & holidays (Supabase) ---------- */
export const loadLocalLeaveRequests = async (): Promise<LeaveRequest[]> =>
  (await get<LeaveRequest[]>('kv', 'leaveRequests')) ?? [];
export const loadLocalHolidays = async (): Promise<Holiday[]> =>
  (await get<Holiday[]>('kv', 'holidays')) ?? [];

export async function loadLeaveRequests(): Promise<LeaveRequest[]> {
  const ctx = await requireSupabaseCtx();
  const { data, error } = await supabase!
    .from('leave_requests')
    .select('*')
    .eq('company_id', ctx.companyId)
    .order('created_at', { ascending: false });
  if (error) throw formatSupabaseError(error, 'Failed to load leave requests.');
  return ((data as LeaveRequestDbRow[]) ?? []).map(rowToLeaveRequest);
}

export async function saveLeaveRequest(r: LeaveRequest): Promise<void> {
  const ctx = await requireSupabaseCtx();
  const row = leaveRequestToRow(r, ctx.companyId, ctx.userId);
  const { error } = await supabase!.from('leave_requests').upsert(row, { onConflict: 'id' });
  if (error) throw formatSupabaseError(error, 'Failed to save leave request.');
}

export async function deleteLeaveRequest(id: string): Promise<void> {
  const ctx = await requireSupabaseCtx();
  const { error } = await supabase!
    .from('leave_requests')
    .delete()
    .eq('id', id)
    .eq('company_id', ctx.companyId);
  if (error) throw formatSupabaseError(error, 'Failed to delete leave request.');
}

export async function loadHolidays(): Promise<Holiday[]> {
  const ctx = await requireSupabaseCtx();
  const { data, error } = await supabase!
    .from('holidays')
    .select('*')
    .eq('company_id', ctx.companyId)
    .order('date', { ascending: true });
  if (error) throw formatSupabaseError(error, 'Failed to load holidays.');
  return ((data as HolidayDbRow[]) ?? []).map(rowToHoliday);
}

export async function saveHoliday(h: Holiday): Promise<void> {
  const ctx = await requireSupabaseCtx();
  const row = holidayToRow(h, ctx.companyId, ctx.userId);
  const { error } = await supabase!.from('holidays').upsert(row, { onConflict: 'id' });
  if (error) throw formatSupabaseError(error, 'Failed to save holiday.');
}

export async function deleteHoliday(id: string): Promise<void> {
  const ctx = await requireSupabaseCtx();
  const { error } = await supabase!
    .from('holidays')
    .delete()
    .eq('id', id)
    .eq('company_id', ctx.companyId);
  if (error) throw formatSupabaseError(error, 'Failed to delete holiday.');
}

export const loadActiveUserId = async (): Promise<string> =>
  (await get<string>('kv', 'activeUserId')) ?? '';
export const saveActiveUserId = (id: string) => put('kv', 'activeUserId', id);
export const loadLocalMigrationDone = async (): Promise<boolean> =>
  Boolean(await get<boolean>('kv', 'localLeadsQuotesImported'));
export const saveLocalMigrationDone = (done: boolean) =>
  put('kv', 'localLeadsQuotesImported', done);
export const loadLocalOpsMigrationDone = async (): Promise<boolean> =>
  Boolean(await get<boolean>('kv', 'localPaymentsDispatchesImported'));
export const saveLocalOpsMigrationDone = (done: boolean) =>
  put('kv', 'localPaymentsDispatchesImported', done);
export const loadLocalInvCompMigrationDone = async (): Promise<boolean> =>
  Boolean(await get<boolean>('kv', 'localInventoryComplaintsImported'));
export const saveLocalInvCompMigrationDone = (done: boolean) =>
  put('kv', 'localInventoryComplaintsImported', done);
export const loadLocalHrmsMigrationDone = async (): Promise<boolean> =>
  Boolean(await get<boolean>('kv', 'localHrmsImported'));
export const saveLocalHrmsMigrationDone = (done: boolean) =>
  put('kv', 'localHrmsImported', done);

/* ---------- leads ---------- */
const LEAD_CONTACT_FIELDS: Array<keyof Lead> = [
  'customerName',
  'country',
  'mobileCountry',
  'mobile',
  'alternateCountry',
  'alternateMobile',
  'email',
  'address',
  'state',
  'district',
  'city',
  'pincode',
];

export async function validateLeadBeforeSave(lead: Lead, existing?: Lead): Promise<void> {
  const contactChanged =
    !existing ||
    LEAD_CONTACT_FIELDS.some((field) => (existing[field] ?? '') !== (lead[field] ?? ''));
  if (contactChanged) {
    await assertValidLeadContact(lead);
  }
}

export const loadLocalLeads = () => loadSorted<Lead>('leads');

export async function loadLeads(): Promise<Lead[]> {
  const ctx = await requireSupabaseCtx();
  const { data, error } = await supabase!
    .from('leads')
    .select('*')
    .eq('company_id', ctx.companyId)
    .order('created_at', { ascending: false });
  if (error) throw formatSupabaseError(error, 'Failed to load leads.');
  return ((data as LeadDbRow[]) ?? []).map(rowToLead);
}

export async function saveLead(l: Lead): Promise<void> {
  const ctx = await requireSupabaseCtx();
  const { data: existingRow } = await supabase!
    .from('leads')
    .select('*')
    .eq('id', l.id)
    .eq('company_id', ctx.companyId)
    .maybeSingle();
  const existing = existingRow ? rowToLead(existingRow as LeadDbRow) : undefined;
  await validateLeadBeforeSave(l, existing);
  const row = leadToRow(l, ctx.companyId, ctx.userId);
  const { error } = await supabase!.from('leads').upsert(row, { onConflict: 'id' });
  if (error) throw formatSupabaseError(error, 'Failed to save lead.');
}

export async function deleteLead(id: string): Promise<void> {
  const ctx = await requireSupabaseCtx();
  const { error } = await supabase!.from('leads').delete().eq('id', id).eq('company_id', ctx.companyId);
  if (error) throw formatSupabaseError(error, 'Failed to delete lead.');
}

/** One-time import of existing local IndexedDB leads and quotes into Supabase. */
export async function importLocalLeadsAndQuotes(
  companyGstin?: string,
): Promise<{ leadsImported: number; quotesImported: number }> {
  const ctx = await requireSupabaseCtx();
  const [localLeads, localQuotes] = await Promise.all([loadLocalLeads(), loadLocalQuotes()]);

  let leadsImported = 0;
  for (const lead of localLeads) {
    const row = leadToRow(lead, ctx.companyId, ctx.userId);
    const { error } = await supabase!.from('leads').upsert(row, { onConflict: 'id' });
    if (error) throw formatSupabaseError(error, `Failed to import lead ${lead.customerName || lead.id}.`);
    leadsImported += 1;
  }

  let quotesImported = 0;
  for (const quote of localQuotes) {
    await saveQuote(quote, companyGstin);
    quotesImported += 1;
  }

  await saveLocalMigrationDone(true);
  return { leadsImported, quotesImported };
}

/* ---------- payments (Supabase: payments) ---------- */
export const loadLocalPayments = () => loadSorted<PaymentRecord>('payments');

export async function loadPayments(): Promise<PaymentRecord[]> {
  const ctx = await requireSupabaseCtx();
  const { data, error } = await supabase!
    .from('payments')
    .select('*')
    .eq('company_id', ctx.companyId)
    .order('created_at', { ascending: false });
  if (error) throw formatSupabaseError(error, 'Failed to load payments.');
  return ((data as PaymentDbRow[]) ?? []).map(rowToPayment);
}

export async function savePayment(p: PaymentRecord): Promise<void> {
  const ctx = await requireSupabaseCtx();
  const row = paymentToRow(p, ctx.companyId, ctx.userId);
  const { error } = await supabase!.from('payments').upsert(row, { onConflict: 'id' });
  if (error) throw formatSupabaseError(error, 'Failed to save payment.');
}

export async function deletePayment(id: string): Promise<void> {
  const ctx = await requireSupabaseCtx();
  const { error } = await supabase!.from('payments').delete().eq('id', id).eq('company_id', ctx.companyId);
  if (error) throw formatSupabaseError(error, 'Failed to delete payment.');
}

/* ---------- inventory & movements (Supabase: inventory_items, inventory_movements) ---------- */
export const loadLocalInventory = async (): Promise<InventoryItem[]> => {
  const rows = await all<InventoryItem>('inventory');
  return rows.sort((a, b) => a.cat.localeCompare(b.cat));
};
export const loadLocalMovements = () => loadSorted<InventoryMovement>('movements');

export async function loadInventory(): Promise<InventoryItem[]> {
  const ctx = await requireSupabaseCtx();
  const { data, error } = await supabase!
    .from('inventory_items')
    .select('*')
    .eq('company_id', ctx.companyId)
    .order('cat', { ascending: true });
  if (error) throw formatSupabaseError(error, 'Failed to load inventory.');
  return ((data as InventoryItemDbRow[]) ?? []).map(rowToInventoryItem);
}

export async function saveInventoryItem(item: InventoryItem): Promise<void> {
  const ctx = await requireSupabaseCtx();
  const row = inventoryItemToRow(item, ctx.companyId, ctx.userId);
  const { error } = await supabase!.from('inventory_items').upsert(row, { onConflict: 'id' });
  if (error) throw formatSupabaseError(error, 'Failed to save inventory item.');
}

export async function deleteInventoryItem(id: string): Promise<void> {
  const ctx = await requireSupabaseCtx();
  const { error } = await supabase!
    .from('inventory_items')
    .delete()
    .eq('id', id)
    .eq('company_id', ctx.companyId);
  if (error) throw formatSupabaseError(error, 'Failed to delete inventory item.');
}

export async function loadMovements(): Promise<InventoryMovement[]> {
  const ctx = await requireSupabaseCtx();
  const { data, error } = await supabase!
    .from('inventory_movements')
    .select('*')
    .eq('company_id', ctx.companyId)
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) throw formatSupabaseError(error, 'Failed to load stock movements.');
  return ((data as InventoryMovementDbRow[]) ?? []).map(rowToMovement);
}

export async function saveMovement(m: InventoryMovement): Promise<void> {
  const ctx = await requireSupabaseCtx();
  const row = movementToRow(m, ctx.companyId, ctx.userId);
  const { error } = await supabase!.from('inventory_movements').upsert(row, { onConflict: 'id' });
  if (error) throw formatSupabaseError(error, 'Failed to save stock movement.');
}

/**
 * Atomically adjusts stock via the PostgreSQL `adjust_inventory_stock` RPC
 * (row-locked; prevents negative stock and logs the movement in one transaction).
 */
export async function adjustInventoryStockAtomic(params: {
  itemId: string;
  delta: number;
  type: InventoryMovement['type'];
  referenceId: string;
  note: string;
  movementId: string;
}): Promise<InventoryItem> {
  await requireSupabaseCtx();
  const { data, error } = await supabase!.rpc('adjust_inventory_stock', {
    p_item_id: params.itemId,
    p_delta: params.delta,
    p_type: params.type,
    p_reference_id: params.referenceId,
    p_note: params.note,
    p_movement_id: params.movementId,
  });
  if (error) throw formatSupabaseError(error, 'Failed to adjust inventory stock.');
  if (!data) throw new Error('Inventory item not returned after stock adjustment.');
  return rowToInventoryItem(data as InventoryItemDbRow);
}

/* ---------- dispatches (Supabase: dispatches + dispatch_items) ---------- */
export const loadLocalDispatches = () => loadSorted<DispatchRecord>('dispatches');

export async function loadDispatches(): Promise<DispatchRecord[]> {
  const ctx = await requireSupabaseCtx();
  const { data: dRows, error: dErr } = await supabase!
    .from('dispatches')
    .select('*')
    .eq('company_id', ctx.companyId)
    .order('created_at', { ascending: false });
  if (dErr) throw formatSupabaseError(dErr, 'Failed to load dispatches.');

  const dispList = (dRows as DispatchDbRow[]) ?? [];
  if (!dispList.length) return [];

  const { data: iRows, error: iErr } = await supabase!
    .from('dispatch_items')
    .select('*')
    .eq('company_id', ctx.companyId)
    .order('position', { ascending: true });
  if (iErr) throw formatSupabaseError(iErr, 'Failed to load dispatch items.');

  const itemsByDisp = new Map<string, DispatchItemDbRow[]>();
  for (const row of (iRows as DispatchItemDbRow[]) ?? []) {
    const arr = itemsByDisp.get(row.dispatch_id) ?? [];
    arr.push(row);
    itemsByDisp.set(row.dispatch_id, arr);
  }

  return dispList.map((dr) => rowToDispatch(dr, itemsByDisp.get(dr.id) ?? []));
}

export async function saveDispatch(d: DispatchRecord): Promise<void> {
  const ctx = await requireSupabaseCtx();
  const dRow = dispatchToRow(d, ctx.companyId, ctx.userId);
  const { error: dErr } = await supabase!.from('dispatches').upsert(dRow, { onConflict: 'id' });
  if (dErr) throw formatSupabaseError(dErr, 'Failed to save dispatch challan.');

  const itemRows = dispatchItemsToRows(d, ctx.companyId, ctx.userId);
  const keepIds = itemRows.map((it) => it.id);

  const { data: existingItems, error: listErr } = await supabase!
    .from('dispatch_items')
    .select('id')
    .eq('dispatch_id', d.id)
    .eq('company_id', ctx.companyId);
  if (listErr) throw formatSupabaseError(listErr, 'Failed to reconcile dispatch items.');

  const toDelete = ((existingItems as Array<{ id: string }>) ?? [])
    .map((x) => x.id)
    .filter((id) => !keepIds.includes(id));

  if (toDelete.length) {
    const { error: delErr } = await supabase!
      .from('dispatch_items')
      .delete()
      .in('id', toDelete)
      .eq('company_id', ctx.companyId);
    if (delErr) throw formatSupabaseError(delErr, 'Failed to remove old dispatch items.');
  }

  if (itemRows.length) {
    const { error: upErr } = await supabase!.from('dispatch_items').upsert(itemRows, { onConflict: 'id' });
    if (upErr) throw formatSupabaseError(upErr, 'Failed to save dispatch items.');
  }
}

export async function deleteDispatch(id: string): Promise<void> {
  const ctx = await requireSupabaseCtx();
  const { error } = await supabase!.from('dispatches').delete().eq('id', id).eq('company_id', ctx.companyId);
  if (error) throw formatSupabaseError(error, 'Failed to delete dispatch challan.');
}

export async function nextDispatchNumberFromSupabase(prefix = 'DC-', fallbackNextNo = 1): Promise<string> {
  const ctx = await requireSupabaseCtx();
  const rpcRes = await supabase!.rpc('next_dispatch_number', { p_prefix: prefix });
  if (!rpcRes.error && typeof rpcRes.data === 'string' && rpcRes.data.trim()) {
    return rpcRes.data.trim();
  }
  const { data } = await supabase!
    .from('dispatches')
    .select('challan_no')
    .eq('company_id', ctx.companyId);
  const existing = ((data as Array<{ challan_no: string }>) ?? []).map((r) => r.challan_no);
  return computeNextDispatchNumber(existing, prefix, fallbackNextNo);
}

/** One-time import of existing local IndexedDB payments and dispatches into Supabase (role-aware). */
export async function importLocalPaymentsAndDispatches(opts: {
  includePayments: boolean;
  includeDispatches: boolean;
}): Promise<{ paymentsImported: number; dispatchesImported: number }> {
  await requireSupabaseCtx();
  let paymentsImported = 0;
  let dispatchesImported = 0;

  if (opts.includePayments) {
    const localPayments = await loadLocalPayments();
    for (const p of localPayments) {
      await savePayment(p);
      paymentsImported += 1;
    }
  }
  if (opts.includeDispatches) {
    const localDispatches = await loadLocalDispatches();
    for (const d of localDispatches) {
      await saveDispatch(d);
      dispatchesImported += 1;
    }
  }

  await saveLocalOpsMigrationDone(true);
  return { paymentsImported, dispatchesImported };
}

/* ---------- complaints (Supabase: complaints) ---------- */
export const loadLocalComplaints = () => loadSorted<Complaint>('complaints');

export async function loadComplaints(): Promise<Complaint[]> {
  const ctx = await requireSupabaseCtx();
  const { data, error } = await supabase!
    .from('complaints')
    .select('*')
    .eq('company_id', ctx.companyId)
    .order('created_at', { ascending: false });
  if (error) throw formatSupabaseError(error, 'Failed to load complaints.');
  return ((data as ComplaintDbRow[]) ?? []).map(rowToComplaint);
}

export async function saveComplaint(c: Complaint): Promise<void> {
  const ctx = await requireSupabaseCtx();
  // Preserve existing assigned_user_id on updates so technician self-updates never drop assignment
  const { data: existing } = await supabase!
    .from('complaints')
    .select('assigned_user_id')
    .eq('id', c.id)
    .eq('company_id', ctx.companyId)
    .maybeSingle();
  const existingAssigned = (existing as { assigned_user_id?: string | null } | null)?.assigned_user_id ?? null;
  const row = complaintToRow(c, ctx.companyId, ctx.userId, existingAssigned);
  const { error } = await supabase!.from('complaints').upsert(row, { onConflict: 'id' });
  if (error) throw formatSupabaseError(error, 'Failed to save complaint ticket.');
}

export async function deleteComplaint(id: string): Promise<void> {
  const ctx = await requireSupabaseCtx();
  const { error } = await supabase!
    .from('complaints')
    .delete()
    .eq('id', id)
    .eq('company_id', ctx.companyId);
  if (error) throw formatSupabaseError(error, 'Failed to delete complaint ticket.');
}

export async function nextComplaintNumberFromSupabase(prefix = 'CMP-', fallbackNextNo = 1): Promise<string> {
  const ctx = await requireSupabaseCtx();
  const rpcRes = await supabase!.rpc('next_complaint_number', { p_prefix: prefix });
  if (!rpcRes.error && typeof rpcRes.data === 'string' && rpcRes.data.trim()) {
    return rpcRes.data.trim();
  }
  const { data } = await supabase!
    .from('complaints')
    .select('ticket_no')
    .eq('company_id', ctx.companyId);
  const existing = ((data as Array<{ ticket_no: string }>) ?? []).map((r) => r.ticket_no);
  return computeNextComplaintNumber(existing, prefix, fallbackNextNo);
}

/** One-time import of existing local IndexedDB inventory, movements, and complaints into Supabase. */
export async function importLocalInventoryAndComplaints(opts: {
  includeInventory: boolean;
  includeComplaints: boolean;
}): Promise<{ inventoryImported: number; movementsImported: number; complaintsImported: number }> {
  await requireSupabaseCtx();
  let inventoryImported = 0;
  let movementsImported = 0;
  let complaintsImported = 0;

  if (opts.includeInventory) {
    const [locInv, locMovs] = await Promise.all([loadLocalInventory(), loadLocalMovements()]);
    for (const item of locInv) {
      await saveInventoryItem(item);
      inventoryImported += 1;
    }
    const itemIds = new Set(locInv.map((i) => i.id));
    for (const mov of locMovs) {
      if (!itemIds.has(mov.itemId)) continue;
      await saveMovement(mov);
      movementsImported += 1;
    }
  }
  if (opts.includeComplaints) {
    const locComps = await loadLocalComplaints();
    for (const comp of locComps) {
      await saveComplaint(comp);
      complaintsImported += 1;
    }
  }

  await saveLocalInvCompMigrationDone(true);
  return { inventoryImported, movementsImported, complaintsImported };
}

/* ---------- employees (HRMS, Supabase: employees) ---------- */
export const loadLocalEmployees = () => loadSorted<Employee>('employees');

export async function loadEmployees(): Promise<Employee[]> {
  const ctx = await requireSupabaseCtx();
  const { data, error } = await supabase!
    .from('employees')
    .select('*')
    .eq('company_id', ctx.companyId)
    .order('created_at', { ascending: false });
  if (error) throw formatSupabaseError(error, 'Failed to load staff directory.');
  return ((data as EmployeeDbRow[]) ?? []).map(rowToEmployee);
}

export async function saveEmployee(e: Employee): Promise<void> {
  const ctx = await requireSupabaseCtx();
  // Preserve existing profile_id if already linked; DB trigger auto-links by email otherwise
  const { data: existing } = await supabase!
    .from('employees')
    .select('profile_id')
    .eq('id', e.id)
    .eq('company_id', ctx.companyId)
    .maybeSingle();
  const existingProfId = (existing as { profile_id?: string | null } | null)?.profile_id ?? null;
  const row = employeeToRow(e, ctx.companyId, ctx.userId, existingProfId);
  const { error } = await supabase!.from('employees').upsert(row, { onConflict: 'id' });
  if (error) throw formatSupabaseError(error, 'Failed to save employee.');
}

export async function deleteEmployee(id: string): Promise<void> {
  const ctx = await requireSupabaseCtx();
  const { error } = await supabase!
    .from('employees')
    .delete()
    .eq('id', id)
    .eq('company_id', ctx.companyId);
  if (error) throw formatSupabaseError(error, 'Failed to delete employee.');
}

/* ---------- attendance register (Supabase: attendance — one per employee per day) ---------- */
export const loadLocalAttendance = () => loadSorted<AttendanceRecord>('attendance');

export async function loadAttendance(): Promise<AttendanceRecord[]> {
  const ctx = await requireSupabaseCtx();
  const { data, error } = await supabase!
    .from('attendance')
    .select('*')
    .eq('company_id', ctx.companyId)
    .order('created_at', { ascending: false });
  if (error) throw formatSupabaseError(error, 'Failed to load attendance records.');
  return ((data as AttendanceDbRow[]) ?? []).map(rowToAttendance);
}

export async function saveAttendance(a: AttendanceRecord): Promise<void> {
  const ctx = await requireSupabaseCtx();
  // Reconcile id with any existing row for the same (company_id, employee_id, date)
  const { data: existing } = await supabase!
    .from('attendance')
    .select('id')
    .eq('company_id', ctx.companyId)
    .eq('employee_id', a.employeeId)
    .eq('date', a.date)
    .maybeSingle();
  const finalRecord: AttendanceRecord = existing?.id ? { ...a, id: String(existing.id) } : a;
  const row = attendanceToRow(finalRecord, ctx.companyId, ctx.userId);
  const { error } = await supabase!.from('attendance').upsert(row, { onConflict: 'id' });
  if (error) throw formatSupabaseError(error, 'Failed to save attendance record.');
}

export async function deleteAttendance(id: string): Promise<void> {
  const ctx = await requireSupabaseCtx();
  const { error } = await supabase!
    .from('attendance')
    .delete()
    .eq('id', id)
    .eq('company_id', ctx.companyId);
  if (error) throw formatSupabaseError(error, 'Failed to delete attendance record.');
}

/** One-time import of local IndexedDB HRMS data (employees, attendance, leaves, holidays) into Supabase. */
export async function importLocalHrmsData(): Promise<{
  employeesImported: number;
  attendanceImported: number;
  leavesImported: number;
  holidaysImported: number;
}> {
  await requireSupabaseCtx();
  const [locEmps, locAtts, locLeaves, locHols] = await Promise.all([
    loadLocalEmployees(),
    loadLocalAttendance(),
    loadLocalLeaveRequests(),
    loadLocalHolidays(),
  ]);

  let employeesImported = 0;
  for (const emp of locEmps) {
    await saveEmployee(emp);
    employeesImported += 1;
  }
  const empIds = new Set(locEmps.map((e) => e.id));

  let attendanceImported = 0;
  for (const att of locAtts) {
    if (!empIds.has(att.employeeId)) continue;
    await saveAttendance(att);
    attendanceImported += 1;
  }

  let leavesImported = 0;
  for (const lv of locLeaves) {
    if (!empIds.has(lv.employeeId)) continue;
    await saveLeaveRequest(lv);
    leavesImported += 1;
  }

  let holidaysImported = 0;
  for (const h of locHols) {
    await saveHoliday(h);
    holidaysImported += 1;
  }

  await saveLocalHrmsMigrationDone(true);
  return { employeesImported, attendanceImported, leavesImported, holidaysImported };
}

/* ---------- full IndexedDB backup / restore ---------- */
export interface BackupEntry {
  key: string;
  value: unknown;
}

export interface WorkspaceBackup {
  dbName: 'quotedesk';
  version: 1;
  exportedAt: string;
  stores: Partial<Record<StoreName, BackupEntry[]>>;
}

const ENTITY_STORES = new Set<StoreName>([
  'quotes',
  'leads',
  'payments',
  'inventory',
  'movements',
  'dispatches',
  'complaints',
  'employees',
  'attendance',
]);

async function readStoreEntries(store: StoreName): Promise<BackupEntry[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, 'readonly');
    const obj = t.objectStore(store);
    const keysReq = obj.getAllKeys();
    const valsReq = obj.getAll();
    t.oncomplete = () => {
      const keys = keysReq.result ?? [];
      const vals = valsReq.result ?? [];
      resolve(keys.map((k, i) => ({ key: String(k), value: vals[i] })));
    };
    t.onerror = () => reject(t.error);
  });
}

/** Validates a parsed JSON backup object before overwriting IndexedDB. */
export function validateBackupPayload(raw: unknown): { ok: true; backup: WorkspaceBackup; recordCount: number } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Backup file must be a JSON object.' };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.dbName !== 'quotedesk' || obj.version !== 1) {
    return { ok: false, error: 'Unrecognized backup format or version.' };
  }
  if (!obj.stores || typeof obj.stores !== 'object' || Array.isArray(obj.stores)) {
    return { ok: false, error: 'Missing stores object in backup.' };
  }
  const storesObj = obj.stores as Record<string, unknown>;
  const validStoreNames = new Set<string>(STORES);
  let recordCount = 0;

  for (const [storeName, entries] of Object.entries(storesObj)) {
    if (!validStoreNames.has(storeName)) {
      return { ok: false, error: `Unknown store "${storeName}" in backup.` };
    }
    if (!Array.isArray(entries)) {
      return { ok: false, error: `Store "${storeName}" must be an array.` };
    }
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        return { ok: false, error: `Invalid entry in store "${storeName}".` };
      }
      const { key, value } = entry as Record<string, unknown>;
      if (typeof key !== 'string' || !key) {
        return { ok: false, error: `Invalid key in store "${storeName}".` };
      }
      if (value === undefined) {
        return { ok: false, error: `Missing value for key "${key}" in "${storeName}".` };
      }
      if (ENTITY_STORES.has(storeName as StoreName)) {
        if (!value || typeof value !== 'object' || Array.isArray(value) || typeof (value as { id?: unknown }).id !== 'string') {
          return { ok: false, error: `Invalid record in "${storeName}" (missing string id).` };
        }
      }
      recordCount += 1;
    }
  }

  return { ok: true, backup: obj as unknown as WorkspaceBackup, recordCount };
}

/** Exports every IndexedDB object store as a single JSON-serializable backup object. */
export async function exportAllStores(): Promise<WorkspaceBackup> {
  const entriesList = await Promise.all(STORES.map(async (s) => [s, await readStoreEntries(s)] as const));
  const stores: Partial<Record<StoreName, BackupEntry[]>> = {};
  for (const [name, entries] of entriesList) stores[name] = entries;
  return {
    dbName: 'quotedesk',
    version: 1,
    exportedAt: new Date().toISOString(),
    stores,
  };
}

/** Atomically replaces IndexedDB stores after strict validation. */
export async function importAllStores(raw: unknown): Promise<{ recordCount: number }> {
  const checked = validateBackupPayload(raw);
  if (!checked.ok) throw new Error(checked.error);

  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction(STORES, 'readwrite');
    for (const storeName of STORES) {
      const obj = t.objectStore(storeName);
      obj.clear();
      const entries = checked.backup.stores[storeName] ?? [];
      for (const { key, value } of entries) obj.put(value, key);
    }
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error ?? new Error('Failed to import backup'));
    t.onabort = () => reject(t.error ?? new Error('Backup import aborted'));
  });

  return { recordCount: checked.recordCount };
}

/* ---------- quote share links (Supabase: quote_share_links + public-quote Edge Function) ---------- */
interface QuoteShareLinkDbRow {
  id: string;
  quote_id: string;
  token: string;
  expires_at: string | null;
  revoked_at: string | null;
  response_status: 'pending' | 'accepted' | 'rejected';
  response_note: string;
  responded_at: string | null;
  view_count: number;
  last_viewed_at: string | null;
  created_at: string;
}

function rowToShareLink(row: QuoteShareLinkDbRow): QuoteShareLink {
  const out: QuoteShareLink = {
    id: row.id,
    quoteId: row.quote_id,
    token: row.token,
    responseStatus: row.response_status || 'pending',
    responseNote: row.response_note || '',
    viewCount: Number(row.view_count ?? 0),
    createdAt: row.created_at,
  };
  if (row.expires_at) out.expiresAt = row.expires_at;
  if (row.revoked_at) out.revokedAt = row.revoked_at;
  if (row.responded_at) out.respondedAt = row.responded_at;
  if (row.last_viewed_at) out.lastViewedAt = row.last_viewed_at;
  return out;
}

export async function loadQuoteShareLinks(quoteId: string): Promise<QuoteShareLink[]> {
  const ctx = await requireSupabaseCtx();
  const { data, error } = await supabase!
    .from('quote_share_links')
    .select('id, quote_id, token, expires_at, revoked_at, response_status, response_note, responded_at, view_count, last_viewed_at, created_at')
    .eq('company_id', ctx.companyId)
    .eq('quote_id', quoteId)
    .order('created_at', { ascending: false });
  if (error) throw formatSupabaseError(error, 'Failed to load share links.');
  return ((data as QuoteShareLinkDbRow[]) ?? []).map(rowToShareLink);
}

export async function createQuoteShareLink(
  quoteId: string,
  companyProfile: CompanyProfile,
  expiresAtISO?: string | null,
): Promise<QuoteShareLink> {
  const ctx = await requireSupabaseCtx();
  const token = generateShareToken();
  const { data, error } = await supabase!
    .from('quote_share_links')
    .insert({
      company_id: ctx.companyId,
      quote_id: quoteId,
      created_by: ctx.userId,
      token,
      expires_at: expiresAtISO ?? null,
      company_snapshot: buildCompanyShareSnapshot(companyProfile),
    })
    .select('id, quote_id, token, expires_at, revoked_at, response_status, response_note, responded_at, view_count, last_viewed_at, created_at')
    .single();
  if (error) throw formatSupabaseError(error, 'Failed to create share link.');
  return rowToShareLink(data as QuoteShareLinkDbRow);
}

export async function revokeQuoteShareLink(linkId: string): Promise<void> {
  const ctx = await requireSupabaseCtx();
  const { error } = await supabase!
    .from('quote_share_links')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', linkId)
    .eq('company_id', ctx.companyId);
  if (error) throw formatSupabaseError(error, 'Failed to revoke share link.');
}

export type PublicQuoteFetchResult =
  | { ok: true; data: PublicQuotePayload }
  | { ok: false; status: 'not_found' | 'expired' | 'revoked' | 'rate_limited' | 'error'; error: string };

async function callPublicQuoteFn(body: Record<string, unknown>): Promise<{ status: number; json: Record<string, unknown> }> {
  const url = import.meta.env?.VITE_SUPABASE_URL;
  const key = import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error('This quotation viewer is not configured yet.');
  }
  const endpoint = `${String(url).replace(/\/+$/, '')}/functions/v1/public-quote`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: String(key),
      Authorization: `Bearer ${String(key)}`,
    },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, json };
}

export async function fetchPublicQuote(token: string): Promise<PublicQuoteFetchResult> {
  try {
    const { status, json } = await callPublicQuoteFn({ token, action: 'view' });
    if (status >= 200 && status < 300 && json.status === 'active') {
      return { ok: true, data: json as unknown as PublicQuotePayload };
    }
    const kind =
      json.status === 'expired' || json.status === 'revoked' || json.status === 'rate_limited' || json.status === 'not_found'
        ? json.status
        : status === 429
          ? 'rate_limited'
          : status === 404
            ? 'not_found'
            : 'error';
    return {
      ok: false,
      status: kind,
      error: String(json.error || 'Could not load this quotation.'),
    };
  } catch (err) {
    return {
      ok: false,
      status: 'error',
      error: err instanceof Error ? err.message : 'Unable to reach quotation server.',
    };
  }
}

export async function submitPublicQuoteResponse(
  token: string,
  action: 'accept' | 'reject',
  note: string,
): Promise<
  | { ok: true; responseStatus: 'accepted' | 'rejected'; responseNote: string; respondedAt: string; quoteStatus: string }
  | { ok: false; error: string }
> {
  try {
    const { status, json } = await callPublicQuoteFn({ token, action, note });
    if (status >= 200 && status < 300 && json.ok) {
      return {
        ok: true,
        responseStatus: json.responseStatus as 'accepted' | 'rejected',
        responseNote: String(json.responseNote ?? ''),
        respondedAt: String(json.respondedAt ?? new Date().toISOString()),
        quoteStatus: String(json.quoteStatus ?? (action === 'accept' ? 'Approved' : 'Rejected')),
      };
    }
    return { ok: false, error: String(json.error || 'Could not submit your response.') };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unable to reach quotation server.' };
  }
}

/* ---------- Customer Master (Supabase: customers) ---------- */
export async function loadCustomers(): Promise<Customer[]> {
  const ctx = await requireSupabaseCtx();
  const { data, error } = await supabase!
    .from('customers')
    .select('*')
    .eq('company_id', ctx.companyId)
    .order('name', { ascending: true });
  if (error) {
    if (error.code === '42P01' || error.code === 'PGRST205') return [];
    throw formatSupabaseError(error, 'Failed to load customers.');
  }
  return ((data as CustomerDbRow[]) ?? []).map(rowToCustomer);
}

export async function saveCustomer(c: Customer): Promise<void> {
  const ctx = await requireSupabaseCtx();
  const row = customerToRow(c, ctx.companyId, ctx.userId);
  const { error } = await supabase!.from('customers').upsert(row, { onConflict: 'id' });
  if (error) throw formatSupabaseError(error, 'Failed to save customer.');
}

/* ---------- Sales Orders (Supabase: sales_orders) ---------- */
export async function loadSalesOrders(): Promise<SalesOrder[]> {
  const ctx = await requireSupabaseCtx();
  const { data, error } = await supabase!
    .from('sales_orders')
    .select('*')
    .eq('company_id', ctx.companyId)
    .order('created_at', { ascending: false });
  if (error) {
    if (error.code === '42P01' || error.code === 'PGRST205') return [];
    throw formatSupabaseError(error, 'Failed to load sales orders.');
  }
  return ((data as SalesOrderDbRow[]) ?? []).map(rowToSalesOrder);
}

export async function saveSalesOrder(order: SalesOrder): Promise<void> {
  const ctx = await requireSupabaseCtx();
  const row = salesOrderToRow(order, ctx.companyId, ctx.userId);
  const { error } = await supabase!.from('sales_orders').upsert(row, { onConflict: 'id' });
  if (error) {
    if (error.code === '23505') {
      throw new Error('This quotation has already been converted to a sales order.');
    }
    throw formatSupabaseError(error, 'Failed to save sales order.');
  }
}

export async function nextOrderNumberFromSupabase(prefix = 'SO-', fallbackNextNo = 1): Promise<string> {
  const ctx = await requireSupabaseCtx();
  const rpcRes = await supabase!.rpc('next_order_number', { p_prefix: prefix });
  if (!rpcRes.error && typeof rpcRes.data === 'string' && rpcRes.data.trim()) {
    return rpcRes.data.trim();
  }
  const { data } = await supabase!
    .from('sales_orders')
    .select('order_number')
    .eq('company_id', ctx.companyId);
  const existing = ((data as Array<{ order_number: string }>) ?? []).map((r) => r.order_number);
  return computeNextOrderNumber(existing, prefix, fallbackNextNo);
}
