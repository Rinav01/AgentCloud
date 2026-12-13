# AgentCloud API Reference Guide

This document provides a comprehensive reference for the AgentCloud REST and SSE APIs exposed by `apps/backend` (default: `http://localhost:8000`).

Interactive OpenAPI documentation is always available when the backend server is running:
- **Swagger UI**: `http://localhost:8000/docs`
- **ReDoc**: `http://localhost:8000/redoc`

---

## 1. Authentication (`/api/auth`)

### `POST /api/auth/register`
Create a new user account.

**Request Body:**
```json
{
  "email": "developer@example.com",
  "username": "developer",
  "password": "SecurePassword123!"
}
```

**Response (`201 Created`):**
```json
{
  "id": "c1f73b64-162e-4b6e-a342-9f3796fcfc25",
  "email": "developer@example.com",
  "username": "developer",
  "is_active": true,
  "created_at": "2026-10-18T12:00:00Z"
}
```

---

### `POST /api/auth/login`
Authenticate user credentials and receive JSON Web Tokens.

**Request Body:**
```json
{
  "username_or_email": "developer@example.com",
  "password": "SecurePassword123!"
}
```

**Response (`200 OK`):**
```json
{
  "access_token": "eyJhbGciOi...",
  "refresh_token": "eyJhbGciOi...",
  "token_type": "bearer",
  "expires_in": 86400
}
```

---

### `POST /api/auth/refresh`
Exchange a valid refresh token for a fresh access token.

**Request Body:**
```json
{
  "refresh_token": "eyJhbGciOi..."
}
```

---

### `GET /api/auth/me`
Retrieve user profile for the bearer token.

**Headers:**
`Authorization: Bearer <access_token>`

---

## 2. User Profile (`/api/users`)

### `GET /api/users/me`
Retrieve currently authenticated user.

### `PATCH /api/users/me`
Update profile details (username, email, or password).

**Request Body:**
```json
{
  "username": "new_username",
  "email": "new_email@example.com",
  "password": "OptionalNewPassword!"
}
```

---

## 3. Projects Management (`/api/projects`)

### `POST /api/projects`
Create a new project.

**Request Body:**
```json
{
  "name": "E-Commerce Microservices",
  "slug": "ecommerce-microservices",
  "description": "Core checkout and catalog backend services"
}
```

**Response (`201 Created`):**
```json
{
  "id": "97e0eb37-c7bc-4959-994c-83b32c69b2d8",
  "user_id": "c1f73b64-162e-4b6e-a342-9f3796fcfc25",
  "name": "E-Commerce Microservices",
  "slug": "ecommerce-microservices",
  "description": "Core checkout and catalog backend services",
  "status": "ACTIVE",
  "created_at": "2026-10-18T12:05:00Z",
  "updated_at": "2026-10-18T12:05:00Z"
}
```

### `GET /api/projects`
List all projects belonging to the authenticated user.

### `GET /api/projects/{project_id}`
Retrieve details for a specific project.

### `PATCH /api/projects/{project_id}`
Update project title, description, slug, or status.

### `DELETE /api/projects/{project_id}`
Delete a project and cascade-delete its registered repositories.

---

## 4. Repositories Management (`/api/projects/{id}/repositories`, `/api/repositories`)

### `POST /api/projects/{project_id}/repositories`
Register a repository under an existing project.

**Request Body:**
```json
{
  "name": "catalog-api",
  "full_name": "org/catalog-api",
  "clone_url": "https://github.com/org/catalog-api.git",
  "html_url": "https://github.com/org/catalog-api",
  "default_branch": "main",
  "is_private": true,
  "repository_type": "single_project",
  "application_type": "backend",
  "detected_languages": ["python"]
}
```

### `GET /api/projects/{project_id}/repositories`
List all repositories linked to the specified project.

### `GET /api/repositories/{repository_id}`
Fetch detailed metadata for a registered repository.

### `PATCH /api/repositories/{repository_id}`
Update repository metadata, branch, application type, or detected languages.

### `DELETE /api/repositories/{repository_id}`
Remove a repository from a project.

---

## 5. GitHub Integration (`/github`)

### `GET /github/setup`
Query params: `installation_id`, `setup_action` (optional).
Validates GitHub App installation and redirects to the frontend with an active session ID.

### `GET /github/repositories?session_id={session_id}`
Lists authorized repositories for the connected GitHub session.

### `GET /github/token?session_id={session_id}`
Generates an ephemeral GitHub App installation token.

### `POST /github/analyze`
Clones repository directly inside an isolated sandbox container and runs the deep inspection engine.

**Request Body:**
```json
{
  "session_id": "session-xyz",
  "repository_id": 123456789
}
```

**Response:**
Returns full `DeploymentReadinessAnalysis` schema.

---

## 6. AI Remediation Engine (`/remediate`)

### `POST /remediate/{sandbox_id}`
Trigger an asynchronous AI remediation job inside the specified sandbox container.

**Request Body:**
```json
{
  "sandbox_id": "sbx-cnt-12345",
  "issues": [
    {
      "id": "DOCKERFILE_MISSING",
      "severity": "error",
      "deployment_blocking": true,
      "component": "backend",
      "message": "Missing Dockerfile in root",
      "resolution": {
        "type": "auto_generate",
        "agent_allowed": true,
        "target_path": "Dockerfile"
      }
    }
  ],
  "analysis": { ... }
}
```

### `GET /remediate/{sandbox_id}/status`
Check execution state (`QUEUED`, `RUNNING`, `SUCCESS`, `FAILED`).

### `GET /remediate/{sandbox_id}/result`
Retrieve the complete remediation outcome, actions taken, and generated files.

### `GET /remediate/{sandbox_id}/changes`
Retrieve summary of files modified, total insertions, deletions, and unified git diff patch.

---

## 7. Sandbox Observability (`/sandboxes`)

### `GET /sandboxes/{sandbox_id}`
Returns snapshot of sandbox lifecycle state, container ID, and memory/CPU limits.

### `GET /sandboxes/{sandbox_id}/metrics`
Returns instantaneous CPU usage, memory consumption, and I/O rates.

### `GET /sandboxes/{sandbox_id}/processes`
Returns list of active processes inside the container (PID, command, user, memory %).

### `GET /sandboxes/{sandbox_id}/logs`
Returns structured timestamped logs generated by the sandbox.

### `GET /sandboxes/{sandbox_id}/timeline`
Returns audit log of all lifecycle state transitions with UTC timestamps.

### `GET /sandboxes/{sandbox_id}/security`
Returns container security posture report (non-privileged status, network policy, socket mounts).

### `GET /sandboxes/{sandbox_id}/events`
Server-Sent Events (SSE) stream emitting real-time telemetry updates.

> `{sandbox_id}` also accepts a deployment ID or a `ctr-<container_id>` value. For a running
> deployment the backend answers from the live container (`live_container_inspector.py`):
> `/metrics?history=true&limit=N` returns `[{t, state, cpu, mem_mb, mem_pct, pids, net_rx_kb, net_tx_kb}]`,
> `/processes` returns `{processes: [{pid, name, cmd, cpu, mem_mb, state}]}`,
> `/security` returns `{controls: [{key, label, detail, active}]}`, and `/logs` returns `{logs: [...]}`.

---

## 8. Deployment Management (`/deployments`)

### `POST /deployments`
Queue an asynchronous deployment task.

**Request Body:**
```json
{
  "session_id": "session-xyz",
  "repository_id": 123456789
}
```

### `GET /deployments/{deployment_id}`
Get deployment state (for example `QUEUED`, `SCANNING`, `AWAITING_SECRETS`, `RUNNING`, `FAILED`) and step logs.
For a running container the response is enriched with live data: `state` becomes `RUNNING`,
`sandbox_id` is `ctr-<container_id>`, `last_test_result` includes `port`, `probe_status`,
`probe_latency_ms`, `probe_target`, `bind_address` and recent container logs, and
`deployment_handle` includes `container_id`, `container_name`, `port` and `url`.
The response also contains `scan_report.raw_analysis` (components, database, environment).

### `POST /deployments/{deployment_id}/secrets`
Body `{"values": {"KEY": "value"}}`. Returns key names only: `{keys, missing, state}`.
When the app is already running, `url` (the public link) is also returned.
Requires `SECRETS_ENCRYPTION_KEY` to be configured, otherwise it returns 503.

---

## 9. Platform Observability (`/observability`)

Intended for platform administrators. These routes proxy docker-tester.

### `GET /observability/server?history=true&limit=60`
Returns `{timestamp, host_history[], components_history{}, latest_components{}}`. Host samples have
`cpu_percent`, `cpu_cores`, `memory_*`, `disk_*` and `load_*`. Component samples have `role`, `status`,
`cpu_percent`, `memory_mb`, `pids`, `net_rx_kb` and `net_tx_kb`.

### `GET /observability/components/{name}/processes`
Returns `{name, processes: [{pid, command, cpu_percent, status}]}` for one container.

> **Security note:** `/observability/*` and `/api/admin/*` routes strictly require a DB-backed administrator session (`User.is_superuser = true`). See [Observability Guide](../guides/observability.md).

---

## 10. Administration & Security Audit (`/api/admin`)

All endpoints require an authenticated administrator (`require_admin_user`).

| Method & Path | Query / Body | Description |
| :--- | :--- | :--- |
| `GET /api/admin/users` | — | List registered users with project counts and active status. |
| `PATCH /api/admin/users/{user_id}/status` | `{"is_active": bool}` | Activate or deactivate a user account (admins cannot deactivate themselves). |
| `GET /api/admin/sandboxes` | — | Aggregate live Docker container metrics and active deployments. |
| `GET /api/admin/llm-usage` | — | AI remediation call counts, token totals, and estimated cost. |
| `GET /api/admin/security-audit` | `?limit=100&decision=BLOCK&action=...` | List hash-chained `security_audit_events` rows. |
| `GET /api/admin/security-audit/verify` | — | Recompute SHA-256 chain integrity (`{intact, checked_count, error}`). |

### Auth & Profile Security Notes

- `POST /api/auth/forgot-password` never returns `reset_token` or `reset_url` in HTTP JSON; reset tokens are single-use (bound to current password-hash fingerprint `pwh`) and `POST /api/auth/reset-password` revokes all prior JWTs for that user.
- `PATCH /api/users/me` requires `current_password` when changing `email` or `password` (minimum 8 characters) and revokes prior JWTs on password change.

---

## Related Documentation

- [README](../../README.md)
- [Production Security Hardening](../security/hardening.md)
- [Observability Guide](../guides/observability.md)
- [System Architecture Overview](../architecture/overview.md)
