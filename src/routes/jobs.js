'use strict';

const express = require('express');
const { requireAuth, requireRole, audit, actorUserId } = require('../auth');
const {
  asyncHandler,
  HttpError,
  nowIso,
  todayLocal,
  PRIORITIES,
  STATUSES,
  requireString,
  optionalString,
  requireDate,
  optionalDate,
  requireEnum,
  parseId,
  parseOptionalId,
  isValidDateString,
  escapeLike,
} = require('../util');
const { getItemById, listItems, jobsWithStatus, jobStatus } = require('../stats');
const { onAssignment, onJobAssignment, onJobDeadlineChange, onCompleted, onRevisionRequired } = require('../notifications');

const EDIT_ROLES = ['admin', 'manager', 'customer_service'];
const STATUS_ROLES = ['admin', 'manager', 'customer_service', 'designer'];

function parseCost(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 1e12) throw new HttpError(400, 'Cost must be a positive number');
  return Math.round(n * 100) / 100;
}

function parseQuantity(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number') return String(value);
  if (typeof value !== 'string') throw new HttpError(400, 'Quantity must be text');
  const v = value.trim();
  if (v.length > 60) throw new HttpError(400, 'Quantity must be at most 60 characters');
  return v || null;
}

function assertDesignerAssignable(db, designerId) {
  if (!designerId) return null;
  const row = db.prepare('SELECT id, role, status, full_name FROM users WHERE id = ?').get(designerId);
  if (!row || row.role !== 'designer') throw new HttpError(400, 'Assigned designer must be an existing designer account');
  if (row.status !== 'active') throw new HttpError(400, 'Cannot assign work to a deactivated designer');
  return row;
}

function nextJobNumber(db) {
  const year = new Date().getFullYear();
  const prefix = `JOB-${year}-`;
  const row = db
    .prepare('SELECT job_number FROM jobs WHERE job_number LIKE ? ORDER BY job_number DESC LIMIT 1')
    .get(`${prefix}%`);
  const seq = row ? Number.parseInt(row.job_number.slice(prefix.length), 10) + 1 : 1;
  return `${prefix}${String(Number.isFinite(seq) ? seq : 1).padStart(3, '0')}`;
}

function nextItemNumber(db, job) {
  const rows = db.prepare('SELECT item_number FROM job_items WHERE job_id = ?').all(job.id);
  let max = 0;
  for (const r of rows) {
    const m = /-I(\d+)$/.exec(r.item_number);
    if (m) max = Math.max(max, Number.parseInt(m[1], 10));
  }
  return `${job.job_number}-I${String(max + 1).padStart(2, '0')}`;
}

function validateItemInput(body, job, { partial = false } = {}) {
  const data = {};
  if (!partial || body.name !== undefined) data.name = requireString(body.name, 'Item name', { max: 160 });
  if (body.description !== undefined || !partial) data.description = optionalString(body.description, 'Description', { max: 2000 });
  if (body.material !== undefined || !partial) data.material = optionalString(body.material, 'Material', { max: 160 });
  if (body.quantity !== undefined || !partial) data.quantity = parseQuantity(body.quantity);
  if (body.size !== undefined || !partial) data.size = optionalString(body.size, 'Size', { max: 120 });
  if (body.lamination !== undefined || !partial) data.lamination = optionalString(body.lamination, 'Lamination', { max: 120 });
  if (body.color !== undefined || !partial) data.color = optionalString(body.color, 'Color', { max: 120 });
  if (body.finishing !== undefined || !partial) data.finishing = optionalString(body.finishing, 'Finishing', { max: 160 });
  if (body.cost !== undefined || !partial) data.cost = parseCost(body.cost);
  if (body.date_received !== undefined) {
    data.date_received = requireDate(body.date_received, 'Received date');
  } else if (!partial) {
    data.date_received = job.date_received || todayLocal();
  }
  if (body.start_date !== undefined) data.start_date = optionalDate(body.start_date, 'Start date');
  if (body.remarks !== undefined) data.remarks = optionalString(body.remarks, 'Remarks', { max: 2000 });
  return data;
}

function createItem(db, req, job, body, { notify = true } = {}) {
  const data = validateItemInput(body, job);
  const designerId = job.designer_id ?? null;
  const deadline = job.deadline ?? null;
  const productionDeadline = job.production_deadline ?? null;
  const now = nowIso();
  const itemNumber = nextItemNumber(db, job);
  const info = db
    .prepare(
      `INSERT INTO job_items
        (item_number, job_id, name, description, material, quantity, size, lamination, color, finishing, cost,
         designer_id, date_received, start_date, deadline, production_deadline, priority, status, completed_at, remarks, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, ?, ?, ?, ?)`
    )
    .run(
      itemNumber,
      job.id,
      data.name,
      data.description ?? null,
      data.material ?? null,
      data.quantity ?? null,
      data.size ?? null,
      data.lamination ?? null,
      data.color ?? null,
      data.finishing ?? null,
      data.cost ?? null,
      designerId,
      data.date_received,
      data.start_date ?? null,
      deadline,
      productionDeadline,
      job.priority || 'normal',
      data.remarks ?? null,
      actorUserId(req.user),
      now,
      now
    );
  const itemId = Number(info.lastInsertRowid);
  db.prepare(
    `INSERT INTO status_history (item_id, previous_status, new_status, designer_id, updated_by, changed_at, remarks)
     VALUES (?, NULL, 'pending', ?, ?, ?, ?)`
  ).run(itemId, designerId, actorUserId(req.user), now, 'Item created');
  if (designerId) {
    db.prepare(
      `INSERT INTO assignment_history (item_id, previous_designer_id, new_designer_id, changed_by, changed_at, note)
       VALUES (?, NULL, ?, ?, ?, 'Initial assignment')`
    ).run(itemId, designerId, actorUserId(req.user), now);
  }
  const item = getItemById(db, itemId);
  if (notify && designerId) onAssignment(db, item);
  audit(db, req, 'item_created', 'item', itemId, { item_number: itemNumber, job_number: job.job_number, name: data.name });
  return item;
}

function loadJob(db, jobId) {
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId);
  if (!job) throw new HttpError(404, 'Job not found');
  return job;
}

function canSeeJobItem(user, jobId, db) {
  if (user.role !== 'designer') return true;
  const row = db.prepare('SELECT id FROM job_items WHERE job_id = ? AND designer_id = ? AND archived_at IS NULL').get(jobId, user.id);
  return Boolean(row);
}

function assertJobAccess(user, job) {
  if (user.role === 'customer_service' && job.created_by !== user.id) {
    throw new HttpError(403, 'Customer service can only access jobs they created');
  }
}

function itemJob(db, itemId) {
  return db
    .prepare(
      `SELECT i.*, j.job_number, j.name AS job_name FROM job_items i JOIN jobs j ON j.id = i.job_id WHERE i.id = ?`
    )
    .get(itemId);
}

function jobRoutes(db) {
  const router = express.Router();

  router.get(
    '/jobs',
    requireAuth,
    requireRole('admin', 'manager', 'customer_service'),
    asyncHandler(async (req, res) => {
      const filters = {
        customer: req.query.customer ? String(req.query.customer) : null,
        from: req.query.from || null,
        to: req.query.to || null,
        search: req.query.q ? String(req.query.q) : null,
        priority: req.query.priority || null,
        status: req.query.status || null,
        designerId: req.query.designer ? parseOptionalId(req.query.designer) : null,
        createdBy: req.user.role === 'customer_service' ? req.user.id : null,
      };
      if (filters.from && !isValidDateString(filters.from)) throw new HttpError(400, 'Invalid from date');
      if (filters.to && !isValidDateString(filters.to)) throw new HttpError(400, 'Invalid to date');
      if (filters.priority) requireEnum(filters.priority, 'priority', PRIORITIES);
      if (filters.status) requireEnum(filters.status, 'status', STATUSES);
      const jobs = jobsWithStatus(db, filters);
      const progressStmt = db.prepare(
        `SELECT COUNT(*) AS total, SUM(status = 'completed') AS completed FROM job_items WHERE job_id = ? AND archived_at IS NULL`
      );
      const jobsWithProgress = jobs.map((job) => {
        const p = progressStmt.get(job.id);
        return { ...job, completed_items: Number(p.completed || 0), total_items: Number(p.total || 0) };
      });
      res.json({ jobs: jobsWithProgress, total: jobsWithProgress.length });
    })
  );

  router.post(
    '/jobs',
    requireAuth,
    requireRole(...EDIT_ROLES),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const designerId = parseOptionalId(body.designer_id, 'designer_id');
      assertDesignerAssignable(db, designerId);
      const jobInput = {
        name: requireString(body.name, 'Job name', { max: 200 }),
        customer_company: optionalString(body.customer_company, 'Customer company', { max: 160 }),
        description: optionalString(body.description, 'Job description', { max: 4000 }),
        date_received: body.date_received ? requireDate(body.date_received, 'Date received') : todayLocal(),
        deadline: optionalDate(body.deadline, 'Job deadline'),
        production_deadline: optionalDate(body.production_deadline, 'Production deadline'),
        priority: body.priority ? requireEnum(body.priority, 'Priority', PRIORITIES) : 'normal',
        remarks: optionalString(body.remarks, 'Remarks', { max: 2000 }),
        designer_id: designerId,
      };
      const items = body.items === undefined ? [] : body.items;
      if (!Array.isArray(items)) throw new HttpError(400, 'Items must be a list');
      if (items.length > 200) throw new HttpError(400, 'A job can contain at most 200 items per request');

      let job = null;
      for (let attempt = 0; attempt < 5 && !job; attempt += 1) {
        try {
          db.exec('BEGIN IMMEDIATE');
          const jobNumber = nextJobNumber(db);
          const now = nowIso();
          const info = db
            .prepare(
              `INSERT INTO jobs (job_number, name, customer_name, customer_company, description, date_received, deadline, production_deadline, priority, remarks, designer_id, created_by, created_at, updated_at)
               VALUES (?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              jobNumber,
              jobInput.name,
              jobInput.customer_company ?? null,
              jobInput.description ?? null,
              jobInput.date_received,
              jobInput.deadline ?? null,
              jobInput.production_deadline ?? null,
              jobInput.priority,
              jobInput.remarks ?? null,
              jobInput.designer_id,
              actorUserId(req.user),
              now,
              now
            );
          job = { ...db.prepare('SELECT * FROM jobs WHERE id = ?').get(Number(info.lastInsertRowid)) };
          audit(db, req, 'job_created', 'job', job.id, { job_number: job.job_number, name: job.name });
          for (const itemBody of items) {
            createItem(db, req, job, itemBody || {}, { notify: false });
          }
          db.exec('COMMIT');
        } catch (err) {
          try {
            db.exec('ROLLBACK');
          } catch {
            // ignore rollback errors
          }
          job = null;
          if (/UNIQUE/i.test(String(err.message)) && attempt < 4) continue;
          throw err;
        }
      }
      if (!job) throw new HttpError(500, 'Could not allocate a job number, please retry');
      if (job.designer_id) onJobAssignment(db, job);
      const fresh = jobsWithStatus(db, {}).find((j) => j.id === job.id);
      const allItems = listItems(db, {});
      res.status(201).json({ job: fresh, items: allItems.filter((i) => i.job_id === job.id) });
    })
  );

  router.get(
    '/jobs/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
      if (!job) throw new HttpError(404, 'Job not found');
      if (req.user.role === 'designer') {
        if (!canSeeJobItem(req.user, id, db)) throw new HttpError(403, 'You can only view jobs with items assigned to you');
      } else if (!EDIT_ROLES.includes(req.user.role)) {
        throw new HttpError(403, 'You do not have permission to view jobs');
      }
      assertJobAccess(req.user, job);
      let items = db
        .prepare(
          `SELECT i.id FROM job_items i JOIN jobs j ON j.id = i.job_id
           WHERE i.job_id = ? AND i.archived_at IS NULL ${req.user.role === 'designer' ? 'AND i.designer_id = ?' : ''}
           ORDER BY i.id`
        )
        .all(...(req.user.role === 'designer' ? [id, req.user.id] : [id]))
        .map((row) => getItemById(db, row.id));
      const overall = jobStatus(items);
      const creator = db.prepare('SELECT full_name FROM users WHERE id = ?').get(job.created_by);
      const designer = job.designer_id ? db.prepare('SELECT full_name FROM users WHERE id = ?').get(job.designer_id) : null;
      res.json({
        job: { ...job, overall_status: overall, created_by_name: creator?.full_name || null, designer_name: designer?.full_name || null },
        items,
        progress: {
          total: items.length,
          completed: items.filter((i) => i.status === 'completed').length,
          production_completed: items.filter((i) => i.production_status === 'completed').length,
        },
      });
    })
  );

  router.patch(
    '/jobs/:id',
    requireAuth,
    requireRole(...EDIT_ROLES),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const job = loadJob(db, id);
      assertJobAccess(req.user, job);
      if (job.archived_at) throw new HttpError(400, 'Archived jobs cannot be edited');
      const b = req.body || {};
      const changes = {};
      if (b.name !== undefined) {
        changes.name = requireString(b.name, 'Job name', { max: 200 });
      }
      if (b.customer_company !== undefined) {
        changes.customer_company = optionalString(b.customer_company, 'Customer company', { max: 160 });
      }
      if (b.description !== undefined) {
        changes.description = optionalString(b.description, 'Job description', { max: 4000 });
      }
      if (b.date_received !== undefined) changes.date_received = requireDate(b.date_received, 'Date received');
      let deadlineChanged = false;
      if (b.deadline !== undefined) {
        changes.deadline = optionalDate(b.deadline, 'Job deadline');
        deadlineChanged = changes.deadline !== job.deadline;
      }
      let productionDeadlineChanged = false;
      if (b.production_deadline !== undefined) {
        changes.production_deadline = optionalDate(b.production_deadline, 'Production deadline');
        productionDeadlineChanged = changes.production_deadline !== job.production_deadline;
      }
      let priorityChanged = false;
      if (b.priority !== undefined) {
        changes.priority = requireEnum(b.priority, 'Priority', PRIORITIES);
        priorityChanged = changes.priority !== job.priority;
      }
      if (b.remarks !== undefined) changes.remarks = optionalString(b.remarks, 'Remarks', { max: 2000 });
      let designerChanged = false;
      if (b.designer_id !== undefined) {
        const designerId = parseOptionalId(b.designer_id, 'designer_id');
        assertDesignerAssignable(db, designerId);
        if (designerId !== job.designer_id) {
          changes.designer_id = designerId;
          designerChanged = true;
        }
      }
      if (req.user.role === 'customer_service') {
        const allowed = new Set(['deadline', 'production_deadline']);
        const extra = Object.keys(changes).filter((key) => !allowed.has(key));
        if (extra.length) {
          throw new HttpError(403, 'Sales representatives can only update the job and production deadlines.');
        }
        if (b.deadline !== undefined || b.production_deadline !== undefined) {
          const openDesign = db
            .prepare("SELECT COUNT(*) AS n FROM job_items WHERE job_id = ? AND archived_at IS NULL AND status <> 'completed'")
            .get(id);
          if (Number(openDesign.n) > 0) {
            throw new HttpError(403, 'Deadlines can only be set after the designer has finished every item.');
          }
        }
      }
      if (!Object.keys(changes).length) throw new HttpError(400, 'No changes supplied');
      const now = nowIso();
      let updated;
      db.exec('BEGIN IMMEDIATE');
      try {
        const updates = [];
        const params = [];
        for (const [key, value] of Object.entries(changes)) {
          updates.push(`${key} = ?`);
          params.push(value);
        }
        updates.push('updated_at = ?');
        params.push(now);
        db.prepare(`UPDATE jobs SET ${updates.join(', ')} WHERE id = ?`).run(...params, id);
        if (designerChanged || deadlineChanged || productionDeadlineChanged || priorityChanged) {
          const items = db.prepare('SELECT id, designer_id FROM job_items WHERE job_id = ?').all(id);
          const updDesigner = db.prepare('UPDATE job_items SET designer_id = ?, updated_at = ? WHERE id = ?');
          const updDeadline = db.prepare('UPDATE job_items SET deadline = ?, updated_at = ? WHERE id = ?');
          const updProductionDeadline = db.prepare('UPDATE job_items SET production_deadline = ?, updated_at = ? WHERE id = ?');
          const updPriority = db.prepare('UPDATE job_items SET priority = ?, updated_at = ? WHERE id = ?');
          const addHistory = db.prepare(
            `INSERT INTO assignment_history (item_id, previous_designer_id, new_designer_id, changed_by, changed_at, note)
             VALUES (?, ?, ?, ?, ?, 'Job reassigned')`
          );
          for (const item of items) {
            if (designerChanged && item.designer_id !== changes.designer_id) {
              addHistory.run(item.id, item.designer_id, changes.designer_id, actorUserId(req.user), now);
              updDesigner.run(changes.designer_id, now, item.id);
            }
            if (deadlineChanged) updDeadline.run(changes.deadline, now, item.id);
            if (productionDeadlineChanged) updProductionDeadline.run(changes.production_deadline, now, item.id);
            if (priorityChanged) updPriority.run(changes.priority, now, item.id);
          }
        }
        db.exec('COMMIT');
        updated = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // ignore rollback errors
        }
        throw err;
      }
      if (designerChanged) {
        audit(db, req, 'job_reassigned', 'job', id, {
          job_number: job.job_number,
          from: job.designer_id,
          to: changes.designer_id,
        });
        onJobAssignment(db, updated, job.designer_id);
      }
      if (deadlineChanged) onJobDeadlineChange(db, updated);
      audit(db, req, 'job_updated', 'job', id, { job_number: job.job_number, changes });
      res.json({ job: updated });
    })
  );

  router.post(
    '/jobs/:id/archive',
    requireAuth,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const job = loadJob(db, id);
      if (job.archived_at) throw new HttpError(400, 'Job is already archived');
      db.prepare('UPDATE jobs SET archived_at = ?, updated_at = ? WHERE id = ?').run(nowIso(), nowIso(), id);
      audit(db, req, 'job_archived', 'job', id, { job_number: job.job_number });
      res.json({ ok: true });
    })
  );

  router.post(
    '/jobs/:id/items',
    requireAuth,
    requireRole(...EDIT_ROLES),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const job = loadJob(db, id);
      assertJobAccess(req.user, job);
      if (job.archived_at) throw new HttpError(400, 'Cannot add items to an archived job');
      db.exec('BEGIN IMMEDIATE');
      let item;
      try {
        item = createItem(db, req, job, req.body || {});
        db.exec('COMMIT');
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // ignore
        }
        throw err;
      }
      res.status(201).json({ item });
    })
  );

  router.get(
    '/items/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const item = getItemById(db, parseId(req.params.id));
      if (!item) throw new HttpError(404, 'Design item not found');
      if (req.user.role === 'designer' && item.designer_id !== req.user.id) {
        throw new HttpError(403, 'You can only view your own design items');
      }
      if (req.user.role === 'customer_service') {
        const owner = db
          .prepare('SELECT j.created_by FROM job_items i JOIN jobs j ON j.id = i.job_id WHERE i.id = ?')
          .get(item.id);
        if (!owner || owner.created_by !== req.user.id) {
          throw new HttpError(403, 'Customer service can only access design items in jobs they created');
        }
      }
      res.json({ item });
    })
  );

  router.patch(
    '/items/:id',
    requireAuth,
    requireRole(...EDIT_ROLES),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const raw = db.prepare('SELECT i.*, j.job_number, j.created_by AS job_created_by FROM job_items i JOIN jobs j ON j.id = i.job_id WHERE i.id = ?').get(id);
      if (!raw) throw new HttpError(404, 'Design item not found');
      if (req.user.role === 'customer_service' && raw.job_created_by !== req.user.id) {
        throw new HttpError(403, 'Customer service can only edit design items in jobs they created');
      }
      if (raw.archived_at) throw new HttpError(400, 'Archived items cannot be edited');
      const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(raw.job_id);
      if (job.archived_at) throw new HttpError(400, 'Items in an archived job cannot be edited');
      const data = validateItemInput(req.body || {}, job, { partial: true });
      const now = nowIso();
      const assignments = [];
      const params = [];
      for (const [key, value] of Object.entries(data)) {
        assignments.push(`${key} = ?`);
        params.push(value === undefined ? null : value);
      }
      if (!assignments.length) throw new HttpError(400, 'No changes supplied');
      assignments.push('updated_at = ?');
      params.push(now);
      db.prepare(`UPDATE job_items SET ${assignments.join(', ')} WHERE id = ?`).run(...params, id);
      const item = getItemById(db, id);
      audit(db, req, 'item_updated', 'item', id, { item_number: raw.item_number, fields: Object.keys(data) });
      res.json({ item });
    })
  );

  router.post(
    '/items/:id/status',
    requireAuth,
    requireRole(...STATUS_ROLES),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const raw = db.prepare('SELECT i.*, j.job_number, j.archived_at AS job_archived_at, j.created_by AS job_created_by FROM job_items i JOIN jobs j ON j.id = i.job_id WHERE i.id = ?').get(id);
      if (!raw) throw new HttpError(404, 'Design item not found');
      if (req.user.role === 'customer_service' && raw.job_created_by !== req.user.id) {
        throw new HttpError(403, 'Customer service can only update design items in jobs they created');
      }
      if (raw.archived_at || raw.job_archived_at) throw new HttpError(400, 'This item is archived and cannot be updated');
      if (req.user.role === 'designer' && raw.designer_id !== req.user.id) {
        throw new HttpError(403, 'You can only update items assigned to you');
      }
      const nextStatus = requireEnum(req.body?.status, 'Status', STATUSES);
      const remarks = optionalString(req.body?.remarks, 'Remarks', { max: 2000 });
      if (nextStatus === raw.status) throw new HttpError(400, 'Item is already in that status');
      if ((nextStatus === 'on_hold' || nextStatus === 'revision_required') && !remarks) {
        throw new HttpError(400, 'Please add a remark explaining why this item is on hold or needs revision');
      }
      if (req.user.role === 'customer_service' && nextStatus !== 'revision_required') {
        throw new HttpError(403, 'Sales representatives can only request revisions. The assigned designer must update the design status.');
      }
      const now = nowIso();
      const startDate = raw.start_date || (nextStatus === 'in_progress' ? todayLocal() : raw.start_date);
      const completedAt = nextStatus === 'completed' ? now : null;
      let productionReset = false;
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare(
          `UPDATE job_items SET status = ?, start_date = ?, completed_at = ?, remarks = ?, updated_at = ? WHERE id = ?`
        ).run(nextStatus, startDate ?? null, completedAt, remarks !== null ? remarks : raw.remarks, now, id);
        if (nextStatus !== 'completed' && raw.production_status === 'completed') {
          db.prepare(
            `UPDATE job_items SET production_status = 'pending', production_completed_at = NULL, production_completed_by = NULL WHERE id = ?`
          ).run(id);
          productionReset = true;
        }
        db.prepare(
          `INSERT INTO status_history (item_id, previous_status, new_status, designer_id, updated_by, changed_at, remarks)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(id, raw.status, nextStatus, raw.designer_id, actorUserId(req.user), now, remarks);
        audit(db, req, 'item_status_changed', 'item', id, {
          item_number: raw.item_number,
          from: raw.status,
          to: nextStatus,
          ...(productionReset ? { production_reset: true } : {}),
        });
        db.exec('COMMIT');
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // ignore
        }
        throw err;
      }
      const item = getItemById(db, id);
      if (nextStatus === 'completed') onCompleted(db, item);
      if (nextStatus === 'revision_required') onRevisionRequired(db, item);
      res.json({ item });
    })
  );

  router.post(
    '/items/:id/production',
    requireAuth,
    requireRole('admin', 'manager', 'customer_service'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const raw = db
        .prepare(
          'SELECT i.*, j.job_number, j.archived_at AS job_archived_at, j.created_by AS job_created_by FROM job_items i JOIN jobs j ON j.id = i.job_id WHERE i.id = ?'
        )
        .get(id);
      if (!raw) throw new HttpError(404, 'Design item not found');
      if (req.user.role === 'customer_service' && raw.job_created_by !== req.user.id) {
        throw new HttpError(403, 'Customer service can only update production for jobs they created');
      }
      if (raw.archived_at || raw.job_archived_at) throw new HttpError(400, 'This item is archived and cannot be updated');
      const completed = req.body?.completed;
      if (typeof completed !== 'boolean') throw new HttpError(400, 'completed must be true or false');
      const next = completed ? 'completed' : 'pending';
      if (raw.production_status === next) {
        throw new HttpError(400, completed ? 'Production is already marked finished' : 'Production is already pending');
      }
      if (completed && raw.status !== 'completed') {
        throw new HttpError(400, 'The designer must finish the design before production can be marked finished');
      }
      const now = nowIso();
      db.prepare(
        `UPDATE job_items SET production_status = ?, production_completed_at = ?, production_completed_by = ?, updated_at = ? WHERE id = ?`
      ).run(next, completed ? now : null, completed ? actorUserId(req.user) : null, now, id);
      audit(db, req, completed ? 'item_production_completed' : 'item_production_reopened', 'item', id, {
        item_number: raw.item_number,
        job_number: raw.job_number,
      });
      res.json({ item: getItemById(db, id) });
    })
  );

  router.post(
    '/items/production/bulk',
    requireAuth,
    requireRole('admin', 'manager', 'customer_service'),
    asyncHandler(async (req, res) => {
      const input = Array.isArray(req.body?.item_ids) ? req.body.item_ids : [];
      const ids = [...new Set(input.map((value) => parseId(value, 'item id')))];
      if (!ids.length) throw new HttpError(400, 'Select at least one item');
      if (ids.length > 300) throw new HttpError(400, 'Too many items in one update (maximum 300)');
      const placeholders = ids.map(() => '?').join(',');
      const rows = db
        .prepare(
          `SELECT i.id, i.item_number, i.status, i.production_status, j.job_number, j.archived_at, j.created_by
           FROM job_items i JOIN jobs j ON j.id = i.job_id
           WHERE i.id IN (${placeholders})`
        )
        .all(...ids);
      const byId = new Map(rows.map((row) => [row.id, row]));
      const now = nowIso();
      const updated = [];
      const skipped = [];
      const updateStmt = db.prepare(
        `UPDATE job_items SET production_status = 'completed', production_completed_at = ?, production_completed_by = ?, updated_at = ? WHERE id = ?`
      );
      db.exec('BEGIN');
      try {
        for (const id of ids) {
          const row = byId.get(id);
          if (!row) {
            skipped.push({ id, reason: 'not_found' });
            continue;
          }
          if (req.user.role === 'customer_service' && row.created_by !== req.user.id) {
            skipped.push({ id, reason: 'not_allowed' });
            continue;
          }
          if (row.archived_at) {
            skipped.push({ id, reason: 'archived' });
            continue;
          }
          if (row.status !== 'completed') {
            skipped.push({ id, reason: 'awaiting_design' });
            continue;
          }
          if (row.production_status === 'completed') {
            skipped.push({ id, reason: 'already_completed' });
            continue;
          }
          updateStmt.run(now, actorUserId(req.user), now, id);
          audit(db, req, 'item_production_completed', 'item', id, { item_number: row.item_number, job_number: row.job_number });
          updated.push(id);
        }
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      res.json({ updated, skipped });
    })
  );

  router.get(
    '/items/:id/history',
    requireAuth,
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const item = getItemById(db, id);
      if (!item) throw new HttpError(404, 'Design item not found');
      if (!['admin', 'manager', 'customer_service', 'designer'].includes(req.user.role)) {
        throw new HttpError(403, 'You do not have permission to view this history');
      }
      if (req.user.role === 'designer' && item.designer_id !== req.user.id) {
        throw new HttpError(403, 'You can only view the history of your own items');
      }
      if (req.user.role === 'customer_service') {
        const owner = db
          .prepare('SELECT j.created_by FROM job_items i JOIN jobs j ON j.id = i.job_id WHERE i.id = ?')
          .get(item.id);
        if (!owner || owner.created_by !== req.user.id) {
          throw new HttpError(403, 'Customer service can only view history for jobs they created');
        }
      }
      const statusHistory = db
        .prepare(
          `SELECT h.*, u.full_name AS updated_by_name, d.full_name AS designer_name
           FROM status_history h
           LEFT JOIN users u ON u.id = h.updated_by
           LEFT JOIN users d ON d.id = h.designer_id
           WHERE h.item_id = ? ORDER BY h.changed_at ASC, h.id ASC`
        )
        .all(id);
      const assignmentHistory = db
        .prepare(
          `SELECT a.*, p.full_name AS previous_designer_name, n.full_name AS new_designer_name, c.full_name AS changed_by_name
           FROM assignment_history a
           LEFT JOIN users p ON p.id = a.previous_designer_id
           LEFT JOIN users n ON n.id = a.new_designer_id
           LEFT JOIN users c ON c.id = a.changed_by
           WHERE a.item_id = ? ORDER BY a.changed_at ASC, a.id ASC`
        )
        .all(id);
      res.json({ status_history: statusHistory, assignment_history: assignmentHistory });
    })
  );

  router.post(
    '/items/:id/archive',
    requireAuth,
    requireRole('admin', 'manager'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const item = itemJob(db, id);
      if (!item) throw new HttpError(404, 'Design item not found');
      if (item.archived_at) throw new HttpError(400, 'Item is already archived');
      db.prepare('UPDATE job_items SET archived_at = ?, updated_at = ? WHERE id = ?').run(nowIso(), nowIso(), id);
      audit(db, req, 'item_archived', 'item', id, { item_number: item.item_number, job_number: item.job_number });
      res.json({ ok: true });
    })
  );

  return router;
}

module.exports = { jobRoutes };