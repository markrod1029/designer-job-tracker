#!/usr/bin/env bash
# Safe online backup: consistent SQLite snapshot (VACUUM INTO) + library files.
# Usage: deploy/linux/backup.sh [backup-dir]
set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
BACKUP_DIR="${1:-$APP_DIR/backups}"
KEEP="${KEEP:-14}"
STAMP="$(date +%Y%m%d-%H%M%S)"

if [ ! -f "$APP_DIR/data/designer-job-tracker.db" ]; then
  echo "Database not found: $APP_DIR/data/designer-job-tracker.db" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

cat > "$TMP/snapshot.js" <<'JS'
const { DatabaseSync } = require('node:sqlite');
const source = process.argv[2];
const target = process.argv[3];
const db = new DatabaseSync(source, { readOnly: true });
const literal = "'" + target.replace(/'/g, "''") + "'";
db.exec('VACUUM INTO ' + literal);
db.close();
JS

node "$TMP/snapshot.js" "$APP_DIR/data/designer-job-tracker.db" "$TMP/designer-job-tracker.db"
rm -f "$TMP/snapshot.js"

if [ -d "$APP_DIR/data/library" ]; then
  cp -a "$APP_DIR/data/library" "$TMP/library"
fi

ARCHIVE="$BACKUP_DIR/designer-job-tracker-backup-$STAMP.tar.gz"
tar -czf "$ARCHIVE" -C "$TMP" .

if [ "$KEEP" -gt 0 ]; then
  ls -1t "$BACKUP_DIR"/designer-job-tracker-backup-*.tar.gz 2>/dev/null | tail -n +"$((KEEP + 1))" | xargs -r rm -f
fi

echo "Backup created: $ARCHIVE"
