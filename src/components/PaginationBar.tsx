import type { PageMeta } from '../lib/pagination';

interface PaginationBarProps {
  meta: PageMeta;
  onPageChange: (nextPage: number) => void;
  disabled?: boolean;
}

export function PaginationBar({ meta, onPageChange, disabled }: PaginationBarProps) {
  if (meta.total === 0) return null;
  return (
    <div
      className="actions"
      style={{ justifyContent: 'space-between', alignItems: 'center', marginTop: 12 }}
    >
      <span className="small muted">{meta.label}</span>
      {meta.totalPages > 1 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="btn small"
            disabled={disabled || meta.page <= 1}
            onClick={() => onPageChange(meta.page - 1)}
          >
            ← Prev
          </button>
          <span className="small muted">
            Page {meta.page} / {meta.totalPages}
          </span>
          <button
            type="button"
            className="btn small"
            disabled={disabled || meta.page >= meta.totalPages}
            onClick={() => onPageChange(meta.page + 1)}
          >
            Next →
          </button>
        </div>
      )}
    </div>
  );
}
