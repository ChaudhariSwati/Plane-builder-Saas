import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import { FieldError } from '../components/FieldError';
import { safeRedirectPath } from '../lib/auth';
import { normalizeEmail, validateEmail, validateText } from '../lib/validation';

function SingleLineDiagram() {
  const feeders = [64, 154, 244, 334];
  return (
    <svg
      className="login-sld-svg"
      viewBox="0 0 398 188"
      fill="none"
      aria-hidden="true"
    >
      {/* Incoming feeder & main breaker */}
      <line x1="199" y1="8" x2="199" y2="30" stroke="#7b93b8" strokeWidth="3.2" strokeLinecap="round" />
      <line x1="184" y1="36" x2="199" y2="66" stroke="#7b93b8" strokeWidth="3.2" strokeLinecap="round" />
      <line x1="199" y1="66" x2="199" y2="86" stroke="#7b93b8" strokeWidth="3.2" strokeLinecap="round" />

      {/* Horizontal copper busbar */}
      <rect x="16" y="84" width="366" height="8" rx="1.5" fill="#d97f45" />

      {/* Four outgoing feeders & load boxes */}
      {feeders.map((cx) => (
        <g key={cx}>
          <line x1={cx} y1="92" x2={cx} y2="112" stroke="#7b93b8" strokeWidth="3" strokeLinecap="round" />
          <line x1={cx - 12} y1="116" x2={cx} y2="146" stroke="#7b93b8" strokeWidth="3" strokeLinecap="round" />
          <line x1={cx} y1="146" x2={cx} y2="160" stroke="#7b93b8" strokeWidth="3" strokeLinecap="round" />
          <rect
            x={cx - 28}
            y="160"
            width="56"
            height="22"
            rx="4"
            stroke="#7b93b8"
            strokeWidth="2.8"
          />
        </g>
      ))}
    </svg>
  );
}

export default function Login() {
  const { isConfigured, loading, session, profile, sessionExpired, clearSessionExpired, signIn } = useAuth();
  const nav = useNavigate();
  const location = useLocation();
  const fromRaw = (location.state as { from?: string } | null)?.from;
  const target = safeRedirectPath(fromRaw, '/dashboard');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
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
    <div className="login-split-shell">
      <div className="login-split-card">
        {/* Left navy electrical brand panel */}
        <aside className="login-visual-panel" aria-hidden="true">
          <div className="login-brand-row">
            <span className="login-brand-mark">P</span>
            <strong>Panel Builder</strong>
          </div>

          <div className="login-visual-copy">
            <h2>From quotation to dispatch, in one place.</h2>
            <p>Quotes, orders, stock and payments for electrical panel makers.</p>
          </div>

          <div className="login-sld-wrap">
            <SingleLineDiagram />
          </div>
        </aside>

        {/* Right sign-in form panel */}
        <main className="login-form-panel">
          <div className="login-form-inner">
            <h1>Sign in</h1>
            <p className="login-subtitle">Use your company account to continue.</p>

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
              <div className={`field login-field${emailErr ? ' has-error' : ''}`}>
                <label htmlFor="login-email">Your email</label>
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

              <div className={`field login-field${passErr ? ' has-error' : ''}`}>
                <label htmlFor="login-password">Password</label>
                <div className="login-pass-wrap">
                  <input
                    id="login-password"
                    type={showPass ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    aria-invalid={Boolean(passErr)}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setPassErr(undefined);
                    }}
                    placeholder="Enter password"
                  />
                  <button
                    type="button"
                    className="login-pass-toggle"
                    aria-label={showPass ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPass((v) => !v)}
                  >
                    {showPass ? 'Hide' : 'Show'}
                  </button>
                </div>
                <FieldError error={passErr} />
              </div>

              <button
                type="submit"
                className="login-submit-btn"
                disabled={busy || !isConfigured}
              >
                {busy ? 'Signing in…' : 'Sign in'}
              </button>
            </form>

            <div className="login-footer-links">
              <Link to="/forgot-password">Forgot password?</Link>
              <span className="muted">Need access? Contact your admin.</span>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
