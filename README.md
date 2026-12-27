# AgentCloud

**Autonomous cloud deployment platform — from any GitHub repository to a live, health-verified, self-healing deployment.**

AgentCloud analyzes repositories against a 7-item deployment readiness checklist, collects user-owned secrets in an AES-256-GCM (AAD-bound) vault, builds and runs applications in isolated non-root Docker sandboxes, promotes to `LIVE` only after real HTTP 2xx health checks pass, and automatically diagnoses and repairs failures with a policy-governed AI remediation loop.

## Table of Contents

- [Architecture at a Glance](#architecture-at-a-glance)
- [Quickstart](#quickstart)
- [System Components](#system-components)
- [Verification & CI Suites](#verification--ci-suites)
- [Documentation Hub](#documentation-hub)
- [Related Resources](#related-resources)

---

## Architecture at a Glance

```mermaid
flowchart LR
    User["Developer Browser"] --> Web["Next.js Web App<br/>(apps/web :3000)"]
    Web --> API["FastAPI Control Plane<br/>(apps/backend :8000)"]
    API --> DB[("PostgreSQL<br/>State, Secrets, Audit")]
    API --> Redis[("Redis<br/>Queue, Rate Limits, Revocation")]
    API --> Worker["Celery Worker<br/>(Async Pipelines)"]
    API --> Tester["Docker Tester<br/>(docker-tester :9999)<br/>ONLY Docker Socket Holder"]
    Worker --> Tester
    Tester --> Sandbox["Isolated Sandbox<br/>(Analyzer + AI Agent)"]
    Tester --> TenantApp["User App Container<br/>(Non-Root, Tenant Bridge)"]
    Router["App Router<br/>(*.APPS_DOMAIN)"] --> TenantApp
```

> See [docs/architecture/overview.md](docs/architecture/overview.md) for full network isolation boundaries, routing invariants, and ADRs.

---

## Quickstart

### Prerequisites

| Requirement | Version / Notes |
| :--- | :--- |
| **Python** | 3.11+ with `.venv` (`pip install -r apps/backend/requirements.txt`) |
| **Node.js & npm** | Node 20+ (`cd apps/web && npm ci`) |
| **Docker & Compose** | Docker Engine + Compose v2 (for Postgres, Redis, and sandboxes) |

### 1. Configure Environment

```bash
make env                            # creates .env (shared), .env.dev and .env.prod from the templates
# scripts/dev.sh up uses .env + .env.dev; production (run-backend.sh, make prod-*) uses .env + .env.prod
```

- **Development (`ENVIRONMENT=development`, default):** Startup validates configuration with Pydantic (`apps/backend/env_validation.py`) and Zod (`apps/web/lib/env.ts`), auto-generating CSPRNG secrets (`JWT_SECRET_KEY`, `SESSION_SECRET`, `SECRETS_ENCRYPTION_KEY`) into a gitignored `0600` file (`.agentcloud.runtime.secrets.json`).
- **Production (`ENVIRONMENT=production`):** Startup fails fast unless `JWT_SECRET_KEY`, `SESSION_SECRET`, `SECRETS_ENCRYPTION_KEY`, `DOCKER_TESTER_TOKEN`, `POSTGRES_PASSWORD`, and `REDIS_PASSWORD` are explicitly configured. See [Production Deployment Runbook](infrastructure/deployment/README.md).

### 2. Run Locally

```bash
./run.sh
```

This runs `scripts/dev.sh up`. It starts an isolated dev stack (project `agentcloud-dev`) with its own PostgreSQL, Redis, docker-tester and app router, migrates the dev database, and runs the FastAPI backend on `127.0.0.1:8100` and the Next.js dashboard on `http://localhost:3100`. It never touches a production stack on the same host. See [Local Development](docs/guides/local-development.md).

To walk through the 2.5-minute deterministic demo (`agentcloud/demo-fastapi` and `agentcloud/demo-broken`), follow [docs/guides/demo-script.md](docs/guides/demo-script.md).

---

## System Components

| Component | Path | Port (Dev) | Responsibility |
| :--- | :--- | :--- | :--- |
| **Web Dashboard** | [`apps/web/`](apps/web/README.md) | `3000` | Next.js 16 control-plane UI: deployment wizard, live SSE logs, secrets vault, AI diff review, and Admin Security Audit viewer. |
| **Backend API** | [`apps/backend/`](apps/backend/README.md) | `8000` | FastAPI control plane: auth/RBAC, GitHub App OAuth, durable deployment orchestration, encrypted secrets, and hash-chained audit logging. |
| **Docker Tester** | [`services/docker-tester/`](services/docker-tester/README.md) | `9999` | Sole Docker socket boundary: ephemeral sandboxes, hardened `docker build`, blue/green app deploys, automated rollbacks, and tenant bridge firewalls. |
| **Repo Scanner & AI Agent** | [`services/repo-scanner/`](services/repo-scanner/README.md) | *(library / sandbox)* | Multi-stack readiness analyzer and Gemini-powered remediation agent governed by `PolicyEngine`. |
| **Guardrails** | `guardrails/` | *(shared package)* | Fail-closed deterministic `PolicyEngine` (tool/path/command allowlists) and `SecretRedactor` bundled into production images. |
| **Sandbox Image** | `Dockerfile.sandbox` | — | Non-root container image (`agentcloud-analyzer-sandbox:latest`) bundling the analyzer and safe toolchain. |
| **Legacy Streamlit UI** | [`apps/frontend/`](apps/frontend/README.md) | `8501` | Legacy telemetry dashboard (retained for backwards compatibility in CI). |

---

## Verification & CI Suites

All local checks mirror [`.github/workflows/ci.yml`](.github/workflows/ci.yml):

| Suite | Command | Coverage |
| :--- | :--- | :--- |
| **Python Lint** | `ruff check apps services tests guardrails --select E9,F63,F7,F82` | Syntax errors and undefined names |
| **All Unit & Security Suites** | `bash scripts/run_all_tests.sh --unit` | `tests/security` (20 guardrail scenarios), Backend (225+), Repo-scanner (62), Docker-tester unit (164) |
| **Frontend Checks** | `cd apps/web && npx tsc --noEmit && npm test -- --run && npm run build` | TypeScript strict check, 18 Vitest suites (104+ tests), Next.js production build |
| **Live Docker Integration** | `cd services/docker-tester && python -m pytest tests/integration -v` | Real container sandbox lifecycle and build → smoke-test → deploy fixtures |
| **Compose Validation** | `docker compose -f docker-compose.yml config -q` | Validates dev and prod Compose schemas |

---

## Documentation Hub

| Category | Document | Description |
| :--- | :--- | :--- |
| **Architecture** | [System Architecture Overview](docs/architecture/overview.md) | Topology, subdomain routing, network isolation, ADRs, and supported stacks. |
| **API Reference** | [API Reference Guide](docs/api/README.md) | REST & SSE endpoints for Auth, Users, Projects, Deployments, Secrets, Remediation, and Admin Audit. |
| **Security** | [Security Policy](SECURITY.md) · [Production Hardening](docs/security/hardening.md) | Threat boundaries, Phases 1–5 implemented controls, hash-chained audit trail, and operator checklist. |
| **Deployment** | [Production Runbook](infrastructure/deployment/README.md) · [Cloudflare Tunnel](docs/deployment/cloudflare-tunnel.md) | Single-VM Docker Compose + Traefik TLS and Cloudflare Tunnel ingress guides. |
| **Guides** | [Local Development](docs/guides/local-development.md) | Isolated dev stack next to production: ports, port forwarding, guardrails, dev GitHub App. |
| **Guides** | [Orchestration & Remediation](docs/guides/orchestration.md) | Durable state machine, cryptographic approvals, AI repair loop, and automated rollback. |
| **Guides** | [Docker Sandbox Guide](docs/guides/sandbox.md) | Container hardening, resource quotas, egress firewalls, and workspace safety. |
| **Guides** | [Observability & Alerts](docs/guides/observability.md) | Host/container metrics, SSRF-safe alerting webhooks, and live telemetry. |
| **Guides** | [Testing & CI Guide](docs/guides/testing.md) · [Demo Script](docs/guides/demo-script.md) | Running unit, security, frontend, and live Docker integration suites + 2.5-min demo walkthrough. |
| **Status & Plans** | [Roadmap & Known Issues](docs/ROADMAP_AND_KNOWN_ISSUES.md) | Current known limitations, operational gaps, and upcoming milestones. |
| **Contributing** | [Contributing Guide](CONTRIBUTING.md) | Git workflow, branch conventions, PR checklist, and code quality standards. |

---

## Related Resources

- [Environment Variable Template](.env.example)
- [GitHub Actions CI/CD Workflow](.github/workflows/ci.yml)
## How AgentCloud uses Hindsight memory

AgentCloud uses [Hindsight](https://hindsight.vectorize.io/) persistent memory (`hindsight-client`) so its deploy-and-remediate agent remembers every deployment failure and verified fix across projects and gets faster over time.

```mermaid
flowchart LR
    F["Build / Runtime Failure"] --> R["Hindsight Recall (tags: project, framework, error)"]
    R --> P["Inject Ranked Memories into Remediation Prompt"]
    P --> A["Gemini RemediationAgent (prefers [WORKED], avoids [FAILED BEFORE], cites memory)"]
    A --> V["Rebuild & Verify in Docker"]
    V -->|Success or Failure| S["Secret Redaction & Log Truncation"]
    S --> W["Hindsight Retain (retain_async=False)"]
    W --> UI["Memory Panel & Learning Curve UI"]
```

- **What is stored (`retain`)**: Project/repo ID, detected framework/runtime/platform, summarized config (zero secret values), outcome (`success`/`failure`), error class & signature, head+tail truncated log excerpt, remediation action attempted, whether it worked, duration, and retries — scoped by workspace `bank_id` (and isolated `agentcloud-demo` bank for Demo Mode) with `project:*`, `framework:*`, `error:*`, and `worked:*` tags.
- **When it is recalled (`recall`)**: Before diagnosis/remediation begins, AgentCloud queries Hindsight with the current error, framework, and platform, ranks `[WORKED]` and same-project memories first, and instructs `RemediationAgent` to cite which past memories it used and why.
- **Safety & resilience**: All text/configs pass through `redact_memory_text` (scrubbing GitHub tokens, Groq/OpenAI/Stripe keys, DB URIs, JWTs, and `.env` secrets), calls are bounded by `HINDSIGHT_TIMEOUT_SECONDS`, and failures degrade gracefully to non-memory mode. Toggle `HINDSIGHT_ENABLED` / the UI **Memory ON / OFF** switch to compare baseline vs. memory-guided runs.

---

- [Back to Top](#agentcloud)
