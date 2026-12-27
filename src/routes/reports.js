'use strict';

const express = require('express');
const { requireAuth, requireRole } = require('../auth');
const {
  asyncHandler,
  HttpError,
  isValidDateString,
  todayLocal,
  addDays,
  daysBetween,
  startOfLocalDateIso,
  endOfLocalDateIso,
  localDateOfIso,
  PRIORITIES,
  STATUSES,
  parseOptionalId,
  requireEnum,
} = require('../util');
const {
  dashboard,
  dailyReport,
  pendingItems,
  completedItems,
  performanceReport,
  listItems,
  productionJobs,
  finishedJobs,
  jobAssignmentReport,
} = require('../stats');

function parseListFilters(req) {
  const q = req.query;
  const filters = {
    designerId: q.designer ? parseOptionalId(q.designer, 'designer') : null,
    priority: q.priority ? requireEnum(q.priority, 'priority', PRIORITIES) : null,
    status: q.status ? requireEnum(q.status, 'status', STATUSES) : null,
    customer: q.customer ? String(q.customer).trim().slice(0, 160) : null,
    from: q.from ? String(q.from) : null,
    to: q.to ? String(q.to) : null,
    overdueOnly: q.overdue === 'true' || q.overdue === '1',
    search: q.q ? String(q.q).trim().slice(0, 160) : null,
  };
  if (filters.from && !isValidDateString(filters.from)) throw new HttpError(400, 'Invalid from date');
  if (filters.to && !isValidDateString(filters.to)) throw new HttpError(400, 'Invalid to date');
  if (filters.from && filters.to && filters.from > filters.to) throw new HttpError(400, 'From date must be before to date');
  if (req.user.role === 'designer') {
    if (filters.designerId && filters.designerId !== req.user.id) {
      throw new HttpError(403, 'You can only view your own design items');
    }
    filters.designerId = req.user.id;
  }
  if (req.user.role === 'customer_service') {
    filters.createdBy = req.user.id;
  }
  return filters;
}

function reportRoutes(db) {
  const router = express.Router();

  router.get(
    '/dashboard',
    requireAuth,
    requireRole('admin', 'manager', 'customer_service'),
    asyncHandler(async (req, res) => {
      const filters = parseListFilters(req);
      res.json(dashboard(db, filters));
    })
  );

  router.get(
    '/daily',
    requireAuth,
    requireRole('admin', 'manager', 'customer_service'),
    asyncHandler(async (req, res) => {
      const date = req.query.date ? String(req.query.date) : todayLocal();
      if (!isValidDateString(date)) throw new HttpError(400, 'Selected date must be YYYY-MM-DD');
      const filters = parseListFilters(req);
      res.json(dailyReport(db, date, filters));
    })
  );

  router.get(
    '/pending',
    requireAuth,
    requireRole('admin', 'manager', 'designer'),
    asyncHandler(async (req, res) => {
      const filters = parseListFilters(req);
      res.json(pendingItems(db, filters));
    })
  );

  router.get(
    '/completed',
    requireAuth,
    requireRole('admin', 'manager', 'designer'),
    asyncHandler(async (req, res) => {
      const filters = parseListFilters(req);
      if (req.user.role === 'designer') filters.designerId = req.user.id;
      res.json(completedItems(db, filters));
    })
  );

  router.get(
    '/finished-jobs',
    requireAuth,
    requireRole('admin', 'manager', 'designer'),
    asyncHandler(async (req, res) => {
      const filters = parseListFilters(req);
      res.json(finishedJobs(db, filters));
    })
  );

  router.get(
    '/production',
    requireAuth,
    requireRole('admin', 'manager', 'customer_service'),
    asyncHandler(async (req, res) => {
      const filters = parseListFilters(req);
      filters.stage = req.query.stage ? requireEnum(req.query.stage, 'stage', ['design', 'all']) : null;
      filters.sort = req.query.sort ? requireEnum(req.query.sort, 'sort', ['due_asc', 'due_desc', 'newest']) : 'due_asc';
      filters.due = null;
      if (req.query.due) {
        const due = String(req.query.due);
        if (!isValidDateString(due)) throw new HttpError(400, 'Due date must be YYYY-MM-DD');
        filters.due = due;
      }
      filters.production = !filters.stage && req.query.production
        ? requireEnum(req.query.production, 'production', ['pending', 'completed'])
        : null;
      filters.productionOverdue = !filters.stage && (req.query.overdue === 'true' || req.query.overdue === '1');
      res.json(productionJobs(db, filters));
    })
  );

  router.get(
    '/reports/job-assignments',
    requireAuth,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const from = req.query.from ? String(req.query.from) : null;
      const to = req.query.to ? String(req.query.to) : null;
      if (from && !isValidDateString(from)) throw new HttpError(400, 'Invalid from date');
      if (to && !isValidDateString(to)) throw new HttpError(400, 'Invalid to date');
      if (from && to && from > to) throw new HttpError(400, 'From date must be before to date');
      res.json(jobAssignmentReport(db, { from, to }));
    })
  );

  router.get(
    '/reports/performance',
    requireAuth,
    requireRole('admin', 'manager'),
    asyncHandler(async (req, res) => {
      const period = req.query.period ? requireEnum(req.query.period, 'period', ['daily', 'weekly', 'monthly']) : 'daily';
      const today = todayLocal();
      let from = req.query.from ? String(req.query.from) : null;
      let to = req.query.to ? String(req.query.to) : null;
      if (from && !isValidDateString(from)) throw new HttpError(400, 'Invalid from date');
      if (to && !isValidDateString(to)) throw new HttpError(400, 'Invalid to date');
      if (!to) to = today;
      if (!from) {
        if (period === 'monthly') {
          const [y, m] = to.split('-').map(Number);
          from = `${y - 1}-${String(m).padStart(2, '0')}-01`;
        } else if (period === 'weekly') {
          from = addDays(to, -83);
        } else {
          from = addDays(to, -29);
        }
      }
      if (from > to) throw new HttpError(400, 'From date must be before to date');
      if (daysBetween(from, to) > 400) throw new HttpError(400, 'Report range is limited to 400 days');
      const designerId = req.query.designer ? parseOptionalId(req.query.designer, 'designer') : null;
      res.json(performanceReport(db, { from, to, period, designerId }));
    })
  );

  router.get(
    '/workspace',
    requireAuth,
    requireRole('designer'),
    asyncHandler(async (req, res) => {
      const today = todayLocal();
      const items = listItems(db, { designerId: req.user.id });
      const active = items.filter((i) => i.status !== 'completed');
      const completedToday = db
        .prepare(
          `SELECT COUNT(DISTINCT h.item_id) AS n
           FROM status_history h JOIN job_items i ON i.id = h.item_id
           WHERE h.new_status = 'completed' AND h.designer_id = ?
             AND h.changed_at >= ? AND h.changed_at < ?`
        )
        .get(req.user.id, startOfLocalDateIso(today), endOfLocalDateIso(today));
      const completedTotal = db
        .prepare("SELECT COUNT(*) AS n FROM job_items WHERE designer_id = ? AND status = 'completed' AND archived_at IS NULL")
        .get(req.user.id);
      const completionEvents = db
        .prepare(
          `SELECT h.changed_at FROM status_history h JOIN job_items i ON i.id = h.item_id
           WHERE h.new_status = 'completed' AND h.designer_id = ?
             AND h.changed_at >= ?`
        )
        .all(req.user.id, startOfLocalDateIso(addDays(today, -13)));
      const trend = [];
      for (let i = 13; i >= 0; i -= 1) {
        const day = addDays(today, -i);
        trend.push({ date: day, label: day.slice(5), value: 0 });
      }
      for (const ev of completionEvents) {
        const localDate = localDateOfIso(ev.changed_at);
        const bucket = trend.find((t) => t.date === localDate);
        if (bucket) bucket.value += 1;
      }
      const recentCompleted = items
        .filter((i) => i.status === 'completed')
        .sort((a, b) => String(b.completed_at).localeCompare(String(a.completed_at)))
        .slice(0, 10);
      res.json({
        stats: {
          assigned: items.length,
          pending: items.filter((i) => i.status === 'pending').length,
          in_progress: items.filter((i) => i.status === 'in_progress').length,
          on_hold: items.filter((i) => i.status === 'on_hold').length,
          revision: items.filter((i) => i.status === 'revision_required').length,
          overdue: active.filter((i) => i.is_overdue).length,
          completed_today: Number(completedToday.n || 0),
          completed_total: Number(completedTotal.n || 0),
        },
        items,
        recent_completed: recentCompleted,
        trend,
        generated_at: new Date().toISOString(),
      });
    })
  );

  return router;
}

module.exports = { reportRoutes, parseListFilters };