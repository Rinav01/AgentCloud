# Step 1 Report: Dedicated App Router on 127.0.0.1:8081

## Summary
- Implemented a dedicated async reverse proxy (`services/app-router/`) using `aiohttp` listening on `127.0.0.1:8081` (`APPS_ROUTER_BIND`) with an internal-only control API on port `8082`.
- Documented the architectural justification over Traefik/Caddy in `DECISIONS.md` (Decision #11).
- Added `app-router` service to `docker-compose.yml` and wired `AppDeployer` (`deploy`, `stop`, `start`, `remove`) in `services/docker-tester/src/app_runtime.py` to push live route updates to `app-router`.
- Implemented:
  - Host-based routing (`<slug>.<APPS_DOMAIN>`) and strict control-plane host isolation (`CONTROL_PLANE_HOST` and multi-level subdomains return 404).
  - Friendly branded 404 / 502 / 504 / 429 / 403 HTML pages with request ID, control-panel link, and "Report abuse" link.
  - WebSocket and SSE (`text/event-stream`) unbuffered passthrough with 25-second idle ping/keepalive (`: keepalive\n\n`).
  - 90-second upstream timeout, 100 MB request body cap, byte-for-byte unmodified bodies (`auto_decompress=False`), `Set-Cookie` `Domain=` stripping, and conditional `X-Content-Type-Options` / `Referrer-Policy` headers.
  - Automatic route table rebuild from `docker-tester` (`GET /apps`) on startup.

## Verification
- `services/app-router/tests/test_router.py`: **7 passed** inside `agentcloud-app-router` container.
- Live `curl` against `http://127.0.0.1:8081/`:
  - `Host: paypal-213c02.kiitroboticsociety.in` `/` -> `200 OK`, `/command-center` -> `200 OK`, `/api/system/status` -> `200 OK` (`database.ok: true`, `paypal.connected: true`, `ai.connected: true`).
  - `Host: no-such-app.kiitroboticsociety.in` `/` -> `404` branded page.
  - `Host: agentcloud.kiitroboticsociety.in` `/` -> `404` (never served by app router).
