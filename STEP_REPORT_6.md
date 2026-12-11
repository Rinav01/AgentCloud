# Step 6 Report: Self-Checks and Diagnostics

## Summary
- Added `apps/backend/routing_diagnostics.py` implementing:
  - Startup and scheduled (every 5 minutes) wildcard ingress self-check (`https://<random-slug>.<APPS_DOMAIN>/` expecting `app-router`'s friendly 404) with exact failing-layer classification (`dns_missing`, `certificate_error`, `tunnel_down`, `router_down`, `wrong_service_port`).
  - Control-plane isolation check (`https://<CONTROL_PLANE_HOST>/` must not be captured by the wildcard router).
  - Edge HTML integrity check comparing `127.0.0.1:8081` vs public `https://<slug>.<APPS_DOMAIN>/` to detect Cloudflare Rocket Loader, Auto Minify, Email Obfuscation, or `/cdn-cgi/rum` beacon injection.
- Added admin endpoints in `apps/backend/routers/admin_routes.py`:
  - `GET /api/admin/diagnostics/routing`
  - `GET /api/admin/routes`
  - `POST /api/admin/routes/{slug}/suspend`
  - `DELETE /api/admin/routes/{slug}`
- Added `apps/web/app/admin/routes/page.tsx` for operators to view diagnostics, inspect active routes, suspend/resume slugs, and delete routes.

## Verification
- `PYTHONPATH=apps/backend .venv/bin/pytest apps/backend/tests/test_routing_diagnostics.py -q`: **1 passed**.
