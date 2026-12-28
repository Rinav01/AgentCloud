# AgentCloud Audit

Audited 2026-12-27 on branch `Rinav` at `618761e`.

**Assumed stage** (the brief left it blank): before public launch, with a production instance already running and little traffic. If real users are already on it, do Phase 1 immediately.

**Method and limits**

- This is a static read of the code and config. The test suites, the app and the production host were not run or inspected.
- `npm audit` was run for `apps/web`. No Python dependency audit was run.
- `make repomix-tree` fails on the local Node 18, so the tree was built with `repomix@1.4.2`. That tree omits some tracked files (for example `.github/workflows/ci.yml`), which were found with `git ls-files`.

**Production path.** `.github/workflows/ci.yml` says production deploys itself through `scripts/deploy-production.sh` and systemd, using `docker-compose.yml` for the supporting containers. `docker-compose.prod.yml` is used by staging and the optional SSH deploy. Several findings depend on this difference.

## 0. Most urgent findings

1. **Password reset does not work.** `apps/backend/routers/auth_routes.py` (`forgot_password`) creates a token, deletes it and sends nothing. `apps/web/app/forgot-password/page.tsx` still tells the user a link was sent.
2. **No scheduled backup on the production path.** The only automatic dumps are taken before a deploy and stay on the same host. The `postgres-backup` service is in `docker-compose.prod.yml` behind an opt-in profile.
3. **Deployment memory is broken, and fixing it naively would leak data between users.** `deployment.py:922` and the recall call in `deployment_services.py` read `deployment.repo_url`, which `Deployment` does not have. The resulting error is swallowed, so real pipelines neither save nor recall memory. They also pass `user_id=getattr(..., "user_id", None)`, which is always `None`. Fixing only `repo_url` would put every user's error history into one shared bank.
4. **The shared memory bank is open to any signed-in user.** `apps/backend/memory_routes.py` lists the workspace bank through `/memory/items` with no user filter. `/memory/demo/run` and `/memory/demo/reset` have no role check or rate limit. Signup is open.
5. **Runtime alerting never runs.** `apps/backend/tasks.py:209` calls `_deployment_lock(..., ttl_seconds=55)`, but the parameter is `timeout`, so the Celery task raises `TypeError`. The systemd production path runs no Celery beat, so the sweep is not scheduled there at all.
6. **The dev compose frontend cannot build.** `docker-compose.yml` points to `infrastructure/docker/frontend.Dockerfile`, which was deleted. This affects `make up`. CI only runs `config -q`, so it does not notice.

## 1. Audit table

Priority: P0 do now, P1 next sprint, P2 later, P3 wait for scale.

### Secure

| Item | Status | Priority | Reason |
|---|---|---|---|
| Argon2id password hashing | Missing | P0 | `core/security.py` uses bcrypt. It is not unsafe, but switching is cheapest before launch. Passwords have no maximum length, and `bcrypt>=4.0.0` allows 5.x, which rejects input over 72 bytes (likely a 500 error). |
| API keys on server | Implemented: `apps/backend/config.py` | P2 | Only URLs and domains use `NEXT_PUBLIC_*`. Login also returns the session token in JSON, which weakens the HttpOnly cookie. |
| RBAC | Partial: `apps/backend/session_auth.py`, `access_control.py` | P0 | Admin and owner checks exist. Gap: the memory routes (finding 4). |
| SQL injection | Implemented: SQLAlchemy throughout | P2 | The one f-string query (`routers/project_routes.py:263`) uses fixed table names and bound values. |
| Rate limiting | Partial: `apps/backend/rate_limit.py` | P0 | Covers auth, deployments, remediation and connection tests. Memory demo routes are uncovered. Per-IP limits may be shared by all users in production (see Phase 1). |
| Secure cookies | Implemented: `apps/backend/session_auth.py`, `main.py` | P2 | HttpOnly, Secure and `__Host-` in production, SameSite=Lax, CSRF check. |
| 2FA | Missing | P0 for admins, P2 for users | No TOTP. An admin account controls every tenant. GitHub sign-in users rely on GitHub's 2FA. |
| Row Level Security | N/A: the browser never reaches the database; one backend role, access enforced in `access_control.py` | P3 | RLS would add defence in depth but needs per-request database identity. |
| Webhook signatures | Implemented: `apps/backend/routers/webhook_routes.py` | P2 | HMAC-SHA256 with constant-time comparison. Fails closed without a secret. |
| Dependency updates | Partial: `apps/web/package.json`, `apps/backend/requirements.txt` | P0 | No Dependabot or Renovate. `npm audit` shows 2 moderate issues. `bcrypt`, `openai`, `hindsight-client` and others are unpinned. |

### Fast

| Item | Status | Priority | Reason |
|---|---|---|---|
| Redis caching | Missing | P3 | Redis handles queueing, limits, locks and revocation, not response caching. No measured need. |
| Debounced search | N/A: searches filter data already in the browser | P3 | No request per keystroke was found in the search inputs located. |
| Lazy-loaded images | N/A: no `<img>` or `next/image` in `app/` or `components/` | P3 | The UI uses SVG and icons. |
| WebP images | N/A: no raster images are rendered | P3 | `public/team/*.png` (about 1.5 MB) appears unused. |
| Pagination | Partial: `routers/admin_routes.py`, `routers/user_routes.py` | P1 | Logs, alerts, audit and notifications have limits. Projects, deployments and admin users/overview do not. |
| N+1 queries | Partial: `deployment_routes.py` (`list_deployments`), `deployment_store_sql.py` | P1 | Ownership is checked with extra queries per item, and each durable item triggers a container inspection. `list_for_owner` loads every row and filters in Python. |
| Brotli | Partial: `infrastructure/traefik/platform.yml` | P1 | No compression middleware. Next.js gzips by default. Cloudflare may already serve Brotli in production (not checked). |

### Looks good (UX)

| Item | Status | Priority | Reason |
|---|---|---|---|
| Dark mode | Implemented (dark only): `apps/web/app/layout.tsx` | P3 | No light theme or toggle. |
| Toasts | Implemented: `components/ui/ToastProvider.tsx` | P3 | In use. |
| Form errors | Partial: `components/ui/Input.tsx`, `lib/api/client.ts` | P1 | Good error rendering. Signup requires 8 characters in the browser, but the API accepts 6 (`schemas/auth.py`). |
| Undo | Missing | P2 | Destructive actions use confirmation (`ConfirmDialog`, `HoldToConfirmButton`), which is enough for now. |
| Skeletons | Implemented: `components/skeletons/` | P3 | Also route `loading.tsx` files. |
| Optimistic UI | Partial: `lib/hooks/useDeploymentQueries.ts` | P1 | Only preferences update optimistically. |
| Layout shift (CLS) | Partial: `app/layout.tsx`, `components/skeletons/` | P1 | `next/font` and skeletons help. CLS has not been measured. |
| Responsive | Implemented: `apps/web/e2e/responsive-ux.spec.ts` | P1 | The Playwright spec exists but CI does not run it. |
| Empty states | Implemented: `components/ui/EmptyState.tsx` | P3 | In use. |
| Page transitions | Implemented: `components/ui/pagetrans.tsx` | P3 | Respects reduced motion. |

### Reliable

| Item | Status | Priority | Reason |
|---|---|---|---|
| Automated backups | Partial: `scripts/backup_postgres.sh`, `scripts/deploy-production.sh` | P0 | Finding 2. No off-host copy or restore drill. |
| Error tracking | Missing | P2 | No Sentry or similar. Frontend errors only reach the browser console. |
| Feature flags | Partial: `apps/backend/config.py` | P3 | Environment booleans are enough at this stage. |
| Health checks | Implemented: `main.py` (`/healthz`, `/readyz`), compose files | P3 | Readiness covers the database, Redis and docker-tester. |
| Staging site | Partial: `.github/workflows/staging.yml` | P2 | Disabled unless `STAGING_DEPLOY_ENABLED=true`. The repo cannot show whether it is set. It also tests a different stack from production. |
| Structured logging | Implemented: `apps/backend/logging_config.py` | P3 | JSON with request IDs and redaction. |
| OpenTelemetry | Missing | P3 | Few services. Request IDs are enough for now. |
| API timeouts | Partial: `lib/api/client.ts`, `github_auth.py`, `services/repo-scanner/agent/llm_providers.py` | P2 | Outbound calls checked have timeouts. No Postgres `statement_timeout` is set in `db/database.py` or `db/session.py`. |
| Integration tests | Implemented: `.github/workflows/ci.yml` | P2 | Docker, migration and unit jobs. Playwright is not run. |
| Automated rollbacks | Implemented: `scripts/deploy-production.sh` | P2 | Rolls back code, not database migrations. |
| p95 latency | Missing | P2 | `observability_metrics.py` exports only sum and count, so p95 cannot be computed. |

### Scalable

| Item | Status | Priority | Reason |
|---|---|---|---|
| Horizontal scaling | Missing | P3 | Single host. Events and some session state are held in process memory. |
| Job queue | Partial: `apps/backend/worker.py`, `tasks.py`, `pipeline_queue.py` | P2 | Celery exists, but `scripts/run-backend.sh` forces in-process threads in production. Each backend restart interrupts running pipelines. |
| Stateless servers | Partial: `session_lifecycle.py`, `deployment_events.py` | P3 | Sessions and deployments are in Postgres; the event broker and some state are local. |
| Load balancing | Missing | P3 | One instance of each service. |
| Circuit breakers | Missing | P3 | Timeouts and graceful degradation are sufficient now. |
| Idempotency keys | Partial: `routers/webhook_routes.py`, `tasks.py` | P2 | No `X-GitHub-Delivery` de-duplication, so a redelivery can deploy twice. No key on `POST /deployments`. |

## 2. Phased plan

Only `Missing` and `Partial` items, plus the bugs from section 0. **QW** marks a quick win (under 30 minutes).

### Phase 1: launch blockers (secure and backups), P0

1. **Lock down memory (QW).** In `apps/backend/memory_routes.py`, add `require_admin` to `/items`, `/metrics`, `/demo/run` and `/demo/reset`. Check that `components/remediation/MemoryPanel.tsx` handles the 403.
2. **Scope memory per user before repairing it.** Pass the owner key as `user_id` and use `deployment.repository["full_name"]` in place of `repo_url`, in `deployment.py` and `deployment_services.py`. Filter `/memory/items` by the caller. Add a two-user isolation test.
3. **Scheduled backups.** Add a systemd service and timer in `infrastructure/systemd/` that dumps Postgres daily. Copy dumps off the host. Store `SECRETS_ENCRYPTION_KEY` separately and safely: without it, a restored database cannot decrypt user secrets. Restore one dump into a scratch database to prove it works.
4. **Password reset.** Send the token by email in `routers/auth_routes.py`, reusing the SMTP code in `services/alerting.py`, and set `SMTP_*` in `.env.prod`. Until then, say on `app/forgot-password/page.tsx` that reset is unavailable **(QW)**.
5. **Argon2id.** Use `argon2-cffi` in `core/security.py`, keep verifying bcrypt hashes and rehash them at login. Add `max_length` and `min_length=8` in `schemas/auth.py` **(QW)**.
6. **Protect admin accounts.** Put `/admin` and `/api/admin` behind Cloudflare Access with 2FA. This is a dashboard change, about 30 minutes. TOTP can wait.
7. **Check the client IP in production.** From reading the config, Traefik in `docker-compose.yml` may replace `X-Forwarded-For` with a private address, leaving all users in one auth limit of 15 per minute. Log the result of `extract_client_ip` from two networks. If they match, configure Traefik `forwardedHeaders.trustedIPs` or read `CF-Connecting-IP` from the trusted proxy only.
8. **Check port 8000.** `scripts/run-backend.sh` binds `0.0.0.0`. Confirm the firewall blocks it, or bind to `127.0.0.1` if no container needs to reach it **(QW)**.
9. **Dependencies (QW).** Add `.github/dependabot.yml` for npm, pip, Docker and Actions. Run `npm audit fix`. Pin the unpinned packages in `apps/backend/requirements.txt`.

### Phase 2: early polish (speed and UX), P1

1. **Deployment list.** In `deployment_store_sql.py`, filter by owner in SQL. In `deployment_routes.py`, look up linked installations once per request and inspect containers concurrently or from cached state.
2. **Project list.** `routers/project_routes.py` waits up to 3 seconds for runtime reconciliation on every request. Move that to the periodic loop **(QW)**.
3. **Pagination.** Add `limit` and `offset` to the project, deployment and admin list routes, then update `apps/web/lib/api/`.
4. **Compression (QW).** Check production with `curl -sI -H 'Accept-Encoding: br'`. For the prod compose stack, add a `compress` middleware in `infrastructure/traefik/platform.yml` and exclude event streams.
5. **Password rules (QW).** Match `app/signup/page.tsx`, `app/reset-password/page.tsx` and `schemas/auth.py`.
6. **Optimistic updates.** Add them for start, stop and notification read in `lib/hooks/useDeploymentQueries.ts`.
7. **Measure CLS.** Run Lighthouse on `/`, `/projects` and the project page, then fix what it reports.
8. **Cleanup (QW).** Delete `apps/web/public/team/*.png` after confirming nothing links to them.
9. **Undo (P2).** Leave confirmations in place. Consider soft delete for projects later.

### Phase 3: stability, mostly P2

1. Fix the alert lock argument in `tasks.py:209` and schedule the sweep on the systemd path **(QW for the argument)**. Treat this as P1 if you depend on alerts.
2. Point `docker-compose.yml` at `apps/web/Dockerfile` and adjust its port (3000), or remove the service **(QW)**. Add an image build to CI that covers it.
3. Add error tracking to the backend, worker and frontend, with secret scrubbing.
4. Export a latency histogram from `observability_metrics.py` and alert on p95.
5. Set a Postgres `statement_timeout`.
6. Enable staging, or make it mirror the systemd path.
7. Run the Playwright specs in CI.
8. Keep migrations backward-compatible, because rollback does not undo them.
9. Feature flags and OpenTelemetry: P3, no work now.

### Phase 4: after traction

1. De-duplicate webhooks by `X-GitHub-Delivery` (small, and worth doing earlier if push auto-deploy is on).
2. Run pipelines on the Celery worker in production so restarts do not interrupt them. Set Redis to `noeviction` for the queue: `docker-compose.prod.yml` uses `allkeys-lru`, which can drop queued jobs.
3. Move events and session lifecycle state into Redis.
4. Only then add replicas and load balancing.
5. Add circuit breakers around GitHub, the LLM providers and Hindsight if outages cascade.

## 3. What to skip right now

1. **Horizontal scaling and load balancing** (or Kubernetes). One host is enough, and builds depend on its Docker daemon.
2. **Redis response caching.** Fix the query patterns first.
3. **OpenTelemetry tracing.** Request IDs, JSON logs and error tracking cover current needs.
4. **Row Level Security.** Fix the application-level gaps above instead.
5. **A feature flag service.** Environment variables are enough.
