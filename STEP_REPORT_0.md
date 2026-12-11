# Step 0 Report: Understand and Remove the Old Approach

## Summary
- Documented the previous path-prefix routing architecture, why it broke Next.js hydration and isolated apps, and the target subdomain-based architecture in `ARCHITECTURE.md`.
- Deleted `services/docker-tester/src/app_proxy.py` and `services/docker-tester/tests/unit/test_app_proxy.py` (all `<script data-agentcloud-subpath="...">` injection, `window.__AGC_SUBPATH_PATCHED__` monkey-patching, and HTML/CSS/URL/cookie rewriting).
- Removed `APPS_ROUTING_MODE=pathprefix` and `Referer`-based routing from `services/docker-tester/src/app_runtime.py`, `services/docker-tester/src/settings.py`, `apps/backend/config.py`, `apps/web/components/deployment/ProjectWorkspaceHeader.tsx`, `apps/web/app/projects/[id]/live/page.tsx`, and `.env`/`.env.example`.
- Added `apps/web/app/apps/[slug]/[[...path]]/route.ts` to serve HTTP `301` redirects from `/apps/<slug>/<path>` to `https://<slug>.<APPS_DOMAIN>/<path>` preserving query strings.

## Verification
- `PYTHONPATH=services/docker-tester/src .venv/bin/pytest services/docker-tester/tests/unit/test_runtime_and_builder.py services/docker-tester/tests/unit/test_api.py -q`: **25 passed**.
- Rebuilt `docker-tester` (`docker compose up -d --build docker-tester`).
- Verified `GET http://127.0.0.1:8080/apps/paypal-9e4dfa/command-center?foo=1` (`Host: agentcloud.kiitroboticsociety.in`) returns `301 Moved Permanently` -> `Location: https://paypal-9e4dfa.kiitroboticsociety.in/command-center?foo=1`.
- Verified `GET http://127.0.0.1:8080/` (`Host: paypal-9e4dfa.kiitroboticsociety.in`) returns unmodified HTML with 0 occurrences of `data-agentcloud-subpath`.
