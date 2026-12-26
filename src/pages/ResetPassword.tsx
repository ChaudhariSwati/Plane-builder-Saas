import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import { FieldError } from '../components/FieldError';
import { validatePassword } from '../lib/auth';

export default function ResetPassword() {
  const { isConfigured, loading, session, updatePassword } = useAuth();
  const nav = useNavigate();

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [passErr, setPassErr] = useState<string | undefined>();
  const [confErr, setConfErr] = useState<string | undefined>();
  const [formErr, setFormErr] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormErr('');
    const pRes = validatePassword(password, 'New password');
    setPassErr(pRes.error);
    const cErr = confirm !== password ? 'Passwords do not match' : undefined;
    setConfErr(cErr);
    if (!pRes.ok || cErr) return;

    setBusy(true);
    try {
      const res = await updatePassword(password);
      if (!res.ok) {
        setFormErr(res.error);
        return;
      }
      setDone(true);
      window.setTimeout(() => nav('/dashboard', { replace: true }), 1200);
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
            <small>Set new password</small>
          </div>
        </div>

        <h1>Reset password</h1>
        <p className="muted small" style={{ marginTop: 4, marginBottom: 16 }}>
          Choose a strong password with at least 8 characters.
        </p>

        {!isConfigured && (
          <div className="auth-alert warn">
            Supabase is not configured yet. Set your environment variables first.
          </div>
        )}

        {!loading && isConfigured && !session && !done && (
          <div className="auth-alert warn">
            This reset link is invalid or expired. Please request a new password reset link.
          </div>
        )}

        {formErr && (
          <div className="auth-alert err" role="alert">
            {formErr}
          </div>
        )}

        {done ? (
          <div className="auth-alert ok" role="status">
            Password updated successfully. Redirecting to dashboard…
          </div>
        ) : (
          <form onSubmit={onSubmit} noValidate>
            <div className={`field${passErr ? ' has-error' : ''}`}>
              <label htmlFor="rp-password">New Password</label>
              <input
                id="rp-password"
                type="password"
                autoComplete="new-password"
                value={password}
                aria-invalid={Boolean(passErr)}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setPassErr(undefined);
                }}
                placeholder="At least 8 characters"
              />
              <FieldError error={passErr} />
            </div>

            <div className={`field${confErr ? ' has-error' : ''}`} style={{ marginTop: 10 }}>
              <label htmlFor="rp-confirm">Confirm Password</label>
              <input
                id="rp-confirm"
                type="password"
                autoComplete="new-password"
                value={confirm}
                aria-invalid={Boolean(confErr)}
                onChange={(e) => {
                  setConfirm(e.target.value);
                  setConfErr(undefined);
                }}
                placeholder="Re-enter password"
              />
              <FieldError error={confErr} />
            </div>

            <button
              type="submit"
              className="btn primary"
              style={{ width: '100%', marginTop: 16 }}
              disabled={busy || !isConfigured || !session}
            >
              {busy ? 'Updating…' : 'Update password'}
            </button>
          </form>
        )}

        <div className="auth-links">
          <Link to="/login">← Back to sign in</Link>
        </div>
      </div>
    </div>
  );
}
