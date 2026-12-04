#!/usr/bin/env bash
# Deploys the backend on this server: pull, sync dependencies, back up, migrate, restart, check.
#
#   sudo -u mine360 /opt/mine360/infra/scripts/deploy.sh [git-ref]      (default: origin/main)
#
# The mine360 user needs sudo rights for exactly: systemctl restart mine360-api
# (see docs/runbook-backend.md, "Deploy"). On failure it prints the rollback commands.
set -euo pipefail

REF="${1:-origin/main}"
APP_DIR="${APP_DIR:-/opt/mine360}"
ENV_FILE="${ENV_FILE:-/etc/mine360/api.env}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/mine360}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:8000/api/v1/healthz}"

cd "$APP_DIR"
previous="$(git rev-parse HEAD)"
echo "== Deploying $REF (current: ${previous:0:12})"
git fetch --quiet origin
git checkout --quiet --detach "$REF"
current="$(git rev-parse HEAD)"

set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a
if [ "${ENV:-}" != "production" ]; then
  echo "Refusing: ENV in $ENV_FILE is not 'production'." >&2
  exit 2
fi

cd "$APP_DIR/backend"
echo "== Dependencies"
uv sync --frozen --no-dev

echo "== Pre-deploy backup"
BACKUP_DIR="$BACKUP_DIR" RETAIN_DAYS="${RETAIN_DAYS:-14}" BACKUP_LABEL="predeploy-${current:0:12}" \
  "$APP_DIR/infra/scripts/backup.sh"
revision_before="$(uv run --no-sync alembic current 2>/dev/null | awk '{print $1}' | tail -1)"

echo "== Migrations (from ${revision_before:-none})"
uv run --no-sync alembic upgrade head

echo "== Restart"
sudo systemctl restart mine360-api

echo "== Health check"
for _ in $(seq 1 30); do
  if curl -fsS "$HEALTH_URL" >/dev/null; then
    echo "OK: $(curl -fsS "$HEALTH_URL")"
    echo "Deployed ${current:0:12} (previous ${previous:0:12})."
    exit 0
  fi
  sleep 2
done

cat >&2 <<EOF
!! The API did not become healthy. Logs: journalctl -u mine360-api -n 200
Rollback (docs/runbook-backend.md, "Rollback"):
  cd $APP_DIR && git checkout --detach $previous
  cd backend && uv sync --frozen --no-dev
  # only if this release added migrations: uv run --no-sync alembic downgrade ${revision_before:-<previous revision>}
  #   or restore the pre-deploy backup in $BACKUP_DIR (predeploy-${current:0:12})
  sudo systemctl restart mine360-api
EOF
exit 1
