#!/usr/bin/env bash
set -e

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$PROJECT_ROOT"

echo "============================================================"
echo " Starting AgentCloud Platform"
echo "============================================================"

# Trap to gracefully terminate background processes on exit (Ctrl+C)
cleanup() {
  echo ""
  echo "Shutting down servers..."
  kill $(jobs -p) 2>/dev/null || true
  exit 0
}
trap cleanup SIGINT SIGTERM EXIT

# 1. Start Database & Cache Containers
echo "[1/4] Starting PostgreSQL and Redis containers..."

# Stop any containerized backend/worker occupying port 8000
docker compose stop backend worker 2>/dev/null || true

# Release the frontend port only: the backend on :8000 is the systemd unit agentcloud-backend
fuser -k 3000/tcp 2>/dev/null || true
docker compose up -d postgres redis

# Resolve container IPs dynamically (extract only the first IP when attached to multiple networks)
POSTGRES_IP=$(docker inspect agentcloud-postgres-1 --format '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' 2>/dev/null | awk '{print $1}')
REDIS_IP=$(docker inspect agentcloud-redis-1 --format '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' 2>/dev/null | awk '{print $1}')
DOCKER_TESTER_IP=$(docker inspect agentcloud-docker-tester-1 --format '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' 2>/dev/null | awk '{print $1}')
DOCKER_TESTER_AUTH_TOKEN=$(docker inspect agentcloud-docker-tester-1 --format '{{range .Config.Env}}{{println .}}{{end}}' 2>/dev/null | grep '^DOCKER_TESTER_TOKEN=' | cut -d= -f2-)

POSTGRES_HOST=${POSTGRES_IP:-"172.24.0.3"}
REDIS_HOST=${REDIS_IP:-"172.24.0.2"}
DOCKER_TESTER_HOST=${DOCKER_TESTER_IP:-"172.24.0.4"}

export POSTGRES_HOST
export POSTGRES_PORT=5432
# POSTGRES_USER/PASSWORD/DB come from .env (never hardcode credentials here)
set -a; eval "$(grep -E '^(POSTGRES_USER|POSTGRES_PASSWORD|POSTGRES_DB)=' .env | sed -E 's/[[:space:]]+#.*$//')"; set +a
export REDIS_URL="redis://${REDIS_HOST}:6379/0"
export FRONTEND_URL="http://localhost:3000/projects/new"
export PIPELINE_EXECUTOR="${PIPELINE_EXECUTOR:-inline}"
export GITHUB_PRIVATE_KEY_PATH="agentcloud-dev-a34656.2026-09-21.private-key.pem"
export DOCKER_TESTER_URL="http://${DOCKER_TESTER_HOST}:9999"
if [ -n "$DOCKER_TESTER_AUTH_TOKEN" ]; then
  export DOCKER_TESTER_TOKEN="$DOCKER_TESTER_AUTH_TOKEN"
fi

echo "Database host: ${POSTGRES_HOST}:${POSTGRES_PORT}"
echo "Redis URL:     ${REDIS_URL}"
echo "Docker Tester: ${DOCKER_TESTER_URL}"

# Wait for PostgreSQL to accept connections
echo "Waiting for PostgreSQL to be ready..."
until docker exec agentcloud-postgres-1 pg_isready -U agentcloud -d agentcloud >/dev/null 2>&1; do
  sleep 1
done
echo "PostgreSQL is ready."


# 2. Run Database Migrations
echo "[2/4] Running Alembic database migrations..."
"$PROJECT_ROOT/.venv/bin/alembic" upgrade head

# 3. Backend: managed by systemd (scripts/install-backend-service.sh); never started by hand
echo "[3/4] (Re)starting backend service agentcloud-backend on :8000..."
systemctl --user restart agentcloud-backend

# 4. Start Frontend Dev Server
echo "[4/4] Starting Next.js frontend on http://localhost:3000..."
cd "$PROJECT_ROOT/apps/web"
npm run dev &
FRONTEND_PID=$!

echo "============================================================"
echo " AgentCloud services are live!"
echo "   - Frontend: http://localhost:3000"
echo "   - Backend:  http://localhost:8000"
echo "   - OpenAPI:  http://localhost:8000/docs"
echo " Press Ctrl+C to stop all services."
echo "============================================================"

# Wait for all background jobs
wait

