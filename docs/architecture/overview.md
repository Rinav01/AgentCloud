# AgentCloud System Architecture Overview

This document is the canonical architectural reference for AgentCloud, covering system topology, subdomain-based app routing, network trust boundaries, the 7-stage deployment pipeline, key Architectural Decision Records (ADRs), and supported runtime stacks.

## Table of Contents

- [System Topology](#system-topology)
- [Subdomain Routing & Ingress](#subdomain-routing--ingress)
- [End-to-End Deployment & Remediation Flow](#end-to-end-deployment--remediation-flow)
- [Network & Trust Boundaries](#network--trust-boundaries)
- [Service Inventory](#service-inventory)
- [Key Architectural Decisions (ADRs)](#key-architectural-decisions-adrs)
- [Supported Stacks & Dependency Strategy](#supported-stacks--dependency-strategy)
- [Related Documentation](#related-documentation)

---

## System Topology

```mermaid
flowchart TB
    subgraph Internet["Public Edge"]
        Browser["Developer / End-User Browser"]
        GitHub["GitHub App & OAuth API"]
        LLM["Gemini / LLM API"]
    end

    subgraph Edge["Ingress & TLS Termination"]
        Traefik["Traefik / Cloudflare Tunnel<br/>Control Plane: PLATFORM_DOMAIN<br/>User Apps: *.APPS_DOMAIN"]
        AppRouter["Dedicated App Router<br/>(127.0.0.1:8081)"]
    end

    subgraph PlatformNet["Internal Docker Network: platform (No Public Ports)"]
        Web["Next.js 16 Web App<br/>apps/web :3000 ((workspace), proxy.ts, TanStack Query)"]
        Backend["FastAPI Control Plane<br/>apps/backend :8000 (X-Request-ID, /metrics)"]
        Worker["Celery Worker (concurrency=2)"]
        Beat["Dedicated Celery Beat (reconcile + alerts)"]
        Postgres[("PostgreSQL 16<br/>Single Alembic Tree (/alembic/versions/)<br/>Users, Projects, Deployments, Secrets, Audit")]
        Redis[("Redis 7 (--requirepass, --maxmemory)<br/>Celery Broker, Pub/Sub SSE, Locks, Sessions")]
        DockerTester["docker-tester :9999<br/>ONLY /var/run/docker.sock holder"]
    end

    subgraph TenantNet["Isolated Per-Tenant Bridges (ICC=false, Egress Filtered)"]
        Sandbox["Ephemeral Sandbox Container<br/>Analyzer + AI Agent"]
        UserApp["Deployed User Container<br/>Non-Root 10001:10001"]
        UserDB[("Provisioned App Postgres<br/>Dedicated DB Bridge")]
    end

    Browser --> Traefik
    Traefik --> Web
    Traefik --> Backend
    Traefik --> AppRouter
    AppRouter --> UserApp
    Web --> Backend
    Backend --> Postgres
    Backend --> Redis
    Backend --> DockerTester
    Backend --> GitHub
    Worker --> Redis
    Worker --> Postgres
    Worker --> DockerTester
    Worker --> LLM
    Beat --> Redis
    DockerTester --> Sandbox
    DockerTester --> UserApp
    UserApp --> UserDB
```

---

## Subdomain Routing & Ingress

Every deployed user application is served **byte-for-byte unmodified** at its own single-level subdomain (`https://<slug>.<APPS_DOMAIN>`), never via fragile path-prefix HTML rewriting:

```mermaid
flowchart LR
    B["Browser"] -->|"https://PLATFORM_DOMAIN"| CP["Control Plane<br/>Next.js + FastAPI"]
    B -->|"https://PLATFORM_DOMAIN/apps/slug/*"| Redir["307 Temporary Redirect<br/>(Strict Slug Validation)"]
    Redir -.->|"https://slug.APPS_DOMAIN/*"| AR
    B -->|"https://slug.APPS_DOMAIN/*"| AR["Dedicated App Router<br/>127.0.0.1:8081"]
    AR -->|"agentcloud-tenant-<hash>"| C["app-<slug>:<port>"]
```

### Routing Invariants

| Invariant | Enforcement |
| :--- | :--- |
| **Zero Response Mutation** | User app HTML/JS/CSS is never rewritten; SPAs (Next.js, Vite, React Router) own `/` cleanly. |
| **Strict Host Separation** | Control plane (`CONTROL_PLANE_HOST`) and user apps (`*.APPS_DOMAIN`) are isolated; production deploys should place `APPS_DOMAIN` on a separate eTLD+1 to prevent cross-subdomain cookie tossing. |
| **Per-Tenant Bridges** | Each tenant gets an isolated `agentcloud-tenant-<hash>` Docker bridge with `enable_icc=false` and `DOCKER-USER` + `INPUT` egress filtering. |
| **Validated Legacy Redirects** | `/apps/[slug]/[[...path]]` validates slugs against `^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$` (blocking `xn--` punycode and open redirects) and issues `307`. |

---

## End-to-End Deployment & Remediation Flow

```mermaid
sequenceDiagram
    actor Dev as Developer
    participant Web as Next.js UI
    participant API as FastAPI Backend
    participant DT as docker-tester
    participant Agent as AI Remediation Agent
    participant App as User Container

    Dev->>Web: Select GitHub repo & configure runtime
    Web->>API: POST /deployments/orchestrate
    API->>API: Verify GitHub installation ownership (P0-1)
    API->>DT: Create isolated sandbox & clone repo
    DT-->>API: Validated 7-item readiness report
    Dev->>Web: Enter required app secrets (masked ••••1234)
    Web->>API: PUT /deployments/{id}/secrets (AES-256-GCM AAD)
    API->>DT: Build image (memory/CPU/shm limits) + smoke test
    alt Build or Health Check Fails
        API->>Agent: Trigger locked remediation loop (max 3 attempts)
        Agent->>DT: Execute PolicyEngine-approved file/command tools
        Agent-->>API: Unified diff + re-test verification
    end
    API->>API: Compute SHA-256 workspace hash (optional 15m approval gate)
    API->>DT: Blue/green deploy on isolated tenant bridge
    DT->>App: Start non-root container (no host-gateway)
    API->>App: Live HTTP 2xx probe (no redirects)
    alt Probe Fails
        API->>DT: Automatic rollback to previous_stable_image
        API-->>Web: SSE state = FAILED_ROLLED_BACK
    else Probe Passes
        API-->>Web: SSE state = LIVE (verified URL)
    end
```

---

## Network & Trust Boundaries

| Boundary | Allowed | Blocked |
| :--- | :--- | :--- |
| **Docker Socket (`/var/run/docker.sock`)** | Mounted **only** by `docker-tester` (authenticated via constant-time Bearer `DOCKER_TESTER_TOKEN`). | Backend, worker, frontend, Traefik, and all user containers have zero socket access. |
| **Platform Network (`platform`)** | Internal communication between `backend`, `worker`, `postgres`, `redis`, `docker-tester`, and `traefik`. | Never joined by user apps or sandboxes. |
| **Tenant App Bridges (`agentcloud-tenant-*`)** | Inbound HTTP from `app-router`/Traefik; outbound public internet (HTTPS/DNS); dedicated per-app Postgres bridge if provisioned. | Inter-container traffic (`enable_icc=false`), RFC1918/CGNAT/link-local (`DOCKER-USER` + IPv6), host `INPUT`, and `host.docker.internal:host-gateway`. |

---

## Service Inventory

| Service | Directory | Internal Port | Networks | Runs As | Persistent State |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **web** | `apps/web` | `3000` | `platform` | Non-root node | Stateless |
| **backend** | `apps/backend` | `8000` | `platform` | `10001:10001` | Stateless (uses Postgres & Redis) |
| **worker** | `apps/backend` | — | `platform` | `10001:10001` | Stateless (Celery worker + beat) |
| **docker-tester** | `services/docker-tester` | `9999` | `platform` | `10001:10001` + `DOCKER_GID` | `/var/lib/agentcloud/sandboxes` |
| **postgres** | `postgres:16-alpine` | `5432` | `platform` | `postgres` | Named volume `pgdata` |
| **redis** | `redis:7-alpine` | `6379` | `platform` | `redis` | Named volume `redisdata` |
| **traefik** | `traefik:v3.1` | `80` / `443` | `platform` + tenant nets | Traefik | `/letsencrypt/acme.json` |

---

## Key Architectural Decisions (ADRs)

| ID | Decision | Rationale |
| :--- | :--- | :--- |
| **ADR-01** | **Dedicated `docker-tester` socket proxy** | Keeps `/var/run/docker.sock` out of the internet-facing FastAPI backend and Celery workers. |
| **ADR-02** | **Subdomain hosting over path-prefix proxying** | Prevents Next.js/SPA hydration breakage, asset collisions, and control-plane cookie/path hijacking. |
| **ADR-03** | **Fail-closed `guardrails/` bundled in images** | Guarantees `PolicyEngine` and `SecretRedactor` can never silently degrade to no-ops in containers. |
| **ADR-04** | **AES-256-GCM with AAD (`gcm2:`)** | Binds every encrypted secret row to `deployment_id:key`, preventing cross-tenant ciphertext transplantation. |
| **ADR-05** | **Single-use password-hash-bound reset tokens** | Embeds a SHA-256 fingerprint of the current bcrypt hash (`pwh`) so password reset tokens become invalid across all workers the instant the password changes—with zero extra DB tables. |
| **ADR-06** | **Hash-chained `security_audit_events`** | Links every audit row's `entry_hash` to `prev_hash` so post-hoc database modification is cryptographically detectable via `GET /api/admin/security-audit/verify`. |
| **ADR-07** | **Blue/green swap + automated rollback** | Launches `<name>-next` before touching the live container, and automatically rolls back to `previous_stable_image` (`FAILED_ROLLED_BACK`) if post-swap probes fail. |

---

## Supported Stacks & Dependency Strategy

The repository analyzer (`services/repo-scanner/analyzer/`) and Docker builder detect and support single-service, monorepo (`backend_dir` + `frontend_dir`), and dual-repository deployments:

| Stack | Detection Markers | Build & Runtime Strategy |
| :--- | :--- | :--- |
| **Python (FastAPI / Flask / Django)** | `requirements.txt`, `pyproject.toml`, `Pipfile` | `python:3.11-slim`, non-root `10001`, Uvicorn/Gunicorn health check on `/healthz` or `/`. |
| **Node.js / Next.js / Express / Vite** | `package.json`, `next.config.*`, `tsconfig.json` | Multi-stage Node 20 build (`npm ci`, `npm run build`), non-root runtime, IPv4-first DNS defaults. |
| **Custom Dockerfile** | `Dockerfile` (root or subdir) | Pre-build context & Prisma order validation, memory/CPU/shm caps, non-root `USER` enforcement. |
| **Managed Postgres (Optional)** | `prisma/schema.prisma`, `DATABASE_URL` | Ephemeral per-deployment `postgres:16-alpine` on a dedicated DB bridge with hardened `db-migrate` runner. |

---

## Related Documentation

- [README](../../README.md)
- [Production Security Hardening](../security/hardening.md)
- [Orchestration & Remediation Guide](../guides/orchestration.md)
- [Docker Sandbox Guide](../guides/sandbox.md)
- [API Reference Guide](../api/README.md)
- [Roadmap & Known Issues](../ROADMAP_AND_KNOWN_ISSUES.md)
- [Back to Top](#agentcloud-system-architecture-overview)
