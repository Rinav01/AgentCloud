#!/usr/bin/env bash
# Create .env from .env.example, generating every token/key that must not be a placeholder.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ROOT}/.env"

if [[ -f "$ENV_FILE" ]]; then
  echo ".env already exists — leaving it untouched."
  exit 0
fi

rand() { python3 -c "import secrets; print(secrets.token_hex(32))"; }
fernet() { python3 -c "import base64, os; print(base64.urlsafe_b64encode(os.urandom(32)).decode())"; }
docker_gid="$(stat -c %g /var/run/docker.sock 2>/dev/null || echo 999)"

sed \
  -e "s|^DOCKER_TESTER_TOKEN=.*|DOCKER_TESTER_TOKEN=$(rand)|" \
  -e "s|^TRAEFIK_PROVIDER_TOKEN=.*|TRAEFIK_PROVIDER_TOKEN=$(rand)|" \
  -e "s|^SECRETS_ENCRYPTION_KEY=.*|SECRETS_ENCRYPTION_KEY=$(fernet)|" \
  -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(rand)|" \
  -e "s|^DOCKER_GID=.*|DOCKER_GID=${docker_gid}|" \
  "${ROOT}/.env.example" > "$ENV_FILE"
chmod 600 "$ENV_FILE"
echo "Created .env — now set GITHUB_APP_ID, GITHUB_APP_NAME, GITHUB_APP_INSTALL_URL and the private key."
