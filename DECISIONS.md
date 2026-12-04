# Architectural & Design Decisions (`DECISIONS.md`)

This document records the engineering decisions made while bringing AgentCloud to a demo-ready, end-to-end verified state.

1. **AES-256-GCM Secret Encryption (`apps/backend/stores.py`)**:
   - Upgraded `_Cipher` from Fernet (AES-128-CBC+HMAC) to **AES-256-GCM** (`cryptography.hazmat.primitives.ciphers.aead.AESGCM`) with random 96-bit nonces prefixed as `gcm1:<nonce_b64>:<ct_b64>`.
   - Kept a transparent legacy Fernet decrypt fallback only when reading pre-existing rows so existing database entries remain readable without losing user data, while all new writes use AES-256-GCM.
   - Keys are derived deterministically to 32 bytes from `SECRETS_ENCRYPTION_KEY` via SHA-256 if not already a 32-byte base64 key.

2. **Platform Secret Auto-Generation & App-Only Secret Prompts (`apps/backend/config.py`, `services/repo-scanner/analyzer/`)**:
   - Platform cryptographic keys (`JWT_SECRET_KEY`, `SESSION_SECRET`, `SECRETS_ENCRYPTION_KEY`) are never defaulted to hardcoded string literals and are never requested from end users. On first local run, missing platform keys are generated via `secrets.token_urlsafe` and stored in a gitignored `.agentcloud.runtime.secrets.json` file (`chmod 600`), while production requires explicit environment variables.
   - Internal/self-generatable target-app secrets (e.g., `SESSION_SECRET`, `JWT_SECRET`, `NEXTAUTH_SECRET`, `AUTH_SECRET`, `FLASK_SECRET_KEY`, `WEBHOOK_SECRET`, `ENCRYPTION_KEY`) detected during repo analysis are classified as `auto_generatable=True`, generated cryptographically server-side at deploy/test time if absent, and never block users in `AWAITING_SECRETS`.
   - Only external app-owned credentials (API keys, third-party OAuth secrets, external database URLs) are requested from users, each accompanied by plain-language descriptions and provider setup hints, encrypted per user + project/repo, and returned to clients strictly as masked previews (e.g. `••••1234`) with **no plaintext copy/reveal API**.

3. **Startup Env Validation (`apps/backend/env_validation.py`, `apps/web/lib/env.ts`)**:
   - Added Pydantic validation at backend startup and Zod schema validation on Next.js server/client config with clear human-readable diagnostics naming the exact variable and fix instructions.

4. **State Machine Compatibility (`apps/backend/deployment.py`, `apps/backend/deployment_state.py`)**:
   - Preserved existing `DeploymentState` enum values tested by existing CI suites while adding explicit `QUEUED`, `INSTALLING`, `HEALTH_CHECKING`, and `LIVE` states cleanly into `ALLOWED_TRANSITIONS`.
   - Enforced real HTTP 2xx health-check verification (with retries & timeout) before any deployment—demo or real—can transition into `LIVE`/`RUNNING`. Removed fake `_DemoDeployerAdapter` immediate-live shortcuts in favor of real sandbox/container build + HTTP probe verification using the prepared FastAPI demo fixture (`tests/fixtures/sample-fastapi-app`).

5. **Single Active Session Policy (`apps/backend/session_auth.py`, `apps/backend/stores.py`)**:
   - Enforced at most one active session per user server-side (`sid` claim in JWTs and `status="ACTIVE"|"CLOSED"` in `sessions`). Starting a new session closes prior sessions, cancels any associated active background pipeline tasks and SSE subscribers, purges transient session history/logs while keeping durable deployment records, and clears client caches cleanly.

6. **Per-Deployment Remediation Concurrency Lock & Real Timeline (`apps/backend/deployment.py`, `remediation_routes.py`)**:
   - Added per-deployment locks preventing duplicate concurrent remediation loops, capped at `MAX_REMEDIATION_ATTEMPTS = 3`.
   - Removed synthetic `_durable_remediation_result` mock diffs and frontend `RemediationOrbitStudio` / `DEMO_SANDBOX_TIMELINE` fake telemetry overlays so the UI strictly reflects live backend events, real diffs, and persisted remediation attempt timelines.

7. **Repository Selection Hygiene (`apps/web/app/projects/new/page.tsx`)**:
   - Removed any automatic selection (`formatted[0]`) and removed `DEMO_REPOS[0]` defaults across the wizard so every new deployment starts with zero repository selected and requires explicit confirmation of repository, branch, topology, and environment.

