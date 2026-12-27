param(
  [string]$BackupDir = '',
  [int]$Keep = 14
)

$ErrorActionPreference = 'Stop'
$installDir = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$dbFile = Join-Path $installDir 'data\designer-job-tracker.db'
$libraryDir = Join-Path $installDir 'data\library'
if (-not $BackupDir) { $BackupDir = Join-Path $installDir 'backups' }
if (-not (Test-Path $dbFile)) { throw "Database not found: $dbFile" }
New-Item -ItemType Directory -Path $BackupDir -Force | Out-Null

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$temp = Join-Path $env:TEMP ("djt-backup-" + $stamp)
New-Item -ItemType Directory -Path $temp -Force | Out-Null

try {
  $targetDb = Join-Path $temp 'designer-job-tracker.db'
  $targetSql = $targetDb -replace '\\', '/'
  $snapshotJs = Join-Path $temp 'snapshot.js'
  @'
const { DatabaseSync } = require('node:sqlite');
const source = process.argv[2];
const target = process.argv[3];
const db = new DatabaseSync(source, { readOnly: true });
const literal = "'" + target.replace(/'/g, "''") + "'";
db.exec("VACUUM INTO " + literal);
db.close();
'@ | Set-Content -Path $snapshotJs -Encoding ASCII
  & node $snapshotJs $dbFile $targetSql
  $snapshotExit = $LASTEXITCODE
  Remove-Item -Path $snapshotJs -Force -ErrorAction SilentlyContinue
  if ($snapshotExit -ne 0) { throw 'Database snapshot failed.' }

  if (Test-Path $libraryDir) {
    Copy-Item -Path $libraryDir -Destination (Join-Path $temp 'library') -Recurse -Force
  }

  $zip = Join-Path $BackupDir ("designer-job-tracker-backup-" + $stamp + ".zip")
  Compress-Archive -Path (Join-Path $temp '*') -DestinationPath $zip -Force
  Write-Host "Backup created: $zip"
} finally {
  Remove-Item -Path $temp -Recurse -Force -ErrorAction SilentlyContinue
}

if ($Keep -gt 0) {
  $old = Get-ChildItem -Path $BackupDir -Filter 'designer-job-tracker-backup-*.zip' |
    Sort-Object LastWriteTime -Descending |
    Select-Object -Skip $Keep
  foreach ($file in $old) { Remove-Item -Path $file.FullName -Force }
}
