# Windows 11 Office (LAN) Installation

This guide installs Designer Job Tracker on one Windows 11 computer in your office. Other office computers open it in a browser at `http://<server-ip>:3000`. Nothing is published to the internet and no public hosting is needed.

## What you need

- One Windows 11 computer to act as the server (keep it powered on during office hours).
- Node.js **24 LTS or newer** on that computer (only required once; internet is only needed to download Node.js unless you already have the installer).
- The application package `designer-job-tracker.zip` (includes your current database, uploaded library files and `node_modules`).

## 1. Install Node.js 24 LTS (server computer only)

Open PowerShell as Administrator and run either:

```powershell
winget install OpenJS.NodeJS.LTS
```

or download the Windows x64 LTS installer from <https://nodejs.org> and install it. Close and reopen PowerShell, then verify:

```powershell
node -v
```

It must show `v24.x` or newer.

## 2. Extract the application

Extract `designer-job-tracker.zip` to a permanent folder, for example:

```
C:\DesignerJobTracker
```

You should see `server.js`, `package.json`, `src\`, `public\`, `data\` and `deploy\` directly inside that folder. Do not run the app from inside the zip or from a temporary folder.

The `data\` folder contains your existing database (`data\designer-job-tracker.db`), settings and uploaded Dieline & Design Library files (`data\library\`). Your existing usernames and passwords keep working.

## 3. Run the installer script

In the extracted folder, open PowerShell **as Administrator** and run:

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy\windows\install.ps1
```

The script:

- checks that Node.js 24+ is installed (and runs `npm install --omit=dev` if `node_modules` is missing),
- creates Windows Firewall rule **Designer Job Tracker (LAN)** allowing inbound TCP port **3000** only from `LocalSubnet` (computers on the same office network),
- registers the scheduled task **DesignerJobTracker** so the server starts automatically at Windows startup,
- starts the server and prints the LAN address(es) to share with staff.

To use a different port: `.\deploy\windows\install.ps1 -Port 3001`.

Write down the printed address, e.g. `http://192.168.1.25:3000`.

## 4. Open it from other office computers

On any office PC/phone connected to the same office network, open Chrome/Edge and go to:

```
http://<server-ip>:3000
```

(The installer prints the correct IP. You can also run `ipconfig` on the server and use the IPv4 address of the Ethernet/Wi-Fi adapter.)

Sign in with your existing accounts. If the database was empty on first run, the temporary admin password is in `C:\DesignerJobTracker\logs\server.log` and must be changed at first login.

## Keep it stable

- **Reserve the server's IP address.** In your office router, give this computer a static/reserved DHCP lease (or set a static IP) so the address does not change.
- **Power settings.** Set the server PC to never sleep while plugged in (Settings > System > Power & battery); otherwise the site goes offline.
- **Do not port-forward.** Do not create port forwarding / DMZ rules for port 3000 on the router. The firewall rule already limits access to the local subnet only.
- **Network profile.** Office Wi-Fi/Ethernet should be set to a Private network profile; the firewall rule applies on any profile but only accepts local-subnet sources.

## Day-to-day management

Check status or restart manually:

```powershell
Start-ScheduledTask -TaskName DesignerJobTracker
Stop-ScheduledTask -TaskName DesignerJobTracker
```

Logs are in `C:\DesignerJobTracker\logs\server.log`.

## Backup

Run a safe online backup at any time (server can stay running):

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy\windows\backup.ps1
```

This creates `backups\designer-job-tracker-backup-YYYYMMDD-HHmmss.zip` containing a consistent database snapshot plus all library files, and keeps the newest 14 backups. Run it before updates and regularly (for example, schedule it daily in Task Scheduler).

**Restore:** stop the `DesignerJobTracker` task, extract the backup zip, replace `data\designer-job-tracker.db` (remove any leftover `.db-wal` / `.db-shm` files) and `data\library\`, then start the task again.

## Updating the app later

1. Stop the task: `Stop-ScheduledTask -TaskName DesignerJobTracker`
2. Run a backup.
3. Replace `server.js`, `src\`, `public\`, `deploy\` and `package.json` with the new versions (keep your `data\` folder and `node_modules\`).
4. Start the task: `Start-ScheduledTask -TaskName DesignerJobTracker`

## Uninstall

```powershell
powershell -ExecutionPolicy Bypass -File .\deploy\windows\uninstall.ps1
```

This removes the scheduled task and firewall rule. Your `data\` folder is not deleted.

## Troubleshooting

| Problem | Check |
| --- | --- |
| Other PCs cannot open the page | Same office network/VLAN? Server on? `Get-NetFirewallRule -DisplayName "Designer Job Tracker (LAN)"` exists? Try `http://<server-ip>:3000/login` on the server itself. |
| Page works on server, not remotely | Windows network may be "Public" or on a guest Wi-Fi isolating clients; set it to Private and avoid guest/isolated networks. |
| Server did not start | View `logs\server.log`. Usually Node.js is missing/too old or port 3000 is used by another program. |
| Port 3000 already in use | Re-run the installer with another port: `.\deploy\windows\install.ps1 -Port 3001`, then use `http://<server-ip>:3001`. |
| Forgot admin password | Another Admin can reset it in User Management. If no Admin can sign in, restore a backup or contact the person who maintains the app. |
