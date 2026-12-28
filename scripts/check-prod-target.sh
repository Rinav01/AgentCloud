#!/usr/bin/env bash
# Refuse to touch production containers that belong to another folder or compose file.
#
# `docker compose` identifies a stack by project name alone, so running docker-compose.prod.yml from a
# second checkout REPLACES the live containers (this took production down on 2026-12-27).
# Run by `make prod-up`, `make prod-down`, scripts/prod.sh and scripts/restart-edge.sh before anything is built or changed.
# Read-only.
#
#   scripts/check-prod-target.sh [compose file]   exit 0 = safe, 1 = refused (default: docker-compose.prod.yml)
#   AGENTCLOUD_REPLACE_RUNNING=1 ...              planned migration: warn and continue
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
COMPOSE_FILE_WANTED="$ROOT/${1:-docker-compose.prod.yml}"
# shellcheck source=lib/env-files.sh
source "$ROOT/scripts/lib/env-files.sh"

export AGENTCLOUD_MODE=prod
project="${COMPOSE_PROJECT_NAME:-$(agentcloud_env_get COMPOSE_PROJECT_NAME 2>/dev/null || true)}"
project="${project:-agentcloud}"

fmt='{{.Names}}|{{.Label "com.docker.compose.project.working_dir"}}|{{.Label "com.docker.compose.project.config_files"}}'
if ! running="$(docker ps --filter "label=com.docker.compose.project=$project" --format "$fmt")"; then
  echo "check-prod-target: can't list running containers, so refusing to continue. Is Docker running?" >&2
  exit 1
fi

conflicts=()
while IFS='|' read -r name dir files; do
  [ -n "$name" ] || continue
  # Build sandboxes inherit the project label from their image, but compose did not start them and never replaces them.
  [ -n "$dir$files" ] || continue
  real_dir="$(realpath -m -- "$dir")"
  first_file="$(realpath -m -- "${files%%,*}")"
  if [ "$real_dir" != "$ROOT" ] || [ "$first_file" != "$COMPOSE_FILE_WANTED" ]; then
    conflicts+=("$name  (started from ${files:-$dir})")
  fi
done <<< "$running"

[ "${#conflicts[@]}" -gt 0 ] || exit 0

{
  echo "STOP: AgentCloud (project '$project') is already running from somewhere else:"
  printf '  - %s\n' "${conflicts[@]}"
  echo "Continuing from $COMPOSE_FILE_WANTED would replace or remove those containers and take the live site down."
} >&2

if [ "${AGENTCLOUD_REPLACE_RUNNING:-}" = 1 ]; then
  echo "AGENTCLOUD_REPLACE_RUNNING=1 is set: continuing anyway." >&2
  exit 0
fi
{
  echo "Nothing was changed. To restart the live stack, use scripts/prod.sh in the folder it runs from."
  echo "Only for a planned move, after a database backup: AGENTCLOUD_REPLACE_RUNNING=1"
} >&2
exit 1
