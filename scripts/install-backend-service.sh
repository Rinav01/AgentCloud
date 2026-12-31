#!/usr/bin/env bash
# Installs/updates the agentcloud-backend systemd *user* unit and (re)starts it.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
UNIT_DIR="$HOME/.config/systemd/user"
mkdir -p "$UNIT_DIR"
sed "s#__ROOT__#$ROOT#g" "$ROOT/infrastructure/systemd/agentcloud-backend.service" > "$UNIT_DIR/agentcloud-backend.service"
systemctl --user daemon-reload
systemctl --user enable agentcloud-backend.service >/dev/null
systemctl --user restart agentcloud-backend.service
echo "installed. logs: journalctl --user -u agentcloud-backend -f"
echo "to survive logout/reboot without a login session run once (needs sudo): sudo loginctl enable-linger $USER"
