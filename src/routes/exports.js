'use strict';

const express = require('express');
const XLSX = require('xlsx');
const { requireAuth, requireRole, audit } = require('../auth');
const {
  asyncHandler,
  HttpError,
  todayLocal,
  addDays,
  isValidDateString,
  localDateOfIso,
  localTimeOf,
  requireEnum,
  STATUS_LABELS,
  PRIORITIES,
} = require('../util');
const { jobsWithStatus, listItems, pendingItems, completedItems, dailyReport, performanceReport } = require('../stats');
const { parseListFilters } = require('./reports');

const PRIORITY_LABELS = { low: 'Low', normal: 'Normal', high: 'High', urgent: 'Urgent' };
const ROLE_LABELS = { admin: 'Admin', manager: 'Manager', customer_service: 'Customer Service', designer: 'Designer' };

function fmtDate(value) {
  if (!value) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return localDateOfIso(value) || String(value);
}

function fmtDateTime(value) {
  if (!value) return '';
  return `${fmtDate(value)} ${localTimeOf(value)}`.trim();
}

function statusLabel(item) {
  if (item.status === 'completed') return STATUS_LABELS.completed;
  return item.is_overdue ? 'Overdue' : STATUS_LABELS[item.status] || item.status;
}

function productionLabel(item) {
  if (item.production_status === 'completed') return 'Finished';
  if (item.status !== 'completed') return 'Awaiting design';
  return 'Pending';
}

function sheetFromRows(headers, rows) {
  const aoa = [headers.map((h) => h[0])];
  for (const row of rows) {
    aoa.push(headers.map((h) => {
      const v = typeof h[1] === 'function' ? h[1](row) : row[h[1]];
      return v === null || v === undefined ? '' : v;
    }));
  }
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = headers.map((h) => ({ wch: h[2] || Math.max(12, h[0].length + 2) }));
  if (aoa.length > 1) ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: aoa.length - 1, c: headers.length - 1 } }) };
  return ws;
}

function sheetFromMatrix(matrix, widths) {
  const ws = XLSX.utils.aoa_to_sheet(matrix);
  ws['!cols'] = widths.map((w) => ({ wch: w }));
  return ws;
}

function sendWorkbook(res, wb, name) {
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.send(buf);
}

function jobRow(job) {
  return {
    ...job,
    overall_status: STATUS_LABELS[job.overall_status] || job.overall_status,
    priority_label: PRIORITY_LABELS[job.priority] || job.priority,
    date_received: fmtDate(job.date_received),
    deadline: fmtDate(job.deadline),
    production_deadline: fmtDate(job.production_deadline),
    created_at: fmtDateTime(job.created_at),
  };
}

function itemRow(item) {
  return {
    ...item,
    priority_label: PRIORITY_LABELS[item.priority] || item.priority,
    status_label: statusLabel(item),
    production_label: productionLabel(item),
    overdue: item.is_overdue ? 'Yes' : 'No',
    date_received: fmtDate(item.date_received),
    start_date: fmtDate(item.start_date),
    deadline: fmtDate(item.deadline),
    production_deadline: fmtDate(item.production_deadline),
    production_completed_at: fmtDateTime(item.production_completed_at),
    completed_at: fmtDateTime(item.completed_at),
    working_days: item.working_days === null || item.working_days === undefined ? '' : item.working_days,
    days_pending: item.days_pending === null || item.days_pending === undefined ? '' : item.days_pending,
    cost: item.cost === null || item.cost === undefined ? '' : item.cost,
  };
}

const JOB_HEADERS = [
  ['Job Number', 'job_number', 16],
  ['Job Name', 'name', 30],
  ['Company', 'customer_company', 22],
  ['Designer', 'designer_name', 20],
  ['Description', 'description', 40],
  ['Date Received', 'date_received', 14],
  ['Job Deadline', 'deadline', 16],
  ['Production Deadline', 'production_deadline', 18],
  ['Priority', 'priority_label', 10],
  ['Overall Status', 'overall_status', 16],
  ['Items', 'item_count', 8],
  ['Completed Items', 'completed_items', 15],
  ['Created By', 'created_by_name', 18],
  ['Created Date', 'created_at', 18],
  ['Remarks', 'remarks', 30],
];

const ITEM_HEADERS = [
  ['Job Number', 'job_number', 16],
  ['Job Name', 'job_name', 28],
  ['Company', 'customer_company', 22],
  ['Item Number', 'item_number', 20],
  ['Design Item', 'name', 26],
  ['Material', 'material', 16],
  ['Quantity', 'quantity', 10],
  ['Size', 'size', 14],
  ['Lamination', 'lamination', 14],
  ['Color', 'color', 12],
  ['Finishing', 'finishing', 16],
  ['Cost', 'cost', 10],
  ['Designer', 'designer_name', 20],
  ['Date Received', 'date_received', 14],
  ['Start Date', 'start_date', 12],
  ['Job Deadline', 'deadline', 12],
  ['Production Deadline', 'production_deadline', 18],
  ['Status', 'status_label', 18],
  ['Overdue', 'overdue', 9],
  ['Completion Date', 'completed_at', 18],
  ['Production', 'production_label', 16],
  ['Production Completed', 'production_completed_at', 18],
  ['Production Finished By', 'production_completed_by_name', 20],
  ['Working Days', 'working_days', 13],
  ['Remarks', 'remarks', 30],
];

const PENDING_HEADERS = [
  ['Job Number', 'job_number', 16],
  ['Company', 'customer_company', 22],
  ['Job Name', 'job_name', 28],
  ['Design Item', 'name', 26],
  ['Designer', 'designer_name', 20],
  ['Date Received', 'date_received', 14],
  ['Job Deadline', 'deadline', 12],
  ['Production Deadline', 'production_deadline', 18],
  ['Days Pending', 'days_pending', 12],
  ['Status', 'status_label', 18],
];

const COMPLETED_HEADERS = [
  ['Job Number', 'job_number', 16],
  ['Company', 'customer_company', 22],
  ['Job Name', 'job_name', 28],
  ['Design Item', 'name', 26],
  ['Designer', 'designer_name', 20],
  ['Date Received', 'date_received', 14],
  ['Completion Date', 'completed_at', 18],
  ['Production Deadline', 'production_deadline', 18],
  ['Production', 'production_label', 16],
  ['Production Completed', 'production_completed_at', 18],
  ['Production Finished By', 'production_completed_by_name', 20],
  ['Total Working Days', 'working_days', 16],
  ['Cost', 'cost', 10],
  ['Remarks', 'remarks', 30],
];

function exportRoutes(db) {
  const router = express.Router();
  router.use('/export', requireAuth, requireRole('admin', 'manager'));

  router.get(
    '/export/jobs',
    asyncHandler(async (req, res) => {
      const filters = parseListFilters(req);
      const jobs = jobsWithStatus(db, filters);
      const stmt = db.prepare(
        "SELECT COUNT(*) AS total, SUM(status = 'completed') AS completed FROM job_items WHERE job_id = ? AND archived_at IS NULL"
      );
      const rows = jobs.map((job) => {
        const p = stmt.get(job.id);
        return jobRow({ ...job, completed_items: Number(p.completed || 0), item_count: Number(p.total || 0) });
      });
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, sheetFromRows(JOB_HEADERS, rows), 'Jobs');
      audit(db, req, 'export_jobs', 'export', null, { rows: rows.length });
      sendWorkbook(res, wb, `jobs-${todayLocal()}.xlsx`);
    })
  );

  router.get(
    '/export/items',
    asyncHandler(async (req, res) => {
      const filters = parseListFilters(req);
      const rows = listItems(db, filters).map(itemRow);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, sheetFromRows(ITEM_HEADERS, rows), 'Design Items');
      audit(db, req, 'export_items', 'export', null, { rows: rows.length });
      sendWorkbook(res, wb, `design-items-${todayLocal()}.xlsx`);
    })
  );

  router.get(
    '/export/pending',
    asyncHandler(async (req, res) => {
      const filters = parseListFilters(req);
      const rows = pendingItems(db, filters).items.map(itemRow);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, sheetFromRows(PENDING_HEADERS, rows), 'Pending Items');
      audit(db, req, 'export_pending', 'export', null, { rows: rows.length });
      sendWorkbook(res, wb, `pending-items-${todayLocal()}.xlsx`);
    })
  );

  router.get(
    '/export/completed',
    asyncHandler(async (req, res) => {
      const filters = parseListFilters(req);
      const rows = completedItems(db, filters).items.map(itemRow);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, sheetFromRows(COMPLETED_HEADERS, rows), 'Completed Items');
      audit(db, req, 'export_completed', 'export', null, { rows: rows.length });
      sendWorkbook(res, wb, `completed-items-${todayLocal()}.xlsx`);
    })
  );

  router.get(
    '/export/daily',
    asyncHandler(async (req, res) => {
      const date = req.query.date ? String(req.query.date) : todayLocal();
      if (!isValidDateString(date)) throw new HttpError(400, 'Selected date must be YYYY-MM-DD');
      const filters = parseListFilters(req);
      const report = dailyReport(db, date, filters);
      const summary = [
        ['New jobs received', report.counts.new_jobs],
        ['New design items assigned', report.counts.new_items],
        ['Items started', report.counts.started],
        ['Items completed', report.counts.completed],
        ['Items still pending', report.counts.pending],
        ['Items overdue', report.counts.overdue],
        ['Items on hold', report.counts.on_hold],
        ['Items requiring revision', report.counts.revision],
      ];
      const activityRows = report.activity.map((a) => ({
        date,
        time: a.time,
        type: a.type.replace(/_/g, ' '),
        job_number: a.job_number,
        job_name: a.job_name,
        item: a.item_name || '',
        designer: a.designer_name || '',
        status: STATUS_LABELS[a.status] || (a.status === 'pending' ? 'Pending' : a.status),
        deadline: fmtDate(a.deadline),
        remarks: a.remarks || '',
      }));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, sheetFromRows([['Metric', 'Count', 28]], summary), 'Summary');
      XLSX.utils.book_append_sheet(
        wb,
        sheetFromRows(
          [
            ['Date', 'date', 12],
            ['Time', 'time', 8],
            ['Activity', 'type', 16],
            ['Job Number', 'job_number', 16],
            ['Job Name', 'job_name', 28],
            ['Design Item', 'item', 24],
            ['Designer', 'designer', 18],
            ['Status', 'status', 18],
            ['Deadline', 'deadline', 12],
            ['Remarks', 'remarks', 32],
          ],
          activityRows
        ),
        'Daily Activity'
      );
      if (report.pending_items.length) {
        XLSX.utils.book_append_sheet(wb, sheetFromRows(PENDING_HEADERS, report.pending_items.map(itemRow)), 'Pending at Date');
      }
      if (report.overdue_items.length) {
        XLSX.utils.book_append_sheet(wb, sheetFromRows(PENDING_HEADERS, report.overdue_items.map(itemRow)), 'Overdue at Date');
      }
      audit(db, req, 'export_daily', 'export', null, { date });
      sendWorkbook(res, wb, `daily-report-${date}.xlsx`);
    })
  );

  router.get(
    '/export/performance',
    asyncHandler(async (req, res) => {
      const period = req.query.period ? requireEnum(req.query.period, 'period', ['daily', 'weekly', 'monthly']) : 'daily';
      const to = req.query.to ? String(req.query.to) : todayLocal();
      let from = req.query.from ? String(req.query.from) : null;
      if (!isValidDateString(to)) throw new HttpError(400, 'Invalid to date');
      if (from && !isValidDateString(from)) throw new HttpError(400, 'Invalid from date');
      if (!from) from = period === 'monthly' ? `${to.slice(0, 4) - 1}${to.slice(4, 7)}-01` : addDays(to, period === 'weekly' ? -83 : -29);
      if (from > to) throw new HttpError(400, 'From date must be before to date');
      const report = performanceReport(db, { from, to, period, designerId: req.query.designer ? Number(req.query.designer) : null });
      const rows = report.designers.map((d) => ({
        ...d,
        designer_status: d.designer_status === 'active' ? 'Active' : 'Inactive',
        avg_completion_days: d.avg_completion_days === null ? '' : d.avg_completion_days,
        completion_rate: `${d.completion_rate}%`,
      }));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(
        wb,
        sheetFromRows(
          [
            ['Designer', 'designer_name', 22],
            ['Account Status', 'designer_status', 14],
            ['Items Assigned', 'assigned', 14],
            ['Completed', 'completed', 11],
            ['Pending', 'pending', 10],
            ['In Progress', 'in_progress', 12],
            ['On Hold', 'on_hold', 10],
            ['Revision', 'revision', 10],
            ['Overdue', 'overdue', 10],
            ['Avg Completion Days', 'avg_completion_days', 19],
            ['Completion Rate', 'completion_rate', 16],
          ],
          rows
        ),
        'Performance'
      );
      const labels = report.trend.map((b) => b.label);
      const matrix = [['Designer', ...labels, 'Total']];
      for (const d of report.designers) {
        const values = d.trend.map((t) => t.value);
        matrix.push([d.designer_name, ...values, values.reduce((a, b) => a + b, 0)]);
      }
      matrix.push(['All designers', ...report.trend.map((t) => t.value), report.trend.reduce((a, b) => a + b.value, 0)]);
      XLSX.utils.book_append_sheet(wb, sheetFromMatrix(matrix, [22, ...labels.map(() => 10), 8]), 'Completion Trend');
      audit(db, req, 'export_performance', 'export', null, { period, from, to });
      sendWorkbook(res, wb, `designer-performance-${period}-${from}-to-${to}.xlsx`);
    })
  );

  return router;
}

module.exports = { exportRoutes };