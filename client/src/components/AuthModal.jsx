import React, { useEffect, useState } from 'react';
import { Chrome, KeyRound, Lock, Mail, ShieldCheck, User, X } from 'lucide-react';

export default function AuthModal({
  open,
  reasonMessage = '',
  onClose,
  onAuthenticated,
}) {
  const [view, setView] = useState('choice'); // 'choice' | 'login' | 'signup' | 'google'
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  // Login form state
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Create account form state
  const [signupName, setSignupName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');

  // Google sign-in form state
  const [googleEmail, setGoogleEmail] = useState('');
  const [googleName, setGoogleName] = useState('');

  useEffect(() => {
    if (open) {
      setView('choice');
      setError('');
      setInfo('');
    }
  }, [open]);

  if (!open) return null;

  const handleContinueAsGuest = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/auth/guest', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not start guest session');
      onAuthenticated(data.token, data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: loginIdentifier,
          password: loginPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Account does not match');
        return;
      }
      onAuthenticated(data.token, data.user);
    } catch (err) {
      setError(err.message || 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  const handleSignupSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setLoading(true);
    try {
      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: signupName,
          email: signupEmail,
          password: signupPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not create account');
        return;
      }
      // Return to Login page with the new email pre-filled
      setLoginIdentifier(data.email || signupEmail);
      setLoginPassword('');
      setInfo('Account created! Please log in with your email and password.');
      setView('login');
    } catch (err) {
      setError(err.message || 'Sign up failed');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/auth/google/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: googleEmail, name: googleName }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Google sign-in failed');
        return;
      }
      onAuthenticated(data.token, data.user);
    } catch (err) {
      setError(err.message || 'Google sign-in failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="lightbox-overlay" onClick={onClose}>
      <div className="auth-modal" onClick={(e) => e.stopPropagation()}>
        <div className="auth-modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShieldCheck size={18} color="#22d3ee" />
            <strong>
              {view === 'choice' && 'Sign in to Chat with Saide'}
              {view === 'login' && 'Login to ViewLike Human'}
              {view === 'signup' && 'Create an Account'}
              {view === 'google' && 'Continue With Google'}
            </strong>
          </div>
          <button type="button" className="pill-btn" onClick={onClose} aria-label="Close login modal">
            <X size={14} />
          </button>
        </div>

        {reasonMessage && (
          <div className="auth-notice warn">{reasonMessage}</div>
        )}
        {error && <div className="auth-notice error">{error}</div>}
        {info && <div className="auth-notice info">{info}</div>}

        {view === 'choice' && (
          <div className="auth-choice-stack">
            <p className="auth-subtext">
              Choose how you want to continue using ViewLike Human:
            </p>
            <button
              type="button"
              className="auth-primary-btn"
              onClick={() => {
                setError('');
                setInfo('');
                setView('login');
              }}
            >
              <Lock size={15} /> Login
            </button>

            <button
              type="button"
              className="auth-google-btn"
              onClick={() => {
                setError('');
                setInfo('');
                setView('google');
              }}
            >
              <Chrome size={15} /> Continue With Google
            </button>

            <button
              type="button"
              className="auth-guest-btn"
              disabled={loading}
              onClick={handleContinueAsGuest}
            >
              <User size={15} /> {loading ? 'Starting Guest...' : 'Continue as a Guest'}
            </button>
            <div className="auth-guest-note">
              Guest limit: max 2 research paper reviews and image downloads disabled.
            </div>
          </div>
        )}

        {view === 'login' && (
          <form className="auth-form" onSubmit={handleLoginSubmit}>
            <label className="auth-label">
              <span>Username or Email</span>
              <div className="auth-input-wrap">
                <User size={14} />
                <input
                  type="text"
                  required
                  value={loginIdentifier}
                  onChange={(e) => setLoginIdentifier(e.target.value)}
                  placeholder="Enter username or email"
                />
              </div>
            </label>

            <label className="auth-label">
              <span>Password</span>
              <div className="auth-input-wrap">
                <KeyRound size={14} />
                <input
                  type="password"
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="Enter password"
                />
              </div>
            </label>

            <button type="submit" className="auth-primary-btn" disabled={loading}>
              {loading ? 'Checking...' : 'Login'}
            </button>

            <div className="auth-footer-links">
              <button
                type="button"
                className="auth-link-btn"
                onClick={() => {
                  setError('');
                  setInfo('');
                  setView('signup');
                }}
              >
                Create an account
              </button>
              <button
                type="button"
                className="auth-link-btn muted"
                onClick={() => {
                  setError('');
                  setInfo('');
                  setView('choice');
                }}
              >
                Back
              </button>
            </div>
          </form>
        )}

        {view === 'signup' && (
          <form className="auth-form" onSubmit={handleSignupSubmit}>
            <label className="auth-label">
              <span>Full Name</span>
              <div className="auth-input-wrap">
                <User size={14} />
                <input
                  type="text"
                  required
                  value={signupName}
                  onChange={(e) => setSignupName(e.target.value)}
                  placeholder="Enter your name"
                />
              </div>
            </label>

            <label className="auth-label">
              <span>Email</span>
              <div className="auth-input-wrap">
                <Mail size={14} />
                <input
                  type="email"
                  required
                  value={signupEmail}
                  onChange={(e) => setSignupEmail(e.target.value)}
                  placeholder="Enter your email address"
                />
              </div>
            </label>

            <label className="auth-label">
              <span>Password</span>
              <div className="auth-input-wrap">
                <KeyRound size={14} />
                <input
                  type="password"
                  required
                  minLength={4}
                  value={signupPassword}
                  onChange={(e) => setSignupPassword(e.target.value)}
                  placeholder="Create password (min 4 characters)"
                />
              </div>
            </label>

            <button type="submit" className="auth-primary-btn" disabled={loading}>
              {loading ? 'Creating Account...' : 'Sign In'}
            </button>

            <div className="auth-footer-links">
              <button
                type="button"
                className="auth-link-btn"
                onClick={() => {
                  setError('');
                  setInfo('');
                  setView('login');
                }}
              >
                Already have an account? Login
              </button>
              <button
                type="button"
                className="auth-link-btn muted"
                onClick={() => {
                  setError('');
                  setInfo('');
                  setView('choice');
                }}
              >
                Back
              </button>
            </div>
          </form>
        )}

        {view === 'google' && (
          <form className="auth-form" onSubmit={handleGoogleSubmit}>
            <p className="auth-subtext">
              Verify your Google account to log in directly.
            </p>
            <label className="auth-label">
              <span>Google Email</span>
              <div className="auth-input-wrap">
                <Mail size={14} />
                <input
                  type="email"
                  required
                  value={googleEmail}
                  onChange={(e) => setGoogleEmail(e.target.value)}
                  placeholder="yourname@gmail.com"
                />
              </div>
            </label>
            <label className="auth-label">
              <span>Your Name (optional)</span>
              <div className="auth-input-wrap">
                <User size={14} />
                <input
                  type="text"
                  value={googleName}
                  onChange={(e) => setGoogleName(e.target.value)}
                  placeholder="Display name"
                />
              </div>
            </label>
            <button type="submit" className="auth-google-btn" disabled={loading}>
              <Chrome size={15} /> {loading ? 'Signing in...' : 'Verify & Login Directly'}
            </button>

            <div className="auth-footer-links">
              <button
                type="button"
                className="auth-link-btn muted"
                onClick={() => {
                  setError('');
                  setInfo('');
                  setView('choice');
                }}
              >
                Back to options
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
