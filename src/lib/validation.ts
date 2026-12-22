export interface ValidationResult<T = string> {
  ok: boolean;
  value: T;
  error?: string;
}

const MOBILE_10_RE = /^[6-9]\d{9}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const PIN_RE = /^[1-9]\d{5}$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Strips whitespace and leading +91 / 91 country prefix when 10 digits follow. */
export function normalizeIndianMobile(raw: unknown): string {
  const cleaned = String(raw ?? '').trim();
  if (!cleaned) return '';
  const noSpace = cleaned.replace(/\s+/g, '');
  if (noSpace.startsWith('+91')) return noSpace.slice(3);
  if (/^91\d{10}$/.test(noSpace)) return noSpace.slice(2);
  if (/^0[6-9]\d{9}$/.test(noSpace)) return noSpace.slice(1);
  return noSpace.replace(/^\+/, '');
}

/** Validates an Indian mobile number: 10 digits starting 6-9, accepting +91 and spaces. */
export function validateMobile(
  raw: unknown,
  opts: { required?: boolean; label?: string } = {},
): ValidationResult<string> {
  const { required = true, label = 'Mobile number' } = opts;
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    return required
      ? { ok: false, value: '', error: `${label} is required` }
      : { ok: true, value: '' };
  }
  const digits = normalizeIndianMobile(trimmed);
  if (!MOBILE_10_RE.test(digits)) {
    return {
      ok: false,
      value: digits,
      error: `${label} must be 10 digits starting with 6-9`,
    };
  }
  return { ok: true, value: digits };
}

export function normalizeEmail(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase();
}

/** Validates email format and returns trimmed lowercase value. */
export function validateEmail(
  raw: unknown,
  opts: { required?: boolean; maxLength?: number; label?: string } = {},
): ValidationResult<string> {
  const { required = false, maxLength = 254, label = 'Email' } = opts;
  const normalized = normalizeEmail(raw);
  if (!normalized) {
    return required
      ? { ok: false, value: '', error: `${label} is required` }
      : { ok: true, value: '' };
  }
  if (normalized.length > maxLength) {
    return { ok: false, value: normalized, error: `${label} must be ${maxLength} characters or fewer` };
  }
  if (!EMAIL_RE.test(normalized)) {
    return { ok: false, value: normalized, error: 'Enter a valid email (e.g. name@domain.com)' };
  }
  return { ok: true, value: normalized };
}

/** Validates required or length-bounded text without blank whitespace-only entries. */
export function validateText(
  raw: unknown,
  label: string,
  opts: { required?: boolean; maxLength?: number } = {},
): ValidationResult<string> {
  const { required = true, maxLength = 120 } = opts;
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    return required
      ? { ok: false, value: '', error: `${label} is required` }
      : { ok: true, value: '' };
  }
  if (trimmed.length > maxLength) {
    return {
      ok: false,
      value: trimmed,
      error: `${label} must be ${maxLength} characters or fewer`,
    };
  }
  return { ok: true, value: trimmed };
}

export function validateGstin(
  raw: unknown,
  opts: { required?: boolean } = {},
): ValidationResult<string> {
  const { required = false } = opts;
  const upper = String(raw ?? '').trim().toUpperCase();
  if (!upper) {
    return required
      ? { ok: false, value: '', error: 'GSTIN is required' }
      : { ok: true, value: '' };
  }
  if (!GSTIN_RE.test(upper)) {
    return {
      ok: false,
      value: upper,
      error: 'GSTIN must be a valid 15-character code (e.g. 09AAACH7409R1ZZ)',
    };
  }
  return { ok: true, value: upper };
}

export function validatePan(
  raw: unknown,
  opts: { required?: boolean } = {},
): ValidationResult<string> {
  const { required = false } = opts;
  const upper = String(raw ?? '').trim().toUpperCase();
  if (!upper) {
    return required
      ? { ok: false, value: '', error: 'PAN is required' }
      : { ok: true, value: '' };
  }
  if (!PAN_RE.test(upper)) {
    return { ok: false, value: upper, error: 'PAN must match ABCDE1234F format' };
  }
  return { ok: true, value: upper };
}

export function validateIfsc(
  raw: unknown,
  opts: { required?: boolean } = {},
): ValidationResult<string> {
  const { required = false } = opts;
  const upper = String(raw ?? '').trim().toUpperCase();
  if (!upper) {
    return required
      ? { ok: false, value: '', error: 'IFSC is required' }
      : { ok: true, value: '' };
  }
  if (!IFSC_RE.test(upper)) {
    return {
      ok: false,
      value: upper,
      error: 'IFSC must be 4 letters, 0, then 6 alphanumerics (e.g. SBIN0001234)',
    };
  }
  return { ok: true, value: upper };
}

export function validatePincode(
  raw: unknown,
  opts: { required?: boolean } = {},
): ValidationResult<string> {
  const { required = false } = opts;
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    return required
      ? { ok: false, value: '', error: 'PIN code is required' }
      : { ok: true, value: '' };
  }
  if (!PIN_RE.test(trimmed)) {
    return {
      ok: false,
      value: trimmed,
      error: 'PIN code must be 6 digits and cannot start with 0',
    };
  }
  return { ok: true, value: trimmed };
}

function hasMoreThanTwoDecimals(n: number): boolean {
  return Math.abs(Math.round(n * 100) - n * 100) > 1e-6;
}

/** Validates monetary amounts (0 or more, max 2 decimals by default). */
export function validateAmount(
  raw: unknown,
  label = 'Amount',
  opts: { required?: boolean; allowZero?: boolean; max?: number } = {},
): ValidationResult<number> {
  const { required = true, allowZero = true, max } = opts;
  const str = String(raw ?? '').trim();
  if (!str) {
    return required
      ? { ok: false, value: 0, error: `${label} is required` }
      : { ok: true, value: 0 };
  }
  const n = Number(str.replace(/[₹,\s]/g, ''));
  if (!Number.isFinite(n)) {
    return { ok: false, value: 0, error: `Enter a valid ${label.toLowerCase()}` };
  }
  if (allowZero ? n < 0 : n <= 0) {
    return {
      ok: false,
      value: n,
      error: allowZero ? `${label} cannot be negative` : `${label} must be greater than 0`,
    };
  }
  if (hasMoreThanTwoDecimals(n)) {
    return { ok: false, value: n, error: `${label} can have at most 2 decimal places` };
  }
  if (max !== undefined && n > max) {
    return { ok: false, value: n, error: `${label} cannot exceed ${max}` };
  }
  return { ok: true, value: Math.round(n * 100) / 100 };
}

/** Validates a payment amount (> 0, max 2 decimals, and not above balance due). */
export function validatePaymentAmount(
  raw: unknown,
  balanceDue: number,
): ValidationResult<number> {
  const base = validateAmount(raw, 'Payment amount', { required: true, allowZero: false });
  if (!base.ok) return base;
  if (balanceDue <= 0) {
    return { ok: false, value: base.value, error: 'Selected quotation has no remaining balance' };
  }
  if (base.value > balanceDue + 1e-6) {
    return {
      ok: false,
      value: base.value,
      error: `Payment cannot exceed balance due (₹${balanceDue.toLocaleString('en-IN')})`,
    };
  }
  return base;
}

/** Validates whole-number quantities (> 0 by default; set allowZero for stock/reorder). */
export function validateQuantity(
  raw: unknown,
  label = 'Quantity',
  opts: { allowZero?: boolean; required?: boolean } = {},
): ValidationResult<number> {
  const { allowZero = false, required = true } = opts;
  const str = String(raw ?? '').trim();
  if (!str) {
    return required
      ? { ok: false, value: 0, error: `${label} is required` }
      : { ok: true, value: 0 };
  }
  const n = Number(str);
  if (!Number.isFinite(n) || !Number.isInteger(n)) {
    return { ok: false, value: 0, error: `${label} must be a whole number` };
  }
  if (allowZero ? n < 0 : n <= 0) {
    return {
      ok: false,
      value: n,
      error: allowZero ? `${label} cannot be negative` : `${label} must be at least 1`,
    };
  }
  return { ok: true, value: n };
}

/** Validates percentage values in [0, 100]. */
export function validatePercent(
  raw: unknown,
  label = 'Percentage',
  opts: { required?: boolean } = {},
): ValidationResult<number> {
  const { required = false } = opts;
  const str = String(raw ?? '').trim();
  if (!str) {
    return required
      ? { ok: false, value: 0, error: `${label} is required` }
      : { ok: true, value: 0 };
  }
  const n = Number(str);
  if (!Number.isFinite(n) || n < 0 || n > 100) {
    return { ok: false, value: 0, error: `${label} must be between 0 and 100` };
  }
  if (hasMoreThanTwoDecimals(n)) {
    return { ok: false, value: n, error: `${label} can have at most 2 decimal places` };
  }
  return { ok: true, value: Math.round(n * 100) / 100 };
}

export function isValidIsoDate(raw: string): boolean {
  const m = ISO_DATE_RE.exec(raw.trim());
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** Validates a YYYY-MM-DD date string and optionally enforces date >= minDate. */
export function validateDate(
  raw: unknown,
  label = 'Date',
  opts: { required?: boolean; minDate?: string; minLabel?: string } = {},
): ValidationResult<string> {
  const { required = false, minDate, minLabel } = opts;
  const str = String(raw ?? '').trim();
  if (!str) {
    return required
      ? { ok: false, value: '', error: `${label} is required` }
      : { ok: true, value: '' };
  }
  if (!isValidIsoDate(str)) {
    return { ok: false, value: str, error: `Enter a valid ${label.toLowerCase()}` };
  }
  if (minDate && isValidIsoDate(minDate) && str < minDate) {
    return {
      ok: false,
      value: str,
      error: `${label} cannot be before ${minLabel ?? minDate}`,
    };
  }
  return { ok: true, value: str };
}

export interface FileValidationOptions {
  allowedExtensions: readonly string[];
  allowedMimeTypes?: readonly string[];
  maxBytes: number;
  label?: string;
}

/** Validates uploaded file presence, extension/MIME type, and size limit. */
export function validateUploadFile(
  file: Pick<File, 'name' | 'size' | 'type'> | null | undefined,
  opts: FileValidationOptions,
): ValidationResult<string> {
  const label = opts.label ?? 'File';
  if (!file) {
    return { ok: false, value: '', error: `${label} is required` };
  }
  if (file.size <= 0) {
    return { ok: false, value: file.name, error: `${label} is empty` };
  }
  if (file.size > opts.maxBytes) {
    const limitLabel =
      opts.maxBytes >= 1024 * 1024
        ? `${Math.round(opts.maxBytes / (1024 * 1024))} MB`
        : `${Math.round(opts.maxBytes / 1024)} KB`;
    return { ok: false, value: file.name, error: `${label} must be ${limitLabel} or smaller` };
  }
  const lowerName = file.name.toLowerCase();
  const extOk = opts.allowedExtensions.some((ext) => lowerName.endsWith(ext.toLowerCase()));
  const mimeOk =
    !file.type ||
    !opts.allowedMimeTypes?.length ||
    opts.allowedMimeTypes.includes(file.type.toLowerCase());
  if (!extOk || !mimeOk) {
    return {
      ok: false,
      value: file.name,
      error: `${label} must be ${opts.allowedExtensions.join(', ')}`,
    };
  }
  return { ok: true, value: file.name };
}

/** Validates that a parsed spreadsheet header matches required column names or mapped distinct columns. */
export function validateRequiredColumns(
  headers: readonly string[],
  mappedIndices: readonly number[],
  requiredColumnLabels: readonly string[],
): string | null {
  if (!headers.length) {
    return `No columns found. Required: ${requiredColumnLabels.join(', ')}`;
  }
  for (let i = 0; i < mappedIndices.length; i += 1) {
    const idx = mappedIndices[i];
    if (!Number.isInteger(idx) || idx < 0 || idx >= headers.length) {
      return `Missing required column: ${requiredColumnLabels[i] ?? 'column'}`;
    }
  }
  if (new Set(mappedIndices).size !== mappedIndices.length) {
    return `${requiredColumnLabels.join(', ')} must map to distinct columns`;
  }
  return null;
}

const HSN_RE = /^[0-9]{4,8}$/;
const EWAY_BILL_RE = /^\d{12}$/;
const TIME_HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Validates a 24-hour HH:MM time string (00:00 - 23:59). */
export function validateTimeHHMM(
  raw: unknown,
  label = 'Time',
  opts: { required?: boolean } = {},
): ValidationResult<string> {
  const { required = false } = opts;
  const cleaned = String(raw ?? '').trim();
  if (!cleaned) {
    return required
      ? { ok: false, value: '', error: `${label} is required` }
      : { ok: true, value: '' };
  }
  if (!TIME_HHMM_RE.test(cleaned)) {
    return { ok: false, value: cleaned, error: `${label} must be in HH:MM format (00:00–23:59)` };
  }
  return { ok: true, value: cleaned };
}

/** Validates a YYYY-MM-DD date range where toDate >= fromDate. */
export function validateDateRange(
  fromDate: unknown,
  toDate: unknown,
  fromLabel = 'Start date',
  toLabel = 'End date',
): string | null {
  const fromRes = validateDate(fromDate, fromLabel, { required: true });
  if (!fromRes.ok) return fromRes.error!;
  const toRes = validateDate(toDate, toLabel, {
    required: true,
    minDate: fromRes.value,
    minLabel: fromLabel,
  });
  if (!toRes.ok) return toRes.error!;
  return null;
}

/** Validates a 12-digit Indian GST E-Way Bill number (strips spaces). */
export function validateEwayBillNo(
  raw: unknown,
  opts: { required?: boolean } = {},
): ValidationResult<string> {
  const { required = false } = opts;
  const cleaned = String(raw ?? '').replace(/\s+/g, '');
  if (!cleaned) {
    return required
      ? { ok: false, value: '', error: 'E-Way Bill number is required' }
      : { ok: true, value: '' };
  }
  if (!EWAY_BILL_RE.test(cleaned)) {
    return {
      ok: false,
      value: cleaned,
      error: 'E-Way Bill number must be exactly 12 digits',
    };
  }
  return { ok: true, value: cleaned };
}

export function validateHsn(raw: unknown): ValidationResult<string> {
  const clean = String(raw ?? '').trim();
  if (!clean) return { ok: true, value: '' };
  if (!HSN_RE.test(clean)) {
    return { ok: false, value: clean, error: 'HSN must be 4-8 digits' };
  }
  return { ok: true, value: clean };
}

/** Validates quote fields & line items before Save, PDF, Excel, or WhatsApp actions. */
export function validateQuoteForAction(q: {
  date: string;
  validUntil?: string;
  paymentDueDate?: string;
  gstRate: number;
  party: { name: string; mobile: string; address: string; gstin: string };
  items: Array<{
    id: string;
    cat: string;
    desc?: string;
    mrp?: number;
    qty: number;
    disc: number;
    hsn?: string;
    unit?: string;
    kind?: 'item' | 'section';
  }>;
}): Record<string, string> {
  const errors: Record<string, string> = {};
  const nameRes = validateText(q.party.name, 'Party name', { required: true, maxLength: 120 });
  if (!nameRes.ok) errors.partyName = nameRes.error!;

  const mobileRes = validateMobile(q.party.mobile, { required: false, label: 'Mobile' });
  if (!mobileRes.ok) errors.partyMobile = mobileRes.error!;

  const addrRes = validateText(q.party.address, 'Address', { required: false, maxLength: 300 });
  if (!addrRes.ok) errors.partyAddress = addrRes.error!;

  const gstinRes = validateGstin(q.party.gstin, { required: false });
  if (!gstinRes.ok) errors.partyGstin = gstinRes.error!;

  const dateRes = validateDate(q.date, 'Quote date', { required: true });
  if (!dateRes.ok) errors.quoteDate = dateRes.error!;

  if (q.validUntil?.trim()) {
    const validRes = validateDate(q.validUntil, 'Valid until date', {
      required: false,
      minDate: dateRes.ok ? q.date : undefined,
      minLabel: 'Quote date',
    });
    if (!validRes.ok) errors.validUntil = validRes.error!;
  }

  if (q.paymentDueDate?.trim()) {
    const dueRes = validateDate(q.paymentDueDate, 'Payment due date', {
      required: false,
      minDate: dateRes.ok ? q.date : undefined,
      minLabel: 'Quote date',
    });
    if (!dueRes.ok) errors.paymentDueDate = dueRes.error!;
  }

  const gstRes = validatePercent(q.gstRate, 'GST %', { required: true });
  if (!gstRes.ok) errors.gstRate = gstRes.error!;

  const productItems = q.items.filter((it) => it.kind !== 'section');
  if (!productItems.length) {
    errors.items = 'Add at least one item first';
  }
  for (const it of q.items) {
    if (it.kind === 'section') {
      const secRes = validateText(it.desc, 'Section heading', { required: true, maxLength: 120 });
      if (!secRes.ok) errors[`desc_${it.id}`] = secRes.error!;
      continue;
    }
    if (it.desc !== undefined) {
      const descRes = validateText(it.desc, `Description (${it.cat || 'item'})`, { required: true, maxLength: 250 });
      if (!descRes.ok) errors[`desc_${it.id}`] = descRes.error!;
    }
    if (it.mrp !== undefined) {
      const mrpRes = validateAmount(it.mrp, `Rate (${it.cat || 'item'})`, { allowZero: true });
      if (!mrpRes.ok) errors[`rate_${it.id}`] = mrpRes.error!;
    }
    const qRes = validateQuantity(it.qty, `Quantity (${it.cat || 'item'})`, { allowZero: false });
    if (!qRes.ok) errors[`qty_${it.id}`] = qRes.error!;
    const dRes = validatePercent(it.disc, `Discount (${it.cat || 'item'})`, { required: true });
    if (!dRes.ok) errors[`disc_${it.id}`] = dRes.error!;
    const hsnRes = validateHsn(it.hsn);
    if (!hsnRes.ok) errors[`hsn_${it.id}`] = hsnRes.error!;
  }
  return errors;
}

/** Focuses and scrolls to the first invalid control inside a container (DOM-safe). */
export function focusFirstError(container?: ParentNode | null): void {
  if (typeof document === 'undefined') return;
  const root = container ?? document;
  const target = root.querySelector<HTMLElement>('[aria-invalid="true"]');
  if (target) {
    target.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    target.focus();
  }
}
