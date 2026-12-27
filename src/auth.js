'use strict';

const crypto = require('node:crypto');
const { HttpError, nowIso, validatePasswordStrength } = require('./util');
const { hashPassword, verifyPassword } = require('./passwords');

const SESSION_COOKIE = 'djt_session';
const MAX_FAILED_ATTEMPTS = 10;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;

const loginFailures = new Map();

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!name) continue;
    try {
      out[name] = decodeURIComponent(value);
    } catch {
      out[name] = value;
    }
  }
  return out;
}

function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress || '';
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function isSecureRequest(req) {
  return req.secure || String(req.headers['x-forwarded-proto'] || '').split(',')[0] === 'https';
}

function setSessionCookie(req, res, token, maxAgeSeconds) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isSecureRequest(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req, res) {
  const parts = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (isSecureRequest(req)) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function getSessionHours(db) {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'session_hours'").get();
  const n = Number.parseInt(row?.value ?? '12', 10);
  return Number.isFinite(n) ? Math.min(72, Math.max(1, n)) : 12;
}

function createSession(db, userId, req) {
  const token = crypto.randomBytes(32).toString('base64url');
  const id = sha256(token);
  const now = new Date();
  const hours = getSessionHours(db);
  const expires = new Date(now.getTime() + hours * 3600 * 1000);
  db.prepare(
    `INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at, ip, user_agent)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, userId, now.toISOString(), expires.toISOString(), now.toISOString(), clientIp(req), String(req.headers['user-agent'] || '').slice(0, 300));
  return { token, expires, maxAgeSeconds: hours * 3600 };
}

function revokeSessionsForUser(db, userId, exceptSessionId = null) {
  if (exceptSessionId) {
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?').run(userId, exceptSessionId);
  } else {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  }
}

function pruneExpiredSessions(db) {
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(nowIso());
}

function loginFingerprint(req, username) {
  return `${clientIp(req)}|${String(username || '').toLowerCase()}`;
}

function assertNotRateLimited(req, username) {
  const key = loginFingerprint(req, username);
  const now = Date.now();
  const attempts = (loginFailures.get(key) || []).filter((t) => now - t < FAILURE_WINDOW_MS);
  if (attempts.length >= MAX_FAILED_ATTEMPTS) {
    throw new HttpError(429, 'Too many failed login attempts. Please wait 15 minutes or contact an administrator.');
  }
  loginFailures.set(key, attempts);
}

function recordLoginFailure(req, username) {
  const key = loginFingerprint(req, username);
  const now = Date.now();
  const attempts = (loginFailures.get(key) || []).filter((t) => now - t < FAILURE_WINDOW_MS);
  attempts.push(now);
  loginFailures.set(key, attempts);
  if (loginFailures.size > 5000) {
    for (const [k, v] of loginFailures) {
      if (!v.length || now - v[v.length - 1] > FAILURE_WINDOW_MS) loginFailures.delete(k);
    }
  }
}

function clearLoginFailures(req, username) {
  loginFailures.delete(loginFingerprint(req, username));
}

function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    full_name: row.full_name,
    username: row.username,
    email: row.email,
    role: row.role,
    status: row.status,
    must_change_password: Boolean(row.must_change_password),
    created_at: row.created_at,
    last_login_at: row.last_login_at,
  };
}

function authenticate(db) {
  return (req, res, next) => {
    try {
      const cookies = parseCookies(req.headers.cookie);
      const token = cookies[SESSION_COOKIE];
      if (!token) return next();
      const sessionId = sha256(token);
      const row = db
        .prepare(
          `SELECT s.id AS session_id, s.expires_at, s.last_seen_at, u.*
           FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.id = ?`
        )
        .get(sessionId);
      if (!row) return next();
      const now = new Date();
      if (new Date(row.expires_at) <= now || row.status !== 'active') {
        db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
        return next();
      }
      if (now.getTime() - new Date(row.last_seen_at).getTime() > 5 * 60 * 1000) {
        const expires = new Date(now.getTime() + getSessionHours(db) * 3600 * 1000);
        db.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?').run(now.toISOString(), expires.toISOString(), sessionId);
      }
      req.user = publicUser(row);
      req.sessionId = sessionId;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

function requireAuth(req, res, next) {
  if (!req.user) return next(new HttpError(401, 'Authentication required'));
  return next();
}

function requirePasswordReady(req, res, next) {
  if (!req.user) return next(new HttpError(401, 'Authentication required'));
  if (req.user.must_change_password && req.path !== '/api/auth/change-password' && req.path !== '/api/auth/logout') {
    return next(new HttpError(403, 'You must change your temporary password before continuing'));
  }
  return next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return next(new HttpError(401, 'Authentication required'));
    if (!roles.includes(req.user.role)) return next(new HttpError(403, 'You do not have permission to perform this action'));
    return next();
  };
}

function audit(db, req, action, entityType = null, entityId = null, details = null, userIdOverride = undefined) {
  db.prepare(
    `INSERT INTO activity_log (user_id, action, entity_type, entity_id, details, ip, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    userIdOverride !== undefined ? userIdOverride : (req.user?.id ?? null),
    action,
    entityType,
    entityId,
    details ? JSON.stringify(details) : null,
    clientIp(req),
    nowIso()
  );
}

function attemptLogin(db, req, res, username, password) {
  assertNotRateLimited(req, username);
  const row = db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE').get(String(username || '').trim());
  const ok = row && verifyPassword(String(password || ''), row.password_hash);
  if (!ok) {
    recordLoginFailure(req, username);
    audit(db, req, 'login_failed', 'user', row?.id ?? null, { username, ip: clientIp(req) }, null);
    throw new HttpError(401, 'Invalid username or password');
  }
  if (row.status !== 'active') {
    audit(db, req, 'login_blocked_inactive', 'user', row.id, { username }, null);
    throw new HttpError(403, 'This account is deactivated. Please contact an administrator.');
  }
  clearLoginFailures(req, username);
  const now = nowIso();
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now, row.id);
  const session = createSession(db, row.id, req);
  setSessionCookie(req, res, session.token, session.maxAgeSeconds);
  audit(db, req, 'login', 'user', row.id, { username: row.username }, row.id);
  return publicUser({ ...row, last_login_at: now });
}

function changeOwnPassword(db, req, res, currentPassword, newPassword) {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!row) throw new HttpError(401, 'Authentication required');
  if (!verifyPassword(String(currentPassword || ''), row.password_hash)) {
    throw new HttpError(400, 'Current password is incorrect');
  }
  validatePasswordStrength(newPassword);
  if (currentPassword === newPassword) throw new HttpError(400, 'New password must be different from the current password');
  const now = nowIso();
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0, password_updated_at = ? WHERE id = ?').run(
    hashPassword(newPassword),
    now,
    row.id
  );
  revokeSessionsForUser(db, row.id);
  const session = createSession(db, row.id, req);
  setSessionCookie(req, res, session.token, session.maxAgeSeconds);
  audit(db, req, 'password_changed', 'user', row.id, null);
  return publicUser({ ...row, must_change_password: 0 });
}

module.exports = {
  SESSION_COOKIE,
  authenticate,
  requireAuth,
  requirePasswordReady,
  requireRole,
  attemptLogin,
  changeOwnPassword,
  createSession,
  revokeSessionsForUser,
  pruneExpiredSessions,
  clearSessionCookie,
  publicUser,
  audit,
  clientIp,
  getSessionHours,
};