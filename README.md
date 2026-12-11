# AgentCloud

AgentCloud is an autonomous cloud deployment platform that takes any GitHub repository (or demo repo), checks deployment readiness with a 7-item preflight checklist, collects only user-owned app secrets (encrypted at rest via AES-256-GCM and strictly masked in UI), builds & runs in isolated sandboxes, promotes to `LIVE` only after real HTTP 2xx health checks pass, and automatically diagnoses & repairs failures via an AI remediation loop.

## Quickstart (Local & YC Demo Mode)

### Prerequisites
- Python 3.11+ with `.venv` (`pip install -r apps/backend/requirements.txt`)
- Node.js 20+ & npm (`cd apps/web && npm install`)
- Docker + Docker Compose (for PostgreSQL & Redis; Demo Mode runs a real local Python FastAPI-compatible service runtime with HTTP 2xx `/healthz` checks)

### Environment Setup

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. In `ENVIRONMENT=development` (default), AgentCloud validates environment variables at startup using Pydantic (`apps/backend/env_validation.py`) and Zod (`apps/web/lib/env.ts`) and automatically generates CSPRNG platform secrets (`JWT_SECRET_KEY`, `SESSION_SECRET`, `SECRETS_ENCRYPTION_KEY`) into a gitignored `0600` file (`.agentcloud.runtime.secrets.json`).
3. In `ENVIRONMENT=production`, `JWT_SECRET_KEY`, `SESSION_SECRET`, `SECRETS_ENCRYPTION_KEY`, `DOCKER_TESTER_TOKEN`, `POSTGRES_PASSWORD`, and `REDIS_PASSWORD` must be explicitly configured or startup fails fast with actionable instructions. See [Production Security Hardening](docs/security/PRODUCTION_SECURITY_HARDENING.md) and the [Production Runbook](infrastructure/deployment/README.md).

See [`.env.example`](.env.example) for all variables and inline comments.

### Run Everything Locally

```bash
./run.sh
```
This starts PostgreSQL & Redis, runs Alembic migrations (`alembic upgrade head`), launches the FastAPI backend on `http://localhost:8000`, and starts the Next.js web app on `http://localhost:3000`.

Follow [`DEMO_SCRIPT.md`](DEMO_SCRIPT.md) for the reliable ~2 minute YC live demo walkthrough (`agentcloud/demo-fastapi` & `agentcloud/demo-broken`).

### Verification Suites

```bash
# Full CI unit suite (Backend + Repo-scanner + Docker-tester)
bash scripts/run_all_tests.sh --unit

# Targeted security regression suites (P0, P1, cross-user isolation)
.venv/bin/pytest apps/backend/tests/security/ apps/backend/tests/test_cross_user_isolation.py -v

# Frontend typecheck, unit tests & production build
cd apps/web
npx tsc --noEmit
npm test -- --run
npm run build
```

## Architecture Overview

```mermaid
graph TD
    A[AgentCloud Backend API] -->|Manages| B(Docker Sandbox Manager)
    B -->|Provisions| C[Isolated Docker Sandbox]
    C -->|1. Clones Repo| D[Target Repository]
    C -->|2. Runs Analyzer| E[Deep Inspection Engine]
    E -->|Outputs Issues| A
    A -->|Triggers Remediation| F[AI Remediation Agent]
    F -->|Executes Sandbox Tools| C
    F -->|Generates Fixes| D
```

## System Components

| Component | Path | Description |
| ----------- | ------ | ------------- |
| **Backend API** | `apps/backend/` | FastAPI backend orchestrating sandboxes, GitHub apps, repository analysis, database/auth, and AI remediation pipelines. |
| **Web App (Next.js)** | `apps/web/` | Modern Next.js 15 dashboard for managing projects, repositories, deployment pipelines, and settings. |
| **Streamlit Dashboard** | `apps/frontend/` | Interactive Streamlit analytics UI for live sandbox telemetry, metrics, log streaming, and manual test execution. |
| **Database & Migrations** | `alembic/`, `apps/backend/models/`, `apps/backend/db/` | PostgreSQL async SQLAlchemy engine and Alembic migrations tracking users, projects, repositories, and GitHub connections. |
| **Docker Tester** | `services/docker-tester/` | Ephemeral sandbox runtime manager enforcing resource limits, security policies, and lifecycle state machines (`SandboxManager`). |
| **Repo Scanner Analyzer** | `services/repo-scanner/analyzer/` | Deep inspection engine analyzing tech stacks, databases, frameworks, environment files, and deployment readiness. |
| **Repo Scanner Agent** | `services/repo-scanner/agent/` | AI remediation agent (Gemini / Groq LLM integration) executing sandbox tools to automatically repair deployment issues. |
| **Sandbox Container** | `Dockerfile.sandbox` | Isolated container image bundling the analyzer engine and toolchain to clone and remediate code in isolation. |

## Documentation Hub

Explore the guides, architecture specifications, API references, and subsystem READMEs across the repository:

### 🏛️ Architecture & System Design

- [Architecture Overview](docs/architecture/overview.md) — Multi-service architecture, isolation design, and data flow.
- [System Architecture Diagram](docs/architecture/diagram.md) — End-to-end Mermaid diagram of the 4-phase execution lifecycle.
- [Project Implementation Status](docs/IMPLEMENTATION_STATUS.md) — Comprehensive status of all components and roadmap features.
- [Leftover Work & Roadmap](docs/LEFTOVER_WORK.md) — Pending work, security gaps, and priorities.
- [Project Assessment](docs/PROJECT_ASSESSMENT.md) — Technical and non-technical completeness review (2026-11-11).
- [Remediation Architecture & Plan](PHASE2_REMEDIATION_PLAN.md) — Remediation agent technical spec, tool definitions, and design.
- [Production Security Hardening](docs/security/PRODUCTION_SECURITY_HARDENING.md) — Completed P0–P3 security controls, regression suites, and pre-launch checklist.
- [Production Deployment Runbook](infrastructure/deployment/README.md) — Single-VM Docker Compose + Traefik TLS deployment guide.

### 🔌 API & Integration Reference

- [API Reference Guide](docs/api/README.md) — Complete endpoint reference for Authentication, Users, Projects, Repositories, Sandboxes, and AI Remediation.
- [GitHub Integration & Team Rules](docs/github_rules.md) — Daily git workflow, branching guidelines, commit rules, and PR standards.

### 🚀 Core Platform Features

- [Deployment Orchestration & Integration Guide](docs/features/orchestration.md) — Member 4 background workflow engine connecting analyzer, sandbox, agent remediation, Docker tester, pre-deployment gates, and SSE streaming.
- [Backend Pipeline & Remediation](docs/features/backend_pipeline.md) — Multi-stage analysis and AI remediation pipeline guide with testing commands.
- [Observability & Monitoring](docs/features/observability.md) — Per-project metrics, live health probes, platform telemetry, and the admin/project split.
- [Sandbox Environment Guide](docs/features/sandbox.md) — Guide to building and executing isolated Docker sandboxes.
- [Sandbox Dependency Provisioning Strategy](docs/sandbox_dependencies_strategy.md) — Architectural decision record on dynamic loading vs pre-baked containers.
- [Automated Testing Guide](docs/features/testing.md) — Discovering and running the test suite via the centralized runner script.
- [Product Verification Plan](docs/PRODUCT_VERIFICATION_PLAN.md) — Comprehensive quality assurance criteria, OCC verification, and subsystem test matrices.

### 📦 Subsystem Documentation

- [Backend Service (`apps/backend`)](apps/backend/README.md) — FastAPI control plane, database schema, Alembic migrations, and route handlers.
- [Web Application (`apps/web`)](apps/web/README.md) — Next.js 15 web app, project dashboard, creation wizard, and settings.
- [Frontend Analytics Console (`apps/frontend`)](apps/frontend/README.md) — Streamlit telemetry cockpit, auto-service starter, and live log viewer.
- [Services Engine (`services`)](services/README.md) — Core backend engines overview.
- [Docker Tester Engine (`services/docker-tester`)](services/docker-tester/README.md) — Sandbox lifecycle state machine, resource bounds, and cleanup manager.
- [Repository Scanner (`services/repo-scanner`)](services/repo-scanner/README.md) — Deep inspection engine and AI remediation agent modules.

---

## GitHub Rules & Push Workflow

To maintain code quality and prevent merge conflicts across the team, all contributors must strictly adhere to the following Git workflow.

> [!IMPORTANT]
>
> - **Never commit or push directly to `main`.**
> - **Always work on your dedicated personal or feature branch.**
> - **Never merge your branch into `main` directly.** Pull Requests are reviewed and merged exclusively by repository maintainers (**Rinav / Rohan**).

### Workflow Overview

```mermaid
graph LR
    A[main] -->|git switch -c your-branch| B[Feature Branch]
    B -->|git add & commit| C[Local Commits]
    C -->|git push -u origin your-branch| D[Remote Branch]
    D -->|Open PR on GitHub| E[Pull Request]
    E -->|Reviewed & Approved| F[Merged into main]
```

### Daily Git Checklist & Commands

#### 1. Start-of-Day: Sync with `main`

Always pull the latest changes before starting work:

```bash
# Switch to main and get latest updates
git switch main
git pull origin main

# Switch to your existing feature branch (or create a new one)
git switch <your-branch-name>
# (To create a new branch: git switch -c <your-branch-name>)

# Sync the latest main into your feature branch
git merge origin/main
```

#### 2. Check Working State

Confirm your current branch and active edits:

```bash
git status
git branch
```

#### 3. Stage and Commit Changes

Make concise, meaningful commit messages:

```bash
cd /workspace
git clone https://github.com/<owner>/<repo>.git
```

### Step C: Run the Analyzer

Run the analyzer against the cloned repository:

```bash
python -m analyzer.repository_analyzer /workspace/<repo-name>
```

To export the analysis output to a JSON file:

```bash
python -m analyzer.repository_analyzer /workspace/<repo-name> > /workspace/analysis.json
cat /workspace/analysis.json
```

---

## 4. Programmatic Execution via `SandboxManager`

You can execute commands inside an active sandbox container directly from Python code:

```python
from sandbox import SandboxManager
from sandbox.config import SandboxConfig

config = SandboxConfig(base_image="agentcloud-analyzer-sandbox")
manager = SandboxManager(default_config=config)

sandbox_id = manager.create_sandbox()

try:
    # Clone repository
    manager.execute_in_sandbox(
        sandbox_id,
        command=["git", "clone", "https://github.com/a34656/Sentinel.git", "/workspace/Sentinel"]
    )

    # Run analysis
    result = manager.execute_in_sandbox(
        sandbox_id,
        command=["python", "-m", "analyzer.repository_analyzer", "/workspace/Sentinel"]
    )
    print(result.stdout)

    manager.destroy_sandbox(sandbox_id)
```

---

# Recent Architecture Updates (Phases 1-3)

We have significantly upgraded the backend architecture to support automated AI remediation.

### Phase 1: Isolated Sandbox Cloning

Repository cloning now occurs **entirely inside the sandbox container** to ensure host security.

- Implemented in `apps/backend/sandbox_cloner.py`
- Uses `agentcloud-analyzer-sandbox:latest` to run `git clone`.

### Phase 2: Deployment Readiness Analyzer

The analyzer has been upgraded to a **Deep Inspection Engine** that detects:

- Application frameworks and entry points
- Infrastructure definitions (Dockerfiles, compose, nginx)
- Database configurations
- Missing environment variables and secrets
- Outputs deterministic `DeploymentReadinessAnalysis` payloads.

### Phase 3: Sandboxed AI Remediation Agent

Added a new AI Agent (`services/repo-scanner/agent/remediation_agent.py`) powered by Google Gemini.

- Receives issues from Phase 2 (e.g., "Missing Dockerfile").
- Uses highly restricted `SandboxTools` to execute commands inside the sandbox (e.g. `write_file`, `git_diff`).
- Runs as a background background task in FastAPI (`apps/backend/remediation_routes.py`).

## How to Test the Full Backend Pipeline

1. **Start the API Server**:

   ```powershell
   cd C:\Users\KIIT0001\AgentCloud\apps\backend
   uvicorn main:app --reload --port 8000
   ```

2. **Trigger the Remediation Pipeline** (Simulated issue):

   ```powershell
   Invoke-RestMethod -Uri "http://localhost:8000/remediate/analyzer-test" -Method Post -ContentType "application/json" -Body '{
       "sandbox_id": "analyzer-test",
       "issues": [{"id": "DOCKERFILE_MISSING", "severity": "error", "deployment_blocking": true, "component": "backend", "message": "Missing Dockerfile", "resolution": {"type": "auto_generate", "agent_allowed": true, "target_path": "Dockerfile"}}],
       "analysis": {"repository_name": "ui-navigator", "repository_type": "single_project", "application_type": "frontend", "confidence": 0.95, "components": [], "primary_component": "frontend", "environment": {"has_env_file": false, "has_env_example": false, "required_variables": [], "missing_secrets": []}, "readiness": {"deployment_ready": false, "status": "blocked", "blocking_count": 1, "warning_count": 0, "issues": []}}
   }'
   ```

3. **Check the Status**:

   ```powershell
   Invoke-RestMethod -Uri "http://localhost:8000/remediate/analyzer-test/status" -Method Get
   ```

4. **View the Result and Tool Actions**:

   ```powershell
   Invoke-RestMethod -Uri "http://localhost:8000/remediate/analyzer-test/result" -Method Get
   ```

5. **View the Detailed Git Diff (Phase 4 UI)**:

   ```powershell
   Invoke-RestMethod -Uri "http://localhost:8000/remediate/analyzer-test/changes" -Method Get
   ```

---

## Inspecting the Sandbox Environment (Interactive)

You can manually enter the running sandbox container to inspect the filesystem, run git commands, or verify the agent's work.

```powershell
# Shell into the running container (replace with your container ID)
docker exec -it d087bf25e3fb407206dcc8d3efde4abbd7dc9a2a53a5b1ca88eff662587f8230 /bin/sh

# Once inside the container, you can navigate and inspect repositories:
git clone https://github.com/a34656/ui-navigator.git
rm -rf repository && mv ui-navigator repository
cd repository
git status
cat Dockerfile
```

---

## Running the Automated Test Suite

We have a centralized bash script that automatically discovers and runs all 20 test files across the 5 test suites in the monorepo. It automatically resolves the correct Python environment.

**Usage (from Git Bash or WSL):**

```bash
# Run all test suites
bash scripts/run_all_tests.sh

# Skip integration tests (faster)
bash scripts/run_all_tests.sh --unit

# Enable verbose pytest output
bash scripts/run_all_tests.sh --verbose

# Stop immediately on the first test failure
bash scripts/run_all_tests.sh --failfast
```

---

## FAQ: Updating the Sandbox Image

**Q: Will the changes I make in the repo analyzer (`services/repo-scanner/analyzer`) or the agent (`services/repo-scanner/agent`) automatically be included in the sandbox?**

**A: Yes, but you must rebuild the Docker image!**
Whenever you modify python files in `services/repo-scanner`, those changes are copied into the sandbox image *during the Docker build process*.

Run this from the project root to bake your new code into the image:

```powershell
cd C:\Users\KIIT0001\AgentCloud
docker build -f Dockerfile.sandbox -t agentcloud-analyzer-sandbox .
```

---

## Subdomain App Routing & Ingress

Every deployed application is served byte-for-byte unmodified at its own single-level subdomain (`https://<slug>.<APPS_DOMAIN>`), completely isolated from the control plane and other tenants:

```mermaid
flowchart LR
    B[Browser] -->|https://agentcloud.kiitroboticsociety.in| CF1[Cloudflare Tunnel]
    CF1 -->|http://localhost:8080| CP[Control Plane / Traefik :8080]
    CP -->|/apps/slug/* 301| B

    B -->|https://slug.kiitroboticsociety.in| CF2[Cloudflare Tunnel *.APPS_DOMAIN]
    CF2 -->|http://127.0.0.1:8081| AR[Dedicated App Router :8081]
    AR -->|agentcloud-tenant-id| C[App Container :port]
```

### Configuration Values
- `APPS_DOMAIN`: Base domain for deployed apps (e.g. `kiitroboticsociety.in`, or `localhost` for local dev).
- `APPS_ROUTER_BIND`: Bind address for the dedicated app router (`127.0.0.1:8081`).
- `CONTROL_PLANE_HOST`: Control-plane hostname (`agentcloud.kiitroboticsociety.in`).
- `RESERVED_SLUGS`: Comma-separated list of non-assignable slugs (defaults to `www,agentcloud,api,admin,mail,smtp,ftp,dashboard,status,docs,app,apps,static,assets,cdn,login,auth,console`; extend via `RESERVED_SLUGS` in `.env` for any hostname with an existing DNS record).

### Cloudflare Zone Checklist (Must Stay OFF)
To prevent Cloudflare from mutating user app HTML or breaking React/Next.js hydration:
- **Rocket Loader**: OFF
- **Auto Minify (HTML/JS/CSS)**: OFF
- **Email Address Obfuscation**: OFF
- **Cloudflare Web Analytics auto-injection**: OFF

### GitHub App Requirement
In your GitHub App settings, **enable "Request user authorization (OAuth) during installation"** and set `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` in `.env`. AgentCloud rejects installation callbacks that lack an OAuth `code` or cannot be verified via `GET /user/installations`.

### Production Domain Separation & Public Suffix List (PSL)
For real multi-tenant customer deployments, **do not** share the same registrable domain between the control plane and user apps:
1. Point `CONTROL_PLANE_HOST` to your platform domain (e.g. `app.agentcloud.io`).
2. Set `APPS_DOMAIN` to a separate registered domain (e.g. `agentcloudapps.dev`) — no code changes required, just update `.env` and restart.
3. Submit the user-app domain to the **Public Suffix List (PSL)** so browsers treat each `<slug>.agentcloudapps.dev` as its own site, preventing cross-subdomain cookie/storage/origin leakage.

### Database Persistence & Backups (`pgdata`)
- Postgres uses the persistent Docker named volume `pgdata` (`docker-compose.yml`). **Never** run `docker compose down -v` in production, as `-v` removes named volumes.
- Local `.env` configures `POSTGRES_HOST=localhost`, `POSTGRES_PORT=5432`, `POSTGRES_DB=agentcloud` (assembled by `apps/backend/config.py` into `DATABASE_URL` pointing to `agentcloud-postgres-1`).
- Take a backup before running Alembic migrations:
  ```bash
  docker exec agentcloud-postgres-1 pg_dump -U agentcloud -d agentcloud > backup_$(date +%Y%m%d_%H%M%S).sql
  ```
