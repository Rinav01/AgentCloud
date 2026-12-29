#!/usr/bin/env bash
# Installs the agentcloud-deploy systemd *user* timer: every 5 minutes it runs scripts/deploy-production.sh,
# which deploys origin/main once CI has passed on it. Run as the production user, from the production checkout.
#
# Use it through scripts/prod.sh auto-deploy on|off.
#   scripts/install-deploy-timer.sh            install and start the timer
#   scripts/install-deploy-timer.sh --remove   stop and remove it (back to deploying by hand)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
UNIT_DIR="$HOME/.config/systemd/user"

if [ "${1:-}" = "--remove" ]; then
  systemctl --user disable --now agentcloud-deploy.timer 2>/dev/null || true
  rm -f "$UNIT_DIR/agentcloud-deploy.timer" "$UNIT_DIR/agentcloud-deploy.service"
  systemctl --user daemon-reload
  echo "removed. Deploy by hand with scripts/prod.sh deploy"
  exit 0
fi

# shellcheck source=lib/node.sh
source "$ROOT/scripts/lib/node.sh"
agentcloud_use_node || exit 1
NODE_BIN="$(dirname "$(command -v node)")"
mkdir -p "$UNIT_DIR"
sed -e "s#__ROOT__#$ROOT#g" -e "s#__NODE_BIN__#$NODE_BIN#g" \
  "$ROOT/infrastructure/systemd/agentcloud-deploy.service" > "$UNIT_DIR/agentcloud-deploy.service"
cp "$ROOT/infrastructure/systemd/agentcloud-deploy.timer" "$UNIT_DIR/agentcloud-deploy.timer"
systemctl --user daemon-reload
systemctl --user enable --now agentcloud-deploy.timer >/dev/null
echo "installed. Next check: $(systemctl --user list-timers agentcloud-deploy.timer --no-legend | awk '{print $1, $2, $3}')"
echo "dry run:  scripts/prod.sh check"
echo "logs:     scripts/prod.sh logs deploy   (also ~/.local/state/agentcloud/deploy.log)"
