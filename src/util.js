'use strict';

class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

const nowIso = () => new Date().toISOString();

const pad2 = (n) => String(n).padStart(2, '0');

function localDateString(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function todayLocal() {
  return localDateString(new Date());
}

function isValidDateString(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

/** Convert a local date (YYYY-MM-DD) at local midnight to a UTC ISO string. */
function startOfLocalDateIso(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0).toISOString();
}

/** UTC ISO string for the exclusive end of a local date. */
function endOfLocalDateIso(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d + 1, 0, 0, 0, 0).toISOString();
}

function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return localDateString(new Date(y, m - 1, d + days));
}

function daysBetween(fromDate, toDate) {
  const a = new Date(`${fromDate}T00:00:00`);
  const b = new Date(`${toDate}T00:00:00`);
  return Math.round((b - a) / 86400000);
}

/** Number of weekdays in [startDate, endDate) — used for "working days taken". */
function businessDaysBetween(startDate, endDate) {
  if (!startDate || !endDate) return null;
  let a = new Date(`${startDate}T00:00:00`);
  const b = new Date(`${endDate}T00:00:00`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return null;
  if (b <= a) return 0;
  let count = 0;
  while (a < b) {
    const day = a.getDay();
    if (day !== 0 && day !== 6) count += 1;
    a = new Date(a.getTime() + 86400000);
  }
  return count;
}

function localTimeOf(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function localDateOfIso(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return localDateString(d);
}

function isOverdue(deadline, status) {
  if (!deadline || status === 'completed') return false;
  return deadline < todayLocal();
}

const ROLES = ['admin', 'manager', 'customer_service', 'designer'];
const STATUSES = ['pending', 'in_progress', 'completed', 'on_hold', 'revision_required'];
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];

const ROLE_LABELS = {
  admin: 'Admin',
  manager: 'Manager',
  customer_service: 'Customer Service',
  designer: 'Designer',
};

const STATUS_LABELS = {
  pending: 'Pending',
  in_progress: 'In Progress',
  completed: 'Completed',
  on_hold: 'On Hold',
  revision_required: 'Revision Required',
  overdue: 'Overdue',
};

function requireString(value, field, { min = 1, max = 500, trim = true } = {}) {
  if (value === undefined || value === null) throw new HttpError(400, `${field} is required`);
  if (typeof value !== 'string') throw new HttpError(400, `${field} must be text`);
  const v = trim ? value.trim() : value;
  if (v.length < min) throw new HttpError(400, `${field} is required`);
  if (v.length > max) throw new HttpError(400, `${field} must be at most ${max} characters`);
  return v;
}

function optionalString(value, field, { max = 2000 } = {}) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new HttpError(400, `${field} must be text`);
  const v = value.trim();
  if (v.length > max) throw new HttpError(400, `${field} must be at most ${max} characters`);
  return v === '' ? null : v;
}

function requireDate(value, field) {
  if (!isValidDateString(value)) throw new HttpError(400, `${field} must be a valid date (YYYY-MM-DD)`);
  return value;
}

function optionalDate(value, field) {
  if (value === undefined || value === null || value === '') return null;
  return requireDate(value, field);
}

function requireEnum(value, field, allowed) {
  if (!allowed.includes(value)) {
    throw new HttpError(400, `${field} must be one of: ${allowed.join(', ')}`);
  }
  return value;
}

function parseId(value, field = 'id') {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, `Invalid ${field}`);
  return n;
}

function parseOptionalId(value, field = 'id') {
  if (value === undefined || value === null || value === '') return null;
  return parseId(value, field);
}

function escapeLike(s) {
  return String(s).replace(/[\\%_]/g, (m) => `\\${m}`);
}

const USERNAME_RE = /^[a-zA-Z0-9._-]{3,32}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateUsername(value) {
  if (typeof value !== 'string' || !USERNAME_RE.test(value.trim())) {
    throw new HttpError(400, 'Username must be 3-32 characters using letters, numbers, dot, dash or underscore');
  }
  return value.trim();
}

function validateEmail(value) {
  const v = requireString(value, 'Email', { max: 254 });
  if (!EMAIL_RE.test(v)) throw new HttpError(400, 'Email address is not valid');
  return v;
}

function validatePasswordStrength(pw) {
  if (typeof pw !== 'string' || pw.length < 8) throw new HttpError(400, 'Password must be at least 8 characters');
  if (pw.length > 128) throw new HttpError(400, 'Password must be at most 128 characters');
  if (!/[a-zA-Z]/.test(pw) || !/\d/.test(pw)) {
    throw new HttpError(400, 'Password must contain at least one letter and one number');
  }
  return pw;
}

function clampInt(value, def, min, max) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}

module.exports = {
  HttpError,
  asyncHandler,
  nowIso,
  localDateString,
  todayLocal,
  isValidDateString,
  startOfLocalDateIso,
  endOfLocalDateIso,
  addDays,
  daysBetween,
  businessDaysBetween,
  localTimeOf,
  localDateOfIso,
  isOverdue,
  ROLES,
  STATUSES,
  PRIORITIES,
  ROLE_LABELS,
  STATUS_LABELS,
  requireString,
  optionalString,
  requireDate,
  optionalDate,
  requireEnum,
  parseId,
  parseOptionalId,
  escapeLike,
  validateUsername,
  validateEmail,
  validatePasswordStrength,
  clampInt,
};