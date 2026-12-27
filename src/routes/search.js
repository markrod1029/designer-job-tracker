'use strict';

const express = require('express');
const { requireAuth } = require('../auth');
const { asyncHandler, escapeLike } = require('../util');
const { jobsWithStatus, decorateItem } = require('../stats');

function searchRoutes(db) {
  const router = express.Router();

  router.get(
    '/search',
    requireAuth,
    asyncHandler(async (req, res) => {
      const q = String(req.query.q || '').trim();
      if (q.length < 2) return res.json({ query: q, jobs: [], items: [], designers: [] });
      const term = `%${escapeLike(q)}%`;
      const isDesigner = req.user.role === 'designer';
      const isCustomerService = req.user.role === 'customer_service';
      const ownItemsSql = isDesigner ? 'AND i.designer_id = ?' : isCustomerService ? 'AND j.created_by = ?' : '';
      const ownItemsParams = isDesigner || isCustomerService ? [req.user.id] : [];

      const itemRows = db
        .prepare(
          `SELECT i.*, j.job_number, j.name AS job_name, j.customer_company,
                  u.full_name AS designer_name
           FROM job_items i JOIN jobs j ON j.id = i.job_id LEFT JOIN users u ON u.id = i.designer_id
           WHERE i.archived_at IS NULL AND j.archived_at IS NULL
             ${ownItemsSql}
             AND (i.name LIKE ? ESCAPE '\\' OR i.item_number LIKE ? ESCAPE '\\' OR j.job_number LIKE ? ESCAPE '\\'
                  OR j.name LIKE ? ESCAPE '\\' OR j.customer_company LIKE ? ESCAPE '\\' OR u.full_name LIKE ? ESCAPE '\\')
           ORDER BY i.id DESC LIMIT 12`
        )
        .all(...ownItemsParams, term, term, term, term, term, term)
        .map(decorateItem);

      let jobs = [];
      if (!isDesigner) {
        jobs = jobsWithStatus(db, { search: q, createdBy: isCustomerService ? req.user.id : null }).slice(0, 12);
      }

      let designers = [];
      if (req.user.role === 'admin' || req.user.role === 'manager' || req.user.role === 'customer_service') {
        designers = db
          .prepare(
            `SELECT id, full_name, username, status FROM users
             WHERE role = 'designer' AND (full_name LIKE ? ESCAPE '\\' OR username LIKE ? ESCAPE '\\')
             ORDER BY full_name LIMIT 8`
          )
          .all(term, term);
      }

      res.json({ query: q, jobs, items: itemRows, designers });
    })
  );

  return router;
}

module.exports = { searchRoutes };