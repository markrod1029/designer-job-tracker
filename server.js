'use strict';

const { startApp } = require('./src/start');

const port = Number.parseInt(process.env.PORT || '3000', 10);
const host = process.env.HOST || '0.0.0.0';

function startLocalServer(runtime) {
  const server = runtime.app.listen(port, host, () => {
    console.log('');
    console.log('  Designer Job Tracker');
    console.log(`  ${runtime.settings.org_name}`);
    console.log(`  Local:   http://localhost:${port}`);
    console.log(`  Data:    ${runtime.dbPath}`);
    if (runtime.bootstrap.created) {
      console.log('');
      console.log('  ================= FIRST-RUN ADMIN ACCOUNT =================');
      console.log(`  Username: ${runtime.bootstrap.username}`);
      console.log(`  Password: ${runtime.bootstrap.password}`);
      console.log('  You will be asked to change this password on first login.');
      console.log('  This password is shown only once.');
      console.log('  ==========================================================');
    }
    console.log('');
  });

  function shutdown(signal) {
    console.log(`\n${signal} received, shutting down...`);
    server.close(() => {
      runtime
        .shutdown()
        .catch((err) => {
          console.error('Shutdown failed:', err);
        })
        .finally(() => {
          process.exit(0);
        });
    });
    setTimeout(() => process.exit(0), 5000).unref();
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startApp()
  .then((runtime) => {
    startLocalServer(runtime);
  })
  .catch((err) => {
    console.error('Failed to start Designer Job Tracker:', err);
    process.exit(1);
  });
