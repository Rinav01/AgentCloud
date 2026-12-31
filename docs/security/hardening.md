# AgentCloud — Production Security Hardening & Controls

This document is the canonical security reference for AgentCloud. It details the platform's trust boundaries, all security controls implemented across Phases 1–5, secret encryption architecture, hash-chained audit logging, and automated security verification suites.

## Table of Contents

- [Security Trust Boundaries](#security-trust-boundaries)
- [Implemented Security Controls Matrix (Phases 1–5)](#implemented-security-controls-matrix-phases-15)
- [Cryptography & Secrets Management](#cryptography--secrets-management)
- [Tamper-Resistant Security Audit Trail](#tamper-resistant-security-audit-trail)
- [Automated Security Verification](#automated-security-verification)
- [Pre-Launch Operator Checklist](#pre-launch-operator-checklist)
- [Related Documentation](#related-documentation)

---

## Security Trust Boundaries

```mermaid
flowchart TB
    Client["Client Browser"] -->|"TLS + CSP + HSTS + X-Frame-Options<br/>HttpOnly; Secure; SameSite=Lax Cookie"| Web["Next.js Web App<br/>• proxy.ts server session & admin gate<br/>• sanitizeNextPath + strict /apps/[slug] (307)"]
    Web -->|"HttpOnly Cookie + X-CSRF-Token + Origin Guard"| API["FastAPI Control Plane<br/>• TrustedHostMiddleware + 2MB body cap<br/>• Rightmost-untrusted XFF rate limits<br/>• AGENTCLOUD_TEST_MODE (no pytest sniffing)"]
    API -->|"Revocation Check (sid & iat)"| Redis[("Redis (--requirepass)<br/>Revoked SIDs & Cutoffs")]
    API -->|"AES-256-GCM AAD (gcm2:)<br/>Hash-Chained Audit Rows"| PG[("PostgreSQL")]
    API -->|"Constant-Time Bearer Token"| DT["docker-tester<br/>ONLY Docker Socket Holder"]
    DT -->|"Fail-Closed PolicyEngine<br/>& SecretRedactor"| Agent["AI Remediation Agent"]
    DT -->|"Non-Root 10001, cap_drop=ALL<br/>No host-gateway, INPUT+DOCKER-USER Drop"| App["Untrusted User Container"]
```

---

## Implemented Security Controls Matrix (Phases 1–5)

| Phase | Control ID / Area | Threat Mitigated | Implementation Location | Regression Test |
| :--- | :--- | :--- | :--- | :--- |
| **Phase 1 (P0)** | GitHub Installation Ownership | Cross-tenant private repo cloning via spoofed `installation_id` | `apps/backend/deployment_routes.py` | `test_p0_remediation.py` |
| **Phase 1 (P0)** | Login Redirect Sanitization | DOM XSS (`javascript:`) & open redirect on `/login?next=` | `apps/web/lib/urlSafety.ts`, `apps/web/app/login/page.tsx` | `apps/web/__tests__/urlSafety.test.ts` |
| **Phase 1 (P0)** | Fail-Closed Guardrails in Images | Silent disabling of `PolicyEngine` / `SecretRedactor` in Docker | `infrastructure/docker/*.Dockerfile`, `remediation_agent.py`, `run_agent.py`, `main.py` | `test_p0_remediation.py` |
| **Phase 1 (P0)** | Remove Startup `pickle.load` | Arbitrary Python RCE via `/tmp/agentcloud_durable_deployments.pkl` | `apps/backend/deployment_db_store.py`, `dependencies.py` | `test_p0_remediation.py` |
| **Phase 1 (P0)** | Hardened Git Clone & Checkout | Protocol abuse (`ext::`, `file://`), flag injection, path traversal, token leaks | `apps/backend/github_clone.py`, `adapters/service_adapters.py` | `test_p0_remediation.py` |
| **Phase 1 (P0)** | Container & Migration Hardening | Container-to-host lateral movement (`host-gateway`) & root `db-migrate` | `services/docker-tester/src/app_runtime.py` | `test_p0_remediation.py`, `test_runtime_and_builder.py` |
| **Phase 1 (P0)** | Password Reset & Env Normalization | Unauthenticated account takeover via HTTP `reset_token` & reusable tokens | `apps/backend/routers/auth_routes.py`, `config.py` | `test_p0_remediation.py`, `test_password_reset.py` |
| **Phase 2 (P1)** | Session Store & JWT Revocation | Cross-user username collision; unrevoked JWTs after logout/password reset | `stores.py`, `core/dependencies.py`, `session_lifecycle.py`, `session_auth.py`, `main.py` | `test_p1_remediation.py` |
| **Phase 2 (P1)** | Slug Redirect & Cookie Flags | Open redirect via encoded `/apps/[slug]` & insecure cookies | `apps/web/app/apps/[slug]/[[...path]]/route.ts`, `authApi.ts`, `env_validation.py` | `npm test` |
| **Phase 2 (P1)** | Proxy IP Trust & Rate Limiting | Rate-limit bypass via leftmost `X-Forwarded-For` spoofing; memory DoS | `apps/backend/rate_limit.py`, `backend.Dockerfile`, `auth_routes.py` | `test_p1_remediation.py` |
| **Phase 2 (P1)** | Build & Tenant Egress Firewall | Host DoS during `docker build`; RFC1918/IPv6/host `INPUT` lateral movement | `services/docker-tester/src/builder.py`, `app_runtime.py` | `test_runtime_and_builder.py`, `tests/integration` |
| **Phase 2 (P1)** | SSRF & Browser Isolation | 3xx redirect SSRF on probes/webhooks; in-process Playwright on `platform` | `deployment_services.py`, `app_inspector.py`, `services/alerting.py`, `live_verifier.py` | `test_p1_remediation.py`, `test_alerting_and_connections.py` |
| **Phase 2 (P1)** | Demo Runtime & SandboxTools | Backend `os.environ` leak / loader RCE; shell quote injection & symlink escape | `apps/backend/demo_runtime.py`, `services/repo-scanner/agent/sandbox_tools.py` | `test_sandbox_tools.py` |
| **Phase 2 (P1)** | GCM AAD & Central Redaction | Cross-row ciphertext transplantation; secret leaks in SSE/diffs/logs | `apps/backend/stores.py`, `deployment_events.py`, `remediation_agent.py` | `test_p1_remediation.py` |
| **Phase 3 (P2/P3)** | API Perimeter & Security Headers | `/docs` exposure, `localhost` CORS in prod, oversized payloads, clickjacking | `apps/backend/main.py`, `apps/web/next.config.ts`, `sandbox_routes.py`, `project_routes.py`, `user_routes.py` | `scripts/run_all_tests.sh --unit`, `npm run build` |
| **Phase 3 (P2/P3)** | Logging, Symlinks & Compose | Unredacted `extra` logs, symlink-to-`.env` read, unauthenticated Redis | `logging_config.py`, `workspaces.py`, `env_validation.py`, `docker-compose*.yml` | `test_security_guardrails.py`, `docker compose config` |
| **Phase 4** | Cryptographic Approvals & Rollback | Approval TOCTOU tampering, expired approvals, broken deploys staying live | `deployment_state.py`, `deployment_routes.py`, `orchestrator.py`, `app_runtime.py` | `test_phase4_integrity.py` |
| **Phase 5** | Hash-Chained Audit & CI Gate | Untraceable policy/auth actions; silent security regressions | `db_models.py`, `audit_logger.py`, `policy_engine.py`, `admin_routes.py`, `SecurityAuditPanel.tsx` | `test_phase5_audit_logging.py`, `SecurityAuditPanel.test.tsx` |
| **System Design (Phases 1–5)** | Cookie Auth, `proxy.ts`, Distributed Locks & CI | Forgeable `atob()` middleware, CSRF, split DB trees, `"pytest" in sys.modules` branches, pull-only alerting | `apps/web/proxy.ts`, `session_auth.py`, `/alembic/versions/`, `tasks.py`, `audit_logger.py`, `observability_metrics.py`, `.github/workflows/ci.yml` | `test_phase1_auth_cookies.py`, `test_phase2_data_layer.py`, `test_phase3_distributed_runtime.py`, `test_phase5_observability_ci.py` |

---

## Cryptography & Secrets Management

| Asset | Algorithm / Mechanism | Scope & Storage |
| :--- | :--- | :--- |
| **User Passwords** | `bcrypt` with per-password random salt | `users.hashed_password` |
| **Opaque Session Tokens** | SHA-256 token hash only (raw token never stored) | `sessions.token_hash` |
| **JWT Access Tokens** | HMAC-SHA256 (`JWT_SECRET_KEY` ≥ 32 chars) + Redis `sid` & `revoked_before` checks | Signed bearer JWT |
| **Password Reset Tokens** | 30-min signed JWT bound to `pwh` (SHA-256 fingerprint of current bcrypt hash) | Single-use; never returned in HTTP JSON |
| **User App Secrets** | AES-256-GCM with fresh 96-bit CSPRNG nonce + canonical AAD (`deployment_id:key`) under `gcm2:` envelope | `app_secrets.value_encrypted`; UI always masks as `••••1234` |
| **Security Audit Log** | Append-only SHA-256 hash chain (`prev_hash` → `entry_hash`) | `security_audit_events` |

---

## Tamper-Resistant Security Audit Trail

Every `PolicyEngine` evaluation, deployment approval, and password reset emits a redacted structured JSON audit event. Database-persisted events form an append-only SHA-256 chain:

- **List Events (Admin Only):** `GET /api/admin/security-audit?limit=100&decision=BLOCK&action=approve`
- **Verify Integrity (Admin Only):** `GET /api/admin/security-audit/verify` → `{ "intact": true, "checked_count": N, "error": null }`
- **Multi-Worker Serialization:** On PostgreSQL, `record_security_audit_event()` acquires a transaction-scoped `pg_advisory_xact_lock` before reading the previous `entry_hash`, preventing hash-chain forks across concurrent API and Celery workers.
- **Admin UI:** Navigate to `/admin` → **Security Audit Log** tab to filter events, inspect redacted details/hashes, and run live chain verification.

---

## Automated Security Verification

```bash
# Full CI unit + security guardrail suite (471+ tests across 4 suites)
bash scripts/run_all_tests.sh --unit

# Targeted security suites only
.venv/bin/pytest tests/security/ apps/backend/tests/security/ apps/backend/tests/test_cross_user_isolation.py -v

# Frontend security & component tests (including urlSafety & SecurityAuditPanel)
cd apps/web && npx tsc --noEmit && npm test -- --run && npm run build
```

---

## Pre-Launch Operator Checklist

1. **Rotate GitHub App Private Key:** Generate a new private key in GitHub App settings, delete any previously committed `.pem` key, and store the new key only in your secrets manager or `0600` `.env`.
2. **Configure Required Production Secrets:** `JWT_SECRET_KEY` (≥ 32 chars), `SESSION_SECRET` (≥ 16 chars), `SECRETS_ENCRYPTION_KEY` (32-byte urlsafe-base64), `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `DOCKER_TESTER_TOKEN`, and `TRAEFIK_PROVIDER_TOKEN`.
3. **Separate App Domain (eTLD+1):** Host deployed user apps (`APPS_DOMAIN`) on a different registrable domain than `CONTROL_PLANE_HOST` / `PLATFORM_DOMAIN`.
4. **Optional Git History Purge:** Run `git filter-repo` to scrub historical `.pem`, `agentcloud-dev.db`, and `logs/backend.log` blobs before sharing or publishing the repository.

---

## Related Documentation

- [Security Policy](../../SECURITY.md)
- [System Architecture Overview](../architecture/overview.md)
- [Production Deployment Runbook](../../infrastructure/deployment/README.md)
- [Roadmap & Known Issues](../ROADMAP_AND_KNOWN_ISSUES.md)
- [Back to Top](#agentcloud--production-security-hardening--controls)
