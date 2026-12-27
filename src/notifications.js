'use strict';

const { nowIso, todayLocal, addDays } = require('./util');

const NOTIFICATION_TYPES = {
  assignment: 'New assignment',
  deadline: 'Deadline set',
  deadline_soon: 'Upcoming deadline',
  overdue: 'Overdue item',
  completed: 'Item completed',
  revision: 'Revision required',
};

function notify(db, { userIds, type, title, message = null, itemId = null, jobId = null, dedupeKey = null }) {
  const ids = [...new Set((userIds || []).filter(Boolean))];
  if (!ids.length) return;
  const insert = db.prepare(
    `INSERT OR IGNORE INTO notifications (user_id, type, title, message, item_id, job_id, is_read, dedupe_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
  );
  const now = nowIso();
  const placeholders = ids.map(() => '?').join(',');
  const active = db
    .prepare(`SELECT id FROM users WHERE id IN (${placeholders}) AND status = 'active'`)
    .all(...ids);
  for (const row of active) {
    insert.run(row.id, type, title, message, itemId, jobId, dedupeKey ? `${dedupeKey}:${row.id}` : null, now);
  }
}

function adminAndManagerIds(db) {
  return db.prepare("SELECT id FROM users WHERE role IN ('admin','manager') AND status = 'active'").all().map((r) => r.id);
}

function notifyItemEvent(db, { type, item, title, message, extraUserIds = [], dedupeKey = null }) {
  let userIds = [];
  if (type === 'assignment' || type === 'deadline' || type === 'deadline_soon' || type === 'overdue') {
    if (item.designer_id) userIds.push(item.designer_id);
    if (type === 'overdue') userIds = userIds.concat(adminAndManagerIds(db));
  } else {
    userIds = adminAndManagerIds(db);
    if (item.created_by) userIds.push(item.created_by);
  }
  userIds = userIds.concat(extraUserIds);
  notify(db, {
    userIds,
    type,
    title,
    message,
    itemId: item.id,
    jobId: item.job_id,
    dedupeKey,
  });
}

function itemLabel(item) {
  return `${item.item_number} — ${item.name}`;
}

function creatorName(db, createdBy) {
  if (!createdBy) return null;
  const row = db.prepare('SELECT full_name FROM users WHERE id = ?').get(createdBy);
  return row ? row.full_name : null;
}

/** Creates notifications when an item is assigned / reassigned. */
function onAssignment(db, item, previousDesignerId = null) {
  if (!item.designer_id || item.designer_id === previousDesignerId) return;
  const salesRep = creatorName(db, item.created_by);
  notifyItemEvent(db, {
    type: 'assignment',
    item,
    title: 'New design item assigned',
    message: `${itemLabel(item)} (${item.job_number}) was assigned to you${salesRep ? ` by ${salesRep}` : ''}.`,
  });
}

/** Creates a single notification when a job is assigned to a designer. */
function onJobAssignment(db, job, previousDesignerId = null) {
  if (!job.designer_id || job.designer_id === previousDesignerId) return;
  const salesRep = creatorName(db, job.created_by);
  notify(db, {
    userIds: [job.designer_id],
    type: 'assignment',
    title: 'New job assigned',
    message: `${job.job_number} — ${job.name} was assigned to you${salesRep ? ` by ${salesRep}` : ''}.`,
    jobId: job.id,
  });
}

function onJobDeadlineChange(db, job) {
  if (!job.designer_id || !job.deadline) return;
  notify(db, {
    userIds: [job.designer_id],
    type: 'deadline',
    title: 'Job deadline updated',
    message: `${job.job_number} — ${job.name} is now due ${job.deadline}.`,
    jobId: job.id,
  });
}

function onDeadlineChange(db, item, changed) {
  if (!item.designer_id || !changed || !item.deadline) return;
  notifyItemEvent(db, {
    type: 'deadline',
    item,
    title: 'Deadline set for your item',
    message: `${itemLabel(item)} (${item.job_number}) is due ${item.deadline}.`,
  });
}

function onCompleted(db, item) {
  notifyItemEvent(db, {
    type: 'completed',
    item,
    title: 'Design item completed',
    message: `${itemLabel(item)} (${item.job_number}) was marked completed.`,
  });
}

function onRevisionRequired(db, item) {
  notifyItemEvent(db, {
    type: 'revision',
    item,
    title: 'Revision required on design item',
    message: `${itemLabel(item)} (${item.job_number}) requires revision.`,
  });
}

/** Creates upcoming-deadline and overdue alerts. Safe to call repeatedly (deduped). */
function sweepDeadlines(db) {
  const settings = db.prepare("SELECT value FROM settings WHERE key = 'upcoming_days'").get();
  const upcomingDays = Math.min(30, Math.max(1, Number.parseInt(settings?.value ?? '2', 10) || 2));
  const today = todayLocal();
  const horizon = addDays(today, upcomingDays);
  const upcoming = db
    .prepare(
      `SELECT i.*, j.job_number FROM job_items i JOIN jobs j ON j.id = i.job_id
       WHERE i.archived_at IS NULL AND j.archived_at IS NULL
         AND i.status <> 'completed' AND i.deadline IS NOT NULL
         AND i.deadline >= ? AND i.deadline <= ?`
    )
    .all(today, horizon);
  for (const item of upcoming) {
    notifyItemEvent(db, {
      type: 'deadline_soon',
      item,
      title: 'Upcoming deadline',
      message: `${itemLabel(item)} (${item.job_number}) is due ${item.deadline}.`,
      dedupeKey: `deadline_soon:${item.id}:${item.deadline}`,
    });
  }
  const overdue = db
    .prepare(
      `SELECT i.*, j.job_number FROM job_items i JOIN jobs j ON j.id = i.job_id
       WHERE i.archived_at IS NULL AND j.archived_at IS NULL
         AND i.status <> 'completed' AND i.deadline IS NOT NULL AND i.deadline < ?`
    )
    .all(today);
  for (const item of overdue) {
    notifyItemEvent(db, {
      type: 'overdue',
      item,
      title: 'Overdue design item',
      message: `${itemLabel(item)} (${item.job_number}) was due ${item.deadline}.`,
      dedupeKey: `overdue:${item.id}`,
    });
  }
}

module.exports = {
  notify,
  onAssignment,
  onJobAssignment,
  onJobDeadlineChange,
  onDeadlineChange,
  onCompleted,
  onRevisionRequired,
  sweepDeadlines,
  adminAndManagerIds,
  NOTIFICATION_TYPES,
};