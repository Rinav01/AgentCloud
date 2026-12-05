# Step 2 Report: Slugs and Lifecycle

## Summary
- Added `apps/backend/slugs.py` with:
  - DNS-safe slug validation (`[a-z0-9-]`, max 63 chars, no `xn--` prefix, no internal names, configurable `RESERVED_SLUGS` in `apps/backend/config.py`).
  - `SlugRegistry` enforcing a 24-hour cool-down after deployment deletion (`mark_deleted`, `check_availability`).
  - `apply_live_url_env_vars()` automatically setting app origin/URL env vars (`AEGIS_APP_ORIGIN`, `NEXTAUTH_URL`, `PUBLIC_URL`, `APP_URL`, etc.) to `https://<slug>.<APPS_DOMAIN>` when unset or loopback, never overwriting explicit user values and emitting warnings if they differ.
- Added `GET /deployments/slugs/check` and `PATCH /deployments/{deployment_id}/slug` in `apps/backend/deployment_routes.py`, and wired `slug_registry.mark_deleted(deployment.slug)` on deletion.
- Updated `AppDeployer.deploy()` in `services/docker-tester/src/app_runtime.py` to probe the replacement `-next` container's port before swapping routes in `app-router` and removing the old container (rolling back automatically if the new container fails).

## Verification
- `apps/backend/tests/test_slugs.py`: **4 passed**.
- `services/docker-tester/tests/unit/test_runtime_and_builder.py`: **15 passed**.
- Live `GET /deployments/slugs/check` on `127.0.0.1:8000`:
  - `slug=agentcloud` -> `available: false` (reserved)
  - `slug=my-custom-app` -> `available: true`, `url: https://my-custom-app.kiitroboticsociety.in`
