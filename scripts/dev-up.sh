#!/usr/bin/env bash
# Kept for muscle memory. This used to run a bare `docker compose up --build -d`, which on a host
# that also runs production rebuilt and recreated production's containers. It now starts the
# isolated dev stack instead. See docs/guides/local-development.md.
exec "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/dev.sh" up "$@"
