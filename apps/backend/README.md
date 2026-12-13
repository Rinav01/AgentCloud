# AgentCloud Backend API

FastAPI control plane (`apps/backend`). The same image runs the Celery **worker**
(`celery -A worker.celery_app worker --beat`). Neither has a Docker client: everything
Docker-shaped goes to the docker-tester service over HTTP with `DOCKER_TESTER_TOKEN`.

## Modules

| File | Purpose |
| --- | --- |
| `main.py` | App wiring, health checks, GitHub connect flow, `/auth/*`, `/github/*` |
| `deployment.py` | `DeploymentState` machine, in-memory `DeploymentStore`, resumable `DeploymentOrchestrator`, build-target selection |
| `deployment_store_sql.py` | `PostgresDeploymentStore` (same interface; transition + event row in one transaction) |
| `stores.py` | Sessions (login code → bearer token), remediation jobs, Fernet-encrypted app secrets (in-memory + SQL) |
| `db.py`, `db_models.py`, `migrations/` | SQLAlchemy models and Alembic migrations |
| `deployment_services.py` | Adapter the orchestrator calls: clone, scan, remediate, build, test, deploy, cleanup |
| `docker_tester_client.py` | Typed HTTP client for docker-tester |
| `deployment_routes.py`, `remediation_routes.py`, `sandbox_routes.py` | Owner-scoped deployment, remediation and observability (proxy) APIs |
| `session_auth.py`, `rate_limit.py` | Bearer-session auth, ownership checks, Redis rate limits |
| `live_container_inspector.py` | Reads the running app container (Docker stats/top/inspect) and probes its health through Traefik. Cached 2.5 s, 3 s Docker timeout. Powers the live data in `/deployments/{id}` and `/sandboxes/{id}/*` |
| `tasks.py`, `worker.py`, `pipeline_queue.py` | Celery tasks (`run_deployment_pipeline`, `reconcile_apps`) and enqueueing |

## API

All routes except health and the GitHub redirect flow need `Authorization: Bearer <session token>`.
Resources owned by another user return 404.

**Health:** `GET /healthz` (liveness), `GET /readyz` (checks database, Redis and docker-tester).

**Connect GitHub**

- `GET /github/install`: sets a CSRF `state` cookie and redirects to the app installation page.
- `GET /github/login`: OAuth sign-in for users who already installed the app.
- `GET /github/setup`, `GET /github/callback`: GitHub redirects here. With OAuth configured, the
  `code` is exchanged and the user must have access to `installation_id`. The handler redirects to
  the frontend with a single-use, 2-minute `login_code`.
- `POST /auth/session {login_code}` returns `{session_token, expires_at, ...}`. Then use
  `GET /auth/me` and `POST /auth/logout`.
- `GET /github/repositories`, `GET /github/token`, `POST /github/analyze {repository_id}`

**Deployments**

- `POST /deployments {repository_id}` → 202. Enqueues `run_deployment_pipeline`.
- `GET /deployments`, `GET /deployments/{id}`, `GET /deployments/{id}/events` (SSE)
- `POST /deployments/{id}/approve` and `/reject`: the remediation approval gate.
- `POST /deployments/{id}/open-pr`: only when `ENABLE_OPEN_PR=true`.
- `GET /deployments/{id}/secrets` (key names only) and `POST /deployments/{id}/secrets {values}`
- `POST /deployments/{id}/stop`, `/start` and `/redeploy`; `DELETE /deployments/{id}`
- `GET /deployments/{id}/logs?tail=&follow=`

**Remediation** (DB-backed, by deployment): `POST /remediate/{id}` (re-run while awaiting
approval), and `GET /remediate/{id}/status`, `/result` and `/changes`.

**Sandbox observability**: `GET /sandboxes/{deployment_id}`, plus `/metrics`, `/processes`, `/logs`,
`/timeline`, `/security` and `/events`. The id may be a deployment ID or `ctr-<container_id>`. Running
deployments are answered from the live container; otherwise the request is proxied to docker-tester.

**Platform observability** (intended for admins): `GET /observability/server` and
`GET /observability/components/{name}/processes`, proxied to docker-tester.

> **Auth status:** the durable-store read routes (`GET /deployments`, `/deployments/{id}`,
> `/stream`, `/status`) and `/observability/*` do not yet enforce a session or role. Ten tests in
> See [Testing & CI Guide](../../docs/guides/testing.md) and [Roadmap & Known Issues](../../docs/ROADMAP_AND_KNOWN_ISSUES.md) for test suites and open items.

**Deployment response additions:** `GET /deployments/{id}` returns `sandbox_id` (`ctr-...`),
`last_test_result` (`port`, `probe_status`, `probe_latency_ms`, `probe_target`, `bind_address`, logs),
`deployment_handle` (`container_id`, `container_name`, `port`, `url`) and `scan_report.raw_analysis`.
`POST /deployments/{id}/secrets` returns `{keys, missing, state}` and adds `url` when the app is running.

## Running

In compose (recommended): see the root README. On the host, for API work:

```bash
pip install -r apps/backend/requirements.txt
cd apps/backend
cp ../../.env.example .env        # then edit
alembic upgrade head              # Postgres; SQLite (default DATABASE_URL) is auto-created
uvicorn main:app --reload --port 8000
celery -A worker.celery_app worker --beat --loglevel=INFO   # or PIPELINE_EXECUTOR=inline
```

*(Or from within `apps/backend`: `uvicorn main:app --reload --port 8000`)*

### Local development with `run.sh`

`./run.sh` (repo root) starts Postgres and Redis, runs migrations, starts the API on :8000 with
`--reload --reload-dir apps/backend` (so `node_modules` is not watched), and starts the Next.js app on
:3000. It resolves the Postgres, Redis and docker-tester container IPs and exports
`DOCKER_TESTER_URL` and `DOCKER_TESTER_TOKEN`.

Required environment (see `config.py`): `SECRETS_ENCRYPTION_KEY` (a Fernet key, otherwise saving secrets
returns 503), `JWT_SECRET_KEY` (**change the built-in default**), `DOCKER_TESTER_URL`,
`DOCKER_TESTER_TOKEN`, `APPS_DOMAIN` / `NEXT_PUBLIC_APPS_DOMAIN` for public URLs.

Tests: `python -m pytest tests` (in-memory SQLite, mocked GitHub and docker-tester).
