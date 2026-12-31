#!/usr/bin/env bash
# Starts the FastAPI backend in the foreground (systemd runs this; see infrastructure/systemd/).
#
# Configuration comes ONLY from .env + .env.prod (shared/env_files.py; apps/backend/config.py loads
# them explicitly), so a restart always picks up env and code changes. The only values derived here are container
# addresses that cannot live in .env because docker-tester publishes no host port.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# Production backend only (fixed ports 8000/5432/6379). A dev checkout uses scripts/dev.sh.
# shellcheck source=lib/env-files.sh
source "$ROOT/scripts/lib/env-files.sh"
if [ "${AGENTCLOUD_MODE:-prod}" != prod ]; then
  echo "run-backend.sh is for production; AGENTCLOUD_MODE='${AGENTCLOUD_MODE}'. Use scripts/dev.sh up." >&2
  exit 2
fi
agentcloud_env_init prod  # exports AGENTCLOUD_MODE=prod (read by config.py) and COMPOSE_ENV_FILES
_project="$(agentcloud_env_get COMPOSE_PROJECT_NAME)"
if [ -n "$_project" ] && [ "$_project" != agentcloud ]; then
  echo "run-backend.sh is for production; the env files say project '$_project'. Use scripts/dev.sh up." >&2
  exit 2
fi
echo "run-backend.sh: configuration from $(agentcloud_env_describe)" >&2

docker compose up -d --no-recreate postgres redis docker-tester app-router >/dev/null  # never recreate here: use scripts/restart-edge.sh

ip_of() { docker inspect "$1" --format '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' | awk '{print $1}'; }

export POSTGRES_HOST="${POSTGRES_HOST_OVERRIDE:-127.0.0.1}"       # postgres publishes 127.0.0.1:5432
export REDIS_URL="redis://127.0.0.1:6379/0"                       # redis publishes 127.0.0.1:6379
TESTER_IP="$(ip_of "$(docker compose ps -q docker-tester)")"
[ -n "$TESTER_IP" ] || { echo "docker-tester has no IP; is it running?" >&2; exit 1; }
export DOCKER_TESTER_URL="http://${TESTER_IP}:9999"
# The router's control API publishes no host port either (admin routes page, suspending an app).
ROUTER_IP="$(ip_of "$(docker compose ps -q app-router)" || true)"
if [ -n "$ROUTER_IP" ]; then
  export APP_ROUTER_CONTROL_URL="http://${ROUTER_IP}:8082"
else
  echo "run-backend.sh: app-router has no IP; the admin routes page will not work until the backend restarts" >&2
fi
# NOTE: DOCKER_TESTER_TOKEN is deliberately NOT read from the running container: it comes from .env,
# the same place docker compose reads it, so the two can never drift apart.

# The backend runs on the host with no Celery worker (the compose worker needs the compose backend),
# so pipelines must run inside this process. A shell-level value beats .env (dotenv override=False).
export PIPELINE_EXECUTOR="${PIPELINE_EXECUTOR:-inline}"

export PYTHONPATH="$ROOT:$ROOT/apps/backend:$ROOT/services/repo-scanner"
cd "$ROOT/apps/backend"
# This machine only: visitors come through Cloudflare, Traefik and the website.
exec "$ROOT/.venv/bin/uvicorn" main:app --host 127.0.0.1 --port 8000
