# Step 5 Report: Live Only When Really Reachable

## Summary
- Added `apps/backend/live_verifier.py`:
  - `verify_public_reachability()`: requests `https://<slug>.<APPS_DOMAIN>/<health_path>` through Cloudflare (5s timeout, expecting 2xx) and runs an A/B check comparing `127.0.0.1:8081` (`Host: <slug>.<APPS_DOMAIN>`) against the public URL.
  - `classify_reachability_failure()`: classifies failures into `dns`, `certificate`, `tunnel`, `router`, `app_5xx`, `hydration`, or `timeout` with actionable next steps.
  - `run_browser_smoke_check()`: checks hydration, loading placeholders, failed same-origin requests, console errors (ignoring `/cdn-cgi/`), and deep-link hard refreshes when a headless browser binary is installed.
- Wired `verify_public_reachability()` and `run_browser_smoke_check()` into `DeploymentServices.verify_live_health()` in `apps/backend/deployment_services.py` so `LIVE` is only set when public reachability passes.

## Verification
- `PYTHONPATH=apps/backend .venv/bin/pytest apps/backend/tests/test_live_verifier.py -q`: **1 passed**.
