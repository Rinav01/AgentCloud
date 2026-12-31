#!/usr/bin/env bash
# Sourced by scripts/dev.sh. Loads .env + .env.dev (shared/env_files.py) and refuses to continue unless they describe
# an isolated dev stack: production (project "agentcloud") shares this Docker daemon, so a wrong
# value here would recreate, migrate or clean up production resources.
#
#   source scripts/lib/env-guard.sh      # exits non-zero with every problem listed

_guard_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=env-files.sh
source "$_guard_root/scripts/lib/env-files.sh"

# Dev mode: .env (shared) + .env.dev (dev overlay). A single dev-only .env still works.
agentcloud_env_init dev || {
  echo "env-guard: create the env files first: cp .env.example .env && cp .env.dev.example .env.dev" >&2
  exit 1
}
if [ ! -f "${AGENTCLOUD_ENV_FILE:-$_guard_root/.env}.dev" ]; then
  echo "env-guard: note: no .env.dev overlay, using .env alone (see .env.dev.example)" >&2
fi

# Variables already set in the shell win, exactly like the backend's loader.
agentcloud_env_export || exit 1

# Production's values on this host. Override only if production itself moves.
: "${AGENTCLOUD_PROD_DOMAINS:=kiitroboticsociety.in}"
_PROD_PORTS_POSTGRES=5432
_PROD_PORTS_REDIS=6379
_PROD_PORT_BACKEND=8000
_PROD_PORT_FRONTEND=3000
_PROD_PORT_ROUTER=8081
_PROD_SANDBOX_DIR=/var/lib/agentcloud
_PROD_APPS_NETWORK=agentcloud-apps
_PROD_SANDBOX_IMAGE=agentcloud-analyzer-sandbox:latest

_guard_problems=()
_need() { [ -n "${!1:-}" ] || _guard_problems+=("$1 must be set (see .env.dev.example)"); }

for v in COMPOSE_PROJECT_NAME AGENTCLOUD_INSTANCE POSTGRES_PUBLISH_PORT REDIS_PUBLISH_PORT \
         DEV_BACKEND_PORT DEV_FRONTEND_PORT APPS_ROUTER_BIND APPS_NETWORK SANDBOX_STATE_DIR SANDBOX_IMAGE \
         APPS_DOMAIN CONTROL_PLANE_HOST; do
  _need "$v"
done

case "${COMPOSE_PROJECT_NAME:-}" in
  ""|agentcloud) _guard_problems+=("COMPOSE_PROJECT_NAME='${COMPOSE_PROJECT_NAME:-}' is production's project; use agentcloud-dev") ;;
esac
case "$(echo "${ENVIRONMENT:-development}" | tr 'A-Z' 'a-z')" in
  production|prod) _guard_problems+=("ENVIRONMENT=production is not allowed for a dev stack") ;;
esac
[ "${POSTGRES_PUBLISH_PORT:-}" != "$_PROD_PORTS_POSTGRES" ] || _guard_problems+=("POSTGRES_PUBLISH_PORT=$_PROD_PORTS_POSTGRES is production's Postgres")
[ "${REDIS_PUBLISH_PORT:-}" != "$_PROD_PORTS_REDIS" ] || _guard_problems+=("REDIS_PUBLISH_PORT=$_PROD_PORTS_REDIS is production's Redis")
[ "${DEV_BACKEND_PORT:-}" != "$_PROD_PORT_BACKEND" ] || _guard_problems+=("DEV_BACKEND_PORT=$_PROD_PORT_BACKEND is production's backend")
[ "${DEV_FRONTEND_PORT:-}" != "$_PROD_PORT_FRONTEND" ] || _guard_problems+=("DEV_FRONTEND_PORT=$_PROD_PORT_FRONTEND is production's frontend")
case "${APPS_ROUTER_BIND:-}" in
  *:"$_PROD_PORT_ROUTER"|"$_PROD_PORT_ROUTER") _guard_problems+=("APPS_ROUTER_BIND uses production's router port $_PROD_PORT_ROUTER") ;;
esac
_guard_sd="${SANDBOX_STATE_DIR:-}"
case "${_guard_sd%/}" in
  "$_PROD_SANDBOX_DIR"|"$_PROD_SANDBOX_DIR/sandboxes") _guard_problems+=("SANDBOX_STATE_DIR is production's sandbox folder") ;;
esac
[ "${APPS_NETWORK:-}" != "$_PROD_APPS_NETWORK" ] || _guard_problems+=("APPS_NETWORK=$_PROD_APPS_NETWORK is production's network")
[ "${SANDBOX_IMAGE:-}" != "$_PROD_SANDBOX_IMAGE" ] || _guard_problems+=("SANDBOX_IMAGE would overwrite production's sandbox image tag")
for d in $AGENTCLOUD_PROD_DOMAINS; do
  case "${APPS_DOMAIN:-} ${CONTROL_PLANE_HOST:-}" in
    *"$d"*) _guard_problems+=("APPS_DOMAIN/CONTROL_PLANE_HOST must not use production's domain $d") ;;
  esac
done
if [ -n "${DATABASE_URL:-}" ]; then
  _guard_problems+=("DATABASE_URL must not be set for dev (dev.sh builds it from POSTGRES_PUBLISH_PORT)")
fi

if [ "${#_guard_problems[@]}" -gt 0 ]; then
  echo "env-guard: refusing to run, this does not look like an isolated dev stack:" >&2
  printf '  - %s\n' "${_guard_problems[@]}" >&2
  echo "See docs/guides/local-development.md." >&2
  exit 1
fi
unset _guard_problems _guard_sd
