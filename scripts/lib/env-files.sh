#!/usr/bin/env bash
# Layered env files for shell scripts: .env, then .env.<mode> on top (see shared/env_files.py).
#
#   source scripts/lib/env-files.sh
#   agentcloud_env_init prod      # exports AGENTCLOUD_MODE and COMPOSE_ENV_FILES for docker compose
#   agentcloud_env_get APPS_DOMAIN
#   agentcloud_env_export         # export every merged value not already set in the shell

_ac_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
_ac_py="$_ac_root/.venv/bin/python"
[ -x "$_ac_py" ] || _ac_py="$(command -v python3)"
_ac_envpy() { "$_ac_py" "$_ac_root/shared/env_files.py" "$@"; }

# agentcloud_env_init <dev|prod>: pick the overlay and point docker compose at the same files.
agentcloud_env_init() {
  case "${1:-}" in
    dev|prod) ;;
    *) echo "agentcloud_env_init: mode must be dev or prod, got '${1:-}'" >&2; return 2 ;;
  esac
  export AGENTCLOUD_MODE="$1"
  local files
  files="$(_ac_envpy compose-files)" || return 2
  if [ -z "$files" ]; then
    echo "env-files: no ${AGENTCLOUD_ENV_FILE:-$_ac_root/.env} found" >&2
    return 1
  fi
  # docker compose reads these (in order, later wins) for ${VAR} substitution instead of ./.env.
  export COMPOSE_ENV_FILES="$files"
}

agentcloud_env_get() { _ac_envpy get "$1"; }

agentcloud_env_export() {
  local lines
  lines="$(_ac_envpy exports)" || return 2
  eval "$lines"
}

# Human-readable list, e.g. for log lines: ".env + .env.prod"
agentcloud_env_describe() { _ac_envpy files | xargs -r -n1 basename | paste -sd'+' | sed 's/+/ + /g'; }
