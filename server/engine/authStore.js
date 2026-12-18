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

  buildSessionUser(user) {
    return {
      id: user.id,
      name: user.name,
      originalName: user.originalName || user.name || '',
      previousNames: Array.isArray(user.previousNames) ? user.previousNames : [],
      username: user.username || '',
      email: user.email || '',
      dateOfBirth: user.dateOfBirth || null,
      originalDateOfBirth: user.originalDateOfBirth || user.dateOfBirth || null,
      previousDateOfBirths: Array.isArray(user.previousDateOfBirths)
        ? user.previousDateOfBirths
        : [],
      gender: user.gender || '',
      originalGender: user.originalGender || user.gender || '',
      previousGenders: Array.isArray(user.previousGenders) ? user.previousGenders : [],
      personalFacts: Array.isArray(user.personalFacts) ? user.personalFacts : [],
      behaviorProfile: user.behaviorProfile || null,
      role: user.role || 'user',
      provider: user.provider || 'local',
    };
  }

  issueSession(user) {
    const token = crypto.randomBytes(24).toString('hex');
    const sessionUser = this.buildSessionUser(user);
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
      return this.buildSessionUser(user);
    }
    return session;
  }

  updateUserProfile(userId, patch = {}) {
    if (!userId) return null;
    const user = this.users.find((u) => u.id === userId);
    if (!user) return null;

    let changed = false;

    if (!user.originalName && user.name) user.originalName = user.name;
    if (!Array.isArray(user.previousNames)) user.previousNames = [];
    if (!user.originalDateOfBirth && user.dateOfBirth) {
      user.originalDateOfBirth = user.dateOfBirth;
    }
    if (!Array.isArray(user.previousDateOfBirths)) user.previousDateOfBirths = [];
    if (!user.originalGender && user.gender) user.originalGender = user.gender;
    if (!Array.isArray(user.previousGenders)) user.previousGenders = [];
    if (!Array.isArray(user.personalFacts)) user.personalFacts = [];

    // Update active Name while preserving originalName & previousNames history
    if (patch.name) {
      const nextName = String(patch.name).trim();
      if (nextName && nextName.toLowerCase() !== String(user.name || '').toLowerCase()) {
        if (user.name && user.previousNames[user.previousNames.length - 1] !== user.name) {
          user.previousNames.push(user.name);
        }
        user.name = nextName;
        changed = true;
      } else if (nextName && nextName !== user.name) {
        user.name = nextName;
        changed = true;
      }
    }

    // Update active Date of Birth while preserving originalDateOfBirth & previousDateOfBirths
    if (patch.dateOfBirth && /^\d{4}-\d{2}-\d{2}$/.test(String(patch.dateOfBirth).trim())) {
      const nextDob = String(patch.dateOfBirth).trim();
      if (nextDob !== user.dateOfBirth) {
        if (
          user.dateOfBirth &&
          user.previousDateOfBirths[user.previousDateOfBirths.length - 1] !== user.dateOfBirth
        ) {
          user.previousDateOfBirths.push(user.dateOfBirth);
        }
        user.dateOfBirth = nextDob;
        changed = true;
      }
    }

    // Update active Gender while preserving originalGender & previousGenders
    if (patch.gender) {
      const nextGender = normalizeGender(patch.gender);
      if (nextGender && nextGender !== user.gender) {
        if (user.gender && user.previousGenders[user.previousGenders.length - 1] !== user.gender) {
          user.previousGenders.push(user.gender);
        }
        user.gender = nextGender;
        changed = true;
      }
    }

    // Store personal facts user shares about themselves
    if (Array.isArray(patch.facts) && patch.facts.length > 0) {
      for (const f of patch.facts) {
        if (!f?.value) continue;
        const key = String(f.key || 'personal_note').trim().toLowerCase();
        const label = String(f.label || 'Info').trim();
        const val = String(f.value).trim();
        const existingIdx = user.personalFacts.findIndex(
          (item) => item.key === key && key !== 'preference' && key !== 'personal_note'
        );
        const record = { key, label, value: val, updatedAt: new Date().toISOString() };
        if (existingIdx >= 0) {
          user.personalFacts[existingIdx] = record;
        } else {
          const dup = user.personalFacts.some(
            (item) => item.key === key && item.value.toLowerCase() === val.toLowerCase()
          );
          if (!dup) user.personalFacts.unshift(record);
        }
        changed = true;
      }
      if (user.personalFacts.length > 40) {
        user.personalFacts = user.personalFacts.slice(0, 40);
      }
    }

    if (patch.behaviorProfile && typeof patch.behaviorProfile === 'object') {
      user.behaviorProfile = patch.behaviorProfile;
      changed = true;
    }

    const updatedSessionUser = this.buildSessionUser(user);
    if (changed) {
      this.saveUsers();
      for (const [tok, sess] of this.sessions.entries()) {
        if (sess && sess.id === user.id) {
          this.sessions.set(tok, updatedSessionUser);
        }
      }
      this.saveSessions();
    }
    return updatedSessionUser;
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
      originalName: cleanName,
      previousNames: [],
      gender: cleanGender,
      originalGender: cleanGender,
      previousGenders: [],
      dateOfBirth: cleanDob,
      originalDateOfBirth: cleanDob,
      previousDateOfBirths: [],
      personalFacts: [],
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
