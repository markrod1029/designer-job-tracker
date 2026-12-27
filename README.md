# Designer Job Tracker

Production-ready job and design-item tracking for a packaging and printing company. Built as a small Node.js application with Express, SQLite (the built-in `node:sqlite` driver) and a dependency-free browser SPA.

## What it does

- **Roles & permissions** — Admin, Manager, Customer Service and Designer, enforced by the server on every API call.
- **Jobs & design items** — automatic job numbers (`JOB-2026-001`), unlimited items per job with material, quantity, size, lamination, color, finishing and cost.
- **Designer workspace** — each designer sees only their own work, with quick Start / Complete / Hold / Revision actions and mandatory remarks for holds and revisions.
- **Daily tracking** — an as-of-date activity report plus pending and overdue snapshots that never change when today's statuses change.
- **Dashboard & reports** — live counts, designer workload, daily/weekly/monthly completion charts, pending items, completed records, completion rates and average working days.
- **Notifications** — assignments, deadline changes, upcoming deadlines, overdue items, completions and revisions.
- **Excel exports** — jobs, all items, pending, completed, daily activity and designer performance.
- **Audit trail** — logins, failed logins, account changes, status transitions, assignments and exports are recorded in an append-only activity log.

## Requirements

- Node.js **24 or newer** recommended (the app uses the built-in `node:sqlite` module; Node 22.5+ may require the `--experimental-sqlite` flag).
- No database server is required — SQLite stores everything in a local file.

## Quick start

```bash
npm install
npm start
```

The server listens on <http://localhost:3000>. On the very first run it creates a bootstrap administrator and prints the credentials **once** in the terminal:

```
================= FIRST-RUN ADMIN ACCOUNT =================
Username: admin
Password: <generated>
You will be asked to change this password on first login.
```

Sign in as that admin and choose a new password when prompted. If you prefer to set the first password yourself, start with:

```bash
ADMIN_PASSWORD='YourStrongPassword1' npm start
```

### Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `HOST` | `0.0.0.0` | Bind address |
| `DB_PATH` | `data/designer-job-tracker.db` | SQLite file location |
| `ADMIN_PASSWORD` | randomly generated | Only used when no admin account exists |

## Demo data (optional)

To explore the app with realistic jobs and accounts, seed a **fresh** database:

```bash
DB_PATH=data/demo.db npm run seed:demo
DB_PATH=data/demo.db npm start
```

Demo accounts all use the password `Demo@2026`:

| Role | Usernames |
| --- | --- |
| Admin | `admin` / `Admin@2026` (must change on first login) |
| Manager | `mark.manager` |
| Customer Service | `sam.service` |
| Designers | `maya.design`, `leo.design`, `rina.design` |

The seed script refuses to run if the target database already contains jobs, so it cannot overwrite live records.

## Testing

```bash
npm test
```

`scripts/integration-test.js` starts the app on an in-memory database and exercises authentication, forced password change, RBAC on every role, job/item creation, status transitions, immutable history, daily reports, notifications, exports and account deactivation.

## Project layout

```
server.js               entry point, database bootstrap, maintenance timer
src/
  app.js                Express app, security headers, static files
  db.js                 schema + migration/bootstrap helpers
  auth.js               sessions, login throttling, RBAC middleware, audit log
  passwords.js          scrypt hashing and temporary-password generation
  stats.js              dashboard, reports, working-day calculations
  notifications.js      assignment/deadline/overdue notification rules
  routes/               auth, users, jobs, reports, exports, search,
                        notifications, activity, settings
public/
  index.html
  css/styles.css
  js/                   ES-module SPA (router, pages, modals, charts, UI kit)
scripts/
  integration-test.js   end-to-end API tests
  seed-demo.js          optional demo fixtures
data/                   SQLite database (git-ignored)
```

## Security notes

- Passwords are hashed with **scrypt** (`scrypt$N$r$p$salt$hash`). Plain-text passwords are never stored; temporary passwords are shown once when an account is created or reset.
- Sessions use an opaque random token; only its SHA-256 hash is stored. The cookie is `HttpOnly`, `SameSite=Lax` (and `Secure` when served over HTTPS). Sessions slide on activity and are capped by the Admin setting (1–72 hours).
- Mutating API requests require the `X-Requested-With: DesignerJobTracker` header, and a strict Content-Security-Policy blocks third-party scripts.
- Failed logins are throttled per IP + username (10 failures / 15 minutes).
- The server re-checks permissions on every endpoint: designers can only read/update their own items; only Admins manage accounts and settings; Managers can work with jobs and reports but not users or settings.
- Deactivating an account revokes its sessions but keeps historical jobs, items and audit records.
- Status and assignment history are append-only; daily reports derive from that history, so past reports stay accurate.
- Responses are escaped: the UI renders data with `textContent`/DOM nodes, never HTML strings.

## Deployment notes

- **Windows 11 office LAN install:** see [`WINDOWS-LAN-SETUP.md`](WINDOWS-LAN-SETUP.md) — run `deploy\windows\install.ps1` on the office server PC to allow local-subnet access only and start the app automatically at boot.
- **Public domain with HTTPS (VPS):** see [`ONLINE-DOMAIN-SETUP.md`](ONLINE-DOMAIN-SETUP.md) — Node 24 + systemd + Caddy reverse proxy with automatic TLS.
- **Netlify:** see [`NETLIFY.md`](NETLIFY.md) — static frontend plus Netlify Server, with SQLite and library files persisted in Netlify Blobs.
- Put the app behind an HTTPS reverse proxy and forward `X-Forwarded-Proto`; the session cookie automatically becomes `Secure`.
- Keep `data/` on persistent storage and back up the SQLite file (plus `-wal`/`-shm` while running).
- For multiple instances or heavier use, back up regularly and keep a single writer process against the database file.
- After the first login, create accounts from **User Management**. The role selects the workspace the user lands in after sign-in.