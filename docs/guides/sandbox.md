# Docker Sandbox & Container Isolation Guide

This guide documents how `services/docker-tester` isolates untrusted repositories during scanning, AI remediation, building, database migration, and live hosting.

## Table of Contents

- [Sandbox Lifecycle](#sandbox-lifecycle)
- [Container Hardening Profile](#container-hardening-profile)
- [Workspace & Filesystem Protections](#workspace--filesystem-protections)
- [Network & Egress Isolation](#network--egress-isolation)
- [Related Documentation](#related-documentation)

---

## Sandbox Lifecycle

```mermaid
flowchart LR
    Create["1. Create Sandbox<br/>Unique ID + Isolated Bridge<br/>+ Workspace Dir"] --> Clone["2. Clone Repo<br/>HTTPS GitHub Only<br/>GIT_CONFIG Auth + --"]
    Clone --> Exec["3. Analyze / Remediate<br/>PolicyEngine + Non-Root<br/>Timeout & PID Caps"]
    Exec --> Build["4. Hardened Build<br/>Memory/CPU/SHM Limits<br/>Pre-build Validation"]
    Build --> Destroy["5. Guaranteed Teardown<br/>Remove Container, Net & Tmpdir"]
```

---

## Container Hardening Profile

Every untrusted container launched by `docker-tester` (test runs, `db-migrate`, and live user apps) inherits `AppRuntimeConfig.container_kwargs()`:

| Setting | Default Value | Purpose |
| :--- | :--- | :--- |
| **`user`** | `10001:10001` | Non-root execution (`APP_RUN_AS_USER`) |
| **`cap_drop`** | `["ALL"]` | Drops all Linux capabilities |
| **`security_opt`** | `["no-new-privileges:true"]` | Blocks `setuid`/privilege escalation |
| **`mem_limit`** | `512m` (apps / migrate) | Prevents host OOM DoS |
| **`nano_cpus`** | `0.5`–`1.0` vCPU | Prevents CPU starvation |
| **`pids_limit`** | `128`–`256` | Stops fork bombs |
| **`extra_hosts`** | *(never set)* | Blocks `host.docker.internal:host-gateway` access to host services |
| **Docker Build Limits** | `memory`, `memswap`, `cpushares: 1024`, `shmsize: 64m` | Caps untrusted `Dockerfile` `RUN` resource usage |

---

## Workspace & Filesystem Protections

- **Symlink-Safe Resolution (`workspaces.py`, `sandbox_tools.py`):** All file reads, writes, edits, and deletes resolve symlinks (`realpath` / `.resolve()`) and verify containment inside `/workspace/repository`.
- **Sensitive-File Denylist:** Direct and symlinked access to `.env`, `.env.*`, `*.pem`, `*.key`, `*.pfx`, `*.der`, `*.crt`, `credentials.json`, `secrets.json`, `id_rsa`, `id_ecdsa`, `id_ed25519`, and writes to `.git/` are blocked with HTTP `403`.
- **No Shell Interpolation:** `SandboxTools` passes file paths and patch contents strictly via `sys.argv` (never interpolated into Python or shell strings).
- **Safe `seed_command`:** `DatabaseProvisioner.migrate()` rejects shell metacharacters (`; & | \` $ ( ) < >`) and restricts executables to an explicit allowlist (`node`, `npx`, `npm`, `python`, `python3`, `alembic`, `flask`, `prisma`).

---

## Network & Egress Isolation

- **Per-Tenant Bridges:** Each tenant deploys on `agentcloud-tenant-<sha256[:12]>` with `com.docker.network.bridge.enable_icc=false`.
- **Firewall Rules (`_apply_tenant_egress_firewall`):** Drops `DOCKER-USER` forwarded traffic to RFC1918 (`10/8`, `172.16/12`, `192.168/16`), link-local (`169.254/16`), CGNAT (`100.64/10`), and IPv6 ULA/link-local (`fc00::/7`, `fe80::/10`), plus drops unsolicited host `INPUT` from the tenant bridge.
- **Fail-Closed in Production:** When `ENVIRONMENT=production` or `REQUIRE_EGRESS_FIREWALL=true`, failure to apply firewall rules aborts deployment instead of failing open.

---

## Related Documentation

- [System Architecture Overview](../architecture/overview.md)
- [Production Security Hardening](../security/hardening.md)
- [Docker Tester Service README](../../services/docker-tester/README.md)
- [Back to Top](#docker-sandbox--container-isolation-guide)
