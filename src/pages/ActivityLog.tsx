import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../AuthContext';
import { PaginationBar } from '../components/PaginationBar';
import type { ActivityLogEntry } from '../lib/auth';
import { computePageMeta } from '../lib/pagination';
import { loadActivityLogsPage } from '../services/storage';

const PAGE_SIZE = 50;

export default function ActivityLog() {
  const { profile } = useAuth();
  const [logs, setLogs] = useState<ActivityLogEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [category, setCategory] = useState<'all' | 'auth' | 'quote' | 'lead' | 'payment' | 'dispatch' | 'inventory' | 'complaint' | 'hrms' | 'staff'>('all');
  const [query, setQuery] = useState('');

  const loadLogs = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    setErr('');
    try {
      const res = await loadActivityLogsPage<ActivityLogEntry>({
        page,
        pageSize: PAGE_SIZE,
        category,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
      });
      setLogs(res.rows);
      setTotal(res.total);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not load activity log.');
    } finally {
      setLoading(false);
    }
  }, [profile, page, category, fromDate, toDate]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter((entry) => {
      const hay = [
        entry.user_name,
        entry.user_email,
        entry.action,
        entry.entity_type,
        entry.entity_id ?? '',
        JSON.stringify(entry.details ?? {}),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [logs, query]);

  const meta = useMemo(() => computePageMeta(total, page, PAGE_SIZE), [total, page]);

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="breadcrumb">People &amp; Admin &gt; Activity Log</div>
          <h1>Activity Log</h1>
          <p className="muted">Audit trail of logins, quotation updates, payments, and team access changes (admins only).</p>
        </div>
        <button type="button" className="btn small" onClick={() => void loadLogs()}>
          Refresh
        </button>
      </div>

      {err && <div className="card auth-alert err">{err}</div>}

      <section className="card">
        <div className="inline-form" style={{ marginBottom: 12 }}>
          <div className="field">
            <input
              placeholder="Search current page (user, action, target)..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="field" style={{ maxWidth: 180 }}>
            <select
              value={category}
              onChange={(e) => {
                setCategory(e.target.value as typeof category);
                setPage(1);
              }}
            >
              <option value="all">All events</option>
              <option value="auth">Logins &amp; Auth</option>
              <option value="lead">Leads</option>
              <option value="quote">Quotations</option>
              <option value="payment">Payments</option>
              <option value="dispatch">Dispatches</option>
              <option value="inventory">Inventory</option>
              <option value="complaint">Complaints</option>
              <option value="hrms">HRMS &amp; Attendance</option>
              <option value="staff">Team &amp; Roles</option>
            </select>
          </div>
          <div className="field" style={{ maxWidth: 155 }}>
            <input
              type="date"
              aria-label="From date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="field" style={{ maxWidth: 155 }}>
            <input
              type="date"
              aria-label="To date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setPage(1);
              }}
            />
          </div>
        </div>

        {loading ? (
          <div className="empty">Loading activity log…</div>
        ) : filtered.length === 0 ? (
          <div className="empty">No matching activity events yet.</div>
        ) : (
          <div className="table-wrap">
            <table className="items">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Who</th>
                  <th>Action</th>
                  <th>Target</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((entry) => {
                  const tone = entry.action.startsWith('auth.')
                    ? 'blue'
                    : entry.action.includes('delete') || entry.action.includes('revok') || entry.action.includes('deactiv')
                      ? 'red'
                      : entry.action.startsWith('payment.')
                        ? 'green'
                        : 'amber';
                  return (
                    <tr key={entry.id}>
                      <td className="small muted nowrap">{new Date(entry.created_at).toLocaleString('en-IN')}</td>
                      <td>
                        <div className="strong small">{entry.user_name || '—'}</div>
                        <div className="desc">{entry.user_email}</div>
                      </td>
                      <td><span className={`badge ${tone}`}>{entry.action}</span></td>
                      <td className="small">{entry.entity_type}{entry.entity_id ? ` · ${entry.entity_id}` : ''}</td>
                      <td className="small muted">
                        {entry.details && Object.keys(entry.details).length > 0
                          ? Object.entries(entry.details)
                              .map(([k, v]) => `${k}: ${String(v)}`)
                              .join(' · ')
                          : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <PaginationBar meta={meta} disabled={loading} onPageChange={setPage} />
      </section>
    </div>
  );
}
