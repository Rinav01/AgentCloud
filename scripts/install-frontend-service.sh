#!/usr/bin/env bash
# Builds the Next.js frontend and installs/updates the agentcloud-frontend systemd *user* unit.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
UNIT_DIR="$HOME/.config/systemd/user"
# shellcheck source=lib/node.sh
source "$ROOT/scripts/lib/node.sh"
agentcloud_use_node || exit 1
NODE_BIN="$(dirname "$(command -v node)")"
(cd "$ROOT/apps/web" && NEXT_PUBLIC_APPS_DOMAIN="${NEXT_PUBLIC_APPS_DOMAIN:-kiitroboticsociety.in}" NODE_ENV=production npm run build)
mkdir -p "$UNIT_DIR"
sed -e "s#__ROOT__#$ROOT#g" -e "s#__NODE_BIN__#$NODE_BIN#g" "$ROOT/infrastructure/systemd/agentcloud-frontend.service" > "$UNIT_DIR/agentcloud-frontend.service"
systemctl --user daemon-reload
systemctl --user enable agentcloud-frontend.service >/dev/null
systemctl --user restart agentcloud-frontend.service
echo "installed. logs: journalctl --user -u agentcloud-frontend -f"
