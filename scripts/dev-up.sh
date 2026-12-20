#!/usr/bin/env bash
# One-command local start without make: builds the sandbox image first, then the stack.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
bash scripts/init-env.sh
docker build -f Dockerfile.sandbox -t "${SANDBOX_IMAGE:-agentcloud-analyzer-sandbox:latest}" .
DOCKER_GID="$(stat -c %g /var/run/docker.sock 2>/dev/null || echo 999)" docker compose up --build -d
echo "Frontend http://localhost:8501  Backend http://localhost:8000  Apps http://<slug>.localhost:8080"
