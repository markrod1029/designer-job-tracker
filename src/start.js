'use strict';

const os = require('node:os');
const { openDatabase, ensureBootstrapAdmin, getSettings } = require('./db');
const { createApp } = require('./app');
const { pruneExpiredSessions } = require('./auth');
const { sweepDeadlines } = require('./notifications');
const { resolveDataDir, resolveDbPath, resolveLibraryDir, isNetlifyRuntime } = require('./paths');
const netlifyPersist = require('./netlify-persist');

async function startApp() {
  const dataDir = resolveDataDir();
  const dbPath = resolveDbPath(dataDir);
  const libraryDir = resolveLibraryDir(dataDir);
  const persistEnabled =
    dbPath !== ':memory:' &&
    (isNetlifyRuntime() || dataDir.startsWith(os.tmpdir()));

  if (persistEnabled) {
    const restored = await netlifyPersist.restorePersistedData({ dbPath, libraryDir });
    if (restored.restoredDb || restored.restoredFiles) {
      console.log(`Restored Netlify data: db=${restored.restoredDb} libraryFiles=${restored.restoredFiles}`);
    }
  }

  const db = openDatabase(dbPath);
  const bootstrap = ensureBootstrapAdmin(db);
  const settings = getSettings(db);

  pruneExpiredSessions(db);
  sweepDeadlines(db);

  const maintenanceTimer = setInterval(() => {
    try {
      pruneExpiredSessions(db);
      sweepDeadlines(db);
    } catch (err) {
      console.error('Background maintenance failed:', err);
    }
  }, 15 * 60 * 1000);
  maintenanceTimer.unref();

  let persistTimer = null;
  let persistChain = Promise.resolve();

  function persistNow() {
    if (!persistEnabled) return Promise.resolve(false);
    persistChain = persistChain
      .then(() => netlifyPersist.persistAll({ db, dbPath, libraryDir }))
      .catch((err) => {
        console.error('Background persist failed:', err);
        return false;
      });
    return persistChain;
  }

  if (persistEnabled) {
    persistTimer = setInterval(() => {
      persistNow();
    }, 30 * 1000);
    persistTimer.unref();
    persistNow();
  }

  const app = createApp(db, {
    libraryDir,
    onMutate: persistEnabled ? () => { persistNow(); } : null,
  });

  async function shutdown() {
    clearInterval(maintenanceTimer);
    if (persistTimer) clearInterval(persistTimer);
    if (persistEnabled) {
      await persistNow();
    }
    try {
      db.close();
    } catch (err) {
      console.error('Database close failed:', err);
    }
  }

  return { app, db, dbPath, libraryDir, settings, bootstrap, persistEnabled, persistNow, shutdown };
}

module.exports = { startApp };
