import { useMemo, useRef, useState, type FormEvent } from 'react';
import { useApp } from '../AppContext';
import { FieldError } from '../components/FieldError';
import { PaginationBar } from '../components/PaginationBar';
import { uid } from '../lib/format';
import { paginateRows } from '../lib/pagination';
import {
  focusFirstError,
  normalizeIndianMobile,
  validateGstin,
  validateMobile,
  validateText,
} from '../lib/validation';
import type { Customer } from '../types';

export default function Customers() {
  const { customers, quotes, leads, upsertCustomer, toast } = useApp();

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [gstin, setGstin] = useState('');
  const [address, setAddress] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter((c) =>
      [c.name, c.mobile, c.gstin, c.address].join(' ').toLowerCase().includes(q),
    );
  }, [customers, search]);

  const paged = useMemo(() => paginateRows(filtered, page, 25), [filtered, page]);

  const errors = useMemo(() => {
    const errs: Record<string, string> = {};
    const nameRes = validateText(name, 'Customer name', { required: true, maxLength: 160 });
    if (!nameRes.ok) errs.name = nameRes.error!;
    const mobRes = validateMobile(mobile, { required: false, label: 'Mobile' });
    if (!mobRes.ok) errs.mobile = mobRes.error!;
    const gstRes = validateGstin(gstin, { required: false });
    if (!gstRes.ok) errs.gstin = gstRes.error!;
    const addrRes = validateText(address, 'Address', { required: false, maxLength: 300 });
    if (!addrRes.ok) errs.address = addrRes.error!;
    return errs;
  }, [name, mobile, gstin, address]);

  const showErr = (k: string) => (submitted || touched[k] ? errors[k] : undefined);
  const touch = (k: string) => setTouched((prev) => ({ ...prev, [k]: true }));

  function resetForm() {
    setEditingId(null);
    setName('');
    setMobile('');
    setGstin('');
    setAddress('');
    setTouched({});
    setSubmitted(false);
  }

  function startEdit(c: Customer) {
    setEditingId(c.id);
    setName(c.name);
    setMobile(c.mobile);
    setGstin(c.gstin);
    setAddress(c.address);
    setTouched({});
    setSubmitted(false);
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitted(true);
    const first = Object.values(errors)[0];
    if (first) {
      requestAnimationFrame(() => focusFirstError(formRef.current));
      return toast(first);
    }
    const existing = editingId ? customers.find((x) => x.id === editingId) : undefined;
    const now = new Date().toISOString();
    const record: Customer = {
      id: existing?.id ?? uid(),
      name: name.trim(),
      mobile: mobile.trim() ? normalizeIndianMobile(mobile) : '',
      gstin: gstin.trim().toUpperCase(),
      address: address.trim(),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    setSaving(true);
    try {
      await upsertCustomer(record);
      toast(existing ? 'Customer updated' : 'Customer added');
      resetForm();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="breadcrumb">Sales &gt; Customers</div>
          <h1>Customers</h1>
          <p className="muted">Customer master directory linked to quotations and leads.</p>
        </div>
        {editingId && (
          <button type="button" className="btn" onClick={resetForm}>+ New Customer</button>
        )}
      </div>

      <section className="card">
        <h2>{editingId ? 'Edit Customer' : 'Add Customer'}</h2>
        <form ref={formRef} onSubmit={onSubmit} noValidate>
          <div className="two-col">
            <div className={`field${showErr('name') ? ' has-error' : ''}`}>
              <label htmlFor="cust-name">Customer Name <span className="req">*</span></label>
              <input
                id="cust-name"
                value={name}
                aria-invalid={Boolean(showErr('name'))}
                onChange={(e) => setName(e.target.value)}
                onBlur={() => touch('name')}
                placeholder="Company or contractor name"
              />
              <FieldError error={showErr('name')} />
            </div>
            <div className={`field${showErr('mobile') ? ' has-error' : ''}`}>
              <label htmlFor="cust-mobile">Mobile</label>
              <input
                id="cust-mobile"
                inputMode="tel"
                value={mobile}
                aria-invalid={Boolean(showErr('mobile'))}
                onChange={(e) => setMobile(e.target.value)}
                onBlur={() => {
                  touch('mobile');
                  if (mobile.trim()) setMobile(normalizeIndianMobile(mobile));
                }}
                placeholder="10-digit mobile (optional)"
              />
              <FieldError error={showErr('mobile')} />
            </div>
            <div className={`field${showErr('gstin') ? ' has-error' : ''}`}>
              <label htmlFor="cust-gstin">GSTIN</label>
              <input
                id="cust-gstin"
                value={gstin}
                maxLength={15}
                aria-invalid={Boolean(showErr('gstin'))}
                onChange={(e) => setGstin(e.target.value.toUpperCase())}
                onBlur={() => touch('gstin')}
                placeholder="15-character GSTIN (optional)"
              />
              <FieldError error={showErr('gstin')} />
            </div>
            <div className={`field${showErr('address') ? ' has-error' : ''}`}>
              <label htmlFor="cust-address">Address</label>
              <input
                id="cust-address"
                value={address}
                aria-invalid={Boolean(showErr('address'))}
                onChange={(e) => setAddress(e.target.value)}
                onBlur={() => touch('address')}
                placeholder="Billing / site address"
              />
              <FieldError error={showErr('address')} />
            </div>
          </div>
          <div className="actions">
            <button type="submit" className="btn primary" disabled={saving}>
              {saving ? 'Saving…' : editingId ? 'Save Changes' : 'Add Customer'}
            </button>
            {editingId && (
              <button type="button" className="btn" onClick={resetForm}>Cancel</button>
            )}
          </div>
        </form>
      </section>

      <section className="card">
        <div className="inline-form" style={{ marginBottom: 12 }}>
          <div className="field">
            <input
              placeholder="Search by name, mobile, GSTIN or address..."
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            />
          </div>
        </div>
        {filtered.length === 0 ? (
          <div className="empty">
            {customers.length === 0
              ? 'No customers saved yet. Add your first customer above or save one from New Quote.'
              : 'No customers match your search.'}
          </div>
        ) : (
          <>
            <div className="table-wrap">
              <table className="items">
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th>Mobile</th>
                    <th>GSTIN</th>
                    <th>Address</th>
                    <th className="r">Quotes / Leads</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {paged.items.map((c) => {
                    const qCount = quotes.filter((q) => q.customerId === c.id).length;
                    const lCount = leads.filter((l) => l.customerId === c.id).length;
                    return (
                      <tr key={c.id}>
                        <td className="strong">{c.name}</td>
                        <td className="nowrap">{c.mobile || <span className="muted">—</span>}</td>
                        <td className="small nowrap">{c.gstin || <span className="muted">—</span>}</td>
                        <td className="small">{c.address || <span className="muted">—</span>}</td>
                        <td className="r small nowrap">{qCount} / {lCount}</td>
                        <td>
                          <div className="row-actions">
                            <button type="button" className="btn small" onClick={() => startEdit(c)}>
                              Edit
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <PaginationBar meta={paged.meta} onPageChange={setPage} />
          </>
        )}
      </section>
    </div>
  );
}
