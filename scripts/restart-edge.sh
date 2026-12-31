#!/usr/bin/env bash
# Recreate the whole edge (docker-tester + app-router + traefik [+ cloudflared]) from THIS checkout and
# .env, then verify. Use this instead of restarting single containers: it guarantees every edge
# container runs the same code and the same environment.
#
# It refuses if the live containers belong to another folder (scripts/check-prod-target.sh).
#
# Use it through scripts/prod.sh restart-router and scripts/prod.sh status.
#   scripts/restart-edge.sh            recreate + verify
#   scripts/restart-edge.sh --verify   verify only
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
# shellcheck source=lib/env-files.sh
source "$ROOT/scripts/lib/env-files.sh"
agentcloud_env_init "${AGENTCLOUD_MODE:-prod}" || exit 2   # .env + .env.prod, also for docker compose
envv() { agentcloud_env_get "$1"; }
APPS_DOMAIN="$(envv APPS_DOMAIN)"; APPS_SCHEME="$(envv APPS_SCHEME)"
ROUTER="$(envv APPS_ROUTER_BIND)"; ROUTER="${ROUTER:-127.0.0.1:8081}"
CP_PORT="$(envv CONTROL_PLANE_PORT)"; CP_PORT="${CP_PORT:-8080}"
CP_HOST="$(envv CONTROL_PLANE_HOST)"
# Production-only: the edge includes traefik and the Cloudflare tunnel. A dev checkout
# (COMPOSE_PROJECT_NAME set to anything but "agentcloud") uses scripts/dev.sh instead.
PROJECT="$(envv COMPOSE_PROJECT_NAME)"
if [ -n "$PROJECT" ] && [ "$PROJECT" != agentcloud ]; then
  echo "restart-edge.sh is for production (project 'agentcloud'); the env files say project '$PROJECT'. Use scripts/dev.sh." >&2
  exit 2
fi
fail=0
ok()  { printf '  \033[32mOK\033[0m   %s\n' "$*"; }
bad() { printf '  \033[31mFAIL\033[0m %s\n' "$*"; fail=1; }

if [ "${1:-}" != "--verify" ]; then
  scripts/check-prod-target.sh docker-compose.yml || exit 1
  [ -n "$APPS_DOMAIN" ] && [ -n "$APPS_SCHEME" ] || { echo "APPS_DOMAIN and APPS_SCHEME must be set in .env" >&2; exit 2; }
  echo "== recreating edge from $ROOT"
  # Build everything first: if a build fails, the running containers are left alone.
  docker compose build sandbox-image docker-tester app-router || exit 1
  docker compose up -d --force-recreate docker-tester || exit 1
  docker compose up -d --force-recreate app-router traefik || exit 1
  docker compose up -d cloudflared >/dev/null 2>&1 || true
  echo "== waiting for health"
  for _ in $(seq 1 60); do
    unhealthy=$(docker compose ps --format '{{.Service}} {{.Health}}' docker-tester app-router traefik | grep -v ' healthy' || true)
    [ -z "$unhealthy" ] && break; sleep 2
  done
  docker compose exec -T docker-tester python - <<'PY' 2>/dev/null || true
import os,urllib.request,json
r=urllib.request.Request("http://127.0.0.1:9999/apps/repair-networks",method="POST",headers={"Authorization":"Bearer "+os.environ.get("DOCKER_TESTER_TOKEN","")})
print("repair-networks:",urllib.request.urlopen(r,timeout=30).read().decode())
PY
fi

echo "== verification"
for c in docker-tester app-router traefik; do
  h=$(docker inspect "agentcloud-$c-1" --format '{{.State.Health.Status}}' 2>/dev/null || echo missing)
  [ "$h" = healthy ] && ok "$c healthy" || bad "$c is $h"
done
for c in docker-tester app-router traefik; do
  wd=$(docker inspect "agentcloud-$c-1" --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' 2>/dev/null)
  [ "$wd" = "$ROOT" ] && ok "$c created from $ROOT" || bad "$c was created from '$wd' (expected $ROOT)"
done
tester_domain=$(docker exec agentcloud-docker-tester-1 printenv APPS_DOMAIN 2>/dev/null)
[ "$tester_domain" = "$APPS_DOMAIN" ] && ok "docker-tester APPS_DOMAIN matches .env ($APPS_DOMAIN)" || bad "docker-tester APPS_DOMAIN='$tester_domain' != .env '$APPS_DOMAIN'"
bad_logs=$(docker logs --since 60s agentcloud-traefik-1 2>&1 | grep -c -E 'ERR|401' || true)
[ "$bad_logs" = 0 ] && ok "traefik: no errors in last 60s" || bad "traefik logged $bad_logs error line(s) in last 60s"
code=$(curl -s -o /dev/null -m 8 -w '%{http_code}' -H "Host: unknown-$$.${APPS_DOMAIN}" "http://${ROUTER}/")
[ "$code" = 404 ] && ok "unknown host -> clean 404" || bad "unknown host -> $code (want 404)"
code=$(curl -s -o /dev/null -m 8 -w '%{http_code}' -H "Host: ${CP_HOST}" "http://127.0.0.1:${CP_PORT}/")
[[ "$code" =~ ^(200|30[0-9])$ ]] && ok "control plane ${CP_HOST} -> $code" || bad "control plane -> $code"
# every running app answers through the router
while read -r slug; do
  [ -z "$slug" ] && continue
  code=$(curl -s -o /dev/null -m 10 -w '%{http_code}' -H "Host: ${slug}.${APPS_DOMAIN}" "http://${ROUTER}/")
  [[ "$code" =~ ^[23] ]] && ok "${slug}.${APPS_DOMAIN} -> $code" || bad "${slug}.${APPS_DOMAIN} -> $code"
done < <(docker ps --filter label=agentcloud.kind=app --format '{{.Label "agentcloud.app.slug"}}')
exit $fail
