'use strict';

const express = require('express');
const { requireAuth, requireRole, audit } = require('../auth');
const { asyncHandler, HttpError, requireString, optionalString } = require('../util');
const { getSettings } = require('../db');

function settingsRoutes(db) {
  const router = express.Router();

  router.get(
    '/settings',
    requireAuth,
    asyncHandler(async (req, res) => {
      const settings = getSettings(db);
      if (req.user.role === 'admin') return res.json({ settings });
      return res.json({
        settings: {
          org_name: settings.org_name,
          upcoming_days: settings.upcoming_days,
          currency: settings.currency,
        },
      });
    })
  );

  router.patch(
    '/settings',
    requireAuth,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const b = req.body || {};
      const updates = {};
      if (b.org_name !== undefined) updates.org_name = requireString(b.org_name, 'Company name', { max: 120 });
      if (b.upcoming_days !== undefined) {
        const n = Number(b.upcoming_days);
        if (!Number.isInteger(n) || n < 1 || n > 30) throw new HttpError(400, 'Upcoming deadline alert must be 1-30 days');
        updates.upcoming_days = String(n);
      }
      if (b.currency !== undefined) {
        const currency = requireString(b.currency, 'Currency', { max: 8 }).toUpperCase();
        if (!/^[A-Z]{3}$/.test(currency)) throw new HttpError(400, 'Currency must be a 3-letter code, e.g. USD');
        updates.currency = currency;
      }
      if (b.session_hours !== undefined) {
        const n = Number(b.session_hours);
        if (!Number.isInteger(n) || n < 1 || n > 72) throw new HttpError(400, 'Session length must be 1-72 hours');
        updates.session_hours = String(n);
      }
      if (b.org_note !== undefined) updates.org_note = optionalString(b.org_note, 'Note', { max: 300 });
      if (!Object.keys(updates).length) throw new HttpError(400, 'No settings supplied');
      const stmt = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
      for (const [key, value] of Object.entries(updates)) stmt.run(key, value);
      audit(db, req, 'settings_updated', null, null, updates);
      res.json({ settings: getSettings(db) });
    })
  );

  return router;
}

module.exports = { settingsRoutes };