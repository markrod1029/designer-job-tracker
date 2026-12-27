'use strict';

const express = require('express');
const {
  attemptLogin,
  changeOwnPassword,
  clearSessionCookie,
  requireAuth,
  audit,
  publicUser,
} = require('../auth');
const { asyncHandler, requireString } = require('../util');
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
      if (req.sessionId) db.prepare('DELETE FROM sessions WHERE id = ?').run(req.sessionId);
      audit(db, req, 'logout', 'user', req.user.id, null);
      clearSessionCookie(req, res);
      res.json({ ok: true });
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