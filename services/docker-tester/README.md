# Docker Tester: Sandbox Foundation Service

The **Docker Tester** service (`services/docker-tester`) is the isolated execution runtime foundation for the AgentCloud ecosystem. It is designed to provision, execute, monitor, and safely destroy ephemeral, resource-constrained sandbox environments for running untrusted code, evaluating automated test suites, and performing dynamic repository analysis.

---

## Key Highlights & Architectural Invariants

- **Single Source of Truth (`SandboxConfig`)**: Unified Pydantic configuration model enforcing CPU cores, string/byte memory bounds (`512m`, `1g`, `256k`), process count limits (`pids_limit`), command timeouts, network policies, and global concurrency caps.
- **Provider-Agnostic Interface (`SandboxProvider`)**: The core execution engine is decoupled from Docker. Domain models (`ExecutionResult`, `SandboxMetrics`, `SandboxLogs`) contain no Docker-specific types, enabling seamless drop-in support for backends such as AWS Firecracker MicroVMs, gVisor `runsc`, or WebAssembly.
- **Strict State Machine (`SandboxLifecycle`)**: Enforces legal state transitions (`CREATED` → `PREPARING` → `RUNNING` ↔ `COLLECTING` → `CLEANING` → `DESTROYED`, plus `FAILED`), logging every transition with immutable, UTC-timestamped `TransitionRecord` audit logs.
- **Hardened Security & Isolation**:
  - Non-privileged execution (`privileged=False`, `no-new-privileges:true`).
  - Strict prohibition against mounting `docker.sock`.
  - Path traversal validation on all file uploads into the sandbox workspace.
  - Dedicated Docker bridge networks with inter-container communication disabled (`enable_icc: false`).
- **Deadline Enforcement**: Synchronous command execution with watchdog timers and process-tree termination (`kill -9 -1`) upon timeout.
- **Guaranteed Idempotent Cleanup (`CleanupManager`)**: Thread-safe teardown guarantees that containers, isolated networks, and host workspace directories are completely reclaimed on success, failure, or timeout.

---

## Component Architecture

```
                                  ┌───────────────────────────┐
                                  │      SandboxManager       │
                                  │ (Concurrency & Lifecycle) │
                                  └─────────────┬─────────────┘
                                                │
                 ┌──────────────────────────────┼──────────────────────────────┐
                 ▼                              ▼                              ▼
  ┌─────────────────────────────┐┌─────────────────────────────┐┌─────────────────────────────┐
  │        SandboxConfig        ││      SandboxLifecycle       ││       CleanupManager        │
  │ • CPU / NanoCPUs            ││ • Finite State Machine      ││ • Thread-safe lock          │
  │ • Memory Bytes / String     ││ • TransitionRecord audit    ││ • Idempotent destroy()      │
  │ • PIDs & Timeout Bounds     ││ • Invariant enforcement     ││ • Resource de-allocation    │
  └─────────────────────────────┘└─────────────────────────────┘└─────────────────────────────┘
                                                │
                                                ▼
                                 ┌─────────────────────────────┐
                                 │     SandboxProvider (ABC)   │
                                 └──────────────┬──────────────┘
                                                │
                       ┌────────────────────────┴────────────────────────┐
                       ▼                                                 ▼
        ┌─────────────────────────────┐                   ┌─────────────────────────────┐
        │    DockerSandboxProvider    │                   │   MicroVMSandboxProvider    │
        │ ─────────────────────────── │                   │ ─────────────────────────── │
        │ • docker-py SDK             │                   │ • Firecracker / VSOCK       │
        │ • Isolated bridge network   │                   │ • Tap device & rootfs overlay│
        │ • cgroup resource limits    │                   │ • Future drop-in extension  │
        │ • Demuxed stdout/stderr     │                   │                             │
        └─────────────────────────────┘                   └─────────────────────────────┘
```

---

## HTTP Service (`src/api.py`)

docker-tester is the **only** AgentCloud service with access to `/var/run/docker.sock`. Backend
and worker call it over HTTP. Every route except `GET /healthz` requires
`Authorization: Bearer $DOCKER_TESTER_TOKEN`, and the port is never published outside the compose
network. Run it with `uvicorn api:app --port 9999` from `src/` (settings: `src/settings.py`).

| Route | Purpose |
|---|---|
| `POST /workspaces` `{repo_full_name, clone_url, ref, github_token}` | Long-lived sandbox from `agentcloud-analyzer-sandbox`; clones into `/workspace/repository` with a one-shot `http.extraheader` passed via the exec environment (never the URL or `.git/config`), then disconnects the sandbox from every network. Returns `{sandbox_id, commit_sha}` |
| `POST /workspaces/{id}/analyze` | Runs the analyzer inside the sandbox and returns its JSON |
| `POST /workspaces/{id}/exec` `{argv, timeout, workdir}` | argv only, never a shell string |
| `GET/PUT/DELETE /workspaces/{id}/files?path=` | Path-traversal-checked file access (writes into `.git` refused, 1 MB cap) |
| `GET /workspaces/{id}/diff`, `GET /workspaces/{id}/changes` | Unified diff (including new files) and full change set |
| `POST /workspaces/{id}/build` `{deployment_id, commit_sha, context, dockerfile}` | docker-py build tagged `agentcloud/app-<id>:<sha>`, with timeout, memory cap and logs streamed into the observability store |
| `DELETE /workspaces/{id}` | Destroy the workspace |
| `POST /test` `{image, env, port, exposed_ports, test_command}` | Runs the image on an internal network and waits for HTTP < 500 (probe container) or a healthy HEALTHCHECK, then runs the optional test command. Always removes the containers. Returns `{passed, logs, duration, failure_reason, port}` |
| `POST /deploy` `{image, slug, port, env}` | Long-lived `app-<slug>` on `agentcloud-apps`: restart `unless-stopped`, `AppRuntimeConfig` limits, non-root, `no-new-privileges`, all capabilities dropped. Returns `{url, container_id}` |
| `GET /apps`, `POST /apps/{slug}/stop`, `POST /apps/{slug}/start`, `DELETE /apps/{slug}`, `GET /apps/{slug}/logs?tail&follow` | App management |
| `GET /traefik/dynamic?token=` | Route table polled by Traefik's HTTP provider (separate `TRAEFIK_PROVIDER_TOKEN`) |
| `GET /sandboxes/{id}[/metrics|/processes|/logs|/timeline|/security|/events]` | Read-only observability (the SSE stream accepts `max_seconds`) |
| `GET /metrics/server?history=&limit=` | Host CPU/RAM/disk/load and per-container samples (20 s interval, 120 retained) |
| `GET /metrics/components` and `GET /metrics/components/{name}/processes` | Latest component snapshot and the process list inside one container |

Workspace IDs are resolved through `SandboxManager`. Any ID it did not create returns 404, so callers cannot `docker exec` into
arbitrary host containers. On start-up the service removes orphaned sandboxes, test containers, their networks
and workspace directories. App containers are left running.

When the service itself runs in a container, `SANDBOX_WORKSPACE_ROOT` must be a host directory
mounted at the **same path** inside the container (compose uses `/var/lib/agentcloud/sandboxes`),
because sandboxes bind-mount sub-directories of it by host path.

**Network policy:** `none` uses an internal network. `restricted_egress` is **not** an allow-list:
workspace sandboxes have egress only for the clone and are disconnected right after it.
`SandboxConfig.setup_commands` defaults to `[]`, since the analyzer image already ships git.

## Lifecycle State Machine

```
             ┌─────────┐
             │ CREATED │
             └───┬─────┘
                 │
                 ▼
           ┌───────────┐
      ┌───►│ PREPARING │────┐
      │    └─────┬─────┘    │
      │          │          │
      │          ▼          │
      │    ┌───────────┐    │
      │    │  RUNNING  │◄───┼──────┐
      │    └───┬───┬───┘    │      │
      │        │   │        │      │
      │        │   ▼        │      │
      │        │ ┌────────────┐    │
      │        │ │ COLLECTING │────┘
      │        │ └─────┬──────┘
      │        │       │
      ▼        ▼       ▼
    ┌────────────────────┐
    │       FAILED       │
    └──────────┬─────────┘
               │
               ▼
    ┌────────────────────┐
    │      CLEANING      │
    └──────────┬─────────┘
               │
               ▼
    ┌────────────────────┐
    │     DESTROYED      │ (Terminal)
    └────────────────────┘
```

---

## Core Modules & API Reference

### 1. `sandbox.config.SandboxConfig`

The single source of truth for all sandbox resource limits and security parameters.

```python
from sandbox.config import SandboxConfig

config = SandboxConfig(
    cpu_limit=1.0,                       # 1.0 CPU core (1,000,000,000 nano_cpus)
    memory_limit="512m",                 # Supports "512m", "1g", "256k", or raw byte integer
    pids_limit=100,                      # Max 100 concurrent threads/processes
    execution_timeout_seconds=30,        # Max duration before SIGKILL
    network_policy="restricted_egress",  # Options: "none", "restricted_egress", "controlled"
    max_concurrent_sandboxes=5,          # Global concurrency limit
    base_image="python:3.11-slim"        # Base container image
)

# Helper properties
print(config.nano_cpus)           # 1000000000
print(config.memory_limit_bytes)  # 536870912
print(config.memory_limit_str)    # "512m"
```

### 2. `sandbox.manager.SandboxManager`

High-level orchestrator managing active sandboxes, concurrency limits, and state tracking.

```python
from sandbox.manager import SandboxManager
from sandbox.config import SandboxConfig

manager = SandboxManager(default_config=SandboxConfig(memory_limit="1g"))

# 1. Using the Context Manager (Recommended - Guaranteed Cleanup)
with manager.sandbox_session() as sandbox_id:
    # Upload source code or test scripts
    manager.upload_file(sandbox_id, b"print('Hello from Sandbox!')", "app/main.py")
    
    # Execute commands with timeout enforcement
    result = manager.execute_in_sandbox(sandbox_id, "python app/main.py")
    print("Exit Code:", result.exit_code)
    print("Stdout:", result.stdout)
    
    # Collect real-time metrics
    metrics = manager.collect_metrics(sandbox_id)
    print(f"CPU: {metrics.cpu_percent}%, Memory: {metrics.memory_usage_bytes} bytes, PIDs: {metrics.pids_count}")

# 2. Manual Lifecycle Management
sandbox_id = manager.create_sandbox()
try:
    result = manager.execute_in_sandbox(sandbox_id, ["ls", "-la"])
finally:
    manager.destroy_sandbox(sandbox_id)
```

### 3. `sandbox.base.SandboxProvider` (Domain Models)

Defines the standard data structures for command output and telemetry:

- **`ExecutionResult`**:
  - `exit_code: int`
  - `stdout: str`
  - `stderr: str`
  - `duration_seconds: float`
  - `timed_out: bool`
- **`SandboxMetrics`**:
  - `cpu_percent: float`
  - `memory_usage_bytes: int`
  - `memory_limit_bytes: int`
  - `pids_count: int`
  - `timestamp: datetime`
- **`SandboxLogs`**:
  - `stdout: str`
  - `stderr: str`
  - `combined: str` (Merged stdout and stderr stream)

---

## Error Handling & Exception Hierarchy

All custom exceptions inherit from `SandboxError`:

```
SandboxError
├── InvalidConfigError
├── InvalidStateTransitionError
├── SandboxExecutionError
│   └── SandboxTimeoutError
├── SandboxResourceError
├── SandboxNotFoundError
├── MaxSandboxesExceededError
└── SandboxSecurityError
```

---

## Test Suite & Verification

The service comes with comprehensive unit and integration test suites.

### Running Unit Tests (Mocked - Fast & No Docker Required)

Unit tests mock the Docker SDK, verifying state machine transitions, configuration validation, concurrency limits, timeout handling, and path traversal guards:

```powershell
.\venv311\Scripts\pytest services/docker-tester/tests/unit -v
```

**Test Coverage Summary (79 Passed Tests):**

- `test_config.py`: CPU/Memory parsing, unit multipliers (`k`, `m`, `g`), security validator rejecting `allow_privileged=True`, immutability tests.
- `test_lifecycle.py`: Valid pipeline paths, illegal transition rejections, failure recovery routing, timestamped audit log verification.
- `test_docker_provider_mocked.py`: Container creation with cgroup limits, command execution, timeout watchdog triggering process termination, file upload path traversal detection, metrics extraction.
- `test_sandbox_manager.py`: End-to-end execution, global `max_concurrent_sandboxes` enforcement, guaranteed cleanup on creation errors, context manager session lifecycle.
- `test_cleanup_manager.py`: Thread safety, double-destroy idempotency, lifecycle synchronization.
- `test_provider_base.py`: Domain model dataclass tests.

### Running Integration Tests (Requires Active Docker Engine)

Integration tests launch real Docker containers to validate end-to-end isolation and metrics collection:

```powershell
.\venv311\Scripts\pytest services/docker-tester/tests/integration -v
```

---

## Future Extensibility: MicroVM / Firecracker Provider

The `SandboxProvider` abstract class is built with a blueprint for microVM backends:

1. **`create(config)`**: Allocates a tap network device, initializes rootfs overlay from base image, sets hypervisor cgroup limits, and initializes VSOCK communication.
2. **`execute(command)`**: Dispatches payload over VSOCK to guest agent daemon with timeout deadline.
3. **`upload_file(source, destination_path)`**: Transfers bytes via virtio-fs or VSOCK stream.
4. **`collect_metrics()`**: Queries host cgroup v2 metrics (`cpu.stat`, `memory.current`, `pids.current`).
5. **`destroy()`**: Shuts down Firecracker hypervisor process, scrubs tap device and overlay disk.
