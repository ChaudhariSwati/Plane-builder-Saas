import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../AppContext';
import { FieldError } from '../components/FieldError';
import { num, todayISO } from '../lib/format';
import {
  focusFirstError,
  normalizeEmail,
  normalizeIndianMobile,
  validateEmail,
  validateGstin,
  validateIfsc,
  validateMobile,
  validatePercent,
  validateQuantity,
  validateText,
  validateUploadFile,
} from '../lib/validation';
import { exportAllStores, importAllStores, validateBackupPayload } from '../services/storage';
import type { CompanyProfile } from '../types';

function validateBankIfsc(bankDetails: string): string | undefined {
  const match = bankDetails.match(/ifsc\s*[:\-]?\s*([a-z0-9]+)/i);
  if (!match?.[1]) return undefined;
  const res = validateIfsc(match[1], { required: false });
  return res.ok ? undefined : res.error;
}

export default function Settings() {
  const { profile, saveProfile, reloadWorkspace, toast } = useApp();
  const [p, setP] = useState<CompanyProfile>(profile);
  const [busyBackup, setBusyBackup] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);
  const [logoErr, setLogoErr] = useState<string | undefined>();
  const [backupErr, setBackupErr] = useState<string | undefined>();
  const pageRef = useRef<HTMLDivElement>(null);
  useEffect(() => setP(profile), [profile]);
  const f = (k: keyof CompanyProfile) => (e: { target: { value: string } }) => setP({ ...p, [k]: e.target.value });

  const errors = useMemo(() => {
    const errs: Record<string, string> = {};
    const nameRes = validateText(p.name, 'Company name', { required: true, maxLength: 120 });
    if (!nameRes.ok) errs.name = nameRes.error!;
    const phoneRes = validateMobile(p.phone, { required: false, label: 'Phone' });
    if (!phoneRes.ok) errs.phone = phoneRes.error!;
    const emailRes = validateEmail(p.email, { required: false });
    if (!emailRes.ok) errs.email = emailRes.error!;
    const gstinRes = validateGstin(p.gstin, { required: false });
    if (!gstinRes.ok) errs.gstin = gstinRes.error!;
    const addrRes = validateText(p.address, 'Address', { required: false, maxLength: 300 });
    if (!addrRes.ok) errs.address = addrRes.error!;
    const qNoRes = validateQuantity(p.nextQuoteNo, 'Next quote no.', { allowZero: false });
    if (!qNoRes.ok) errs.nextQuoteNo = qNoRes.error!;
    const gstPctRes = validatePercent(p.defaultGst, 'Default GST %', { required: true });
    if (!gstPctRes.ok) errs.defaultGst = gstPctRes.error!;
    const dNoRes = validateQuantity(p.nextDispatchNo ?? 1, 'Next challan no.', { allowZero: false });
    if (!dNoRes.ok) errs.nextDispatchNo = dNoRes.error!;
    const cNoRes = validateQuantity(p.nextComplaintNo ?? 1, 'Next ticket no.', { allowZero: false });
    if (!cNoRes.ok) errs.nextComplaintNo = cNoRes.error!;
    const bankIfscErr = validateBankIfsc(p.bankDetails);
    if (bankIfscErr) errs.bankDetails = bankIfscErr;
    return errs;
  }, [p]);

  const showErr = (k: string) => (submitted || touched[k] ? errors[k] : undefined);
  const touch = (k: string) => setTouched((prev) => ({ ...prev, [k]: true }));

  async function onExportBackup() {
    setBusyBackup(true);
    try {
      const backup = await exportAllStores();
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `panel-builder-backup-${todayISO()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast('Backup JSON exported');
    } catch {
      toast('Could not export backup');
    } finally {
      setBusyBackup(false);
    }
  }

  async function onImportBackup(file?: File) {
    if (!file) return;
    const fRes = validateUploadFile(file, {
      allowedExtensions: ['.json'],
      allowedMimeTypes: ['application/json', 'text/json'],
      maxBytes: 25 * 1024 * 1024,
      label: 'Backup file',
    });
    if (!fRes.ok) {
      setBackupErr(fRes.error);
      return toast(fRes.error!);
    }
    setBackupErr(undefined);
    setBusyBackup(true);
    try {
      const parsed: unknown = JSON.parse(await file.text());
      const checked = validateBackupPayload(parsed);
      if (!checked.ok) {
        setBackupErr(`Invalid backup: ${checked.error}`);
        return toast(`Invalid backup: ${checked.error}`);
      }
      if (!window.confirm(`Restore ${checked.recordCount} records from backup? This overwrites current browser data.`)) {
        return;
      }
      const res = await importAllStores(parsed);
      await reloadWorkspace();
      toast(`Restored ${res.recordCount} records`);
    } catch (err) {
      const msg = err instanceof Error ? `Restore failed: ${err.message}` : 'Invalid JSON backup file';
      setBackupErr(msg);
      toast(msg);
    } finally {
      setBusyBackup(false);
    }
  }

  function onLogo(file?: File) {
    if (!file) return;
    const fRes = validateUploadFile(file, {
      allowedExtensions: ['.png', '.jpg', '.jpeg'],
      allowedMimeTypes: ['image/png', 'image/jpeg'],
      maxBytes: 500_000,
      label: 'Logo',
    });
    if (!fRes.ok) {
      setLogoErr(fRes.error);
      return toast(fRes.error!);
    }
    setLogoErr(undefined);
    const r = new FileReader();
    r.onload = () => setP((x) => ({ ...x, logo: String(r.result) }));
    r.readAsDataURL(file);
  }

  return (
    <div ref={pageRef}>
      <div className="page-head">
        <div>
          <div className="breadcrumb">People &amp; Admin &gt; Settings</div>
          <h1>Settings</h1>
          <p className="muted">Company profile, numbering prefixes, and workspace preferences.</p>
        </div>
      </div>
      <div className="card">
        <h2>Company</h2>
        <div className="grid">
          <div className={`field${showErr('name') ? ' has-error' : ''}`}>
            <label>Company name *</label>
            <input value={p.name} aria-invalid={Boolean(showErr('name'))} onChange={f('name')} onBlur={() => touch('name')} placeholder="Brisk Switchgear" />
            <FieldError error={showErr('name')} />
          </div>
          <div className={`field${showErr('phone') ? ' has-error' : ''}`}>
            <label>Phone</label>
            <input
              value={p.phone}
              inputMode="tel"
              aria-invalid={Boolean(showErr('phone'))}
              onChange={f('phone')}
              onBlur={() => {
                touch('phone');
                if (p.phone.trim()) setP((x) => ({ ...x, phone: normalizeIndianMobile(x.phone) }));
              }}
              placeholder="10-digit mobile (optional)"
            />
            <FieldError error={showErr('phone')} />
          </div>
          <div className={`field${showErr('email') ? ' has-error' : ''}`}>
            <label>Email</label>
            <input
              type="email"
              value={p.email}
              aria-invalid={Boolean(showErr('email'))}
              onChange={f('email')}
              onBlur={() => {
                touch('email');
                if (p.email.trim()) setP((x) => ({ ...x, email: normalizeEmail(x.email) }));
              }}
              placeholder="name@company.com"
            />
            <FieldError error={showErr('email')} />
          </div>
          <div className={`field${showErr('gstin') ? ' has-error' : ''}`}>
            <label>GSTIN</label>
            <input
              value={p.gstin}
              maxLength={15}
              aria-invalid={Boolean(showErr('gstin'))}
              onChange={(e) => setP({ ...p, gstin: e.target.value.toUpperCase() })}
              onBlur={() => touch('gstin')}
              placeholder="15-character GSTIN (optional)"
            />
            <FieldError error={showErr('gstin')} />
          </div>
        </div>
        <div className={`field${showErr('address') ? ' has-error' : ''}`}>
          <label>Address</label>
          <textarea rows={2} value={p.address} aria-invalid={Boolean(showErr('address'))} onChange={f('address')} onBlur={() => touch('address')} />
          <FieldError error={showErr('address')} />
        </div>
        <div className="logo-row">
          {p.logo ? <img src={p.logo} alt="Logo" className="logo-prev" onError={() => setP({ ...p, logo: '' })} /> : <div className="logo-prev empty-logo">Logo</div>}
          <label className="btn small">Upload logo (PNG/JPG)<input hidden type="file" accept="image/png,image/jpeg" onChange={(e) => onLogo(e.target.files?.[0])} /></label>
          {p.logo && <button className="btn small ghost" onClick={() => { setP({ ...p, logo: '' }); setLogoErr(undefined); }}>Remove</button>}
        </div>
        <FieldError error={logoErr} />
      </div>
      <div className="card">
        <h2>Quotation &amp; Document Numbering</h2>
        <div className="grid">
          <div className="field"><label>Quote no. prefix</label><input value={p.quotePrefix} onChange={f('quotePrefix')} /></div>
          <div className={`field${showErr('nextQuoteNo') ? ' has-error' : ''}`}>
            <label>Next quote no.</label>
            <input type="number" min={1} step={1} value={p.nextQuoteNo} aria-invalid={Boolean(showErr('nextQuoteNo'))} onChange={(e) => setP({ ...p, nextQuoteNo: num(e.target.value) })} onBlur={() => touch('nextQuoteNo')} />
            <FieldError error={showErr('nextQuoteNo')} />
          </div>
          <div className={`field${showErr('defaultGst') ? ' has-error' : ''}`}>
            <label>Default GST %</label>
            <input type="number" min={0} max={100} step="0.01" value={p.defaultGst} aria-invalid={Boolean(showErr('defaultGst'))} onChange={(e) => setP({ ...p, defaultGst: num(e.target.value) })} onBlur={() => touch('defaultGst')} />
            <FieldError error={showErr('defaultGst')} />
          </div>
          <div className="field"><label>Dispatch challan prefix</label><input value={p.dispatchPrefix ?? 'DC-'} onChange={f('dispatchPrefix')} /></div>
          <div className={`field${showErr('nextDispatchNo') ? ' has-error' : ''}`}>
            <label>Next challan no.</label>
            <input type="number" min={1} step={1} value={p.nextDispatchNo ?? 1} aria-invalid={Boolean(showErr('nextDispatchNo'))} onChange={(e) => setP({ ...p, nextDispatchNo: num(e.target.value) })} onBlur={() => touch('nextDispatchNo')} />
            <FieldError error={showErr('nextDispatchNo')} />
          </div>
          <div className="field"><label>Complaint ticket prefix</label><input value={p.complaintPrefix ?? 'CMP-'} onChange={f('complaintPrefix')} /></div>
          <div className={`field${showErr('nextComplaintNo') ? ' has-error' : ''}`}>
            <label>Next ticket no.</label>
            <input type="number" min={1} step={1} value={p.nextComplaintNo ?? 1} aria-invalid={Boolean(showErr('nextComplaintNo'))} onChange={(e) => setP({ ...p, nextComplaintNo: num(e.target.value) })} onBlur={() => touch('nextComplaintNo')} />
            <FieldError error={showErr('nextComplaintNo')} />
          </div>
          <div className="field"><label>Workspace Plan Badge</label><input value={p.planName ?? 'Pro plan'} onChange={f('planName')} /></div>
        </div>
        <div className="field"><label>Terms &amp; conditions (one per line)</label><textarea rows={5} value={p.terms} onChange={f('terms')} /></div>
        <div className={`field${showErr('bankDetails') ? ' has-error' : ''}`}>
          <label>Bank details (optional)</label>
          <textarea rows={3} value={p.bankDetails} aria-invalid={Boolean(showErr('bankDetails'))} onChange={f('bankDetails')} onBlur={() => touch('bankDetails')} placeholder={'Bank: \nA/c No: \nIFSC: '} />
          <FieldError error={showErr('bankDetails')} />
        </div>
      </div>
      <div className="card">
        <h2>Data Backup &amp; Restore (JSON)</h2>
        <p className="muted small">Export all workspace data (quotes, leads, payments, inventory, dispatches, complaints, HRMS, price lists, and settings) or restore from a validated backup JSON.</p>
        <div className="actions">
          <button type="button" className="btn" disabled={busyBackup} onClick={onExportBackup}>
            {busyBackup ? 'Working…' : 'Export Backup JSON'}
          </button>
          <label className="btn">
            Import Backup JSON
            <input
              hidden
              type="file"
              accept=".json,application/json"
              disabled={busyBackup}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                void onImportBackup(file);
              }}
            />
          </label>
        </div>
        <FieldError error={backupErr} />
      </div>
      <div className="actions sticky">
        <button
          className="btn primary big"
          onClick={async () => {
            setSubmitted(true);
            const first = Object.values(errors)[0];
            if (first) {
              requestAnimationFrame(() => focusFirstError(pageRef.current));
              return toast(first);
            }
            const clean: CompanyProfile = {
              ...p,
              name: p.name.trim(),
              phone: p.phone.trim() ? normalizeIndianMobile(p.phone) : '',
              email: normalizeEmail(p.email),
              gstin: p.gstin.trim().toUpperCase(),
              address: p.address.trim(),
            };
            await saveProfile(clean);
            toast('Settings saved');
          }}
        >
          Save settings
        </button>
      </div>
    </div>
  );
}
