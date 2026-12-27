'use strict';

const fs = require('node:fs');
const path = require('node:path');

const STORE_NAME = process.env.NETLIFY_BLOB_STORE || 'job-tracker';
const DB_KEY = 'database/job-tracker.db';
const LIBRARY_PREFIX = 'library/';

function logPersistError(action, err) {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`Netlify persist ${action} failed: ${message}`);
}

function getPersistStore() {
  try {
    const { getStore } = require('@netlify/blobs');
    return getStore({ name: STORE_NAME, consistency: 'strong' });
  } catch (err) {
    logPersistError('init', err);
    return null;
  }
}

async function readBlobBuffer(store, key) {
  const value = await store.get(key, { type: 'arrayBuffer' });
  if (!value) return null;
  return Buffer.from(value);
}

async function restorePersistedData({ dbPath, libraryDir }) {
  const store = getPersistStore();
  if (!store) return { restoredDb: false, restoredFiles: 0 };

  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  fs.mkdirSync(libraryDir, { recursive: true });

  let restoredDb = false;
  try {
    if (!fs.existsSync(dbPath)) {
      const dbBuffer = await readBlobBuffer(store, DB_KEY);
      if (dbBuffer && dbBuffer.length > 0) {
        fs.writeFileSync(dbPath, dbBuffer);
        restoredDb = true;
      }
    }
  } catch (err) {
    logPersistError('database restore', err);
  }

  let restoredFiles = 0;
  try {
    const listed = await store.list({ prefix: LIBRARY_PREFIX });
    for (const blob of listed.blobs || []) {
      const fileName = path.basename(blob.key);
      if (!fileName || fileName === '.' || fileName === '..') continue;
      const target = path.join(libraryDir, fileName);
      if (fs.existsSync(target)) continue;
      const fileBuffer = await readBlobBuffer(store, blob.key);
      if (!fileBuffer) continue;
      fs.writeFileSync(target, fileBuffer);
      restoredFiles += 1;
    }
  } catch (err) {
    logPersistError('library restore', err);
  }

  return { restoredDb, restoredFiles };
}

function checkpointDatabase(db) {
  db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
}

async function persistDatabase(store, db, dbPath) {
  checkpointDatabase(db);
  const dbBuffer = fs.readFileSync(dbPath);
  await store.set(DB_KEY, dbBuffer);
}

async function persistLibrary(store, libraryDir) {
  if (!fs.existsSync(libraryDir)) return;
  const localNames = new Set(
    fs.readdirSync(libraryDir).filter((name) => fs.statSync(path.join(libraryDir, name)).isFile())
  );

  for (const name of localNames) {
    const fileBuffer = fs.readFileSync(path.join(libraryDir, name));
    await store.set(`${LIBRARY_PREFIX}${name}`, fileBuffer);
  }

  const listed = await store.list({ prefix: LIBRARY_PREFIX });
  for (const blob of listed.blobs || []) {
    const fileName = path.basename(blob.key);
    if (!localNames.has(fileName)) {
      await store.delete(blob.key);
    }
  }
}

async function persistAll({ db, dbPath, libraryDir }) {
  if (dbPath === ':memory:') return false;
  const store = getPersistStore();
  if (!store) return false;
  try {
    await persistDatabase(store, db, dbPath);
    await persistLibrary(store, libraryDir);
    return true;
  } catch (err) {
    logPersistError('save', err);
    return false;
  }
}

module.exports = {
  restorePersistedData,
  persistAll,
};
