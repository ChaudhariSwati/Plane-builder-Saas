import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import { FieldError } from '../components/FieldError';
import { isInviteAuthLink, validatePassword, validatePasswordMatch } from '../lib/auth';

export interface PasswordConfirmFieldsProps {
  idPrefix: string;
  passwordLabel: string;
  confirmLabel?: string;
  password: string;
  confirm: string;
  passErr?: string;
  confErr?: string;
  onPasswordChange: (value: string) => void;
  onConfirmChange: (value: string) => void;
}

export function PasswordConfirmFields({
  idPrefix,
  passwordLabel,
  confirmLabel = 'Confirm Password',
  password,
  confirm,
  passErr,
  confErr,
  onPasswordChange,
  onConfirmChange,
}: PasswordConfirmFieldsProps) {
  return (
    <>
      <div className={`field${passErr ? ' has-error' : ''}`}>
        <label htmlFor={`${idPrefix}-password`}>{passwordLabel}</label>
        <input
          id={`${idPrefix}-password`}
          type="password"
          autoComplete="new-password"
          value={password}
          aria-invalid={Boolean(passErr)}
          onChange={(e) => onPasswordChange(e.target.value)}
          placeholder="At least 8 characters"
        />
        <FieldError error={passErr} />
      </div>

      <div className={`field${confErr ? ' has-error' : ''}`} style={{ marginTop: 10 }}>
        <label htmlFor={`${idPrefix}-confirm`}>{confirmLabel}</label>
        <input
          id={`${idPrefix}-confirm`}
          type="password"
          autoComplete="new-password"
          value={confirm}
          aria-invalid={Boolean(confErr)}
          onChange={(e) => onConfirmChange(e.target.value)}
          placeholder="Re-enter password"
        />
        <FieldError error={confErr} />
      </div>
    </>
  );
}

export default function ResetPassword() {
  const { isConfigured, loading, session, updatePassword } = useAuth();
  const location = useLocation();
  const nav = useNavigate();

  const [redirectToInvite] = useState(() => isInviteAuthLink(location.search, location.hash));
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [passErr, setPassErr] = useState<string | undefined>();
  const [confErr, setConfErr] = useState<string | undefined>();
  const [formErr, setFormErr] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  if (redirectToInvite) {
    return (
      <Navigate
        to={{ pathname: '/accept-invite', search: location.search, hash: location.hash }}
        replace
      />
    );
  }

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
            <PasswordConfirmFields
              idPrefix="rp"
              passwordLabel="New Password"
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
