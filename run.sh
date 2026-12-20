#!/usr/bin/env bash
# Local development entry point. Runs the isolated dev stack ("agentcloud-dev"): it never touches
# production's containers, database, ports or systemd units. See docs/guides/local-development.md.
exec "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/scripts/dev.sh" up "$@"
