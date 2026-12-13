# Security Policy

## Table of Contents

- [Supported Versions](#supported-versions)
- [Reporting a Vulnerability](#reporting-a-vulnerability)
- [Security Architecture Summary](#security-architecture-summary)
- [Related Documentation](#related-documentation)

---

## Supported Versions

| Version / Branch | Security Updates |
| :--- | :--- |
| `main` (latest production) | Supported |
| Historical branches / snapshots | Unsupported |

---

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

1. Report privately via GitHub Security Advisories (or email the platform maintainers directly).
2. Include a clear description of the issue, reproduction steps, affected component/route, and potential impact.
3. We acknowledge security reports within **48 hours** and coordinate disclosure once a fix is verified.

---

## Security Architecture Summary

AgentCloud enforces defense-in-depth across every layer of untrusted code analysis, building, and hosting:

| Layer | Control |
| :--- | :--- |
| **Docker Socket Boundary** | Only `docker-tester` mounts `/var/run/docker.sock`; backend, worker, frontend, Traefik, and user apps do not. |
| **Container Isolation** | User apps & migrations run non-root (`10001:10001`), `cap_drop=["ALL"]`, `no-new-privileges:true`, strict CPU/memory/PID limits, zero `host-gateway` access, and per-tenant isolated bridges with `DOCKER-USER` + `INPUT` egress filtering. |
| **AI Agent Guardrails** | Fail-closed `PolicyEngine` and `SecretRedactor` bundled in production Docker images; every tool decision is logged to a structured audit trail. |
| **Secrets & Cryptography** | User secrets encrypted with AES-256-GCM bound to `deployment_id:key` AAD (`gcm2:`); single-use password reset tokens; Redis-backed JWT revocation on logout/password reset. |
| **Deployment Integrity** | SHA-256 workspace artifact hashing, 15-minute approval expiry, pre-deploy TOCTOU verification, and automated rollback (`FAILED_ROLLED_BACK`). |
| **Tamper-Resistant Audit Log** | Append-only `security_audit_events` table with SHA-256 `prev_hash`/`entry_hash` chaining and admin verification endpoint (`GET /api/admin/security-audit/verify`). |

---

## Related Documentation

- [Production Security Hardening & Controls](docs/security/hardening.md)
- [System Architecture Overview](docs/architecture/overview.md)
- [Production Deployment Runbook](infrastructure/deployment/README.md)
- [Back to Top](#security-policy)
