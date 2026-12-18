#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/var/backups/agentcloud}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
PGHOST="${POSTGRES_HOST:-postgres}"
PGPORT="${POSTGRES_PORT:-5432}"
PGUSER="${POSTGRES_USER:-agentcloud}"
PGDATABASE="${POSTGRES_DB:-agentcloud}"

mkdir -p "${BACKUP_DIR}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
TARGET_FILE="${BACKUP_DIR}/agentcloud-${TIMESTAMP}.sql.gz"
TMP_FILE="${TARGET_FILE}.tmp"

export PGPASSWORD="${POSTGRES_PASSWORD:?POSTGRES_PASSWORD must be set}"

pg_dump \
  -h "${PGHOST}" \
  -p "${PGPORT}" \
  -U "${PGUSER}" \
  -d "${PGDATABASE}" \
  --no-owner \
  --no-acl \
  | gzip -9 > "${TMP_FILE}"

gzip -t "${TMP_FILE}"
mv "${TMP_FILE}" "${TARGET_FILE}"

find "${BACKUP_DIR}" -type f -name 'agentcloud-*.sql.gz' -mtime "+${RETENTION_DAYS}" -delete

echo "[backup_postgres] Created verified backup: ${TARGET_FILE}"
