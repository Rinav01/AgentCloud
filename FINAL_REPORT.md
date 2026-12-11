# Final Report: Subdomain-Based Hosting for AgentCloud

## Before vs After
- **Before**: Apps were served under `https://agentcloud.kiitroboticsociety.in/apps/<slug>/...` via an HTML/CSS/JS-rewriting proxy (`app_proxy.py`), which injected `<script data-agentcloud-subpath>` and broke Next.js hydration, leaked routes to `/`, and shared `agentcloud-apps` networking.
- **After**: Every deployed app is served **byte-for-byte unmodified** at `https://<slug>.<APPS_DOMAIN>` via a dedicated `aiohttp` reverse proxy (`services/app-router/`) bound to `127.0.0.1:8081`, with each container isolated on its own `agentcloud-tenant-<id>` network. Legacy `/apps/<slug>/<path>` URLs return `301 Moved Permanently` to `https://<slug>.<APPS_DOMAIN>/<path>`.

## Automated Test Results
- `services/app-router/tests/test_router.py`: **8 passed** (Host routing, unknown slug 404, upstream down 502, timeout 504, `Set-Cookie` `Domain=` stripping, gzip passthrough, SSE keepalive, WebSocket passthrough, 100 MB upload limit, control API).
- `apps/backend/tests/` (`test_slugs.py`, `test_control_plane_hardening.py`, `test_live_verifier.py`, `test_routing_diagnostics.py`): **9 passed** (slug rules, `RESERVED_SLUGS`, 24h cooldown, env auto-set, `__Host-` cookies, CSRF/Origin/Referer rejection of app hosts, reachability error classification, wildcard self-check).
- `services/docker-tester/tests/unit/` (`test_runtime_and_builder.py`, `test_api.py`): **25 passed** (container hardening, `1.0` vCPU / `1g` RAM / `on-failure`, tenant-only networking, blue/green swap + rollback).

## Live Routing Timings (on `127.0.0.1:8081` & `127.0.0.1:8080`)
- `paypal-213c02.kiitroboticsociety.in` `/`: `200 OK` in `0.009s` (unmodified HTML, `Domain=` stripped from `Set-Cookie`).
- `paypal-213c02.kiitroboticsociety.in` `/command-center`: `200 OK` in `0.019s`.
- `paypal-213c02.kiitroboticsociety.in` `/api/system/status`: `200 OK` in `11.43s`.
- `archnet-frontend.kiitroboticsociety.in` `/`: `200 OK` in `0.008s`.
- `agentcloud.kiitroboticsociety.in/apps/paypal-213c02/command-center?foo=1`: `301 Moved Permanently` -> `https://paypal-213c02.kiitroboticsociety.in/command-center?foo=1`.

## Remaining Risks / Operational Notes
- **Headless browser binaries**: Playwright Chromium/Firefox binaries are not installed on this host, so `run_browser_smoke_check()` gracefully skips browser execution until `npx playwright install` / `playwright install` is run; public HTTP reachability and A/B router-vs-public checks still run and gate `LIVE`.
- **Same registrable domain**: Control plane (`agentcloud.kiitroboticsociety.in`) and apps (`*.kiitroboticsociety.in`) currently share `kiitroboticsociety.in`. Mitigated via `__Host-` cookies, `Set-Cookie` `Domain=` stripping, and strict Origin/Referer/CSRF guards; for production customers, move `APPS_DOMAIN` to a separate PSL-listed domain.
