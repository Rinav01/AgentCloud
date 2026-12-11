# AgentCloud Deployment & Routing Architecture

## 1. Previous Architecture (Path-Prefix Hosting — Deprecated)

Previously, AgentCloud served deployed user applications under a shared hostname (`https://agentcloud.kiitroboticsociety.in/apps/<slug>/...`) using `APPS_ROUTING_MODE=pathprefix`:

1. **Ingress (`cloudflared` -> Traefik `:8080`)**:
   - All traffic for `agentcloud.kiitroboticsociety.in` entered via Cloudflare Tunnel to Traefik on `:8080`.
   - Traefik polled `docker-tester:9999/traefik/dynamic` every 5 seconds for dynamic HTTP routes.
2. **Subpath-Rewriting Proxy (`services/docker-tester/src/app_proxy.py`)**:
   - Traefik rewrote `/apps/<slug>/<path>` to `/proxy/<slug>/<path>` on `docker-tester:9999`.
   - `app_proxy.py` forwarded the request back through Traefik (`<slug>.internal.agentcloud`) to `app-<slug>:<port>`.
   - On `text/html` and `text/css` responses, `app_proxy.py` rewrote root-relative attributes (`href="/..."`, `src="/..."`, `action="/..."`), CSS `url(/...)`, `Location` redirects, and `Set-Cookie` `Path=/`, and injected `<script data-agentcloud-subpath="<slug>">` (`window.__AGC_SUBPATH_PATCHED__`) to monkey-patch `history.pushState`, `history.replaceState`, `fetch`, `XMLHttpRequest`, `EventSource`, and `<a>` click handlers.
   - A `Referer`-header fallback router attempted to catch root-relative assets (`/_next/*`, `/api/*`, etc.) that escaped `/apps/<slug>`.

### Why Path-Prefix Hosting Failed

- **Framework Hydration Breakage**: Next.js (App Router / Turbopack), React Router, and SPAs expect to own `/` (or a compile-time `basePath`). Mutating `href`/`src` in SSR HTML and monkey-patching `history`/`fetch` at runtime causes hydration mismatches, broken chunk/RSC resolution, and stalled client state.
- **Cross-App & Control-Plane Collisions**: Root-relative paths (`/_next/*`, `/api/*`, `/`) collided across deployed apps and could hijack the control plane itself.
- **Shared Network Exposure**: Containers were attached to a shared `agentcloud-apps` Docker bridge network.

---

## 2. Target Architecture (Subdomain-Based Hosting)

Every deployed app is served byte-for-byte unmodified at its own single-level subdomain (`https://<slug>.<APPS_DOMAIN>`):

```
Browser
  │
  ├── https://agentcloud.kiitroboticsociety.in ──► cloudflared ──► localhost:8080 (Control Plane / Traefik)
  │                                                                └─ /apps/<slug>/* -> 301 https://<slug>.<APPS_DOMAIN>/*
  │
  └── https://<slug>.kiitroboticsociety.in ─────► cloudflared ──► 127.0.0.1:8081 (Dedicated App Router)
                                                                   └─ Host: <slug>.<APPS_DOMAIN>
                                                                   └─ Container on agentcloud-tenant-<id>:<port>
```

### Core Invariants

1. **Zero Response Modification**: The platform never modifies user app response bodies and never injects scripts. Apps are served byte-for-byte unmodified at `/`.
2. **Host-Based Isolation**: Control plane (`CONTROL_PLANE_HOST=agentcloud.kiitroboticsociety.in`) and app hosts (`*.<APPS_DOMAIN>`, e.g. `*.kiitroboticsociety.in`) are strictly separated.
3. **Tenant Network Isolation**: Each app container attaches only to its own `agentcloud-tenant-<id>` network (plus its provisioned DB network if any), never a shared app network.
4. **Legacy Redirect**: `/apps/<slug>/<path>` on the control plane returns `301 Moved Permanently` to `https://<slug>.<APPS_DOMAIN>/<path>` (preserving query string).
