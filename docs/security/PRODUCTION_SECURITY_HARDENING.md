# AgentCloud — Production Security Hardening & Readiness Log

This document summarizes the production security controls implemented across Phases 1–3 to harden AgentCloud for multi-tenant public deployments, along with the automated verification suites and pre-launch operational checklist.

---

## Implemented Controls

### Phase 1 — Launch Blockers (P0)
- **GitHub Installation Ownership (`apps/backend/deployment_routes.py`):** `POST /deployments/orchestrate` verifies any requested `installation_id` against `get_linked_installation_ids(session)` and confirms repository membership via `get_installation_repository()` before minting a GitHub App token.
- **Login Redirect & XSS Protection (`apps/web/lib/urlSafety.ts`, `apps/web/app/login/page.tsx`):** Strictly validates `?next=` against same-origin relative paths (`^/(?!/)`, no backslashes/control characters, `URL.origin` check), blocking `javascript:`, `data:`, and external open redirects.
- **Fail-Closed Guardrails in Docker Images (`infrastructure/docker/backend.Dockerfile`, `infrastructure/docker/docker-tester.Dockerfile`, `remediation_agent.py`, `run_agent.py`, `main.py`):** `guardrails/` is copied into both production images with `/app` on `PYTHONPATH`, and agents/backend startup fail closed if `guardrails` cannot be imported.
- **No Unsafe Startup Deserialization (`deployment_db_store.py`, `dependencies.py`):** Removed `migrate_legacy_pickle_to_sql()` and all `pickle` usage.
- **Hardened Git Operations (`github_clone.py`, `adapters/service_adapters.py`):** Enforces strict `https://github.com/<owner>/<repo>` URL validation, passes tokens via `GIT_CONFIG_*` env headers (never CLI args or URLs), disables `file`/`ext` protocols, hooks, and symlinks, uses `--`, and validates `repo_name` and `target_revision` against traversal and flag injection.
- **Container & Migration Isolation (`services/docker-tester/src/app_runtime.py`):** Removed all `host.docker.internal:host-gateway` injections from untrusted test, migration, and live app containers; applied `AppRuntimeConfig` (`cap_drop=["ALL"]`, `no-new-privileges:true`, `nano_cpus`, `mem_limit`, `pids_limit`, non-root `user`) to `DatabaseProvisioner.migrate()` and `provision()`; restricted `seed_command` to an allowlisted executable set without shell metacharacters.
- **Password Reset & Environment Normalization (`config.py`, `routers/auth_routes.py`):** Normalized `ENVIRONMENT.strip().lower()`, removed `reset_token`/`reset_url` from HTTP responses on `POST /api/auth/forgot-password`, and bound reset tokens to a single-use password-hash fingerprint (`pwh`) + `jti`.

### Phase 2 — Multi-Tenant, Network & Crypto Hardening (P1)
- **Session Ownership & Persistent JWT Revocation (`stores.py`, `core/dependencies.py`, `session_lifecycle.py`, `session_auth.py`, `main.py`, `routers/auth_routes.py`):** Restored `owner_key_override` and `role` in `SqlSessionStore._record`, removed the `User.username == github_login` fallback, persisted revoked `sid`s and owner-wide `revoked_before` timestamps in Redis, and revoked JWTs on `/auth/logout`, password reset, and password change.
- **Redirect & Cookie Hardening (`apps/web/app/apps/[slug]/[[...path]]/route.ts`, `authApi.ts`, `env_validation.py`):** Enforced strict slug/host validation with `307` redirects, added conditional `Secure` cookie flags on HTTPS, and eliminated the `0644 → 0600` TOCTOU window when writing `.agentcloud.runtime.secrets.json`.
- **Proxy IP Trust & Rate Limiting (`rate_limit.py`, `routers/auth_routes.py`, `backend.Dockerfile`):** Extracted the rightmost non-proxy hop from `X-Forwarded-For` only when the peer is in `TRUSTED_PROXY_CIDRS`, bounded in-memory fallback buckets (`10,000` cap), added per-email login throttling, and restricted Uvicorn `--forwarded-allow-ips` to loopback/RFC1918 subnets.
- **Build & Egress Firewall Hardening (`builder.py`, `app_runtime.py`):** Added `cpushares`, `shmsize`, and optional `BUILD_NETWORK_MODE` to `docker build`; extended `_apply_tenant_egress_firewall` with `INPUT` chain drops, IPv6 ULA/link-local blocks, and fail-closed production enforcement.
- **SSRF & Browser Isolation (`deployment_services.py`, `app_inspector.py`, `services/alerting.py`, `live_verifier.py`):** Disabled HTTP 3xx redirect following on health probes, added DNS/IP SSRF validation and no-redirect delivery for alerting webhooks, and disabled in-process Playwright smoke checks in production.
- **Demo Runtime & SandboxTools Hardening (`demo_runtime.py`, `sandbox_tools.py`):** Disabled host `demo_runtime` in production, replaced `os.environ` inheritance with a minimal allowlisted env, and eliminated single-quote injection + symlink escapes in `SandboxTools` direct-Docker mode.
- **AES-256-GCM AAD Binding & Central Redaction (`stores.py`, `deployment_events.py`, `remediation_agent.py`):** Upgraded secret storage to versioned `gcm2:` envelopes bound to `deployment_id:key` AAD (with backwards-compatible `gcm1:`/`Fernet` reads) and applied `SecretRedactor` across SSE logs/events and remediation tool outputs/logs.

### Phase 3 — Production Perimeter & Operations (P2/P3)
- **Backend API Perimeter (`main.py`, `sandbox_routes.py`, `project_routes.py`, `user_routes.py`, `deployment_routes.py`):** Disabled `/docs`, `/redoc`, `/openapi.json`, and `localhost` CORS in production; added `TrustedHostMiddleware` in production and global 2 MB HTTP body-size limits (`413`); scoped `_global_sandbox_manager` auth bypass strictly to `pytest`; verified `github_connection_id` ownership on project repo creation; required `current_password` for email/password updates (min length 8) with JWT revocation; validated `backend_dir`/`frontend_dir` and rate-limited `GET /deployments/slugs/check`.
- **Frontend Security Headers (`apps/web/next.config.ts`):** Set `poweredByHeader: false` and added `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `HSTS`, and `Content-Security-Policy`.
- **Logging, Workspaces & Compose (`logging_config.py`, `workspaces.py`, `env_validation.py`, `docker-compose.yml`, `docker-compose.prod.yml`):** Routed log and `extra` dict redaction through `guardrails.secret_redactor.scrub_secrets`, moved sensitive-file and `.git` checks after symlink `.resolve()`, required `DOCKER_TESTER_TOKEN` in production, bound dev Postgres/Redis to `127.0.0.1`, and enabled Redis `--requirepass` in `docker-compose.prod.yml`.

### Phase 4 — Deployment & Verification Integrity
- **Cryptographically Bound Approvals (`deployment_state.py`, `deployment_routes.py`, `orchestrator.py`):** Bound approvals to `compute_workspace_artifact_hash()` (SHA-256 of sandbox, commit SHA, remediation attempt, and exact `git_diff`), enforced constant-time `hmac.compare_digest` (`409`) and 15-minute expiry (`410`), and re-verified workspace hash integrity immediately before deployment.
- **Automated Rollback (`deployment_state.py`, `orchestrator.py`, `app_runtime.py`):** Added `FAILED_ROLLED_BACK` state, tracked `previous_stable_image` / `previous_image`, added `AppDeployer.rollback()`, and automatically rolled back failed live health probes.

### Phase 5 — Continuous Security Testing & Tamper-Resistant Audit Logging
- **CI Security Harness (`scripts/run_all_tests.sh`, `tests/security/test_security_guardrails.py`):** Integrated all 20 root security guardrail scenarios plus P0, P1, Phase 4, and Phase 5 security suites directly into `scripts/run_all_tests.sh --unit` (used by `.github/workflows/ci.yml`).
- **Hash-Chained Audit Trail (`apps/backend/db_models.py`, `apps/backend/audit_logger.py`, `guardrails/policy_engine.py`, `deployment_routes.py`, `routers/auth_routes.py`):** Added append-only `security_audit_events` table with SHA-256 `prev_hash`/`entry_hash` chaining, secret redaction, `verify_audit_chain()` tamper detection, and structured audit emission across `PolicyEngine`, approvals, and password resets.

---

## Automated Security Verification Suites

```bash
# Backend security & unit suites (includes P0, P1, and cross-user isolation tests)
bash scripts/run_all_tests.sh --unit

# Targeted security regression suites
.venv/bin/pytest apps/backend/tests/security/ apps/backend/tests/test_cross_user_isolation.py -v

# Frontend unit tests (including urlSafety redirect tests), typecheck & production build
cd apps/web && npx tsc --noEmit && npm test -- --run && npm run build

# Live Docker integration tests
cd services/docker-tester && ../../.venv/bin/python -m pytest tests/integration -v
```

---

## Pre-Launch Operator Checklist

1. **Rotate GitHub App Private Key:** Generate a new private key in GitHub App settings, delete any key previously exposed in git history, and store the new key only in your production secrets manager / `0600` `.env`.
2. **Set Required Production Secrets:** `JWT_SECRET_KEY` (≥32 chars), `SESSION_SECRET` (≥16 chars), `SECRETS_ENCRYPTION_KEY` (32-byte base64), `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `DOCKER_TESTER_TOKEN`, and `TRAEFIK_PROVIDER_TOKEN`.
3. **Separate App Domain (eTLD+1):** Host deployed user apps (`APPS_DOMAIN`) on a different registrable domain than `CONTROL_PLANE_HOST` / `PLATFORM_DOMAIN` to eliminate cross-subdomain cookie tossing.
4. **Optional Git History Purge:** If the repository will be shared or made public, run `git filter-repo` to purge historical `.pem`, `.db`, and `logs/` blobs before pushing.
