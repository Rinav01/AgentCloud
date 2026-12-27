# Runbook: switch production from `rohan` to `main`

**For:** the production admin on krs-server-1 (user `mldom`)
**Time:** about 20 minutes. Deployed apps are unreachable for up to a minute in step 7.
**Run from:** `/home/mldom/Documents/AgentCloud` as `mldom`. Every command below assumes this directory.

## Why

Production is deployed from the `rohan` branch. `main` now holds everything on `rohan` plus all later work, so `main` becomes the only branch production is deployed from. After this switch, `main` also brings the dev/production separation: a dev stack on this server (project `agentcloud-dev`) can no longer touch production. That protection only works once production's docker-tester runs the new code (step 7).

## What changes and what doesn't

| | Change |
|---|---|
| Database | **No schema change.** Production is already on the latest migration (`012_schema_parity`), so step 6 is a no-op check. |
| Backend Python packages | None. |
| Frontend packages | Adds `zustand`. `npm ci` installs it. |
| Containers | docker-tester, app-router and traefik are rebuilt and recreated from this checkout. docker-tester also joins the `agentcloud-apps` network. |
| Postgres, Redis, Cloudflare tunnel | **Not touched.** Don't recreate them. |
| `.env` | **No new variables are needed.** Every new setting defaults to the current production value. |

## Before you start

- The pull request with the dev/production separation must already be merged into `main`.
- Don't run `docker compose down`, and don't recreate `postgres`, `redis` or `cloudflared` at any point.
- If any step's output looks different from what is described here, stop and roll back (see the end of this runbook).

## 1. Record the current state

```bash
cd /home/mldom/Documents/AgentCloud
git status --short          # expected: nothing, or only untracked files you know about
git rev-parse HEAD | tee ~/agentcloud-pre-main.sha
docker ps --format '{{.Names}}\t{{.Status}}' | sort > ~/agentcloud-pre-main.containers
```

If `git status` lists modified tracked files, stop. Those are uncommitted changes on the production checkout: commit them to a branch or save them with `git stash` first, and tell the team.

## 2. Back up the database and `.env`

```bash
docker exec agentcloud-postgres-1 pg_dump -U agentcloud -Fc agentcloud > ~/agentcloud-$(date +%F).dump
ls -lh ~/agentcloud-$(date +%F).dump     # must be larger than a few KB
cp -p .env ~/agentcloud-env-$(date +%F).backup
```

## 3. Switch the branch

```bash
git fetch origin
git checkout main            # creates a local main that tracks origin/main if needed
git pull --ff-only origin main
git log -1 --oneline         # must match the latest commit on GitHub main
```

## 4. Check the configuration

```bash
docker compose config -q && echo CONFIG-OK
grep -E '^(COMPOSE_PROJECT_NAME|AGENTCLOUD_INSTANCE|APPS_DEV_PORT)=' .env || echo "no dev variables: good"
```

- **`docker compose config -q`:** expect `CONFIG-OK`. A warning that `CLOUDFLARE_TUNNEL_TOKEN` is not set is harmless.
- **The `grep`:** expect "no dev variables: good". Production's `.env` must not set `COMPOSE_PROJECT_NAME`, `AGENTCLOUD_INSTANCE` or `APPS_DEV_PORT`; those three are for the dev stack only.

## 5. Install dependencies and build the frontend

```bash
.venv/bin/pip install -r apps/backend/requirements.txt
(cd apps/web && npm ci && npm run build)
```

The build must end without errors. The running site keeps serving the old build until step 8.

## 6. Confirm the database is current

```bash
.venv/bin/alembic current      # expect: 012_schema_parity (head)
.venv/bin/alembic upgrade head # expect: no "Running upgrade" lines
```

If `upgrade head` prints a `Running upgrade` line, migrations were added after this runbook was written. That's still fine, because step 2 took a backup.

## 7. Rebuild and recreate the edge

```bash
scripts/restart-edge.sh
```

This script:

- rebuilds docker-tester from this checkout;
- recreates docker-tester, app-router and traefik;
- leaves Postgres, Redis and the Cloudflare tunnel alone;
- verifies the result.

Every line it prints must be `OK`. Deployed apps are unreachable for up to a minute while the containers restart.

To confirm docker-tester runs the new code:

```bash
docker exec agentcloud-docker-tester-1 python -c "import instance; print('instance-aware:', repr(instance.current()))"
```

Expect `instance-aware: ''`. The empty string means production.

## 8. Restart the backend and frontend

```bash
systemctl --user restart agentcloud-backend agentcloud-frontend
systemctl --user status agentcloud-backend agentcloud-frontend --no-pager | grep -E 'Active:'
```

Both services must show `active (running)`.

## 9. Verify

```bash
curl -s -o /dev/null -w 'backend  %{http_code}\n' http://127.0.0.1:8000/healthz
curl -s -o /dev/null -w 'frontend %{http_code}\n' http://127.0.0.1:3000/
curl -s -o /dev/null -w 'public   %{http_code}\n' https://agentcloud.kiitroboticsociety.in/
scripts/restart-edge.sh --verify
```

All three `curl` checks must return `200`. Then:

- Open the dashboard and sign in.
- Open one deployed app at `https://<slug>.kiitroboticsociety.in`.
- Compare the containers with step 1: `docker ps --format '{{.Names}}' | sort`. The same names must be present.

## Rollback

The database schema doesn't change, so rollback needs no database restore:

```bash
cd /home/mldom/Documents/AgentCloud
git checkout "$(cat ~/agentcloud-pre-main.sha)"
(cd apps/web && npm ci && npm run build)
scripts/restart-edge.sh
systemctl --user restart agentcloud-backend agentcloud-frontend
```

Then run the checks in step 9. Restore the database from the step-2 dump only if data was damaged, and only after you've talked to the team:

```bash
pg_restore --clean --if-exists -U agentcloud -d agentcloud
```

Pipe the dump into that command through `docker exec -i agentcloud-postgres-1`.

## After the switch

- **Future updates:** production follows `main` only. Run `make deploy`, which does steps 2 to 9 and rolls back if they fail. Don't check out `rohan` or any other branch on the production checkout.
- **Automatic deploys:** once set up, the server deploys `main` by itself after CI passes, with a database backup and automatic rollback. See [auto-deploy.md](auto-deploy.md). The GitHub Actions deploy job is a different, older setup (`/opt/agentcloud`) and stays turned off.
- **Dev stack:** developers run their own stack with `scripts/dev.sh`, as project `agentcloud-dev`, on ports 3100, 8100, 15432, 16379 and 18081. Its containers are named `agentcloud-dev-*`. Leave them running, and don't remove them as "unknown". See `docs/guides/local-development.md`.
- **Postgres container:** the `agentcloud-postgres-1` container was originally created from the developer checkout, but it belongs to production's project and holds production data. Leave it as it is. Don't recreate it from either checkout.
- **Later (separate change):** production runs with `ENVIRONMENT=development`, which skips its production safety checks. Moving to `ENVIRONMENT=production` needs explicit secrets in `.env` and should be planned and tested on its own.
