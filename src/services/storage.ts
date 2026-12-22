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
  Quote,
} from '../types';
import { assertValidLeadContact } from '../lib/leadValidation';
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

/* ---------- quotations ---------- */
export const loadQuotes = () => loadSorted<Quote>('quotes');
export const saveQuote = (q: Quote) => put('quotes', q.id, q);
export const deleteQuote = (id: string) => del('quotes', id);

/* ---------- small UI state (current draft & dismissed notifications) ---------- */
export const loadDraft = () => get<Quote>('kv', 'draft');
export const saveDraft = (q: Quote) => put('kv', 'draft', q);
export const loadDismissedNotifications = async (): Promise<Record<string, string>> =>
  (await get<Record<string, string>>('kv', 'dismissedNotifications')) ?? {};
export const saveDismissedNotifications = (map: Record<string, string>) =>
  put('kv', 'dismissedNotifications', map);
export const loadLeaveRequests = async (): Promise<LeaveRequest[]> =>
  (await get<LeaveRequest[]>('kv', 'leaveRequests')) ?? [];
export const saveLeaveRequests = (rows: LeaveRequest[]) => put('kv', 'leaveRequests', rows);
export const loadHolidays = async (): Promise<Holiday[]> =>
  (await get<Holiday[]>('kv', 'holidays')) ?? [];
export const saveHolidays = (rows: Holiday[]) => put('kv', 'holidays', rows);
export const loadActiveUserId = async (): Promise<string> =>
  (await get<string>('kv', 'activeUserId')) ?? '';
export const saveActiveUserId = (id: string) => put('kv', 'activeUserId', id);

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

export const loadLeads = () => loadSorted<Lead>('leads');
export async function saveLead(l: Lead): Promise<void> {
  const existing = await get<Lead>('leads', l.id);
  await validateLeadBeforeSave(l, existing);
  await put('leads', l.id, l);
}
export const deleteLead = (id: string) => del('leads', id);

/* ---------- payments ---------- */
export const loadPayments = () => loadSorted<PaymentRecord>('payments');
export const savePayment = (p: PaymentRecord) => put('payments', p.id, p);
export const deletePayment = (id: string) => del('payments', id);

/* ---------- inventory & movements ---------- */
export async function loadInventory(): Promise<InventoryItem[]> {
  const rows = await all<InventoryItem>('inventory');
  return rows.sort((a, b) => a.cat.localeCompare(b.cat));
}
export const saveInventoryItem = (item: InventoryItem) => put('inventory', item.id, item);
export const deleteInventoryItem = (id: string) => del('inventory', id);

export const loadMovements = () => loadSorted<InventoryMovement>('movements');
export const saveMovement = (m: InventoryMovement) => put('movements', m.id, m);

/* ---------- dispatches ---------- */
export const loadDispatches = () => loadSorted<DispatchRecord>('dispatches');
export const saveDispatch = (d: DispatchRecord) => put('dispatches', d.id, d);
export const deleteDispatch = (id: string) => del('dispatches', id);

/* ---------- complaints ---------- */
export const loadComplaints = () => loadSorted<Complaint>('complaints');
export const saveComplaint = (c: Complaint) => put('complaints', c.id, c);
export const deleteComplaint = (id: string) => del('complaints', id);

/* ---------- employees (HRMS) ---------- */
export const loadEmployees = () => loadSorted<Employee>('employees');
export const saveEmployee = (e: Employee) => put('employees', e.id, e);
export const deleteEmployee = (id: string) => del('employees', id);

/* ---------- attendance register ---------- */
export const loadAttendance = () => loadSorted<AttendanceRecord>('attendance');
export const saveAttendance = (a: AttendanceRecord) => put('attendance', a.id, a);
export const deleteAttendance = (id: string) => del('attendance', id);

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
