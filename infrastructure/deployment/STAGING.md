# AgentCloud staging deployment

Staging is designed for a **separate Linux VM**. The provider is intentionally undecided.
The GitHub Actions deployment is disabled until the VM, DNS, secrets, and health URL are ready.

## Isolation model

- Reuse `docker-compose.prod.yml` so staging runs the same service topology as production.
- Run with Compose project name `agentcloud-staging`, which prefixes named volumes and networks.
- The staging VM must be physically separate from production. The Docker tester mounts the host
  Docker socket and executes project workloads; do not place staging on a production host.
- Keep staging-only PostgreSQL/Redis volumes, sandbox storage, .env, GitHub App credentials,
  JWT secret, Fernet key, and Traefik certificate volume.
- Use immutable 40-character commit-SHA image tags, not `latest`.

## Provisioning checklist

When a host is selected, start with the existing production runbook baseline: Ubuntu 24.04 LTS
or Debian 12, 4 vCPU, 8 GB RAM, 80 GB disk (adjust for sandbox concurrency).

- Restrict SSH to trusted operator/runner IP ranges where practical.
- Allow inbound 80/443 for Traefik and Let's Encrypt HTTP-01.
- Do not publish PostgreSQL, Redis, or docker-tester ports.
- Create a dedicated SSH deploy user with Docker access.
- Use dedicated staging platform and wildcard app DNS records.

## Prepare the VM

Install Docker Engine and Compose v2, then:

```bash
sudo mkdir -p /opt/agentcloud
sudo chown "$USER" /opt/agentcloud
git clone https://github.com/Rinav01/AgentCloud.git /opt/agentcloud
cd /opt/agentcloud
bash scripts/init-env.sh
chmod 600 .env
```

Use `infrastructure/deployment/.env.staging.example` as a checklist. Set unique staging
domains and secrets. Set `ENVIRONMENT=production` because the production Compose stack runs
the production application mode and enforces production secret validation. Generate a unique
`JWT_SECRET_KEY` of at least 32 characters; `scripts/init-env.sh` does not generate it.
Do not copy production .env, database credentials, GitHub App credentials, or crypto keys.

After DNS points to the VM and .env is complete, perform the first startup manually:

```bash
docker compose -p agentcloud-staging -f docker-compose.prod.yml config -q
docker compose -p agentcloud-staging -f docker-compose.prod.yml up -d --build
docker compose -p agentcloud-staging -f docker-compose.prod.yml ps
```

Set the Actions variable `STAGING_HEALTHCHECK_URL` to the backend API base URL, e.g.
`https://staging.example.com/api`. Verify:

```bash
curl -fsS "$STAGING_HEALTHCHECK_URL/healthz"
curl -fsS "$STAGING_HEALTHCHECK_URL/readyz"
```

Readiness must report database, Redis, and docker_tester as `ok`. Do not enable automated
deployment until this manual boot succeeds.

## GitHub Actions environment

Create repository environment `staging` under Settings → Environments.

Add environment secrets:
- `STAGING_HOST`: staging VM hostname/IP.
- `STAGING_USER`: dedicated SSH deploy user.
- `STAGING_SSH_KEY`: private SSH key for that user.
- `STAGING_HOST_FINGERPRINT`: independently verified SSH host-key fingerprint.
- `STAGING_GHCR_USERNAME`: GitHub username for registry authentication.
- `STAGING_GHCR_READ_TOKEN`: read-only package token for private GHCR images.

Add environment variable:
- `STAGING_HEALTHCHECK_URL`: API base URL, e.g. `https://staging.example.com/api`.

Add repository variable `STAGING_DEPLOY_ENABLED=true` only after all of the above is ready.
Until then leave it unset or false. The workflow will skip deployment safely.

## Release behavior

The workflow listens for a successful `CI` workflow run on `main`, selects that run's full
commit SHA, verifies the SHA is on main, and SSHes to the staging VM. It checks out that exact
revision before pulling the backend, frontend, docker-tester, and analyzer-sandbox GHCR images.
Compose runs with project name `agentcloud-staging`.

It polls `/healthz` and `/readyz` for up to five minutes. If the release fails health checks,
it attempts to redeploy the previous successful SHA recorded at
`/opt/agentcloud/.staging-last-known-good`. A rollback attempt does not convert the deployment
run to success. The first deployment has no prior revision to restore and needs manual recovery
if it fails.

## Safety

- Staging is a separate VM, not merely a separate Compose project on the production VM.
- Do not enable the existing production `DEPLOY_ENABLED` variable as part of staging setup.
- Do not use mutable `latest` image tags for deployment.
- Never expose Docker socket, Postgres, Redis, or docker-tester to the public internet.
- Never commit populated .env files or private keys.
- Treat staging data as disposable; do not import production user data or secrets.
