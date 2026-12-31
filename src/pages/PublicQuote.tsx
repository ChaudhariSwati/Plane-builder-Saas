import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { amountInWords, inr, showDate } from '../lib/format';
import { lineTotals, quoteTaxBreakdown } from '../lib/pricing';
import { fetchPublicQuote, submitPublicQuoteResponse } from '../services/storage';
import type { CompanyProfile, PublicQuotePayload } from '../types';

export default function PublicQuote() {
  const { token = '' } = useParams<{ token: string }>();
  const [loading, setLoading] = useState(true);
  const [payload, setPayload] = useState<PublicQuotePayload | null>(null);
  const [errorState, setErrorState] = useState<{ status: string; message: string } | null>(null);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState<'accept' | 'reject' | null>(null);
  const [actionErr, setActionErr] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setErrorState(null);
    fetchPublicQuote(token).then((res) => {
      if (!active) return;
      if (res.ok) {
        setPayload(res.data);
      } else {
        setPayload(null);
        setErrorState({ status: res.status, message: res.error });
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [token]);

  async function handlePdf() {
    if (!payload) return;
    const { downloadQuotePdf } = await import('../lib/pdf');
    const co: CompanyProfile = {
      name: payload.company.name,
      address: payload.company.address,
      phone: payload.company.phone,
      email: payload.company.email,
      gstin: payload.company.gstin,
      logo: payload.company.logo,
      terms: payload.company.terms,
      bankDetails: payload.company.bankDetails,
      quotePrefix: 'Q-',
      nextQuoteNo: 1,
      defaultGst: payload.quote.gstRate,
    };
    downloadQuotePdf(payload.quote, co);
  }

  async function respond(action: 'accept' | 'reject') {
    setActionErr('');
    setSubmitting(action);
    try {
      const res = await submitPublicQuoteResponse(token, action, note.trim());
      if (!res.ok) {
        setActionErr(res.error);
        return;
      }
      setPayload((prev) =>
        prev
          ? {
              ...prev,
              quote: {
                ...prev.quote,
                status: res.quoteStatus as PublicQuotePayload['quote']['status'],
              },
              share: {
                ...prev.share,
                responseStatus: res.responseStatus,
                responseNote: res.responseNote,
                respondedAt: res.respondedAt,
              },
            }
          : prev,
      );
    } finally {
      setSubmitting(null);
    }
  }

  if (loading) {
    return (
      <div className="auth-shell">
        <div className="auth-card center muted">Loading quotation…</div>
      </div>
    );
  }

  if (errorState || !payload) {
    const title =
      errorState?.status === 'revoked'
        ? 'Link revoked'
        : errorState?.status === 'expired'
          ? 'Link expired'
          : errorState?.status === 'rate_limited'
            ? 'Please wait a moment'
            : 'Quotation unavailable';
    return (
      <div className="auth-shell">
        <div className="auth-card center">
          <div className="auth-brand" style={{ justifyContent: 'center' }}>
            <span className="logo-dot">P</span>
            <strong>Quotation</strong>
          </div>
          <h1>{title}</h1>
          <p className="muted small" style={{ marginTop: 8 }}>
            {errorState?.message || 'This quotation link is invalid or has expired.'}
          </p>
        </div>
      </div>
    );
  }

  const { company, quote, share } = payload;
  const t = quoteTaxBreakdown(quote, company.gstin);
  const termsText = (quote.terms !== undefined ? quote.terms : company.terms).trim();
  const responded = share.responseStatus === 'accepted' || share.responseStatus === 'rejected';
  let sr = 0;

  return (
    <div style={{ minHeight: '100vh', background: '#f4f6fb', padding: '16px 12px 40px' }}>
      <div style={{ width: '100%', maxWidth: '100%', margin: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
        {/* Company Header */}
        <section className="card" style={{ padding: 20 }}>
          <div className="public-quote-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              {company.logo && (
                <img
                  src={company.logo}
                  alt={company.name || 'Company logo'}
                  style={{ width: 52, height: 52, objectFit: 'contain', borderRadius: 8, border: '1px solid var(--line)', background: '#fff', flexShrink: 0 }}
                />
              )}
              <div>
                <h1 style={{ fontSize: 22, margin: 0 }}>{company.name || 'Quotation'}</h1>
                {company.address && <div className="small muted">{company.address}</div>}
                <div className="small muted">
                  {[company.phone && `Ph: ${company.phone}`, company.email, company.gstin && `GSTIN: ${company.gstin}`]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              </div>
            </div>
            <div className="public-quote-meta" style={{ textAlign: 'right' }}>
              <div className="small muted" style={{ fontWeight: 700, letterSpacing: '0.04em' }}>QUOTATION</div>
              <div className="strong" style={{ fontSize: 18 }}>{quote.number}</div>
              <div className="small muted">Date: {showDate(quote.date)}</div>
              {quote.validUntil && <div className="small muted">Valid until: {showDate(quote.validUntil)}</div>}
            </div>
          </div>

          <div style={{ borderTop: '1px solid var(--line)', marginTop: 14, paddingTop: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <div className="small muted" style={{ fontWeight: 600 }}>QUOTATION FOR</div>
              <div className="strong">{quote.party.name || '—'}</div>
              {quote.party.address && <div className="small muted">{quote.party.address}</div>}
              <div className="small muted">
                {[quote.party.mobile && `Mobile: ${quote.party.mobile}`, quote.party.gstin && `GSTIN: ${quote.party.gstin}`]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            </div>
            <button type="button" className="btn primary" onClick={() => void handlePdf()}>
              Download PDF
            </button>
          </div>
        </section>

        {/* Items & Totals */}
        <section className="card" style={{ padding: 16 }}>
          <div className="table-wrap" style={{ marginTop: 0 }}>
            <table className="items">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Item</th>
                  <th className="r">Qty</th>
                  <th className="r">Rate</th>
                  <th className="r">Disc %</th>
                  <th className="r">Net Rate</th>
                  <th className="r">Amount</th>
                </tr>
              </thead>
              <tbody>
                {quote.items.map((it) => {
                  if (it.kind === 'section') {
                    return (
                      <tr key={it.id} style={{ background: '#eff4ff' }}>
                        <td colSpan={7} className="strong" style={{ color: 'var(--brand)' }}>{it.desc}</td>
                      </tr>
                    );
                  }
                  sr += 1;
                  const lt = lineTotals(it);
                  return (
                    <tr key={it.id}>
                      <td>{sr}</td>
                      <td>
                        <div className="strong">{it.custom ? it.desc : it.cat}</div>
                        {!it.custom && <div className="desc">{it.desc}</div>}
                        <div className="small muted">
                          {[it.brand, it.hsn && `HSN: ${it.hsn}`].filter(Boolean).join(' · ')}
                        </div>
                      </td>
                      <td className="r nowrap">{it.qty} {it.unit || 'Nos'}</td>
                      <td className="r nowrap">{inr(it.mrp)}</td>
                      <td className="r nowrap">{it.disc}%</td>
                      <td className="r nowrap">{inr(lt.netRate)}</td>
                      <td className="r nowrap strong">{inr(lt.amount)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap', marginTop: 14 }}>
            <div className="small muted" style={{ maxWidth: 420 }}>
              <strong>Amount in words:</strong> {amountInWords(t.grand)}
            </div>
            <div className="totals" style={{ flex: '1 1 240px', maxWidth: 360, width: '100%' }}>
              <div><span>Total MRP</span><span>{inr(t.mrpTotal)}</span></div>
              <div><span>Discount</span><span className="green">− {inr(t.discount)}</span></div>
              <div><span>Net amount</span><span>{inr(t.net)}</span></div>
              {quote.gstRate > 0 ? (
                t.taxType === 'igst' ? (
                  <div><span>IGST {t.igstRate}%</span><span>{inr(t.igst)}</span></div>
                ) : (
                  <>
                    <div><span>CGST {t.cgstRate}%</span><span>{inr(t.cgst)}</span></div>
                    <div><span>SGST {t.sgstRate}%</span><span>{inr(t.sgst)}</span></div>
                  </>
                )
              ) : (
                <div><span>GST 0%</span><span>{inr(0)}</span></div>
              )}
              <div className="grand"><span>Grand total</span><span>{inr(t.grand)}</span></div>
            </div>
          </div>
        </section>

        {/* Terms & Notes */}
        {(quote.notes || termsText || company.bankDetails) && (
          <section className="card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
            {quote.notes && (
              <div>
                <div className="small strong">Notes</div>
                <div className="small muted" style={{ whiteSpace: 'pre-line' }}>{quote.notes}</div>
              </div>
            )}
            {termsText && (
              <div>
                <div className="small strong">Terms &amp; Conditions</div>
                <div className="small muted" style={{ whiteSpace: 'pre-line' }}>{termsText}</div>
              </div>
            )}
            {company.bankDetails && (
              <div>
                <div className="small strong">Bank Details</div>
                <div className="small muted" style={{ whiteSpace: 'pre-line' }}>{company.bankDetails}</div>
              </div>
            )}
          </section>
        )}

        {/* Accept / Reject Response */}
        <section className="card" style={{ padding: 18 }}>
          {responded ? (
            <div className={`auth-alert ${share.responseStatus === 'accepted' ? 'ok' : 'warn'}`} role="status">
              <strong>
                Quotation {share.responseStatus === 'accepted' ? 'accepted' : 'rejected'}
              </strong>
              {share.respondedAt && <> on {new Date(share.respondedAt).toLocaleString('en-IN')}</>}.
              {share.responseNote && <div style={{ marginTop: 4 }}>Note: “{share.responseNote}”</div>}
            </div>
          ) : (
            <>
              <h2 style={{ marginTop: 0 }}>Respond to this quotation</h2>
              <p className="small muted" style={{ marginTop: 2, marginBottom: 10 }}>
                Let {company.name || 'the sender'} know if you would like to proceed. You can add an optional note below.
              </p>
              {actionErr && <div className="auth-alert err" role="alert">{actionErr}</div>}
              <div className="field">
                <label htmlFor="pq-note">Optional note</label>
                <textarea
                  id="pq-note"
                  rows={2}
                  maxLength={500}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Delivery timeline, revision request, PO number, or remarks..."
                />
              </div>
              <div className="actions" style={{ marginTop: 12 }}>
                <button
                  type="button"
                  className="btn primary"
                  disabled={submitting !== null}
                  onClick={() => void respond('accept')}
                >
                  {submitting === 'accept' ? 'Accepting…' : 'Accept Quotation'}
                </button>
                <button
                  type="button"
                  className="btn danger"
                  disabled={submitting !== null}
                  onClick={() => void respond('reject')}
                >
                  {submitting === 'reject' ? 'Rejecting…' : 'Reject'}
                </button>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
