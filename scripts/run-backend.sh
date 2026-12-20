#!/usr/bin/env bash
# Starts the FastAPI backend in the foreground (systemd runs this; see infrastructure/systemd/).
#
# Configuration comes ONLY from the repo-root .env (apps/backend/config.py loads it explicitly), so a
# restart always picks up .env and code changes. The only values derived here are container
# addresses that cannot live in .env because docker-tester publishes no host port.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

docker compose up -d --no-recreate postgres redis docker-tester app-router >/dev/null  # never recreate here: use scripts/restart-edge.sh

ip_of() { docker inspect "$1" --format '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' | awk '{print $1}'; }

export POSTGRES_HOST="${POSTGRES_HOST_OVERRIDE:-127.0.0.1}"       # postgres publishes 127.0.0.1:5432
export REDIS_URL="redis://127.0.0.1:6379/0"                       # redis publishes 127.0.0.1:6379
TESTER_IP="$(ip_of agentcloud-docker-tester-1)"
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
