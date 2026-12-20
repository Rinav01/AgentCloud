#!/usr/bin/env bash
# Starts the FastAPI backend in the foreground (systemd runs this; see infrastructure/systemd/).
#
# Configuration comes ONLY from the repo-root .env (apps/backend/config.py loads it explicitly), so a
# restart always picks up .env and code changes. The only values derived here are container
# addresses that cannot live in .env because docker-tester publishes no host port.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# Production backend only (fixed ports 8000/5432/6379). A dev checkout uses scripts/dev.sh.
# "|| true": production .env has no COMPOSE_PROJECT_NAME, and grep's exit 1 would otherwise abort the
# script silently under `set -eo pipefail`.
_project="$(grep -E '^COMPOSE_PROJECT_NAME=' .env 2>/dev/null | head -1 | cut -d= -f2- | awk '{print $1}' || true)"
if [ -n "$_project" ] && [ "$_project" != agentcloud ]; then
  echo "run-backend.sh is for production; this .env is project '$_project'. Use scripts/dev.sh up." >&2
  exit 2
fi

docker compose up -d --no-recreate postgres redis docker-tester app-router >/dev/null  # never recreate here: use scripts/restart-edge.sh

ip_of() { docker inspect "$1" --format '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' | awk '{print $1}'; }

export POSTGRES_HOST="${POSTGRES_HOST_OVERRIDE:-127.0.0.1}"       # postgres publishes 127.0.0.1:5432
export REDIS_URL="redis://127.0.0.1:6379/0"                       # redis publishes 127.0.0.1:6379
TESTER_IP="$(ip_of "$(docker compose ps -q docker-tester)")"
[ -n "$TESTER_IP" ] || { echo "docker-tester has no IP; is it running?" >&2; exit 1; }
export DOCKER_TESTER_URL="http://${TESTER_IP}:9999"
# NOTE: DOCKER_TESTER_TOKEN is deliberately NOT read from the running container: it comes from .env,
# the same place docker compose reads it, so the two can never drift apart.

# The backend runs on the host with no Celery worker (the compose worker needs the compose backend),
# so pipelines must run inside this process. A shell-level value beats .env (dotenv override=False).
export PIPELINE_EXECUTOR="${PIPELINE_EXECUTOR:-inline}"

export PYTHONPATH="$ROOT:$ROOT/apps/backend:$ROOT/services/repo-scanner"
cd "$ROOT/apps/backend"
exec "$ROOT/.venv/bin/uvicorn" main:app --host 0.0.0.0 --port 8000
