import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type {
  CompanyProfile,
  Complaint,
  Customer,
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
  SalesOrder,
  AttendanceRecord,
} from './types';
import { useOptionalAuth } from './AuthContext';
import * as db from './services/storage';
import { PriceIndex } from './lib/pricing';
import { catKey, todayISO, uid } from './lib/format';
import { buildSalesOrderFromQuote } from './lib/supabaseMappers';
import { pruneDismissedNotifications, reconcileQuoteStockReservation, type WorkspaceNotification } from './lib/operations';

interface Manifest {
  lists: { id: string; brand: string; name: string; effectiveDate: string; file: string; defaultDiscount: number; version?: number }[];
}

interface LocalImportState {
  leadsCount: number;
  quotesCount: number;
  importing: boolean;
  done: boolean;
}

interface LocalOpsImportState {
  paymentsCount: number;
  dispatchesCount: number;
  importing: boolean;
  done: boolean;
}

interface LocalInvCompImportState {
  inventoryCount: number;
  complaintsCount: number;
  importing: boolean;
  done: boolean;
}

interface LocalHrmsImportState {
  employeesCount: number;
  attendanceCount: number;
  leavesCount: number;
  holidaysCount: number;
  importing: boolean;
  done: boolean;
}

interface AppState {
  ready: boolean;
  salesLoading: boolean;
  salesError: string;
  localImport: LocalImportState;
  importLocalData: () => Promise<void>;
  localOpsImport: LocalOpsImportState;
  importLocalOpsData: () => Promise<void>;
  localInvCompImport: LocalInvCompImportState;
  importLocalInvCompData: () => Promise<void>;
  localHrmsImport: LocalHrmsImportState;
  importLocalHrmsData: () => Promise<void>;
  profile: CompanyProfile;
  lists: PriceListMeta[];
  index: PriceIndex;
  quotes: Quote[];
  customers: Customer[];
  salesOrders: SalesOrder[];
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
  upsertCustomer: (c: Customer) => Promise<void>;
  upsertSalesOrder: (o: SalesOrder) => Promise<void>;
  convertQuoteToOrder: (quoteId: string) => Promise<SalesOrder>;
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
  const auth = useOptionalAuth();
  const [ready, setReady] = useState(false);
  const [salesLoading, setSalesLoading] = useState(false);
  const [salesError, setSalesError] = useState('');
  const [localImport, setLocalImport] = useState<LocalImportState>({
    leadsCount: 0,
    quotesCount: 0,
    importing: false,
    done: true,
  });
  const [localOpsImport, setLocalOpsImport] = useState<LocalOpsImportState>({
    paymentsCount: 0,
    dispatchesCount: 0,
    importing: false,
    done: true,
  });
  const [localInvCompImport, setLocalInvCompImport] = useState<LocalInvCompImportState>({
    inventoryCount: 0,
    complaintsCount: 0,
    importing: false,
    done: true,
  });
  const [localHrmsImport, setLocalHrmsImport] = useState<LocalHrmsImportState>({
    employeesCount: 0,
    attendanceCount: 0,
    leavesCount: 0,
    holidaysCount: 0,
    importing: false,
    done: true,
  });
  const [profile, setProfile] = useState<CompanyProfile>(db.defaultProfile);
  const [lists, setLists] = useState<PriceListMeta[]>([]);
  const [rowsById, setRowsById] = useState<Record<string, PriceRow[]>>({});
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [salesOrders, setSalesOrders] = useState<SalesOrder[]>([]);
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

  const authUserId = auth?.profile?.id ?? '';
  const authCompanyId = auth?.profile?.company_id ?? '';
  const authRole = auth?.profile?.role ?? '';

  const loadAll = useCallback(async () => {
    // Sync auth context into storage layer before querying Supabase
    if (authCompanyId && authUserId) {
      db.setStorageAuthContext({ companyId: authCompanyId, userId: authUserId, role: authRole });
    } else {
      db.setStorageAuthContext(null);
    }

    const [p, metas, actId, dismissed] = await Promise.all([
      db.loadProfile(),
      db.loadListMetas(),
      db.loadActiveUserId(),
      db.loadDismissedNotifications(authUserId),
    ]);

    let qs: Quote[] = [];
    let custs: Customer[] = [];
    let orders: SalesOrder[] = [];
    let ls: Lead[] = [];
    let pays: PaymentRecord[] = [];
    let disps: DispatchRecord[] = [];
    let inv: InventoryItem[] = [];
    let movs: InventoryMovement[] = [];
    let comps: Complaint[] = [];
    let emps: Employee[] = [];
    let atts: AttendanceRecord[] = [];
    let leaves: LeaveRequest[] = [];
    let hols: Holiday[] = [];
    if (authCompanyId && authUserId) {
      setSalesLoading(true);
      setSalesError('');
      try {
        [qs, custs, orders, ls, pays, disps, inv, movs, comps, emps, atts, leaves, hols] = await Promise.all([
          db.loadQuotes(),
          db.loadCustomers(),
          db.loadSalesOrders(),
          db.loadLeads(),
          db.loadPayments(),
          db.loadDispatches(),
          db.loadInventory(),
          db.loadMovements(),
          db.loadComplaints(),
          db.loadEmployees(),
          db.loadAttendance(),
          db.loadLeaveRequests(),
          db.loadHolidays(),
        ]);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not load company data from Supabase.';
        setSalesError(msg);
      } finally {
        setSalesLoading(false);
      }

      // Check for unmigrated local IndexedDB records
      try {
        const [
          done, opsDone, icDone, hrmsDone,
          locLeads, locQuotes, locPays, locDisps, locInv, locComps,
          locEmps, locAtts, locLeaves, locHols,
        ] = await Promise.all([
          db.loadLocalMigrationDone(),
          db.loadLocalOpsMigrationDone(),
          db.loadLocalInvCompMigrationDone(),
          db.loadLocalHrmsMigrationDone(),
          db.loadLocalLeads(),
          db.loadLocalQuotes(),
          db.loadLocalPayments(),
          db.loadLocalDispatches(),
          db.loadLocalInventory(),
          db.loadLocalComplaints(),
          db.loadLocalEmployees(),
          db.loadLocalAttendance(),
          db.loadLocalLeaveRequests(),
          db.loadLocalHolidays(),
        ]);
        setLocalImport({
          leadsCount: locLeads.length,
          quotesCount: locQuotes.length,
          importing: false,
          done: done || (locLeads.length === 0 && locQuotes.length === 0),
        });
        setLocalOpsImport({
          paymentsCount: locPays.length,
          dispatchesCount: locDisps.length,
          importing: false,
          done: opsDone || (locPays.length === 0 && locDisps.length === 0),
        });
        setLocalInvCompImport({
          inventoryCount: locInv.length,
          complaintsCount: locComps.length,
          importing: false,
          done: icDone || (locInv.length === 0 && locComps.length === 0),
        });
        const totalLocalHrms = locEmps.length + locAtts.length + locLeaves.length + locHols.length;
        setLocalHrmsImport({
          employeesCount: locEmps.length,
          attendanceCount: locAtts.length,
          leavesCount: locLeaves.length,
          holidaysCount: locHols.length,
          importing: false,
          done: hrmsDone || totalLocalHrms === 0,
        });
      } catch {
        /* ignore local read error */
      }
    } else {
      setSalesError('');
      setSalesLoading(false);
    }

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
    setCustomers(custs);
    setSalesOrders(orders);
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
  }, [authCompanyId, authUserId, authRole]);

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
      const movementId = uid();
      const now = new Date().toISOString();
      try {
        const updated = await db.adjustInventoryStockAtomic({
          itemId,
          delta,
          type,
          referenceId,
          note,
          movementId,
        });
        const movement: InventoryMovement = {
          id: movementId,
          itemId: target.id,
          cat: target.cat,
          type,
          delta,
          referenceId,
          note,
          createdAt: now,
        };
        setSalesError('');
        setInventory((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
        setMovements((prev) => [movement, ...prev]);
        void auth?.logActivity('inventory.adjusted', 'inventory', updated.cat, { delta, type, referenceId });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to adjust stock.';
        setSalesError(msg);
        toast(msg);
        throw err;
      }
    },
    [inventory, auth, toast],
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
        const movementId = uid();
        const updated = await db.adjustInventoryStockAtomic({
          itemId: match.id,
          delta: -line.qty,
          type,
          referenceId,
          note,
          movementId,
        });
        updatedMap.set(match.id, updated);
        newMovements.push({
          id: movementId,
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
      const nextInventory = inventory.map((it) => updatedMap.get(it.id) ?? it);
      setInventory(nextInventory);
      setMovements((prev) => [...newMovements, ...prev]);
      return nextInventory;
    },
    [inventory],
  );

  const takeComplaintNumber = async (): Promise<string> => {
    const prefix = profile.complaintPrefix ?? 'CMP-';
    const fallbackNext = profile.nextComplaintNo ?? 1;
    try {
      return await db.nextComplaintNumberFromSupabase(prefix, fallbackNext);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not generate ticket number.';
      setSalesError(msg);
      toast(msg);
      throw err;
    }
  };

  const importLocalInvCompData = async () => {
    const includeInventory = authRole === 'admin' || authRole === 'store';
    const includeComplaints = authRole === 'admin' || authRole === 'store' || authRole === 'sales';
    setLocalInvCompImport((prev) => ({ ...prev, importing: true }));
    setSalesError('');
    try {
      const res = await db.importLocalInventoryAndComplaints({ includeInventory, includeComplaints });
      const [inv, movs, comps] = await Promise.all([
        db.loadInventory(),
        db.loadMovements(),
        db.loadComplaints(),
      ]);
      setInventory(inv);
      setMovements(movs);
      setComplaints(comps);
      setLocalInvCompImport({ inventoryCount: 0, complaintsCount: 0, importing: false, done: true });
      void auth?.logActivity('migration.local_inv_comp_imported', 'workspace', authCompanyId, {
        inventory_imported: res.inventoryImported,
        movements_imported: res.movementsImported,
        complaints_imported: res.complaintsImported,
      });
      toast(`Imported ${res.inventoryImported} items and ${res.complaintsImported} complaints to Supabase`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to import local inventory/complaints.';
      setSalesError(msg);
      setLocalInvCompImport((prev) => ({ ...prev, importing: false }));
      toast(msg);
    }
  };

  const takeQuoteNumber = async (): Promise<string> => {
    const prefix = profile.quotePrefix ?? 'Q-';
    const fallbackNext = profile.nextQuoteNo ?? 1;
    try {
      return await db.nextQuoteNumberFromSupabase(prefix, fallbackNext);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not generate quote number.';
      setSalesError(msg);
      toast(msg);
      throw err;
    }
  };

  const importLocalData = async () => {
    setLocalImport((prev) => ({ ...prev, importing: true }));
    setSalesError('');
    try {
      const res = await db.importLocalLeadsAndQuotes(profile.gstin);
      const [qs, ls] = await Promise.all([db.loadQuotes(), db.loadLeads()]);
      setQuotes(qs);
      setLeads(ls);
      setLocalImport({ leadsCount: 0, quotesCount: 0, importing: false, done: true });
      void auth?.logActivity('migration.local_imported', 'workspace', authCompanyId, {
        leads_imported: res.leadsImported,
        quotes_imported: res.quotesImported,
      });
      toast(`Imported ${res.leadsImported} leads and ${res.quotesImported} quotes to Supabase`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to import local data.';
      setSalesError(msg);
      setLocalImport((prev) => ({ ...prev, importing: false }));
      toast(msg);
    }
  };

  const takeDispatchNumber = async (): Promise<string> => {
    const prefix = profile.dispatchPrefix ?? 'DC-';
    const fallbackNext = profile.nextDispatchNo ?? 1;
    try {
      return await db.nextDispatchNumberFromSupabase(prefix, fallbackNext);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not generate challan number.';
      setSalesError(msg);
      toast(msg);
      throw err;
    }
  };

  const importLocalOpsData = async () => {
    const includePayments = authRole === 'admin' || authRole === 'sales';
    const includeDispatches = authRole === 'admin' || authRole === 'store';
    setLocalOpsImport((prev) => ({ ...prev, importing: true }));
    setSalesError('');
    try {
      const res = await db.importLocalPaymentsAndDispatches({ includePayments, includeDispatches });
      const [pays, disps] = await Promise.all([db.loadPayments(), db.loadDispatches()]);
      setPayments(pays);
      setDispatches(disps);
      setLocalOpsImport({ paymentsCount: 0, dispatchesCount: 0, importing: false, done: true });
      void auth?.logActivity('migration.local_ops_imported', 'workspace', authCompanyId, {
        payments_imported: res.paymentsImported,
        dispatches_imported: res.dispatchesImported,
      });
      toast(`Imported ${res.paymentsImported} payments and ${res.dispatchesImported} dispatches to Supabase`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to import local payments/dispatches.';
      setSalesError(msg);
      setLocalOpsImport((prev) => ({ ...prev, importing: false }));
      toast(msg);
    }
  };

  const importLocalHrmsData = async () => {
    setLocalHrmsImport((prev) => ({ ...prev, importing: true }));
    setSalesError('');
    try {
      const res = await db.importLocalHrmsData();
      const [emps, atts, leaves, hols] = await Promise.all([
        db.loadEmployees(),
        db.loadAttendance(),
        db.loadLeaveRequests(),
        db.loadHolidays(),
      ]);
      setEmployees(emps);
      setAttendance(atts);
      setLeaveRequests(leaves);
      setHolidays(hols);
      setLocalHrmsImport({
        employeesCount: 0,
        attendanceCount: 0,
        leavesCount: 0,
        holidaysCount: 0,
        importing: false,
        done: true,
      });
      void auth?.logActivity('migration.local_hrms_imported', 'workspace', authCompanyId, {
        employees_imported: res.employeesImported,
        attendance_imported: res.attendanceImported,
        leaves_imported: res.leavesImported,
        holidays_imported: res.holidaysImported,
      });
      toast(`Imported ${res.employeesImported} staff & ${res.attendanceImported} attendance rows to Supabase`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to import local HRMS data.';
      setSalesError(msg);
      setLocalHrmsImport((prev) => ({ ...prev, importing: false }));
      toast(msg);
    }
  };

  const value: AppState = {
    ready,
    salesLoading,
    salesError,
    localImport,
    importLocalData,
    localOpsImport,
    importLocalOpsData,
    localInvCompImport,
    importLocalInvCompData,
    localHrmsImport,
    importLocalHrmsData,
    profile,
    lists,
    index,
    quotes,
    customers,
    salesOrders,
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
      await db.saveDismissedNotifications(next, authUserId);
    },
    dismissAllNotifications: async (items) => {
      const next: Record<string, string> = { ...dismissedNotifications };
      for (const n of items) next[n.id] = n.fingerprint;
      setDismissedNotifications(next);
      await db.saveDismissedNotifications(next, authUserId);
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
      try {
        await Promise.all([
          db.saveQuote(savedQuote, profile.gstin),
          ...updatedInventory.map((it) => db.saveInventoryItem(it)),
        ]);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to save quotation.';
        setSalesError(msg);
        toast(msg);
        throw err;
      }
      setSalesError('');
      if (updatedInventory.length) {
        const byId = new Map(updatedInventory.map((it) => [it.id, it]));
        setInventory((prev) => prev.map((it) => byId.get(it.id) ?? it));
      }
      setQuotes((qs) => sortByCreatedDesc([savedQuote, ...qs.filter((x) => x.id !== savedQuote.id)]));
      void auth?.logActivity(
        prevQuote ? 'quote.updated' : 'quote.created',
        'quote',
        savedQuote.number || savedQuote.id,
        { party: savedQuote.party.name || 'Unnamed', status: savedQuote.status || 'Draft' },
      );
    },
    removeQuote: async (id) => {
      const prevQuote = quotes.find((x) => x.id === id);
      const { updatedInventory } = reconcileQuoteStockReservation(
        null,
        prevQuote?.reservedByCat,
        dispatches,
        inventory,
      );
      try {
        await Promise.all([
          db.deleteQuote(id),
          ...updatedInventory.map((it) => db.saveInventoryItem(it)),
        ]);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to delete quotation.';
        setSalesError(msg);
        toast(msg);
        throw err;
      }
      setSalesError('');
      if (updatedInventory.length) {
        const byId = new Map(updatedInventory.map((it) => [it.id, it]));
        setInventory((prev) => prev.map((it) => byId.get(it.id) ?? it));
      }
      setQuotes((qs) => qs.filter((x) => x.id !== id));
      void auth?.logActivity('quote.deleted', 'quote', prevQuote?.number || id, {
        party: prevQuote?.party.name || 'Unnamed',
      });
    },
    takeQuoteNumber,
    upsertCustomer: async (c) => {
      const existing = customers.find((x) => x.id === c.id);
      try {
        await db.saveCustomer(c);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to save customer.';
        setSalesError(msg);
        toast(msg);
        throw err;
      }
      setSalesError('');
      setCustomers((prev) =>
        [c, ...prev.filter((x) => x.id !== c.id)].sort((a, b) => a.name.localeCompare(b.name)),
      );
      void auth?.logActivity(
        existing ? 'customer.updated' : 'customer.created',
        'customer',
        c.id,
        { name: c.name, mobile: c.mobile },
      );
    },
    upsertSalesOrder: async (o) => {
      const existing = salesOrders.find((x) => x.id === o.id);
      try {
        await db.saveSalesOrder(o);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to save sales order.';
        setSalesError(msg);
        toast(msg);
        throw err;
      }
      setSalesError('');
      setSalesOrders((prev) => sortByCreatedDesc([o, ...prev.filter((x) => x.id !== o.id)]));
      void auth?.logActivity(
        existing ? 'order.updated' : 'order.created',
        'sales_order',
        o.orderNumber || o.id,
        { quote: o.quoteNumber, status: o.status },
      );
    },
    convertQuoteToOrder: async (quoteId) => {
      const quote = quotes.find((q) => q.id === quoteId);
      if (!quote) throw new Error('Quotation not found.');
      if (quote.status !== 'Approved') {
        throw new Error('Only Approved quotations can be converted to a sales order.');
      }
      if (salesOrders.some((o) => o.quoteId === quote.id)) {
        throw new Error('This quotation has already been converted to a sales order.');
      }
      const orderNumber = await db.nextOrderNumberFromSupabase('SO-', 1);
      const order = buildSalesOrderFromQuote(quote, {
        id: uid(),
        orderNumber,
        orderDate: todayISO(),
        companyGstin: profile.gstin,
      });
      try {
        await db.saveSalesOrder(order);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to convert quotation to order.';
        setSalesError(msg);
        toast(msg);
        throw err;
      }
      setSalesError('');
      setSalesOrders((prev) => sortByCreatedDesc([order, ...prev]));
      void auth?.logActivity('order.created', 'sales_order', order.orderNumber, {
        quote_id: quote.id,
        quote_number: quote.number,
        grand_total: order.grandTotal,
      });
      return order;
    },
    upsertLead: async (l) => {
      const existed = leads.some((x) => x.id === l.id);
      try {
        await db.saveLead(l);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to save lead.';
        setSalesError(msg);
        toast(msg);
        throw err;
      }
      setSalesError('');
      setLeads((prev) => sortByCreatedDesc([l, ...prev.filter((x) => x.id !== l.id)]));
      void auth?.logActivity(
        existed ? 'lead.updated' : 'lead.created',
        'lead',
        l.id,
        { customer: l.customerName, status: l.status },
      );
    },
    removeLead: async (id) => {
      const prevLead = leads.find((x) => x.id === id);
      try {
        await db.deleteLead(id);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to delete lead.';
        setSalesError(msg);
        toast(msg);
        throw err;
      }
      setSalesError('');
      setLeads((prev) => prev.filter((x) => x.id !== id));
      void auth?.logActivity('lead.deleted', 'lead', id, {
        customer: prevLead?.customerName || '',
      });
    },
    upsertPayment: async (p) => {
      const existed = payments.some((x) => x.id === p.id);
      try {
        await db.savePayment(p);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to save payment.';
        setSalesError(msg);
        toast(msg);
        throw err;
      }
      setSalesError('');
      setPayments((prev) => sortByCreatedDesc([p, ...prev.filter((x) => x.id !== p.id)]));
      void auth?.logActivity(
        existed ? 'payment.updated' : 'payment.created',
        'payment',
        p.id,
        { customer: p.customerName, amount: p.amount, mode: p.mode, reference: p.reference },
      );
    },
    removePayment: async (id) => {
      const prevPay = payments.find((x) => x.id === id);
      try {
        await db.deletePayment(id);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to delete payment.';
        setSalesError(msg);
        toast(msg);
        throw err;
      }
      setSalesError('');
      setPayments((prev) => prev.filter((x) => x.id !== id));
      void auth?.logActivity('payment.deleted', 'payment', id, {
        customer: prevPay?.customerName || '',
        amount: prevPay?.amount ?? 0,
      });
    },
    upsertInventoryItem: async (item) => {
      const existed = inventory.some((x) => x.id === item.id);
      try {
        await db.saveInventoryItem(item);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to save inventory item.';
        setSalesError(msg);
        toast(msg);
        throw err;
      }
      setSalesError('');
      setInventory((prev) =>
        [item, ...prev.filter((x) => x.id !== item.id)].sort((a, b) => a.cat.localeCompare(b.cat)),
      );
      void auth?.logActivity(
        existed ? 'inventory.updated' : 'inventory.created',
        'inventory',
        item.cat,
        { name: item.name, stockQty: item.stockQty },
      );
    },
    removeInventoryItem: async (id) => {
      const prevItem = inventory.find((x) => x.id === id);
      try {
        await db.deleteInventoryItem(id);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to delete inventory item.';
        setSalesError(msg);
        toast(msg);
        throw err;
      }
      setSalesError('');
      setInventory((prev) => prev.filter((x) => x.id !== id));
      void auth?.logActivity('inventory.deleted', 'inventory', prevItem?.cat || id, {
        name: prevItem?.name || '',
      });
    },
    adjustInventory,
    upsertDispatch: async (d) => {
      const existed = dispatches.some((x) => x.id === d.id);
      const shouldDeduct =
        !d.stockDeducted && (d.status === 'Dispatched' || d.status === 'In Transit' || d.status === 'Delivered');
      let nextInventory = inventory;
      if (shouldDeduct) {
        try {
          nextInventory = await deductLinesFromInventory(
            d.items,
            'Dispatch',
            d.challanNo,
            `Dispatched to ${d.customerName}`,
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Insufficient stock to dispatch.';
          setSalesError(msg);
          toast(msg);
          throw err;
        }
      }
      const finalRecord = shouldDeduct ? { ...d, stockDeducted: true } : d;
      try {
        await db.saveDispatch(finalRecord);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to save dispatch challan.';
        setSalesError(msg);
        toast(msg);
        throw err;
      }
      setSalesError('');
      const nextDispatches = sortByCreatedDesc([finalRecord, ...dispatches.filter((x) => x.id !== finalRecord.id)]);
      setDispatches(nextDispatches);
      void auth?.logActivity(
        existed ? 'dispatch.updated' : 'dispatch.created',
        'dispatch',
        finalRecord.challanNo || finalRecord.id,
        { customer: finalRecord.customerName, status: finalRecord.status },
      );
      if (shouldDeduct) {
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
            db.saveQuote(updatedQuote, profile.gstin),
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
      const prevDisp = dispatches.find((x) => x.id === id);
      try {
        await db.deleteDispatch(id);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to delete dispatch challan.';
        setSalesError(msg);
        toast(msg);
        throw err;
      }
      setSalesError('');
      setDispatches((prev) => prev.filter((x) => x.id !== id));
      void auth?.logActivity('dispatch.deleted', 'dispatch', prevDisp?.challanNo || id, {
        customer: prevDisp?.customerName || '',
      });
    },
    takeDispatchNumber,
    upsertComplaint: async (c) => {
      const existed = complaints.some((x) => x.id === c.id);
      const shouldDeduct = !c.sparesDeducted && c.sparesUsed.length > 0 && (c.status === 'Resolved' || c.status === 'Closed');
      if (shouldDeduct) {
        try {
          await deductLinesFromInventory(
            c.sparesUsed,
            'Complaint Spare',
            c.ticketNo,
            `Spare used for ${c.customerName}`,
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Insufficient spare stock.';
          setSalesError(msg);
          toast(msg);
          throw err;
        }
      }
      const finalRecord = shouldDeduct ? { ...c, sparesDeducted: true } : c;
      try {
        await db.saveComplaint(finalRecord);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to save complaint ticket.';
        setSalesError(msg);
        toast(msg);
        throw err;
      }
      setSalesError('');
      setComplaints((prev) => sortByCreatedDesc([finalRecord, ...prev.filter((x) => x.id !== finalRecord.id)]));
      void auth?.logActivity(
        existed ? 'complaint.updated' : 'complaint.created',
        'complaint',
        finalRecord.ticketNo || finalRecord.id,
        { customer: finalRecord.customerName, status: finalRecord.status, priority: finalRecord.priority },
      );
    },
    removeComplaint: async (id) => {
      const prevComp = complaints.find((x) => x.id === id);
      try {
        await db.deleteComplaint(id);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to delete complaint ticket.';
        setSalesError(msg);
        toast(msg);
        throw err;
      }
      setSalesError('');
      setComplaints((prev) => prev.filter((x) => x.id !== id));
      void auth?.logActivity('complaint.deleted', 'complaint', prevComp?.ticketNo || id, {
        customer: prevComp?.customerName || '',
      });
    },
    takeComplaintNumber,
    upsertEmployee: async (e) => {
      const existed = employees.some((x) => x.id === e.id);
      try {
        await db.saveEmployee(e);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to save employee.';
        setSalesError(msg);
        toast(msg);
        throw err;
      }
      setSalesError('');
      setEmployees((prev) => sortByCreatedDesc([e, ...prev.filter((x) => x.id !== e.id)]));
      void auth?.logActivity(
        existed ? 'hrms.employee_updated' : 'hrms.employee_created',
        'employee',
        e.name,
        { role: e.role, email: e.email },
      );
    },
    removeEmployee: async (id) => {
      const prevEmp = employees.find((x) => x.id === id);
      try {
        await db.deleteEmployee(id);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to delete employee.';
        setSalesError(msg);
        toast(msg);
        throw err;
      }
      setSalesError('');
      setEmployees((prev) => prev.filter((x) => x.id !== id));
      void auth?.logActivity('hrms.employee_deleted', 'employee', prevEmp?.name || id);
    },
    upsertAttendance: async (a) => {
      try {
        await db.saveAttendance(a);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to save attendance.';
        setSalesError(msg);
        toast(msg);
        throw err;
      }
      setSalesError('');
      setAttendance((prev) =>
        sortByCreatedDesc([
          a,
          ...prev.filter((x) => x.id !== a.id && !(x.employeeId === a.employeeId && x.date === a.date)),
        ]),
      );
      void auth?.logActivity('hrms.attendance_saved', 'attendance', `${a.employeeId}:${a.date}`, {
        status: a.status,
        checkIn: a.checkIn || '',
        checkOut: a.checkOut || '',
        editedBy: a.editedBy || '',
      });
    },
    removeAttendance: async (id: string) => {
      try {
        await db.deleteAttendance(id);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to delete attendance.';
        setSalesError(msg);
        toast(msg);
        throw err;
      }
      setSalesError('');
      setAttendance((prev) => prev.filter((x) => x.id !== id));
      void auth?.logActivity('hrms.attendance_deleted', 'attendance', id);
    },
    upsertLeaveRequest: async (r: LeaveRequest) => {
      const existed = leaveRequests.some((x) => x.id === r.id);
      try {
        await db.saveLeaveRequest(r);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to save leave request.';
        setSalesError(msg);
        toast(msg);
        throw err;
      }
      setSalesError('');
      setLeaveRequests((prev) => sortByCreatedDesc([r, ...prev.filter((x) => x.id !== r.id)]));
      void auth?.logActivity(
        existed ? 'hrms.leave_updated' : 'hrms.leave_requested',
        'leave_request',
        r.id,
        { type: r.type, from: r.fromDate, to: r.toDate, status: r.status },
      );
    },
    removeLeaveRequest: async (id: string) => {
      try {
        await db.deleteLeaveRequest(id);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to delete leave request.';
        setSalesError(msg);
        toast(msg);
        throw err;
      }
      setSalesError('');
      setLeaveRequests((prev) => prev.filter((x) => x.id !== id));
      void auth?.logActivity('hrms.leave_deleted', 'leave_request', id);
    },
    upsertHoliday: async (h: Holiday) => {
      try {
        await db.saveHoliday(h);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to save holiday.';
        setSalesError(msg);
        toast(msg);
        throw err;
      }
      setSalesError('');
      setHolidays((prev) => [h, ...prev.filter((x) => x.id !== h.id)].sort((a, b) => a.date.localeCompare(b.date)));
      void auth?.logActivity('hrms.holiday_saved', 'holiday', h.date, { name: h.name });
    },
    removeHoliday: async (id: string) => {
      try {
        await db.deleteHoliday(id);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to delete holiday.';
        setSalesError(msg);
        toast(msg);
        throw err;
      }
      setSalesError('');
      setHolidays((prev) => prev.filter((x) => x.id !== id));
      void auth?.logActivity('hrms.holiday_deleted', 'holiday', id);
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
