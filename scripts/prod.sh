#!/usr/bin/env bash
# The live site: every everyday command in one place. For the local test copy use scripts/dev.sh.
# Run it as the production user, in the folder the live site runs from (guide: docs/COMMANDS.md).
#
#   scripts/prod.sh check                    say what a release would do; change nothing
#   scripts/prod.sh deploy [options]         release the newest main (options: scripts/deploy-production.sh --help)
#   scripts/prod.sh status                   version, services, health, router and apps; change nothing
#   scripts/prod.sh logs [name]              follow a log: backend (default), website, deploy, router, tester, traefik, tunnel
#   scripts/prod.sh restart [name] [--now]   restart backend, website or both (default), then check health;
#                                            waits for running builds unless you add --now
#   scripts/prod.sh restart-router           recreate docker-tester, app-router and Traefik, then verify
#   scripts/prod.sh auto-deploy on|off       turn automatic releases on or off
#   scripts/prod.sh backup on|off            turn the nightly database backup on or off
#   scripts/prod.sh backup now|list|test     back up now, show the backups, or test that the newest one restores
#   scripts/prod.sh alert-test               send a test alert
#
# It refuses to run in any other folder, so a test copy can never act on the live site.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
cd "$ROOT"

BACKEND=agentcloud-backend
WEBSITE=agentcloud-frontend
die() { printf '[prod] %s\n' "$*" >&2; exit 1; }
usage() { sed -n '2,17p' "$ROOT/scripts/prod.sh"; }

# $1 = read (looks only) or change. The service's folder is enough for reading, so status and logs
# still work when Docker is down. A change must also match the folder of the running containers.
require_live_folder() {
  local folder
  [ "${AGENTCLOUD_MODE:-prod}" = prod ] || die "AGENTCLOUD_MODE='$AGENTCLOUD_MODE': this script is for the live site only. Use scripts/dev.sh"
  folder="$(systemctl --user show "$BACKEND" -p WorkingDirectory --value 2>/dev/null || true)"
  if [ -n "$folder" ]; then
    [ "$(realpath -m -- "$folder")" = "$ROOT" ] ||
      die "this is not the live folder. The live site runs from $folder. Nothing was changed. For the test copy use scripts/dev.sh"
    [ "$1" = change ] || return 0
  fi
  env -u AGENTCLOUD_REPLACE_RUNNING bash scripts/check-prod-target.sh docker-compose.yml ||
    die "this is not the live folder, or Docker can't be checked. Nothing was changed. For the test copy use scripts/dev.sh"
}

healthy() {
  curl -fsS -m 5 -o /dev/null http://127.0.0.1:8000/readyz 2>/dev/null &&
    curl -fsS -m 5 -o /dev/null http://127.0.0.1:3000/ 2>/dev/null
}

cmd_status() {
  local s rc=0
  echo "version:     $(git log -1 --format='%h %s')"
  for s in "$BACKEND" "$WEBSITE"; do
    printf '%-12s %s\n' "${s#agentcloud-}:" "$(systemctl --user is-active "$s" 2>/dev/null || true)"
  done
  echo "auto-deploy: $(systemctl --user is-active agentcloud-deploy.timer 2>/dev/null || true)"
  echo "backup:      $(bash scripts/backup.sh age 2>/dev/null || echo unknown)"
  if healthy; then echo "health:      OK"; else echo "health:      FAIL (see scripts/prod.sh logs)"; rc=1; fi
  if ss -ltnH 2>/dev/null | awk '{print $4}' | grep -E ':(3000|8000)$' | grep -qvE '^(127\.|\[::1\])'; then
    echo "network:     WARNING the website or backend can be opened without Cloudflare."
    echo "             Run scripts/install-frontend-service.sh; if this stays, scripts/prod.sh restart"
  fi
  bash scripts/restart-edge.sh --verify || rc=1
  return "$rc"
}

cmd_logs() {
  case "${1:-backend}" in
    backend) exec journalctl --user -u "$BACKEND" -n 100 -f ;;
    website) exec journalctl --user -u "$WEBSITE" -n 100 -f ;;
    deploy) exec journalctl --user -u agentcloud-deploy -n 100 -f ;;
    router) exec docker logs --tail 100 -f agentcloud-app-router-1 ;;
    tester) exec docker logs --tail 100 -f agentcloud-docker-tester-1 ;;
    traefik) exec docker logs --tail 100 -f agentcloud-traefik-1 ;;
    tunnel) exec docker logs --tail 100 -f agentcloud-cloudflared ;;
    *) die "unknown log '$1': use backend, website, deploy, router, tester, traefik or tunnel" ;;
  esac
}

# Restarting the backend interrupts builds. Waits up to 30 minutes for them.
wait_for_builds() {
  local builds
  # shellcheck source=lib/env-files.sh
  source scripts/lib/env-files.sh
  # shellcheck source=lib/running-builds.sh
  source scripts/lib/running-builds.sh
  agentcloud_env_init prod
  for _ in $(seq 1 180); do
    if ! builds="$(running_builds)"; then
      echo "could not ask the database about running builds; restarting anyway" >&2
      return 0
    fi
    [ "$builds" != 0 ] || return 0
    echo "waiting: $builds user build(s) running (Ctrl+C to stop, or add --now to interrupt them)"
    sleep 10
  done
  die "builds are still running after 30 minutes. Nothing was restarted. Add --now to interrupt them"
}

cmd_restart() {
  local services name="" now=0 arg
  for arg in "$@"; do
    case "$arg" in
      --now) now=1 ;;
      *) [ -z "$name" ] || die "restart takes one service name"; name="$arg" ;;
    esac
  done
  case "${name:-both}" in
    both) services=("$BACKEND" "$WEBSITE") ;;
    backend) services=("$BACKEND") ;;
    website) services=("$WEBSITE") ;;
    *) die "unknown service '$name': use backend, website, or nothing for both" ;;
  esac
  require_live_folder change
  if [ "$now" = 0 ] && [ "$name" != website ]; then wait_for_builds; fi
  echo "restarting ${services[*]}"
  systemctl --user restart "${services[@]}"
  for _ in $(seq 1 30); do
    sleep 2
    if healthy; then echo "healthy"; return 0; fi
  done
  die "not healthy after the restart. Read scripts/prod.sh logs"
}

command="${1:-}"
[ $# -eq 0 ] || shift
case "$command" in
  check) require_live_folder read; exec bash scripts/deploy-production.sh --check "$@" ;;
  deploy) require_live_folder change; exec bash scripts/deploy-production.sh "$@" ;;
  status) require_live_folder read; cmd_status ;;
  logs) require_live_folder read; cmd_logs "$@" ;;
  restart) cmd_restart "$@" ;;
  restart-router) require_live_folder change; exec bash scripts/restart-edge.sh ;;
  auto-deploy)
    case "${1:-}" in
      on) require_live_folder change; exec bash scripts/install-deploy-timer.sh ;;
      off) require_live_folder read; exec bash scripts/install-deploy-timer.sh --remove ;;
      *) die "use: scripts/prod.sh auto-deploy on|off" ;;
    esac ;;
  backup)
    case "${1:-}" in
      on|now) require_live_folder change ;;
      off|list|test) require_live_folder read ;;
      *) die "use: scripts/prod.sh backup on|off|now|list|test" ;;
    esac
    exec bash scripts/backup.sh "$@" ;;
  alert-test)
    require_live_folder read
    py=.venv/bin/python; [ -x "$py" ] || py=python3
    exec "$py" scripts/notify.py --test ;;
  help|-h|--help) usage ;;
  *) usage >&2; exit 2 ;;
esac
