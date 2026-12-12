# Contributing to AgentCloud

## Table of Contents

- [Development Setup](#development-setup)
- [Git & Branch Workflow](#git--branch-workflow)
- [Code & Security Standards](#code--security-standards)
- [Pre-PR Verification Checklist](#pre-pr-verification-checklist)
- [Related Documentation](#related-documentation)

---

## Development Setup

```bash
git clone <repo-url> && cd AgentCloud
cp .env.example .env
python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
(cd apps/web && npm ci)
./run.sh
```

---

## Git & Branch Workflow

1. **Sync `main` first:** Always start new work from an up-to-date `main` branch (`git checkout main && git pull origin main`).
2. **Create a focused feature branch:** Use prefixes `feat/`, `fix/`, `sec/`, `docs/`, or `chore/` (e.g., `sec/harden-webhook-ssrf`).
3. **Never commit secrets or local state:** `.env`, `*.pem`, `*.key`, `*.db`, `logs/`, and `.agentcloud.runtime.secrets.json` are gitignored and must never be committed.
4. **Keep commits atomic:** Write clear, imperative commit messages summarizing *why* the change was made.

---

## Code & Security Standards

| Area | Standard |
| :--- | :--- |
| **Backend (Python)** | Type-annotated FastAPI + SQLAlchemy 2.0 ORM; zero raw SQL string interpolation; fail-closed auth and `PolicyEngine` checks. |
| **Frontend (Next.js / TS)** | Strict TypeScript (`npx tsc --noEmit`), sanitized redirects (`sanitizeNextPath`), no `dangerouslySetInnerHTML`. |
| **Containers & Sandboxes** | Non-root `user`, `cap_drop=["ALL"]`, `no-new-privileges:true`, strict memory/CPU/PID caps, never inject `host-gateway`. |
| **Secrets & Logging** | Encrypt persisted user secrets via `SqlSecretStore` (`gcm2:` AAD); route logs/SSE payloads through `guardrails.secret_redactor`. |
| **Documentation** | Use repo-relative links only (never `file:///` or `/home/...` paths) and keep Mermaid diagrams/tables up to date. |

---

## Pre-PR Verification Checklist

Run all checks locally before opening a pull request:

```bash
# 1. Python lint
ruff check apps services tests guardrails --select E9,F63,F7,F82

# 2. All 4 Python unit & security suites
bash scripts/run_all_tests.sh --unit

# 3. Frontend typecheck, unit tests & production build
cd apps/web && npx tsc --noEmit && npm test -- --run && npm run build
```

---

## Related Documentation

- [README](README.md)
- [Testing & CI Guide](docs/guides/testing.md)
- [Security Policy](SECURITY.md)
- [Back to Top](#contributing-to-agentcloud)
