import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  const [salt, expectedHex] = String(storedHash || '').split(':');
  if (!salt || !expectedHex) return false;
  const derivedBuf = crypto.scryptSync(String(password), salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (derivedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derivedBuf, expectedBuf);
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function normalizeGender(gender) {
  const raw = String(gender || '').trim().toLowerCase();
  if (!raw) return '';
  if (raw === 'male' || raw === 'm') return 'Male';
  if (raw === 'female' || raw === 'f') return 'Female';
  if (raw === 'other') return 'Other';
  if (raw === 'prefer not to say' || raw === 'prefer_not_to_say') return 'Prefer not to say';
  return '';
}

function isAllowedSignupEmail(email) {
  return /^[^\s@]+@(gmail\.com|yahoo\.com)$/i.test(normalizeEmail(email));
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalizeEmail(email));
}

function deriveUsername(name, email, existingUsers = []) {
  const baseRaw =
    String(name || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_.-]+/g, '') ||
    normalizeEmail(email).split('@')[0].replace(/[^a-z0-9_.-]+/g, '') ||
    'user';
  let candidate = baseRaw;
  let suffix = 1;
  const taken = new Set(existingUsers.map((u) => String(u.username || '').toLowerCase()));
  while (taken.has(candidate)) {
    candidate = `${baseRaw}${suffix}`;
    suffix += 1;
  }
  return candidate;
}

export class AuthStore {
  constructor({ usersFilePath = null, sessionsFilePath = null } = {}) {
    this.usersFilePath = usersFilePath;
    this.sessionsFilePath = sessionsFilePath;

    this.users = [];
    this.sessions = new Map();

    if (this.usersFilePath) this.loadUsers();
    if (this.sessionsFilePath) this.loadSessions();
  }

  loadUsers() {
    try {
      if (fs.existsSync(this.usersFilePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.usersFilePath, 'utf8'));
        if (Array.isArray(parsed)) this.users = parsed;
      }
    } catch {
      this.users = [];
    }
  }

  saveUsers() {
    if (!this.usersFilePath) return;
    try {
      fs.mkdirSync(path.dirname(this.usersFilePath), { recursive: true });
      fs.writeFileSync(this.usersFilePath, JSON.stringify(this.users, null, 2), 'utf8');
    } catch {
      // Non-fatal persistence error
    }
  }

  loadSessions() {
    try {
      if (fs.existsSync(this.sessionsFilePath)) {
        const raw = JSON.parse(fs.readFileSync(this.sessionsFilePath, 'utf8'));
        if (raw && typeof raw === 'object') {
          for (const [tok, val] of Object.entries(raw)) {
            if (val && typeof val === 'object') this.sessions.set(tok, val);
          }
        }
      }
    } catch {
      // Start with empty sessions map
    }
  }

  saveSessions() {
    if (!this.sessionsFilePath) return;
    try {
      fs.mkdirSync(path.dirname(this.sessionsFilePath), { recursive: true });
      fs.writeFileSync(
        this.sessionsFilePath,
        JSON.stringify(Object.fromEntries(this.sessions.entries()), null, 2),
        'utf8'
      );
    } catch {
      // Non-fatal persistence error
    }
  }

  issueSession(user) {
    const token = crypto.randomBytes(24).toString('hex');
    const sessionUser = {
      id: user.id,
      name: user.name,
      username: user.username || '',
      email: user.email || '',
      dateOfBirth: user.dateOfBirth || null,
      gender: user.gender || '',
      role: user.role || 'user',
      provider: user.provider || 'local',
    };
    this.sessions.set(token, sessionUser);
    this.saveSessions();
    return { token, user: sessionUser };
  }

  getSession(token) {
    if (!token) return null;
    const session = this.sessions.get(String(token)) || null;
    if (!session) return null;
    if (session.role === 'user' && session.provider === 'local') {
      const user = this.users.find((u) => u.id === session.id);
      if (!user) return null;
      return {
        ...session,
        name: user.name,
        username: user.username || '',
        email: user.email || '',
        dateOfBirth: user.dateOfBirth || null,
        gender: user.gender || '',
      };
    }
    return session;
  }

  logout(token) {
    if (!token) return false;
    const removed = this.sessions.delete(String(token));
    if (removed) this.saveSessions();
    return removed;
  }

  deleteAccount(token) {
    const session = this.getSession(token);
    if (!session) {
      return { ok: false, error: 'Not signed in' };
    }
    const targetId = session.id;
    const beforeLen = this.users.length;
    this.users = this.users.filter((u) => u.id !== targetId);
    if (this.users.length !== beforeLen) {
      this.saveUsers();
    }
    for (const [tok, sess] of Array.from(this.sessions.entries())) {
      if (tok === String(token) || (sess && sess.id === targetId)) {
        this.sessions.delete(tok);
      }
    }
    this.saveSessions();
    return { ok: true, deletedUserId: targetId };
  }

  signup({ name, gender, dateOfBirth, email, password, confirmPassword }) {
    const cleanName = String(name || '').trim();
    const cleanGender = normalizeGender(gender);
    const cleanDob = String(dateOfBirth || '').trim();
    const cleanEmail = normalizeEmail(email);
    const rawPassword = String(password || '');

    if (!cleanName) return { ok: false, error: 'Full name is required' };
    if (!cleanGender) return { ok: false, error: 'Please select a gender' };
    if (!cleanDob || !/^\d{4}-\d{2}-\d{2}$/.test(cleanDob)) {
      return { ok: false, error: 'Valid date of birth is required' };
    }
    if (!isAllowedSignupEmail(cleanEmail)) {
      return { ok: false, error: 'Email must be a valid @gmail.com or @yahoo.com address' };
    }
    if (rawPassword.length < 6) {
      return { ok: false, error: 'Password must be at least 6 characters long' };
    }
    if (confirmPassword !== undefined && rawPassword !== String(confirmPassword)) {
      return { ok: false, error: 'Password and confirm password do not match' };
    }

    const existing = this.users.find((u) => u.email === cleanEmail && u.provider === 'local');
    if (existing) {
      return { ok: false, error: 'An account with this email already exists. Please sign in.' };
    }

    const username = deriveUsername(cleanName, cleanEmail, this.users);
    const newUser = {
      id: `usr_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      name: cleanName,
      gender: cleanGender,
      dateOfBirth: cleanDob,
      username,
      email: cleanEmail,
      passwordHash: hashPassword(rawPassword),
      role: 'user',
      provider: 'local',
      createdAt: new Date().toISOString(),
    };
    this.users.push(newUser);
    this.saveUsers();

    // Return to Sign In page so user logs in with their created email and password
    return {
      ok: true,
      email: newUser.email,
      username: newUser.username,
      gender: newUser.gender,
      dateOfBirth: newUser.dateOfBirth,
    };
  }

  loginWithPassword({ identifier, password }) {
    const cleanIdent = String(identifier || '').trim().toLowerCase();
    const rawPassword = String(password || '');
    if (!cleanIdent || !rawPassword) {
      return { ok: false, error: 'Invalid mail or password' };
    }

    const found = this.users.find(
      (u) =>
        (u.email === cleanIdent || String(u.username || '').toLowerCase() === cleanIdent) &&
        u.passwordHash
    );
    if (!found || !verifyPassword(rawPassword, found.passwordHash)) {
      return { ok: false, error: 'Invalid mail or password' };
    }

    const session = this.issueSession(found);
    return { ok: true, ...session };
  }

  async verifyGoogleAccount({ email, name = '', idToken = '' }) {
    if (idToken) {
      try {
        const resp = await fetch(
          `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(String(idToken))}`
        );
        if (!resp.ok) {
          return { ok: false, error: 'Invalid Google verification token' };
        }
        const info = await resp.json();
        const clientId = process.env.GOOGLE_CLIENT_ID || '';
        if (clientId && info.aud !== clientId) {
          return { ok: false, error: 'Google token audience mismatch' };
        }
        if (info.email_verified !== 'true' && info.email_verified !== true) {
          return { ok: false, error: 'Google account email is not verified' };
        }
        const verifiedEmail = normalizeEmail(info.email);
        const displayName = String(info.name || verifiedEmail.split('@')[0]).trim();
        return this.completeGoogleLogin(verifiedEmail, displayName);
      } catch {
        return { ok: false, error: 'Could not verify Google token right now' };
      }
    }

    const cleanEmail = normalizeEmail(email);
    if (!isValidEmail(cleanEmail)) {
      return { ok: false, error: 'Please enter a valid Google email address' };
    }
    const cleanName = String(name || cleanEmail.split('@')[0]).trim();
    return this.completeGoogleLogin(cleanEmail, cleanName);
  }

  completeGoogleLogin(email, name) {
    let user = this.users.find((u) => u.email === email);
    if (!user) {
      user = {
        id: `gusr_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
        name: name || email.split('@')[0],
        username: deriveUsername(name, email, this.users),
        email,
        role: 'user',
        provider: 'google',
        createdAt: new Date().toISOString(),
      };
      this.users.push(user);
      this.saveUsers();
    }
    const session = this.issueSession(user);
    return { ok: true, ...session };
  }

  loginAsGuest() {
    const guestUser = {
      id: `guest_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
      name: 'Guest',
      username: 'guest',
      email: '',
      role: 'guest',
      provider: 'guest',
    };
    const session = this.issueSession(guestUser);
    return { ok: true, ...session };
  }
}
