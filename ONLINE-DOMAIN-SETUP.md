# Put Designer Job Tracker Online on Your Own Domain (HTTPS)

This guide runs the same app on a small Linux VPS so staff can open it from anywhere at `https://jobs.yourcompany.com`. Your data (SQLite database + uploaded Dieline & Design Library files) stays on the server's own disk.

> **Why a VPS and not Vercel/Netlify/GitHub Pages?** Those only host static sites or short-lived functions. This app is a long-running Node server with a SQLite database and uploaded files, so it needs a server with a persistent disk. Free PaaS tiers that wipe disk storage would lose your jobs and library files. A ~$5–10/month VPS works best.

## 1. Buy a domain and point it to your server

In your domain registrar (Namecheap, Cloudflare, GoDaddy, etc.) add a DNS **A** record:

```
Type: A    Name: jobs    Value: <YOUR VPS PUBLIC IPv4>    TTL: Auto
```

Create the VPS first (step 2) to know its IP. Result: `jobs.yourcompany.com`.

If your domain uses Cloudflare, set the record to **DNS only (gray cloud)** for the first setup so Caddy can get its certificate automatically.

## 2. Create the VPS

- Ubuntu 24.04 LTS, 1 GB RAM or more, 10 GB disk.
- In the VPS provider's firewall, allow only **22 (SSH), 80, 443**. Do **not** open port 3000.
- Connect: `ssh root@<YOUR VPS PUBLIC IPv4>`

## 3. Install Node.js 24 and Caddy

```bash
apt-get update
apt-get install -y curl unzip ca-certificates
curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
apt-get install -y nodejs
node -v   # must be v24.x or newer

curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
apt-get update && apt-get install -y caddy
```

## 4. Upload the app

From your PC (PowerShell or Git Bash), upload the package:

```powershell
scp dist\designer-job-tracker.zip root@<YOUR VPS PUBLIC IPv4>:/tmp/
```

(WinSCP works too: copy the zip to `/tmp`.) Then on the VPS:

```bash
useradd --system --home-dir /opt/designer-job-tracker --no-create-home --shell /usr/sbin/nologin djt
mkdir -p /opt/designer-job-tracker
unzip -q /tmp/designer-job-tracker.zip -d /tmp/djt
cp -a /tmp/djt/designer-job-tracker/. /opt/designer-job-tracker/
rm -rf /tmp/djt /tmp/designer-job-tracker.zip
cd /opt/designer-job-tracker
npm install --omit=dev
mkdir -p backups
chown -R djt:djt /opt/designer-job-tracker
```

The included `data/` folder carries your existing jobs, users and library files (existing passwords keep working). If your live local data has changed since the zip was built, upload a fresh `data/` folder (database snapshot + `data/library`).

## 5. Start the app as a service

```bash
cp /opt/designer-job-tracker/deploy/linux/designer-job-tracker.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now designer-job-tracker
systemctl status designer-job-tracker --no-pager
curl -I http://127.0.0.1:3000/login   # expect HTTP/1.1 200
```

The service binds only to `127.0.0.1:3000`, so the app is not directly reachable from the internet; only Caddy can reach it.

## 6. Serve it on your domain with HTTPS

Edit `/etc/caddy/Caddyfile`:

```bash
cp /opt/designer-job-tracker/deploy/linux/Caddyfile /etc/caddy/Caddyfile
nano /etc/caddy/Caddyfile   # replace jobs.example.com with your domain
systemctl reload caddy
```

That file contains:

```
jobs.yourcompany.com {
	reverse_proxy 127.0.0.1:3000
}
```

Caddy gets and renews the HTTPS certificate automatically and forwards traffic to the app.

Open the firewall:

```bash
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw enable
```

Then open `https://jobs.yourcompany.com` in a browser and sign in with your existing accounts.

## 7. Backups on the server

```bash
bash /opt/designer-job-tracker/deploy/linux/backup.sh
```

Creates `backups/designer-job-tracker-backup-YYYYMMDD-HHMMSS.tar.gz` with a consistent database snapshot + library files, keeping the newest 14. Schedule it daily at 02:00:

```bash
crontab -e
# add:
0 2 * * * bash /opt/designer-job-tracker/deploy/linux/backup.sh >> /var/log/djt-backup.log 2>&1
```

Download backups to another machine occasionally (e.g. `scp root@<IP>:/opt/designer-job-tracker/backups/*.tar.gz .`).

## 8. Updating the app later

```bash
bash /opt/designer-job-tracker/deploy/linux/backup.sh
systemctl stop designer-job-tracker
# replace code files in /opt/designer-job-tracker but keep data/ and backups/
cd /opt/designer-job-tracker && npm install --omit=dev
chown -R djt:djt /opt/designer-job-tracker
systemctl start designer-job-tracker
```

## Security checklist for public hosting

- Always use HTTPS (the Caddy setup above); never expose `http://<server-ip>:3000` directly.
- Keep `HOST=127.0.0.1` in the service file and keep port 3000 closed in the VPS firewall.
- Use strong passwords for Admin accounts; deactivate accounts for staff who leave (User Management).
- Keep Ubuntu updated: `apt-get update && apt-get upgrade -y`.
- The app already enforces role-based permissions on the server, hashed passwords (scrypt), login throttling, session expiry, CSRF header checks and an append-only audit log.
- Uploads are limited to 40 MB and stored under `data/library`; monitor disk space.

## Alternative: keep it on the office Windows PC

If you do not want a VPS, you can expose the Windows LAN install through **Cloudflare Tunnel** (`cloudflared`) to a domain on Cloudflare, without opening router ports. The office PC must stay on and online. A VPS is more reliable for public access.
