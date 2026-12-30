/**
 * Product attributes used by search filters (all optional).
 * c = category, a = rated current (A), p = poles, k = breaking capacity (kA),
 * f = frame / series (e.g. XT1, 3VA10, CVS100), t = accessory type, cv = MCB curve.
 */
export interface ProductAttrs {
  c?: string;
  a?: number;
  p?: number;
  k?: number;
  f?: string[];
  t?: string;
  cv?: string;
}

/** One row of a price list: catalogue number, description, MRP (per unit, ₹), optional attributes. */
export type PriceRow = [cat: string, desc: string, mrp: number, attrs?: ProductAttrs];

export interface PriceListMeta {
  id: string;
  brand: string;
  name: string;
  effectiveDate: string; // YYYY-MM-DD
  itemCount: number;
  defaultDiscount: number; // % applied when an item from this list is added
  enabled: boolean;
  source: 'builtin' | 'import';
  file?: string; // builtin only: file under /public/pricelists
  importedAt?: string;
  version?: number; // builtin only: bump in manifest.json to reinstall
}

export interface QuoteItem {
  id: string;
  cat: string;
  desc: string;
  brand: string;
  listId: string;
  mrp: number;
  qty: number;
  disc: number; // %
  unit?: string;
  hsn?: string;
  custom?: boolean;
  kind?: 'item' | 'section';
}

export interface Party {
  name: string;
  mobile: string;
  address: string;
  gstin: string;
}

export type QuoteStatus = 'Draft' | 'Sent' | 'Revised' | 'Approved' | 'Rejected';
export type QuoteTaxType = 'cgst_sgst' | 'igst';

export interface Quote {
  id: string;
  number: string;
  date: string; // YYYY-MM-DD
  validUntil?: string; // YYYY-MM-DD
  paymentDueDate?: string; // YYYY-MM-DD (optional payment due date)
  party: Party;
  items: QuoteItem[];
  gstRate: number;
  taxType?: QuoteTaxType;
  terms?: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
  leadId?: string;
  customerId?: string;
  status?: QuoteStatus;
  reservedByCat?: Record<string, number>;
  revisionGroupId?: string;
  revisionNo?: number;
  parentQuoteId?: string;
  supersededByQuoteId?: string;
  customerResponseStatus?: 'accepted' | 'rejected';
  customerResponseNote?: string;
  customerRespondedAt?: string;
}

export interface QuoteShareLink {
  id: string;
  quoteId: string;
  token: string;
  expiresAt?: string;
  revokedAt?: string;
  responseStatus: 'pending' | 'accepted' | 'rejected';
  responseNote: string;
  respondedAt?: string;
  viewCount: number;
  lastViewedAt?: string;
  createdAt: string;
}

export interface PublicCompanyHeader {
  name: string;
  address: string;
  phone: string;
  email: string;
  gstin: string;
  logo: string;
  terms: string;
  bankDetails: string;
}

export interface PublicQuotePayload {
  status: 'active';
  company: PublicCompanyHeader;
  quote: Quote;
  share: {
    expiresAt?: string;
    responseStatus: 'pending' | 'accepted' | 'rejected';
    responseNote: string;
    respondedAt?: string;
  };
}

export interface CompanyProfile {
  name: string;
  address: string;
  phone: string;
  email: string;
  gstin: string;
  logo: string; // data URL
  terms: string; // one per line
  bankDetails: string;
  quotePrefix: string;
  nextQuoteNo: number;
  defaultGst: number;
  planName?: string;
  dispatchPrefix?: string;
  nextDispatchNo?: number;
  complaintPrefix?: string;
  nextComplaintNo?: number;
}

export interface SearchHit {
  row: PriceRow;
  list: PriceListMeta;
  suffix: string; // extra characters typed after the base cat no.
}

/* ---------- HRMS & Staff ---------- */

export type EmployeeRole = 'Admin' | 'Sales' | 'Site Engineer' | 'Dispatch' | 'Accounts' | 'Technician';

export type AttendanceStatus = 'Available' | 'On Site' | 'On Leave';

export type AttendanceMark = 'Present' | 'Absent' | 'Half Day' | 'On Site' | 'On Leave';

export interface EmployeeShift {
  startTime: string; // HH:MM (24h)
  endTime: string; // HH:MM (24h)
  weeklyOff: number; // 0 = Sunday .. 6 = Saturday
  graceMinutes?: number; // grace period after shift start before marked late
  lateLimitPerMonth?: number; // late marks per month threshold for alert
}

export type LeaveType = 'CL' | 'SL' | 'EL' | 'Unpaid';

export interface LeaveQuota {
  CL: number;
  SL: number;
  EL: number;
}

export type LeaveRequestStatus = 'Pending' | 'Approved' | 'Rejected';

export interface LeaveRequest {
  id: string;
  employeeId: string;
  type: LeaveType;
  fromDate: string; // YYYY-MM-DD
  toDate: string; // YYYY-MM-DD
  days: number;
  reason: string;
  status: LeaveRequestStatus;
  decidedBy?: string;
  decidedAt?: string;
  decisionNote?: string;
  createdAt: string;
}

export interface Holiday {
  id: string;
  date: string; // YYYY-MM-DD
  name: string;
}

export interface AttendanceEditLog {
  editedBy: string;
  editedAt: string;
  summary: string;
}

export interface Employee {
  id: string;
  name: string;
  mobile: string;
  email: string;
  role: EmployeeRole;
  department: string;
  attendanceStatus: AttendanceStatus;
  active: boolean;
  joinedDate: string; // YYYY-MM-DD
  createdAt: string;
  shift?: EmployeeShift;
  leaveQuota?: Partial<LeaveQuota>;
}

export interface AttendanceRecord {
  id: string;
  employeeId: string;
  date: string; // YYYY-MM-DD
  status: AttendanceMark;
  checkIn?: string; // HH:MM
  checkOut?: string; // HH:MM
  notes?: string;
  linkedLeadId?: string;
  linkedComplaintId?: string;
  editedBy?: string;
  editedAt?: string;
  editHistory?: AttendanceEditLog[];
  createdAt: string;
  updatedAt: string;
}

/* ---------- Leads, Follow-Ups & Site Visits ---------- */

export type LeadStatus =
  | 'New'
  | 'Contacted'
  | 'Follow-Up Scheduled'
  | 'Site Visit Scheduled'
  | 'Quoted'
  | 'Won'
  | 'Lost';

export type FollowUpOutcome =
  | 'Pending'
  | 'Interested'
  | 'Site Visit Needed'
  | 'Quote Requested'
  | 'Rescheduled'
  | 'Done'
  | 'Lost';

export interface FollowUpLog {
  id: string;
  date: string; // YYYY-MM-DD
  action: 'Scheduled' | 'Rescheduled' | 'Completed';
  outcome: FollowUpOutcome;
  note: string;
  byEmployeeId?: string;
  createdAt: string;
}

export type SiteVisitStatus = 'Scheduled' | 'Completed' | 'Cancelled';

export interface SiteVisit {
  id: string;
  scheduledDate: string; // YYYY-MM-DD
  scheduledTime: string;
  engineerId?: string;
  address: string;
  panelSpec: string;
  loadRequirement: string;
  notes: string;
  status: SiteVisitStatus;
  completedAt?: string;
}

export interface Customer {
  id: string;
  name: string;
  mobile: string;
  gstin: string;
  address: string;
  createdAt: string;
  updatedAt: string;
}

export type SalesOrderStatus = 'Open' | 'In Progress' | 'Completed' | 'Cancelled';

export interface SalesOrder {
  id: string;
  quoteId: string;
  quoteNumber: string;
  customerId?: string;
  orderNumber: string;
  orderDate: string; // YYYY-MM-DD
  party: Party;
  items: QuoteItem[];
  gstRate: number;
  taxType?: QuoteTaxType;
  mrpTotal: number;
  discountTotal: number;
  netTotal: number;
  taxTotal: number;
  grandTotal: number;
  terms?: string;
  notes: string;
  status: SalesOrderStatus;
  createdAt: string;
  updatedAt: string;
}

export interface Lead {
  id: string;
  customerId?: string;
  customerName: string;
  country?: string;
  mobileCountry?: string;
  mobile: string;
  alternateCountry?: string;
  alternateMobile: string;
  email: string;
  address: string;
  city: string;
  district: string;
  state: string;
  pincode: string;
  source: string;
  requirementNotes: string;
  assignedEmployeeId?: string;
  nextFollowUpDate: string; // YYYY-MM-DD or ''
  followUpLogs: FollowUpLog[];
  siteVisits: SiteVisit[];
  status: LeadStatus;
  createdAt: string;
  updatedAt: string;
}

/* ---------- Payments ---------- */

export type PaymentMode = 'UPI' | 'NEFT/RTGS' | 'Cheque' | 'Cash';

export type PaymentMilestone = 'Advance' | 'Before Dispatch' | 'On Delivery' | 'Final';

export interface PaymentRecord {
  id: string;
  quoteId: string;
  customerName: string;
  amount: number;
  date: string; // YYYY-MM-DD
  mode: PaymentMode;
  reference: string;
  milestone: PaymentMilestone;
  notes: string;
  receivedByEmployeeId?: string;
  createdAt: string;
}

/* ---------- Inventory & Dispatch ---------- */

export interface InventoryItem {
  id: string;
  cat: string;
  name: string;
  brand: string;
  unit: string;
  stockQty: number;
  reservedQty: number;
  reorderLevel: number;
  unitPrice: number;
  updatedAt: string;
}

export type MovementType = 'Inward' | 'Dispatch' | 'Complaint Spare' | 'Adjustment';

export interface InventoryMovement {
  id: string;
  itemId: string;
  cat: string;
  type: MovementType;
  delta: number;
  referenceId: string;
  note: string;
  createdAt: string;
}

export interface DispatchLine {
  id: string;
  inventoryItemId?: string;
  cat: string;
  desc: string;
  qty: number;
}

export type DispatchStatus = 'Pending Packing' | 'Ready' | 'Dispatched' | 'In Transit' | 'Delivered';

export interface DispatchRecord {
  id: string;
  challanNo: string;
  quoteId: string;
  customerName: string;
  deliveryAddress: string;
  items: DispatchLine[];
  driverId?: string;
  driverName: string;
  driverMobile: string;
  vehicleNo: string;
  ewayBillNo: string;
  ewayBillDate: string;
  dispatchDate: string; // YYYY-MM-DD
  status: DispatchStatus;
  stockDeducted: boolean;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

/* ---------- Complaints & Service ---------- */

export type ComplaintPriority = 'Low' | 'Medium' | 'High' | 'Critical';

export type ComplaintStatus =
  | 'Open'
  | 'Assigned'
  | 'In Progress'
  | 'Waiting for Spares'
  | 'Resolved'
  | 'Closed';

export interface Complaint {
  id: string;
  ticketNo: string;
  customerName: string;
  mobile: string;
  siteAddress: string;
  quoteId?: string;
  dispatchId?: string;
  category: string;
  priority: ComplaintPriority;
  description: string;
  assignedEmployeeId?: string;
  status: ComplaintStatus;
  sparesUsed: DispatchLine[];
  sparesDeducted?: boolean;
  resolutionNotes: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
}
