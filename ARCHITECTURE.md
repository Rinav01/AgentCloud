# AgentCloud Current Architecture (Step 0 Baseline)

This document captures the baseline end-to-end architecture of AgentCloud as surveyed across `apps/backend`, `apps/web`, `services/repo-scanner`, and `services/docker-tester`.

## 1. Repository Layout & Runtime Stack

| Component | Path | Stack / Runtime | Responsibility |
| :--- | :--- | :--- | :--- |
| Frontend Control Center | `apps/web` | Next.js 16.4.6 (App Router), React 19, Tailwind v4, Vitest | Landing page, auth UI, repo wizard, deployment cockpit, diff studio, secrets UI |
| Core API & Orchestrator | `apps/backend` | FastAPI, SQLAlchemy 2 (async + sync), Alembic, Pydantic | Auth, GitHub App/OAuth, deployment state machine, secrets vault, SSE event stream |
| AST Scanner & AI Agent | `services/repo-scanner` | Python 3.13 AST/regex analyzers, Gemini/OpenAI/Anthropic/Groq/Ollama | Multi-stack repo analysis, readiness rules, sandboxed repair loop (`RunAgent`) |
| Docker Execution Plane | `services/docker-tester` | FastAPI, Docker SDK, Traefik dynamic provider | Isolated repo workspaces, image builds, sandboxed test runs, cgroup deployment containers |
| Data & Queue Plane | `docker-compose.yml` | PostgreSQL 16, Redis 7, Traefik | Persistence, rate limiting/locks, Celery optional worker, ingress routing |

## 2. Current End-to-End Flow

### 2.1 Signup / Login & Authentication
1. **Email/Password Auth** (`apps/backend/routers/auth_routes.py`, `apps/backend/core/security.py`):
   - `POST /api/auth/register` hashes passwords with bcrypt (`hash_password`) and stores `User` rows (`apps/backend/models/user.py`).
   - `POST /api/auth/login` verifies passwords and mints HS256 JWTs signed with `JWT_SECRET_KEY`.
   - Frontend `apps/web/lib/api/authApi.ts` stores the token in both `localStorage` (`agentcloud_session_token`) and a non-`HttpOnly` browser cookie for `apps/web/middleware.ts`.
2. **GitHub App Installation & Session Flow** (`apps/backend/main.py`, `apps/backend/stores.py`, `apps/backend/session_auth.py`):
   - `/github/install` -> GitHub App installation -> callback `/github/setup` mints a single-use 2-minute `login_code` backed by `SqlSessionStore` (`sessions` table).
   - Frontend exchanges `login_code` via `POST /auth/session` for an opaque bearer token.
   - `session_auth.py:get_current_session` checks `SqlSessionStore` first, falling back to `_resolve_jwt_session` (reads `GitHubConnection.installation_id`, defaulting to `0`).

### 2.2 Connect GitHub & Select Repository
1. `apps/web/app/projects/new/page.tsx` queries `GET /github/token` and `GET /github/repositories`.
2. Users can authorize the GitHub App, load demo repositories (`DEMO_REPOS` in `apps/web/lib/services/serviceSimStore.tsx`), or provide a public Git URL.
3. Users select repository topology (`Mono Repo` vs. `Multi / Dual Repo`), branch/subfolder config, framework preset, and approval gate policy, then submit `POST /deployments/orchestrate`.

### 2.3 Readiness Check & Secrets
1. `POST /deployments/orchestrate` creates records in two parallel stores (`PostgresDeploymentStore` / `deployments` table and `SqlDurableDeploymentStore` via `models/deployment.py`).
2. `_run_pipeline_background` (or Celery `tasks.run_deployment_pipeline`) invokes `DeploymentOrchestrator.run()` (`apps/backend/deployment.py`):
   - `CLONING` -> `docker-tester` `POST /workspaces` clones repo(s) without embedding tokens in remotes.
   - `SCANNING` -> `docker-tester` `POST /workspaces/{id}/analyze` executes `RepositoryAnalyzer.analyze` + `ReadinessEngine.evaluate` inside the sandbox container.
   - `CONFIGURATION_READY` checks for agent-fixable blockers (`agent_fixable_blocking_issues`).
3. If `missing_secret_keys(analysis, secrets.keys(id))` is non-empty, the pipeline transitions to `AWAITING_SECRETS`.
4. Secrets submitted via `POST /deployments/{id}/secrets` are validated (`ENV_KEY_RE`), encrypted with Fernet (`SqlSecretStore` in `apps/backend/stores.py`), persisted in `app_secrets`, and trigger `orchestrator.secrets_submitted(id)` to resume execution.

### 2.4 Build, Test, Deploy & Monitoring
1. From `CONFIGURATION_READY`, `DeploymentOrchestrator._build_test_deploy` calls:
   - `build` -> `docker-tester` `POST /workspaces/{id}/build` (auto-generating a Dockerfile if missing).
   - `test` -> `docker-tester` `POST /test` running the container on an isolated internal network with HTTP readiness probing.
   - `deploy` -> `docker-tester` `POST /deploy` spawning a hardened container (`10001:10001`, memory/CPU/PID caps, `cap_drop=["ALL"]`) exposed via `docker-tester`'s `/traefik/dynamic` endpoint.
2. Live telemetry is polled by `SandboxTesterView` (`GET /sandboxes/{id}/{metrics,processes,security,logs}`) and `deployment_routes.py` (`GET /deployments/{id}/stream` SSE + `GET /deployments/{id}` polling).

### 2.5 Autonomous Remediation Loop
1. `DeploymentOrchestrator._remediate` invokes `AgentCloudDeploymentServices.remediate` (`apps/backend/deployment_services.py`), which executes `RunAgent` / `RemediationAgent` (`services/repo-scanner/agent/`) inside the sandbox using 9 file/command/analyzer tools (`SandboxTools`).
2. When `require_manual_approval=True`, remediation pauses in `AWAITING_APPROVAL`; `POST /deployments/{id}/approve` resumes from `CONFIGURATION_READY` and re-runs `scan()`.
3. `remediation_routes.py` exposes `POST /remediate/{id}` and `GET /remediate/{id}/{status,result,changes}` for the `RemediationAgentView` / `GitDiffStudio` UI.

