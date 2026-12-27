#!/usr/bin/env bash
# Create the env files from their templates, generating every token/key that must not be a placeholder:
#
#   .env       <- .env.example        values dev and production share
#   .env.dev   <- .env.dev.example    dev overlay   (scripts/dev.sh)
#   .env.prod  <- .env.prod.example   production overlay (scripts/run-backend.sh, make prod-*)
#
# Existing files are never touched. Each file gets its own random values, so dev and production
# never share a database password, tester token or encryption key.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

rand() { python3 -c "import secrets; print(secrets.token_hex(32))"; }
fernet() { python3 -c "import base64, os; print(base64.urlsafe_b64encode(os.urandom(32)).decode())"; }
docker_gid="$(stat -c %g /var/run/docker.sock 2>/dev/null || echo 999)"

create() {
  local template="$ROOT/$1" target="$ROOT/$2"
  if [[ -f "$target" ]]; then
    echo "$2 already exists — leaving it untouched."
    return
  fi
  # Only keys that are empty or placeholders in the template are filled in.
  sed \
    -e "s|^DOCKER_TESTER_TOKEN=\([[:space:]]*#.*\)\{0,1\}$|DOCKER_TESTER_TOKEN=$(rand)|" \
    -e "s|^TRAEFIK_PROVIDER_TOKEN=\([[:space:]]*#.*\)\{0,1\}$|TRAEFIK_PROVIDER_TOKEN=$(rand)|" \
    -e "s|^SECRETS_ENCRYPTION_KEY=\([[:space:]]*#.*\)\{0,1\}$|SECRETS_ENCRYPTION_KEY=$(fernet)|" \
    -e "s|^POSTGRES_PASSWORD=\(change-me\)\{0,1\}\([[:space:]]*#.*\)\{0,1\}$|POSTGRES_PASSWORD=$(rand)|" \
    -e "s|^REDIS_PASSWORD=\(change-me-redis\)\{0,1\}\([[:space:]]*#.*\)\{0,1\}$|REDIS_PASSWORD=$(rand)|" \
    -e "s|^DOCKER_GID=[0-9]*\([[:space:]]*#.*\)\{0,1\}$|DOCKER_GID=${docker_gid}|" \
    "$template" > "$target"
  chmod 600 "$target"
  echo "Created $2 from $1."
}

create .env.example .env
create .env.dev.example .env.dev
create .env.prod.example .env.prod
echo "Next: fill in the GitHub App values in .env.dev (dev app) and .env.prod (production app)."
echo "See docs/guides/env-files.md for a simple guide."
