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
}

export interface Party {
  name: string;
  mobile: string;
  address: string;
  gstin: string;
}

export interface Quote {
  id: string;
  number: string;
  date: string; // YYYY-MM-DD
  party: Party;
  items: QuoteItem[];
  gstRate: number;
  notes: string;
  createdAt: string;
  updatedAt: string;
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
}

export interface SearchHit {
  row: PriceRow;
  list: PriceListMeta;
  suffix: string; // extra characters typed after the base cat no.
}
