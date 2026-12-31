# Observability, Telemetry & Security Audit Guide

AgentCloud provides real-time host/container telemetry, SSRF-safe operational alerting, live SSE deployment log streaming, and a cryptographic Admin Security Audit viewer.

## Table of Contents

- [Telemetry & Alerting Architecture](#telemetry--alerting-architecture)
- [Observability Endpoints](#observability-endpoints)
- [Alerting & SSRF Protection](#alerting--ssrf-protection)
- [Admin Security Audit Viewer](#admin-security-audit-viewer)
- [Related Documentation](#related-documentation)

---

## Telemetry & Alerting Architecture

```mermaid
flowchart LR
    DT["docker-tester<br/>Container Stats & Health"] --> API["FastAPI Backend<br/>Observability & Alerting"]
    API --> PG[("PostgreSQL<br/>metric_samples, alert_events,<br/>security_audit_events")]
    API --> SSE["SSE Event Broker<br/>(SecretRedactor Scrubbed)"]
    API -->|"DNS/IP Validated<br/>No Redirects"| Hook["Webhook / SMTP Alert"]
    SSE --> UI["Next.js Dashboard<br/>/projects/[id] & /admin"]
```

---

## Observability Endpoints

| Endpoint | Access | Purpose |
| :--- | :--- | :--- |
| `GET /healthz` | Public | Liveness probe for load balancers and container healthchecks. |
| `GET /readyz` | Public | Readiness probe verifying PostgreSQL, Redis, and `docker-tester` connectivity. |
| `GET /metrics` | Admin / `METRICS_TOKEN` | Prometheus text exposition (`agentcloud_http_requests_total`, latency, in-flight, alerts, `agentcloud_deployments_by_state`). |
| `GET /deployments/{id}/stream` | Owner / Admin | Real-time SSE deployment stage updates and secret-redacted logs (cross-worker via Redis pub/sub). |
| `GET /api/admin/sandboxes` | Admin Only | Live container CPU, memory, PIDs, and state aggregation. |
| `GET /api/admin/llm-usage` | Admin Only | AI remediation token counts and estimated cost breakdown. |
| `GET /api/admin/security-audit` | Admin Only | Filterable hash-chained security audit events (`decision`, `action`, `limit`). |
| `GET /api/admin/security-audit/verify` | Admin Only | Cryptographic SHA-256 hash-chain verification across `security_audit_events`. |

---

## Alerting & SSRF Protection

- **Scheduled Beat Sweep:** Alert evaluation runs every 60s via Celery Beat task `evaluate_runtime_alerts` (`run_scheduled_alert_sweep()` in `apps/backend/services/alerting.py`) under a non-overlapping Redis lock — `GET /sandboxes/{id}/metrics` is strictly read-only.
- **Thresholds & Cooldown:** Evaluates CPU/memory/health thresholds with a 60-second per-target cooldown and persists `MetricSample` and `AlertEvent` rows.
- **SMTP STARTTLS & Auth:** `send_email_alert()` negotiates `EHLO` + `STARTTLS` (`SMTP_USE_TLS=true`) and authenticates with `SMTP_USERNAME`/`SMTP_PASSWORD` when configured.
- **SSRF-Validated Webhooks:** `validate_webhook_url()` blocks non-HTTP(S) schemes (HTTPS-only in production), resolves DNS, rejects loopback/RFC1918/link-local/reserved IPs, and uses a no-redirect HTTP opener.
- **Request-ID & Structured Logs:** `request_id_and_metrics_middleware` propagates `X-Request-ID` across responses and `JsonFormatter` (`apps/backend/logging_config.py`) attaches `request_id` while scrubbing secrets via `guardrails.secret_redactor.scrub_secrets`.
- **Automated PostgreSQL Backups:** `scripts/backup_postgres.sh` (and the optional `postgres-backup` Compose profile in `docker-compose.prod.yml`) writes gzip-verified dumps with configurable retention (`BACKUP_RETENTION_DAYS=14`).

---

## Admin Security Audit Viewer

Administrators (`User.is_superuser = true`) can open **`/admin` → Security Audit Log** to:
1. View real-time cryptographic chain integrity (`Audit Chain Intact` vs `Integrity Failure`).
2. Click **Verify Chain** to recompute SHA-256 `prev_hash → entry_hash` continuity on demand.
3. Filter events by policy decision (`ALLOW`, `BLOCK`, `REQUIRE_APPROVAL`) or action substring, and expand any row to inspect its `correlation_id`, hashes, and redacted JSON details.

---

## Related Documentation

- [Production Security Hardening](../security/hardening.md)
- [API Reference Guide](../api/README.md)
- [System Architecture Overview](../architecture/overview.md)
- [Back to Top](#observability-telemetry--security-audit-guide)
