'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { hashPassword, generateTempPassword } = require('./passwords');
const { nowIso } = require('./util');

const SCHEMA_VERSION = 4;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','manager','customer_service','designer')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  password_hash TEXT NOT NULL,
  must_change_password INTEGER NOT NULL DEFAULT 1,
  password_updated_at TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  last_login_at TEXT,
  deactivated_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_number TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_company TEXT,
  description TEXT,
  date_received TEXT NOT NULL,
  deadline TEXT,
  production_deadline TEXT,
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  remarks TEXT,
  designer_id INTEGER REFERENCES users(id),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_jobs_received ON jobs(date_received);
CREATE INDEX IF NOT EXISTS idx_jobs_customer ON jobs(customer_name);

CREATE TABLE IF NOT EXISTS job_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_number TEXT NOT NULL UNIQUE,
  job_id INTEGER NOT NULL REFERENCES jobs(id),
  name TEXT NOT NULL,
  description TEXT,
  material TEXT,
  quantity TEXT,
  size TEXT,
  lamination TEXT,
  color TEXT,
  finishing TEXT,
  cost REAL,
  designer_id INTEGER REFERENCES users(id),
  date_received TEXT NOT NULL,
  start_date TEXT,
  deadline TEXT,
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','in_progress','completed','on_hold','revision_required')),
  completed_at TEXT,
  production_deadline TEXT,
  production_status TEXT NOT NULL DEFAULT 'pending' CHECK (production_status IN ('pending','completed')),
  production_completed_at TEXT,
  production_completed_by INTEGER REFERENCES users(id),
  remarks TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_items_job ON job_items(job_id);
CREATE INDEX IF NOT EXISTS idx_items_designer ON job_items(designer_id);
CREATE INDEX IF NOT EXISTS idx_items_status ON job_items(status);
CREATE INDEX IF NOT EXISTS idx_items_deadline ON job_items(deadline);
CREATE INDEX IF NOT EXISTS idx_items_received ON job_items(date_received);

CREATE TABLE IF NOT EXISTS status_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES job_items(id),
  previous_status TEXT,
  new_status TEXT NOT NULL,
  designer_id INTEGER REFERENCES users(id),
  updated_by INTEGER REFERENCES users(id),
  changed_at TEXT NOT NULL,
  remarks TEXT
);
CREATE INDEX IF NOT EXISTS idx_status_history_item ON status_history(item_id, changed_at);
CREATE INDEX IF NOT EXISTS idx_status_history_changed ON status_history(changed_at);

CREATE TABLE IF NOT EXISTS assignment_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES job_items(id),
  previous_designer_id INTEGER REFERENCES users(id),
  new_designer_id INTEGER REFERENCES users(id),
  changed_by INTEGER REFERENCES users(id),
  changed_at TEXT NOT NULL,
  note TEXT
);
CREATE INDEX IF NOT EXISTS idx_assignment_history_item ON assignment_history(item_id);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT,
  item_id INTEGER REFERENCES job_items(id),
  job_id INTEGER REFERENCES jobs(id),
  is_read INTEGER NOT NULL DEFAULT 0,
  dedupe_key TEXT UNIQUE,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read);

CREATE TABLE IF NOT EXISTS activity_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id),
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id INTEGER,
  details TEXT,
  ip TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_log(created_at);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS library_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS library_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  product_name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'dieline' CHECK (kind IN ('dieline','design')),
  category_id INTEGER NOT NULL REFERENCES library_categories(id),
  file_name TEXT NOT NULL,
  stored_name TEXT NOT NULL UNIQUE,
  extension TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  width REAL,
  height REAL,
  length REAL,
  unit TEXT NOT NULL DEFAULT 'mm',
  description TEXT,
  uploaded_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_library_files_category ON library_files(category_id);
CREATE INDEX IF NOT EXISTS idx_library_files_created ON library_files(created_at);
CREATE INDEX IF NOT EXISTS idx_library_files_uploader ON library_files(uploaded_by);

PRAGMA user_version = ${SCHEMA_VERSION};
`;

const DEFAULT_SETTINGS = {
  org_name: 'Packaging & Print Co.',
  upcoming_days: '2',
  currency: 'USD',
  session_hours: '12',
};

const DEFAULT_LIBRARY_CATEGORIES = [
  'Paper Bags',
  'Shopping Bags',
  'Paper Cups',
  'Folding Boxes',
  'Magnetic Boxes',
  'Rigid Boxes',
  'Mailer Boxes',
  'Food Packaging',
  'Gift Boxes',
  'Stickers & Labels',
  'Other Packaging',
];

function columnExists(db, table, column) {
  return db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
}

/**
 * v2: one designer per job. The job designer and deadline are mirrored onto every
 * item so item-level reporting, permissions and history keep working unchanged.
 */
function migrateToVersion2(db) {
  if (!columnExists(db, 'jobs', 'designer_id')) {
    db.exec('ALTER TABLE jobs ADD COLUMN designer_id INTEGER REFERENCES users(id)');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_jobs_designer ON jobs(designer_id)');

  const jobs = db.prepare('SELECT id, designer_id, deadline FROM jobs').all();
  const pickDesigner = db.prepare(
    `SELECT designer_id FROM job_items
     WHERE job_id = ? AND designer_id IS NOT NULL
     GROUP BY designer_id ORDER BY COUNT(*) DESC, designer_id ASC LIMIT 1`
  );
  const itemsStmt = db.prepare('SELECT id, designer_id FROM job_items WHERE job_id = ?');
  const setJobDesigner = db.prepare('UPDATE jobs SET designer_id = ? WHERE id = ?');
  const setItemDesigner = db.prepare('UPDATE job_items SET designer_id = ? WHERE id = ?');
  const setItemDeadline = db.prepare('UPDATE job_items SET deadline = ? WHERE job_id = ?');
  const addAssignment = db.prepare(
    `INSERT INTO assignment_history (item_id, previous_designer_id, new_designer_id, changed_by, changed_at, note)
     VALUES (?, ?, ?, NULL, ?, 'Aligned to job-level designer')`
  );
  const now = nowIso();

  for (const job of jobs) {
    const designerId = job.designer_id ?? pickDesigner.get(job.id)?.designer_id ?? null;
    if (job.designer_id !== designerId) setJobDesigner.run(designerId, job.id);
    for (const item of itemsStmt.all(job.id)) {
      if (item.designer_id !== designerId) {
        addAssignment.run(item.id, item.designer_id, designerId, now);
        setItemDesigner.run(designerId, item.id);
      }
    }
    setItemDeadline.run(job.deadline, job.id);
  }
}

/**
 * v3: production stage. Jobs carry a separate production deadline mirrored onto
 * every item. Production completion is tracked per item and is only valid once
 * the design is completed. Item priority stops being editable — it mirrors the
 * job priority.
 */
function migrateToVersion3(db) {
  const addColumn = (table, column, definition) => {
    if (!columnExists(db, table, column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${definition}`);
  };
  addColumn('jobs', 'production_deadline', 'production_deadline TEXT');
  addColumn('job_items', 'production_deadline', 'production_deadline TEXT');
  addColumn('job_items', 'production_status', "production_status TEXT NOT NULL DEFAULT 'pending'");
  addColumn('job_items', 'production_completed_at', 'production_completed_at TEXT');
  addColumn('job_items', 'production_completed_by', 'production_completed_by INTEGER REFERENCES users(id)');
  db.exec('UPDATE job_items SET production_deadline = (SELECT production_deadline FROM jobs WHERE jobs.id = job_items.job_id)');
  db.exec('UPDATE job_items SET priority = (SELECT priority FROM jobs WHERE jobs.id = job_items.job_id)');
}

function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  const previousVersion = db.prepare('PRAGMA user_version').get().user_version || 0;
  db.exec(SCHEMA_SQL);
  if (previousVersion < 2) migrateToVersion2(db);
  if (previousVersion < 3) migrateToVersion3(db);

  const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    insertSetting.run(key, value);
  }
  const insertCategory = db.prepare(
    'INSERT OR IGNORE INTO library_categories (name, sort_order, created_at) VALUES (?, ?, ?)'
  );
  const seededAt = nowIso();
  DEFAULT_LIBRARY_CATEGORIES.forEach((name, index) => insertCategory.run(name, (index + 1) * 10, seededAt));
  return db;
}

function getSettings(db) {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const out = {};
  for (const row of rows) out[row.key] = row.value;
  return out;
}

const DEFAULT_ADMIN_PASSWORD = 'admin123';

/**
 * Creates the bootstrap admin account when no active admin exists.
 * Returns { created, username, password } — password is only returned once.
 */
function ensureBootstrapAdmin(db, { username = 'admin', password, fullName = 'System Administrator', email = 'admin@company.local' } = {}) {
  const existing = db.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").get();
  if (existing) return { created: false };
  const finalPassword = password || process.env.ADMIN_PASSWORD || DEFAULT_ADMIN_PASSWORD;
  const now = nowIso();
  db.prepare(
    `INSERT INTO users (full_name, username, email, role, status, password_hash, must_change_password, password_updated_at, created_at)
     VALUES (?, ?, ?, 'admin', 'active', ?, 1, ?, ?)`
  ).run(fullName, username, email, hashPassword(finalPassword), now, now);
  return { created: true, username, password: finalPassword };
}

module.exports = { openDatabase, getSettings, ensureBootstrapAdmin, DEFAULT_SETTINGS };