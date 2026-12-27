#!/usr/bin/env bash
# Rewrites stored app URLs to <APPS_SCHEME>://<slug>.<APPS_DOMAIN>. Idempotent, deletes nothing.
# 1) backs up affected rows (table deployments_url_backup + CSV in backups/), 2) updates them.
#   scripts/migrate-app-urls.sh --dry-run   show what would change
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"; cd "$ROOT"
# shellcheck source=lib/env-files.sh
source "$ROOT/scripts/lib/env-files.sh"
agentcloud_env_init "${AGENTCLOUD_MODE:-prod}"   # AGENTCLOUD_MODE=dev for the dev stack
envv() { agentcloud_env_get "$1"; }
SCHEME="$(envv APPS_SCHEME)"; DOMAIN="$(envv APPS_DOMAIN)"
[ -n "$SCHEME" ] && [ -n "$DOMAIN" ] || { echo "APPS_SCHEME/APPS_DOMAIN missing in .env" >&2; exit 2; }
# The postgres container of this checkout's compose project (COMPOSE_PROJECT_NAME from .env, default agentcloud).
PG_CID="$(docker compose ps -q postgres)"; [ -n "$PG_CID" ] || { echo "postgres container is not running" >&2; exit 2; }
psql_() { docker exec -i "$PG_CID" psql -v ON_ERROR_STOP=1 -U "$(envv POSTGRES_USER)" -d "$(envv POSTGRES_DB)" -v scheme="$SCHEME" -v domain="$DOMAIN" "$@"; }

read -r -d '' PICK <<'SQL' || true
SELECT id, slug, url, deployment_handle, deployment_result FROM deployments
WHERE slug IS NOT NULL
  AND (url IS DISTINCT FROM (:'scheme' || '://' || slug || '.' || :'domain')
       OR deployment_handle::text LIKE '%"url"%' AND deployment_handle->>'url' IS DISTINCT FROM (:'scheme' || '://' || slug || '.' || :'domain')
       OR deployment_result::text LIKE '%"url"%' AND deployment_result->>'url' IS DISTINCT FROM (:'scheme' || '://' || slug || '.' || :'domain'))
SQL

if [ "${1:-}" = "--dry-run" ]; then
  psql_ <<SQL
SELECT slug, url AS stored_url, :'scheme' || '://' || slug || '.' || :'domain' AS new_url FROM ($PICK) t;
SQL
  exit 0
fi
mkdir -p backups
CSV="backups/deployments_urls_$(date +%Y%m%d-%H%M%S).csv"
psql_ -c "\\copy (SELECT id, slug, url, deployment_handle::text, deployment_result::text FROM deployments WHERE slug IS NOT NULL) TO STDOUT WITH CSV HEADER" > "$CSV"
chmod 600 "$CSV"; echo "backup csv: $CSV"
psql_ <<SQL
BEGIN;
CREATE TABLE IF NOT EXISTS deployments_url_backup (
  backed_up_at timestamptz NOT NULL DEFAULT now(),
  id uuid, slug varchar(64), url varchar(255), deployment_handle json, deployment_result json);
INSERT INTO deployments_url_backup (id, slug, url, deployment_handle, deployment_result)
  SELECT id, slug, url, deployment_handle, deployment_result FROM ($PICK) t;

UPDATE deployments SET
  url = :'scheme' || '://' || slug || '.' || :'domain',
  deployment_handle = CASE WHEN deployment_handle IS NOT NULL AND jsonb_typeof(deployment_handle::jsonb) = 'object' AND deployment_handle::jsonb ? 'url'
      THEN (deployment_handle::jsonb || jsonb_build_object('url', :'scheme' || '://' || slug || '.' || :'domain'))::json ELSE deployment_handle END,
  deployment_result = CASE WHEN deployment_result IS NOT NULL AND jsonb_typeof(deployment_result::jsonb) = 'object' AND deployment_result::jsonb ? 'url'
      THEN (deployment_result::jsonb || jsonb_build_object('url', :'scheme' || '://' || slug || '.' || :'domain'))::json ELSE deployment_result END
WHERE id IN (SELECT id FROM ($PICK) p);
COMMIT;
SELECT slug, url FROM deployments WHERE slug IS NOT NULL ORDER BY created_at;
SQL
