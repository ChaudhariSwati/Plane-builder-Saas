import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import { FieldError } from '../components/FieldError';
import { normalizeEmail, validateEmail } from '../lib/validation';

export default function ForgotPassword() {
  const { isConfigured, requestPasswordReset } = useAuth();
  const [email, setEmail] = useState('');
  const [emailErr, setEmailErr] = useState<string | undefined>();
  const [formErr, setFormErr] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setFormErr('');
    const eRes = validateEmail(email, { required: true });
    setEmailErr(eRes.error);
    if (!eRes.ok) return;

    setBusy(true);
    try {
      const res = await requestPasswordReset(eRes.value);
      if (!res.ok) {
        setFormErr(res.error);
        return;
      }
      setSent(true);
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
            <small>Password recovery</small>
          </div>
        </div>

        <h1>Forgot password</h1>
        <p className="muted small" style={{ marginTop: 4, marginBottom: 16 }}>
          Enter your work email and we&apos;ll send a link to reset your password.
        </p>

        {!isConfigured && (
          <div className="auth-alert warn">
            Supabase is not configured yet. Set your environment variables first.
          </div>
        )}

        {formErr && (
          <div className="auth-alert err" role="alert">
            {formErr}
          </div>
        )}

        {sent ? (
          <div className="auth-alert ok" role="status">
            If an account exists for <strong>{email}</strong>, a password reset link has been sent. Check your inbox.
          </div>
        ) : (
          <form onSubmit={onSubmit} noValidate>
            <div className={`field${emailErr ? ' has-error' : ''}`}>
              <label htmlFor="fp-email">Email</label>
              <input
                id="fp-email"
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

            <button type="submit" className="btn primary" style={{ width: '100%', marginTop: 16 }} disabled={busy || !isConfigured}>
              {busy ? 'Sending…' : 'Send reset link'}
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
