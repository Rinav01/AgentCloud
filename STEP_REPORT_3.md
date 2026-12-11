# Step 3 Report: Network Isolation

## Summary
- Updated `AppDeployer.deploy()` and `ensure_network()` in `services/docker-tester/src/app_runtime.py`:
  - Every deployed app container now attaches **only** to its own isolated `agentcloud-tenant-<id>` bridge network (`enable_icc=false`) plus its own provisioned `db_network` (if any), never the shared `agentcloud-apps` network.
  - `app-router` (`agentcloud-app-router-1`) is automatically attached to each tenant network so it can proxy traffic without a shared app network.
  - Added `_apply_tenant_egress_firewall()` to block RFC1918 (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`) and link-local/metadata (`169.254.0.0/16`, including `169.254.169.254`) from tenant bridge interfaces while allowing DNS and public outbound TCP.
  - Updated container resource defaults to `1.0` vCPU, `1g` RAM, `pids_limit=256`, `no-new-privileges:true`, `cap_drop=["ALL"]`, `restart_policy="on-failure"`, and returned `resources` in the deploy payload.
  - Kept the inspection sandbox network-isolated (`network_mode="none"`).

## Verification
- `PYTHONPATH=services/docker-tester/src .venv/bin/pytest services/docker-tester/tests/unit/test_runtime_and_builder.py -q`: **15 passed**.
- Rebuilt `docker-tester` (`docker compose up -d --build docker-tester`).
