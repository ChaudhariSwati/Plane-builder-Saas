import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import { isAuthLinkError, validatePassword, validatePasswordMatch } from '../lib/auth';
import { PasswordConfirmFields } from './ResetPassword';

export default function AcceptInvite() {
  const { isConfigured, loading, session, user, profile, company, updatePassword } = useAuth();
  const location = useLocation();
  const nav = useNavigate();

  const [linkError] = useState(() => isAuthLinkError(location.search, location.hash));
  const invitedEmail = profile?.email || user?.email || '';
  const companyName = company?.name || '';

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [passErr, setPassErr] = useState<string | undefined>();
  const [confErr, setConfErr] = useState<string | undefined>();
  const [formErr, setFormErr] = useState('');
  const [busy, setBusy] = useState(false);

  const invalidLink = !loading && isConfigured && (linkError || !session);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormErr('');
    const pRes = validatePassword(password, 'New password');
    setPassErr(pRes.error);
    const cErr = validatePasswordMatch(password, confirm);
    setConfErr(cErr);
    if (!pRes.ok || cErr) return;

    setBusy(true);
    try {
      const existingName = (profile?.full_name || String(user?.user_metadata?.full_name ?? '')).trim();
      const pwRes = await updatePassword(password, existingName || undefined);
      if (!pwRes.ok) {
        setFormErr(pwRes.error);
        return;
      }
      nav('/dashboard', { replace: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-brand">
          <span className="logo-dot">P</span>
          <div>
            <strong>Panel Builder SaaS</strong>
            <small>Create a new account</small>
          </div>
        </div>

        <h1>Create a new account</h1>
        <p className="muted small" style={{ marginTop: 4, marginBottom: 16 }}>
          {companyName
            ? `Set a new password for your email ID to join ${companyName}.`
            : 'Set a new password for your email ID to activate your account.'}
        </p>

        {!isConfigured && (
          <div className="auth-alert warn">
            Supabase is not configured yet. Set your environment variables first.
          </div>
        )}

        {invalidLink && (
          <div className="auth-alert warn" role="alert">
            Invitation expired. Ask your admin for a new one.
          </div>
        )}

        {formErr && (
          <div className="auth-alert err" role="alert">
            {formErr}
          </div>
        )}

        <form onSubmit={onSubmit} noValidate>
          <div className="field" style={{ marginBottom: 10 }}>
            <label htmlFor="ai-email">Email ID</label>
            <input
              id="ai-email"
              type="email"
              value={invitedEmail}
              readOnly
              placeholder="Invited email ID"
              style={{ background: '#f8fafc', color: 'var(--ink)' }}
            />
          </div>

          <PasswordConfirmFields
            idPrefix="ai"
            passwordLabel="New password"
            confirmLabel="Confirm new password"
            password={password}
            confirm={confirm}
            passErr={passErr}
            confErr={confErr}
            onPasswordChange={(val) => {
              setPassword(val);
              setPassErr(undefined);
            }}
            onConfirmChange={(val) => {
              setConfirm(val);
              setConfErr(undefined);
            }}
          />

          <button
            type="submit"
            className="btn primary"
            style={{ width: '100%', marginTop: 16 }}
            disabled={busy || loading || !isConfigured || invalidLink}
          >
            {busy ? 'Creating account…' : 'Create account'}
          </button>
        </form>

        <div className="auth-links">
          <Link to="/login">← Back to sign in</Link>
        </div>
      </div>
    </div>
  );
}
