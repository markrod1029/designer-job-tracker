'use strict';

const express = require('express');
const { requireAuth, requireRole } = require('../auth');
const { asyncHandler, HttpError, isValidDateString, clampInt, startOfLocalDateIso, endOfLocalDateIso, parseOptionalId, escapeLike } = require('../util');

function activityRoutes(db) {
  const router = express.Router();

  router.get(
    '/activity',
    requireAuth,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const where = [];
      const params = [];
      if (req.query.user) {
        where.push('a.user_id = ?');
        params.push(parseOptionalId(req.query.user, 'user'));
      }
      if (req.query.action) {
        where.push("a.action LIKE ? ESCAPE '\\'");
        params.push(`%${escapeLike(String(req.query.action).trim())}%`);
      }
      if (req.query.from) {
        if (!isValidDateString(String(req.query.from))) throw new HttpError(400, 'Invalid from date');
        where.push('a.created_at >= ?');
        params.push(startOfLocalDateIso(String(req.query.from)));
      }
      if (req.query.to) {
        if (!isValidDateString(String(req.query.to))) throw new HttpError(400, 'Invalid to date');
        where.push('a.created_at < ?');
        params.push(endOfLocalDateIso(String(req.query.to)));
      }
      const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const limit = clampInt(req.query.limit, 100, 1, 500);
      const offset = clampInt(req.query.offset, 0, 0, 1e9);
      const rows = db
        .prepare(
          `SELECT a.*, u.full_name AS user_name, u.role AS user_role
           FROM activity_log a LEFT JOIN users u ON u.id = a.user_id
           ${whereSql} ORDER BY a.created_at DESC, a.id DESC LIMIT ? OFFSET ?`
        )
        .all(...params, limit, offset);
      const total = db.prepare(`SELECT COUNT(*) AS n FROM activity_log a ${whereSql}`).get(...params);
      res.json({ activity: rows, total: Number(total.n || 0), limit, offset });
    })
  );

  return router;
}

module.exports = { activityRoutes };