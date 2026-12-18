import React, { useState } from 'react';
import { ArrowLeft, Calendar, Eye, EyeOff, Lock, LogIn, Mail, User, UserPlus, Users } from 'lucide-react';

const ALLOWED_EMAIL_RE = /^[^\s@]+@(gmail\.com|yahoo\.com)$/i;

export default function RegisterPage({ onRegistered, onGoLogin, onBackHome }) {
  const [name, setName] = useState('');
  const [gender, setGender] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [showConfirmPass, setShowConfirmPass] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleRegisterSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();

    if (!cleanName) {
      setError('Full name is required');
      return;
    }
    if (!gender) {
      setError('Please select a gender');
      return;
    }
    if (!dateOfBirth) {
      setError('Date of birth is required');
      return;
    }
    if (!ALLOWED_EMAIL_RE.test(cleanEmail)) {
      setError('Email must be a valid @gmail.com or @yahoo.com address');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters long');
      return;
    }
    if (password !== confirmPassword) {
      setError('Password and confirm password do not match');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: cleanName,
          gender,
          dateOfBirth,
          email: cleanEmail,
          password,
          confirmPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setError(data.error || 'Could not create account');
        return;
      }
      onRegistered?.(data.email || cleanEmail);
    } catch {
      setError('Network error while creating account');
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
        <button type="button" className="pill-btn" onClick={onGoLogin}>
          <LogIn size={14} /> Sign In
        </button>
      </div>

      <main className="auth-page-main">
        <section className="auth-page-card">
          <div className="auth-page-header">
            <span className="auth-badge">REGISTRATION</span>
            <h1>Create Your Account</h1>
            <p className="auth-sub">
              Register with a valid @gmail.com or @yahoo.com email address. After creating your account, sign in on the Login page.
            </p>
          </div>

          {error && <div className="auth-error">{error}</div>}

          <form onSubmit={handleRegisterSubmit} className="auth-form">
            <label className="auth-label">
              Full Name
              <div className="auth-input-wrap">
                <User size={15} />
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Full name"
                  autoComplete="name"
                  required
                  autoFocus
                />
              </div>
            </label>

            <label className="auth-label">
              Gender
              <div className="auth-input-wrap">
                <Users size={15} />
                <select
                  value={gender}
                  onChange={(e) => setGender(e.target.value)}
                  required
                >
                  <option value="" disabled>
                    Select gender
                  </option>
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Other">Other</option>
                  <option value="Prefer not to say">Prefer not to say</option>
                </select>
              </div>
            </label>

            <label className="auth-label">
              Date of Birth
              <div className="auth-input-wrap">
                <Calendar size={15} />
                <input
                  type="date"
                  value={dateOfBirth}
                  onChange={(e) => setDateOfBirth(e.target.value)}
                  placeholder="YYYY-MM-DD"
                  max={new Date().toISOString().split('T')[0]}
                  required
                />
              </div>
            </label>

            <label className="auth-label">
              Email (@gmail.com or @yahoo.com)
              <div className="auth-input-wrap">
                <Mail size={15} />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="yourname@gmail.com or yourname@yahoo.com"
                  autoComplete="email"
                  required
                />
              </div>
            </label>

            <label className="auth-label">
              Password (minimum 6 characters)
              <div className="auth-input-wrap">
                <Lock size={15} />
                <input
                  type={showPass ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password (min 6 characters)"
                  minLength={6}
                  autoComplete="new-password"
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

            <label className="auth-label">
              Confirm Password
              <div className="auth-input-wrap">
                <Lock size={15} />
                <input
                  type={showConfirmPass ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Confirm password"
                  minLength={6}
                  autoComplete="new-password"
                  required
                />
                <button
                  type="button"
                  className="icon-toggle-btn"
                  onClick={() => setShowConfirmPass((v) => !v)}
                  aria-label={showConfirmPass ? 'Hide confirm password' : 'Show confirm password'}
                >
                  {showConfirmPass ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </label>

            <button type="submit" className="auth-primary-btn" disabled={busy}>
              <UserPlus size={16} />
              {busy ? 'Creating Account...' : 'Create Account'}
            </button>
          </form>

          <div className="auth-switch-row">
            Already have an account?{' '}
            <button type="button" className="link-btn" onClick={onGoLogin}>
              Sign in here
            </button>
          </div>
        </section>
      </main>
    </div>
  );
}
