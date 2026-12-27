'use strict';

const express = require('express');
const {
  attemptLogin,
  changeOwnPassword,
  clearSessionCookie,
  requireAuth,
  audit,
  publicUser,
  actorUserId,
  revokeVirtualToken,
} = require('../auth');
const { hashPassword } = require('../passwords');
const {
  asyncHandler,
  HttpError,
  nowIso,
  requireString,
  validateUsername,
  validateEmail,
  validatePasswordStrength,
} = require('../util');
const { getSettings } = require('../db');

function authRoutes(db) {
  const router = express.Router();

  router.post(
    '/login',
    asyncHandler(async (req, res) => {
      const username = requireString(req.body?.username, 'Username', { max: 64 });
      const password = requireString(req.body?.password, 'Password', { max: 128, trim: false });
      const user = attemptLogin(db, req, res, username, password);
      res.json({ user });
    })
  );

  router.get('/me', (req, res) => {
    if (!req.user) return res.json({ user: null, settings: getSettings(db) });
    if (req.user.is_virtual) return res.json({ user: req.user, settings: getSettings(db) });
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (!row || row.status !== 'active') {
      clearSessionCookie(req, res);
      return res.json({ user: null, settings: getSettings(db) });
    }
    return res.json({ user: publicUser(row), settings: getSettings(db) });
  });

  router.post(
    '/logout',
    requireAuth,
    asyncHandler(async (req, res) => {
      if (req.virtualToken) revokeVirtualToken(req.virtualToken);
      if (req.sessionId) db.prepare('DELETE FROM sessions WHERE id = ?').run(req.sessionId);
      audit(db, req, 'logout', 'user', actorUserId(req.user), null);
      clearSessionCookie(req, res);
      res.json({ ok: true });
    })
  );

  router.post(
    '/register-admin',
    asyncHandler(async (req, res) => {
      if (req.user && req.user.role !== 'admin') {
        throw new HttpError(403, 'Only administrators can register admin accounts');
      }
      const fullName = requireString(req.body?.full_name, 'Full name', { max: 120 });
      const username = validateUsername(req.body?.username);
      const email = validateEmail(req.body?.email);
      const password = validatePasswordStrength(
        requireString(req.body?.password, 'Password', { max: 128, trim: false })
      );
      const now = nowIso();
      let info;
      try {
        info = db
          .prepare(
            `INSERT INTO users (full_name, username, email, role, status, password_hash, must_change_password, password_updated_at, created_by, created_at)
             VALUES (?, ?, ?, 'admin', 'active', ?, 0, ?, ?, ?)`
          )
          .run(fullName, username, email, hashPassword(password), now, actorUserId(req.user), now);
      } catch (err) {
        if (/UNIQUE/i.test(String(err.message))) throw new HttpError(409, 'That username is already taken');
        throw err;
      }
      const created = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
      audit(db, req, 'admin_account_registered', 'user', created.id, {
        username,
        email,
        registered_by: req.user ? (req.user.is_virtual ? req.user.username : req.user.id) : 'public',
      });
      res.status(201).json({ user: publicUser(created) });
    })
  );

  router.post(
    '/change-password',
    requireAuth,
    asyncHandler(async (req, res) => {
      const currentPassword = requireString(req.body?.current_password, 'Current password', { max: 128, trim: false });
      const newPassword = requireString(req.body?.new_password, 'New password', { max: 128, trim: false });
      const user = changeOwnPassword(db, req, res, currentPassword, newPassword);
      res.json({ user });
    })
  );

  return router;
}

module.exports = { authRoutes };