import { useEffect, useState } from 'react';
import { useApp } from '../AppContext';
import { num } from '../lib/format';
import type { CompanyProfile } from '../types';

export default function Settings() {
  const { profile, saveProfile, toast } = useApp();
  const [p, setP] = useState<CompanyProfile>(profile);
  useEffect(() => setP(profile), [profile]);
  const f = (k: keyof CompanyProfile) => (e: { target: { value: string } }) => setP({ ...p, [k]: e.target.value });

  function onLogo(file?: File) {
    if (!file) return;
    if (file.size > 500_000) return toast('Logo should be under 500 KB');
    const r = new FileReader();
    r.onload = () => setP((x) => ({ ...x, logo: String(r.result) }));
    r.readAsDataURL(file);
  }

  return (
    <div>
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
          <div className="field"><label>Company name *</label><input value={p.name} onChange={f('name')} placeholder="Brisk Switchgear" /></div>
          <div className="field"><label>Phone</label><input value={p.phone} onChange={f('phone')} /></div>
          <div className="field"><label>Email</label><input value={p.email} onChange={f('email')} /></div>
          <div className="field"><label>GSTIN</label><input value={p.gstin} onChange={(e) => setP({ ...p, gstin: e.target.value.toUpperCase() })} /></div>
        </div>
        <div className="field"><label>Address</label><textarea rows={2} value={p.address} onChange={f('address')} /></div>
        <div className="logo-row">
          {p.logo ? <img src={p.logo} alt="Logo" className="logo-prev" onError={() => setP({ ...p, logo: '' })} /> : <div className="logo-prev empty-logo">Logo</div>}
          <label className="btn small">Upload logo (PNG/JPG)<input hidden type="file" accept="image/png,image/jpeg" onChange={(e) => onLogo(e.target.files?.[0])} /></label>
          {p.logo && <button className="btn small ghost" onClick={() => setP({ ...p, logo: '' })}>Remove</button>}
        </div>
      </div>
      <div className="card">
        <h2>Quotation &amp; Document Numbering</h2>
        <div className="grid">
          <div className="field"><label>Quote no. prefix</label><input value={p.quotePrefix} onChange={f('quotePrefix')} /></div>
          <div className="field"><label>Next quote no.</label><input type="number" min={1} value={p.nextQuoteNo} onChange={(e) => setP({ ...p, nextQuoteNo: Math.max(1, num(e.target.value)) })} /></div>
          <div className="field"><label>Default GST %</label><input type="number" value={p.defaultGst} onChange={(e) => setP({ ...p, defaultGst: num(e.target.value) })} /></div>
          <div className="field"><label>Dispatch challan prefix</label><input value={p.dispatchPrefix ?? 'DC-'} onChange={f('dispatchPrefix')} /></div>
          <div className="field"><label>Next challan no.</label><input type="number" min={1} value={p.nextDispatchNo ?? 1} onChange={(e) => setP({ ...p, nextDispatchNo: Math.max(1, num(e.target.value)) })} /></div>
          <div className="field"><label>Complaint ticket prefix</label><input value={p.complaintPrefix ?? 'CMP-'} onChange={f('complaintPrefix')} /></div>
          <div className="field"><label>Next ticket no.</label><input type="number" min={1} value={p.nextComplaintNo ?? 1} onChange={(e) => setP({ ...p, nextComplaintNo: Math.max(1, num(e.target.value)) })} /></div>
          <div className="field"><label>Workspace Plan Badge</label><input value={p.planName ?? 'Pro plan'} onChange={f('planName')} /></div>
        </div>
        <div className="field"><label>Terms &amp; conditions (one per line)</label><textarea rows={5} value={p.terms} onChange={f('terms')} /></div>
        <div className="field"><label>Bank details (optional)</label><textarea rows={3} value={p.bankDetails} onChange={f('bankDetails')} placeholder={'Bank: \nA/c No: \nIFSC: '} /></div>
      </div>
      <div className="actions sticky">
        <button className="btn primary big" onClick={async () => { await saveProfile(p); toast('Settings saved'); }}>Save settings</button>
      </div>
    </div>
  );
}
