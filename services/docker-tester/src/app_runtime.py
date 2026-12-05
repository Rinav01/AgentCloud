"""Running built images: smoke tests on an internal network, long-lived app containers, and
the Traefik route table that publishes them at https://<slug>.<APPS_DOMAIN>.
"""

from __future__ import annotations

import concurrent.futures
import json
import logging
import re
import secrets
import shutil
import time
import urllib.parse
import uuid
from pathlib import Path
from typing import Any, Callable, Iterator, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from sandbox.config import parse_memory_to_bytes
from settings import TesterSettings

logger = logging.getLogger("agentcloud.docker_tester.app_runtime")

SLUG_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,40}[a-z0-9])?$")
ENV_KEY_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,127}$")
LABEL_KIND = "agentcloud.kind"
LABEL_SLUG = "agentcloud.app.slug"
LABEL_DEPLOYMENT = "agentcloud.deployment.id"
LABEL_PORT = "agentcloud.app.port"

# Runs inside the analyzer sandbox image (it has python). Exits 0 with {"port", "status", "path"} as
# soon as any candidate port answers HTTP (< 400 on explicit health paths, < 500 on fallback '/').
PROBE_SCRIPT = r"""
import json, sys, time, urllib.error, urllib.request
host, ports, deadline = sys.argv[1], json.loads(sys.argv[2]), time.time() + float(sys.argv[3])
paths = json.loads(sys.argv[4]) if len(sys.argv) > 4 else ["/api/health", "/healthz", "/health", "/"]
if "/" not in paths:
    paths.append("/")
while time.time() < deadline:
    for port in ports:
        for path in paths:
            p = path if str(path).startswith("/") else "/" + str(path)
            try:
                code = urllib.request.urlopen(f"http://{host}:{port}{p}", timeout=2).status
            except urllib.error.HTTPError as exc:
                code = exc.code
            except Exception:
                continue
            limit = 500 if p == "/" else 400
            if code < limit:
                print(json.dumps({"port": port, "status": code, "path": p}))
                sys.exit(0)
    time.sleep(1)
sys.exit(1)
"""

DB_TCP_PROBE_SCRIPT = r"""
import json, socket, sys
targets = json.loads(sys.argv[1])
for item in targets:
    key, host, port = item["key"], item["host"], int(item["port"])
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.settimeout(3.0)
    try:
        err = sock.connect_ex((host, port))
        if err != 0:
            print(json.dumps({"ok": False, "key": key, "host": host, "port": port, "errno": err}))
            sys.exit(1)
    except Exception as exc:
        print(json.dumps({"ok": False, "key": key, "host": host, "port": port, "error": str(exc)}))
        sys.exit(1)
    finally:
        sock.close()
print(json.dumps({"ok": True}))
sys.exit(0)
"""

_LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "0.0.0.0", "::1"})
_DEFAULT_DB_PORTS = {"postgres": 5432, "postgresql": 5432, "mysql": 3306, "redis": 6379, "mongodb": 27017}


def mask_url_password(raw: str) -> str:
    """Return URL with password replaced by '***' so secrets never enter logs."""
    if not raw or "://" not in raw:
        return raw
    try:
        parts = urllib.parse.urlsplit(raw)
        if parts.password is None:
            return raw
        user = urllib.parse.quote(parts.username or "", safe="")
        host_part = parts.hostname or ""
        if ":" in host_part:
            host_part = f"[{host_part}]"
        port_part = f":{parts.port}" if parts.port else ""
        netloc = f"{user}:***@{host_part}{port_part}" if user else f"***@{host_part}{port_part}"
        return urllib.parse.urlunsplit((parts.scheme, netloc, parts.path, parts.query, parts.fragment))
    except Exception:
        return "[REDACTED_URL]"


def _find_apps_network_postgres_host(client: Any, apps_network: str, target_port: int) -> str | None:
    """Return running Postgres container name if attached on apps_network exposing target_port."""
    if client is None:
        return None
    try:
        for cnt in client.containers.list():
            nets = (cnt.attrs.get("NetworkSettings", {}).get("Networks") or {})
            if apps_network not in nets:
                continue
            name_low = (cnt.name or "").lower()
            img_tags = " ".join(getattr(cnt.image, "tags", []) or []).lower()
            if "postgres" not in name_low and "postgres" not in img_tags:
                continue
            ports_cfg = cnt.attrs.get("NetworkSettings", {}).get("Ports") or {}
            # Match internal 5432/tcp or mapped host port matching target_port
            for container_port, bindings in ports_cfg.items():
                if str(target_port) in str(container_port):
                    return cnt.name
                for b in (bindings or []):
                    if str((b or {}).get("HostPort") or "") == str(target_port):
                        return cnt.name
    except Exception:
        return None
    return None


def rewrite_container_urls(
    env: dict[str, str],
    *,
    client: Any = None,
    apps_network: str = "agentcloud-apps",
) -> tuple[dict[str, str], list[dict[str, Any]], bool]:
    """Rewrite loopback hosts in *_URL / *_HOST for container reachability without altering stored secrets."""
    out = dict(env or {})
    rewrites: list[dict[str, Any]] = []
    needs_host_gateway = False

    for key, raw_val in list(out.items()):
        if not isinstance(raw_val, str) or not raw_val.strip():
            continue
        is_url_key = key == "DATABASE_URL" or key.endswith(("_URL", "_HOST"))
        if not is_url_key:
            continue

        stripped = raw_val.strip()
        if "://" in stripped:
            try:
                parts = urllib.parse.urlsplit(stripped)
            except Exception:
                continue
            host = (parts.hostname or "").lower()
            if host not in _LOOPBACK_HOSTS:
                continue
            port = parts.port or _DEFAULT_DB_PORTS.get(parts.scheme.split("+")[0].lower())
            pg_container = (
                _find_apps_network_postgres_host(client, apps_network, port)
                if port and "postgres" in parts.scheme.lower()
                else None
            )
            new_host = pg_container or "host.docker.internal"
            if new_host == "host.docker.internal":
                needs_host_gateway = True

            auth = ""
            if parts.username is not None:
                user = urllib.parse.quote(parts.username, safe="")
                if parts.password is not None:
                    pwd = urllib.parse.quote(parts.password, safe="")
                    auth = f"{user}:{pwd}@"
                else:
                    auth = f"{user}@"
            port_suffix = f":{parts.port}" if parts.port else ""
            new_netloc = f"{auth}{new_host}{port_suffix}"
            new_val = urllib.parse.urlunsplit((parts.scheme, new_netloc, parts.path, parts.query, parts.fragment))
            out[key] = new_val
            rewrites.append({
                "key": key,
                "original_host": host,
                "rewritten_host": new_host,
                "port": port,
                "masked_url": mask_url_password(new_val),
            })
        elif key.endswith("_HOST") and stripped.lower() in _LOOPBACK_HOSTS:
            out[key] = "host.docker.internal"
            needs_host_gateway = True
            rewrites.append({
                "key": key,
                "original_host": stripped.lower(),
                "rewritten_host": "host.docker.internal",
                "port": None,
                "masked_url": "host.docker.internal",
            })

    return out, rewrites, needs_host_gateway


def extract_db_targets(env: dict[str, str]) -> list[dict[str, Any]]:
    """Return reachable host:port pairs for database URLs (currently DATABASE_URL) requiring connectivity."""
    targets: list[dict[str, Any]] = []
    val = (env or {}).get("DATABASE_URL")
    if isinstance(val, str) and "://" in val:
        try:
            parts = urllib.parse.urlsplit(val.strip())
            host = parts.hostname
            scheme = parts.scheme.split("+")[0].lower()
            port = parts.port or _DEFAULT_DB_PORTS.get(scheme)
            if host and port:
                targets.append({"key": "DATABASE_URL", "host": host, "port": int(port), "masked_url": mask_url_password(val.strip())})
        except Exception:
            pass
    return targets


class AppRuntimeConfig(BaseModel):
    """Limits and hardening for user app containers (separate from SandboxConfig)."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    cpu_limit: float = Field(default=0.5, gt=0.0)
    memory_limit: str | int = "512m"
    pids_limit: int = Field(default=256, gt=0)
    run_as_user: str | None = "10001:10001"
    restart_policy: Literal["unless-stopped", "no", "always", "on-failure"] = "unless-stopped"

    @field_validator("memory_limit")
    @classmethod
    def _valid_memory(cls, value: str | int) -> str | int:
        parse_memory_to_bytes(value)
        return value

    @classmethod
    def from_settings(cls, settings: TesterSettings, **overrides: Any) -> "AppRuntimeConfig":
        values = {
            "cpu_limit": settings.app_cpu_limit,
            "memory_limit": settings.app_memory_limit,
            "pids_limit": settings.app_pids_limit,
            "run_as_user": settings.app_run_as_user,
        }
        values.update(overrides)
        return cls(**values)

    def container_kwargs(self) -> dict[str, Any]:
        kwargs: dict[str, Any] = {
            "nano_cpus": int(self.cpu_limit * 1_000_000_000),
            "mem_limit": parse_memory_to_bytes(self.memory_limit),
            "pids_limit": self.pids_limit,
            "privileged": False,
            "security_opt": ["no-new-privileges:true"],
            "cap_drop": ["ALL"],
        }
        if self.run_as_user:
            kwargs["user"] = self.run_as_user
        if self.restart_policy != "no":
            kwargs["restart_policy"] = {"Name": self.restart_policy}
        return kwargs


def _strip_surrounding_quotes(value: str) -> str:
    """Strip matching surrounding single/double quotes (common when pasting .env lines)."""
    v = value.strip()
    if len(v) >= 2 and v[0] == v[-1] and v[0] in {'"', "'"}:
        return v[1:-1]
    return value


def _apply_node_network_defaults(env: dict[str, str]) -> dict[str, str]:
    """Prevent Node.js 20/22 Happy Eyeballs 250ms timeouts on Docker bridge networks without IPv6."""
    out = dict(env)
    existing = out.get("NODE_OPTIONS", "").strip()
    flags = ["--dns-result-order=ipv4first", "--no-network-family-autoselection"]
    missing = [f for f in flags if f not in existing]
    if missing:
        out["NODE_OPTIONS"] = f"{existing} {' '.join(missing)}".strip()
    return out


def validate_env(env: dict[str, str] | None) -> dict[str, str]:
    env = env or {}
    cleaned: dict[str, str] = {}
    for key, value in env.items():
        if not ENV_KEY_RE.match(key) or not isinstance(value, str):
            raise ValueError(f"Invalid environment variable name: {key!r}")
        cleaned[key] = _strip_surrounding_quotes(value)
    return cleaned


def validate_slug(slug: str) -> str:
    if not SLUG_RE.match(slug or ""):
        raise ValueError("slug must be lowercase letters, digits and dashes (max 42 chars)")
    return slug


def _remove_quietly(obj: Any) -> None:
    if obj is None:
        return
    try:
        obj.remove(force=True) if hasattr(obj, "kill") else obj.remove()
    except Exception:
        pass


def _db_short_id(deployment_id: str) -> str:
    cleaned = re.sub(r"[^a-z0-9]", "", (deployment_id or "").lower())
    return cleaned[:16] or uuid.uuid4().hex[:12]


class DatabaseProvisioner:
    """Manages per-deployment ephemeral Postgres containers on a dedicated ICC bridge network."""

    IMAGE = "postgres:16-alpine"

    def __init__(self, client_provider: Callable[[], Any], settings: TesterSettings) -> None:
        self._client_provider = client_provider
        self.settings = settings

    @property
    def client(self) -> Any:
        return self._client_provider()

    def resource_names(self, deployment_id: str) -> tuple[str, str, str]:
        short = _db_short_id(deployment_id)
        return (
            f"agentcloud-db-{short}",
            f"agc-db-{short}",
            f"agc-pgdata-{short}",
        )

    def provision(self, deployment_id: str, db_name: str = "app") -> dict[str, Any]:
        safe_db = re.sub(r"[^a-zA-Z0-9_]", "_", db_name or "app")[:32] or "app"
        container_name, network_name, volume_name = self.resource_names(deployment_id)
        password = secrets.token_hex(16)
        user = "agentcloud"
        labels = {
            "agentcloud.managed": "true",
            LABEL_KIND: "db",
            LABEL_DEPLOYMENT: deployment_id,
        }

        try:
            net = self.client.networks.get(network_name)
        except Exception:
            net = self.client.networks.create(
                network_name,
                driver="bridge",
                options={"com.docker.network.bridge.enable_icc": "true"},
                labels={**labels, LABEL_KIND: "db-net"},
            )

        # Clean any stale DB container from an earlier aborted run with same deployment_id
        try:
            self.client.containers.get(container_name).remove(force=True)
        except Exception:
            pass

        try:
            self.client.volumes.get(volume_name)
        except Exception:
            self.client.volumes.create(name=volume_name, labels=labels)

        container = self.client.containers.run(
            self.IMAGE,
            name=container_name,
            detach=True,
            network=net.name,
            environment={
                "POSTGRES_USER": user,
                "POSTGRES_PASSWORD": password,
                "POSTGRES_DB": safe_db,
                "PGDATA": "/var/lib/postgresql/data/pgdata",
            },
            volumes={volume_name: {"bind": "/var/lib/postgresql/data", "mode": "rw"}},
            mem_limit=parse_memory_to_bytes("512m"),
            pids_limit=128,
            restart_policy={"Name": "unless-stopped"},
            labels=labels,
        )

        deadline = time.monotonic() + 35.0
        ready = False
        last_err = ""
        while time.monotonic() < deadline:
            try:
                res = container.exec_run(["pg_isready", "-U", user, "-d", safe_db])
                if res.exit_code == 0:
                    ready = True
                    break
                last_err = (res.output or b"").decode("utf-8", errors="replace").strip()
            except Exception as exc:
                last_err = str(exc)
            time.sleep(0.5)

        if not ready:
            self.cleanup(deployment_id)
            raise RuntimeError(f"Provisioned Postgres failed pg_isready check: {last_err or 'timeout'}")

        database_url = f"postgresql://{user}:{password}@{container_name}:5432/{safe_db}"
        masked_url = mask_url_password(database_url)
        logger.info("provisioned postgres container", extra={"deployment_id": deployment_id, "db_url": masked_url})
        return {
            "container_name": container_name,
            "network_name": net.name,
            "volume_name": volume_name,
            "database_url": database_url,
            "masked_url": masked_url,
        }

    def migrate(
        self,
        *,
        deployment_id: str,
        image: str,
        database_url: str,
        db_network: str | None = None,
        seed_command: str | None = None,
    ) -> dict[str, Any]:
        started = time.monotonic()
        clean_db_url = _strip_surrounding_quotes(database_url)
        runtime_env, _, needs_host_gateway = rewrite_container_urls(
            {"DATABASE_URL": clean_db_url},
            client=self.client,
            apps_network=self.settings.apps_network,
        )
        runtime_env = _apply_node_network_defaults(runtime_env)
        run_net = db_network or self.settings.apps_network
        script = (
            "if [ -d prisma ] || [ -f prisma/schema.prisma ]; then "
            "  if npx --no-install prisma migrate deploy; then :; "
            "  else npx --no-install prisma db push --accept-data-loss; fi; "
            "fi"
        )
        if seed_command:
            script += f" && ({seed_command} || true)"
        else:
            script += (
                " && if [ -f prisma/seed.ts ] || [ -f prisma/seed.js ] || [ -f prisma/seed.mjs ]; then "
                "  (npx --no-install prisma db seed || node prisma/seed.js || true); "
                "fi"
            )

        run_kwargs: dict[str, Any] = {
            "command": ["sh", "-c", script],
            "entrypoint": "",
            "network": run_net,
            "environment": runtime_env,
            "labels": {
                "agentcloud.managed": "true",
                LABEL_KIND: "db-migrate",
                LABEL_DEPLOYMENT: deployment_id,
            },
            "mem_limit": parse_memory_to_bytes("512m"),
            "pids_limit": 256,
            "remove": False,
        }
        if needs_host_gateway or not db_network:
            run_kwargs["extra_hosts"] = {"host.docker.internal": "host-gateway"}

        cnt = None
        output = ""
        exit_code = 1
        try:
            cnt = self.client.containers.run(image, detach=True, **run_kwargs)
            result = cnt.wait(timeout=180)
            exit_code = int((result or {}).get("StatusCode", 1))
            output = cnt.logs(stdout=True, stderr=True).decode("utf-8", errors="replace")[-10_000:]
        except Exception as exc:
            output = f"{output}\nMigration failed: {exc}".strip()
        finally:
            _remove_quietly(cnt)

        # Mask raw URL password if echoed by Prisma / seed logs
        if database_url:
            try:
                pwd = urllib.parse.urlsplit(database_url).password
                if pwd:
                    output = output.replace(pwd, "***")
            except Exception:
                pass
        return {
            "migrated": exit_code == 0,
            "exit_code": exit_code,
            "output": output,
            "duration": round(time.monotonic() - started, 2),
        }

    def cleanup(self, deployment_id: str) -> dict[str, Any]:
        container_name, network_name, volume_name = self.resource_names(deployment_id)
        removed_container = removed_volume = removed_network = False
        try:
            self.client.containers.get(container_name).remove(force=True)
            removed_container = True
        except Exception:
            pass
        try:
            self.client.networks.get(network_name).remove()
            removed_network = True
        except Exception:
            pass
        try:
            self.client.volumes.get(volume_name).remove(force=True)
            removed_volume = True
        except Exception:
            pass
        return {
            "removed_container": removed_container,
            "removed_network": removed_network,
            "removed_volume": removed_volume,
        }


def _db_probe_failure_detail(host: str, port: int, masked_url: str, err_detail: str) -> tuple[str, str]:
    reason = f"Cannot reach Postgres at {host}:{port}"
    causes = [
        f"1. Postgres is listening only on 127.0.0.1 instead of all/bridge interfaces (listen_addresses = '*')",
        f"2. pg_hba.conf rejects Docker bridge subnet (add: host all all 172.16.0.0/12 scram-sha-256)",
        f"3. Host firewall blocks TCP port {port} from Docker containers (sudo ufw allow from 172.16.0.0/12 to any port {port})",
        f"4. Wrong port or database service not started (verify Postgres is listening on port {port})",
    ]
    fix_cmds = (
        f"# Verify listening socket:\n"
        f"ss -ltnp | grep {port}\n"
        f"# Allow Docker bridge in UFW if active:\n"
        f"sudo ufw allow from 172.16.0.0/12 to any port {port}\n"
        f"# Or switch this deployment to 'Provision a database for this deployment' in AgentCloud."
    )
    log_msg = f"[DB_PROBE] {reason} ({err_detail}) target={masked_url}\nPossible causes:\n" + "\n".join(causes) + "\nCopy-paste checks:\n" + fix_cmds
    return reason, log_msg


class AppTester:
    """Starts the image on an isolated internal network and checks it actually serves."""

    def __init__(self, client_provider: Callable[[], Any], settings: TesterSettings) -> None:
        self._client_provider = client_provider
        self.settings = settings

    def run(
        self,
        *,
        image: str,
        env: dict[str, str] | None = None,
        port: int | None = None,
        exposed_ports: list[int] | None = None,
        test_command: str | None = None,
        deployment_id: str = "",
        health_endpoint: str | None = None,
        db_network: str | None = None,
    ) -> dict[str, Any]:
        env = validate_env(env)
        candidates: list[int] = []
        for p in [port, *(exposed_ports or []), *self.settings.probe_ports]:
            if p and int(p) not in candidates:
                candidates.append(int(p))
        health_paths: list[str] = []
        for raw_ep in [health_endpoint, "/api/health", "/healthz", "/health", "/"]:
            if not raw_ep:
                continue
            norm = raw_ep if raw_ep.startswith("/") else f"/{raw_ep}"
            if norm not in health_paths:
                health_paths.append(norm)

        client = self._client_provider()
        runtime_env, rewrites, needs_host_gateway = rewrite_container_urls(
            env, client=client, apps_network=self.settings.apps_network
        )
        db_targets = extract_db_targets(runtime_env)
        allow_external_net = needs_host_gateway or bool(db_targets)
        run_id = uuid.uuid4().hex[:10]
        labels = {"agentcloud.managed": "true", LABEL_KIND: "test", LABEL_DEPLOYMENT: deployment_id}
        started = time.monotonic()
        network = app = probe = None
        logs = ""
        try:
            network = client.networks.create(
                f"agc-test-{run_id}", driver="bridge", internal=not allow_external_net, labels=labels
            )
            extra_hosts = {"host.docker.internal": "host-gateway"} if (needs_host_gateway or db_targets) else None

            if db_targets:
                db_err = self._check_db_reachability(
                    client, network.name, db_targets, extra_hosts=extra_hosts, labels=labels, db_network=db_network
                )
                if db_err is not None:
                    return {
                        **db_err,
                        "rewritten_env": rewrites,
                        "duration": round(time.monotonic() - started, 2),
                    }

            runtime = AppRuntimeConfig.from_settings(self.settings, restart_policy="no")
            run_kwargs: dict[str, Any] = {
                "name": f"agc-test-{run_id}",
                "detach": True,
                "network": network.name,
                "environment": runtime_env,
                "labels": labels,
                **runtime.container_kwargs(),
            }
            if extra_hosts:
                run_kwargs["extra_hosts"] = extra_hosts
            if db_network:
                app = client.containers.create(image, **run_kwargs)
                client.networks.get(db_network).connect(app)
                app.start()
            else:
                app = client.containers.run(image, **run_kwargs)
            probe = client.containers.run(
                self.settings.sandbox_image,
                command=[
                    "python",
                    "-c",
                    PROBE_SCRIPT,
                    app.name,
                    json.dumps(candidates),
                    str(self.settings.test_timeout_seconds),
                    json.dumps(health_paths),
                ],
                name=f"agc-probe-{run_id}",
                detach=True,
                network=network.name,
                labels={**labels, LABEL_KIND: "probe"},
                mem_limit=parse_memory_to_bytes("128m"),
                user="65534:65534",
                security_opt=["no-new-privileges:true"],
                cap_drop=["ALL"],
            )
            outcome = self._await_ready(app, probe)
            if outcome["passed"] and test_command:
                outcome = self._run_test_command(app, test_command, outcome)
            logs = self._logs(app)
            outcome.update({
                "logs": logs,
                "duration": round(time.monotonic() - started, 2),
                "rewritten_env": rewrites,
            })
            return outcome
        except Exception as exc:
            logger.warning("app test errored", extra={"deployment_id": deployment_id, "error": str(exc)})
            return {
                "passed": False,
                "failure_reason": f"Could not start the container: {exc}",
                "logs": logs or self._logs(app),
                "duration": round(time.monotonic() - started, 2),
            }
        finally:
            _remove_quietly(probe)
            _remove_quietly(app)
            _remove_quietly(network)

    def _check_db_reachability(
        self,
        client: Any,
        network_name: str,
        db_targets: list[dict[str, Any]],
        *,
        extra_hosts: dict[str, str] | None,
        labels: dict[str, str],
        db_network: str | None = None,
    ) -> dict[str, Any] | None:
        """Verify database host:port is reachable from inside the test container network."""
        probe_args: dict[str, Any] = {
            "command": ["python", "-c", DB_TCP_PROBE_SCRIPT, json.dumps(db_targets)],
            "network": network_name,
            "labels": {**labels, LABEL_KIND: "db-probe"},
            "mem_limit": parse_memory_to_bytes("128m"),
            "user": "65534:65534",
            "security_opt": ["no-new-privileges:true"],
            "cap_drop": ["ALL"],
            "remove": False,
        }
        if extra_hosts:
            probe_args["extra_hosts"] = extra_hosts
        cnt = None
        try:
            if db_network:
                create_args = {k: v for k, v in probe_args.items() if k != "remove"}
                cnt = client.containers.create(self.settings.sandbox_image, **create_args)
                client.networks.get(db_network).connect(cnt)
                cnt.start()
            else:
                cnt = client.containers.run(self.settings.sandbox_image, detach=True, **probe_args)
            deadline = time.monotonic() + 8.0
            while time.monotonic() < deadline:
                cnt.reload()
                if cnt.status == "exited":
                    exit_code = cnt.attrs.get("State", {}).get("ExitCode", 1)
                    raw_out = cnt.logs(stdout=True, stderr=True).decode("utf-8", errors="replace").strip()
                    if exit_code == 0:
                        return None
                    host = db_targets[0]["host"]
                    port = db_targets[0]["port"]
                    err_detail = f"exit={exit_code}"
                    try:
                        parsed = json.loads(raw_out.splitlines()[-1])
                        host = parsed.get("host") or host
                        port = parsed.get("port") or port
                        err_detail = parsed.get("error") or f"errno={parsed.get('errno', exit_code)}"
                    except Exception:
                        pass
                    reason, log_msg = _db_probe_failure_detail(host, int(port), db_targets[0]["masked_url"], err_detail)
                    return {
                        "passed": False,
                        "failure_reason": reason,
                        "logs": log_msg,
                    }
                time.sleep(0.25)
            target = db_targets[0]
            reason, log_msg = _db_probe_failure_detail(
                target["host"], int(target["port"]), target["masked_url"], "timeout after 8s"
            )
            return {"passed": False, "failure_reason": reason, "logs": log_msg}
        except Exception as exc:
            target = db_targets[0]
            reason, log_msg = _db_probe_failure_detail(
                target["host"], int(target["port"]), target["masked_url"], str(exc)
            )
            return {"passed": False, "failure_reason": reason, "logs": log_msg}
        finally:
            _remove_quietly(cnt)

    def _await_ready(self, app: Any, probe: Any) -> dict[str, Any]:
        deadline = time.monotonic() + self.settings.test_timeout_seconds + 5
        while time.monotonic() < deadline:
            app.reload()
            state = app.attrs.get("State", {})
            if app.status in {"exited", "dead"}:
                return {
                    "passed": False,
                    "failure_reason": f"Container exited with code {state.get('ExitCode')} during startup",
                }
            if (state.get("Health") or {}).get("Status") == "healthy":
                return {"passed": True, "port": None, "check": "healthcheck"}
            probe.reload()
            if probe.status == "exited":
                code = probe.attrs.get("State", {}).get("ExitCode")
                if code == 0:
                    found = json.loads(probe.logs(stdout=True, stderr=False).decode().strip().splitlines()[-1])
                    return {
                        "passed": True,
                        "port": found["port"],
                        "http_status": found["status"],
                        "health_path": found.get("path", "/"),
                        "check": "http",
                    }
                return {"passed": False, "failure_reason": "The app never answered HTTP (<500) on any candidate port"}
            time.sleep(1)
        return {"passed": False, "failure_reason": f"No healthy response within {self.settings.test_timeout_seconds}s"}

    def _run_test_command(self, app: Any, command: str, outcome: dict[str, Any]) -> dict[str, Any]:
        executor = concurrent.futures.ThreadPoolExecutor(max_workers=1)
        future = executor.submit(app.exec_run, ["sh", "-c", command], demux=True)
        try:
            result = future.result(timeout=self.settings.test_timeout_seconds)
        except concurrent.futures.TimeoutError:
            return {**outcome, "passed": False, "failure_reason": "Test command timed out"}
        finally:
            executor.shutdown(wait=False, cancel_futures=True)
        stdout, stderr = result.output or (b"", b"")
        output = ((stdout or b"") + (stderr or b"")).decode("utf-8", errors="replace")[-20_000:]
        if result.exit_code != 0:
            return {**outcome, "passed": False, "failure_reason": f"Test command exited {result.exit_code}", "test_output": output}
        return {**outcome, "test_output": output}

    @staticmethod
    def _logs(container: Any) -> str:
        if container is None:
            return ""
        try:
            return container.logs(tail=300).decode("utf-8", errors="replace")
        except Exception:
            return ""


class AppDeployer:
    """Long-lived app containers named ``app-<slug>`` on the shared apps network."""

    def __init__(self, client_provider: Callable[[], Any], settings: TesterSettings) -> None:
        self._client_provider = client_provider
        self.settings = settings

    @property
    def client(self) -> Any:
        return self._client_provider()

    def router_labels(self, slug: str, port: int) -> dict[str, str]:
        """Build Traefik routing labels for a deployed app container.

        Supports two routing modes controlled by the ``APPS_ROUTING_MODE``
        environment variable (read at construction time via settings):
        - ``subdomain`` (default): ``Host(`<slug>.<apps_domain>`)``
        - ``pathprefix``:          ``Host(`<apps_domain>`) && PathPrefix(`/<slug>`)``

        The pathprefix mode is useful when Cloudflare Tunnel only has a single
        hostname (e.g., ``apps.agentcloud.kiitroboticsociety.in``) and wildcard
        subdomains are not configured.
        """
        import os as _os
        routing_mode = getattr(self.settings, "apps_routing_mode", _os.environ.get("APPS_ROUTING_MODE", "subdomain")).lower()
        name = f"app-{slug}"

        if routing_mode == "pathprefix":
            rule = f"Host(`{self.settings.apps_domain}`) && PathPrefix(`/apps/{slug}`)"
            # Strip the slug prefix before forwarding to the container
            strip_middleware = f"{name}-strip"
            labels = {
                "traefik.enable": "true",
                "traefik.docker.network": self.settings.apps_network,
                f"traefik.http.routers.{name}.rule": rule,
                f"traefik.http.routers.{name}.entrypoints": self.settings.apps_entrypoint,
                f"traefik.http.routers.{name}.middlewares": strip_middleware,
                f"traefik.http.middlewares.{strip_middleware}.stripprefixregex.regex": f"^/apps/{slug}",
                f"traefik.http.services.{name}.loadbalancer.server.port": str(port),
            }
        else:
            # subdomain mode (default)
            labels = {
                "traefik.enable": "true",
                "traefik.docker.network": self.settings.apps_network,
                f"traefik.http.routers.{name}.rule": f"Host(`{slug}.{self.settings.apps_domain}`)",
                f"traefik.http.routers.{name}.entrypoints": self.settings.apps_entrypoint,
                f"traefik.http.services.{name}.loadbalancer.server.port": str(port),
            }

        if self.settings.apps_cert_resolver:
            labels[f"traefik.http.routers.{name}.tls.certresolver"] = self.settings.apps_cert_resolver
        return labels

    def tenant_network_name(self, tenant_id: str | None) -> str:
        if not tenant_id:
            return self.settings.apps_network
        import hashlib
        digest = hashlib.sha256(tenant_id.encode("utf-8")).hexdigest()[:12]
        return f"agentcloud-tenant-{digest}"

    def ensure_network(self, network_name: str | None = None, *, tenant_id: str | None = None) -> str:
        target_net = network_name or self.tenant_network_name(tenant_id)
        try:
            self.client.networks.get(target_net)
        except Exception:
            labels = {"agentcloud.managed": "true"}
            if tenant_id:
                labels["agentcloud.tenant"] = tenant_id[:64]
            self.client.networks.create(
                target_net,
                driver="bridge",
                options={"com.docker.network.bridge.enable_icc": "true" if tenant_id else "false"},
                labels=labels,
            )
        return target_net

    def deploy(
        self,
        *,
        slug: str,
        image: str,
        port: int,
        env: dict[str, str] | None,
        deployment_id: str,
        tenant_id: str | None = None,
        db_network: str | None = None,
    ) -> dict[str, Any]:
        validate_slug(slug)
        env = validate_env(env)
        runtime_env, rewrites, needs_host_gateway = rewrite_container_urls(
            env, client=self.client, apps_network=self.settings.apps_network
        )
        runtime_env = _apply_node_network_defaults(runtime_env)
        name = f"app-{slug}"
        target_network = self.ensure_network(tenant_id=tenant_id)
        existing = None
        try:
            existing = self.client.containers.get(name)
        except Exception:
            existing = None

        labels = {
            "agentcloud.managed": "true",
            LABEL_KIND: "app",
            LABEL_SLUG: slug,
            LABEL_DEPLOYMENT: deployment_id,
            LABEL_PORT: str(port),
            **self.router_labels(slug, port),
        }
        if tenant_id:
            labels["agentcloud.tenant"] = tenant_id[:64]

        # Blue/green zero-downtime replacement when a live revision already exists
        launch_name = f"{name}-next" if existing is not None else name
        if existing is not None:
            self._remove_container(launch_name)

        deploy_kwargs: dict[str, Any] = {
            "name": launch_name,
            "detach": True,
            "network": target_network,
            "environment": runtime_env,
            "labels": labels,
            **AppRuntimeConfig.from_settings(self.settings).container_kwargs(),
        }
        if needs_host_gateway or rewrites or extract_db_targets(runtime_env):
            deploy_kwargs["extra_hosts"] = {"host.docker.internal": "host-gateway"}
        if db_network:
            container = self.client.containers.create(image, **deploy_kwargs)
            self.client.networks.get(db_network).connect(container)
            if target_network != self.settings.apps_network:
                try:
                    self.ensure_network(self.settings.apps_network)
                    self.client.networks.get(self.settings.apps_network).connect(container)
                except Exception:
                    pass
            container.start()
        else:
            container = self.client.containers.run(image, **deploy_kwargs)
            if target_network != self.settings.apps_network:
                try:
                    self.ensure_network(self.settings.apps_network)
                    self.client.networks.get(self.settings.apps_network).connect(container)
                except Exception:
                    pass

        if existing is not None:
            healthy = True
            if hasattr(container, "reload"):
                for _ in range(10):
                    try:
                        container.reload()
                        if getattr(container, "status", "running") in {"running", "created"}:
                            break
                    except Exception:
                        pass
                    time.sleep(0.2)
                if getattr(container, "status", "running") in {"exited", "dead"}:
                    healthy = False
            if not healthy:
                try:
                    container.remove(force=True)
                except Exception:
                    pass
                raise RuntimeError(f"Replacement container for '{slug}' failed startup check; kept previous revision live")
            self._remove_container(name)
            try:
                container.rename(name)
            except Exception:
                pass
        payload = {
            "url": self.settings.app_url(slug),
            "container_id": container.id,
            "container_name": name,
            "port": port,
        }
        if tenant_id:
            payload["network"] = target_network
        return payload

    def stop(self, slug: str) -> dict[str, Any]:
        container = self._get(slug)
        container.stop(timeout=10)
        return {"slug": slug, "status": "stopped"}

    def start(self, slug: str) -> dict[str, Any]:
        container = self._get(slug)
        container.start()
        return {"slug": slug, "status": "running"}

    def remove(self, slug: str, remove_image: bool = True) -> dict[str, Any]:
        validate_slug(slug)
        image = None
        dep_id = ""
        try:
            container = self._get(slug)
            image = container.attrs.get("Config", {}).get("Image")
            dep_id = (container.labels or {}).get(LABEL_DEPLOYMENT, "")
        except LookupError:
            container = None
        self._remove_container(f"app-{slug}")
        if dep_id:
            try:
                DatabaseProvisioner(self._client_provider, self.settings).cleanup(dep_id)
            except Exception:
                pass
        if remove_image and image and image.startswith("agentcloud/app-"):
            try:
                self.client.images.remove(image, force=True)
            except Exception:
                pass
        return {"slug": slug, "removed": container is not None}

    def logs(self, slug: str, tail: int = 200) -> str:
        return self._get(slug).logs(tail=max(1, min(tail, 5000)), timestamps=True).decode("utf-8", errors="replace")

    def follow_logs(self, slug: str, tail: int = 50) -> Iterator[bytes]:
        return self._get(slug).logs(stream=True, follow=True, tail=max(1, min(tail, 1000)), timestamps=True)

    def list_apps(self) -> list[dict[str, Any]]:
        apps = []
        for c in self.client.containers.list(all=True, filters={"label": [f"{LABEL_KIND}=app"]}):
            labels = c.labels or {}
            apps.append({
                "slug": labels.get(LABEL_SLUG),
                "deployment_id": labels.get(LABEL_DEPLOYMENT),
                "port": int(labels.get(LABEL_PORT) or 0),
                "container_id": c.id,
                "status": c.status,
                "url": self.settings.app_url(labels.get(LABEL_SLUG, "")),
            })
        return apps

    def traefik_dynamic_config(self) -> dict[str, Any]:
        """Route table polled by Traefik's HTTP provider, so Traefik needs no Docker socket.

        Honours ``APPS_ROUTING_MODE``:
        - ``subdomain``  → ``Host(`<slug>.<apps_domain>`)``
        - ``pathprefix`` → ``Host(`<apps_domain>`) && PathPrefix(`/<slug>`)``
          (adds a StripPrefixRegex middleware so the app never sees the slug prefix)
        """
        import os as _os
        routing_mode = getattr(self.settings, "apps_routing_mode", _os.environ.get("APPS_ROUTING_MODE", "subdomain")).lower()

        routers: dict[str, Any] = {}
        services: dict[str, Any] = {}
        middlewares: dict[str, Any] = {}

        running_apps = [a for a in self.list_apps() if a["status"] == "running" and a["slug"] and a["port"]]

        if routing_mode != "pathprefix":
            for app in running_apps:
                slug = app["slug"]
                name = f"app-{slug}"
                router: dict[str, Any] = {
                    "rule": f"Host(`{slug}.{self.settings.apps_domain}`)",
                    "service": name,
                    "entryPoints": [self.settings.apps_entrypoint],
                }
                if self.settings.apps_cert_resolver:
                    router["tls"] = {"certResolver": self.settings.apps_cert_resolver}
                routers[name] = router
                services[name] = {"loadBalancer": {"servers": [{"url": f"http://{name}:{app['port']}"}]}}
            return {"http": {"routers": routers, "services": services}}

        services["docker-tester-proxy"] = {
            "loadBalancer": {"servers": [{"url": "http://docker-tester:9999"}]}
        }

        for app in running_apps:
            slug = app["slug"]
            name = f"app-{slug}"

            # Internal host used by docker-tester's subpath proxy to reach the raw app container
            routers[f"{name}-internal"] = {
                "rule": f"Host(`{slug}.internal.agentcloud`)",
                "service": name,
                "entryPoints": [self.settings.apps_entrypoint],
                "priority": 110,
            }

            to_proxy_mw = f"{name}-to-proxy"
            path_rule = (
                f"(Host(`{self.settings.apps_domain}`) || Host(`localhost`) || Host(`127.0.0.1`)) && "
                f"(PathPrefix(`/apps/{slug}`) || PathPrefix(`/{slug}`))"
            )
            routers[f"{name}-path"] = {
                "rule": path_rule,
                "service": "docker-tester-proxy",
                "entryPoints": [self.settings.apps_entrypoint],
                "middlewares": [to_proxy_mw],
                "priority": 100,
            }
            middlewares[to_proxy_mw] = {
                "replacePathRegex": {
                    "regex": f"^/(?:apps/)?{slug}(-[a-z0-9]+)?(/.*)?$",
                    "replacement": f"/proxy/{slug}$2",
                }
            }

            subdomain_rule = (
                f"Host(`{slug}.{self.settings.apps_domain}`) || "
                f"Host(`{slug}.apps.localhost`) || "
                f"Host(`{slug}.localhost`) || "
                f"HostRegexp(`^{slug}.*\\.{self.settings.apps_domain}$`) || "
                f"HostRegexp(`^{slug}.*\\.apps\\.localhost$`) || "
                f"HostRegexp(`^{slug}.*\\.localhost$`)"
            )
            routers[f"{name}-subdomain"] = {
                "rule": subdomain_rule,
                "service": name,
                "entryPoints": [self.settings.apps_entrypoint],
                "priority": 90,
            }

            # Route root-relative subresource/API requests (/_next/*, /vanta/*, /assets/*, /api/*)
            # initiated from /apps/<slug> back to that same app via Referer matching, while NEVER
            # hijacking '/' or '/apps/*' or '/agentcloud*'.
            ref_headers_mw = f"{name}-ref-headers"
            ref_proxy_mw = f"{name}-ref-proxy"
            routers[f"{name}-referer"] = {
                "rule": (
                    f"(Host(`{self.settings.apps_domain}`) || Host(`localhost`) || Host(`127.0.0.1`)) && "
                    f"!Path(`/`) && !PathPrefix(`/apps/`) && !PathPrefix(`/agentcloud`) && "
                    f"(HeaderRegexp(`Referer`, `/apps/{slug}(?:/|\\?|$)`) || HeaderRegexp(`Referer`, `/{slug}(?:/|\\?|$)`))"
                ),
                "service": "docker-tester-proxy",
                "entryPoints": [self.settings.apps_entrypoint],
                "middlewares": [ref_headers_mw, ref_proxy_mw],
                "priority": 80,
            }
            middlewares[ref_headers_mw] = {
                "headers": {"customRequestHeaders": {"X-AgentCloud-From-Referer": "1"}}
            }
            middlewares[ref_proxy_mw] = {
                "replacePathRegex": {
                    "regex": "^(.*)$",
                    "replacement": f"/proxy/{slug}$1",
                }
            }

            if self.settings.apps_cert_resolver:
                routers[f"{name}-subdomain"]["tls"] = {"certResolver": self.settings.apps_cert_resolver}

            services[name] = {"loadBalancer": {"servers": [{"url": f"http://{name}:{app['port']}"}]}}

        # Also support alias / generic names like fastapi-service & ai-algo-backend pointing to backend
        backend_app = next((f"app-{a['slug']}" for a in running_apps if "backend" in a["slug"]), None)
        if backend_app:
            routers["fastapi-service-subdomain"] = {
                "rule": (
                    "Host(`fastapi-service.apps.localhost`) || "
                    "Host(`fastapi-service.localhost`) || "
                    "Host(`fastapi-service.agentcloud.kiitroboticsociety.in`) || "
                    "Host(`ai-algo-backend.apps.localhost`) || "
                    "Host(`ai-algo-backend.localhost`) || "
                    "HostRegexp(`^ai-algo-backend.*\\.apps\\.localhost$`) || "
                    "HostRegexp(`^ai-algo-backend.*\\.localhost$`)"
                ),
                "service": backend_app,
                "entryPoints": [self.settings.apps_entrypoint],
                "priority": 85,
            }

        # Dedicated route for AgentCloud control plane
        routers["agentcloud-control-plane"] = {
            "rule": f"(Host(`{self.settings.apps_domain}`) || Host(`localhost`)) && PathPrefix(`/agentcloud`)",
            "service": "platform-frontend",
            "entryPoints": [self.settings.apps_entrypoint],
            "priority": 50,
            "middlewares": ["agentcloud-strip"],
        }
        middlewares["agentcloud-strip"] = {
            "stripPrefixRegex": {"regex": ["^/agentcloud"]}
        }
        platform_frontend_url = self._resolve_platform_frontend_url()
        services["platform-frontend"] = {
            "loadBalancer": {"servers": [{"url": platform_frontend_url}]}
        }

        # Fallback router for the root domain ALWAYS serves the AgentCloud platform UI (never hijack '/' with a user app)
        fallback_service = "platform-frontend"
        routers["root-fallback"] = {
            "rule": (
                f"Host(`{self.settings.apps_domain}`) || "
                f"Host(`localhost`) || "
                f"Host(`127.0.0.1`) || "
                f"HostRegexp(`^.+\\.apps\\.localhost$`) || "
                f"HostRegexp(`^.+\\.localhost$`)"
            ),
            "service": fallback_service,
            "entryPoints": [self.settings.apps_entrypoint],
            "priority": 1,
        }

        result: dict[str, Any] = {"http": {"routers": routers, "services": services}}
        if middlewares:
            result["http"]["middlewares"] = middlewares
        return result

    def _resolve_platform_frontend_url(self) -> str:
        """Return ``http://frontend:8501`` when containerized, else host dev server ``http://<gateway>:3000``."""
        try:
            for c in self.client.containers.list(filters={"status": "running"}):
                if c.name in {"frontend", "agentcloud-frontend-1"}:
                    return "http://frontend:8501"
            for net_name in ("agentcloud_platform", "platform"):
                try:
                    net = self.client.networks.get(net_name)
                    configs = (net.attrs or {}).get("IPAM", {}).get("Config") or []
                    for cfg in configs:
                        gw = cfg.get("Gateway")
                        if gw:
                            return f"http://{gw}:3000"
                except Exception:
                    continue
        except Exception:
            pass
        return "http://frontend:8501"

    def _get(self, slug: str) -> Any:
        validate_slug(slug)
        try:
            return self.client.containers.get(f"app-{slug}")
        except Exception as exc:
            raise LookupError(f"App '{slug}' not found") from exc

    def _remove_container(self, name: str) -> None:
        try:
            self.client.containers.get(name).remove(force=True)
        except Exception:
            pass


def reconcile_orphans(client: Any, workspace_root: str | None) -> dict[str, Any]:
    """Startup cleanup: sandboxes, test and probe containers never outlive a docker-tester process.

    App containers are left alone (their restart policy keeps them up across reboots); the
    backend worker compares them with the database via ``GET /apps``.
    """
    removed_containers: list[str] = []
    for container in client.containers.list(all=True, filters={"label": ["agentcloud.managed=true"]}):
        labels = container.labels or {}
        if labels.get(LABEL_KIND) == "app":
            continue
        if labels.get("agentcloud.sandbox.id") or labels.get(LABEL_KIND) in {"test", "probe"}:
            try:
                container.remove(force=True)
                removed_containers.append(container.name)
            except Exception:
                pass

    removed_networks: list[str] = []
    for network in client.networks.list(filters={"label": ["agentcloud.managed=true"]}):
        if network.name.startswith(("sbx-net-", "agc-test-")):
            try:
                network.remove()
                removed_networks.append(network.name)
            except Exception:
                pass

    removed_dirs: list[str] = []
    if workspace_root:
        root = Path(workspace_root)
        if root.is_dir():
            for child in root.iterdir():
                if child.is_dir() and child.name.startswith("sbx-"):
                    shutil.rmtree(child, ignore_errors=True)
                    removed_dirs.append(child.name)

    apps = [c.name for c in client.containers.list(all=True, filters={"label": [f"{LABEL_KIND}=app"]})]
    return {
        "removed_containers": removed_containers,
        "removed_networks": removed_networks,
        "removed_workspaces": removed_dirs,
        "adopted_apps": apps,
    }
