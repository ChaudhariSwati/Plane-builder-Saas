import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { CompanyProfile, PriceListMeta, PriceRow, Quote } from './types';
import * as db from './services/storage';
import { PriceIndex } from './lib/pricing';

interface Manifest {
  lists: { id: string; brand: string; name: string; effectiveDate: string; file: string; defaultDiscount: number; version?: number }[];
}

interface AppState {
  ready: boolean;
  profile: CompanyProfile;
  lists: PriceListMeta[];
  index: PriceIndex;
  quotes: Quote[];
  saveProfile: (p: CompanyProfile) => Promise<void>;
  addList: (meta: PriceListMeta, rows: PriceRow[]) => Promise<void>;
  updateList: (id: string, patch: Partial<PriceListMeta>) => Promise<void>;
  removeList: (id: string) => Promise<void>;
  getListRows: (id: string) => PriceRow[];
  upsertQuote: (q: Quote) => Promise<void>;
  removeQuote: (id: string) => Promise<void>;
  takeQuoteNumber: () => Promise<string>;
  toast: (msg: string) => void;
}

const Ctx = createContext<AppState | null>(null);

export function useApp() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useApp outside provider');
  return c;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [profile, setProfile] = useState<CompanyProfile>(db.defaultProfile);
  const [lists, setLists] = useState<PriceListMeta[]>([]);
  const [rowsById, setRowsById] = useState<Record<string, PriceRow[]>>({});
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [toastMsg, setToastMsg] = useState('');

  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg((m) => (m === msg ? '' : m)), 2600);
  }, []);

  useEffect(() => {
    (async () => {
      const [p, metas, qs] = await Promise.all([db.loadProfile(), db.loadListMetas(), db.loadQuotes()]);
      let current = metas;
      // Install any built-in price list shipped in /public/pricelists that this browser does not have yet.
      try {
        const man: Manifest = await (await fetch('/pricelists/manifest.json')).json();
        for (const b of man.lists) {
          const have = current.find((m) => m.id === b.id);
          if (have && (have.version ?? 1) >= (b.version ?? 1)) continue;
          const data: { items: PriceRow[] } = await (await fetch('/pricelists/' + b.file)).json();
          await db.saveListItems(b.id, data.items);
          const meta: PriceListMeta = {
            ...b,
            itemCount: data.items.length,
            enabled: have?.enabled ?? true,
            defaultDiscount: have?.defaultDiscount ?? b.defaultDiscount,
            source: 'builtin',
          };
          current = have ? current.map((m) => (m.id === b.id ? meta : m)) : [...current, meta];
        }
        await db.saveListMetas(current);
      } catch (e) {
        console.error('Could not load built-in price lists', e);
      }
      const rows: Record<string, PriceRow[]> = {};
      for (const m of current) rows[m.id] = await db.loadListItems(m.id);
      setProfile(p);
      setLists(current);
      setRowsById(rows);
      setQuotes(qs);
      setReady(true);
    })();
  }, []);

  const index = useMemo(
    () => new PriceIndex(lists.map((meta) => ({ meta, rows: rowsById[meta.id] ?? [] }))),
    [lists, rowsById],
  );

  const value: AppState = {
    ready,
    profile,
    lists,
    index,
    quotes,
    toast,
    saveProfile: async (p) => {
      setProfile(p);
      await db.saveProfile(p);
    },
    addList: async (meta, rows) => {
      await db.saveListItems(meta.id, rows);
      const next = [...lists.filter((l) => l.id !== meta.id), meta];
      await db.saveListMetas(next);
      setRowsById((r) => ({ ...r, [meta.id]: rows }));
      setLists(next);
    },
    updateList: async (id, patch) => {
      const next = lists.map((l) => (l.id === id ? { ...l, ...patch } : l));
      await db.saveListMetas(next);
      setLists(next);
    },
    removeList: async (id) => {
      const next = lists.filter((l) => l.id !== id);
      await db.saveListMetas(next);
      await db.deleteListItems(id);
      setLists(next);
      setRowsById((r) => {
        const c = { ...r };
        delete c[id];
        return c;
      });
    },
    getListRows: (id) => rowsById[id] ?? [],
    upsertQuote: async (q) => {
      await db.saveQuote(q);
      setQuotes((qs) => [q, ...qs.filter((x) => x.id !== q.id)].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    },
    removeQuote: async (id) => {
      await db.deleteQuote(id);
      setQuotes((qs) => qs.filter((x) => x.id !== id));
    },
    takeQuoteNumber: async () => {
      const n = profile.nextQuoteNo;
      const p = { ...profile, nextQuoteNo: n + 1 };
      setProfile(p);
      await db.saveProfile(p);
      return `${profile.quotePrefix}${String(n).padStart(4, '0')}`;
    },
  };

  return (
    <Ctx.Provider value={value}>
      {children}
      {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
    </Ctx.Provider>
  );
}
