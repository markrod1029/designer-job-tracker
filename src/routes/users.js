'use strict';

const express = require('express');
const { requireRole, requireAuth, revokeSessionsForUser, audit, actorUserId } = require('../auth');
const { hashPassword, generateTempPassword } = require('../passwords');
const {
  asyncHandler,
  HttpError,
  nowIso,
  ROLES,
  requireEnum,
  requireString,
  optionalString,
  parseId,
  validateUsername,
  validateEmail,
  validatePasswordStrength,
  escapeLike,
} = require('../util');

function activeAdminCount(db, excludingId = null) {
  const row = excludingId
    ? db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'active' AND id <> ?").get(excludingId)
    : db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'active'").get();
  return Number(row.n);
}

function userRow(row) {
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

function userRoutes(db) {
  const router = express.Router();

  router.get(
    '/designers',
    requireAuth,
    requireRole('admin', 'manager', 'customer_service'),
    asyncHandler(async (req, res) => {
      const rows = db
        .prepare("SELECT id, full_name, username, status FROM users WHERE role = 'designer' ORDER BY full_name")
        .all();
      res.json({ designers: rows });
    })
  );

  router.get(
    '/',
    requireAuth,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const where = [];
      const params = [];
      if (req.query.role) {
        where.push('role = ?');
        params.push(requireEnum(req.query.role, 'role', ROLES));
      }
      if (req.query.status) {
        where.push('status = ?');
        params.push(requireEnum(req.query.status, 'status', ['active', 'inactive']));
      }
      if (req.query.search) {
        where.push("(full_name LIKE ? ESCAPE '\\' OR username LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\')");
        const t = `%${escapeLike(String(req.query.search).trim())}%`;
        params.push(t, t, t);
      }
      const rows = db
        .prepare(
          `SELECT * FROM users ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
           ORDER BY (role = 'admin') DESC, full_name`
        )
        .all(...params);
      res.json({ users: rows.map(userRow) });
    })
  );

  router.post(
    '/',
    requireAuth,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const fullName = requireString(req.body?.full_name, 'Full name', { max: 120 });
      const username = validateUsername(req.body?.username);
      const email = validateEmail(req.body?.email);
      const role = requireEnum(req.body?.role, 'Role', ROLES);
      let temporaryPassword = null;
      if (req.body?.password) {
        temporaryPassword = validatePasswordStrength(requireString(req.body.password, 'Password', { max: 128, trim: false }));
      } else {
        temporaryPassword = generateTempPassword();
      }
      const now = nowIso();
      let info;
      try {
        info = db
          .prepare(
            `INSERT INTO users (full_name, username, email, role, status, password_hash, must_change_password, password_updated_at, created_by, created_at)
             VALUES (?, ?, ?, ?, 'active', ?, 1, ?, ?, ?)`
          )
          .run(fullName, username, email, role, hashPassword(temporaryPassword), now, actorUserId(req.user), now);
      } catch (err) {
        if (/UNIQUE/i.test(String(err.message))) throw new HttpError(409, 'That username is already taken');
        throw err;
      }
      const created = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
      audit(db, req, 'user_created', 'user', created.id, { username, role, email });
      res.status(201).json({ user: userRow(created), temporary_password: temporaryPassword });
    })
  );

  router.patch(
    '/:id',
    requireAuth,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const target = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      if (!target) throw new HttpError(404, 'User not found');
      const updates = [];
      const params = [];
      const changes = {};

      if (req.body?.full_name !== undefined) {
        const fullName = requireString(req.body.full_name, 'Full name', { max: 120 });
        updates.push('full_name = ?');
        params.push(fullName);
        changes.full_name = fullName;
      }
      if (req.body?.email !== undefined) {
        const email = validateEmail(req.body.email);
        updates.push('email = ?');
        params.push(email);
        changes.email = email;
      }
      if (req.body?.username !== undefined) {
        const username = validateUsername(req.body.username);
        updates.push('username = ?');
        params.push(username);
        changes.username = username;
      }
      if (req.body?.role !== undefined) {
        const role = requireEnum(req.body.role, 'Role', ROLES);
        if (id === req.user.id && role !== 'admin') {
          throw new HttpError(400, 'You cannot remove your own admin role');
        }
        if (target.role === 'admin' && role !== 'admin' && activeAdminCount(db, id) === 0) {
          throw new HttpError(400, 'At least one active admin account must remain');
        }
        updates.push('role = ?');
        params.push(role);
        changes.role = role;
      }
      if (!updates.length) throw new HttpError(400, 'No changes supplied');

      try {
        db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...params, id);
      } catch (err) {
        if (/UNIQUE/i.test(String(err.message))) throw new HttpError(409, 'That username is already taken');
        throw err;
      }
      if (changes.role && changes.role !== 'designer') {
        // Keep assignment history, but notify the admin performing the change.
        audit(db, req, 'user_role_changed', 'user', id, { from: target.role, to: changes.role });
      }
      audit(db, req, 'user_updated', 'user', id, changes);
      const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      res.json({ user: userRow(updated) });
    })
  );

  router.post(
    '/:id/reset-password',
    requireAuth,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const target = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      if (!target) throw new HttpError(404, 'User not found');
      let temporaryPassword;
      if (req.body?.password) {
        temporaryPassword = validatePasswordStrength(requireString(req.body.password, 'Password', { max: 128, trim: false }));
      } else {
        temporaryPassword = generateTempPassword();
      }
      const now = nowIso();
      db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1, password_updated_at = ? WHERE id = ?').run(
        hashPassword(temporaryPassword),
        now,
        id
      );
      revokeSessionsForUser(db, id);
      audit(db, req, 'user_password_reset', 'user', id, { username: target.username });
      res.json({ ok: true, temporary_password: temporaryPassword });
    })
  );

  router.post(
    '/:id/status',
    requireAuth,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const status = requireEnum(req.body?.status, 'Status', ['active', 'inactive']);
      const target = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      if (!target) throw new HttpError(404, 'User not found');
      if (id === req.user.id && status === 'inactive') throw new HttpError(400, 'You cannot deactivate your own account');
      if (target.role === 'admin' && target.status === 'active' && status === 'inactive' && activeAdminCount(db, id) === 0) {
        throw new HttpError(400, 'At least one active admin account must remain');
      }
      db.prepare('UPDATE users SET status = ?, deactivated_at = ? WHERE id = ?').run(
        status,
        status === 'inactive' ? nowIso() : null,
        id
      );
      if (status === 'inactive') revokeSessionsForUser(db, id);
      audit(db, req, status === 'active' ? 'user_activated' : 'user_deactivated', 'user', id, { username: target.username });
      const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      res.json({ user: userRow(updated) });
    })
  );

  return router;
}

module.exports = { userRoutes, userRow };