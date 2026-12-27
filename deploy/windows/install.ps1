param(
  [int]$Port = 3000
)

$ErrorActionPreference = 'Stop'

function Assert-Admin {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($identity)
  if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Run this script from an elevated PowerShell window (Run as administrator).'
  }
}

Assert-Admin

if ($Port -lt 1 -or $Port -gt 65535) { throw 'Port must be between 1 and 65535.' }

$installDir = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$serverJs = Join-Path $installDir 'server.js'
$runScript = Join-Path $PSScriptRoot 'run-server.cmd'
$dbFile = Join-Path $installDir 'data\designer-job-tracker.db'
$taskName = 'DesignerJobTracker'
$ruleName = 'Designer Job Tracker (LAN)'

if (-not (Test-Path $serverJs)) { throw "server.js was not found in $installDir. Extract the full application zip and run this script from inside it." }
if (-not (Test-Path $runScript)) { throw "run-server.cmd was not found in $PSScriptRoot." }

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
  throw 'Node.js 24 LTS is not installed or not on PATH. Install Node.js 24 LTS from https://nodejs.org (or run: winget install OpenJS.NodeJS.LTS), then open a new PowerShell window and run this script again.'
}

$nodeVersion = (& node -v).Trim()
$major = 0
if ($nodeVersion -match '^v(\d+)') { $major = [int]$Matches[1] }
if ($major -lt 24) {
  throw "Node.js 24 LTS or newer is required (found $nodeVersion). Install it from https://nodejs.org and run this script again."
}

if (-not (Test-Path (Join-Path $installDir 'node_modules\express'))) {
  Write-Host 'node_modules is missing; installing production dependencies...'
  Push-Location $installDir
  try {
    & npm install --omit=dev
    if ($LASTEXITCODE -ne 0) { throw 'npm install failed.' }
  } finally {
    Pop-Location
  }
}

if (-not (Test-Path (Join-Path $installDir 'logs'))) { New-Item -ItemType Directory -Path (Join-Path $installDir 'logs') | Out-Null }
Set-Content -Path (Join-Path $PSScriptRoot 'port.txt') -Value $Port -Encoding ASCII

Write-Host "Application folder: $installDir"

$existing = Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue
if ($existing) { Remove-NetFirewallRule -DisplayName $ruleName | Out-Null }
New-NetFirewallRule -DisplayName $ruleName -Description 'Allow Designer Job Tracker from the local office network only' -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Port -Profile Any -RemoteAddress LocalSubnet | Out-Null
Write-Host "Firewall: inbound TCP $Port allowed only from LocalSubnet."

$action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument ('/c "' + $runScript + '"') -WorkingDirectory $installDir
$trigger = New-ScheduledTaskTrigger -AtStartup
$taskPrincipal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $taskPrincipal -Settings $settings -Description 'Designer Job Tracker LAN server' -Force | Out-Null
Write-Host "Auto-start: scheduled task '$taskName' registered (runs at Windows startup)."

$listening = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if ($listening) {
  Write-Host "Port $Port is already in use. The scheduled task will start at next boot once the port is free."
} else {
  Start-ScheduledTask -TaskName $taskName
  $ready = $false
  for ($i = 0; $i -lt 20; $i++) {
    Start-Sleep -Seconds 1
    try {
      $response = Invoke-WebRequest -Uri "http://localhost:$Port/login" -UseBasicParsing -TimeoutSec 2
      if ($response.StatusCode -eq 200) { $ready = $true; break }
    } catch {
      # not ready yet
    }
  }
  if ($ready) {
    Write-Host "Server started and responding on port $Port."
  } else {
    Write-Host "Server task started but did not respond yet. Check: $installDir\logs\server.log"
  }
}

Write-Host ''
Write-Host 'Open the app from any office computer on the same network:'
$addresses = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' }
$found = $false
foreach ($addr in $addresses) {
  if ($addr.IPAddress -match '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)') {
    Write-Host ("  http://" + $addr.IPAddress + ":$Port")
    $found = $true
  }
}
if (-not $found) {
  foreach ($addr in $addresses) { Write-Host ("  http://" + $addr.IPAddress + ":$Port") }
}
Write-Host ("  http://localhost:$Port  (on this computer only)")
Write-Host ''
if (Test-Path $dbFile) {
  Write-Host 'Existing data was found in data\ and is being used. Sign in with your existing accounts.'
} else {
  Write-Host 'No database existed yet. The first-run admin username and password are in logs\server.log.'
}
Write-Host 'Keep this computer powered on while the office uses the app.'
Write-Host 'Do NOT enable port forwarding on your router for this port.'
