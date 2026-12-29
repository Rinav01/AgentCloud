# How the development setup stays separate from production

For the commands to run, see [Commands](../COMMANDS.md). This page explains what is separate, the guards, the settings files and the dev GitHub App.

Production and development share one server and one Docker daemon. This guide sets up a development stack that is fully separate from production: its own database, Redis, docker-tester, app router, ports, networks, volumes, sandbox folder and GitHub App. Nothing you start, migrate, deploy or delete in it can reach production.

## Quick start

```bash
scripts/dev.sh env   # creates .env (shared), .env.dev and .env.prod; fill in the values marked FILL IN in .env.dev
scripts/dev.sh up
```

From your laptop, forward the two dev ports, then open http://localhost:3100:

```bash
ssh -N -L 3100:127.0.0.1:3100 -L 18081:127.0.0.1:18081 <user>@<server>
```

Deployed dev apps open at `http://<slug>.localhost:18081`. Browsers resolve every `*.localhost` name to your own machine, so no DNS setup is needed.

## Env files: one shared file, one overlay per environment

| File | Template | Holds | Read by |
|---|---|---|---|
| `.env` | `.env.example` | values both environments share: GitHub API URLs, limits, AI keys | everything |
| `.env.dev` | `.env.dev.example` | dev ports, localhost URLs, dev project and labels, dev GitHub App, dev database | `scripts/dev.sh` |
| `.env.prod` | `.env.prod.example` | the domain, production GitHub App, production database, tokens and keys | `scripts/run-backend.sh`, `scripts/prod.sh`, `make prod-*` |

`AGENTCLOUD_MODE` (`dev` or `prod`) picks the overlay, and the scripts above set it for you. The overlay wins over `.env`, and variables already set in your shell win over both. The backend (`apps/backend/config.py`), the guard, the scripts, Make and Docker Compose (through `COMPOSE_ENV_FILES` and an optional second `env_file`) all use the same loader, `shared/env_files.py`. To check what a mode resolves to:

```bash
AGENTCLOUD_MODE=dev .venv/bin/python shared/env_files.py files
AGENTCLOUD_MODE=dev .venv/bin/python shared/env_files.py get FRONTEND_URL
```

With no mode, or without an overlay file, only `.env` is read, so a checkout that still has a single `.env` keeps working unchanged. Keep anything that must differ between environments (URLs, ports, GitHub App, database password, tokens, encryption keys) out of `.env`.

**Where does a new setting go?** If dev and production need different values, put it in `.env.dev` and `.env.prod`, and in both templates. If they share one value, put it in `.env` and `.env.example`. `pytest tests/test_env_files.py`, run from `apps/backend`, checks the templates.

## What is not separate

- **The machine and its Docker daemon.** Anyone in the `docker` group can still reach production with plain `docker` commands. The guards protect against mistakes, not against someone who works around them.
- **The dev stack itself.** All dev folders on the server share one stack unless they use different names and ports. See [Sharing the server](../COMMANDS.md#sharing-the-server).
- **A few accounts:** the AI and Hindsight keys in `.env`, and the GitHub App used only for signing in.

## What is separate

| | Production | Dev stack |
|---|---|---|
| Compose project | `agentcloud` | `agentcloud-dev` (`COMPOSE_PROJECT_NAME`) |
| Frontend | `:3000` (`next start`) | `127.0.0.1:3100` (`next dev`) |
| Backend | `:8000` | `127.0.0.1:8100` |
| Postgres | `127.0.0.1:5432`, volume `agentcloud_pgdata` | `127.0.0.1:15432`, volume `agentcloud-dev_pgdata`, DB `agentcloud_dev` |
| Redis | `127.0.0.1:6379` | `127.0.0.1:16379` |
| App router | `127.0.0.1:8081` | `127.0.0.1:18081` |
| Apps network | `agentcloud-apps` | `agentcloud-dev-apps` |
| Sandbox folder | `/var/lib/agentcloud/sandboxes` | `/var/lib/agentcloud-dev/sandboxes` |
| Sandbox image | `agentcloud-analyzer-sandbox:latest` | `agentcloud-dev-analyzer-sandbox:latest` |
| Resources created by docker-tester | unlabelled, e.g. `app-<slug>` | labelled `agentcloud.instance=dev`, e.g. `dev-app-<slug>` |
| App URLs | `https://<slug>.kiitroboticsociety.in` | `http://<slug>.localhost:18081` |
| GitHub App | production app | separate dev app |
| Hindsight memory banks | `agentcloud-workspace`, `agentcloud-demo` | `…-dev` |
| Traefik, Cloudflare tunnel | yes | not started |

`AGENTCLOUD_INSTANCE=dev` makes docker-tester label and prefix everything it creates, and limits every list and cleanup call to its own label. As a result, the dev docker-tester's start-up cleanup cannot remove production sandboxes. Production's docker-tester also ignores anything labelled for another instance.

## Commands

| Command | Does |
|---|---|
| `scripts/dev.sh env` | Creates the settings files with new passwords. It never overwrites one, and refuses to run in the live folder. |
| `scripts/dev.sh up` | Builds and starts dev Postgres, Redis, docker-tester and app-router, migrates the dev database, then runs the backend (with reload) and `next dev` in the foreground. Ctrl+C stops the two servers; the containers keep running. |
| `scripts/dev.sh status` | Shows the dev containers, plus the apps and networks the dev docker-tester created. |
| `scripts/dev.sh logs [service…]` | Follows container logs, e.g. `scripts/dev.sh logs docker-tester`. |
| `scripts/dev.sh down` | Stops the dev containers. Data is kept. |
| `scripts/dev.sh reset` | Deletes all dev data: dev apps, networks, database and Redis volumes, and the sandbox folder. It asks you to type the project name first. |
| `scripts/dev.sh test` | Runs the Python unit tests. |

`dev.sh up` also writes `apps/web/.env.development.local`, so `cd apps/web && npx next dev -p 3100` works on its own too.

## Guardrails

Every `dev.sh` command that uses containers first runs `scripts/lib/env-guard.sh`. It refuses to start if any of these is true:

- `COMPOSE_PROJECT_NAME` is empty or `agentcloud`
- `ENVIRONMENT=production`
- the dev settings point at a production port (5432, 6379, 8000, 3000 or 8081)
- `APPS_DOMAIN` or `CONTROL_PLANE_HOST` contains the production domain
- the dev settings use production's sandbox folder, apps network or sandbox image tag
- `DATABASE_URL` is set

The code has guards of its own, separate from the script:

- **Backend and Alembic:** with `AGENTCLOUD_INSTANCE` set, they refuse to use `127.0.0.1:5432` or `127.0.0.1:6379`.
- **`scripts/prod.sh`:** refuses to run outside the folder the live site runs from.
- **Production-only scripts:** `scripts/run-backend.sh` and `scripts/restart-edge.sh` load `.env` + `.env.prod`, and refuse to run when `AGENTCLOUD_MODE=dev` or when the env files name a project other than `agentcloud`.
- **App URLs:** an app URL can carry a port (`APPS_DEV_PORT`) only when `AGENTCLOUD_INSTANCE` is set, so production URLs never get one.

## Never run these from a dev checkout

- `docker compose up`, `down` or `restart` without `-p agentcloud-dev`. `scripts/dev.sh` adds it for you.
- `systemctl --user restart agentcloud-backend`, or anything that frees ports 3000 or 8000.
- `alembic upgrade` with production's `DATABASE_URL` or `POSTGRES_*` values.
- `scripts/prod.sh` and `scripts/restart-edge.sh`, which are for production only. They refuse to change anything while the live containers belong to another folder.

## Dev GitHub App

Create a separate GitHub App for development: Settings → Developer settings → GitHub Apps → New GitHub App.

| Setting | Value |
|---|---|
| Name | e.g. `agentcloud-dev-<you>` |
| Homepage URL | `http://localhost:3100` |
| Callback URL | `http://localhost:3100/github/callback` |
| Request user authorization (OAuth) during installation | on |
| Setup URL | none: with OAuth during installation on, GitHub disables this field and returns to the Callback URL (the backend serves `/github/setup` too, with the same handler) |
| Redirect on update | on |
| Webhook | off (GitHub cannot reach a laptop) |
| Repository permissions | Contents: read-only, Metadata: read-only (the same as production; add contents and pull requests write only if you test `ENABLE_OPEN_PR`, which is off) |
| Account permissions | Email addresses: read-only |
| Where can it be installed | only on this account |

Then put these into `.env.dev`:

- `GITHUB_APP_ID`, `GITHUB_APP_NAME`, `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`;
- `GITHUB_APP_INSTALL_URL`, which is `https://github.com/apps/<name>/installations/new`;
- the private key. Save the key file under the repo (`*.pem` is gitignored, e.g. `secrets/agentcloud-local-test.pem`), run `chmod 600` on it, and set `GITHUB_PRIVATE_KEY_PATH`. Never paste the key's contents anywhere.

The dev backend refuses to start if `GITHUB_APP_ID`, `GITHUB_CLIENT_ID` or `GITHUB_PRIVATE_KEY_PATH` is the same as in `.env.prod`: development never uses the production app.

Until the app exists, everything except repository access works: "Connect GitHub App" returns `github_app_not_configured`. "Sign in with GitHub" uses the shared login app (`GITHUB_LOGIN_CLIENT_ID` / `GITHUB_LOGIN_CLIENT_SECRET`, the same values as in `.env.prod`), whose callback URLs must include `http://localhost:3100/api/auth/github/callback`.

## Production notes

Production keeps working with no new settings: every new variable defaults to production's current value, and production's rendered `docker compose config` is unchanged. Production should run its own Compose commands only from its own checkout.
