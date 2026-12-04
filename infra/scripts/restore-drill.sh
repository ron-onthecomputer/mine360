#!/usr/bin/env bash
# Restore drill: restores a backup into a scratch database, checks it, then drops it.
# Production data is never touched. Run it monthly (docs/runbook-backend.md, "Restore drill").
#
#   infra/scripts/restore-drill.sh [/var/backups/mine360/mine360-<stamp>-nightly.dump]
#
# Uses DATABASE_URL for the server and the login (which needs CREATEDB, like the mine360 role).
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/var/backups/mine360}"
file="${1:-$(ls -1t "$BACKUP_DIR"/mine360-*.dump | head -1)}"
: "${DATABASE_URL:?DATABASE_URL is not set}"
PG_URL="${DATABASE_URL/postgresql+asyncpg:\/\//postgresql://}"
SERVER_URL="${PG_URL%/*}/postgres"
DRILL_DB="mine360_restore_drill"
DRILL_URL="${PG_URL%/*}/$DRILL_DB"

echo "== Restoring $file into $DRILL_DB"
started=$(date +%s)
psql "$SERVER_URL" -v ON_ERROR_STOP=1 -qc "DROP DATABASE IF EXISTS $DRILL_DB WITH (FORCE)"
psql "$SERVER_URL" -v ON_ERROR_STOP=1 -qc "CREATE DATABASE $DRILL_DB"
trap 'psql "$SERVER_URL" -qc "DROP DATABASE IF EXISTS $DRILL_DB WITH (FORCE)" >/dev/null' EXIT
pg_restore --no-owner --exit-on-error --dbname="$DRILL_URL" "$file"

echo "== Checks"
psql "$DRILL_URL" -v ON_ERROR_STOP=1 -At <<'SQL'
SELECT 'schema revision: ' || version_num FROM alembic_version;
SELECT 'tenants: ' || count(*) FROM tenants;
SELECT 'users: ' || count(*) FROM users;
SELECT 'deployments: ' || count(*) FROM deployments;
SELECT 'deployment events: ' || count(*) FROM deployment_events;
SELECT 'cash requests: ' || count(*) FROM cash_requests;
SELECT 'fuel movements: ' || count(*) FROM fuel_movements;
SELECT 'audit rows: ' || count(*) FROM audit_log;
SELECT 'newest audit entry: ' || coalesce(max(at)::text, 'none') FROM audit_log;
SQL
echo "Restore drill passed in $(( $(date +%s) - started )) s. Record the date and duration in the runbook log."
