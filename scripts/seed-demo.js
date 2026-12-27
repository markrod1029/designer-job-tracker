'use strict';

/**
 * Optional demo data for local evaluation.
 * Usage: DB_PATH=data/demo.db node scripts/seed-demo.js
 * Refuses to run when jobs already exist so real data is never touched.
 */

const path = require('node:path');
const { openDatabase, ensureBootstrapAdmin } = require('../src/db');
const { hashPassword } = require('../src/passwords');
const { todayLocal, addDays, nowIso } = require('../src/util');

const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'designer-job-tracker.db');
const db = openDatabase(dbPath);

const jobCount = db.prepare('SELECT COUNT(*) AS n FROM jobs').get().n;
if (jobCount > 0) {
  console.log(`Demo seed skipped: ${dbPath} already contains ${jobCount} job(s). Use a fresh DB_PATH to seed demo data.`);
  process.exit(0);
}

ensureBootstrapAdmin(db, { username: 'admin', password: process.env.ADMIN_PASSWORD || 'Admin@2026', fullName: 'System Administrator', email: 'admin@company.test' });

const today = todayLocal();
const now = nowIso();

function at(date, time) {
  return new Date(`${date}T${time}:00`).toISOString();
}

function upsertUser({ full_name, username, email, role }) {
  const existing = db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE').get(username);
  if (existing) return existing.id;
  const info = db
    .prepare(
      `INSERT INTO users (full_name, username, email, role, status, password_hash, must_change_password, password_updated_at, created_at, last_login_at)
       VALUES (?, ?, ?, ?, 'active', ?, 0, ?, ?, ?)`
    )
    .run(full_name, username, email, role, hashPassword('Demo@2026'), now, now, null);
  return Number(info.lastInsertRowid);
}

const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1").get();
const manager = upsertUser({ full_name: 'Mark Reynolds', username: 'mark.manager', email: 'mark@company.test', role: 'manager' });
const cs = upsertUser({ full_name: 'Samantha Lee', username: 'sam.service', email: 'sam@company.test', role: 'customer_service' });
const maya = upsertUser({ full_name: 'Maya Chen', username: 'maya.design', email: 'maya@company.test', role: 'designer' });
const leo = upsertUser({ full_name: 'Leo Martins', username: 'leo.design', email: 'leo@company.test', role: 'designer' });
const rina = upsertUser({ full_name: 'Rina Patel', username: 'rina.design', email: 'rina@company.test', role: 'designer' });

const designerName = new Map([
  [maya, 'Maya Chen'],
  [leo, 'Leo Martins'],
  [rina, 'Rina Patel'],
]);

function insertJob({ sequence, name, customer_company, designer, description, received, deadline, production_deadline, priority, remarks }) {
  const jobNumber = `JOB-${today.slice(0, 4)}-${String(sequence).padStart(3, '0')}`;
  const createdAt = at(received, '09:05');
  const info = db
    .prepare(
      `INSERT INTO jobs (job_number, name, customer_name, customer_company, description, date_received, deadline, production_deadline, priority, remarks, designer_id, created_by, created_at, updated_at)
       VALUES (?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(jobNumber, name, customer_company, description, received, deadline, production_deadline, priority, remarks || null, designer || null, cs, createdAt, createdAt);
  const jobId = Number(info.lastInsertRowid);
  db.prepare(
    `INSERT INTO activity_log (user_id, action, entity_type, entity_id, details, ip, created_at)
     VALUES (?, 'job_created', 'job', ?, ?, 'seed', ?)`
  ).run(manager, jobId, JSON.stringify({ job_number: jobNumber, name }), createdAt);
  return { id: jobId, job_number: jobNumber, date_received: received, priority, deadline, production_deadline, designer: designer || null };
}

let itemSeq = 0;
function insertItem(job, item) {
  itemSeq += 1;
  const itemNumber = `${job.job_number}-I${String(item.index).padStart(2, '0')}`;
  const createdAt = at(item.received, '09:20');
  const startDate = item.started ? item.started : null;
  const designer = job.designer;
  const completedAt = item.completed ? at(item.completed, '16:20') : null;
  const productionCompletedAt = item.production ? at(item.production, '10:30') : null;
  const info = db
    .prepare(
      `INSERT INTO job_items
        (item_number, job_id, name, description, material, quantity, size, lamination, color, finishing, cost,
         designer_id, date_received, start_date, deadline, production_deadline, priority, status, completed_at,
         production_status, production_completed_at, production_completed_by, remarks, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      itemNumber,
      job.id,
      item.name,
      item.description || null,
      item.material || null,
      item.quantity || null,
      item.size || null,
      item.lamination || null,
      item.color || null,
      item.finishing || null,
      item.cost ?? null,
      designer,
      item.received,
      startDate,
      job.deadline,
      job.production_deadline,
      job.priority,
      item.status,
      completedAt,
      item.production ? 'completed' : 'pending',
      productionCompletedAt,
      item.production ? cs : null,
      item.remarks || null,
      cs,
      createdAt,
      productionCompletedAt || completedAt || createdAt
    );
  const itemId = Number(info.lastInsertRowid);

  db.prepare(
    `INSERT INTO status_history (item_id, previous_status, new_status, designer_id, updated_by, changed_at, remarks)
     VALUES (?, NULL, 'pending', ?, ?, ?, 'Item created')`
  ).run(itemId, designer, cs, createdAt);

  if (designer) {
    db.prepare(
      `INSERT INTO assignment_history (item_id, previous_designer_id, new_designer_id, changed_by, changed_at, note)
       VALUES (?, NULL, ?, ?, ?, 'Initial assignment')`
    ).run(itemId, designer, cs, createdAt);
    db.prepare(
      `INSERT OR IGNORE INTO notifications (user_id, type, title, message, item_id, job_id, is_read, dedupe_key, created_at)
       VALUES (?, 'assignment', 'New design item assigned', ?, ?, ?, 0, ?, ?)`
    ).run(
      designer,
      `${itemNumber} — ${item.name} (${job.job_number}) was assigned to you.`,
      itemId,
      job.id,
      `seed-assignment:${itemId}:${designer}`,
      createdAt
    );
  }

  if (item.started) {
    db.prepare(
      `INSERT INTO status_history (item_id, previous_status, new_status, designer_id, updated_by, changed_at, remarks)
       VALUES (?, 'pending', 'in_progress', ?, ?, ?, 'Work started')`
    ).run(itemId, designer, designer || cs, at(item.started, '10:10'));
  }
  if (item.paused) {
    db.prepare(
      `INSERT INTO status_history (item_id, previous_status, new_status, designer_id, updated_by, changed_at, remarks)
       VALUES (?, 'in_progress', 'on_hold', ?, ?, ?, ?)`
    ).run(itemId, designer, designer || cs, at(item.paused, '11:45'), item.pauseReason || 'Waiting on customer material');
  }
  if (item.revision) {
    db.prepare(
      `INSERT INTO status_history (item_id, previous_status, new_status, designer_id, updated_by, changed_at, remarks)
       VALUES (?, 'in_progress', 'revision_required', ?, ?, ?, ?)`
    ).run(itemId, designer, designer || cs, at(item.revision, '14:05'), item.revisionReason || 'Customer requested changes');
  }
  if (item.completed) {
    db.prepare(
      `INSERT INTO status_history (item_id, previous_status, new_status, designer_id, updated_by, changed_at, remarks)
       VALUES (?, 'in_progress', 'completed', ?, ?, ?, ?)`
    ).run(itemId, designer, designer, at(item.completed, '16:20'), item.completionRemarks || 'Artwork approved and delivered');
  }

  db.prepare(
    `INSERT INTO activity_log (user_id, action, entity_type, entity_id, details, ip, created_at)
     VALUES (?, 'item_created', 'item', ?, ?, 'seed', ?)`
  ).run(manager, itemId, JSON.stringify({ item_number: itemNumber, name: item.name }), createdAt);

  if (item.production) {
    db.prepare(
      `INSERT INTO activity_log (user_id, action, entity_type, entity_id, details, ip, created_at)
       VALUES (?, 'item_production_completed', 'item', ?, ?, 'seed', ?)`
    ).run(cs, itemId, JSON.stringify({ item_number: itemNumber, name: item.name }), productionCompletedAt);
  }

  return itemId;
}

/* --- Job 1 ---------------------------------------------------------- */
const job1 = insertJob({
  sequence: 1,
  name: 'ABC Company Packaging Design',
  customer_company: 'ABC Foods',
  designer: maya,
  description: 'Complete packaging suite for the new ABC snack line, ready for print production.',
  received: addDays(today, -9),
  deadline: addDays(today, 6),
  production_deadline: addDays(today, 12),
  priority: 'high',
  remarks: 'Customer wants dielines before final artwork.',
});
insertItem(job1, { index: 1, name: 'Paper Bag', status: 'in_progress', received: addDays(today, -9), started: addDays(today, -7), material: '250gsm art card', quantity: '5,000 pcs', size: '210 × 110 × 260 mm', lamination: 'Matte', color: 'CMYK + Pantone 185C', finishing: 'Rope handles, spot UV', cost: 2450 });
insertItem(job1, { index: 2, name: 'Sticker', status: 'completed', received: addDays(today, -9), started: addDays(today, -6), completed: addDays(today, -2), production: addDays(today, -1), material: 'White vinyl', quantity: '10,000 pcs', size: '80 mm round', lamination: 'Gloss', color: 'CMYK', finishing: 'Die cut', cost: 620, completionRemarks: 'Approved on first proof.' });
insertItem(job1, { index: 3, name: 'Packaging Box', status: 'pending', received: addDays(today, -9), material: '400gsm folding box board', quantity: '3,000 pcs', size: '180 × 120 × 60 mm', lamination: 'Matte', color: 'CMYK', finishing: 'Die cut, glued', cost: 3800, remarks: 'Waiting for dieline import.' });

/* --- Job 2 ---------------------------------------------------------- */
const job2 = insertJob({
  sequence: 2,
  name: 'Nordic Coffee Label Refresh',
  customer_company: 'Nordic Coffee Roasters',
  designer: rina,
  description: 'Refresh labels for three roast profiles while keeping brand recognition.',
  received: addDays(today, -7),
  deadline: addDays(today, 11),
  production_deadline: addDays(today, 17),
  priority: 'normal',
});
insertItem(job2, { index: 1, name: 'Product Label', status: 'completed', received: addDays(today, -7), started: addDays(today, -5), completed: today, material: 'Coated paper, self-adhesive', quantity: '12,000 pcs', size: '100 × 70 mm', lamination: 'Gloss', color: 'CMYK + 2 spot', finishing: 'Die cut roll', cost: 1480, completionRemarks: 'Final print files sent to supplier.' });
insertItem(job2, { index: 2, name: 'Shopping Bag', status: 'in_progress', received: addDays(today, -7), started: addDays(today, -4), material: 'Kraft paper 200gsm', quantity: '2,000 pcs', size: '260 × 320 × 120 mm', lamination: 'None', color: 'CMYK + Pantone 4625C', finishing: 'Twisted paper handles', cost: 990 });

/* --- Job 3 ---------------------------------------------------------- */
const job3 = insertJob({
  sequence: 3,
  name: 'Bloom Skincare Launch Packaging',
  customer_company: 'Bloom Skincare',
  designer: maya,
  description: 'Launch packaging for the hydration range including inserts and thank-you cards.',
  received: addDays(today, -19),
  deadline: addDays(today, -1),
  production_deadline: addDays(today, 4),
  priority: 'urgent',
});
insertItem(job3, { index: 1, name: 'Box Sleeve', status: 'completed', received: addDays(today, -19), started: addDays(today, -17), completed: addDays(today, -11), production: addDays(today, -9), material: '300gsm uncoated', quantity: '4,000 pcs', size: '90 × 90 × 180 mm', lamination: 'Soft touch', color: 'CMYK + Pantone 7529C', finishing: 'Foil stamping', cost: 2900, completionRemarks: 'Foil stamping proof approved.' });
insertItem(job3, { index: 2, name: 'Insert Card', status: 'on_hold', received: addDays(today, -19), started: addDays(today, -16), paused: addDays(today, -8), material: '350gsm art card', quantity: '4,000 pcs', size: '120 × 180 mm', lamination: 'Matte', color: 'CMYK', finishing: 'Rounded corners', cost: 540, pauseReason: 'Waiting for legal ingredient copy from customer.' });
insertItem(job3, { index: 3, name: 'Thank You Card', status: 'revision_required', received: addDays(today, -19), started: addDays(today, -15), revision: addDays(today, -3), material: '300gsm textured', quantity: '4,000 pcs', size: '90 × 130 mm', lamination: 'None', color: 'CMYK + gold', finishing: 'Letterpress', cost: 760, revisionReason: 'Customer asked to change the message and logo size.' });

/* --- Job 4 ---------------------------------------------------------- */
const job4 = insertJob({
  sequence: 4,
  name: 'Harbor Seafood Menu Design',
  customer_company: 'Harbor Seafood Grill',
  designer: rina,
  description: 'Seasonal menu covers and inserts for the new winter menu.',
  received: addDays(today, -3),
  deadline: addDays(today, 9),
  production_deadline: addDays(today, 14),
  priority: 'normal',
});
insertItem(job4, { index: 1, name: 'Menu Cover', status: 'pending', received: addDays(today, -3), material: 'Laminated board', quantity: '150 pcs', size: 'A4', lamination: 'Matte', color: 'CMYK', finishing: 'Two-ring binding', cost: 480 });
insertItem(job4, { index: 2, name: 'Menu Insert', status: 'pending', received: addDays(today, -3), material: '200gsm art paper', quantity: '300 pcs', size: 'A4', lamination: 'None', color: 'CMYK', finishing: 'Trim only', cost: 180 });

/* --- Job 5 ---------------------------------------------------------- */
const job5 = insertJob({
  sequence: 5,
  name: 'City Bakery Holiday Gift Set',
  customer_company: 'City Bakery',
  designer: leo,
  description: 'Holiday gift box and tags for the festive season.',
  received: addDays(today, -2),
  deadline: addDays(today, 16),
  production_deadline: addDays(today, 21),
  priority: 'low',
});
insertItem(job5, { index: 1, name: 'Gift Box', status: 'pending', received: addDays(today, -2), material: 'Rigid box board', quantity: '1,200 pcs', size: '250 × 200 × 90 mm', lamination: 'Matte', color: 'CMYK + Pantone 1797C', finishing: 'Magnetic closure, ribbon', cost: 4200 });
insertItem(job5, { index: 2, name: 'Ribbon Tag', status: 'pending', received: addDays(today, -2), material: '400gsm card', quantity: '1,200 pcs', size: '60 × 120 mm', lamination: 'Gloss', color: 'CMYK', finishing: 'Hole punch', cost: 260 });

console.log(`Demo data seeded into ${dbPath}`);
console.log('Accounts (password: Demo@2026):');
console.log('  Admin         admin / Admin@2026');
console.log('  Manager       mark.manager / Demo@2026');
console.log('  Customer Svc  sam.service / Demo@2026');
console.log('  Designers     maya.design, leo.design, rina.design / Demo@2026');
console.log(`Created 5 jobs and ${itemSeq} design items relative to ${today}.`);

db.close();