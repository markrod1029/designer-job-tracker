import { createRequire } from 'node:module';
import { onShutdown } from '@netlify/server';

const require = createRequire(import.meta.url);
const { startApp } = require('../../src/start.js');

/**
 * @typedef {object} AppRuntime
 * @property {import('express').Express} app
 * @property {{ created: boolean, username: string, password?: string }} bootstrap
 * @property {() => Promise<void>} shutdown
 */

/** @type {AppRuntime} */
let runtime;

try {
  runtime = await startApp();
} catch (err) {
  console.error('Failed to start Designer Job Tracker on Netlify:', err);
  throw err;
}

if (runtime.bootstrap.created) {
  console.log('First-run admin created. Set ADMIN_PASSWORD in Netlify before the first deploy if you want a known password.');
  console.log(`Username: ${runtime.bootstrap.username}`);
  if (!process.env.ADMIN_PASSWORD && runtime.bootstrap.password) {
    console.log(`Password: ${runtime.bootstrap.password}`);
  }
}

onShutdown(async ({ drained }) => {
  await drained;
  await runtime.shutdown();
});

export default runtime.app;
