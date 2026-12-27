'use strict';

/**
 * End-to-end integration test for Designer Job Tracker.
 * Runs a real server on an ephemeral port against a temporary SQLite database.
 * Usage: npm test
 */

process.env.ADMIN_PASSWORD = 'Admin@Boot123';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const XLSX = require('xlsx');

const { openDatabase, ensureBootstrapAdmin } = require('../src/db');
const { createApp } = require('../src/app');
const { addDays, todayLocal } = require('../src/util');

const DB_PATH = path.join(__dirname, '..', 'data', `test-${Date.now()}.db`);
let db;
let server;
let base;
let adminPassword = 'Admin@Pass123';
const sessions = new Map();
let passed = 0;
let failed = 0;

const today = todayLocal();
const year = Number(today.slice(0, 4));

function setCookieFrom(headers, key) {
  const cookies = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  const raw = cookies.find((c) => c.startsWith('djt_session='));
  if (!raw) throw new Error(`No session cookie returned for ${key}`);
  const value = raw.split(';')[0];
  sessions.set(key, value);
}

async function api(method, urlPath, { as = null, body = null, headers = {}, expectStatus = null } = {}) {
  const h = { 'X-Requested-With': 'DesignerJobTracker', ...headers };
  if (body !== null) h['Content-Type'] = 'application/json';
  if (as && sessions.has(as)) h.Cookie = sessions.get(as);
  const res = await fetch(`${base}${urlPath}`, {
    method,
    headers: h,
    body: body === null ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (expectStatus !== null) {
    assert.equal(res.status, expectStatus, `${method} ${urlPath} expected ${expectStatus}, got ${res.status}: ${text.slice(0, 300)}`);
  }
  return { status: res.status, data, headers: res.headers };
}

async function login(key, username, password) {
  const res = await api('POST', '/api/auth/login', { body: { username, password }, expectStatus: 200 });
  setCookieFrom(res.headers, key);
  return res.data.user;
}

async function firstLogin(key, username, tempPassword, newPassword) {
  const user = await login(key, username, tempPassword);
  assert.equal(user.must_change_password, true, `${username} should require password change`);
  const res = await api('POST', '/api/auth/change-password', {
    as: key,
    body: { current_password: tempPassword, new_password: newPassword },
    expectStatus: 200,
  });
  assert.equal(res.data.user.must_change_password, false);
  setCookieFrom(res.headers, key);
}

async function download(urlPath, key) {
  const res = await fetch(`${base}${urlPath}`, { headers: { Cookie: sessions.get(key) } });
  return { res, buffer: Buffer.from(await res.arrayBuffer()) };
}

async function t(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${name}`);
    console.error(err);
    throw err;
  }
}

function section(name) {
  console.log(`\n== ${name} ==`);
}

async function main() {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  db = openDatabase(DB_PATH);
  ensureBootstrapAdmin(db);
  const app = createApp(db);
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;

  section('Authentication and password policy');

  await t('health endpoint responds', async () => {
    const res = await api('GET', '/api/health', { expectStatus: 200 });
    assert.equal(res.data.ok, true);
  });

  await t('mutating request without app header is blocked (CSRF guard)', async () => {
    const res = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'Admin@Boot123' }),
    });
    assert.equal(res.status, 403);
  });

  await t('bootstrap admin login returns temporary-password flag', async () => {
    const user = await login('admin', 'admin', 'Admin@Boot123');
    assert.equal(user.role, 'admin');
    assert.equal(user.must_change_password, true);
  });

  await t('temporary password blocks protected endpoints', async () => {
    const res = await api('GET', '/api/users', { as: 'admin', expectStatus: 403 });
    assert.match(res.data.error, /change your temporary password/i);
  });

  await t('admin can change password and then access app', async () => {
    const res = await api('POST', '/api/auth/change-password', {
      as: 'admin',
      body: { current_password: 'Admin@Boot123', new_password: adminPassword },
      expectStatus: 200,
    });
    setCookieFrom(res.headers, 'admin');
    assert.equal(res.data.user.must_change_password, false);
    await api('GET', '/api/users', { as: 'admin', expectStatus: 200 });
  });

  section('User management');

  let dana;
  let leo;
  let cara;
  let mona;
  const pass = { dana: 'Dana@Pass123', leo: 'Leo@Pass123', cara: 'Cara@Pass123', mona: 'Mona@Pass123' };

  await t('admin creates designer, customer service, and manager accounts with temp passwords', async () => {
    const d = await api('POST', '/api/users', {
      as: 'admin',
      body: { full_name: 'Dana Kim', username: 'dana', email: 'dana@company.local', role: 'designer' },
      expectStatus: 201,
    });
    const l = await api('POST', '/api/users', {
      as: 'admin',
      body: { full_name: 'Leo Marsh', username: 'leo', email: 'leo@company.local', role: 'designer' },
      expectStatus: 201,
    });
    const c = await api('POST', '/api/users', {
      as: 'admin',
      body: { full_name: 'Cara Diaz', username: 'cara', email: 'cara@company.local', role: 'customer_service' },
      expectStatus: 201,
    });
    const m = await api('POST', '/api/users', {
      as: 'admin',
      body: { full_name: 'Mona Patel', username: 'mona', email: 'mona@company.local', role: 'manager' },
      expectStatus: 201,
    });
    dana = { ...d.data.user, temp: d.data.temporary_password };
    leo = { ...l.data.user, temp: l.data.temporary_password };
    cara = { ...c.data.user, temp: c.data.temporary_password };
    mona = { ...m.data.user, temp: m.data.temporary_password };
    for (const u of [dana, leo, cara, mona]) {
      assert.ok(u.temp && u.temp.length >= 8, 'temporary password returned once');
      assert.equal(u.must_change_password, true);
    }
  });

  await t('duplicate username is rejected', async () => {
    const res = await api('POST', '/api/users', {
      as: 'admin',
      body: { full_name: 'Fake Dana', username: 'dana', email: 'fake@company.local', role: 'designer' },
      expectStatus: 409,
    });
    assert.match(res.data.error, /already taken/i);
  });

  await t('weak password is rejected', async () => {
    const res = await api('POST', '/api/users', {
      as: 'admin',
      body: { full_name: 'Weak User', username: 'weak', email: 'weak@company.local', role: 'designer', password: 'abc' },
      expectStatus: 400,
    });
    assert.match(res.data.error, /at least 8/);
  });

  await t('new users must change their temporary password on first login', async () => {
    await firstLogin('dana', 'dana', dana.temp, pass.dana);
    await firstLogin('leo', 'leo', leo.temp, pass.leo);
    await firstLogin('cara', 'cara', cara.temp, pass.cara);
    await firstLogin('mona', 'mona', mona.temp, pass.mona);
  });

  section('Job and item management');

  let job;
  let items;
  let betaJob;
  let betaItem;

  await t('customer service creates a job with one designer and three design items', async () => {
    const res = await api('POST', '/api/jobs', {
      as: 'cara',
      body: {
        name: 'Acme Retail Packaging',
        customer_company: 'Acme Retail Inc.',
        designer_id: dana.id,
        description: 'Seasonal packaging refresh',
        date_received: today,
        deadline: addDays(today, 14),
        production_deadline: addDays(today, 21),
        priority: 'high',
        remarks: 'Client needs digital proofs by Friday',
        items: [
          { name: 'Shopping Bag', designer_id: leo.id, deadline: addDays(today, 7), material: 'Kraft', quantity: '500', cost: 120.5 },
          { name: 'Product Label' },
          { name: 'Gift Box', priority: 'urgent', cost: 300 },
        ],
      },
      expectStatus: 201,
    });
    job = res.data.job;
    items = res.data.items;
    assert.match(job.job_number, new RegExp(`^JOB-${year}-\\d{3,}$`));
    assert.equal(job.designer_id, dana.id);
    assert.equal(items.length, 3);
    assert.equal(new Set(items.map((i) => i.item_number)).size, 3);
    assert.ok(items.every((i) => i.designer_id === dana.id), 'every item inherits the job designer');
    assert.ok(items.every((i) => i.deadline === job.deadline), 'every item inherits the job deadline');
    assert.ok(items.every((i) => i.production_deadline === job.production_deadline), 'every item inherits the job production deadline');
    assert.ok(items.every((i) => i.priority === job.priority), 'items use the job priority only');
  });

  await t('job numbers are sequential and unique', async () => {
    const res = await api('POST', '/api/jobs', {
      as: 'cara',
      body: {
        name: 'Second Job',
        customer_company: 'Beta Foods',
        designer_id: leo.id,
        date_received: today,
        priority: 'normal',
        items: [{ name: 'Beta Box' }],
      },
      expectStatus: 201,
    });
    betaJob = res.data.job;
    betaItem = res.data.items[0];
    const seq = Number(job.job_number.split('-')[2]) + 1;
    assert.equal(res.data.job.job_number, `JOB-${year}-${String(seq).padStart(3, '0')}`);
    assert.equal(betaItem.designer_id, leo.id);
    assert.equal(betaItem.deadline, betaJob.deadline || null);
  });

  await t('job detail exposes items, company, designer and overall status', async () => {
    const res = await api('GET', `/api/jobs/${job.id}`, { as: 'cara', expectStatus: 200 });
    assert.equal(res.data.job.customer_company, 'Acme Retail Inc.');
    assert.equal(res.data.job.designer_id, dana.id);
    assert.equal(res.data.job.designer_name, 'Dana Kim');
    assert.equal(res.data.items.length, 3);
    assert.equal(res.data.progress.completed, 0);
    assert.ok(res.data.job.overall_status);
  });

  await t('customer service can add an item that inherits the job designer and deadline', async () => {
    const res = await api('POST', `/api/jobs/${job.id}/items`, {
      as: 'cara',
      body: { name: 'Paper Cup Sleeve', designer_id: leo.id, deadline: addDays(today, 8), quantity: '2500' },
      expectStatus: 201,
    });
    assert.match(res.data.item.item_number, /-I\d+$/);
    assert.equal(res.data.item.designer_id, dana.id);
    assert.equal(res.data.item.deadline, job.deadline);
    assert.equal(res.data.item.production_deadline, job.production_deadline);
    items.push(res.data.item);
    assert.equal(items.length, 4);
  });

  await t('item-level designer and deadline cannot override the job', async () => {
    const target = items.find((i) => i.name === 'Shopping Bag');
    const res = await api('PATCH', `/api/items/${target.id}`, {
      as: 'admin',
      body: { designer_id: leo.id, deadline: addDays(today, 1), production_deadline: addDays(today, 2), priority: 'low', remarks: 'Proof approved by customer' },
      expectStatus: 200,
    });
    assert.equal(res.data.item.designer_id, dana.id);
    assert.equal(res.data.item.deadline, job.deadline);
    assert.equal(res.data.item.production_deadline, job.production_deadline);
    assert.equal(res.data.item.priority, job.priority, 'item-level priority is ignored');
  });

  await t('reassigning a job moves every item and records assignment history', async () => {
    const target = items.find((i) => i.name === 'Product Label');
    const before = await api('GET', `/api/items/${target.id}/history`, { as: 'admin', expectStatus: 200 });
    assert.equal(before.data.assignment_history.length, 1);
    const moved = await api('PATCH', `/api/jobs/${job.id}`, {
      as: 'admin',
      body: { designer_id: leo.id },
      expectStatus: 200,
    });
    assert.equal(moved.data.job.designer_id, leo.id);
    const detail = await api('GET', `/api/jobs/${job.id}`, { as: 'admin', expectStatus: 200 });
    assert.ok(detail.data.items.every((i) => i.designer_id === leo.id));
    const after = await api('GET', `/api/items/${target.id}/history`, { as: 'admin', expectStatus: 200 });
    assert.equal(after.data.assignment_history.length, 2);
    assert.equal(after.data.assignment_history[1].previous_designer_id, dana.id);
    assert.equal(after.data.assignment_history[1].new_designer_id, leo.id);
    await api('GET', `/api/items/${target.id}`, { as: 'dana', expectStatus: 403 });
    await api('GET', `/api/items/${target.id}`, { as: 'leo', expectStatus: 200 });

    await api('PATCH', `/api/jobs/${job.id}`, { as: 'admin', body: { designer_id: dana.id }, expectStatus: 200 });
    const restored = await api('GET', `/api/jobs/${job.id}`, { as: 'admin', expectStatus: 200 });
    assert.ok(restored.data.items.every((i) => i.designer_id === dana.id));
  });

  section('Role-based access control');

  await t('designer only sees their own items in the workspace', async () => {
    const res = await api('GET', '/api/workspace', { as: 'dana', expectStatus: 200 });
    assert.equal(res.data.stats.assigned, 4);
    assert.ok(res.data.items.every((i) => i.designer_id === dana.id));
  });

  await t('designer cannot access another designer\'s item', async () => {
    await api('GET', `/api/items/${betaItem.id}`, { as: 'dana', expectStatus: 403 });
    await api('POST', `/api/items/${betaItem.id}/status`, {
      as: 'dana',
      body: { status: 'in_progress' },
      expectStatus: 403,
    });
    const jobRes = await api('GET', `/api/jobs/${job.id}`, { as: 'dana', expectStatus: 200 });
    assert.equal(jobRes.data.items.length, 4);
    assert.ok(jobRes.data.items.every((i) => i.designer_id === dana.id));
  });

  await t('designer cannot use management endpoints', async () => {
    await api('GET', '/api/jobs', { as: 'dana', expectStatus: 403 });
    await api('POST', '/api/jobs', { as: 'dana', body: { name: 'x' }, expectStatus: 403 });
    await api('GET', '/api/users', { as: 'dana', expectStatus: 403 });
    await api('GET', '/api/export/jobs', { as: 'dana', expectStatus: 403 });
    await api('GET', '/api/dashboard', { as: 'dana', expectStatus: 403 });
  });

  await t('customer service cannot manage users, export, or change settings', async () => {
    await api('GET', '/api/users', { as: 'cara', expectStatus: 403 });
    await api('POST', '/api/users', {
      as: 'cara',
      body: { full_name: 'X', username: 'xxxx', email: 'x@x.com', role: 'designer' },
      expectStatus: 403,
    });
    await api('GET', '/api/export/jobs', { as: 'cara', expectStatus: 403 });
    await api('GET', '/api/activity', { as: 'cara', expectStatus: 403 });
    await api('PATCH', '/api/settings', { as: 'cara', body: { upcoming_days: 3 }, expectStatus: 403 });
    await api('GET', '/api/reports/performance', { as: 'cara', expectStatus: 403 });
  });

  await t('customer service only sees and touches jobs they created', async () => {
    const adminJob = await api('POST', '/api/jobs', {
      as: 'admin',
      body: {
        name: 'Admin Created Job',
        customer_company: 'Gamma Co',
        designer_id: dana.id,
        date_received: today,
        items: [{ name: 'Gamma Flyer' }],
      },
      expectStatus: 201,
    });
    const adminItem = adminJob.data.items[0];
    const list = await api('GET', '/api/jobs', { as: 'cara', expectStatus: 200 });
    assert.ok(list.data.jobs.every((j) => j.created_by === cara.id));
    assert.ok(list.data.jobs.some((j) => j.id === job.id));
    assert.ok(!list.data.jobs.some((j) => j.id === adminJob.data.job.id));
    const adminList = await api('GET', '/api/jobs', { as: 'admin', expectStatus: 200 });
    assert.ok(adminList.data.jobs.some((j) => j.id === adminJob.data.job.id));
    await api('GET', `/api/jobs/${adminJob.data.job.id}`, { as: 'cara', expectStatus: 403 });
    await api('PATCH', `/api/jobs/${adminJob.data.job.id}`, { as: 'cara', body: { remarks: 'nope' }, expectStatus: 403 });
    await api('GET', `/api/items/${adminItem.id}`, { as: 'cara', expectStatus: 403 });
    await api('POST', `/api/items/${adminItem.id}/status`, { as: 'cara', body: { status: 'in_progress' }, expectStatus: 403 });
    const search = await api('GET', '/api/search?q=Gamma', { as: 'cara', expectStatus: 200 });
    assert.equal(search.data.jobs.length, 0);
    assert.equal(search.data.items.length, 0);
    const adminSearch = await api('GET', '/api/search?q=Gamma', { as: 'admin', expectStatus: 200 });
    assert.ok(adminSearch.data.jobs.some((j) => j.id === adminJob.data.job.id));
    const caraDash = await api('GET', '/api/dashboard', { as: 'cara', expectStatus: 200 });
    const adminDash = await api('GET', '/api/dashboard', { as: 'admin', expectStatus: 200 });
    assert.equal(caraDash.data.stats.total_jobs, 2);
    assert.equal(adminDash.data.stats.total_jobs, 3);
  });

  await t('pending and completed lists are limited to admin, manager and assigned designers', async () => {
    await api('GET', '/api/pending', { as: 'cara', expectStatus: 403 });
    await api('GET', '/api/completed', { as: 'cara', expectStatus: 403 });
    await api('GET', '/api/pending', { as: 'mona', expectStatus: 200 });
    await api('GET', '/api/completed', { as: 'mona', expectStatus: 200 });
    const danaPending = await api('GET', '/api/pending', { as: 'dana', expectStatus: 200 });
    assert.ok(danaPending.data.items.every((i) => i.designer_id === dana.id));
  });

  await t('manager can view dashboard, jobs, performance and export', async () => {
    await api('GET', '/api/dashboard', { as: 'mona', expectStatus: 200 });
    await api('GET', '/api/jobs', { as: 'mona', expectStatus: 200 });
    await api('GET', '/api/reports/performance', { as: 'mona', expectStatus: 200 });
    const res = await api('GET', '/api/export/items', { as: 'mona', expectStatus: 200 });
    assert.match(String(res.headers.get('content-type')), /spreadsheetml/);
    await api('GET', '/api/users', { as: 'mona', expectStatus: 403 });
  });

  section('Item status lifecycle and history');

  let danaItem;
  let leoItem;
  let giftBox;

  await t('designer starts and completes an assigned item', async () => {
    danaItem = items.find((i) => i.name === 'Shopping Bag');
    leoItem = betaItem;
    giftBox = items.find((i) => i.name === 'Gift Box');
    const started = await api('POST', `/api/items/${danaItem.id}/status`, {
      as: 'dana',
      body: { status: 'in_progress', remarks: 'Drafting layout' },
      expectStatus: 200,
    });
    assert.equal(started.data.item.status, 'in_progress');
    assert.equal(started.data.item.start_date, today);
    const completed = await api('POST', `/api/items/${danaItem.id}/status`, {
      as: 'dana',
      body: { status: 'completed', remarks: 'Approved by customer' },
      expectStatus: 200,
    });
    assert.equal(completed.data.item.status, 'completed');
    assert.ok(completed.data.item.completed_at);
  });

  await t('on hold and revision statuses require a remark', async () => {
    const noRemark = await api('POST', `/api/items/${leoItem.id}/status`, {
      as: 'leo',
      body: { status: 'on_hold' },
      expectStatus: 400,
    });
    assert.match(noRemark.data.error, /remark/i);
    await api('POST', `/api/items/${leoItem.id}/status`, {
      as: 'leo',
      body: { status: 'on_hold', remarks: 'Waiting on product photos' },
      expectStatus: 200,
    });
  });

  await t('customer service can raise a revision request', async () => {
    const res = await api('POST', `/api/items/${giftBox.id}/status`, {
      as: 'cara',
      body: { status: 'revision_required', remarks: 'Customer wants a wider logo area' },
      expectStatus: 200,
    });
    assert.equal(res.data.item.status, 'revision_required');
  });

  await t('reopening a completed item preserves completion history', async () => {
    await api('POST', `/api/items/${danaItem.id}/status`, {
      as: 'admin',
      body: { status: 'in_progress', remarks: 'Reopened for brand colour correction' },
      expectStatus: 200,
    });
    const reopened = await api('GET', `/api/items/${danaItem.id}`, { as: 'admin', expectStatus: 200 });
    assert.equal(reopened.data.item.status, 'in_progress');
    assert.equal(reopened.data.item.completed_at, null);
    await api('POST', `/api/items/${danaItem.id}/status`, {
      as: 'dana',
      body: { status: 'completed', remarks: 'Colour corrected' },
      expectStatus: 200,
    });
    const hist = await api('GET', `/api/items/${danaItem.id}/history`, { as: 'dana', expectStatus: 200 });
    const completions = hist.data.status_history.filter((h) => h.new_status === 'completed');
    assert.equal(completions.length, 2, 'both completion events retained');
    assert.equal(hist.data.status_history[0].previous_status, null);
  });

  await t('updating the job deadline moves every item and notifies the designer', async () => {
    const newDeadline = addDays(today, 21);
    const res = await api('PATCH', `/api/jobs/${job.id}`, {
      as: 'admin',
      body: { deadline: newDeadline },
      expectStatus: 200,
    });
    assert.equal(res.data.job.deadline, newDeadline);
    const detail = await api('GET', `/api/jobs/${job.id}`, { as: 'admin', expectStatus: 200 });
    assert.ok(detail.data.items.every((i) => i.deadline === newDeadline));
    job.deadline = newDeadline;
  });

  await t('a job is completed only when every item is completed', async () => {
    for (const name of ['Product Label', 'Gift Box', 'Paper Cup Sleeve']) {
      const item = items.find((i) => i.name === name);
      const current = await api('GET', `/api/items/${item.id}`, { as: 'admin', expectStatus: 200 });
      if (current.data.item.status === 'pending' || current.data.item.status === 'revision_required' || current.data.item.status === 'on_hold') {
        await api('POST', `/api/items/${item.id}/status`, {
          as: 'admin',
          body: { status: 'in_progress', remarks: 'Moving forward' },
          expectStatus: 200,
        });
      }
      await api('POST', `/api/items/${item.id}/status`, {
        as: 'admin',
        body: { status: 'completed', remarks: 'Completed' },
        expectStatus: 200,
      });
    }
    const res = await api('GET', `/api/jobs/${job.id}`, { as: 'admin', expectStatus: 200 });
    assert.equal(res.data.job.overall_status, 'completed');
    assert.equal(res.data.progress.completed, 4);
  });

  section('Production tracking');

  await t('production cannot be finished before the design is completed', async () => {
    const res = await api('POST', `/api/items/${betaItem.id}/production`, {
      as: 'cara',
      body: { completed: true },
      expectStatus: 400,
    });
    assert.match(res.data.error, /designer must finish the design/i);
  });

  await t('sales representatives cannot mark the design completed', async () => {
    await api('POST', `/api/items/${betaItem.id}/status`, {
      as: 'cara',
      body: { status: 'completed', remarks: 'Closing it out' },
      expectStatus: 403,
    });
    const item = await api('GET', `/api/items/${betaItem.id}`, { as: 'admin', expectStatus: 200 });
    assert.notEqual(item.data.item.status, 'completed');
  });

  await t('designers cannot update production', async () => {
    await api('POST', `/api/items/${giftBox.id}/production`, {
      as: 'dana',
      body: { completed: true },
      expectStatus: 403,
    });
  });

  await t('customer service marks production finished for a job they created', async () => {
    const res = await api('POST', `/api/items/${giftBox.id}/production`, {
      as: 'cara',
      body: { completed: true },
      expectStatus: 200,
    });
    assert.equal(res.data.item.production_status, 'completed');
    assert.ok(res.data.item.production_completed_at);
    assert.equal(res.data.item.production_completed_by, cara.id);
    assert.equal(res.data.item.production_completed_by_name, 'Cara Diaz');
    const detail = await api('GET', `/api/jobs/${job.id}`, { as: 'admin', expectStatus: 200 });
    assert.equal(detail.data.progress.production_completed, 1);
  });

  await t('customer service cannot update production on jobs they did not create', async () => {
    const foreign = await api('POST', '/api/jobs', {
      as: 'admin',
      body: {
        name: 'Foreign Production Job',
        customer_company: 'Delta Print',
        designer_id: dana.id,
        date_received: today,
        production_deadline: addDays(today, 10),
        items: [{ name: 'Foreign Flyer' }],
      },
      expectStatus: 201,
    });
    const foreignItem = foreign.data.items[0];
    await api('POST', `/api/items/${foreignItem.id}/status`, {
      as: 'admin',
      body: { status: 'completed', remarks: 'Design done' },
      expectStatus: 200,
    });
    await api('POST', `/api/items/${foreignItem.id}/production`, {
      as: 'cara',
      body: { completed: true },
      expectStatus: 403,
    });
  });

  await t('reopening the design resets production', async () => {
    await api('POST', `/api/items/${giftBox.id}/status`, {
      as: 'admin',
      body: { status: 'in_progress', remarks: 'Revising artwork' },
      expectStatus: 200,
    });
    const reset = await api('GET', `/api/items/${giftBox.id}`, { as: 'admin', expectStatus: 200 });
    assert.equal(reset.data.item.production_status, 'pending');
    assert.equal(reset.data.item.production_completed_at, null);
    assert.equal(reset.data.item.production_completed_by, null);
    await api('POST', `/api/items/${giftBox.id}/status`, {
      as: 'admin',
      body: { status: 'completed', remarks: 'Artwork approved again' },
      expectStatus: 200,
    });
  });

  await t('job production deadline moves items independently of the design deadline', async () => {
    const prodDeadline = addDays(today, 40);
    const res = await api('PATCH', `/api/jobs/${job.id}`, {
      as: 'admin',
      body: { production_deadline: prodDeadline },
      expectStatus: 200,
    });
    assert.equal(res.data.job.production_deadline, prodDeadline);
    assert.equal(res.data.job.deadline, job.deadline);
    const detail = await api('GET', `/api/jobs/${job.id}`, { as: 'admin', expectStatus: 200 });
    assert.ok(detail.data.items.every((i) => i.production_deadline === prodDeadline));
    assert.ok(detail.data.items.every((i) => i.deadline === job.deadline), 'design deadline is unchanged');
  });

  await t('production check-in tab groups design-completed items by job with the sales rep name', async () => {
    const res = await api('GET', '/api/production?production=pending', { as: 'cara', expectStatus: 200 });
    assert.ok(res.data.jobs.length >= 1);
    assert.ok(res.data.jobs.every((j) => j.created_by === cara.id), 'sales reps only see production for jobs they created');
    assert.ok(res.data.jobs.every((j) => j.items.some((i) => i.status === 'completed' && i.production_status === 'pending')));
    const jobRow = res.data.jobs.find((j) => j.id === job.id);
    assert.ok(jobRow, 'the design-completed job appears for its sales rep');
    assert.equal(jobRow.created_by_name, 'Cara Diaz');
    assert.equal(jobRow.items.length, 4, 'every item of the job is listed inside the job');
    const gift = jobRow.items.find((i) => i.id === giftBox.id);
    assert.ok(gift);
    assert.equal(gift.production_status, 'pending');
    assert.ok(res.data.summary.awaiting >= 1);

    await api('GET', '/api/production', { as: 'dana', expectStatus: 403 });
  });

  await t('production check-in can be finished and reopened from the tab', async () => {
    await api('POST', `/api/items/${giftBox.id}/production`, { as: 'cara', body: { completed: true }, expectStatus: 200 });
    const done = await api('GET', '/api/production?production=completed', { as: 'cara', expectStatus: 200 });
    const doneJob = done.data.jobs.find((j) => j.id === job.id);
    assert.ok(doneJob);
    const gift = doneJob.items.find((i) => i.id === giftBox.id);
    assert.equal(gift.production_status, 'completed');
    assert.ok(done.data.summary.finished >= 1);
    await api('POST', `/api/items/${giftBox.id}/production`, { as: 'cara', body: { completed: false }, expectStatus: 200 });
    const reopened = await api('GET', '/api/production?production=pending', { as: 'cara', expectStatus: 200 });
    const reopenedJob = reopened.data.jobs.find((j) => j.id === job.id);
    assert.ok(reopenedJob);
    assert.equal(reopenedJob.items.find((i) => i.id === giftBox.id).production_status, 'pending');
  });

  await t('production check-in flags overdue production separately from design', async () => {
    const pastDeadline = addDays(today, -1);
    await api('PATCH', `/api/jobs/${job.id}`, {
      as: 'admin',
      body: { production_deadline: pastDeadline },
      expectStatus: 200,
    });
    const res = await api('GET', '/api/production?overdue=true', { as: 'cara', expectStatus: 200 });
    const jobRow = res.data.jobs.find((j) => j.id === job.id);
    assert.ok(jobRow, 'overdue production job is listed');
    assert.equal(jobRow.production_deadline, pastDeadline);
    assert.equal(jobRow.items.find((i) => i.id === giftBox.id).is_production_overdue, true);
    assert.ok(res.data.summary.overdue >= 1);
    await api('PATCH', `/api/jobs/${job.id}`, {
      as: 'admin',
      body: { production_deadline: addDays(today, 40) },
      expectStatus: 200,
    });
  });

  await t('sales representatives set the production deadline only after the design is finished', async () => {
    const created = await api('POST', '/api/jobs', {
      as: 'cara',
      body: {
        name: 'Deadline Gate Job',
        customer_company: 'Gate Co',
        designer_id: leo.id,
        date_received: today,
        items: [{ name: 'Gate Flyer' }, { name: 'Gate Poster' }],
      },
      expectStatus: 201,
    });
    const [first, second] = created.data.items;
    await api('POST', `/api/items/${first.id}/status`, {
      as: 'admin',
      body: { status: 'completed', remarks: 'Design done' },
      expectStatus: 200,
    });
    const listed = await api('GET', '/api/production', { as: 'cara', expectStatus: 200 });
    const gate = listed.data.jobs.find((j) => j.id === created.data.job.id);
    assert.ok(gate, 'a job appears once at least one item finishes design');
    assert.equal(gate.items.length, 2, 'items still in design are shown inside the job');
    assert.ok(gate.items.some((i) => i.status !== 'completed'));

    const blocked = await api('PATCH', `/api/jobs/${created.data.job.id}`, {
      as: 'cara',
      body: { production_deadline: addDays(today, 5) },
      expectStatus: 403,
    });
    assert.match(blocked.data.error, /designer has finished/i);
    const blockedJobDeadline = await api('PATCH', `/api/jobs/${created.data.job.id}`, {
      as: 'cara',
      body: { deadline: addDays(today, 3) },
      expectStatus: 403,
    });
    assert.match(blockedJobDeadline.data.error, /designer has finished/i);
    const forbidden = await api('PATCH', `/api/jobs/${created.data.job.id}`, {
      as: 'cara',
      body: { name: 'Renamed by sales rep' },
      expectStatus: 403,
    });
    assert.match(forbidden.data.error, /production deadline/i);

    await api('POST', `/api/items/${second.id}/status`, {
      as: 'admin',
      body: { status: 'completed', remarks: 'Design done' },
      expectStatus: 200,
    });
    const ok = await api('PATCH', `/api/jobs/${created.data.job.id}`, {
      as: 'cara',
      body: { deadline: addDays(today, 8), production_deadline: addDays(today, 5) },
      expectStatus: 200,
    });
    assert.equal(ok.data.job.production_deadline, addDays(today, 5));
    assert.equal(ok.data.job.deadline, addDays(today, 8));
    const detail = await api('GET', `/api/jobs/${created.data.job.id}`, { as: 'cara', expectStatus: 200 });
    assert.ok(detail.data.items.every((i) => i.production_deadline === addDays(today, 5)), 'deadline reaches every item');
    assert.ok(detail.data.items.every((i) => i.deadline === addDays(today, 8)), 'job deadline reaches every item');
  });

  await t('finished jobs list groups a job name with all of its completed items', async () => {
    const created = await api('POST', '/api/jobs', {
      as: 'cara',
      body: {
        name: 'Finished Display Job',
        customer_company: 'Done Co',
        designer_id: leo.id,
        date_received: today,
        items: [
          { name: 'Menu Box', size: '200 × 100 mm', quantity: '250', material: 'Art card', color: 'CMYK', lamination: 'Matte', finishing: 'Spot UV' },
          { name: 'Digital Flyer' },
        ],
      },
      expectStatus: 201,
    });
    for (const item of created.data.items) {
      await api('POST', `/api/items/${item.id}/status`, {
        as: 'admin',
        body: { status: 'completed', remarks: 'Design done' },
        expectStatus: 200,
      });
    }

    const res = await api('GET', '/api/finished-jobs', { as: 'admin', expectStatus: 200 });
    const finished = res.data.jobs.find((j) => j.id === created.data.job.id);
    assert.ok(finished, 'a fully completed job is listed');
    assert.equal(finished.name, 'Finished Display Job');
    assert.equal(finished.items.length, 2);
    assert.ok(finished.items.every((i) => i.status === 'completed'));
    assert.ok(finished.items.every((i) => i.completed_at));
    const box = finished.items.find((i) => i.name === 'Menu Box');
    assert.equal(box.size, '200 × 100 mm');
    assert.equal(box.quantity, '250');
    assert.equal(box.material, 'Art card');
    assert.equal(box.color, 'CMYK');
    assert.equal(box.lamination, 'Matte');
    assert.equal(box.finishing, 'Spot UV');
    assert.ok(res.data.summary.jobs >= 1);
    assert.ok(res.data.summary.items >= 2);

    const searched = await api('GET', '/api/finished-jobs?q=Finished%20Display', { as: 'admin', expectStatus: 200 });
    assert.ok(searched.data.jobs.some((j) => j.id === created.data.job.id));

    const asDesigner = await api('GET', '/api/finished-jobs', { as: 'leo', expectStatus: 200 });
    assert.ok(asDesigner.data.jobs.some((j) => j.id === created.data.job.id));
    assert.ok(asDesigner.data.jobs.every((j) => j.designer_id === leo.id));
    const asOtherDesigner = await api('GET', '/api/finished-jobs', { as: 'dana', expectStatus: 200 });
    assert.ok(!asOtherDesigner.data.jobs.some((j) => j.id === created.data.job.id));
    await api('GET', '/api/finished-jobs', { as: 'cara', expectStatus: 403 });
  });

  await t('jobs with items still in design stay out of the finished jobs list', async () => {
    const partial = await api('POST', '/api/jobs', {
      as: 'cara',
      body: {
        name: 'Still In Design',
        customer_company: 'Ongoing Co',
        designer_id: leo.id,
        date_received: today,
        items: [{ name: 'Unfinished Box' }, { name: 'Unfinished Flyer' }],
      },
      expectStatus: 201,
    });
    await api('POST', `/api/items/${partial.data.items[0].id}/status`, {
      as: 'admin',
      body: { status: 'completed', remarks: 'Only one done' },
      expectStatus: 200,
    });
    const res = await api('GET', '/api/finished-jobs', { as: 'admin', expectStatus: 200 });
    assert.ok(!res.data.jobs.some((j) => j.id === partial.data.job.id), 'partly finished jobs are excluded');
    const listed = await api('GET', '/api/finished-jobs', { as: 'admin', expectStatus: 200 });
    assert.ok(listed.data.jobs.every((j) => j.items.every((i) => i.status === 'completed')));
  });

  await t('new jobs can be created without any deadlines', async () => {
    const res = await api('POST', '/api/jobs', {
      as: 'cara',
      body: {
        name: 'No Deadline Yet',
        customer_company: 'Later Co',
        designer_id: leo.id,
        date_received: today,
        items: [{ name: 'Blank Box' }],
      },
      expectStatus: 201,
    });
    assert.equal(res.data.job.deadline, null);
    assert.equal(res.data.job.production_deadline, null);
    assert.equal(res.data.items[0].deadline, null);
    assert.equal(res.data.items[0].production_deadline, null);
  });

  await t('managers track jobs still with designers separately from production', async () => {
    const created = await api('POST', '/api/jobs', {
      as: 'cara',
      body: {
        name: 'Design Stage Track',
        customer_company: 'Stage Co',
        designer_id: leo.id,
        date_received: today,
        items: [{ name: 'Stage Card' }, { name: 'Stage Sticker' }],
      },
      expectStatus: 201,
    });

    const design = await api('GET', '/api/production?stage=design', { as: 'mona', expectStatus: 200 });
    const stageJob = design.data.jobs.find((j) => j.id === created.data.job.id);
    assert.ok(stageJob, 'a job fully in design is listed under the design stage');
    assert.equal(stageJob.items.length, 2);
    assert.ok(stageJob.items.every((i) => i.status !== 'completed'));
    assert.ok(design.data.jobs.every((j) => j.items.every((i) => i.status !== 'completed')));
    assert.ok(design.data.summary.design_pending >= 2);

    const prod = await api('GET', '/api/production?production=pending', { as: 'mona', expectStatus: 200 });
    assert.ok(!prod.data.jobs.some((j) => j.id === created.data.job.id), 'design-only jobs stay out of production');
    assert.ok(prod.data.jobs.length >= 2, 'managers see production for jobs they did not create');

    await api('POST', `/api/items/${created.data.items[0].id}/status`, {
      as: 'admin',
      body: { status: 'completed', remarks: 'Design done' },
      expectStatus: 200,
    });
    const designAfter = await api('GET', '/api/production?stage=design', { as: 'mona', expectStatus: 200 });
    assert.ok(!designAfter.data.jobs.some((j) => j.id === created.data.job.id), 'job leaves the design stage once one item finishes');
    const prodAfter = await api('GET', '/api/production?production=pending', { as: 'mona', expectStatus: 200 });
    assert.ok(prodAfter.data.jobs.some((j) => j.id === created.data.job.id));

    await api('GET', '/api/production?stage=design', { as: 'leo', expectStatus: 403 });
  });

  await t('production list sorts jobs by production due date for managers', async () => {
    const asc = await api('GET', '/api/production?production=pending&sort=due_asc', { as: 'mona', expectStatus: 200 });
    const ascDates = asc.data.jobs.map((j) => j.production_deadline);
    const ascDated = ascDates.filter(Boolean);
    for (let i = 1; i < ascDated.length; i += 1) assert.ok(ascDated[i - 1] <= ascDated[i], 'soonest production due first');
    const firstNull = ascDates.indexOf(null);
    if (firstNull !== -1) assert.ok(ascDates.slice(firstNull).every((d) => d === null), 'jobs without a deadline are last');

    const desc = await api('GET', '/api/production?production=pending&sort=due_desc', { as: 'mona', expectStatus: 200 });
    const descDated = desc.data.jobs.map((j) => j.production_deadline).filter(Boolean);
    for (let i = 1; i < descDated.length; i += 1) assert.ok(descDated[i - 1] >= descDated[i], 'latest production due first');

    const newest = await api('GET', '/api/production?production=pending&sort=newest', { as: 'mona', expectStatus: 200 });
    const ids = newest.data.jobs.map((j) => j.id);
    for (let i = 1; i < ids.length; i += 1) assert.ok(ids[i - 1] > ids[i], 'newest job first');

    await api('GET', '/api/production?sort=bogus', { as: 'mona', expectStatus: 400 });
  });

  await t('managers can show every production job due on a chosen date', async () => {
    const due = addDays(today, 5);
    const filtered = await api('GET', `/api/production?production=pending&due=${due}`, { as: 'mona', expectStatus: 200 });
    assert.ok(filtered.data.jobs.length >= 1, 'jobs due that day are listed');
    assert.ok(filtered.data.jobs.every((j) => j.production_deadline === due));
    const all = await api('GET', '/api/production?production=pending', { as: 'mona', expectStatus: 200 });
    assert.ok(all.data.jobs.length > filtered.data.jobs.length, 'the due-date filter narrows the list');
    await api('GET', '/api/production?due=not-a-date', { as: 'mona', expectStatus: 400 });
  });

  section('Overdue, pending, completed and daily tracking');

  let overdueItem;

  await t('overdue items are flagged and calculate pending days', async () => {
    const res = await api('POST', '/api/jobs', {
      as: 'cara',
      body: {
        name: 'Late Packaging Run',
        customer_company: 'Zeta Print',
        designer_id: leo.id,
        date_received: addDays(today, -15),
        deadline: addDays(today, -2),
        priority: 'urgent',
        items: [{ name: 'Foil Box' }],
      },
      expectStatus: 201,
    });
    overdueItem = res.data.items[0];
    const pending = await api('GET', '/api/pending?overdue=true', { as: 'admin', expectStatus: 200 });
    const found = pending.data.items.find((i) => i.id === overdueItem.id);
    assert.ok(found, 'overdue item appears in pending list');
    assert.equal(found.is_overdue, true);
    assert.equal(found.days_pending, 15);
    const dash = await api('GET', '/api/dashboard', { as: 'admin', expectStatus: 200 });
    assert.ok(dash.data.stats.overdue_items >= 1);
  });

  await t('completed page shows completion date and working days', async () => {
    const res = await api('GET', '/api/completed?q=Shopping%20Bag', { as: 'admin', expectStatus: 200 });
    const item = res.data.items.find((i) => i.id === danaItem.id);
    assert.ok(item);
    assert.ok(item.completed_at);
    assert.equal(typeof item.working_days, 'number');
  });

  await t('daily report counts only activity on the selected date', async () => {
    const res = await api('GET', `/api/daily?date=${today}`, { as: 'admin', expectStatus: 200 });
    assert.ok(res.data.counts.new_jobs >= 2);
    assert.ok(res.data.counts.completed >= 4);
    assert.ok(res.data.counts.revision >= 1);
    assert.ok(res.data.counts.overdue >= 1);
    assert.ok(res.data.activity.some((a) => a.type === 'completed'));
  });

  await t('historical daily reports do not change when current statuses change', async () => {
    const oldDate = addDays(today, -10);
    const first = await api('GET', `/api/daily?date=${oldDate}`, { as: 'admin', expectStatus: 200 });
    await api('POST', `/api/items/${danaItem.id}/status`, {
      as: 'admin',
      body: { status: 'in_progress', remarks: 'Audit test reopen' },
      expectStatus: 200,
    });
    const second = await api('GET', `/api/daily?date=${oldDate}`, { as: 'admin', expectStatus: 200 });
    assert.deepEqual(second.data.counts, first.data.counts);
    await api('POST', `/api/items/${danaItem.id}/status`, {
      as: 'admin',
      body: { status: 'completed', remarks: 'Audit test close' },
      expectStatus: 200,
    });
  });

  section('Notifications, search, reports');

  await t('assignment, completion, overdue and revision notifications are created', async () => {
    const adminRes = await api('GET', '/api/notifications', { as: 'admin', expectStatus: 200 });
    const types = new Set(adminRes.data.notifications.map((n) => n.type));
    assert.ok(types.has('completed'));
    assert.ok(types.has('overdue'));
    const leoRes = await api('GET', '/api/notifications', { as: 'leo', expectStatus: 200 });
    const leoTypes = new Set(leoRes.data.notifications.map((n) => n.type));
    assert.ok(leoTypes.has('assignment'));
    assert.ok(leoTypes.has('overdue'));
    assert.ok(leoRes.data.notifications.every((n) => n.user_id === leo.id));
    assert.ok(
      leoRes.data.notifications.some((n) => n.type === 'assignment' && n.message.includes('by Cara Diaz')),
      'designers see which sales rep assigned the work'
    );
    const readRes = await api('POST', '/api/notifications/read', { as: 'admin', body: { all: true }, expectStatus: 200 });
    assert.equal(readRes.data.ok, true);
    const after = await api('GET', '/api/notifications', { as: 'admin', expectStatus: 200 });
    assert.equal(after.data.unread, 0);
  });

  await t('global search finds jobs, items and designers with role scoping', async () => {
    const res = await api('GET', `/api/search?q=${encodeURIComponent(job.job_number)}`, { as: 'admin', expectStatus: 200 });
    assert.ok(res.data.jobs.some((j) => j.id === job.id));
    assert.ok(res.data.items.some((i) => i.job_id === job.id));
    const dres = await api('GET', '/api/search?q=Acme', { as: 'dana', expectStatus: 200 });
    assert.equal(dres.data.jobs.length, 0);
    assert.ok(dres.data.items.every((i) => i.designer_id === dana.id));
    const names = await api('GET', `/api/search?q=${encodeURIComponent('Dana')}`, { as: 'admin', expectStatus: 200 });
    assert.ok(names.data.designers.some((d) => d.id === dana.id));
  });

  await t('performance report aggregates per-designer completion data', async () => {
    const res = await api('GET', `/api/reports/performance?period=daily&from=${addDays(today, -30)}&to=${today}`, {
      as: 'admin',
      expectStatus: 200,
    });
    const danaRow = res.data.designers.find((d) => d.designer_id === dana.id);
    assert.ok(danaRow);
    assert.ok(danaRow.completed >= 1);
    assert.ok(res.data.trend.length >= 1);
    assert.ok(res.data.totals.assigned >= 3);
  });

  await t('dashboard statistics come from live records with filters', async () => {
    const res = await api('GET', `/api/dashboard?designer=${leo.id}`, { as: 'admin', expectStatus: 200 });
    assert.ok(res.data.stats.total_items >= 1);
    assert.ok(res.data.workload.every((w) => w.designer_id === leo.id));
    const noData = await api('GET', `/api/dashboard?priority=low&designer=${mona.id}`, { as: 'admin', expectStatus: 200 });
    assert.equal(noData.data.stats.total_items, 0);
  });

  section('Excel exports');

  await t('jobs export is a valid workbook', async () => {
    const { res, buffer } = await download('/api/export/jobs', 'admin');
    assert.equal(res.status, 200);
    assert.match(String(res.headers.get('content-type')), /spreadsheetml/);
    const wb = XLSX.read(buffer, { type: 'buffer' });
    assert.ok(wb.SheetNames.includes('Jobs'));
    const rows = XLSX.utils.sheet_to_json(wb.Sheets.Jobs);
    assert.ok(rows.length >= 2);
    assert.ok('Job Number' in rows[0]);
    assert.ok('Production Deadline' in rows[0]);
  });

  await t('pending, completed, daily and performance exports are valid workbooks', async () => {
    for (const p of [
      '/api/export/pending',
      '/api/export/completed',
      `/api/export/daily?date=${today}`,
      `/api/export/performance?period=daily&from=${addDays(today, -30)}&to=${today}`,
    ]) {
      const { res, buffer } = await download(p, 'admin');
      assert.equal(res.status, 200, p);
      const wb = XLSX.read(buffer, { type: 'buffer' });
      assert.ok(wb.SheetNames.length >= 1, p);
    }
  });

  await t('export respects filters', async () => {
    const { buffer } = await download(`/api/export/items?designer=${leo.id}`, 'admin');
    const wb = XLSX.read(buffer, { type: 'buffer' });
    const rows = XLSX.utils.sheet_to_json(wb.Sheets['Design Items']);
    assert.ok(rows.length >= 1);
    assert.ok(rows.every((r) => r.Designer === 'Leo Marsh'));
    assert.ok('Production Deadline' in rows[0]);
    assert.ok(!('Priority' in rows[0]), 'item exports no longer carry per-item priority');
  });

  section('Job assignment report');

  function assignmentCell(report, csName, designerId) {
    const cs = report.data.customer_service.find((row) => row.name === csName);
    return cs?.cells[designerId] || { jobs: 0, completed: 0, pending: 0 };
  }

  await t('job assignment report is restricted to the administrator', async () => {
    await api('GET', '/api/reports/job-assignments', { as: 'admin', expectStatus: 200 });
    await api('GET', '/api/reports/job-assignments', { as: 'mona', expectStatus: 403 });
    await api('GET', '/api/reports/job-assignments', { as: 'cara', expectStatus: 403 });
    await api('GET', '/api/reports/job-assignments', { as: 'leo', expectStatus: 403 });
  });

  await t('job assignment report counts each job once and follows reassignment', async () => {
    const base = await api('GET', `/api/reports/job-assignments?from=${today}&to=${today}`, { as: 'admin', expectStatus: 200 });
    const baseLeo = assignmentCell(base, 'Cara Diaz', leo.id);
    const baseDana = assignmentCell(base, 'Cara Diaz', dana.id);
    const baseCara = base.data.customer_service.find((row) => row.name === 'Cara Diaz');

    const created = await api('POST', '/api/jobs', {
      as: 'cara',
      body: {
        name: 'Assignment Matrix Job',
        customer_company: 'Matrix Co',
        designer_id: leo.id,
        date_received: today,
        items: [{ name: 'Matrix Box' }, { name: 'Matrix Flyer' }],
      },
      expectStatus: 201,
    });
    await api('POST', '/api/jobs', {
      as: 'admin',
      body: {
        name: 'Admin Matrix Job',
        customer_company: 'Matrix Co',
        designer_id: leo.id,
        date_received: today,
        items: [{ name: 'Admin Box' }],
      },
      expectStatus: 201,
    });

    let report = await api('GET', `/api/reports/job-assignments?from=${today}&to=${today}`, { as: 'admin', expectStatus: 200 });
    let cell = assignmentCell(report, 'Cara Diaz', leo.id);
    assert.equal(cell.jobs, baseLeo.jobs + 1, 'a two-item job counts as one job');
    let caraRow = report.data.customer_service.find((row) => row.name === 'Cara Diaz');
    assert.equal(caraRow.total, baseCara.total + 1, 'jobs created by non-sales users are excluded');

    for (const item of created.data.items) {
      await api('POST', `/api/items/${item.id}/status`, {
        as: 'admin',
        body: { status: 'completed', remarks: 'Matrix report done' },
        expectStatus: 200,
      });
    }
    report = await api('GET', `/api/reports/job-assignments?from=${today}&to=${today}`, { as: 'admin', expectStatus: 200 });
    cell = assignmentCell(report, 'Cara Diaz', leo.id);
    assert.equal(cell.completed, baseLeo.completed + 1);
    assert.equal(cell.pending, cell.jobs - cell.completed);

    await api('PATCH', `/api/jobs/${created.data.job.id}`, {
      as: 'admin',
      body: { designer_id: dana.id },
      expectStatus: 200,
    });
    report = await api('GET', `/api/reports/job-assignments?from=${today}&to=${today}`, { as: 'admin', expectStatus: 200 });
    assert.equal(assignmentCell(report, 'Cara Diaz', leo.id).jobs, baseLeo.jobs, 'reassignment removes the job from the old designer');
    assert.equal(assignmentCell(report, 'Cara Diaz', dana.id).jobs, baseDana.jobs + 1, 'reassignment adds the job to the new designer');
    caraRow = report.data.customer_service.find((row) => row.name === 'Cara Diaz');
    assert.equal(caraRow.total, baseCara.total + 1, 'the job is still counted once for the sales rep');

    const leoTotal = report.data.designers.find((d) => d.id === leo.id).total;
    const leoFromMatrix = report.data.customer_service.reduce((sum, row) => sum + (row.cells[leo.id]?.jobs || 0), 0);
    assert.equal(leoTotal, leoFromMatrix, 'designer totals match the matrix');
  });

  await t('job assignment report filters by date range', async () => {
    const future = addDays(today, 1);
    const empty = await api('GET', `/api/reports/job-assignments?from=${future}&to=${future}`, { as: 'admin', expectStatus: 200 });
    assert.equal(empty.data.totals.jobs, 0);
    assert.equal(empty.data.customer_service.length, 0);
    const all = await api('GET', '/api/reports/job-assignments', { as: 'admin', expectStatus: 200 });
    assert.ok(all.data.totals.jobs >= 1);
    await api('GET', '/api/reports/job-assignments?from=not-a-date', { as: 'admin', expectStatus: 400 });
    await api('GET', `/api/reports/job-assignments?from=${addDays(today, 2)}&to=${today}`, { as: 'admin', expectStatus: 400 });
  });

  section('Account administration and audit');

  await t('admin cannot deactivate or demote their own account', async () => {
    await api('POST', `/api/users/${1}/status`, { as: 'admin', body: { status: 'inactive' }, expectStatus: 400 });
    await api('PATCH', '/api/users/1', { as: 'admin', body: { role: 'designer' }, expectStatus: 400 });
  });

  await t('deactivating a user revokes sessions and blocks login, history is retained', async () => {
    const res = await api('POST', `/api/users/${leo.id}/status`, {
      as: 'admin',
      body: { status: 'inactive' },
      expectStatus: 200,
    });
    assert.equal(res.data.user.status, 'inactive');
    await api('GET', '/api/workspace', { as: 'leo', expectStatus: 401 });
    const relogin = await api('POST', '/api/auth/login', { body: { username: 'leo', password: pass.leo } });
    assert.equal(relogin.status, 403);
    const item = await api('GET', `/api/items/${overdueItem.id}`, { as: 'admin', expectStatus: 200 });
    assert.equal(item.data.item.designer_id, leo.id);
    await api('POST', `/api/users/${leo.id}/status`, { as: 'admin', body: { status: 'active' }, expectStatus: 200 });
    await login('leo', 'leo', pass.leo);
  });

  await t('admin can reset a password; old sessions are revoked', async () => {
    const reset = await api('POST', `/api/users/${cara.id}/reset-password`, { as: 'admin', expectStatus: 200 });
    assert.ok(reset.data.temporary_password);
    await api('GET', '/api/dashboard', { as: 'cara', expectStatus: 401 });
    const relogin = await api('POST', '/api/auth/login', {
      body: { username: 'cara', password: reset.data.temporary_password },
      expectStatus: 200,
    });
    assert.equal(relogin.data.user.must_change_password, true);
    setCookieFrom(relogin.headers, 'cara');
    const changed = await api('POST', '/api/auth/change-password', {
      as: 'cara',
      body: { current_password: reset.data.temporary_password, new_password: pass.cara },
      expectStatus: 200,
    });
    setCookieFrom(changed.headers, 'cara');
  });

  await t('archiving an item hides it without affecting the rest of the job', async () => {
    const sleeve = items.find((i) => i.name === 'Paper Cup Sleeve');
    await api('POST', `/api/items/${sleeve.id}/archive`, { as: 'cara', expectStatus: 403 });
    await api('POST', `/api/items/${sleeve.id}/archive`, { as: 'admin', expectStatus: 200 });
    const res = await api('GET', `/api/jobs/${job.id}`, { as: 'admin', expectStatus: 200 });
    assert.equal(res.data.items.length, 3);
    assert.ok(!res.data.items.some((i) => i.id === sleeve.id));
  });

  await t('admin-only activity history records important actions', async () => {
    const res = await api('GET', '/api/activity?limit=200', { as: 'admin', expectStatus: 200 });
    const actions = new Set(res.data.activity.map((a) => a.action));
    for (const expected of ['login', 'user_created', 'job_created', 'item_status_changed', 'user_password_reset', 'item_archived']) {
      assert.ok(actions.has(expected), `activity log should include ${expected}`);
    }
  });

  await t('settings can be updated by admin only', async () => {
    const res = await api('PATCH', '/api/settings', { as: 'admin', body: { upcoming_days: 3 }, expectStatus: 200 });
    assert.equal(res.data.settings.upcoming_days, '3');
    const view = await api('GET', '/api/settings', { as: 'mona', expectStatus: 200 });
    assert.equal(view.data.settings.upcoming_days, '3');
  });

  await t('archived jobs disappear from job lists', async () => {
    const list = await api('GET', '/api/jobs', { as: 'admin', expectStatus: 200 });
    const archived = list.data.jobs.find((j) => j.name === 'Second Job');
    await api('POST', `/api/jobs/${archived.id}/archive`, { as: 'cara', expectStatus: 403 });
    await api('POST', `/api/jobs/${archived.id}/archive`, { as: 'admin', expectStatus: 200 });
    const after = await api('GET', '/api/jobs', { as: 'admin', expectStatus: 200 });
    assert.ok(!after.data.jobs.some((j) => j.id === archived.id));
  });

  await t('login rate limiting blocks brute force attempts', async () => {
    for (let i = 0; i < 10; i += 1) {
      await api('POST', '/api/auth/login', { body: { username: 'ghost', password: 'wrong-password' } });
    }
    const blocked = await api('POST', '/api/auth/login', { body: { username: 'ghost', password: 'wrong-password' } });
    assert.equal(blocked.status, 429);
  });

  await t('logout clears the session', async () => {
    const fresh = await api('POST', '/api/auth/login', { body: { username: 'mona', password: pass.mona }, expectStatus: 200 });
    setCookieFrom(fresh.headers, 'mona2');
    await api('POST', '/api/auth/logout', { as: 'mona2', expectStatus: 200 });
    await api('GET', '/api/workspace', { as: 'mona2', expectStatus: 401 });
  });

  await t('admin-account route serves SPA and registers multiple admin accounts', async () => {
    const pageRes = await fetch(`${base}/admin-account`);
    assert.equal(pageRes.status, 200);
    const html = await pageRes.text();
    assert.match(html, /<div id="app"/);

    await api('POST', '/api/auth/register-admin', {
      as: 'dana',
      body: { full_name: 'Blocked Designer', username: 'blocked.admin', email: 'blocked@company.local', password: 'Admin@Pass999' },
      expectStatus: 403,
    });

    const created = await api('POST', '/api/auth/register-admin', {
      body: { full_name: 'Second Admin', username: 'admin.two', email: 'admin2@company.local', password: 'Admin@Pass999' },
      expectStatus: 201,
    });
    assert.equal(created.data.user.role, 'admin');
    assert.equal(created.data.user.must_change_password, false);

    await api('POST', '/api/auth/register-admin', {
      body: { full_name: 'Duplicate Admin', username: 'admin.two', email: 'dup@company.local', password: 'Admin@Pass999' },
      expectStatus: 409,
    });

    const secondLogin = await login('admin2', 'admin.two', 'Admin@Pass999');
    assert.equal(secondLogin.role, 'admin');
    await api('GET', '/api/users', { as: 'admin2', expectStatus: 200 });

    const createdByAdmin = await api('POST', '/api/auth/register-admin', {
      as: 'admin2',
      body: { full_name: 'Third Admin', username: 'admin.three', email: 'admin3@company.local', password: 'Admin@Pass888' },
      expectStatus: 201,
    });
    assert.equal(createdByAdmin.data.user.role, 'admin');
  });

  await t('default bootstrap admin password falls back to admin123 when ADMIN_PASSWORD is unset', async () => {
    const prev = process.env.ADMIN_PASSWORD;
    delete process.env.ADMIN_PASSWORD;
    const tempDb = openDatabase(':memory:');
    try {
      const boot = ensureBootstrapAdmin(tempDb);
      assert.equal(boot.created, true);
      assert.equal(boot.username, 'admin');
      assert.equal(boot.password, 'admin123');
    } finally {
      tempDb.close();
      if (prev !== undefined) process.env.ADMIN_PASSWORD = prev;
    }
  });

  await t('built-in administrator account logs in without DB row and has full admin access', async () => {
    const inDb = db.prepare("SELECT id FROM users WHERE username = 'administrator' COLLATE NOCASE").get();
    assert.equal(inDb, undefined);

    const virtUser = await login('virt', 'administrator', 'password');
    assert.equal(virtUser.username, 'administrator');
    assert.equal(virtUser.role, 'admin');
    assert.equal(virtUser.is_virtual, true);
    assert.equal(virtUser.must_change_password, false);

    const me = await api('GET', '/api/auth/me', { as: 'virt', expectStatus: 200 });
    assert.equal(me.data.user.username, 'administrator');
    assert.equal(me.data.user.role, 'admin');

    await api('GET', '/api/users', { as: 'virt', expectStatus: 200 });
    const createdUser = await api('POST', '/api/users', {
      as: 'virt',
      body: { full_name: 'Virt Created', username: 'virt.created', email: 'virt@company.local', role: 'designer' },
      expectStatus: 201,
    });
    assert.equal(createdUser.data.user.username, 'virt.created');

    const createdJob = await api('POST', '/api/jobs', {
      as: 'virt',
      body: {
        name: 'Virtual Admin Job',
        customer_company: 'Virt Co',
        designer_id: dana.id,
        date_received: today,
        items: [{ name: 'Virt Box' }],
      },
      expectStatus: 201,
    });
    const virtItemId = createdJob.data.items[0].id;
    await api('POST', `/api/items/${virtItemId}/status`, {
      as: 'virt',
      body: { status: 'completed', remarks: 'Done by virtual admin' },
      expectStatus: 200,
    });
    await api('POST', `/api/items/${virtItemId}/production`, {
      as: 'virt',
      body: { completed: true },
      expectStatus: 200,
    });

    const prodAll = await api('GET', '/api/production?stage=all', { as: 'virt', expectStatus: 200 });
    assert.ok(prodAll.data.jobs.some((j) => j.id === createdJob.data.job.id));
    assert.ok(prodAll.data.jobs.some((j) => j.items.some((i) => i.status !== 'completed')));
    assert.ok(prodAll.data.jobs.some((j) => j.items.some((i) => i.production_status === 'completed')));

    const stillNotInDb = db.prepare("SELECT id FROM users WHERE username = 'administrator' COLLATE NOCASE").get();
    assert.equal(stillNotInDb, undefined);

    await api('POST', '/api/auth/logout', { as: 'virt', expectStatus: 200 });
    await api('GET', '/api/users', { as: 'virt', expectStatus: 401 });
  });

  console.log(`\n${passed} passed, ${failed} failed`);
}

main()
  .catch(() => {
    process.exitCode = 1;
  })
  .finally(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    try {
      db?.close();
    } catch {
      // ignore
    }
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        fs.unlinkSync(DB_PATH + suffix);
      } catch {
        // ignore
      }
    }
  });