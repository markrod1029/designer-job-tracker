'use strict';

const path = require('node:path');
const express = require('express');
const { authenticate, requireAuth, requirePasswordReady } = require('./auth');
const { authRoutes } = require('./routes/auth');
const { userRoutes } = require('./routes/users');
const { jobRoutes } = require('./routes/jobs');
const { reportRoutes } = require('./routes/reports');
const { notificationRoutes } = require('./routes/notifications');
const { exportRoutes } = require('./routes/exports');
const { searchRoutes } = require('./routes/search');
const { activityRoutes } = require('./routes/activity');
const { settingsRoutes } = require('./routes/settings');
const { libraryRoutes } = require('./routes/library');

function createApp(db, { publicDir = path.join(__dirname, '..', 'public'), libraryDir = process.env.LIBRARY_STORAGE_DIR || path.join(__dirname, '..', 'data', 'library'), onMutate = null } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'geolocation=(), camera=(), microphone=()');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
    );
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      if (req.headers['x-requested-with'] !== 'DesignerJobTracker') {
        return res.status(403).json({ error: 'Request blocked: missing application header' });
      }
      const origin = req.headers.origin;
      if (origin) {
        try {
          const originHost = new URL(origin).host;
          if (originHost !== req.headers.host) {
            return res.status(403).json({ error: 'Cross-origin requests are not allowed' });
          }
        } catch {
          return res.status(403).json({ error: 'Invalid origin' });
        }
      }
      if (typeof onMutate === 'function') {
        res.once('finish', () => {
          if (res.statusCode < 500) onMutate();
        });
      }
    }
    return next();
  });

  app.get('/api/health', (req, res) => res.json({ ok: true, time: new Date().toISOString() }));

  app.use('/api', authenticate(db));
  app.use('/api/auth', authRoutes(db));

  const protectedApi = express.Router();
  protectedApi.use(requireAuth, requirePasswordReady);
  protectedApi.use('/users', userRoutes(db));
  protectedApi.use(jobRoutes(db));
  protectedApi.use(reportRoutes(db));
  protectedApi.use(notificationRoutes(db));
  protectedApi.use(exportRoutes(db));
  protectedApi.use(searchRoutes(db));
  protectedApi.use(activityRoutes(db));
  protectedApi.use(settingsRoutes(db));
  protectedApi.use(libraryRoutes(db, { storageDir: libraryDir }));
  app.use('/api', protectedApi);

  app.use('/api', (req, res) => res.status(404).json({ error: 'API endpoint not found' }));

  app.use(
    express.static(publicDir, {
      index: false,
      maxAge: 0,
      setHeaders(res, filePath) {
        if (filePath.endsWith('.html') || filePath.endsWith('.js') || filePath.endsWith('.css')) {
          res.setHeader('Cache-Control', 'no-store');
        }
      },
    })
  );

  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.setHeader('Cache-Control', 'no-store');
    return res.sendFile(path.join(publicDir, 'index.html'));
  });

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
    if (status >= 500) console.error(err);
    const message = status >= 500 ? 'An unexpected server error occurred' : err.message;
    if (req.path.startsWith('/api/')) return res.status(status).json({ error: message });
    return res.status(status).send(message);
  });

  return app;
}

module.exports = { createApp };