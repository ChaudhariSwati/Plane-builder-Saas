import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../AuthContext';
import { useApp } from '../AppContext';
import { FieldError } from '../components/FieldError';
import {
  APP_ROLES,
  ROLE_LABELS,
  type AppRole,
  type StaffInvitation,
  type UserProfile,
} from '../lib/auth';
import { supabase } from '../lib/supabase';
import { normalizeEmail, validateEmail, validateText } from '../lib/validation';

export default function StaffAccess() {
  const { profile, company, logActivity } = useAuth();
  const { toast } = useApp();

  const [profiles, setProfiles] = useState<UserProfile[]>([]);
  const [invites, setInvites] = useState<StaffInvitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState('');

  // Invite form
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<AppRole>('sales');
  const [emailErr, setEmailErr] = useState<string | undefined>();
  const [nameErr, setNameErr] = useState<string | undefined>();
  const [inviteBusy, setInviteBusy] = useState(false);

  const loadData = useCallback(async () => {
    if (!supabase || !profile) return;
    setLoading(true);
    setLoadErr('');
    try {
      const [profRes, invRes] = await Promise.all([
        supabase
          .from('profiles')
          .select('id, company_id, email, full_name, role, active, created_at, updated_at')
          .eq('company_id', profile.company_id)
          .order('created_at', { ascending: true }),
        supabase
          .from('staff_invitations')
          .select('id, company_id, email, full_name, role, invited_by, status, created_at, updated_at')
          .eq('company_id', profile.company_id)
          .order('created_at', { ascending: false }),
      ]);
      if (profRes.error) throw profRes.error;
      if (invRes.error) throw invRes.error;
      setProfiles((profRes.data as UserProfile[]) ?? []);
      setInvites((invRes.data as StaffInvitation[]) ?? []);
    } catch (err) {
      setLoadErr(err instanceof Error ? err.message : 'Could not load team access data.');
    } finally {
      setLoading(false);
    }
  }, [profile]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function onInvite(e: FormEvent) {
    e.preventDefault();
    if (!supabase || !profile) return;
    const eRes = validateEmail(email, { required: true });
    const nRes = validateText(fullName, 'Full name', { required: false, maxLength: 120 });
    setEmailErr(eRes.error);
    setNameErr(nRes.error);
    if (!eRes.ok || !nRes.ok) return;

    setInviteBusy(true);
    try {
      // Preferred secure path: call Edge Function (uses service_role key server-side)
      const fnRes = await supabase.functions.invoke('invite-staff', {
        body: {
          email: eRes.value,
          fullName: nRes.value,
          role,
          redirectTo: `${window.location.origin}/reset-password`,
        },
      });

      if (fnRes.error) {
        // Fallback: save pending invitation row so DB trigger assigns company & role once user is invited from Dashboard
        const { error: invErr } = await supabase.from('staff_invitations').upsert(
          {
            company_id: profile.company_id,
            email: eRes.value,
            full_name: nRes.value,
            role,
            invited_by: profile.id,
            status: 'pending',
          },
          { onConflict: 'company_id,email' },
        );
        if (invErr) {
          toast(`Invite failed: ${invErr.message}`);
          return;
        }
        await logActivity('staff.invited', 'staff_invitation', eRes.value, {
          email: eRes.value,
          role,
          mode: 'pending_record',
        });
        toast('Saved pending invite. Deploy invite-staff Edge Function or send invite from Supabase Dashboard.');
      } else {
        toast(`Invitation email sent to ${eRes.value}`);
      }

      setEmail('');
      setFullName('');
      setRole('sales');
      await loadData();
    } finally {
      setInviteBusy(false);
    }
  }

  async function updateMemberRole(member: UserProfile, nextRole: AppRole) {
    if (!supabase) return;
    if (member.id === profile?.id && nextRole !== 'admin') {
      toast('You cannot remove your own admin role.');
      return;
    }
    const { error } = await supabase
      .from('profiles')
      .update({ role: nextRole })
      .eq('id', member.id);
    if (error) return toast(`Role update failed: ${error.message}`);
    setProfiles((prev) => prev.map((p) => (p.id === member.id ? { ...p, role: nextRole } : p)));
    await logActivity('staff.role_changed', 'profile', member.id, {
      email: member.email,
      from: member.role,
      to: nextRole,
    });
    toast(`Updated ${member.full_name || member.email} to ${ROLE_LABELS[nextRole]}`);
  }

  async function toggleMemberActive(member: UserProfile) {
    if (!supabase) return;
    if (member.id === profile?.id) {
      toast('You cannot deactivate your own account.');
      return;
    }
    const nextActive = !member.active;
    const { error } = await supabase
      .from('profiles')
      .update({ active: nextActive })
      .eq('id', member.id);
    if (error) return toast(`Update failed: ${error.message}`);
    setProfiles((prev) => prev.map((p) => (p.id === member.id ? { ...p, active: nextActive } : p)));
    await logActivity(nextActive ? 'staff.reactivated' : 'staff.deactivated', 'profile', member.id, {
      email: member.email,
    });
    toast(`${member.full_name || member.email} ${nextActive ? 'reactivated' : 'deactivated'}`);
  }

  async function revokeInvite(inv: StaffInvitation) {
    if (!supabase) return;
    const { error } = await supabase
      .from('staff_invitations')
      .update({ status: 'revoked' })
      .eq('id', inv.id);
    if (error) return toast(`Could not revoke invite: ${error.message}`);
    setInvites((prev) => prev.map((x) => (x.id === inv.id ? { ...x, status: 'revoked' } : x)));
    await logActivity('staff.invite_revoked', 'staff_invitation', inv.id, { email: inv.email });
    toast(`Revoked invitation for ${inv.email}`);
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <div className="breadcrumb">People &amp; Admin &gt; Team &amp; Access</div>
          <h1>Team Access &amp; Invitations</h1>
          <p className="muted">
            {company?.name || 'Your company'} · Invite-only accounts enforced with Supabase Row Level Security.
          </p>
        </div>
      </div>

      {loadErr && <div className="card auth-alert err">{loadErr}</div>}

      <section className="card">
        <h2>Invite Staff by Email</h2>
        <form onSubmit={onInvite} noValidate>
          <div className="two-col">
            <div className={`field${emailErr ? ' has-error' : ''}`}>
              <label htmlFor="inv-email">Work Email <span className="req">*</span></label>
              <input
                id="inv-email"
                type="email"
                value={email}
                aria-invalid={Boolean(emailErr)}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setEmailErr(undefined);
                }}
                onBlur={() => {
                  if (email.trim()) setEmail(normalizeEmail(email));
                }}
                placeholder="staff@company.com"
              />
              <FieldError error={emailErr} />
            </div>
            <div className={`field${nameErr ? ' has-error' : ''}`}>
              <label htmlFor="inv-name">Full Name</label>
              <input
                id="inv-name"
                value={fullName}
                aria-invalid={Boolean(nameErr)}
                onChange={(e) => {
                  setFullName(e.target.value);
                  setNameErr(undefined);
                }}
                placeholder="e.g. Rajesh Tiwari"
              />
              <FieldError error={nameErr} />
            </div>
            <div className="field">
              <label htmlFor="inv-role">Role</label>
              <select id="inv-role" value={role} onChange={(e) => setRole(e.target.value as AppRole)}>
                {APP_ROLES.map((r) => (
                  <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                ))}
              </select>
              <div className="small muted">
                Admin: all pages · Sales: leads/quotes/payments · Store: inventory/dispatch · Technician: complaints
              </div>
            </div>
          </div>
          <div className="actions">
            <button type="submit" className="btn primary" disabled={inviteBusy}>
              {inviteBusy ? 'Sending invite…' : 'Send Invite'}
            </button>
          </div>
        </form>
      </section>

      <section className="card">
        <h2>Company Users ({profiles.length})</h2>
        {loading ? (
          <div className="empty">Loading team members…</div>
        ) : profiles.length === 0 ? (
          <div className="empty">No user profiles found for this company.</div>
        ) : (
          <div className="table-wrap">
            <table className="items">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {profiles.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <div className="strong">{m.full_name || '—'} {m.id === profile?.id && <span className="badge blue">You</span>}</div>
                      <div className="desc">{m.email}</div>
                    </td>
                    <td>
                      <select
                        aria-label={`Role for ${m.email}`}
                        style={{ minHeight: 34, padding: '4px 8px', width: 'auto' }}
                        value={m.role}
                        disabled={m.id === profile?.id}
                        onChange={(e) => void updateMemberRole(m, e.target.value as AppRole)}
                      >
                        {APP_ROLES.map((r) => (
                          <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <span className={`badge ${m.active ? 'green' : 'red'}`}>
                        {m.active ? 'Active' : 'Disabled'}
                      </span>
                    </td>
                    <td className="row-actions">
                      {m.id !== profile?.id && (
                        <button
                          type="button"
                          className={`btn small${m.active ? ' danger' : ''}`}
                          onClick={() => void toggleMemberActive(m)}
                        >
                          {m.active ? 'Deactivate' : 'Reactivate'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card">
        <h2>Invitations ({invites.length})</h2>
        {invites.length === 0 ? (
          <div className="empty">No invitations sent yet.</div>
        ) : (
          <div className="table-wrap">
            <table className="items">
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Sent</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {invites.map((inv) => (
                  <tr key={inv.id}>
                    <td>
                      <div className="strong">{inv.full_name || inv.email}</div>
                      <div className="desc">{inv.email}</div>
                    </td>
                    <td><span className="badge blue">{ROLE_LABELS[inv.role]}</span></td>
                    <td>
                      <span className={`badge ${inv.status === 'accepted' ? 'green' : inv.status === 'revoked' ? 'gray' : 'amber'}`}>
                        {inv.status}
                      </span>
                    </td>
                    <td className="small muted nowrap">{new Date(inv.created_at).toLocaleString('en-IN')}</td>
                    <td className="row-actions">
                      {inv.status === 'pending' && (
                        <button type="button" className="btn small danger" onClick={() => void revokeInvite(inv)}>
                          Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
