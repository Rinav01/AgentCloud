# Step 7 Report: Tests and Docs

## Summary
- Added 100 MB streaming upload test (`test_100mb_upload_limit_configured_and_large_payload_streamed`) to `services/app-router/tests/test_router.py`.
- Updated `README.md` with the subdomain ingress Mermaid diagram, configuration variables (`APPS_DOMAIN`, `APPS_ROUTER_BIND`, `CONTROL_PLANE_HOST`, `RESERVED_SLUGS`), Cloudflare zone checklist, and production domain-separation / Public Suffix List (PSL) guidance.
- Verified live routing across two independent deployed apps (`paypal-213c02.kiitroboticsociety.in` and `archnet-frontend.kiitroboticsociety.in`) on `127.0.0.1:8081` and legacy `/apps/<slug>/*` 301 redirects on `127.0.0.1:8080`.

## Verification
- `services/app-router/tests/test_router.py`: **8 passed**.
- `apps/backend/tests/` (`test_slugs.py`, `test_control_plane_hardening.py`, `test_live_verifier.py`, `test_routing_diagnostics.py`): **9 passed**.
- `services/docker-tester/tests/unit/` (`test_runtime_and_builder.py`, `test_api.py`): **25 passed**.
- Live `curl` checks:
  - `paypal-213c02.kiitroboticsociety.in` `/` -> `200` (`0.009s`), `/command-center` -> `200` (`0.019s`), `/api/system/status` -> `200` (`11.43s`).
  - `archnet-frontend.kiitroboticsociety.in` `/` -> `200` (`0.008s`).
  - `agentcloud.kiitroboticsociety.in/apps/paypal-213c02/command-center?foo=1` -> `301 Moved Permanently` -> `https://paypal-213c02.kiitroboticsociety.in/command-center?foo=1`.
