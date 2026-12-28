import { useCallback, useEffect, useState } from 'react';
import { buildShareUrl, getShareLinkState } from '../lib/quoteShare';
import { createQuoteShareLink, loadQuoteShareLinks, revokeQuoteShareLink } from '../services/storage';
import type { CompanyProfile, Quote, QuoteShareLink } from '../types';

interface ShareQuoteModalProps {
  quote: Quote;
  profile: CompanyProfile;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export function ShareQuoteModal({ quote, profile, onClose, onToast }: ShareQuoteModalProps) {
  const [links, setLinks] = useState<QuoteShareLink[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [expiryPreset, setExpiryPreset] = useState<'none' | '7' | '15' | '30' | 'custom'>('15');
  const [customDate, setCustomDate] = useState('');

  const fetchLinks = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const list = await loadQuoteShareLinks(quote.id);
      setLinks(list);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not load share links.');
    } finally {
      setLoading(false);
    }
  }, [quote.id]);

  useEffect(() => {
    void fetchLinks();
  }, [fetchLinks]);

  async function copyText(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      onToast('Share link copied');
    } catch {
      onToast(`Link ready: ${url}`);
    }
  }

  async function handleCreate() {
    setErr('');
    let expiresAtISO: string | null = null;
    if (expiryPreset === 'custom') {
      if (!customDate) {
        setErr('Pick an expiry date or choose another option.');
        return;
      }
      expiresAtISO = new Date(`${customDate}T23:59:59`).toISOString();
    } else if (expiryPreset !== 'none') {
      const days = Number(expiryPreset);
      expiresAtISO = new Date(Date.now() + days * 86_400_000).toISOString();
    }

    setBusy(true);
    try {
      const created = await createQuoteShareLink(quote.id, profile, expiresAtISO);
      setLinks((prev) => [created, ...prev]);
      const url = buildShareUrl(created.token, window.location.origin);
      await copyText(url);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not create share link.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRevoke(link: QuoteShareLink) {
    if (!window.confirm('Revoke this link? Customers opening it will see a revoked message.')) return;
    setErr('');
    try {
      await revokeQuoteShareLink(link.id);
      const nowISO = new Date().toISOString();
      setLinks((prev) => prev.map((x) => (x.id === link.id ? { ...x, revokedAt: nowISO } : x)));
      onToast('Share link revoked');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not revoke link.');
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Share ${quote.number}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card" style={{ maxWidth: 620, width: '94vw' }}>
        <div className="modal-head">
          <div>
            <h2 style={{ margin: 0 }}>Share {quote.number || 'Quotation'}</h2>
            <div className="small muted">
              Send a read-only link so {quote.party.name || 'the customer'} can view, download PDF, and Accept or Reject.
            </div>
          </div>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>✕</button>
        </div>

        <div className="modal-body" style={{ padding: 16 }}>
          {err && <div className="auth-alert err" role="alert">{err}</div>}

          <div className="inline-form" style={{ marginBottom: 14, alignItems: 'flex-end' }}>
            <div className="field">
              <label htmlFor="share-expiry">Link expiry</label>
              <select
                id="share-expiry"
                value={expiryPreset}
                onChange={(e) => setExpiryPreset(e.target.value as typeof expiryPreset)}
              >
                <option value="7">Expires in 7 days</option>
                <option value="15">Expires in 15 days</option>
                <option value="30">Expires in 30 days</option>
                <option value="none">Never expires</option>
                <option value="custom">Custom date</option>
              </select>
            </div>
            {expiryPreset === 'custom' && (
              <div className="field">
                <label htmlFor="share-custom-date">Expiry date</label>
                <input
                  id="share-custom-date"
                  type="date"
                  value={customDate}
                  min={new Date().toISOString().slice(0, 10)}
                  onChange={(e) => setCustomDate(e.target.value)}
                />
              </div>
            )}
            <button type="button" className="btn primary" disabled={busy} onClick={() => void handleCreate()}>
              {busy ? 'Creating…' : 'Create & copy link'}
            </button>
          </div>

          <h3 className="small strong" style={{ marginBottom: 8 }}>Existing links ({links.length})</h3>
          {loading ? (
            <div className="small muted">Loading links…</div>
          ) : links.length === 0 ? (
            <div className="empty">No share links created for this quote yet.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 300, overflowY: 'auto' }}>
              {links.map((link) => {
                const state = getShareLinkState(link);
                const url = buildShareUrl(link.token, window.location.origin);
                return (
                  <div
                    key={link.id}
                    style={{
                      border: '1px solid var(--line)',
                      borderRadius: 10,
                      padding: 10,
                      background: state === 'active' ? '#fff' : '#f8fafc',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span className={`badge ${state === 'active' ? 'green' : state === 'expired' ? 'amber' : 'gray'}`}>
                          {state}
                        </span>
                        {link.responseStatus !== 'pending' && (
                          <span className={`badge ${link.responseStatus === 'accepted' ? 'blue' : 'red'}`}>
                            Customer {link.responseStatus}
                          </span>
                        )}
                        <span className="small muted">{link.viewCount} view{link.viewCount === 1 ? '' : 's'}</span>
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        {state === 'active' && (
                          <>
                            <button type="button" className="btn small" onClick={() => void copyText(url)}>
                              Copy
                            </button>
                            <a className="btn small" href={url} target="_blank" rel="noreferrer">
                              Open
                            </a>
                            <button type="button" className="btn small danger" onClick={() => void handleRevoke(link)}>
                              Revoke
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="small muted" style={{ marginTop: 4, wordBreak: 'break-all' }}>
                      /q/{link.token}
                    </div>
                    <div className="small muted" style={{ marginTop: 2 }}>
                      Created {new Date(link.createdAt).toLocaleString('en-IN')}
                      {link.expiresAt ? ` · Expires ${new Date(link.expiresAt).toLocaleDateString('en-IN')}` : ' · No expiry'}
                    </div>
                    {link.responseStatus !== 'pending' && (
                      <div className="small" style={{ marginTop: 6, background: '#f1f5f9', padding: '6px 8px', borderRadius: 6 }}>
                        <strong>Customer response:</strong> {link.responseStatus}
                        {link.responseNote ? ` — "${link.responseNote}"` : ''}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
