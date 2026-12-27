'use strict';

const express = require('express');
const { requireAuth } = require('../auth');
const { asyncHandler, HttpError, clampInt } = require('../util');
const { sweepDeadlines } = require('../notifications');

let lastSweepAt = 0;

function maybeSweep(db) {
  const now = Date.now();
  if (now - lastSweepAt < 60 * 1000) return;
  lastSweepAt = now;
  sweepDeadlines(db);
}

function notificationRoutes(db) {
  const router = express.Router();

  router.get(
    '/notifications',
    requireAuth,
    asyncHandler(async (req, res) => {
      maybeSweep(db);
      const limit = clampInt(req.query.limit, 50, 1, 100);
      const rows = db
        .prepare(
          `SELECT n.*, j.job_number, i.item_number, i.name AS item_name
           FROM notifications n
           LEFT JOIN jobs j ON j.id = n.job_id
           LEFT JOIN job_items i ON i.id = n.item_id
           WHERE n.user_id = ?
           ORDER BY n.created_at DESC, n.id DESC
           LIMIT ?`
        )
        .all(req.user.id, limit);
      const unread = db
        .prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND is_read = 0')
        .get(req.user.id);
      res.json({ notifications: rows, unread: Number(unread.n || 0) });
    })
  );

  router.post(
    '/notifications/read',
    requireAuth,
    asyncHandler(async (req, res) => {
      const nowIso = new Date().toISOString();
      if (req.body?.all === true) {
        db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0').run(req.user.id);
      } else if (Array.isArray(req.body?.ids)) {
        const ids = req.body.ids
          .map((v) => Number(v))
          .filter((v) => Number.isInteger(v) && v > 0)
          .slice(0, 200);
        if (!ids.length) throw new HttpError(400, 'No notification ids supplied');
        const stmt = db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?');
        for (const id of ids) stmt.run(id, req.user.id);
      } else {
        throw new HttpError(400, 'Supply { all: true } or { ids: [...] }');
      }
      void nowIso;
      res.json({ ok: true });
    })
  );

  return router;
}

module.exports = { notificationRoutes };