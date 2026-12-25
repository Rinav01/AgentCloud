#!/usr/bin/env bash
# Continuous deployment for the production checkout (runbook: docs/deployment/switch-production-to-main.md,
# "Future updates", steps 4 to 9). Runs on the production server as the production user, from the
# production checkout. The agentcloud-deploy.timer runs it every few minutes; you can also run it by hand.
#
#   scripts/deploy-production.sh              deploy origin/main if it is newer and CI passed on it
#   scripts/deploy-production.sh --check      only say what would happen; change nothing
#   scripts/deploy-production.sh --no-ci      skip the "CI passed" check (manual emergency use)
#   scripts/deploy-production.sh <sha>        deploy that commit of main instead of the newest one
#
# Safety:
#   * one deploy at a time (lock file); refuses a dev checkout, a branch other than main, local edits
#     to tracked files, and anything that is not a fast-forward of what is running;
#   * waits until the "CI" workflow succeeded for the commit (GitHub API; the repo is public, so no token);
#   * backs up the database before migrating; keeps the last 10 backups;
#   * if any step or the health check fails, it returns the code to the previous commit, rebuilds what
#     changed, restarts and checks again. Database migrations are NOT undone automatically.
#   * a commit that failed is remembered and not retried until main moves on (or you pass its sha).
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

CHECK_ONLY=0; REQUIRE_CI=1; TARGET_ARG=""
for arg in "$@"; do
  case "$arg" in
    --check) CHECK_ONLY=1 ;;
    --no-ci) REQUIRE_CI=0 ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    -*) echo "unknown option: $arg" >&2; exit 2 ;;
    *) TARGET_ARG="$arg" ;;
  esac
done

STATE_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/agentcloud"
BACKUP_DIR="${AGENTCLOUD_BACKUP_DIR:-$HOME/agentcloud-backups}"
BRANCH="main"
CI_WORKFLOW="CI"
BACKEND_URL_LOCAL="http://127.0.0.1:8000"
FRONTEND_URL_LOCAL="http://127.0.0.1:3000/"
mkdir -p "$STATE_DIR"
LOG="$STATE_DIR/deploy.log"
FAILED_FILE="$STATE_DIR/deploy-failed.sha"

log() { printf '%s %s\n' "$(date '+%F %T')" "$*" | tee -a "$LOG" >&2; }
die() { log "ERROR: $*"; exit 1; }

# --- one deploy at a time -------------------------------------------------------------------------------
exec 9>"$STATE_DIR/deploy.lock"
flock -n 9 || { echo "another deploy is running; skipping" >&2; exit 0; }

# --- production only ------------------------------------------------------------------------------------
# shellcheck source=lib/env-files.sh
source "$ROOT/scripts/lib/env-files.sh"
[ "${AGENTCLOUD_MODE:-prod}" = prod ] || die "AGENTCLOUD_MODE='${AGENTCLOUD_MODE}': this script is for production only"
agentcloud_env_init prod
project="$(agentcloud_env_get COMPOSE_PROJECT_NAME)"
[ -z "$project" ] || [ "$project" = agentcloud ] || die "the env files say project '$project': this is not the production checkout"

current_branch="$(git symbolic-ref --short -q HEAD || true)"
[ "$current_branch" = "$BRANCH" ] || die "checkout is on '${current_branch:-detached HEAD}', expected '$BRANCH'"
git diff --quiet && git diff --cached --quiet || die "tracked files have local changes; commit or stash them first (git status)"

# --- what to deploy -------------------------------------------------------------------------------------
git fetch --quiet origin "$BRANCH"
PREV="$(git rev-parse HEAD)"
if [ -n "$TARGET_ARG" ]; then
  TARGET="$(git rev-parse --verify "$TARGET_ARG^{commit}")" || die "unknown commit '$TARGET_ARG'"
  git merge-base --is-ancestor "$TARGET" "origin/$BRANCH" || die "$TARGET is not on origin/$BRANCH"
else
  TARGET="$(git rev-parse "origin/$BRANCH")"
fi

if [ "$TARGET" = "$PREV" ]; then
  [ "$CHECK_ONLY" = 1 ] && echo "up to date at ${PREV:0:12}"
  exit 0
fi
git merge-base --is-ancestor "$PREV" "$TARGET" || die "${TARGET:0:12} is not a fast-forward of the running ${PREV:0:12}; deploy by hand"
if [ -z "$TARGET_ARG" ] && [ -f "$FAILED_FILE" ] && [ "$(cat "$FAILED_FILE")" = "$TARGET" ]; then
  [ "$CHECK_ONLY" = 1 ] && echo "${TARGET:0:12} failed to deploy before; waiting for a newer commit (or pass its sha to retry)"
  exit 0
fi

# --- has CI passed for it? ------------------------------------------------------------------------------
ci_status() {  # prints success | pending | failure | unknown
  local repo
  repo="$(git remote get-url origin | sed -E 's#(\.git)?$##; s#^.*github\.com[:/]##')"
  curl -fsS -m 20 -H 'Accept: application/vnd.github+json' \
    "https://api.github.com/repos/$repo/actions/runs?head_sha=$1&event=push&branch=$BRANCH&per_page=20" 2>/dev/null |
  python3 -c '
import json, sys
name = sys.argv[1]
try:
    runs = [r for r in json.load(sys.stdin).get("workflow_runs", []) if r.get("name") == name]
except Exception:
    print("unknown"); sys.exit()
if not runs: print("pending"); sys.exit()
run = max(runs, key=lambda r: r.get("run_attempt", 1))
if run.get("status") != "completed": print("pending")
elif run.get("conclusion") == "success": print("success")
else: print("failure")
' "$CI_WORKFLOW" || echo unknown
}

if [ "$REQUIRE_CI" = 1 ]; then
  status="$(ci_status "$TARGET")"
  case "$status" in
    success) ;;
    pending) [ "$CHECK_ONLY" = 1 ] && echo "CI for ${TARGET:0:12} has not finished yet; waiting"; exit 0 ;;
    failure) [ "$CHECK_ONLY" = 1 ] && echo "CI failed for ${TARGET:0:12}; not deploying it"; exit 0 ;;
    *) log "could not read the CI result for ${TARGET:0:12} from GitHub; will try again next time"; exit 0 ;;
  esac
fi

CHANGED="$(git diff --name-only "$PREV" "$TARGET")"
changed() { grep -qE "$1" <<<"$CHANGED"; }
NEED_PIP=0; NEED_NPM_CI=0; NEED_WEB=0; NEED_EDGE=0
changed '(^|/)requirements[^/]*\.txt$' && NEED_PIP=1
changed '^apps/web/package(-lock)?\.json$' && NEED_NPM_CI=1
changed '^(apps/web/|shared/)' && NEED_WEB=1
changed '^(services/(docker-tester|app-router)/|infrastructure/traefik/|docker-compose\.yml$)' && NEED_EDGE=1

if [ "$CHECK_ONLY" = 1 ]; then
  echo "would deploy ${PREV:0:12} -> ${TARGET:0:12} ($(git rev-list --count "$PREV..$TARGET") commits)"
  echo "  python packages: $([ $NEED_PIP = 1 ] && echo install || echo skip)"
  echo "  frontend:        $([ $NEED_WEB = 1 ] && echo "build$([ $NEED_NPM_CI = 1 ] && echo ' (npm ci first)')" || echo skip)"
  echo "  edge containers: $([ $NEED_EDGE = 1 ] && echo 'recreate (scripts/restart-edge.sh)' || echo skip)"
  echo "  database:        back up, then alembic upgrade head"
  echo "  services:        restart agentcloud-backend agentcloud-frontend, then health check"
  exit 0
fi

# --- steps (shared by deploy and rollback) ---------------------------------------------------------------
install_and_build() {  # $1 = label
  if [ "$NEED_PIP" = 1 ]; then log "$1: installing python packages"; .venv/bin/pip install -q -r apps/backend/requirements.txt; fi
  if [ "$NEED_WEB" = 1 ]; then
    log "$1: building the frontend"
    (cd apps/web && { [ "$NEED_NPM_CI" = 0 ] || npm ci --no-audit --no-fund; } && NODE_ENV=production npm run build)
  fi
}

restart_and_check() {  # $1 = label; returns non-zero if unhealthy
  if [ "$NEED_EDGE" = 1 ]; then log "$1: recreating the edge"; scripts/restart-edge.sh || return 1; fi
  log "$1: restarting backend and frontend"
  systemctl --user restart agentcloud-backend agentcloud-frontend
  local i
  for i in $(seq 1 30); do
    if curl -fsS -m 5 -o /dev/null "$BACKEND_URL_LOCAL/healthz" &&
       curl -fsS -m 5 -o /dev/null "$BACKEND_URL_LOCAL/readyz" &&
       curl -fsS -m 5 -o /dev/null "$FRONTEND_URL_LOCAL"; then
      log "$1: healthy"; return 0
    fi
    sleep 4
  done
  log "$1: health check failed after 2 minutes"; return 1
}

rollback() {
  trap - ERR
  log "ROLLING BACK to ${PREV:0:12}"
  echo "$TARGET" > "$FAILED_FILE"
  git reset --quiet --hard "$PREV"
  if install_and_build rollback && restart_and_check rollback; then
    log "rollback finished; production is on ${PREV:0:12}. Look at $LOG and journalctl --user -u agentcloud-backend"
  else
    log "ROLLBACK ALSO FAILED: production needs a person now (docs/deployment/auto-deploy.md, 'When it fails')"
  fi
  exit 1
}

# --- deploy ---------------------------------------------------------------------------------------------
log "deploying ${PREV:0:12} -> ${TARGET:0:12}: $(git log -1 --format=%s "$TARGET")"

mkdir -p "$BACKUP_DIR"; chmod 700 "$BACKUP_DIR"
backup="$BACKUP_DIR/pre-deploy-$(date +%Y%m%d-%H%M%S)-${PREV:0:12}.dump"
pg_user="$(agentcloud_env_get POSTGRES_USER)"; pg_db="$(agentcloud_env_get POSTGRES_DB)"
docker exec agentcloud-postgres-1 pg_dump -U "${pg_user:-agentcloud}" -Fc "${pg_db:-agentcloud}" > "$backup" ||
  { rm -f "$backup"; die "database backup failed; nothing was changed"; }
chmod 600 "$backup"
[ "$(stat -c %s "$backup")" -gt 1024 ] || die "database backup is suspiciously small ($backup); nothing was changed"
ls -1t "$BACKUP_DIR"/pre-deploy-*.dump 2>/dev/null | tail -n +11 | xargs -r rm -f
log "database backed up to $backup"

trap rollback ERR
git merge --quiet --ff-only "$TARGET"
docker compose config -q
install_and_build deploy
log "deploy: migrating the database"
.venv/bin/alembic upgrade head
restart_and_check deploy || rollback
trap - ERR

rm -f "$FAILED_FILE"
log "deployed ${TARGET:0:12}"
