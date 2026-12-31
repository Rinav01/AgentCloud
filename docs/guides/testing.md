# Testing & CI/CD Verification Guide

This guide covers all automated test suites executed locally and in [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml).

## Table of Contents

- [CI/CD Pipeline Jobs](#cicd-pipeline-jobs)
- [Running Suites Locally](#running-suites-locally)
- [Security Regression Suites](#security-regression-suites)
- [Related Documentation](#related-documentation)

---

## CI/CD Pipeline Jobs

| CI Job | Command | What It Verifies |
| :--- | :--- | :--- |
| **`test` — Lint** | `ruff check apps services tests --select E9,F63,F7,F82` + `"pytest" in sys.modules` ban | Python syntax/undefined-name checks and forbidding `sys.modules` test-mode sniffing |
| **`test` — Unit & Security** | `bash scripts/run_all_tests.sh --unit` | 5 suites (fails on empty collection / exit code `5`): `tests/security` (20), Backend (288), Repo-scanner (62), Docker-tester unit (164), App-router (11) |
| **`test` — Compose** | `docker compose --env-file ci.env -f docker-compose*.yml config -q` | Validates both dev and prod Compose files |
| **`migrations-check`** | `alembic -c alembic.ini upgrade head && alembic -c alembic.ini check` | Verifies clean PostgreSQL 16 migration upgrade and ORM schema parity |
| **`web-checks`** | `cd apps/web && npm run lint && npx tsc --noEmit && npm test -- --run && npm run build` | ESLint, TypeScript check, 27 Vitest suites (160 tests; `vitest.setup.ts` stubs `global.fetch`), Next.js 16 build (30 routes) |
| **`build-images`** | `docker build` + container boot/import smoke tests | `backend`, `web` (`apps/web/Dockerfile`), `app-router`, `docker-tester`, `analyzer-sandbox` |
| **`integration`** | `cd services/docker-tester && python -m pytest tests/integration -v` | 10 live Docker sandbox and build → test → deploy integration tests |
| **`deploy`** | Serialized SSH deploy (`concurrency: production-deploy`) | Runs `init-migrate`, `up -d --no-build`, `/healthz` + `/readyz` checks, and automatic `.last_good_sha` rollback on failure |

---

## Running Suites Locally

```bash
# Run all 5 Python unit & security suites (including app-router)
bash scripts/run_all_tests.sh --unit

# Run with verbose output or stop on first failure
bash scripts/run_all_tests.sh --unit --verbose --failfast

# Run frontend checks
cd apps/web && npx tsc --noEmit && npm test -- --run && npm run build

# Run live Docker integration tests (requires running Docker daemon + sandbox image).
# Not on the production server: this builds production's image tag and starts containers next to the live ones.
docker build -f Dockerfile.sandbox -t agentcloud-analyzer-sandbox:latest .
cd services/docker-tester && ../../.venv/bin/python -m pytest tests/integration -v
```

---

## Security Regression Suites

| Test File | Scope |
| :--- | :--- |
| `tests/security/test_security_guardrails.py` | 20 end-to-end guardrail scenarios (`.env` blocking, path traversal, symlinks, shell injection, prompt delimiters, secret redaction, budgets, cross-tenant access) |
| `apps/backend/tests/security/test_p0_remediation.py` | P0 launch blockers (GitHub installation ownership, Dockerfile guardrails, no `pickle`, git clone hardening, no `host-gateway`, single-use reset tokens) |
| `apps/backend/tests/security/test_p1_remediation.py` | P1 hardening (session record ownership, JWT revocation, `X-Forwarded-For` trust, SSRF webhook guard, `gcm2:` AAD binding, SSE redaction) |
| `apps/backend/tests/security/test_phase4_integrity.py` | Cryptographic workspace hash binding, 15m approval expiry, and automated rollback (`FAILED_ROLLED_BACK`) |
| `apps/backend/tests/security/test_phase5_audit_logging.py` | Hash-chained `security_audit_events` tamper detection, `PolicyEngine` audit emission, and `/api/admin/security-audit` endpoints |
| `apps/backend/tests/test_cross_user_isolation.py` | Cross-user deployment visibility isolation |
| `apps/web/__tests__/urlSafety.test.ts` | Login `?next=` XSS and open-redirect sanitization |
| `apps/web/__tests__/components/SecurityAuditPanel.test.tsx` | Admin Security Audit UI viewer and chain integrity banner |

---

## Related Documentation

- [Contributing Guide](../../CONTRIBUTING.md)
- [Production Security Hardening](../security/hardening.md)
- [README](../../README.md)
- [Back to Top](#testing--cicd-verification-guide)
