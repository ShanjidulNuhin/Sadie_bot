import React, { useState } from 'react';
import { ArrowLeft, Eye, EyeOff, Lock, LogIn, Mail, UserCheck, UserPlus } from 'lucide-react';

export default function LoginPage({
  initialIdentifier = '',
  reasonMessage = '',
  successNotice = '',
  onAuthenticated,
  onGoRegister,
  onBackHome,
}) {
  const [identifier, setIdentifier] = useState(initialIdentifier || '');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setError(data.error || 'Invalid mail or password');
        return;
      }
      onAuthenticated?.(data.token, data.user);
    } catch {
      setError('Invalid mail or password');
    } finally {
      setBusy(false);
    }
  };

  const handleGuest = async () => {
    setError('');
    setBusy(true);
    try {
      const res = await fetch('/api/auth/guest', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setError(data.error || 'Unable to start guest session');
        return;
      }
      onAuthenticated?.(data.token, data.user);
    } catch {
      setError('Network error starting guest session');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page-shell">
      <div className="auth-page-topbar">
        <button type="button" className="pill-btn" onClick={onBackHome}>
          <ArrowLeft size={14} /> Back to Software
        </button>
        <div className="brand-inline">
          <span className="dot" />
          <span>ViewLike Human</span>
        </div>
        <button type="button" className="pill-btn active" onClick={onGoRegister}>
          <UserPlus size={14} /> Create Account
        </button>
      </div>

      <main className="auth-page-main">
        <section className="auth-page-card">
          <div className="auth-page-header">
            <span className="auth-badge">SIGN IN</span>
            <h1>Sign In to ViewLike Human</h1>
            <p className="auth-sub">
              Enter your email or username and password to access your workspace, memory, and research tools.
            </p>
          </div>

          {reasonMessage && <div className="auth-notice">{reasonMessage}</div>}
          {successNotice && <div className="auth-success-banner">{successNotice}</div>}
          {error && <div className="auth-error">{error}</div>}

          <form onSubmit={handleLoginSubmit} className="auth-form">
            <label className="auth-label">
              Email or Username
              <div className="auth-input-wrap">
                <Mail size={15} />
                <input
                  type="text"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="Email or username"
                  autoComplete="username"
                  required
                  autoFocus
                />
              </div>
            </label>

            <label className="auth-label">
              Password
              <div className="auth-input-wrap">
                <Lock size={15} />
                <input
                  type={showPass ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password"
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  className="icon-toggle-btn"
                  onClick={() => setShowPass((v) => !v)}
                  aria-label={showPass ? 'Hide password' : 'Show password'}
                >
                  {showPass ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </label>

            <button type="submit" className="auth-primary-btn" disabled={busy}>
              <LogIn size={16} />
              {busy ? 'Signing in...' : 'Sign In'}
            </button>
          </form>

          <div className="auth-page-divider">
            <span>New here?</span>
          </div>

          <div className="auth-page-footer-actions">
            <button
              type="button"
              className="auth-secondary-btn"
              onClick={onGoRegister}
              disabled={busy}
            >
              <UserPlus size={15} />
              Create an Account
            </button>

            <button
              type="button"
              className="auth-ghost-btn"
              onClick={handleGuest}
              disabled={busy}
            >
              <UserCheck size={15} />
              Continue as a Guest (max 2 papers, no image downloads)
            </button>
          </div>
        </section>
      </main>
    </div>
  );
}
