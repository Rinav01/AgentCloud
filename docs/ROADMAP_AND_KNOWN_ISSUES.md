# AgentCloud — Known Issues & Future Roadmap

This is the single living tracker for current known issues, operational prerequisites, and planned future work. *(All 17 baseline QA bugs from the initial Step 0 audit and all Phases 1–5 security remediation items are resolved and verified in CI.)*

## Table of Contents

- [Current Known Issues & Technical Debt](#current-known-issues--technical-debt)
- [Pre-Launch Operational Prerequisites](#pre-launch-operational-prerequisites)
- [Future Roadmap](#future-roadmap)
- [Related Documentation](#related-documentation)

---

## Current Known Issues & Technical Debt

| ID | Severity | Area | Description | Recommended Resolution |
| :--- | :--- | :--- | :--- | :--- |
| **OPS-01** | Resolved | Docker Compose | `docker-compose.prod.yml` now builds `apps/web/Dockerfile` (`web` service), runs `app-router`, `init-migrate`, dedicated `beat`, Redis `--maxmemory`, container resource limits, and `postgres-backup` profile. |
| **OPS-02** | Resolved | Database Migrations | Consolidated onto `/alembic/versions/` (`001`–`011`) with single `ModelBase` metadata, verified in CI via `alembic upgrade head && alembic check`. |
| **OPS-03** | Medium | Secrets / Git | Historical git commits (`6b403d9`, `e9cda25`) still retain deleted `.pem`, `agentcloud-dev.db`, and `logs/backend.log` blobs in git object history. | Rotate the GitHub App private key in GitHub settings and run `git filter-repo` before making the repository public. |
| **OPS-04** | Medium | Domain Isolation | Default `.env.example` places `CONTROL_PLANE_HOST` and `APPS_DOMAIN` under the same parent domain. | Configure `APPS_DOMAIN` on a separate registrable domain (eTLD+1) in production to eliminate cross-subdomain cookie tossing. |
| **TECH-01** | Resolved | Next.js 16 | Migrated `middleware.ts` to `apps/web/proxy.ts` with server-verified `HttpOnly` opaque session cookies, `(workspace)` nested layouts, and TanStack Query. |
| **TECH-02** | Low | FastAPI | `apps/backend/main.py` uses `@app.on_event("startup")` (deprecated in favor of ASGI `lifespan` context managers). | Migrate startup validation and periodic self-check loop into a `lifespan` handler. |
| **TECH-03** | Low | Traefik Auth | `docker-compose.prod.yml` passes `TRAEFIK_PROVIDER_TOKEN` in the provider URL query string. | Move `TRAEFIK_PROVIDER_TOKEN` into an `Authorization: Bearer` header via Traefik HTTP provider headers config. |
| **REV-03** | Low | Releases | Pipelines run inside the web process in production. Releases and `prod.sh restart` wait for running builds, so only a crash or `--now` interrupts one. | Run pipelines in a separate worker once builds regularly delay releases. |
| **REV-04** | Medium | Backups | `scripts/backup.sh` can back up the main and customer databases every night and test a restore, once turned on with `scripts/prod.sh backup on`. The copies stay on the same server, so a disk failure still loses everything. | Copy the backups to another machine. |
| **UX-01** | Low | Deploy wizard | A pasted GitHub link to a branch whose name contains a slash keeps only the first part: `…/tree/feature/login` sets the branch to `feature`. `parseGitHubRepoInput` (`apps/web/lib/githubUrl.ts`) reads one path segment after `/tree/` or `/blob/`. GitHub links are ambiguous here (`/tree/feature/login` can also be branch `feature`, folder `login`). Branches picked from the dropdown are not affected. Found 2026-12-26 during the page-split refactor. | When the repository is reachable through the GitHub App, match the longest prefix of the path against the branch list (`GET /github/repositories/{id}/branches`). Otherwise keep the first segment but show a note under the branch field that the branch was read from the link and can be corrected. Add a parser test for slashed branch names. |

---

## Pre-Launch Operational Prerequisites

Before exposing an AgentCloud instance to untrusted public users, operators must complete:

| Step | Action | Verification |
| :--- | :--- | :--- |
| **1** | Rotate GitHub App private key in GitHub Settings & store only in `0600` `.env` / secrets manager. | Old key deleted in GitHub App settings. |
| **2** | Set strong production secrets (`JWT_SECRET_KEY`, `SESSION_SECRET`, `SECRETS_ENCRYPTION_KEY`, `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `DOCKER_TESTER_TOKEN`, `TRAEFIK_PROVIDER_TOKEN`). | Backend starts cleanly under `ENVIRONMENT=production` with zero validation errors. |
| **3** | Configure `APPS_DOMAIN` on a separate eTLD+1 from `PLATFORM_DOMAIN` / `CONTROL_PLANE_HOST`. | `curl -fsS https://<PLATFORM_DOMAIN>/api/readyz` returns all `"ok"`. |
| **4** | Confirm `REQUIRE_EGRESS_FIREWALL=true` and host iptables/ip6tables support for tenant bridges. | Deployed test app cannot reach `169.254.169.254` or RFC1918 platform services. |

---

## Future Roadmap

```mermaid
flowchart LR
    M1["Milestone 1<br/>Production Polish<br/>• Next.js Prod Dockerfile<br/>• Alembic Audit Migration<br/>• Lifespan & Proxy Cleanup"] --> M2["Milestone 2<br/>Enterprise Isolation<br/>• BuildKit Egress-Filtered Builder<br/>• Dedicated Browser Smoke Container<br/>• KMS Key Rotation (kid)"]
    M2 --> M3["Milestone 3<br/>Scale & Governance<br/>• Multi-Node Worker Scheduling<br/>• Org RBAC & SSO (OIDC/SAML)<br/>• Usage Quotas & Billing"]
```

| Milestone | Target Scope | Key Deliverables |
| :--- | :--- | :--- |
| **Milestone 1 — Production Polish** | Completed | Next.js `apps/web/Dockerfile` in `docker-compose.prod.yml`; consolidated `/alembic/versions/` migrations; `HttpOnly` `__Host-` session cookies + `proxy.ts`; TanStack Query + bounded SSE; Prometheus `/metrics` & `X-Request-ID`; CI migration/boot/rollback gates. |
| **Milestone 2 — Enterprise Isolation** | Mid-term | Dedicated egress-filtered BuildKit builder network; ephemeral off-platform Playwright smoke-test container; versioned `SECRETS_ENCRYPTION_KEY` rotation (`kid` support + KMS envelope). |
| **Milestone 3 — Scale & Governance** | Long-term | Multi-host container scheduling; team/organization RBAC & OIDC/SAML SSO; per-tenant resource billing & custom domain TLS automation. |

---

## Related Documentation

- [README](../README.md)
- [Production Security Hardening](security/hardening.md)
- [Production Deployment Runbook](../infrastructure/deployment/README.md)
- [System Architecture Overview](architecture/overview.md)
- [Back to Top](#agentcloud--known-issues--future-roadmap)
