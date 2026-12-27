#!/usr/bin/env bash
# Puts a Node.js that can build the website first on PATH.
#
#   source scripts/lib/node.sh
#   agentcloud_use_node || exit 1
#
# A login shell on the server may find the system's older Node first, which Next.js refuses to run on.

AGENTCLOUD_NODE_MIN="20.9.0"   # apps/web: next's "engines"

_ac_node_ok() {  # $1 = path to a node binary
  local version
  [ -x "$1" ] || return 1
  version="$("$1" -v 2>/dev/null)" || return 1
  [ "$(printf '%s\n%s\n' "$AGENTCLOUD_NODE_MIN" "${version#v}" | sort -V | head -n1)" = "$AGENTCLOUD_NODE_MIN" ]
}

# Order: the Node the live website runs on, then the one on PATH, then the newest nvm version.
agentcloud_use_node() {
  local unit="$HOME/.config/systemd/user/agentcloud-frontend.service" candidate
  while read -r candidate; do
    if [ -n "$candidate" ] && _ac_node_ok "$candidate"; then
      PATH="$(dirname "$candidate"):$PATH"; export PATH
      return 0
    fi
  done < <(
    [ ! -f "$unit" ] || sed -n 's#^ExecStart=\(.*\)/npm .*#\1/node#p' "$unit"
    command -v node || true
    printf '%s\n' "${NVM_DIR:-$HOME/.nvm}"/versions/node/*/bin/node | sort -rV
  )
  echo "Node.js $AGENTCLOUD_NODE_MIN or newer is required and was not found (PATH has: $(node -v 2>/dev/null || echo none))." >&2
  return 1
}
