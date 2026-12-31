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

**➡️ [Commands for local development and the live site](docs/COMMANDS.md)** covers setup and everyday commands, whether you work on your own computer or on the server.

The short version, on Linux or Windows with WSL2 (needs Python 3.11+, Node.js 20.9+ and Docker Engine):

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
(cd apps/web && npm ci)
scripts/dev.sh env   # creates the settings files
scripts/dev.sh up    # then open http://localhost:3100
```

This starts an isolated test copy with its own database and containers. It doesn't touch a live site on the same machine.

Everyday commands are in two scripts: `scripts/dev.sh` for the local test copy and `scripts/prod.sh` for the live site.

---

## System Components

| Component | Path | Port (Dev) | Responsibility |
| :--- | :--- | :--- | :--- |
| **Web Dashboard** | [`apps/web/`](apps/web/) | `3100` | Next.js 16 control-plane UI: deployment wizard, live SSE logs, secrets vault, AI diff review, and Admin Security Audit viewer. |
| **Backend API** | [`apps/backend/`](apps/backend/README.md) | `8100` | FastAPI control plane: auth/RBAC, GitHub App OAuth, durable deployment orchestration, encrypted secrets, and hash-chained audit logging. |
| **Docker Tester** | [`services/docker-tester/`](services/docker-tester/README.md) | `9999` | Sole Docker socket boundary: ephemeral sandboxes, hardened `docker build`, blue/green app deploys, automated rollbacks, and tenant bridge firewalls. |
| **Repo Scanner & AI Agent** | [`services/repo-scanner/`](services/repo-scanner/README.md) | *(library / sandbox)* | Multi-stack readiness analyzer and Gemini-powered remediation agent governed by `PolicyEngine`. |
| **Guardrails** | `guardrails/` | *(shared package)* | Fail-closed deterministic `PolicyEngine` (tool/path/command allowlists) and `SecretRedactor` bundled into production images. |
| **Sandbox Image** | `Dockerfile.sandbox` | — | Non-root container image (`agentcloud-analyzer-sandbox:latest`) bundling the analyzer and safe toolchain. |

---

## Verification & CI Suites

All local checks mirror [`.github/workflows/ci.yml`](.github/workflows/ci.yml):

| Suite | Command | Coverage |
| :--- | :--- | :--- |
| **Python Lint** | `ruff check apps services tests guardrails --select E9,F63,F7,F82` | Syntax errors and undefined names |
| **All Unit & Security Suites** | `bash scripts/run_all_tests.sh --unit` | Guardrails, backend, repo-scanner, docker-tester and app-router |
| **Frontend Checks** | `cd apps/web && npx tsc --noEmit && npm test -- --run && npm run build` | TypeScript strict check, Vitest suites, Next.js production build |
| **Live Docker Integration** | `cd services/docker-tester && python -m pytest tests/integration -v` | Real container sandbox lifecycle and build → smoke-test → deploy fixtures |
| **Compose Validation** | `docker compose -f docker-compose.yml config -q` | Validates dev and prod Compose schemas |

---

## Documentation Hub

| Document | What it covers |
| :--- | :--- |
| **[Commands](docs/COMMANDS.md)** | **Start here.** What to run for local development, the shared server and the live site. |
| [Running the live site](docs/OPERATIONS.md) | Releases, rollback, logs and common problems. |
| [Dev and production separation](docs/guides/local-development.md) | What is separate, the guards, settings files and the dev GitHub App. |
| [Contributing](CONTRIBUTING.md) · [Testing](docs/guides/testing.md) | Git workflow, code standards and test suites. |
| [Architecture](docs/architecture/overview.md) · [API reference](docs/api/README.md) | How the system is built, and its endpoints. |
| [Security policy](SECURITY.md) · [Hardening](docs/security/hardening.md) | Reporting problems, and the security controls. |
| [Orchestration](docs/guides/orchestration.md) · [Sandbox](docs/guides/sandbox.md) · [Observability](docs/guides/observability.md) | How deployments, isolation, metrics and alerts work. |
| [Cloudflare Tunnel](docs/deployment/cloudflare-tunnel.md) · [New server setup](infrastructure/deployment/README.md) | How public traffic arrives, and setting up a different server (not for the current live site). |
| [Roadmap and known issues](docs/ROADMAP_AND_KNOWN_ISSUES.md) · [Demo script](docs/guides/demo-script.md) | What is planned, and a 2.5-minute walkthrough. |

---

## Related Resources

- [Environment Variable Template](.env.example)
- [GitHub Actions CI/CD Workflow](.github/workflows/ci.yml)
## How AgentCloud uses Hindsight memory

AgentCloud uses [Hindsight](https://hindsight.vectorize.io/) persistent memory (`hindsight-client`) so its deploy-and-remediate agent can remember deployment failures and verified fixes. It is **off until a user turns it on** in their profile, and every user has a separate memory.

```mermaid
flowchart LR
    F["Build / Runtime Failure"] --> R["Hindsight Recall (tags: project, framework, error)"]
    R --> P["Inject Ranked Memories into Remediation Prompt"]
    P --> A["Gemini RemediationAgent (prefers [WORKED], avoids [FAILED BEFORE], cites memory)"]
    A --> V["Rebuild & Verify in Docker"]
    V -->|Success or Failure| S["Secret Redaction & Log Truncation"]
    S --> W["Hindsight Retain (retain_async=False)"]
```

- **What is stored (`retain`)**: Project/repo ID, detected framework/runtime/platform, summarized config (zero secret values), outcome (`success`/`failure`), error class & signature, head+tail truncated log excerpt, remediation action attempted, whether it worked, duration, and retries — in a separate bank per user (and an isolated `agentcloud-demo` bank for Demo Mode) with `project:*`, `framework:*`, `error:*`, and `worked:*` tags.
- **When it is recalled (`recall`)**: Before diagnosis/remediation begins, AgentCloud queries Hindsight with the current error, framework, and platform, ranks `[WORKED]` and same-project memories first, and instructs `RemediationAgent` to cite which past memories it used and why.
- **Safety & resilience**: All text/configs pass through `redact_memory_text` (scrubbing GitHub tokens, Groq/OpenAI/Stripe keys, DB URIs, JWTs, and `.env` secrets), calls are bounded by `HINDSIGHT_TIMEOUT_SECONDS`, and failures degrade gracefully to non-memory mode. The app's own stored secret values are masked too. `HINDSIGHT_ENABLED=false` switches memory off for the whole server.

---

- [Back to Top](#agentcloud)
