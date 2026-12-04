#!/usr/bin/env bash
# Backs up the Mine360 database with pg_dump (custom format), checks the archive can be read,
# removes backups older than RETAIN_DAYS and records the time for GET /platform/health.
#
#   BACKUP_DIR=/var/backups/mine360 RETAIN_DAYS=14 infra/scripts/backup.sh
#
# Needs DATABASE_URL in the environment (the systemd unit loads /etc/mine360/api.env) and the
# PostgreSQL client tools (pg_dump, pg_restore) of the server's major version.
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/var/backups/mine360}"
RETAIN_DAYS="${RETAIN_DAYS:-14}"
LABEL="${BACKUP_LABEL:-nightly}"
BACKEND_DIR="${BACKEND_DIR:-$(cd "$(dirname "$0")/../../backend" && pwd)}"
: "${DATABASE_URL:?DATABASE_URL is not set}"

# The app uses postgresql+asyncpg://; the libpq tools want postgresql://.
PG_URL="${DATABASE_URL/postgresql+asyncpg:\/\//postgresql://}"

mkdir -p "$BACKUP_DIR"
umask 077
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
file="$BACKUP_DIR/mine360-$stamp-$LABEL.dump"

pg_dump --format=custom --compress=6 --no-owner --file="$file.partial" "$PG_URL"
# A backup that cannot be listed is not a backup.
pg_restore --list "$file.partial" >/dev/null
mv "$file.partial" "$file"
echo "Backup written: $file ($(du -h "$file" | cut -f1))"

find "$BACKUP_DIR" -name 'mine360-*.dump' -type f -mtime +"$RETAIN_DAYS" -print -delete

# Upload files (receipts, photos) are backed up beside the database.
if [ -n "${UPLOAD_DIR:-}" ] && [ -d "$UPLOAD_DIR" ]; then
  tar -C "$UPLOAD_DIR" -czf "$BACKUP_DIR/uploads-$stamp-$LABEL.tar.gz" .
  find "$BACKUP_DIR" -name 'uploads-*.tar.gz' -type f -mtime +"$RETAIN_DAYS" -print -delete
fi

cd "$BACKEND_DIR"
if [ -x .venv/bin/python ]; then
  .venv/bin/python -m app.admin record-backup
else
  uv run --no-sync python -m app.admin record-backup
fi
