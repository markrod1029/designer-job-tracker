'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const { Readable, Transform } = require('node:stream');
const { requireRole, audit } = require('../auth');
const {
  asyncHandler,
  HttpError,
  nowIso,
  parseId,
  requireString,
  optionalString,
  escapeLike,
  clampInt,
} = require('../util');

const ALLOWED_EXTENSIONS = new Set(['ai', 'pdf', 'eps', 'svg', 'cdr', 'psd', 'png', 'jpg', 'jpeg']);
const MIME_BY_EXT = {
  ai: 'application/postscript',
  pdf: 'application/pdf',
  eps: 'application/postscript',
  svg: 'image/svg+xml',
  cdr: 'application/octet-stream',
  psd: 'image/vnd.adobe.photoshop',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
};
const RASTER_EXTENSIONS = new Set(['png', 'jpg', 'jpeg']);
const MAX_FILE_BYTES = 40 * 1024 * 1024;
const UPLOAD_ROLES = ['admin', 'designer'];

function parseMeasure(value, field) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 100000) throw new HttpError(400, `${field} must be a positive number`);
  return Math.round(n * 100) / 100;
}

function normalizeKind(value) {
  const kind = String(value || 'dieline').toLowerCase();
  if (!['dieline', 'design'].includes(kind)) throw new HttpError(400, 'File type must be dieline or design');
  return kind;
}

function normalizeUnit(value) {
  const unit = String(value || 'mm').toLowerCase();
  if (!['mm', 'cm', 'in'].includes(unit)) throw new HttpError(400, 'Unit must be mm, cm or in');
  return unit;
}

async function parseMultipart(req) {
  const declared = Number(req.headers['content-length'] || 0);
  if (declared && declared > MAX_FILE_BYTES + 2 * 1024 * 1024) {
    throw new HttpError(413, 'The file is too large — maximum size is 40 MB');
  }
  let received = 0;
  let tooLarge = false;
  const limiter = new Transform({
    transform(chunk, encoding, callback) {
      received += chunk.length;
      if (received > MAX_FILE_BYTES + 2 * 1024 * 1024) {
        tooLarge = true;
        callback(new Error('upload too large'));
        return;
      }
      callback(null, chunk);
    },
  });
  req.pipe(limiter);
  try {
    return await new Response(Readable.toWeb(limiter), {
      headers: { 'content-type': req.headers['content-type'] || '' },
    }).formData();
  } catch (err) {
    if (tooLarge) throw new HttpError(413, 'The file is too large — maximum size is 40 MB');
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, 'Could not read the uploaded file');
  }
}

function readUploadedFile(form) {
  const file = form.get('file');
  if (!file || typeof file === 'string' || typeof file.arrayBuffer !== 'function') {
    throw new HttpError(400, 'Choose a file to upload');
  }
  if (!file.size) throw new HttpError(400, 'The selected file is empty');
  if (file.size > MAX_FILE_BYTES) throw new HttpError(413, 'The file is too large — maximum size is 40 MB');
  const originalName = String(file.name || 'file').replace(/[\r\n]/g, ' ').trim().slice(0, 255);
  const extension = path.extname(originalName).slice(1).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(extension)) {
    throw new HttpError(400, 'Unsupported file type. Allowed: AI, PDF, EPS, SVG, CDR, PSD, PNG, JPG');
  }
  return {
    file,
    originalName: originalName || `file.${extension}`,
    extension,
    mimeType: MIME_BY_EXT[extension] || 'application/octet-stream',
  };
}

function field(form, name) {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
}

function serialize(row) {
  if (!row) return null;
  const previewable = RASTER_EXTENSIONS.has(row.extension) || row.extension === 'pdf';
  return {
    ...row,
    previewable,
    image_preview: RASTER_EXTENSIONS.has(row.extension),
    download_url: `/api/library/files/${row.id}/download`,
    preview_url: previewable ? `/api/library/files/${row.id}/preview` : null,
  };
}

function libraryRoutes(db, { storageDir }) {
  fs.mkdirSync(storageDir, { recursive: true });
  const router = express.Router();

  const FILE_SELECT = `
    SELECT f.*, c.name AS category_name, u.full_name AS uploaded_by_name
    FROM library_files f
    JOIN library_categories c ON c.id = f.category_id
    JOIN users u ON u.id = f.uploaded_by`;

  const getFile = (id) => db.prepare(`${FILE_SELECT} WHERE f.id = ?`).get(id);
  const getCategory = (id) => db.prepare('SELECT * FROM library_categories WHERE id = ?').get(id);
  const canManage = (user, file) => user.role === 'admin' || (user.role === 'designer' && file.uploaded_by === user.id);

  function resolveUploaderId(user) {
    if (user && !user.is_virtual) return user.id;
    const admin = db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1").get();
    if (admin) return admin.id;
    const anyUser = db.prepare('SELECT id FROM users ORDER BY id ASC LIMIT 1').get();
    if (!anyUser) throw new HttpError(400, 'At least one user account is required to store library uploads');
    return anyUser.id;
  }

  function requireStoredFile(row) {
    const abs = path.join(storageDir, path.basename(row.stored_name));
    if (!fs.existsSync(abs)) throw new HttpError(404, 'The stored file is missing — please upload it again');
    return abs;
  }

  async function writeStoredFile(uploaded) {
    const storedName = `${crypto.randomUUID().replace(/-/g, '')}.${uploaded.extension}`;
    const abs = path.join(storageDir, storedName);
    const temp = `${abs}.upload`;
    const buffer = Buffer.from(await uploaded.file.arrayBuffer());
    await fs.promises.writeFile(temp, buffer, { mode: 0o600 });
    await fs.promises.rename(temp, abs);
    return { storedName, abs };
  }

  async function removeStored(name) {
    if (!name) return;
    try {
      await fs.promises.rm(path.join(storageDir, path.basename(name)), { force: true });
    } catch {
      // missing file cleanup is best-effort
    }
  }

  function categoryPayload(body) {
    return {
      name: requireString(body?.name, 'Category name', { max: 60 }),
    };
  }

  router.get(
    '/library/overview',
    asyncHandler(async (req, res) => {
      const totals = db
        .prepare(
          `SELECT COUNT(*) AS total,
                  SUM(CASE WHEN kind = 'dieline' THEN 1 ELSE 0 END) AS dielines,
                  SUM(CASE WHEN kind = 'design' THEN 1 ELSE 0 END) AS designs
           FROM library_files`
        )
        .get();
      const categories = db
        .prepare(
          `SELECT c.*, COUNT(f.id) AS file_count
           FROM library_categories c
           LEFT JOIN library_files f ON f.category_id = c.id
           GROUP BY c.id
           ORDER BY c.sort_order ASC, c.name COLLATE NOCASE ASC`
        )
        .all();
      const recent = db.prepare(`${FILE_SELECT} ORDER BY f.created_at DESC, f.id DESC LIMIT 8`).all();
      res.json({
        stats: {
          total: Number(totals.total || 0),
          dielines: Number(totals.dielines || 0),
          designs: Number(totals.designs || 0),
          categories: categories.length,
        },
        categories,
        recent: recent.map(serialize),
      });
    })
  );

  router.get(
    '/library/files',
    asyncHandler(async (req, res) => {
      const q = String(req.query.q || '').trim().slice(0, 120);
      const category = req.query.category ? parseId(req.query.category, 'category') : null;
      const kind = req.query.kind ? normalizeKind(req.query.kind) : null;
      const sort = ['newest', 'oldest', 'name'].includes(req.query.sort) ? req.query.sort : 'newest';
      const page = clampInt(req.query.page, 1, 1, 100000);
      const pageSize = clampInt(req.query.pageSize, 24, 1, 60);

      const where = [];
      const params = [];
      if (q) {
        const like = `%${escapeLike(q)}%`;
        where.push(
          `(f.title LIKE ? ESCAPE '\\' OR f.product_name LIKE ? ESCAPE '\\' OR f.file_name LIKE ? ESCAPE '\\'
            OR COALESCE(f.description, '') LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\'
            OR COALESCE(CAST(f.width AS TEXT), '') LIKE ? ESCAPE '\\'
            OR COALESCE(CAST(f.height AS TEXT), '') LIKE ? ESCAPE '\\'
            OR COALESCE(CAST(f.length AS TEXT), '') LIKE ? ESCAPE '\\')`
        );
        params.push(like, like, like, like, like, like, like, like);
      }
      if (category) {
        where.push('f.category_id = ?');
        params.push(category);
      }
      if (kind) {
        where.push('f.kind = ?');
        params.push(kind);
      }
      const whereSql = where.length ? ` WHERE ${where.join(' AND ')}` : '';
      const orderSql =
        sort === 'oldest'
          ? ' ORDER BY f.created_at ASC, f.id ASC'
          : sort === 'name'
            ? ' ORDER BY f.title COLLATE NOCASE ASC, f.id ASC'
            : ' ORDER BY f.created_at DESC, f.id DESC';

      const total = Number(db.prepare(`SELECT COUNT(*) AS n FROM library_files f JOIN library_categories c ON c.id = f.category_id${whereSql}`).get(...params).n || 0);
      const rows = db
        .prepare(`${FILE_SELECT}${whereSql}${orderSql} LIMIT ? OFFSET ?`)
        .all(...params, pageSize, (page - 1) * pageSize);
      res.json({ files: rows.map(serialize), total, page, pageSize });
    })
  );

  router.get(
    '/library/files/:id',
    asyncHandler(async (req, res) => {
      const row = getFile(parseId(req.params.id));
      if (!row) throw new HttpError(404, 'File not found');
      res.json({ file: serialize(row) });
    })
  );

  router.post(
    '/library/files',
    requireRole(...UPLOAD_ROLES),
    asyncHandler(async (req, res) => {
      const form = await parseMultipart(req);
      const uploaded = readUploadedFile(form);
      const title = requireString(field(form, 'title') || uploaded.originalName.replace(/\.[^.]+$/, ''), 'File name', { max: 160 });
      const productName = requireString(field(form, 'product_name'), 'Product name', { max: 160 });
      const kind = normalizeKind(field(form, 'kind'));
      const categoryId = parseId(field(form, 'category_id'), 'category');
      if (!getCategory(categoryId)) throw new HttpError(400, 'Choose a valid category');
      const width = parseMeasure(field(form, 'width'), 'Width');
      const height = parseMeasure(field(form, 'height'), 'Height');
      const length = parseMeasure(field(form, 'length'), 'Length');
      const unit = normalizeUnit(field(form, 'unit'));
      const description = optionalString(field(form, 'description'), 'Description', { max: 2000 });

      const stored = await writeStoredFile(uploaded);
      const now = nowIso();
      try {
        const result = db
          .prepare(
            `INSERT INTO library_files
             (title, product_name, kind, category_id, file_name, stored_name, extension, mime_type, size_bytes,
              width, height, length, unit, description, uploaded_by, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            title,
            productName,
            kind,
            categoryId,
            uploaded.originalName,
            stored.storedName,
            uploaded.extension,
            uploaded.mimeType,
            uploaded.file.size,
            width,
            height,
            length,
            unit,
            description,
            resolveUploaderId(req.user),
            now,
            now
          );
        const id = Number(result.lastInsertRowid);
        audit(db, req, 'library_file_uploaded', 'library_file', id, { title, kind, category_id: categoryId });
        res.status(201).json({ file: serialize(getFile(id)) });
      } catch (err) {
        await removeStored(stored.storedName);
        throw err;
      }
    })
  );

  router.patch(
    '/library/files/:id',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const row = getFile(id);
      if (!row) throw new HttpError(404, 'File not found');
      if (!canManage(req.user, row)) throw new HttpError(403, 'You can only edit files you uploaded');

      const body = req.body || {};
      const changes = {
        title: requireString(body.title, 'File name', { max: 160 }),
        product_name: requireString(body.product_name, 'Product name', { max: 160 }),
        kind: normalizeKind(body.kind),
        category_id: parseId(body.category_id, 'category'),
        width: parseMeasure(body.width, 'Width'),
        height: parseMeasure(body.height, 'Height'),
        length: parseMeasure(body.length, 'Length'),
        unit: normalizeUnit(body.unit),
        description: optionalString(body.description, 'Description', { max: 2000 }),
      };
      if (!getCategory(changes.category_id)) throw new HttpError(400, 'Choose a valid category');
      db.prepare(
        `UPDATE library_files SET title = ?, product_name = ?, kind = ?, category_id = ?, width = ?, height = ?,
         length = ?, unit = ?, description = ?, updated_at = ? WHERE id = ?`
      ).run(
        changes.title,
        changes.product_name,
        changes.kind,
        changes.category_id,
        changes.width,
        changes.height,
        changes.length,
        changes.unit,
        changes.description,
        nowIso(),
        id
      );
      audit(db, req, 'library_file_updated', 'library_file', id, { title: changes.title });
      res.json({ file: serialize(getFile(id)) });
    })
  );

  router.post(
    '/library/files/:id/replace',
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const row = getFile(id);
      if (!row) throw new HttpError(404, 'File not found');
      if (!canManage(req.user, row)) throw new HttpError(403, 'You can only replace files you uploaded');
      const form = await parseMultipart(req);
      const uploaded = readUploadedFile(form);
      const stored = await writeStoredFile(uploaded);
      try {
        db.prepare(
          `UPDATE library_files SET file_name = ?, stored_name = ?, extension = ?, mime_type = ?, size_bytes = ?, updated_at = ? WHERE id = ?`
        ).run(uploaded.originalName, stored.storedName, uploaded.extension, uploaded.mimeType, uploaded.file.size, nowIso(), id);
      } catch (err) {
        await removeStored(stored.storedName);
        throw err;
      }
      await removeStored(row.stored_name);
      audit(db, req, 'library_file_replaced', 'library_file', id, { title: row.title, file_name: uploaded.originalName });
      res.json({ file: serialize(getFile(id)) });
    })
  );

  router.delete(
    '/library/files/:id',
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const row = getFile(id);
      if (!row) throw new HttpError(404, 'File not found');
      db.prepare('DELETE FROM library_files WHERE id = ?').run(id);
      await removeStored(row.stored_name);
      audit(db, req, 'library_file_deleted', 'library_file', id, { title: row.title, file_name: row.file_name });
      res.json({ ok: true });
    })
  );

  router.get(
    '/library/files/:id/download',
    asyncHandler(async (req, res) => {
      const row = getFile(parseId(req.params.id));
      if (!row) throw new HttpError(404, 'File not found');
      const abs = requireStoredFile(row);
      const safeName = row.file_name.replace(/["\r\n]/g, '_');
      res.setHeader('Content-Type', row.mime_type);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${safeName.replace(/[^\x20-\x7E]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(row.file_name)}`
      );
      res.sendFile(abs);
    })
  );

  router.get(
    '/library/files/:id/preview',
    asyncHandler(async (req, res) => {
      const row = getFile(parseId(req.params.id));
      if (!row) throw new HttpError(404, 'File not found');
      if (!RASTER_EXTENSIONS.has(row.extension) && row.extension !== 'pdf') {
        throw new HttpError(415, 'Preview is not supported for this file type');
      }
      const abs = requireStoredFile(row);
      res.setHeader('Content-Type', row.mime_type);
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      res.setHeader('Content-Security-Policy', row.extension === 'pdf' ? "frame-ancestors 'self'" : "default-src 'none'");
      res.sendFile(abs);
    })
  );

  router.post(
    '/library/categories',
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const { name } = categoryPayload(req.body);
      const exists = db.prepare('SELECT id FROM library_categories WHERE name = ? COLLATE NOCASE').get(name);
      if (exists) throw new HttpError(400, 'That category already exists');
      const max = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS n FROM library_categories').get().n;
      const result = db
        .prepare('INSERT INTO library_categories (name, sort_order, created_at) VALUES (?, ?, ?)')
        .run(name, Number(max) + 10, nowIso());
      const id = Number(result.lastInsertRowid);
      audit(db, req, 'library_category_created', 'library_category', id, { name });
      res.status(201).json({ category: { ...getCategory(id), file_count: 0 } });
    })
  );

  router.patch(
    '/library/categories/:id',
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      if (!getCategory(id)) throw new HttpError(404, 'Category not found');
      const { name } = categoryPayload(req.body);
      const clash = db.prepare('SELECT id FROM library_categories WHERE name = ? COLLATE NOCASE AND id != ?').get(name, id);
      if (clash) throw new HttpError(400, 'That category already exists');
      db.prepare('UPDATE library_categories SET name = ? WHERE id = ?').run(name, id);
      audit(db, req, 'library_category_renamed', 'library_category', id, { name });
      const count = db.prepare('SELECT COUNT(*) AS n FROM library_files WHERE category_id = ?').get(id).n;
      res.json({ category: { ...getCategory(id), file_count: Number(count) } });
    })
  );

  router.delete(
    '/library/categories/:id',
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const category = getCategory(id);
      if (!category) throw new HttpError(404, 'Category not found');
      const count = Number(db.prepare('SELECT COUNT(*) AS n FROM library_files WHERE category_id = ?').get(id).n || 0);
      if (count > 0) throw new HttpError(400, 'Move or delete the files in this category first');
      db.prepare('DELETE FROM library_categories WHERE id = ?').run(id);
      audit(db, req, 'library_category_deleted', 'library_category', id, { name: category.name });
      res.json({ ok: true });
    })
  );

  return router;
}

module.exports = { libraryRoutes };
