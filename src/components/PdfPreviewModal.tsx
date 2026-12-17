import { useEffect, useState } from 'react';
import type { CompanyProfile, Quote } from '../types';

interface PdfPreviewModalProps {
  quote: Quote;
  profile: CompanyProfile;
  onClose: () => void;
}

export function PdfPreviewModal({ quote, profile, onClose }: PdfPreviewModalProps) {
  const [pdfUrl, setPdfUrl] = useState<string>('');
  const [error, setError] = useState<string>('');

  useEffect(() => {
    let active = true;
    let objectUrl = '';

    import('../lib/pdf')
      .then(({ buildQuotePdf }) => {
        if (!active) return;
        const doc = buildQuotePdf(quote, profile);
        const blob = doc.output('blob');
        objectUrl = URL.createObjectURL(blob);
        setPdfUrl(objectUrl);
      })
      .catch(() => {
        if (active) setError('Could not render PDF preview.');
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [quote, profile]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function onDownload() {
    const { downloadQuotePdf } = await import('../lib/pdf');
    downloadQuotePdf(quote, profile);
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`PDF Preview ${quote.number}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card">
        <div className="modal-head">
          <div>
            <h2 style={{ margin: 0 }}>PDF Preview — {quote.number || 'Quotation'}</h2>
            <div className="small muted">{quote.party.name || 'Customer'}</div>
          </div>
          <div className="actions" style={{ marginTop: 0 }}>
            <button type="button" className="btn primary" onClick={onDownload}>
              Download PDF
            </button>
            <button type="button" className="btn" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
        <div className="modal-body">
          {error ? (
            <div className="empty">{error}</div>
          ) : !pdfUrl ? (
            <div className="empty">Generating PDF preview…</div>
          ) : (
            <iframe
              src={pdfUrl}
              title={`Quotation ${quote.number || ''} PDF preview`}
              className="pdf-frame"
            />
          )}
        </div>
      </div>
    </div>
  );
}
