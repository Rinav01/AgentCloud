# Step 4 Report: Control-Plane Hardening

## Summary
- **Host-only `__Host-` cookies** (`apps/backend/session_auth.py`, `apps/backend/main.py`):
  - Prefixed control-plane session and OAuth state cookies with `__Host-` when `COOKIE_SECURE` is enabled, with `Path=/`, `HttpOnly`, `SameSite=Lax`, and no `Domain` attribute.
- **Same-site Origin/Referer & CSRF guard** (`apps/backend/main.py`):
  - Replaced `allow_origin_regex` wildcard CORS with explicit `CONTROL_PLANE_HOST` and local dev origins only (`allow_credentials=True`).
  - Added `control_plane_origin_and_csrf_guard` middleware rejecting any state-changing request (`POST`/`PUT`/`PATCH`/`DELETE`) whose `Origin` or `Referer` belongs to a deployed app subdomain (`.<APPS_DOMAIN>`), and enforcing double-submit `X-CSRF-Token` validation (`GET /auth/csrf`) for cookie-authenticated requests.
- **Abuse controls & kill switch** (`apps/backend/deployment_routes.py`, `services/app-router/src/router.py`):
  - Added `POST /deployments/{deployment_id}/suspend` to suspend/unsuspend any slug immediately at `app-router`.
  - `app-router` strips `Domain=` from all upstream `Set-Cookie` headers, enforces per-IP/per-app rate limits and concurrent connection caps, logs route audit events, and includes a "Report abuse" link on friendly error pages.

## Verification
- `PYTHONPATH=apps/backend .venv/bin/pytest apps/backend/tests/test_control_plane_hardening.py apps/backend/tests/test_slugs.py -q`: **7 passed**.
