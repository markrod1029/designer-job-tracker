'use strict';

const {
  todayLocal,
  addDays,
  daysBetween,
  businessDaysBetween,
  startOfLocalDateIso,
  endOfLocalDateIso,
  localDateOfIso,
  localTimeOf,
  escapeLike,
} = require('./util');

const ITEM_FROM = `
  FROM job_items i
  JOIN jobs j ON j.id = i.job_id
  LEFT JOIN users u ON u.id = i.designer_id
  LEFT JOIN users pc ON pc.id = i.production_completed_by
  LEFT JOIN users cu ON cu.id = j.created_by`;

const ITEM_COLUMNS = `
  i.*, j.job_number, j.name AS job_name, j.customer_company,
  j.priority AS job_priority, u.full_name AS designer_name,
  pc.full_name AS production_completed_by_name,
  cu.full_name AS created_by_name`;

function likeParams(term) {
  const t = `%${escapeLike(term)}%`;
  return [t, t, t, t, t, t];
}

function buildItemFilters(filters = {}, { dateColumn = 'i.date_received', applyStatus = true } = {}) {
  const where = ['i.archived_at IS NULL', 'j.archived_at IS NULL'];
  const params = [];
  if (filters.designerId) {
    where.push('i.designer_id = ?');
    params.push(filters.designerId);
  }
  if (filters.createdBy) {
    where.push('j.created_by = ?');
    params.push(filters.createdBy);
  }
  if (filters.priority) {
    where.push('i.priority = ?');
    params.push(filters.priority);
  }
  if (applyStatus && filters.status) {
    where.push('i.status = ?');
    params.push(filters.status);
  }
  if (filters.customer) {
    where.push("j.customer_company LIKE ? ESCAPE '\\'");
    params.push(`%${escapeLike(filters.customer)}%`);
  }
  if (filters.from) {
    where.push(`${dateColumn} >= ?`);
    params.push(filters.from);
  }
  if (filters.to) {
    where.push(`${dateColumn} <= ?`);
    params.push(filters.to);
  }
  if (filters.overdueOnly) {
    where.push("i.status <> 'completed' AND i.deadline IS NOT NULL AND i.deadline < ?");
    params.push(todayLocal());
  }
  if (filters.production) {
    where.push('i.production_status = ?');
    params.push(filters.production);
  }
  if (filters.productionOverdue) {
    where.push("i.production_status <> 'completed' AND i.production_deadline IS NOT NULL AND i.production_deadline < ?");
    params.push(todayLocal());
  }
  if (filters.search) {
    where.push(
      `(i.name LIKE ? ESCAPE '\\' OR i.item_number LIKE ? ESCAPE '\\' OR j.job_number LIKE ? ESCAPE '\\'
        OR j.name LIKE ? ESCAPE '\\' OR j.customer_company LIKE ? ESCAPE '\\' OR u.full_name LIKE ? ESCAPE '\\')`
    );
    params.push(...likeParams(filters.search));
  }
  return { where, params };
}

function decorateItem(row) {
  if (!row) return row;
  const today = todayLocal();
  const isCompleted = row.status === 'completed';
  const completionLocalDate = localDateOfIso(row.completed_at);
  return {
    ...row,
    is_overdue: Boolean(row.deadline && !isCompleted && row.deadline < today),
    is_production_overdue: Boolean(row.production_deadline && row.production_status !== 'completed' && row.production_deadline < today),
    days_pending: !isCompleted && row.date_received ? Math.max(0, daysBetween(row.date_received, today)) : null,
    working_days: isCompleted ? businessDaysBetween(row.date_received, completionLocalDate) : null,
    cost: row.cost === null || row.cost === undefined ? null : Number(row.cost),
  };
}

function getItemById(db, id) {
  const row = db.prepare(`SELECT ${ITEM_COLUMNS} ${ITEM_FROM} WHERE i.id = ?`).get(id);
  return row ? decorateItem(row) : null;
}

function listItems(db, filters = {}) {
  const { where, params } = buildItemFilters(filters);
  return db
    .prepare(`SELECT ${ITEM_COLUMNS} ${ITEM_FROM} WHERE ${where.join(' AND ')} ORDER BY i.id DESC`)
    .all(...params)
    .map(decorateItem);
}

function productionJobs(db, filters = {}) {
  const today = todayLocal();
  const where = ['i.archived_at IS NULL', 'j.archived_at IS NULL'];
  const params = [];
  if (filters.stage === 'design') {
    where.push("i.status <> 'completed'");
    where.push(
      "NOT EXISTS (SELECT 1 FROM job_items c WHERE c.job_id = j.id AND c.archived_at IS NULL AND c.status = 'completed')"
    );
  } else if (filters.stage !== 'all') {
    where.push("i.status = 'completed'");
    if (filters.production === 'pending') {
      where.push("i.production_status <> 'completed'");
    } else if (filters.production === 'completed') {
      where.push("i.production_status = 'completed'");
    }
    if (filters.productionOverdue) {
      where.push("i.production_status <> 'completed' AND i.production_deadline IS NOT NULL AND i.production_deadline < ?");
      params.push(today);
    }
  }
  if (filters.createdBy) {
    where.push('j.created_by = ?');
    params.push(filters.createdBy);
  }
  if (filters.designerId) {
    where.push('i.designer_id = ?');
    params.push(filters.designerId);
  }
  if (filters.customer) {
    where.push("j.customer_company LIKE ? ESCAPE '\\'");
    params.push(`%${escapeLike(filters.customer)}%`);
  }
  if (filters.due) {
    where.push('j.production_deadline = ?');
    params.push(filters.due);
  }
  if (filters.search) {
    where.push(
      `(i.name LIKE ? ESCAPE '\\' OR i.item_number LIKE ? ESCAPE '\\' OR j.job_number LIKE ? ESCAPE '\\'
        OR j.name LIKE ? ESCAPE '\\' OR j.customer_company LIKE ? ESCAPE '\\' OR u.full_name LIKE ? ESCAPE '\\')`
    );
    params.push(...likeParams(filters.search));
  }

  const jobIds = db
    .prepare(`SELECT DISTINCT j.id FROM job_items i JOIN jobs j ON j.id = i.job_id LEFT JOIN users u ON u.id = i.designer_id WHERE ${where.join(' AND ')}`)
    .all(...params)
    .map((row) => row.id);
  if (!jobIds.length) return { jobs: [], summary: { jobs: 0, awaiting: 0, finished: 0, overdue: 0, design_pending: 0 } };

  const placeholders = jobIds.map(() => '?').join(',');
  let orderBy = 'ORDER BY (j.production_deadline IS NULL) ASC, j.production_deadline ASC, j.id DESC';
  if (filters.sort === 'due_desc') {
    orderBy = 'ORDER BY (j.production_deadline IS NULL) ASC, j.production_deadline DESC, j.id DESC';
  } else if (filters.sort === 'newest') {
    orderBy = 'ORDER BY j.id DESC';
  }
  const jobRows = db
    .prepare(
      `SELECT j.*, cu.full_name AS created_by_name, du.full_name AS designer_name
       FROM jobs j
       LEFT JOIN users cu ON cu.id = j.created_by
       LEFT JOIN users du ON du.id = j.designer_id
       WHERE j.id IN (${placeholders})
       ${orderBy}`
    )
    .all(...jobIds);
  const items = db
    .prepare(`SELECT ${ITEM_COLUMNS} ${ITEM_FROM} WHERE i.archived_at IS NULL AND i.job_id IN (${placeholders}) ORDER BY i.id`)
    .all(...jobIds)
    .map(decorateItem);

  const itemsByJob = new Map();
  for (const item of items) {
    if (!itemsByJob.has(item.job_id)) itemsByJob.set(item.job_id, []);
    itemsByJob.get(item.job_id).push(item);
  }

  const summary = { jobs: jobRows.length, awaiting: 0, finished: 0, overdue: 0, design_pending: 0 };
  const jobs = jobRows.map((job) => {
    const jobItems = itemsByJob.get(job.id) || [];
    const designDone = jobItems.filter((i) => i.status === 'completed');
    summary.design_pending += jobItems.length - designDone.length;
    for (const item of designDone) {
      if (item.production_status === 'completed') summary.finished += 1;
      else summary.awaiting += 1;
      if (item.is_production_overdue) summary.overdue += 1;
    }
    return {
      ...job,
      items: jobItems,
      progress: {
        total: jobItems.length,
        design_completed: designDone.length,
        production_completed: designDone.filter((i) => i.production_status === 'completed').length,
      },
    };
  });
  return { jobs, summary };
}

function finishedJobs(db, filters = {}) {
  const completedAt = `(SELECT MAX(fi.completed_at) FROM job_items fi WHERE fi.job_id = j.id AND fi.archived_at IS NULL)`;
  const where = [
    'j.archived_at IS NULL',
    "EXISTS (SELECT 1 FROM job_items fi WHERE fi.job_id = j.id AND fi.archived_at IS NULL)",
    "NOT EXISTS (SELECT 1 FROM job_items fi WHERE fi.job_id = j.id AND fi.archived_at IS NULL AND fi.status <> 'completed')",
  ];
  const params = [];
  if (filters.designerId) {
    where.push('j.designer_id = ?');
    params.push(filters.designerId);
  }
  if (filters.createdBy) {
    where.push('j.created_by = ?');
    params.push(filters.createdBy);
  }
  if (filters.customer) {
    where.push("j.customer_company LIKE ? ESCAPE '\\'");
    params.push(`%${escapeLike(filters.customer)}%`);
  }
  if (filters.from) {
    where.push(`${completedAt} >= ?`);
    params.push(startOfLocalDateIso(filters.from));
  }
  if (filters.to) {
    where.push(`${completedAt} < ?`);
    params.push(endOfLocalDateIso(filters.to));
  }
  if (filters.search) {
    where.push(
      `(j.job_number LIKE ? ESCAPE '\\' OR j.name LIKE ? ESCAPE '\\' OR j.customer_company LIKE ? ESCAPE '\\'
        OR du.full_name LIKE ? ESCAPE '\\'
        OR EXISTS (SELECT 1 FROM job_items si WHERE si.job_id = j.id AND si.archived_at IS NULL AND si.name LIKE ? ESCAPE '\\'))`
    );
    params.push(...likeParams(filters.search).slice(0, 5));
  }

  const jobRows = db
    .prepare(
      `SELECT j.*, cu.full_name AS created_by_name, du.full_name AS designer_name, ${completedAt} AS completed_at
       FROM jobs j
       LEFT JOIN users cu ON cu.id = j.created_by
       LEFT JOIN users du ON du.id = j.designer_id
       WHERE ${where.join(' AND ')}
       ORDER BY ${completedAt} DESC, j.id DESC`
    )
    .all(...params);
  if (!jobRows.length) return { jobs: [], summary: { jobs: 0, items: 0 } };

  const placeholders = jobRows.map(() => '?').join(',');
  const items = db
    .prepare(`SELECT ${ITEM_COLUMNS} ${ITEM_FROM} WHERE i.archived_at IS NULL AND i.job_id IN (${placeholders}) ORDER BY i.id`)
    .all(...jobRows.map((job) => job.id))
    .map(decorateItem);
  const itemsByJob = new Map();
  for (const item of items) {
    if (!itemsByJob.has(item.job_id)) itemsByJob.set(item.job_id, []);
    itemsByJob.get(item.job_id).push(item);
  }

  return {
    jobs: jobRows.map((job) => ({ ...job, items: itemsByJob.get(job.id) || [] })),
    summary: { jobs: jobRows.length, items: items.length },
  };
}

function jobStatus(items) {
  if (!items.length) return 'pending';
  if (items.every((it) => it.status === 'completed')) return 'completed';
  const today = todayLocal();
  if (items.some((it) => it.status !== 'completed' && it.deadline && it.deadline < today)) return 'overdue';
  if (items.some((it) => it.status === 'in_progress' || it.status === 'completed')) return 'in_progress';
  if (items.some((it) => it.status === 'revision_required')) return 'revision_required';
  if (items.some((it) => it.status === 'on_hold')) return 'on_hold';
  return 'pending';
}

function jobsWithStatus(db, filters = {}) {
  const where = ['j.archived_at IS NULL'];
  const params = [];
  if (filters.customer) {
    where.push("j.customer_company LIKE ? ESCAPE '\\'");
    params.push(`%${escapeLike(filters.customer)}%`);
  }
  if (filters.from) {
    where.push('j.date_received >= ?');
    params.push(filters.from);
  }
  if (filters.to) {
    where.push('j.date_received <= ?');
    params.push(filters.to);
  }
  if (filters.search) {
    where.push("(j.job_number LIKE ? ESCAPE '\\' OR j.name LIKE ? ESCAPE '\\' OR j.customer_company LIKE ? ESCAPE '\\')");
    const t = `%${escapeLike(filters.search)}%`;
    params.push(t, t, t);
  }
  if (filters.designerId) {
    where.push('j.designer_id = ?');
    params.push(filters.designerId);
  }
  if (filters.createdBy) {
    where.push('j.created_by = ?');
    params.push(filters.createdBy);
  }
  if (filters.priority || filters.status) {
    const sub = ['i.job_id = j.id', 'i.archived_at IS NULL'];
    if (filters.priority) {
      sub.push('i.priority = ?');
      params.push(filters.priority);
    }
    if (filters.status) {
      sub.push('i.status = ?');
      params.push(filters.status);
    }
    where.push(`EXISTS (SELECT 1 FROM job_items i WHERE ${sub.join(' AND ')})`);
  }
  const jobs = db
    .prepare(
      `SELECT j.*, cu.full_name AS created_by_name, du.full_name AS designer_name,
        (SELECT COUNT(*) FROM job_items i WHERE i.job_id = j.id AND i.archived_at IS NULL) AS item_count
       FROM jobs j
       LEFT JOIN users cu ON cu.id = j.created_by
       LEFT JOIN users du ON du.id = j.designer_id
       WHERE ${where.join(' AND ')}
       ORDER BY j.date_received DESC, j.id DESC`
    )
    .all(...params);
  const itemStmt = db.prepare('SELECT status, deadline FROM job_items WHERE job_id = ? AND archived_at IS NULL');
  return jobs.map((job) => ({ ...job, overall_status: jobStatus(itemStmt.all(job.id)) }));
}

function dashboard(db, filters = {}) {
  const today = todayLocal();
  const { where, params } = buildItemFilters(filters);
  const whereSql = where.join(' AND ');
  const base = db.prepare(`SELECT ${ITEM_COLUMNS} ${ITEM_FROM} WHERE ${whereSql}`).all(...params);

  const stats = {
    total_jobs: 0,
    total_items: base.length,
    pending_items: 0,
    in_progress_items: 0,
    completed_items: 0,
    on_hold_items: 0,
    revision_items: 0,
    overdue_items: 0,
    received_today: 0,
    completed_today: 0,
  };
  const jobIds = new Set();
  for (const item of base) {
    jobIds.add(item.job_id);
    if (item.status === 'pending') stats.pending_items += 1;
    if (item.status === 'in_progress') stats.in_progress_items += 1;
    if (item.status === 'completed') stats.completed_items += 1;
    if (item.status === 'on_hold') stats.on_hold_items += 1;
    if (item.status === 'revision_required') stats.revision_items += 1;
    if (item.status !== 'completed' && item.deadline && item.deadline < today) stats.overdue_items += 1;
    if (item.date_received === today) stats.received_today += 1;
  }
  stats.total_jobs = jobIds.size;

  const todayCompleted = db
    .prepare(
      `SELECT h.item_id, COALESCE(h.designer_id, i.designer_id) AS designer_id
       FROM status_history h
       JOIN job_items i ON i.id = h.item_id
       JOIN jobs j ON j.id = i.job_id
       WHERE h.new_status = 'completed' AND h.changed_at >= ? AND h.changed_at < ?
         AND i.archived_at IS NULL AND j.archived_at IS NULL
         ${filters.designerId ? 'AND COALESCE(h.designer_id, i.designer_id) = ?' : ''}
         ${filters.priority ? 'AND i.priority = ?' : ''}
         ${filters.createdBy ? 'AND j.created_by = ?' : ''}`
    )
    .all(
      startOfLocalDateIso(today),
      endOfLocalDateIso(today),
      ...(filters.designerId ? [filters.designerId] : []),
      ...(filters.priority ? [filters.priority] : []),
      ...(filters.createdBy ? [filters.createdBy] : [])
    );
  stats.completed_today = new Set(todayCompleted.map((r) => r.item_id)).size;

  const workloadRows = db
    .prepare(
      `SELECT i.designer_id,
              COALESCE(u.full_name, 'Unassigned') AS designer_name,
              COUNT(*) AS assigned,
              SUM(CASE WHEN i.status = 'pending' THEN 1 ELSE 0 END) AS pending,
              SUM(CASE WHEN i.status = 'in_progress' THEN 1 ELSE 0 END) AS in_progress,
              SUM(CASE WHEN i.status = 'completed' THEN 1 ELSE 0 END) AS completed,
              SUM(CASE WHEN i.status = 'on_hold' THEN 1 ELSE 0 END) AS on_hold,
              SUM(CASE WHEN i.status = 'revision_required' THEN 1 ELSE 0 END) AS revision,
              SUM(CASE WHEN i.status <> 'completed' AND i.deadline IS NOT NULL AND i.deadline < ? THEN 1 ELSE 0 END) AS overdue
       FROM job_items i JOIN jobs j ON j.id = i.job_id LEFT JOIN users u ON u.id = i.designer_id
       WHERE ${whereSql}
       GROUP BY i.designer_id
       ORDER BY assigned DESC`
    )
    .all(today, ...params)
    .map((r) => ({
      ...r,
      assigned: Number(r.assigned),
      pending: Number(r.pending),
      in_progress: Number(r.in_progress),
      completed: Number(r.completed),
      on_hold: Number(r.on_hold),
      revision: Number(r.revision),
      overdue: Number(r.overdue),
      is_unassigned: r.designer_id === null,
    }));

  const designerFilterSql = filters.designerId ? 'AND COALESCE(h.designer_id, i.designer_id) = ?' : '';
  const designerFilterParams = filters.designerId ? [filters.designerId] : [];
  const createdByFilterSql = filters.createdBy ? 'AND j.created_by = ?' : '';
  const createdByFilterParams = filters.createdBy ? [filters.createdBy] : [];
  const completionEvents = db
    .prepare(
      `SELECT h.item_id, h.changed_at
       FROM status_history h
       JOIN job_items i ON i.id = h.item_id
       JOIN jobs j ON j.id = i.job_id
       WHERE h.new_status = 'completed' AND i.archived_at IS NULL AND j.archived_at IS NULL
         ${designerFilterSql} ${createdByFilterSql} AND h.changed_at >= ?`
    )
    .all(...designerFilterParams, ...createdByFilterParams, startOfLocalDateIso(addDays(today, -370)));

  const daily = [];
  for (let i = 13; i >= 0; i -= 1) {
    const day = addDays(today, -i);
    daily.push({ key: day, label: day.slice(5), value: 0 });
  }
  const weeklyMap = new Map();
  for (let i = 7; i >= 0; i -= 1) {
    const ref = addDays(today, -i * 7);
    const d = new Date(`${ref}T00:00:00`);
    const dow = (d.getDay() + 6) % 7;
    const monday = addDays(ref, -dow);
    weeklyMap.set(monday, { key: monday, label: monday.slice(5), value: 0 });
  }
  const monthly = [];
  const nowDate = new Date(`${today}T00:00:00`);
  for (let i = 5; i >= 0; i -= 1) {
    const d = new Date(nowDate.getFullYear(), nowDate.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    monthly.push({ key, label: d.toLocaleString('en-US', { month: 'short', year: 'numeric' }), value: 0 });
  }
  for (const ev of completionEvents) {
    const localDate = localDateOfIso(ev.changed_at);
    if (!localDate) continue;
    const d = daily.find((x) => x.key === localDate);
    if (d) d.value += 1;
    const dt = new Date(`${localDate}T00:00:00`);
    const weekKey = addDays(localDate, -((dt.getDay() + 6) % 7));
    const w = weeklyMap.get(weekKey);
    if (w) w.value += 1;
    const monthKey = localDate.slice(0, 7);
    const m = monthly.find((x) => x.key === monthKey);
    if (m) m.value += 1;
  }

  return {
    stats,
    workload: workloadRows,
    charts: {
      daily,
      weekly: [...weeklyMap.values()],
      monthly,
      designer_comparison: workloadRows
        .filter((r) => !r.is_unassigned)
        .map((r) => ({ label: r.designer_name, assigned: r.assigned, completed: r.completed })),
    },
    generated_at: new Date().toISOString(),
  };
}

function pendingItems(db, filters = {}) {
  const where = ['i.archived_at IS NULL', 'j.archived_at IS NULL', "i.status <> 'completed'"];
  const params = [];
  if (filters.designerId) {
    where.push('i.designer_id = ?');
    params.push(filters.designerId);
  }
  if (filters.status) {
    where.push('i.status = ?');
    params.push(filters.status);
  }
  if (filters.priority) {
    where.push('i.priority = ?');
    params.push(filters.priority);
  }
  if (filters.customer) {
    where.push("j.customer_company LIKE ? ESCAPE '\\'");
    params.push(`%${escapeLike(filters.customer)}%`);
  }
  if (filters.from) {
    where.push('i.date_received >= ?');
    params.push(filters.from);
  }
  if (filters.to) {
    where.push('i.date_received <= ?');
    params.push(filters.to);
  }
  if (filters.overdueOnly) {
    where.push("i.deadline IS NOT NULL AND i.deadline < ?");
    params.push(todayLocal());
  }
  if (filters.search) {
    where.push(
      `(i.name LIKE ? ESCAPE '\\' OR i.item_number LIKE ? ESCAPE '\\' OR j.job_number LIKE ? ESCAPE '\\'
        OR j.name LIKE ? ESCAPE '\\' OR j.customer_company LIKE ? ESCAPE '\\' OR u.full_name LIKE ? ESCAPE '\\')`
    );
    params.push(...likeParams(filters.search));
  }
  const rows = db
    .prepare(
      `SELECT ${ITEM_COLUMNS} ${ITEM_FROM}
       WHERE ${where.join(' AND ')}
       ORDER BY (i.deadline IS NULL), i.deadline ASC, i.id ASC`
    )
    .all(...params)
    .map(decorateItem);
  return {
    items: rows,
    summary: {
      total: rows.length,
      overdue: rows.filter((r) => r.is_overdue).length,
    },
  };
}

function completedItems(db, filters = {}) {
  const where = ['i.archived_at IS NULL', 'j.archived_at IS NULL', "i.status = 'completed'"];
  const params = [];
  if (filters.designerId) {
    where.push('i.designer_id = ?');
    params.push(filters.designerId);
  }
  if (filters.priority) {
    where.push('i.priority = ?');
    params.push(filters.priority);
  }
  if (filters.customer) {
    where.push("j.customer_company LIKE ? ESCAPE '\\'");
    params.push(`%${escapeLike(filters.customer)}%`);
  }
  if (filters.from) {
    where.push('i.completed_at >= ?');
    params.push(startOfLocalDateIso(filters.from));
  }
  if (filters.to) {
    where.push('i.completed_at < ?');
    params.push(endOfLocalDateIso(filters.to));
  }
  if (filters.search) {
    where.push(
      `(i.name LIKE ? ESCAPE '\\' OR i.item_number LIKE ? ESCAPE '\\' OR j.job_number LIKE ? ESCAPE '\\'
        OR j.name LIKE ? ESCAPE '\\' OR j.customer_company LIKE ? ESCAPE '\\' OR u.full_name LIKE ? ESCAPE '\\')`
    );
    params.push(...likeParams(filters.search));
  }
  const rows = db
    .prepare(
      `SELECT ${ITEM_COLUMNS} ${ITEM_FROM}
       WHERE ${where.join(' AND ')}
       ORDER BY i.completed_at DESC`
    )
    .all(...params)
    .map(decorateItem);
  return { items: rows, summary: { total: rows.length } };
}

function dailyReport(db, date, filters = {}) {
  const startIso = startOfLocalDateIso(date);
  const endIso = endOfLocalDateIso(date);
  const designerParam = filters.designerId || null;
  const eventDesignerExpr = 'COALESCE(h.designer_id, i.designer_id)';

  function statusEvents(newStatus) {
    const where = [
      'h.new_status = ?',
      'h.changed_at >= ?',
      'h.changed_at < ?',
      'i.archived_at IS NULL',
      'j.archived_at IS NULL',
    ];
    const params = [newStatus, startIso, endIso];
    if (designerParam) {
      where.push(`${eventDesignerExpr} = ?`);
      params.push(designerParam);
    }
    if (filters.priority) {
      where.push('i.priority = ?');
      params.push(filters.priority);
    }
    if (filters.status) {
      where.push('h.new_status = ?');
      params.push(filters.status);
    }
    if (filters.createdBy) {
      where.push('j.created_by = ?');
      params.push(filters.createdBy);
    }
    return db
      .prepare(
        `SELECT h.id, h.changed_at, h.previous_status, h.new_status, h.remarks,
                i.id AS item_id, i.item_number, i.name AS item_name, i.deadline, i.priority,
                j.id AS job_id, j.job_number, j.name AS job_name, j.customer_company,
                u.full_name AS designer_name
         FROM status_history h
         JOIN job_items i ON i.id = h.item_id
         JOIN jobs j ON j.id = i.job_id
         LEFT JOIN users u ON u.id = ${eventDesignerExpr}
         WHERE ${where.join(' AND ')}
         ORDER BY h.changed_at DESC`
      )
      .all(...params);
  }

  const started = statusEvents('in_progress').filter((e) => e.previous_status !== 'in_progress');
  const completed = statusEvents('completed');
  const onHold = statusEvents('on_hold');
  const revision = statusEvents('revision_required');

  const newJobs = db
    .prepare(
      `SELECT j.id, j.job_number, j.name, j.customer_company, j.priority, j.deadline, j.created_at,
              (SELECT COUNT(*) FROM job_items i WHERE i.job_id = j.id AND i.archived_at IS NULL) AS item_count
       FROM jobs j
       WHERE j.date_received = ? AND j.archived_at IS NULL
         ${filters.createdBy ? 'AND j.created_by = ?' : ''}
       ORDER BY j.id DESC`
    )
    .all(...(filters.createdBy ? [date, filters.createdBy] : [date]));

  const newItemWhere = ['i.date_received = ?', 'i.archived_at IS NULL', 'j.archived_at IS NULL'];
  const newItemParams = [date];
  if (designerParam) {
    newItemWhere.push('i.designer_id = ?');
    newItemParams.push(designerParam);
  }
  if (filters.priority) {
    newItemWhere.push('i.priority = ?');
    newItemParams.push(filters.priority);
  }
  if (filters.status) {
    newItemWhere.push('i.status = ?');
    newItemParams.push(filters.status);
  }
  if (filters.createdBy) {
    newItemWhere.push('j.created_by = ?');
    newItemParams.push(filters.createdBy);
  }
  const newItems = db
    .prepare(
      `SELECT ${ITEM_COLUMNS} ${ITEM_FROM}
       WHERE ${newItemWhere.join(' AND ')}
       ORDER BY i.id DESC`
    )
    .all(...newItemParams)
    .map(decorateItem);

  // As-of-date status: the latest historical status on or before the end of the selected date.
  const asOfSql = `
    SELECT ${ITEM_COLUMNS},
      COALESCE((SELECT h2.new_status FROM status_history h2
                WHERE h2.item_id = i.id AND h2.changed_at < ?
                ORDER BY h2.changed_at DESC, h2.id DESC LIMIT 1), 'pending') AS status_asof
    ${ITEM_FROM}
    WHERE i.archived_at IS NULL AND j.archived_at IS NULL
      AND i.created_at < ? AND i.date_received <= ?`;
  const asOfParams = [endIso, endIso, date];
  if (designerParam) {
    asOfParams.push(designerParam);
  }
  if (filters.priority) {
    asOfParams.push(filters.priority);
  }
  if (filters.createdBy) {
    asOfParams.push(filters.createdBy);
  }
  let asOfSqlFull = asOfSql;
  if (designerParam) asOfSqlFull += ' AND i.designer_id = ?';
  if (filters.priority) asOfSqlFull += ' AND i.priority = ?';
  if (filters.createdBy) asOfSqlFull += ' AND j.created_by = ?';
  asOfSqlFull += ' ORDER BY (i.deadline IS NULL), i.deadline ASC';
  const asOfRows = db.prepare(asOfSqlFull).all(...asOfParams).map((row) => {
    const decorated = decorateItem({ ...row, status: row.status_asof, completed_at: null });
    return {
      ...row,
      ...decorated,
      status: row.status_asof,
      is_overdue: Boolean(row.deadline && row.status_asof !== 'completed' && row.deadline < date),
      days_pending: row.status_asof === 'completed' ? null : Math.max(0, daysBetween(row.date_received, date)),
    };
  });

  let pendingAsOf = asOfRows.filter((r) => r.status_asof === 'pending');
  let overdueAsOf = asOfRows.filter(
    (r) => r.status_asof !== 'completed' && r.deadline && r.deadline < date
  );
  if (filters.status === 'pending') {
    pendingAsOf = pendingAsOf;
  } else if (filters.status) {
    pendingAsOf = pendingAsOf.filter((r) => r.status_asof === filters.status);
  }

  const activity = [];
  for (const e of started) {
    activity.push({
      time: localTimeOf(e.changed_at),
      sort: e.changed_at,
      type: 'started',
      ...e,
      status: 'in_progress',
    });
  }
  for (const e of completed) {
    activity.push({ time: localTimeOf(e.changed_at), sort: e.changed_at, type: 'completed', ...e, status: 'completed' });
  }
  for (const e of onHold) {
    activity.push({ time: localTimeOf(e.changed_at), sort: e.changed_at, type: 'on_hold', ...e, status: 'on_hold' });
  }
  for (const e of revision) {
    activity.push({
      time: localTimeOf(e.changed_at),
      sort: e.changed_at,
      type: 'revision',
      ...e,
      status: 'revision_required',
    });
  }
  for (const e of newItems) {
    activity.push({
      time: localTimeOf(e.created_at),
      sort: e.created_at,
      type: 'new_item',
      item_name: e.name,
      item_id: e.id,
      job_id: e.job_id,
      item_number: e.item_number,
      job_number: e.job_number,
      job_name: e.job_name,
      customer_company: e.customer_company,
      designer_name: e.designer_name,
      deadline: e.deadline,
      priority: e.priority,
      remarks: e.remarks,
      status: 'pending',
    });
  }
  for (const e of newJobs) {
    activity.push({
      time: localTimeOf(e.created_at),
      sort: e.created_at,
      type: 'new_job',
      job_id: e.id,
      job_number: e.job_number,
      job_name: e.name,
      customer_company: e.customer_company,
      designer_name: null,
      deadline: e.deadline,
      priority: e.priority,
      item_name: null,
      remarks: null,
      status: 'pending',
    });
  }
  activity.sort((a, b) => (a.sort < b.sort ? 1 : a.sort > b.sort ? -1 : 0));

  return {
    date,
    counts: {
      new_jobs: newJobs.length,
      new_items: newItems.length,
      started: started.length,
      completed: completed.length,
      pending: pendingAsOf.length,
      overdue: overdueAsOf.length,
      on_hold: onHold.length,
      revision: revision.length,
    },
    new_jobs: newJobs,
    new_items: newItems,
    pending_items: pendingAsOf.slice(0, 300),
    overdue_items: overdueAsOf.slice(0, 300),
    activity: activity.slice(0, 500),
  };
}

function startOfWeek(dateStr) {
  const d = new Date(`${dateStr}T00:00:00`);
  return addDays(dateStr, -((d.getDay() + 6) % 7));
}

function performanceReport(db, { from, to, period = 'daily', designerId = null }) {
  const designers = db
    .prepare("SELECT id, full_name, status FROM users WHERE role = 'designer'" + (designerId ? ' AND id = ?' : '') + ' ORDER BY full_name')
    .all(...(designerId ? [designerId] : []));

  const itemRows = db
    .prepare(
      `SELECT i.id, i.designer_id, i.status, i.date_received, i.deadline, i.priority
       FROM job_items i JOIN jobs j ON j.id = i.job_id
       WHERE i.archived_at IS NULL AND j.archived_at IS NULL
         AND i.date_received >= ? AND i.date_received <= ?`
    )
    .all(from, to);

  const completionRows = db
    .prepare(
      `SELECT h.item_id, h.changed_at, COALESCE(h.designer_id, i.designer_id) AS designer_id, i.date_received, i.priority
       FROM status_history h JOIN job_items i ON i.id = h.item_id JOIN jobs j ON j.id = i.job_id
       WHERE h.new_status = 'completed' AND h.changed_at >= ? AND h.changed_at < ?
         AND i.archived_at IS NULL AND j.archived_at IS NULL
       ORDER BY h.changed_at ASC`
    )
    .all(startOfLocalDateIso(from), endOfLocalDateIso(to));

  const buckets = [];
  if (period === 'monthly') {
    for (let d = new Date(`${from.slice(0, 7)}-01T00:00:00`); ; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      if (key > to.slice(0, 7)) break;
      buckets.push({ key, label: d.toLocaleString('en-US', { month: 'short', year: 'numeric' }), value: 0 });
      if (buckets.length > 120) break;
    }
  } else if (period === 'weekly') {
    let key = startOfWeek(from);
    for (let guard = 0; key <= to && guard < 120; guard += 1) {
      buckets.push({ key, label: key.slice(5), value: 0 });
      key = addDays(key, 7);
    }
  } else {
    let key = from;
    for (let guard = 0; key <= to && guard < 400; guard += 1) {
      buckets.push({ key, label: key.slice(5), value: 0 });
      key = addDays(key, 1);
    }
  }

  const byDesigner = new Map();
  for (const designer of designers) {
    byDesigner.set(designer.id, {
      designer_id: designer.id,
      designer_name: designer.full_name,
      designer_status: designer.status,
      assigned: 0,
      completed: 0,
      pending: 0,
      in_progress: 0,
      on_hold: 0,
      revision: 0,
      overdue: 0,
      completion_days_total: 0,
      completion_days_count: 0,
      trend: buckets.map((b) => ({ ...b })),
    });
  }

  const today = todayLocal();
  for (const item of itemRows) {
    const entry = item.designer_id ? byDesigner.get(item.designer_id) : null;
    if (!entry) continue;
    entry.assigned += 1;
    if (item.status === 'pending') entry.pending += 1;
    if (item.status === 'in_progress') entry.in_progress += 1;
    if (item.status === 'on_hold') entry.on_hold += 1;
    if (item.status === 'revision_required') entry.revision += 1;
    if (item.status !== 'completed' && item.deadline && item.deadline < today) entry.overdue += 1;
  }

  const completedItemIds = new Map();
  for (const row of completionRows) {
    if (!row.designer_id) continue;
    const entry = byDesigner.get(row.designer_id);
    if (!entry) continue;
    const localCompletionDate = localDateOfIso(row.changed_at);
    if (!localCompletionDate) continue;
    entry.completed += 1;
    const days = businessDaysBetween(row.date_received, localCompletionDate);
    entry.completion_days_total += days || 0;
    entry.completion_days_count += 1;
    const seenKey = `${row.designer_id}:${row.item_id}`;
    const prior = completedItemIds.get(seenKey);
    if (!prior) completedItemIds.set(seenKey, localCompletionDate);
    else completedItemIds.set(seenKey, localCompletionDate < prior ? prior : localCompletionDate);
    let bucketKey = localCompletionDate;
    if (period === 'weekly') bucketKey = startOfWeek(localCompletionDate);
    if (period === 'monthly') bucketKey = localCompletionDate.slice(0, 7);
    const bucket = entry.trend.find((b) => b.key === bucketKey);
    if (bucket) bucket.value += 1;
  }

  const rows = [...byDesigner.values()].map((entry) => {
    const avg = entry.completion_days_count
      ? Math.round((entry.completion_days_total / entry.completion_days_count) * 10) / 10
      : null;
    return {
      designer_id: entry.designer_id,
      designer_name: entry.designer_name,
      designer_status: entry.designer_status,
      assigned: entry.assigned,
      completed: entry.completed,
      pending: entry.pending,
      in_progress: entry.in_progress,
      on_hold: entry.on_hold,
      revision: entry.revision,
      overdue: entry.overdue,
      avg_completion_days: avg,
      completion_rate: entry.assigned ? Math.round((entry.completed / entry.assigned) * 1000) / 10 : 0,
      trend: entry.trend,
    };
  });

  const totals = rows.reduce(
    (acc, r) => {
      acc.assigned += r.assigned;
      acc.completed += r.completed;
      acc.pending += r.pending;
      acc.in_progress += r.in_progress;
      acc.overdue += r.overdue;
      return acc;
    },
    { assigned: 0, completed: 0, pending: 0, in_progress: 0, overdue: 0 }
  );

  const companyTrend = buckets.map((b) => ({
    ...b,
    value: rows.reduce((sum, r) => sum + (r.trend.find((t) => t.key === b.key)?.value || 0), 0),
  }));

  return { period, from, to, designers: rows, totals, trend: companyTrend };
}

/**
 * Admin-only matrix of jobs created by each customer service user and currently
 * assigned to each designer. Each job counts once, regardless of item count.
 * Reassignments move the job to the new designer; the underlying
 * assignment_history rows remain untouched.
 */
function jobAssignmentReport(db, filters = {}) {
  const where = [
    'j.archived_at IS NULL',
    "cu.role = 'customer_service'",
    "du.role = 'designer'",
    'j.created_by IS NOT NULL',
    'j.designer_id IS NOT NULL',
  ];
  const params = [];
  if (filters.from) {
    where.push('j.date_received >= ?');
    params.push(filters.from);
  }
  if (filters.to) {
    where.push('j.date_received <= ?');
    params.push(filters.to);
  }
  const jobCompleted = `(EXISTS (SELECT 1 FROM job_items ci WHERE ci.job_id = j.id AND ci.archived_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM job_items ci WHERE ci.job_id = j.id AND ci.archived_at IS NULL AND ci.status <> 'completed'))`;

  const rows = db
    .prepare(
      `SELECT cu.id AS cs_id, cu.full_name AS cs_name,
              du.id AS designer_id, du.full_name AS designer_name,
              COUNT(*) AS jobs,
              SUM(CASE WHEN ${jobCompleted} THEN 1 ELSE 0 END) AS completed
       FROM jobs j
       JOIN users cu ON cu.id = j.created_by
       JOIN users du ON du.id = j.designer_id
       WHERE ${where.join(' AND ')}
       GROUP BY cu.id, du.id
       ORDER BY cu.full_name COLLATE NOCASE, du.full_name COLLATE NOCASE`
    )
    .all(...params);

  const csMap = new Map();
  const designerMap = new Map();
  let totalJobs = 0;
  let totalCompleted = 0;

  for (const row of rows) {
    const jobs = Number(row.jobs) || 0;
    const completed = Number(row.completed) || 0;
    const pending = jobs - completed;

    if (!csMap.has(row.cs_id)) {
      csMap.set(row.cs_id, {
        id: row.cs_id,
        name: row.cs_name,
        total: 0,
        completed: 0,
        pending: 0,
        cells: {},
      });
    }
    if (!designerMap.has(row.designer_id)) {
      designerMap.set(row.designer_id, {
        id: row.designer_id,
        name: row.designer_name,
        total: 0,
        completed: 0,
        pending: 0,
      });
    }

    const cs = csMap.get(row.cs_id);
    const designer = designerMap.get(row.designer_id);
    cs.cells[row.designer_id] = { jobs, completed, pending };
    cs.total += jobs;
    cs.completed += completed;
    cs.pending += pending;
    designer.total += jobs;
    designer.completed += completed;
    designer.pending += pending;
    totalJobs += jobs;
    totalCompleted += completed;
  }

  const customerService = [...csMap.values()].sort((a, b) => a.name.localeCompare(b.name));
  const designers = [...designerMap.values()].sort((a, b) => a.name.localeCompare(b.name));
  return {
    range: { from: filters.from || null, to: filters.to || null },
    customer_service: customerService,
    designers,
    totals: {
      jobs: totalJobs,
      completed: totalCompleted,
      pending: totalJobs - totalCompleted,
    },
  };
}

module.exports = {
  getItemById,
  listItems,
  productionJobs,
  finishedJobs,
  jobsWithStatus,
  jobStatus,
  dashboard,
  pendingItems,
  completedItems,
  dailyReport,
  performanceReport,
  jobAssignmentReport,
  decorateItem,
};