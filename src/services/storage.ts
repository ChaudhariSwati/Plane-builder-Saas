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
  InventoryItem,
  InventoryMovement,
  Lead,
  PaymentRecord,
  PriceListMeta,
  PriceRow,
  Quote,
} from '../types';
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

/* ---------- small UI state (current draft) ---------- */
export const loadDraft = () => get<Quote>('kv', 'draft');
export const saveDraft = (q: Quote) => put('kv', 'draft', q);

/* ---------- leads ---------- */
export const loadLeads = () => loadSorted<Lead>('leads');
export const saveLead = (l: Lead) => put('leads', l.id, l);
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
