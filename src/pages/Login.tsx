import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import { FieldError } from '../components/FieldError';
import { safeRedirectPath } from '../lib/auth';
import { normalizeEmail, validateEmail, validateText } from '../lib/validation';

export default function Login() {
  const { isConfigured, loading, session, profile, sessionExpired, clearSessionExpired, signIn } = useAuth();
  const nav = useNavigate();
  const location = useLocation();
  const fromRaw = (location.state as { from?: string } | null)?.from;
  const target = safeRedirectPath(fromRaw, '/dashboard');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [emailErr, setEmailErr] = useState<string | undefined>();
  const [passErr, setPassErr] = useState<string | undefined>();
  const [formErr, setFormErr] = useState('');
  const [busy, setBusy] = useState(false);

  if (!loading && session && profile) {
    return <Navigate to={target} replace />;
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormErr('');
    clearSessionExpired();
    const eRes = validateEmail(email, { required: true });
    const pRes = validateText(password, 'Password', { required: true, maxLength: 128 });
    setEmailErr(eRes.error);
    setPassErr(pRes.error);
    if (!eRes.ok || !pRes.ok) return;

    setBusy(true);
    try {
      const res = await signIn(eRes.value, password);
      if (!res.ok) {
        setFormErr(res.error);
        return;
      }
      nav(target, { replace: true });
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
            <small>Invite-only workspace sign in</small>
          </div>
        </div>

        <h1>Sign in</h1>
        <p className="muted small" style={{ marginTop: 4, marginBottom: 16 }}>
          Use the email and password provided by your administrator.
        </p>

        {!isConfigured && (
          <div className="auth-alert warn">
            Supabase is not configured. Set <code>VITE_SUPABASE_URL</code> and{' '}
            <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> in <code>.env.local</code> (or Vercel Environment Variables).
          </div>
        )}

        {sessionExpired && (
          <div className="auth-alert warn" role="alert">
            Your session has expired. Please sign in again to continue.
          </div>
        )}

        {formErr && (
          <div className="auth-alert err" role="alert">
            {formErr}
          </div>
        )}

        <form onSubmit={onSubmit} noValidate>
          <div className={`field${emailErr ? ' has-error' : ''}`}>
            <label htmlFor="login-email">Email</label>
            <input
              id="login-email"
              type="email"
              autoComplete="email"
              value={email}
              aria-invalid={Boolean(emailErr)}
              onChange={(e) => {
                setEmail(e.target.value);
                setEmailErr(undefined);
              }}
              onBlur={() => {
                if (email.trim()) setEmail(normalizeEmail(email));
              }}
              placeholder="you@company.com"
            />
            <FieldError error={emailErr} />
          </div>

          <div className={`field${passErr ? ' has-error' : ''}`} style={{ marginTop: 10 }}>
            <label htmlFor="login-password">Password</label>
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              value={password}
              aria-invalid={Boolean(passErr)}
              onChange={(e) => {
                setPassword(e.target.value);
                setPassErr(undefined);
              }}
              placeholder="Enter password"
            />
            <FieldError error={passErr} />
          </div>

          <button type="submit" className="btn primary" style={{ width: '100%', marginTop: 16 }} disabled={busy || !isConfigured}>
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>

        <div className="auth-links">
          <Link to="/forgot-password">Forgot password?</Link>
          <span className="muted small">Need access? Contact your admin.</span>
        </div>
      </div>
    </div>
  );
}
