/**
 * Storage layer. Everything the app saves goes through this file.
 *
 * Today it uses IndexedDB in the browser (works offline, no server needed).
 * To turn this into a hosted multi-user SaaS later, replace these functions
 * with API calls (e.g. Supabase / your own Node backend) keeping the same
 * signatures – the rest of the app does not need to change.
 */
import type { CompanyProfile, PriceListMeta, PriceRow, Quote } from '../types';

const DB_NAME = 'quotedesk';
const DB_VERSION = 1;
const STORES = ['kv', 'priceItems', 'quotes'] as const;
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
export async function loadQuotes(): Promise<Quote[]> {
  const q = await all<Quote>('quotes');
  return q.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export const saveQuote = (q: Quote) => put('quotes', q.id, q);
export const deleteQuote = (id: string) => del('quotes', id);

/* ---------- small UI state (current draft) ---------- */
export const loadDraft = () => get<Quote>('kv', 'draft');
export const saveDraft = (q: Quote) => put('kv', 'draft', q);
