import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type {
  CompanyProfile,
  Complaint,
  DispatchLine,
  DispatchRecord,
  Employee,
  Holiday,
  InventoryItem,
  InventoryMovement,
  Lead,
  LeaveRequest,
  MovementType,
  PaymentRecord,
  PriceListMeta,
  PriceRow,
  Quote,
  AttendanceRecord,
} from './types';
import * as db from './services/storage';
import { PriceIndex } from './lib/pricing';
import { catKey, uid } from './lib/format';
import { applyInventoryDelta, pruneDismissedNotifications, reconcileQuoteStockReservation, type WorkspaceNotification } from './lib/operations';

interface Manifest {
  lists: { id: string; brand: string; name: string; effectiveDate: string; file: string; defaultDiscount: number; version?: number }[];
}

interface AppState {
  ready: boolean;
  profile: CompanyProfile;
  lists: PriceListMeta[];
  index: PriceIndex;
  quotes: Quote[];
  leads: Lead[];
  payments: PaymentRecord[];
  inventory: InventoryItem[];
  movements: InventoryMovement[];
  dispatches: DispatchRecord[];
  complaints: Complaint[];
  employees: Employee[];
  attendance: AttendanceRecord[];
  leaveRequests: LeaveRequest[];
  holidays: Holiday[];
  activeUserId: string;
  dismissedNotifications: Record<string, string>;
  dismissNotification: (n: Pick<WorkspaceNotification, 'id' | 'fingerprint'>, activeNotifications?: WorkspaceNotification[]) => Promise<void>;
  dismissAllNotifications: (items: WorkspaceNotification[]) => Promise<void>;
  saveProfile: (p: CompanyProfile) => Promise<void>;
  addList: (meta: PriceListMeta, rows: PriceRow[]) => Promise<void>;
  updateList: (id: string, patch: Partial<PriceListMeta>) => Promise<void>;
  removeList: (id: string) => Promise<void>;
  getListRows: (id: string) => PriceRow[];
  upsertQuote: (q: Quote) => Promise<void>;
  removeQuote: (id: string) => Promise<void>;
  takeQuoteNumber: () => Promise<string>;
  upsertLead: (l: Lead) => Promise<void>;
  removeLead: (id: string) => Promise<void>;
  upsertPayment: (p: PaymentRecord) => Promise<void>;
  removePayment: (id: string) => Promise<void>;
  upsertInventoryItem: (item: InventoryItem) => Promise<void>;
  removeInventoryItem: (id: string) => Promise<void>;
  adjustInventory: (itemId: string, delta: number, type: MovementType, referenceId: string, note: string) => Promise<void>;
  upsertDispatch: (d: DispatchRecord) => Promise<void>;
  removeDispatch: (id: string) => Promise<void>;
  takeDispatchNumber: () => Promise<string>;
  upsertComplaint: (c: Complaint) => Promise<void>;
  removeComplaint: (id: string) => Promise<void>;
  takeComplaintNumber: () => Promise<string>;
  upsertEmployee: (e: Employee) => Promise<void>;
  removeEmployee: (id: string) => Promise<void>;
  upsertAttendance: (a: AttendanceRecord) => Promise<void>;
  removeAttendance: (id: string) => Promise<void>;
  upsertLeaveRequest: (r: LeaveRequest) => Promise<void>;
  removeLeaveRequest: (id: string) => Promise<void>;
  upsertHoliday: (h: Holiday) => Promise<void>;
  removeHoliday: (id: string) => Promise<void>;
  setActiveUserId: (id: string) => Promise<void>;
  reloadWorkspace: () => Promise<void>;
  toast: (msg: string) => void;
}

const Ctx = createContext<AppState | null>(null);

export function useApp() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useApp outside provider');
  return c;
}

function sortByCreatedDesc<T extends { createdAt: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [profile, setProfile] = useState<CompanyProfile>(db.defaultProfile);
  const [lists, setLists] = useState<PriceListMeta[]>([]);
  const [rowsById, setRowsById] = useState<Record<string, PriceRow[]>>({});
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [movements, setMovements] = useState<InventoryMovement[]>([]);
  const [dispatches, setDispatches] = useState<DispatchRecord[]>([]);
  const [complaints, setComplaints] = useState<Complaint[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [activeUserId, setActiveUserIdState] = useState('');
  const [dismissedNotifications, setDismissedNotifications] = useState<Record<string, string>>({});
  const [toastMsg, setToastMsg] = useState('');

  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg((m) => (m === msg ? '' : m)), 2800);
  }, []);

  const loadAll = useCallback(async () => {
    const [p, metas, qs, ls, pays, inv, movs, disps, comps, emps, atts, leaves, hols, actId, dismissed] = await Promise.all([
      db.loadProfile(),
      db.loadListMetas(),
      db.loadQuotes(),
      db.loadLeads(),
      db.loadPayments(),
      db.loadInventory(),
      db.loadMovements(),
      db.loadDispatches(),
      db.loadComplaints(),
      db.loadEmployees(),
      db.loadAttendance(),
      db.loadLeaveRequests(),
      db.loadHolidays(),
      db.loadActiveUserId(),
      db.loadDismissedNotifications(),
    ]);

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
    setLeads(ls);
    setPayments(pays);
    setInventory(inv);
    setMovements(movs);
    setDispatches(disps);
    setComplaints(comps);
    setEmployees(emps);
    setAttendance(atts);
    setLeaveRequests(leaves);
    setHolidays(hols);
    setActiveUserIdState(actId);
    setDismissedNotifications(dismissed);
    setReady(true);
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const index = useMemo(
    () => new PriceIndex(lists.map((meta) => ({ meta, rows: rowsById[meta.id] ?? [] }))),
    [lists, rowsById],
  );

  const adjustInventory = useCallback(
    async (itemId: string, delta: number, type: MovementType, referenceId: string, note: string) => {
      const target = inventory.find((x) => x.id === itemId);
      if (!target || delta === 0) return;
      const now = new Date().toISOString();
      const updated = applyInventoryDelta(target, delta, now);
      const movement: InventoryMovement = {
        id: uid(),
        itemId: target.id,
        cat: target.cat,
        type,
        delta,
        referenceId,
        note,
        createdAt: now,
      };
      await Promise.all([db.saveInventoryItem(updated), db.saveMovement(movement)]);
      setInventory((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      setMovements((prev) => [movement, ...prev]);
    },
    [inventory],
  );

  const deductLinesFromInventory = useCallback(
    async (lines: DispatchLine[], type: MovementType, referenceId: string, note: string): Promise<InventoryItem[]> => {
      if (!lines.length) return inventory;
      const now = new Date().toISOString();
      const updatedMap = new Map<string, InventoryItem>();
      const newMovements: InventoryMovement[] = [];

      for (const line of lines) {
        if (line.qty <= 0) continue;
        const match =
          (line.inventoryItemId ? inventory.find((i) => i.id === line.inventoryItemId) : undefined) ??
          inventory.find((i) => catKey(i.cat) === catKey(line.cat));
        if (!match) continue;
        const current = updatedMap.get(match.id) ?? match;
        const updated = applyInventoryDelta(current, -line.qty, now);
        updatedMap.set(match.id, updated);
        newMovements.push({
          id: uid(),
          itemId: match.id,
          cat: match.cat,
          type,
          delta: -line.qty,
          referenceId,
          note,
          createdAt: now,
        });
      }

      if (!updatedMap.size) return inventory;
      await Promise.all([
        ...Array.from(updatedMap.values()).map((it) => db.saveInventoryItem(it)),
        ...newMovements.map((m) => db.saveMovement(m)),
      ]);
      const nextInventory = inventory.map((it) => updatedMap.get(it.id) ?? it);
      setInventory(nextInventory);
      setMovements((prev) => [...newMovements, ...prev]);
      return nextInventory;
    },
    [inventory],
  );

  const takeSeqNumber = async (
    prefixKey: 'quotePrefix' | 'dispatchPrefix' | 'complaintPrefix',
    nextKey: 'nextQuoteNo' | 'nextDispatchNo' | 'nextComplaintNo',
    fallbackPrefix: string,
  ): Promise<string> => {
    const prefix = profile[prefixKey] ?? fallbackPrefix;
    const n = profile[nextKey] ?? 1;
    const updated: CompanyProfile = { ...profile, [nextKey]: n + 1 };
    setProfile(updated);
    await db.saveProfile(updated);
    return `${prefix}${String(n).padStart(4, '0')}`;
  };

  const value: AppState = {
    ready,
    profile,
    lists,
    index,
    quotes,
    leads,
    payments,
    inventory,
    movements,
    dispatches,
    complaints,
    employees,
    attendance,
    leaveRequests,
    holidays,
    activeUserId,
    dismissedNotifications,
    dismissNotification: async (n, activeNotifications) => {
      const base = activeNotifications
        ? pruneDismissedNotifications(activeNotifications, dismissedNotifications)
        : dismissedNotifications;
      const next = { ...base, [n.id]: n.fingerprint };
      setDismissedNotifications(next);
      await db.saveDismissedNotifications(next);
    },
    dismissAllNotifications: async (items) => {
      const next: Record<string, string> = {};
      for (const n of items) next[n.id] = n.fingerprint;
      setDismissedNotifications(next);
      await db.saveDismissedNotifications(next);
    },
    toast,
    saveProfile: async (p) => {
      setProfile(p);
      await db.saveProfile(p);
    },
    addList: async (meta, rows) => {
      await db.saveListItems(meta.id, rows);
      const next = lists.some((l) => l.id === meta.id)
        ? lists.map((l) => (l.id === meta.id ? meta : l))
        : [...lists, meta];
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
      const prevQuote = quotes.find((x) => x.id === q.id);
      const { updatedInventory, nextReservedByCat } = reconcileQuoteStockReservation(
        q,
        prevQuote?.reservedByCat,
        dispatches,
        inventory,
      );
      const savedQuote: Quote = {
        ...q,
        reservedByCat: Object.keys(nextReservedByCat).length ? nextReservedByCat : undefined,
      };
      await Promise.all([
        db.saveQuote(savedQuote),
        ...updatedInventory.map((it) => db.saveInventoryItem(it)),
      ]);
      if (updatedInventory.length) {
        const byId = new Map(updatedInventory.map((it) => [it.id, it]));
        setInventory((prev) => prev.map((it) => byId.get(it.id) ?? it));
      }
      setQuotes((qs) => sortByCreatedDesc([savedQuote, ...qs.filter((x) => x.id !== savedQuote.id)]));
    },
    removeQuote: async (id) => {
      const prevQuote = quotes.find((x) => x.id === id);
      const { updatedInventory } = reconcileQuoteStockReservation(
        null,
        prevQuote?.reservedByCat,
        dispatches,
        inventory,
      );
      await Promise.all([
        db.deleteQuote(id),
        ...updatedInventory.map((it) => db.saveInventoryItem(it)),
      ]);
      if (updatedInventory.length) {
        const byId = new Map(updatedInventory.map((it) => [it.id, it]));
        setInventory((prev) => prev.map((it) => byId.get(it.id) ?? it));
      }
      setQuotes((qs) => qs.filter((x) => x.id !== id));
    },
    takeQuoteNumber: () => takeSeqNumber('quotePrefix', 'nextQuoteNo', 'Q-'),
    upsertLead: async (l) => {
      await db.saveLead(l);
      setLeads((prev) => sortByCreatedDesc([l, ...prev.filter((x) => x.id !== l.id)]));
    },
    removeLead: async (id) => {
      await db.deleteLead(id);
      setLeads((prev) => prev.filter((x) => x.id !== id));
    },
    upsertPayment: async (p) => {
      await db.savePayment(p);
      setPayments((prev) => sortByCreatedDesc([p, ...prev.filter((x) => x.id !== p.id)]));
    },
    removePayment: async (id) => {
      await db.deletePayment(id);
      setPayments((prev) => prev.filter((x) => x.id !== id));
    },
    upsertInventoryItem: async (item) => {
      await db.saveInventoryItem(item);
      setInventory((prev) =>
        [item, ...prev.filter((x) => x.id !== item.id)].sort((a, b) => a.cat.localeCompare(b.cat)),
      );
    },
    removeInventoryItem: async (id) => {
      await db.deleteInventoryItem(id);
      setInventory((prev) => prev.filter((x) => x.id !== id));
    },
    adjustInventory,
    upsertDispatch: async (d) => {
      const shouldDeduct =
        !d.stockDeducted && (d.status === 'Dispatched' || d.status === 'In Transit' || d.status === 'Delivered');
      const finalRecord = shouldDeduct ? { ...d, stockDeducted: true } : d;
      const nextDispatches = sortByCreatedDesc([finalRecord, ...dispatches.filter((x) => x.id !== finalRecord.id)]);
      await db.saveDispatch(finalRecord);
      setDispatches(nextDispatches);
      if (shouldDeduct) {
        const nextInventory = await deductLinesFromInventory(
          finalRecord.items,
          'Dispatch',
          finalRecord.challanNo,
          `Dispatched to ${finalRecord.customerName}`,
        );
        const linkedQuote = finalRecord.quoteId ? quotes.find((q) => q.id === finalRecord.quoteId) : undefined;
        if (linkedQuote) {
          const { updatedInventory, nextReservedByCat } = reconcileQuoteStockReservation(
            linkedQuote,
            linkedQuote.reservedByCat,
            nextDispatches,
            nextInventory,
          );
          const updatedQuote: Quote = {
            ...linkedQuote,
            reservedByCat: Object.keys(nextReservedByCat).length ? nextReservedByCat : undefined,
          };
          await Promise.all([
            db.saveQuote(updatedQuote),
            ...updatedInventory.map((it) => db.saveInventoryItem(it)),
          ]);
          if (updatedInventory.length) {
            const byId = new Map(updatedInventory.map((it) => [it.id, it]));
            setInventory((prev) => prev.map((it) => byId.get(it.id) ?? it));
          }
          setQuotes((qs) => sortByCreatedDesc([updatedQuote, ...qs.filter((x) => x.id !== updatedQuote.id)]));
        }
      }
    },
    removeDispatch: async (id) => {
      await db.deleteDispatch(id);
      setDispatches((prev) => prev.filter((x) => x.id !== id));
    },
    takeDispatchNumber: () => takeSeqNumber('dispatchPrefix', 'nextDispatchNo', 'DC-'),
    upsertComplaint: async (c) => {
      const shouldDeduct = !c.sparesDeducted && c.sparesUsed.length > 0 && (c.status === 'Resolved' || c.status === 'Closed');
      const finalRecord = shouldDeduct ? { ...c, sparesDeducted: true } : c;
      await db.saveComplaint(finalRecord);
      setComplaints((prev) => sortByCreatedDesc([finalRecord, ...prev.filter((x) => x.id !== finalRecord.id)]));
      if (shouldDeduct) {
        await deductLinesFromInventory(
          finalRecord.sparesUsed,
          'Complaint Spare',
          finalRecord.ticketNo,
          `Spare used for ${finalRecord.customerName}`,
        );
      }
    },
    removeComplaint: async (id) => {
      await db.deleteComplaint(id);
      setComplaints((prev) => prev.filter((x) => x.id !== id));
    },
    takeComplaintNumber: () => takeSeqNumber('complaintPrefix', 'nextComplaintNo', 'CMP-'),
    upsertEmployee: async (e) => {
      await db.saveEmployee(e);
      setEmployees((prev) => sortByCreatedDesc([e, ...prev.filter((x) => x.id !== e.id)]));
    },
    removeEmployee: async (id) => {
      await db.deleteEmployee(id);
      setEmployees((prev) => prev.filter((x) => x.id !== id));
    },
    upsertAttendance: async (a) => {
      await db.saveAttendance(a);
      setAttendance((prev) => sortByCreatedDesc([a, ...prev.filter((x) => x.id !== a.id)]));
    },
    removeAttendance: async (id: string) => {
      await db.deleteAttendance(id);
      setAttendance((prev) => prev.filter((x) => x.id !== id));
    },
    upsertLeaveRequest: async (r: LeaveRequest) => {
      const next = sortByCreatedDesc([r, ...leaveRequests.filter((x) => x.id !== r.id)]);
      setLeaveRequests(next);
      await db.saveLeaveRequests(next);
    },
    removeLeaveRequest: async (id: string) => {
      const next = leaveRequests.filter((x) => x.id !== id);
      setLeaveRequests(next);
      await db.saveLeaveRequests(next);
    },
    upsertHoliday: async (h: Holiday) => {
      const next = [h, ...holidays.filter((x) => x.id !== h.id)].sort((a, b) => a.date.localeCompare(b.date));
      setHolidays(next);
      await db.saveHolidays(next);
    },
    removeHoliday: async (id: string) => {
      const next = holidays.filter((x) => x.id !== id);
      setHolidays(next);
      await db.saveHolidays(next);
    },
    setActiveUserId: async (id: string) => {
      setActiveUserIdState(id);
      await db.saveActiveUserId(id);
    },
    reloadWorkspace: loadAll,
  };

  return (
    <Ctx.Provider value={value}>
      {children}
      {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
    </Ctx.Provider>
  );
}
