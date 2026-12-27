# Deploy Designer Job Tracker on Netlify

This project is a Node.js app with a browser frontend, an Express API, SQLite, and uploaded library files. Netlify can host it with **Netlify Server**. The included `netlify.toml` publishes `public/` and starts `netlify/server/index.mjs`. The backend under `src/` stays CommonJS; only the Netlify entry file is ESM, so `package.json` does not use `"type": "module"`.

## What Netlify needs

- Node.js **24** during the Netlify build
- Netlify Server enabled on the site (Early Access)
- Environment variable scopes that include **Functions / Server**

## Deploy

1. Push this folder to GitHub, GitLab, or Bitbucket.
2. In Netlify: **Add new site → Import an existing project**.
3. Confirm the settings from `netlify.toml`:
   - Build command: `npm install`
   - Publish directory: `public`
4. Add environment variables:
   - `ADMIN_PASSWORD` — first-run admin password, at least 8 characters with a letter and a number
   - Optional: `DATA_DIR` is not required; Netlify writes to `/tmp` and restores from Blobs
5. Deploy the site.

On first boot the app creates the `admin` account. If `ADMIN_PASSWORD` is not set, the generated password appears only in the Netlify Server logs.

## Data

Netlify Server disk is temporary. This project saves the SQLite database and Design Library files to **Netlify Blobs**, then restores them when a new server instance starts.

Keep a single server instance (`max = 1` in `netlify.toml`) so two copies of SQLite cannot diverge.

## Local run is unchanged

```bash
npm install
npm start
```

The local app still uses `data/designer-job-tracker.db`.
