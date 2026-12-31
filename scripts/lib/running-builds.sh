#!/usr/bin/env bash
# How many user builds a backend restart would interrupt. Used by deploy-production.sh and prod.sh.
# Source scripts/lib/env-files.sh and run agentcloud_env_init first.

# Same states as IN_FLIGHT_STATES in apps/backend/deployment.py (a test compares them). Rows untouched for an
# hour are abandoned, not running, so they cannot block releases.
IN_FLIGHT="'QUEUED','REPOSITORIES_UPLOADED','CLONING','INSTALLING','SCANNING','CONFIGURATION_READY','REMEDIATING','BUILDING','TESTING','PASSED','DEPLOYING','HEALTH_CHECKING'"
running_builds() {
  local user db
  user="$(agentcloud_env_get POSTGRES_USER)"; db="$(agentcloud_env_get POSTGRES_DB)"
  docker exec agentcloud-postgres-1 psql -U "${user:-agentcloud}" -d "${db:-agentcloud}" -Atc \
    "select count(*) from deployments where state in ($IN_FLIGHT) and updated_at > now() - interval '1 hour'"
}
