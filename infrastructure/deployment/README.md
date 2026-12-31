# Setting up AgentCloud on a new server

> **This is not how the current live site runs.** For that, see [Commands](../../docs/COMMANDS.md) and [Running the live site](../../docs/OPERATIONS.md). Running the steps below on the live server would replace the live site.

Target: one Linux VM running Docker Engine and Docker Compose. Traefik terminates TLS with
Let's Encrypt. Kubernetes is out of scope.

Throughout, `PLATFORM_DOMAIN` is e.g. `agentcloud.example.com` (frontend at `/`, API at `/api`)
and `APPS_DOMAIN` is e.g. `apps.example.com` (each app at `https://<slug>.apps.example.com`).

## 1. Provision the VM

- Ubuntu 24.04 LTS (or Debian 12), 4 vCPU / 8 GB RAM / 80 GB disk minimum. Builds and sandboxes
  are the heavy part, so size the disk for images.
- Firewall: allow inbound 22 (your IP only), 80 and 443. Nothing else: Postgres, Redis and
  docker-tester are never published.
- Create a deploy user in the `docker` group; disable password SSH.

## 2. Install Docker

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker "$USER"   # log out and back in
docker compose version            # must be v2
```

Optional hardening: enable unattended security upgrades, and set daemon log rotation in
`/etc/docker/daemon.json`:
`{"log-driver":"json-file","log-opts":{"max-size":"10m","max-file":"5"}}`.

## 3. DNS

| Record | Type | Value |
|---|---|---|
| `agentcloud.example.com` | A (and AAAA if you have IPv6) | VM public IP |
| `*.apps.example.com` | A (and AAAA) | VM public IP |

Wait until `dig +short test.apps.example.com` returns the VM IP. Certificates are issued per host
with the HTTP-01 challenge. Let's Encrypt allows 50 certificates per registered domain per week.
If you expect more new apps than that, switch the `le` resolver to DNS-01 with a wildcard
certificate for `*.APPS_DOMAIN` (see Traefik's `dnschallenge` docs for your DNS provider).

## 4. Register the GitHub App

GitHub → Settings → Developer settings → GitHub Apps → *New GitHub App*:

- **Homepage URL:** `https://PLATFORM_DOMAIN`
- **Callback URL:** `https://PLATFORM_DOMAIN/api/github/callback`
- **Request user authorization (OAuth) during installation:** ✅ enabled. GitHub then sends users to
  the callback URL with `code` and `installation_id`, and AgentCloud verifies that the user can
  access that installation before creating a session.
- **Setup URL:** `https://PLATFORM_DOMAIN/api/github/setup`. GitHub disables this field while
  OAuth-during-install is on; both URLs reach the same handler.
- **Webhook:** inactive (not used).
- **Repository permissions:** Contents *Read-only* and Metadata *Read-only*. For the optional
  "open a PR with the agent's fix" feature (`ENABLE_OPEN_PR=true`), use Contents *Read and write*
  and Pull requests *Read and write*.
- **Where can this app be installed:** *Any account* (or only yours while testing).

After creating it:

1. Note the **App ID**, the app **slug** (from its URL) and the **Client ID**.
2. *Generate a new client secret*, which becomes `GITHUB_CLIENT_SECRET`.
3. *Generate a private key* (a `.pem` download). Put its contents in `GITHUB_PRIVATE_KEY` (newlines
   may be written as `\n`), or copy the file to the VM with `chmod 600` and set
   `GITHUB_PRIVATE_KEY_PATH`. Never commit it.

## 5. Fill in `.env`

```bash
sudo mkdir -p /opt/agentcloud && sudo chown "$USER" /opt/agentcloud
git clone https://github.com/<org>/AgentCloud.git /opt/agentcloud && cd /opt/agentcloud
bash scripts/init-env.sh      # generates tokens, Fernet key, Postgres password, DOCKER_GID
$EDITOR .env
```

Set at least:

```dotenv
ENVIRONMENT=production
PLATFORM_DOMAIN=agentcloud.example.com
APPS_DOMAIN=agentcloud-apps.example.net   # use a separate registrable domain (eTLD+1) from PLATFORM_DOMAIN
APPS_PUBLIC_PORT=
ACME_EMAIL=ops@example.com
COOKIE_SECURE=true
POSTGRES_PASSWORD=...
REDIS_PASSWORD=...
DOCKER_TESTER_TOKEN=...
TRAEFIK_PROVIDER_TOKEN=...
JWT_SECRET_KEY=...                        # >= 32 random chars
SESSION_SECRET=...                        # >= 16 random chars
SECRETS_ENCRYPTION_KEY=...                # 32-byte urlsafe-base64 key
GITHUB_APP_ID=...
GITHUB_APP_NAME=...
GITHUB_APP_INSTALL_URL=https://github.com/apps/<slug>/installations/new
GITHUB_CLIENT_ID=...
GITHUB_CLIENT_SECRET=...
GITHUB_PRIVATE_KEY=-----BEGIN RSA PRIVATE KEY-----\n...\n-----END RSA PRIVATE KEY-----
GEMINI_API_KEY=...
```

Optional security tuning variables (sensible defaults are applied in production):
- `TRUSTED_PROXY_CIDRS` — comma-separated proxy subnets trusted for `X-Forwarded-For` (defaults to loopback + RFC1918).
- `MAX_REQUEST_BODY_BYTES` — global HTTP body size limit in bytes (default `2097152` / 2 MB).
- `BUILD_NETWORK_MODE` — optional egress-filtered Docker bridge for untrusted `docker build` steps.
- `REQUIRE_EGRESS_FIREWALL=true` — fail closed if tenant bridge `DOCKER-USER`/`INPUT` firewall rules cannot be applied (enabled automatically when `ENVIRONMENT=production`).

See [`docs/security/hardening.md`](../../docs/security/hardening.md) for the full production security checklist.

`BACKEND_URL`, `FRONTEND_URL`, and `REDIS_URL` are set by
`docker-compose.prod.yml` from `PLATFORM_DOMAIN`, so you don't need them in `.env`.
`DATABASE_URL` is assembled automatically by `config.py` from `POSTGRES_HOST`,
`POSTGRES_PORT`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, and `POSTGRES_DB` — so you
don't need to set `DATABASE_URL` directly (which would require a
`postgresql://user:password@host/db` URI in `.env`, a pattern blocked by GitHub secret scanning).
Keep `.env` at `chmod 600`. Back up `SECRETS_ENCRYPTION_KEY` separately: stored app secrets
cannot be decrypted without it.

## 6. Build the sandbox image

```bash
docker build -f Dockerfile.sandbox -t agentcloud-analyzer-sandbox:latest .
```

(`docker compose up` also builds it via the one-shot `sandbox-image` service.)

## 7. Start the stack

```bash
DOCKER_GID=$(stat -c %g /var/run/docker.sock) docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml ps
curl -fsS https://PLATFORM_DOMAIN/api/healthz
curl -fsS https://PLATFORM_DOMAIN/api/readyz     # database, redis and docker_tester all "ok"
```

Smoke test: open `https://PLATFORM_DOMAIN`, connect GitHub, deploy a repository that has a
Dockerfile (for example a copy of `tests/fixtures/sample-fastapi-app`), and open the URL it
reports. Run `sudo reboot`; after the VM is back, the app URL must still work, because
containers use `restart: unless-stopped` and the worker reconciles apps against the database
on start.

## 8. Back up Postgres

```bash
make backup-db       # writes backups/agentcloud-YYYYmmdd-HHMMSS.dump (pg_dump -Fc)
```

Schedule it (cron or a systemd timer) and copy the dumps off the VM, for example:

```cron
15 3 * * * cd /opt/agentcloud && make backup-db && find backups -mtime +14 -delete
```

Restore into a fresh stack:

```bash
docker compose -f docker-compose.prod.yml up -d postgres
docker compose -f docker-compose.prod.yml exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists' < backups/<file>.dump
```

Also back up `.env` (it holds the Fernet key) and the `letsencrypt` volume.

## 9. Upgrade

```bash
cd /opt/agentcloud
make backup-db
git fetch && git checkout <release-tag-or-commit>
docker build -f Dockerfile.sandbox -t agentcloud-analyzer-sandbox:latest .
DOCKER_GID=$(stat -c %g /var/run/docker.sock) docker compose -f docker-compose.prod.yml up -d --build
```

The backend runs `alembic upgrade head` on start. Deployed apps keep running throughout,
because they are not part of the compose project. With CI-built images, set
`IMAGE_PREFIX=ghcr.io/<owner>/agentcloud IMAGE_TAG=<sha>`, then run `docker compose pull` and
`up -d --no-build` (this is what the optional `deploy` job in `.github/workflows/ci.yml` does).

## 10. Roll back

```bash
git checkout <previous-tag-or-commit>
DOCKER_GID=$(stat -c %g /var/run/docker.sock) docker compose -f docker-compose.prod.yml up -d --build
```

If the release you are leaving added a migration, first downgrade while the newer code is still
checked out: `docker compose -f docker-compose.prod.yml exec backend alembic downgrade <revision>`.
Or restore the pre-upgrade dump from step 8.

## Operations

- **Logs:** `make prod-logs`, or `docker logs app-<slug>` for one app. Every container rotates at 10 MB × 5.
- **Disk:** built images accumulate. `docker image prune --filter label=agentcloud.managed=true`
  removes images no longer used by an app container.
- **Stuck pipelines:** the worker's `reconcile_apps` task runs at start and every 10 minutes. It marks
  RUNNING deployments whose container is gone, and pipelines stuck for more than 3 h, as ERROR. It also
  removes app containers whose deployment was deleted.
- **Egress:** workspace sandboxes have network access only while cloning. Image builds and app
  containers have normal outbound internet access. All apps share the `agentcloud-apps` network, so
  apps can reach each other's exposed ports. Use per-app networks if you need stronger tenant isolation.
