# Cloudflare Tunnel Ingress Guide

This guide explains how to expose an AgentCloud control plane and wildcard user applications (`*.<APPS_DOMAIN>`) behind Cloudflare Tunnel (`cloudflared`) without opening inbound ports 80/443 on the host firewall.

## Table of Contents

- [Ingress Topology](#ingress-topology)
- [1. Verify Local Origins](#1-verify-local-origins)
- [2. Install & Connect `cloudflared`](#2-install--connect-cloudflared)
- [3. Configure Public Hostnames](#3-configure-public-hostnames)
- [4. Live Verification](#4-live-verification)
- [Operational Guardrails](#operational-guardrails)
- [Related Documentation](#related-documentation)

---

## Ingress Topology

```mermaid
flowchart LR
    User["End User / Browser"] -->|"HTTPS (Cloudflare Edge TLS)"| CF["Cloudflare Zero Trust Tunnel"]
    CF -->|"Control Plane Host"| Web["Next.js Web App<br/>127.0.0.1:3000"]
    CF -->|"/api/* or API Host"| API["FastAPI Backend<br/>127.0.0.1:8000"]
    CF -->|"*.APPS_DOMAIN"| Router["Dedicated App Router<br/>127.0.0.1:8081"]
    Router -->|"Tenant Bridge"| App["User App Container"]
```

---

## 1. Verify Local Origins

Confirm local services respond cleanly on loopback before routing public traffic:

```bash
curl -fsS http://127.0.0.1:8000/healthz
curl -fsS http://127.0.0.1:8000/readyz
curl -fsSI http://127.0.0.1:3000/
```

---

## 2. Install & Connect `cloudflared`

```bash
# Install official Cloudflare package on Debian/Ubuntu
sudo mkdir -p --mode=0755 /etc/apt/keyrings
curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg | sudo tee /etc/apt/keyrings/cloudflare-main.gpg >/dev/null
echo "deb [signed-by=/etc/apt/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared $(lsb_release -cs) main" | sudo tee /etc/apt/sources.list.d/cloudflared.list
sudo apt-get update && sudo apt-get install -y cloudflared

# Store tunnel connector token securely (mode 0600, never in git)
sudo mkdir -p /etc/cloudflared
echo "<YOUR_TUNNEL_TOKEN>" | sudo tee /etc/cloudflared/token >/dev/null
sudo chmod 600 /etc/cloudflared/token

# Enable systemd service
sudo cloudflared service install "$(cat /etc/cloudflared/token)"
sudo systemctl enable --now cloudflared
```

---

## 3. Configure Public Hostnames

In **Cloudflare Zero Trust → Networks → Connectors → Cloudflare Tunnels → Public Hostnames**, register:

| Hostname | Service Type | Local Origin | Purpose |
| :--- | :---: | :--- | :--- |
| `<PLATFORM_DOMAIN>` | `HTTP` | `http://127.0.0.1:3000` | Next.js Control Plane UI (proxies `/api/*` internally) |
| `*.<APPS_DOMAIN>` | `HTTP` | `http://127.0.0.1:8081` | Dedicated App Router for deployed user apps |

> [!IMPORTANT]
> Host `*.<APPS_DOMAIN>` on a **separate registrable domain (eTLD+1)** from `<PLATFORM_DOMAIN>` to eliminate cross-subdomain cookie tossing.

---

## 4. Live Verification

```bash
curl -fsSI https://<PLATFORM_DOMAIN>/
curl -fsS  https://<PLATFORM_DOMAIN>/healthz
```

---

## Operational Guardrails

- Never commit `/etc/cloudflared/token` or `CLOUDFLARE_TUNNEL_TOKEN` to git or paste them in logs.
- Never run `docker compose down -v` in production (it destroys Postgres and Redis persistent volumes).
- Set `TRUSTED_PROXY_CIDRS` if `cloudflared` forwards traffic from a non-loopback proxy address so IP rate limiting reads the real client IP safely.

---

## Related Documentation

- [Production Deployment Runbook](../../infrastructure/deployment/README.md)
- [System Architecture Overview](../architecture/overview.md)
- [Production Security Hardening](../security/hardening.md)
- [Back to Top](#cloudflare-tunnel-ingress-guide)
