'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PROJECT_ROOT = path.join(__dirname, '..');

// Netlify Server's read-only filesystem reports ENOENT (not EROFS) when creating
// a directory next to the app, so it has to count as "not writable" too.
const NOT_WRITABLE_CODES = new Set(['EACCES', 'EROFS', 'EPERM', 'ENOENT']);

function isWritableDir(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch (err) {
    if (err && NOT_WRITABLE_CODES.has(err.code)) return false;
    throw err;
  }
}

function resolveDataDir() {
  if (process.env.DATA_DIR) return path.resolve(process.env.DATA_DIR);
  const localDir = path.join(PROJECT_ROOT, 'data');
  if (isWritableDir(localDir)) return localDir;
  return path.join(os.tmpdir(), 'designer-job-tracker');
}

function resolveDbPath(dataDir) {
  if (!process.env.DB_PATH) return path.join(dataDir, 'designer-job-tracker.db');
  if (process.env.DB_PATH === ':memory:') return ':memory:';
  return path.resolve(process.env.DB_PATH);
}

function resolveLibraryDir(dataDir) {
  return process.env.LIBRARY_STORAGE_DIR
    ? path.resolve(process.env.LIBRARY_STORAGE_DIR)
    : path.join(dataDir, 'library');
}

function isNetlifyRuntime() {
  return (
    process.env.NETLIFY === 'true' ||
    Boolean(process.env.NETLIFY_BLOBS_CONTEXT) ||
    Boolean(process.env.SITE_ID) ||
    Boolean(process.env.NETLIFY_SERVER)
  );
}

module.exports = {
  PROJECT_ROOT,
  resolveDataDir,
  resolveDbPath,
  resolveLibraryDir,
  isNetlifyRuntime,
};
