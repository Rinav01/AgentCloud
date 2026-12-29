#!/usr/bin/env bash
# Backs up the live databases to this server: AgentCloud's own, every app database it created, and the
# containers named in BACKUP_EXTRA_CONTAINERS (.env, separated by spaces or commas).
# Guide: docs/OPERATIONS.md. Use it through scripts/prod.sh backup.
#
#   scripts/backup.sh now           back up now
#   scripts/backup.sh list          show the backups
#   scripts/backup.sh test [file]   restore the newest backup (or that file) into a temporary container
#   scripts/backup.sh on | off      nightly backup at 03:15, or none
#   scripts/backup.sh age           one line for scripts/prod.sh status
#
# Every dump is read back completely before it counts. Old dumps are deleted after BACKUP_KEEP_DAYS (14),
# and only when a new one of the same database succeeded or the database is gone.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
cd "$ROOT"
MAIN=agentcloud-postgres-1
DIR="${AGENTCLOUD_BACKUP_DIR:-${HOME:?}/agentcloud-backups}/nightly"
UNIT_DIR="${HOME:?}/.config/systemd/user"
MIN_FREE_KB=$((5 * 1024 * 1024))
STALE_HOURS=36
umask 077

say() { printf '[backup] %s\n' "$*"; }
die() { printf '[backup] ERROR: %s\n' "$*" >&2; exit 1; }
newest_main() { ls -1t "$DIR/$MAIN"-*.dump 2>/dev/null | head -n 1 || true; }

# Reads the whole dump, so a file that was cut off is refused.
readable() { [ -s "$2" ] && docker exec -i "$1" pg_restore -f /dev/null < "$2" 2>/dev/null; }

dump() {  # $1 = container
  local target="${DIR:?}/$1-$STAMP.dump"
  # shellcheck disable=SC2016  # expanded inside the container
  if docker exec "$1" sh -c 'exec pg_dump -U "${POSTGRES_USER:-postgres}" -Fc "${POSTGRES_DB:-${POSTGRES_USER:-postgres}}"' > "$target.partial" &&
     readable "$1" "$target.partial"; then
    mv "$target.partial" "$target"
    say "saved $(basename "$target") ($(du -h "$target" | cut -f1))"
    expire "$1"
  else
    say "FAILED: $1" >&2
    return 1
  fi
}

STAMP_GLOB='[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]'
expire() { find "${DIR:?}" -maxdepth 1 -type f -name "$1-$STAMP_GLOB.dump" -mtime "+$KEEP_DAYS" -delete; }

cmd_now() {
  local free name instance state failed=() names=() extra known file
  # shellcheck source=lib/env-files.sh
  source scripts/lib/env-files.sh
  agentcloud_env_init prod
  env -u AGENTCLOUD_REPLACE_RUNNING bash scripts/check-prod-target.sh docker-compose.yml || die "this is not the live folder"
  KEEP_DAYS="$(agentcloud_env_get BACKUP_KEEP_DAYS)"; KEEP_DAYS="${KEEP_DAYS:-14}"
  [[ "$KEEP_DAYS" =~ ^[1-9][0-9]*$ ]] || die "BACKUP_KEEP_DAYS must be a whole number of days"
  mkdir -p "$DIR"; chmod 700 "$DIR"
  exec 8>"$DIR/.lock"
  flock -n 8 || die "another backup is running"
  # Unfinished dumps, from this run or an interrupted one.
  trap 'find "${DIR:?}" -maxdepth 1 -type f -name "*.dump.partial" -delete' EXIT
  free="$(df -Pk "$DIR" | awk 'NR==2 {print $4}')"
  [ "$free" -ge "$MIN_FREE_KB" ] || die "less than 5 GB free on this disk"
  STAMP="$(date +%Y%m%d-%H%M%S)"

  dump "$MAIN" || failed+=("$MAIN")

  known="$(docker ps -a --filter label=agentcloud.kind=db --format '{{.Names}}|{{.Label "agentcloud.instance"}}|{{.State}}')" ||
    { failed+=("list of app databases"); known=""; }
  while IFS='|' read -r name instance state; do
    # A test copy on this server labels its databases with its own instance name.
    { [ -n "$name" ] && [ -z "$instance" ]; } || continue
    if [ "$state" = running ]; then names+=("$name"); else say "skipped $name: it is $state; its last backup is kept"; fi
  done <<< "$known"
  extra="$(agentcloud_env_get BACKUP_EXTRA_CONTAINERS)"
  for name in ${extra//,/ }; do
    [[ "$name" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]*$ ]] || { failed+=("invalid name in BACKUP_EXTRA_CONTAINERS"); continue; }
    names+=("$name")
  done
  for name in ${names[@]+"${names[@]}"}; do dump "$name" || failed+=("$name"); done

  # Databases that were deleted: their last backups expire too.
  if known="$(docker ps -a --format '{{.Names}}')"; then
    for file in "$DIR"/*.dump; do
      [ -e "$file" ] || continue
      name="$(basename "$file" .dump)"; name="${name%-????????-??????}"
      grep -qxF -- "$name" <<< "$known" || expire "$name"
    done
  fi

  [ "${#failed[@]}" = 0 ] || die "not backed up: ${failed[*]}. Older backups were kept"
  say "done: $DIR"
}

cmd_list() {
  [ -n "$(newest_main)" ] || { say "no backups yet in $DIR"; return 0; }
  ls -lht --time-style='+%F %H:%M' "$DIR"/*.dump | awk '{print $6, $7, $5, $8}'
}

cmd_age() {
  local file hours timer
  timer="$(systemctl --user is-active agentcloud-backup.timer 2>/dev/null || true)"
  [ "$timer" = active ] && timer=on || timer=off
  file="$(newest_main)"
  if [ -z "$file" ]; then echo "none yet (nightly: $timer)"; return; fi
  hours=$(( ($(date +%s) - $(stat -c %Y "$file")) / 3600 ))
  if [ "$hours" -ge "$STALE_HOURS" ]; then echo "WARNING the last one is $hours hours old (nightly: $timer)"
  else echo "$hours hours ago (nightly: $timer)"; fi
}

cmd_test() {
  local file="${1:-$(newest_main)}" image tables
  [ -n "$file" ] || die "there is no backup to test"
  [ -f "$file" ] || die "no such file: $file"
  image="$(docker inspect -f '{{.Config.Image}}' "$MAIN")"
  TEST_CONTAINER="agentcloud-backup-test-$$"
  trap 'docker rm -fv "$TEST_CONTAINER" >/dev/null 2>&1 || true' EXIT
  say "restoring $(basename "$file") into a temporary container; live data is not touched"
  docker run -d --name "$TEST_CONTAINER" --network none -e POSTGRES_HOST_AUTH_METHOD=trust "$image" >/dev/null
  for _ in $(seq 1 60); do
    # Over TCP: during its first start, Postgres answers on the socket and then restarts.
    docker exec "$TEST_CONTAINER" pg_isready -q -h 127.0.0.1 -U postgres && break
    sleep 1
  done
  docker exec "$TEST_CONTAINER" createdb -h 127.0.0.1 -U postgres restored || die "the temporary database did not start"
  docker exec -i "$TEST_CONTAINER" pg_restore -h 127.0.0.1 -U postgres -d restored --no-owner --no-acl --exit-on-error < "$file" ||
    die "this backup can NOT be restored: $file"
  tables="$(docker exec "$TEST_CONTAINER" psql -h 127.0.0.1 -U postgres -d restored -Atc \
    "select count(*) from information_schema.tables where table_schema not in ('pg_catalog','information_schema')")"
  [ "$tables" -gt 0 ] || die "the backup restored, but it has no tables"
  say "OK: it restores, with $tables tables"
}

cmd_on() {
  mkdir -p "$UNIT_DIR"
  sed -e "s#__ROOT__#$ROOT#g" infrastructure/systemd/agentcloud-backup.service > "$UNIT_DIR/agentcloud-backup.service"
  cp infrastructure/systemd/agentcloud-backup.timer "$UNIT_DIR/agentcloud-backup.timer"
  systemctl --user daemon-reload
  systemctl --user enable --now agentcloud-backup.timer >/dev/null
  say "on: every night at 03:15, kept in $DIR"
}

cmd_off() {
  systemctl --user disable --now agentcloud-backup.timer 2>/dev/null || true
  rm -f "${UNIT_DIR:?}/agentcloud-backup.timer" "${UNIT_DIR:?}/agentcloud-backup.service"
  systemctl --user daemon-reload
  say "off. Existing backups are kept in $DIR"
}

cmd_nightly() {  # run by the timer: report a failure
  local output py=.venv/bin/python
  if output="$(bash "$ROOT/scripts/backup.sh" now 2>&1)"; then printf '%s\n' "$output"; return 0; fi
  printf '%s\n' "$output" >&2
  [ -x "$py" ] || py=python3
  "$py" scripts/notify.py "Nightly backup failed" "$(tail -n 5 <<< "$output")" || true
  return 1
}

case "${1:-}" in
  now|list|test|on|off|age|nightly) command="$1"; shift; "cmd_$command" "$@" ;;
  *) sed -n '2,15p' "$0" >&2; exit 2 ;;
esac
