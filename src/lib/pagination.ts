export interface PageMeta {
  page: number; // 1-based
  pageSize: number;
  total: number;
  totalPages: number;
  startIndex: number; // 0-based inclusive
  endIndex: number; // 0-based exclusive
  label: string;
}

/** Computes pagination bounds and display label (e.g. "Showing 1–25 of 120"). */
export function computePageMeta(total: number, requestedPage: number, pageSize = 25): PageMeta {
  const safeSize = Math.max(1, Math.floor(pageSize));
  const safeTotal = Math.max(0, Math.floor(total));
  const totalPages = Math.max(1, Math.ceil(safeTotal / safeSize));
  const page = Math.min(Math.max(1, Math.floor(requestedPage)), totalPages);
  const startIndex = (page - 1) * safeSize;
  const endIndex = Math.min(startIndex + safeSize, safeTotal);
  const label = safeTotal === 0 ? '0 records' : `Showing ${startIndex + 1}–${endIndex} of ${safeTotal}`;
  return { page, pageSize: safeSize, total: safeTotal, totalPages, startIndex, endIndex, label };
}

/** Slices an in-memory array for paginated rendering while preserving full totals outside. */
export function paginateRows<T>(rows: readonly T[], requestedPage: number, pageSize = 25): { items: T[]; meta: PageMeta } {
  const meta = computePageMeta(rows.length, requestedPage, pageSize);
  return { items: rows.slice(meta.startIndex, meta.endIndex), meta };
}
