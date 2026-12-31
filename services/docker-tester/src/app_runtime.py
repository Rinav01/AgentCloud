"""Running built images: smoke tests on an internal network, long-lived app containers, and
the app-router routes that publish them at https://<slug>.<APPS_DOMAIN>.
"""

from __future__ import annotations

import concurrent.futures
import json
import logging
import re
import secrets
import shlex
import shutil
import time
import urllib.parse
import uuid
from pathlib import Path
from typing import Any, Callable, Iterator, Literal

import docker.errors
from pydantic import BaseModel, ConfigDict, Field, field_validator

from sandbox.config import parse_memory_to_bytes
import instance
from idle_state import IdleState
from settings import TesterSettings
from shared.public_url import validate_slug as _shared_validate_slug

logger = logging.getLogger("agentcloud.docker_tester.app_runtime")

SLUG_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")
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
    """Rewrite loopback Postgres URLs to an isolated apps-network container when present.

    Never maps untrusted containers to host.docker.internal / host-gateway.
    """
    out = dict(env or {})
    rewrites: list[dict[str, Any]] = []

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
            if not pg_container:
                continue
            new_host = pg_container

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

    return out, rewrites, False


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

    cpu_limit: float = Field(default=1.0, gt=0.0)
    memory_limit: str | int = "1g"
    pids_limit: int = Field(default=256, gt=0)
    run_as_user: str | None = "10001:10001"
    restart_policy: Literal["unless-stopped", "no", "always", "on-failure"] = "on-failure"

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
    return _shared_validate_slug(slug)


def _remove_quietly(obj: Any) -> None:
    if obj is None:
        return
    try:
        obj.remove(force=True) if hasattr(obj, "kill") else obj.remove()
    except Exception:
        pass


_MIGRATE_SKIPPED = "AGENTCLOUD_MIGRATION_SKIPPED"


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
            instance.scoped(f"agentcloud-db-{short}"),
            instance.scoped(f"agc-db-{short}"),
            instance.scoped(f"agc-pgdata-{short}"),
        )

    @staticmethod
    def _container_password(container: Any) -> str:
        """Read the password a running database container was started with."""
        env = ((getattr(container, "attrs", None) or {}).get("Config") or {}).get("Env")
        for item in env if isinstance(env, list) else []:
            key, _, value = str(item).partition("=")
            if key == "POSTGRES_PASSWORD":
                return value
        return ""

    def _wait_ready(self, container: Any, user: str, db: str, timeout: float = 35.0) -> str | None:
        """Return None once Postgres accepts connections, else the last error."""
        deadline = time.monotonic() + timeout
        last_err = ""
        while time.monotonic() < deadline:
            try:
                res = container.exec_run(["pg_isready", "-U", user, "-d", db])
                if res.exit_code == 0:
                    return None
                last_err = (res.output or b"").decode("utf-8", errors="replace").strip()
            except Exception as exc:
                last_err = str(exc)
            time.sleep(0.5)
        return last_err or "timeout"

    def _set_password(self, container: Any, user: str, db: str, password: str, timeout: float = 15.0) -> str | None:
        """Postgres ignores POSTGRES_PASSWORD on an initialised volume, so set it explicitly."""
        deadline = time.monotonic() + timeout
        while True:
            res = container.exec_run(
                ["psql", "-U", user, "-d", db, "-v", "ON_ERROR_STOP=1", "-c", f"ALTER USER {user} PASSWORD '{password}'"]
            )
            if res.exit_code == 0:
                return None
            if time.monotonic() >= deadline:
                detail = (res.output or b"").decode("utf-8", errors="replace").strip()
                return detail.replace(password, "***") or "ALTER USER failed"
            time.sleep(0.5)

    def _connection_info(
        self, container_name: str, network_name: str, volume_name: str, user: str, password: str, db: str, *, created: bool
    ) -> dict[str, Any]:
        database_url = f"postgresql://{user}:{password}@{container_name}:5432/{db}"
        return {
            "container_name": container_name,
            "network_name": network_name,
            "volume_name": volume_name,
            "database_url": database_url,
            "masked_url": mask_url_password(database_url),
            "created": created,
        }

    def provision(self, deployment_id: str, db_name: str = "app") -> dict[str, Any]:
        """Create the deployment's database, or reattach to the one it already has.

        Safe to call on every deploy: a healthy database keeps running with the same password (the
        live app may still be using it), and a volume that existed beforehand is never removed.
        """
        safe_db = re.sub(r"[^a-zA-Z0-9_]", "_", db_name or "app")[:32] or "app"
        container_name, network_name, volume_name = self.resource_names(deployment_id)
        password = secrets.token_hex(16)
        user = "agentcloud"
        labels = {
            **instance.managed_labels(),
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

        try:
            self.client.volumes.get(volume_name)
            volume_existed = True
        except Exception:
            volume_existed = False

        try:
            existing = self.client.containers.get(container_name)
        except Exception:
            existing = None
        if existing is not None:
            current_password = self._container_password(existing) if volume_existed else ""
            if current_password:
                try:
                    if existing.status != "running":
                        existing.start()
                    if self._wait_ready(existing, user, safe_db) is None:
                        logger.info("reusing provisioned postgres container", extra={"deployment_id": deployment_id})
                        return self._connection_info(
                            container_name, net.name, volume_name, user, current_password, safe_db, created=False
                        )
                except Exception as exc:
                    logger.warning("existing database container unusable; recreating it: %s", exc)
            _remove_quietly(existing)

        if not volume_existed:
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
            nano_cpus=1_000_000_000,
            pids_limit=128,
            cap_drop=["ALL"],
            cap_add=["CHOWN", "DAC_OVERRIDE", "FOWNER", "SETGID", "SETUID"],
            security_opt=["no-new-privileges:true"],
            restart_policy={"Name": "unless-stopped"},
            labels=labels,
        )

        error = self._wait_ready(container, user, safe_db)
        if error is None and volume_existed:
            error = self._set_password(container, user, safe_db, password)
        if error is not None:
            if volume_existed:
                # The volume holds the user's data: drop only the container we just started.
                _remove_quietly(container)
            else:
                self.cleanup(deployment_id)
            raise RuntimeError(f"Provisioned Postgres did not become ready: {error}")

        info = self._connection_info(
            container_name, net.name, volume_name, user, password, safe_db, created=not volume_existed
        )
        logger.info(
            "provisioned postgres container",
            extra={"deployment_id": deployment_id, "db_url": info["masked_url"], "db_created": info["created"]},
        )
        return info

    def migrate(
        self,
        *,
        deployment_id: str,
        image: str,
        database_url: str,
        db_network: str | None = None,
        seed_command: str | None = None,
        run_seed: bool = True,
    ) -> dict[str, Any]:
        """Apply the app's Prisma schema. Never discards data: a destructive change fails instead."""
        started = time.monotonic()
        clean_db_url = _strip_surrounding_quotes(database_url)
        runtime_env, _, _ = rewrite_container_urls(
            {"DATABASE_URL": clean_db_url},
            client=self.client,
            apps_network=self.settings.apps_network,
        )
        runtime_env = _apply_node_network_defaults(runtime_env)
        run_net = db_network or self.settings.apps_network
        script = (
            'if [ -n "$(ls prisma/*.prisma prisma/schema/*.prisma 2>/dev/null)" ]; then '
            "  if ! npx --no-install prisma --version >/dev/null 2>&1; then "
            f"    echo '{_MIGRATE_SKIPPED}: the Prisma CLI is not in this image'; exit 0; "
            "  fi; "
            "  if ls prisma/migrations/*/migration.sql >/dev/null 2>&1; then "
            "    npx --no-install prisma migrate deploy || exit 1; "
            "  else "
            "    skip_generate=''; "
            "    if npx --no-install prisma db push --help 2>&1 | grep -q -e --skip-generate; then skip_generate=--skip-generate; fi; "
            "    npx --no-install prisma db push $skip_generate || exit 1; "
            "  fi; "
            "fi"
        )
        if seed_command:
            if re.search(r"[;&|`$()<>\r\n]", seed_command):
                raise ValueError("seed_command contains forbidden shell metacharacters")
            seed_tokens = shlex.split(seed_command)
            _allowed_seed_bins = {"node", "npx", "npm", "python", "python3", "alembic", "flask", "prisma"}
            if not seed_tokens or seed_tokens[0] not in _allowed_seed_bins:
                raise ValueError("seed_command executable is not permitted")
            safe_seed = shlex.join(seed_tokens)
            if run_seed:
                script += f" && ({safe_seed} || true)"
        elif run_seed:
            script += (
                " && if [ -f prisma/seed.ts ] || [ -f prisma/seed.js ] || [ -f prisma/seed.mjs ]; then "
                "  (npx --no-install prisma db seed || node prisma/seed.js || true); "
                "fi"
            )

        migrate_runtime = AppRuntimeConfig.from_settings(
            self.settings,
            memory_limit="512m",
            pids_limit=256,
            restart_policy="no",
        )
        run_kwargs: dict[str, Any] = {
            "command": ["sh", "-c", script],
            "entrypoint": "",
            "network": run_net,
            "environment": runtime_env,
            "labels": {
                **instance.managed_labels(),
                LABEL_KIND: "db-migrate",
                LABEL_DEPLOYMENT: deployment_id,
            },
            "remove": False,
            **migrate_runtime.container_kwargs(),
        }

        cnt = None
        output = ""
        exit_code = 1
        try:
            cnt = self.client.containers.run(image, detach=True, **run_kwargs)
            result = cnt.wait(timeout=180)
            exit_code = int((result or {}).get("StatusCode", 1))
            output = cnt.logs(stdout=True, stderr=True).decode("utf-8", errors="replace")[-10_000:]
        except Exception as exc:
            if cnt is None and re.search(r'exec: "sh"|"sh": executable file not found', str(exc)):
                # Distroless images have no shell, so there is no Prisma CLI to run either.
                exit_code = 0
                output = f"{_MIGRATE_SKIPPED}: this image has no shell"
            else:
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
            "migrated": exit_code == 0 and _MIGRATE_SKIPPED not in output,
            "skipped": exit_code == 0 and _MIGRATE_SKIPPED in output,
            "exit_code": exit_code,
            "output": output,
            "duration": round(time.monotonic() - started, 2),
        }

    def cleanup(self, deployment_id: str) -> dict[str, Any]:
        """Permanently delete the database, data included. Only for deleting a deployment."""
        container_name, network_name, volume_name = self.resource_names(deployment_id)
        report: dict[str, Any] = {"failed": []}
        for kind, name, find, options in (
            ("container", container_name, self.client.containers.get, {"force": True}),
            ("network", network_name, self.client.networks.get, {}),
            ("volume", volume_name, self.client.volumes.get, {"force": True}),
        ):
            report[f"removed_{kind}"] = False
            try:
                find(name).remove(**options)
                report[f"removed_{kind}"] = True
            except docker.errors.NotFound:
                pass
            except Exception as exc:
                logger.warning("could not remove database %s %s: %s", kind, name, exc)
                report["failed"].append(kind)
        return report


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
        runtime_env, rewrites, _ = rewrite_container_urls(
            env, client=client, apps_network=self.settings.apps_network
        )
        db_targets = extract_db_targets(runtime_env)
        allow_external_net = bool(db_targets)
        run_id = uuid.uuid4().hex[:10]
        labels = {**instance.managed_labels(), LABEL_KIND: "test", LABEL_DEPLOYMENT: deployment_id}
        started = time.monotonic()
        network = app = probe = None
        logs = ""
        try:
            network = client.networks.create(
                f"agc-test-{run_id}", driver="bridge", internal=not allow_external_net, labels=labels
            )

            if db_targets:
                db_err = self._check_db_reachability(
                    client, network.name, db_targets, extra_hosts=None, labels=labels, db_network=db_network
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


class ReplacementStartupError(RuntimeError):
    """Raised when a replacement (-next) container fails startup or readiness checks."""

    def __init__(
        self,
        detail: str,
        *,
        container_logs: str = "",
        exit_code: int | None = None,
        timed_out: bool = False,
        previous_revision_kept: bool = True,
    ) -> None:
        super().__init__(detail)
        self.detail = detail
        self.container_logs = container_logs
        self.exit_code = exit_code
        self.timed_out = timed_out
        self.previous_revision_kept = previous_revision_kept


class AppDeployer:
    """Long-lived app containers named ``app-<slug>`` on the shared apps network."""

    def __init__(self, client_provider: Callable[[], Any], settings: TesterSettings) -> None:
        self._client_provider = client_provider
        self.settings = settings
        self.idle = IdleState(getattr(settings, "workspace_root", None))

    @property
    def client(self) -> Any:
        return self._client_provider()

    def tenant_network_name(self, tenant_id: str | None, slug: str = "") -> str:
        key = tenant_id or slug or "default"
        import hashlib
        digest = hashlib.sha256(key.encode("utf-8")).hexdigest()[:12]
        return f"{instance.tenant_network_prefix()}{digest}"

    def _attach_router_to_network(self, network_name: str) -> None:
        """Attach app-router to the isolated tenant network so no shared app network is needed."""
        try:
            net = self.client.networks.get(network_name)
        except Exception:
            return
        router = self._router_container()
        if router is None:
            logger.warning("app-router container not found; cannot attach it to %s", network_name)
            return
        try:
            nets = (router.attrs or {}).get("NetworkSettings", {}).get("Networks") or {}
            if network_name not in nets:
                net.connect(router)
        except Exception as exc:
            logger.warning("could not attach app-router to %s: %s", network_name, exc)

    def _router_container(self) -> Any | None:
        for router_name in instance.router_container_names():
            try:
                return self.client.containers.get(router_name)
            except Exception:
                continue
        return None

    def repair_networks(self) -> dict[str, Any]:
        """Idempotent heal of edge<->app connectivity. Never removes a container.

        * Tenant networks created with ICC off (legacy bug: the router could not reach apps) are
          recreated with ICC on and every member is re-attached with its aliases.
        * The router is (re)attached to the tenant network of every app, which is lost whenever the
          router container is recreated.
        * Every running app is re-registered with the router.
        """
        healed: list[str] = []
        attached: list[str] = []
        for app in self.list_apps():
            for net_name in self._tenant_networks_of(app["name"]):
                try:
                    net = self.client.networks.get(net_name)
                except Exception:
                    continue
                opts = (net.attrs or {}).get("Options") or {}
                if str(opts.get("com.docker.network.bridge.enable_icc", "true")).lower() == "false":
                    if self._recreate_network_with_icc(net):
                        healed.append(net_name)
                router = self._router_container()
                if router is not None:
                    router.reload()
                    nets = (router.attrs or {}).get("NetworkSettings", {}).get("Networks") or {}
                    if net_name not in nets:
                        self.client.networks.get(net_name).connect(router)
                        attached.append(net_name)
            if app["status"] in {"running", "sleeping"} and app["slug"] and app["port"]:
                self._sync_app_router("upsert", app["slug"], upstream_host=app["name"], port=app["port"], network=app["network"])
        return {"healed_networks": sorted(set(healed)), "router_attached": sorted(set(attached))}

    def _tenant_networks_of(self, container_name: str) -> list[str]:
        try:
            attrs = self.client.containers.get(container_name).attrs or {}
        except Exception:
            return []
        nets = (attrs.get("NetworkSettings", {}) or {}).get("Networks") or {}
        return [n for n in nets if n.startswith(instance.tenant_network_prefix())]

    def _recreate_network_with_icc(self, net: Any) -> bool:
        name = net.name
        old_id = net.id
        labels = (net.attrs or {}).get("Labels") or {}
        members: list[tuple[Any, list[str]]] = []
        for cid in list(((net.attrs or {}).get("Containers") or {}).keys()):
            try:
                c = self.client.containers.get(cid)
            except Exception:
                continue
            ep = ((c.attrs or {}).get("NetworkSettings", {}).get("Networks") or {}).get(name, {})
            aliases = [a for a in (ep.get("Aliases") or []) if a and not cid.startswith(a)]
            members.append((c, aliases))
        for c, _ in members:
            net.disconnect(c, force=True)
        self._remove_tenant_egress_firewall(name, old_id)
        net.remove()
        new_net = self.client.networks.create(
            name,
            driver="bridge",
            options={"com.docker.network.bridge.enable_icc": "true"},
            labels=labels,
        )
        for c, aliases in members:
            new_net.connect(c, aliases=aliases or None)
        self._apply_tenant_egress_firewall(name)
        logger.warning("recreated tenant network %s with ICC on (%d member(s) re-attached)", name, len(members))
        return True

    def _apply_tenant_egress_firewall(self, network_name: str) -> None:
        """Bridge egress & host-INPUT isolation: block RFC1918, CGNAT, link-local, IPv6 ULA/link-local, and host INPUT."""
        import os as _os
        import sys as _sys

        require_strict = (
            _os.getenv("REQUIRE_EGRESS_FIREWALL", "").strip().lower() in {"1", "true", "yes"}
            or (
                _os.getenv("ENVIRONMENT", "").strip().lower() in {"production", "prod"}
                and _os.getenv("AGENTCLOUD_TEST_MODE", "").strip().lower() not in {"1", "true", "yes"}
            )
        )
        try:
            net = self.client.networks.get(network_name)
            net_id = getattr(net, "id", "") or ""
            if not net_id:
                if require_strict:
                    raise RuntimeError(f"Tenant network {network_name!r} has no Docker ID for egress firewall")
                return
            bridge = f"br-{net_id[:12]}"
            cmds = (
                f"iptables -C DOCKER-USER -i {bridge} -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT 2>/dev/null || "
                f"iptables -I DOCKER-USER -i {bridge} -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT; "
                f"for cidr in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16 100.64.0.0/10; do "
                f"  iptables -C DOCKER-USER -i {bridge} -d $cidr -j DROP 2>/dev/null || "
                f"  iptables -A DOCKER-USER -i {bridge} -d $cidr -j DROP; "
                f"done; "
                f"iptables -C INPUT -i {bridge} -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT 2>/dev/null || "
                f"iptables -I INPUT -i {bridge} -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT; "
                f"iptables -C INPUT -i {bridge} -j DROP 2>/dev/null || "
                f"iptables -A INPUT -i {bridge} -j DROP; "
                f"if command -v ip6tables >/dev/null 2>&1; then "
                f"  for cidr6 in fc00::/7 fe80::/10; do "
                f"    ip6tables -C DOCKER-USER -i {bridge} -d $cidr6 -j DROP 2>/dev/null || "
                f"    ip6tables -A DOCKER-USER -i {bridge} -d $cidr6 -j DROP 2>/dev/null || true; "
                f"  done; "
                f"  ip6tables -C INPUT -i {bridge} -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT 2>/dev/null || "
                f"  ip6tables -I INPUT -i {bridge} -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT 2>/dev/null || true; "
                f"  ip6tables -C INPUT -i {bridge} -j DROP 2>/dev/null || "
                f"  ip6tables -A INPUT -i {bridge} -j DROP 2>/dev/null || true; "
                f"fi"
            )
            self.client.containers.run(
                "alpine:3.20",
                command=["sh", "-c", cmds],
                network_mode="host",
                cap_add=["NET_ADMIN"],
                remove=True,
                detach=False,
            )
        except Exception as exc:
            logger.error("Failed to apply tenant egress firewall for %s: %s", network_name, exc)
            if require_strict:
                raise RuntimeError(f"Tenant egress firewall failed closed for {network_name}: {exc}") from exc

    def ensure_network(self, network_name: str | None = None, *, tenant_id: str | None = None, slug: str = "") -> str:
        target_net = network_name or self.tenant_network_name(tenant_id, slug=slug)
        try:
            self.client.networks.get(target_net)
        except Exception:
            labels = instance.managed_labels()
            if tenant_id:
                labels["agentcloud.tenant"] = tenant_id[:64]
            self.client.networks.create(
                target_net,
                driver="bridge",
                # Isolation between tenants comes from one bridge per tenant. ICC must stay ON inside
                # it: with ICC off even the edge router (attached to every tenant network) cannot
                # reach the app, which was the "router times out on the new app" bug.
                options={"com.docker.network.bridge.enable_icc": "true"},
                labels=labels,
            )
        self._attach_router_to_network(target_net)
        self._apply_tenant_egress_firewall(target_net)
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
        startup_timeout_seconds: float | None = None,
        health_endpoint: str | None = None,
    ) -> dict[str, Any]:
        validate_slug(slug)
        env = validate_env(env)
        runtime_env, rewrites, _ = rewrite_container_urls(
            env, client=self.client, apps_network=self.settings.apps_network
        )
        runtime_env = _apply_node_network_defaults(runtime_env)
        name = instance.app_container_name(slug)
        target_network = self.ensure_network(tenant_id=tenant_id or deployment_id, slug=slug)
        existing = None
        previous_image: str | None = None
        try:
            existing = self.client.containers.get(name)
            img = getattr(existing, "image", None)
            tags = getattr(img, "tags", None) or []
            previous_image = tags[0] if tags else getattr(img, "id", None)
        except Exception:
            existing = None

        labels = {
            **instance.managed_labels(),
            LABEL_KIND: "app",
            LABEL_SLUG: slug,
            LABEL_DEPLOYMENT: deployment_id,
            LABEL_PORT: str(port),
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
        if db_network:
            container = self.client.containers.create(image, **deploy_kwargs)
            self.client.networks.get(db_network).connect(container)
            container.start()
        else:
            container = self.client.containers.run(image, **deploy_kwargs)

        if existing is not None:
            healthy = False
            exited_early = False
            exit_code: int | None = None
            container_logs = ""
            if hasattr(container, "reload"):
                import http.client as _http_client
                import os as _os

                default_timeout = float(_os.getenv("DEPLOY_STARTUP_TIMEOUT_SECONDS", "60") or "60")
                timeout_s = max(1.0, float(startup_timeout_seconds if startup_timeout_seconds is not None else default_timeout))
                probe_path = (health_endpoint or "/").strip() or "/"
                if not probe_path.startswith("/"):
                    probe_path = f"/{probe_path}"
                deadline = time.monotonic() + timeout_s
                interval = 0.5

                try:
                    while True:
                        try:
                            container.reload()
                            status = getattr(container, "status", "running")
                            state_info = (getattr(container, "attrs", None) or {}).get("State") or {}
                            if status in {"exited", "dead"}:
                                exited_early = True
                                raw_code = state_info.get("ExitCode")
                                exit_code = int(raw_code) if raw_code is not None else None
                                break
                            health_status = ((state_info.get("Health") or {}).get("Status") or "").lower()
                            if status == "running" and health_status == "healthy":
                                healthy = True
                                break
                            nets = ((getattr(container, "attrs", None) or {}).get("NetworkSettings", {}).get("Networks") or {})
                            ip = next((v.get("IPAddress") for v in nets.values() if isinstance(v, dict) and v.get("IPAddress")), "")
                            if ip:
                                try:
                                    conn = _http_client.HTTPConnection(ip, int(port), timeout=2.0)
                                    try:
                                        conn.request("GET", probe_path)
                                        resp = conn.getresponse()
                                        resp.read()
                                        if resp.status < 500:
                                            healthy = True
                                            break
                                    finally:
                                        conn.close()
                                except OSError:
                                    # docker-tester sits on [platform], isolated from tenant bridges; verify inside container
                                    if hasattr(container, "exec_run"):
                                        probe_url = f"http://127.0.0.1:{int(port)}{probe_path}"
                                        port_str = str(int(port))
                                        port_hex = f"{int(port):04X}"
                                        probe_script = (
                                            'if command -v curl >/dev/null 2>&1; then '
                                            'code=$(curl -sS -o /dev/null -w "%{http_code}" --max-time 2 "$1" 2>/dev/null) && [ "$code" -ge 100 ] && [ "$code" -lt 500 ]; '
                                            'elif command -v wget >/dev/null 2>&1; then wget -qO- -T 2 "$1" >/dev/null 2>&1; '
                                            'elif command -v bun >/dev/null 2>&1; then bun -e "fetch(process.argv[1]).then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))" "$1"; '
                                            'elif command -v node >/dev/null 2>&1; then node -e "fetch(process.argv[1]).then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))" "$1"; '
                                            'elif command -v python3 >/dev/null 2>&1; then python3 -c "import sys,urllib.request,urllib.error\ntry:\n r=urllib.request.urlopen(sys.argv[1],timeout=2)\n s=r.status\nexcept urllib.error.HTTPError as e:\n s=e.code\nsys.exit(0 if s<500 else 1)" "$1"; '
                                            'elif command -v nc >/dev/null 2>&1; then nc -z 127.0.0.1 "$2" 2>/dev/null; '
                                            'else grep -qiE ":$3 [0-9A-F]+:0000 0A " /proc/net/tcp /proc/net/tcp6 2>/dev/null; fi'
                                        )
                                        ex = container.exec_run(
                                            ["sh", "-c", probe_script, "_", probe_url, port_str, port_hex]
                                        )
                                        if getattr(container, "status", "") == "running" and getattr(ex, "exit_code", 1) == 0:
                                            healthy = True
                                            break
                        except Exception:
                            pass
                        if time.monotonic() >= deadline:
                            break
                        time.sleep(min(interval, max(0.05, deadline - time.monotonic())))
                        interval = min(1.0, interval * 1.25)

                    if not healthy:
                        try:
                            raw_logs = container.logs(tail=50)
                            if isinstance(raw_logs, bytes):
                                container_logs = raw_logs.decode("utf-8", errors="replace")
                            else:
                                container_logs = str(raw_logs or "")
                        except Exception:
                            container_logs = ""
                        if exited_early:
                            detail = (
                                f"Replacement container for '{slug}' exited early (exit_code={exit_code}); "
                                "kept previous revision live."
                            )
                        else:
                            detail = (
                                f"Replacement container for '{slug}' timed out after {timeout_s:.0f}s waiting for "
                                f"TCP/HTTP readiness on port {port} ({probe_path}); kept previous revision live."
                            )
                        raise ReplacementStartupError(
                            detail,
                            container_logs=container_logs,
                            exit_code=exit_code,
                            timed_out=not exited_early,
                            previous_revision_kept=True,
                        )
                finally:
                    if not healthy:
                        try:
                            container.remove(force=True)
                        except Exception:
                            pass
                        self._remove_container(launch_name)
            else:
                healthy = True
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
            "network": target_network,
            "previous_image": previous_image,
            "resources": {
                "cpu_limit": self.settings.app_cpu_limit,
                "memory_limit": self.settings.app_memory_limit,
                "pids_limit": self.settings.app_pids_limit,
            },
        }
        self.idle.set(slug, sleeping=False)
        self._sync_app_router("upsert", slug, upstream_host=name, port=port, network=target_network)
        return payload

    def rollback(
        self,
        *,
        slug: str,
        previous_image: str,
        port: int,
        env: dict[str, str] | None,
        deployment_id: str,
        tenant_id: str | None = None,
        db_network: str | None = None,
    ) -> dict[str, Any]:
        """Revert an unhealthy live container back to ``previous_image`` and restore routing."""
        validate_slug(slug)
        if not previous_image or not isinstance(previous_image, str):
            raise ValueError("previous_image is required for rollback")
        name = instance.app_container_name(slug)
        self._remove_container(name)
        result = self.deploy(
            slug=slug,
            image=previous_image,
            port=port,
            env=env,
            deployment_id=deployment_id,
            tenant_id=tenant_id,
            db_network=db_network,
        )
        return {**result, "rolled_back": True, "image": previous_image}

    def stop(self, slug: str) -> dict[str, Any]:
        container = self._get(slug)
        container.stop(timeout=10)
        self.idle.set(slug, sleeping=False)
        self._sync_app_router("delete", slug)
        return {"slug": slug, "status": "stopped"}

    def start(self, slug: str) -> dict[str, Any]:
        container = self._get(slug)
        container.start()
        self.idle.set(slug, sleeping=False)
        labels = container.labels or {}
        port = int(labels.get(LABEL_PORT) or 0)
        if port:
            self._sync_app_router("upsert", slug, upstream_host=instance.app_container_name(slug), port=port)
        return {"slug": slug, "status": "running"}

    def sleep(self, slug: str) -> dict[str, Any]:
        """Stop an idle app that opted in. The router keeps its route and starts it on the next request."""
        container = self._get(slug)
        if not self.idle.enabled(slug) or container.status != "running":
            return {"slug": slug, "status": container.status, "slept": False}
        # Marked first: the app is never seen stopped without also being seen as asleep.
        self.idle.set(slug, sleeping=True)
        try:
            container.stop(timeout=10)
        except Exception:
            self.idle.set(slug, sleeping=False)
            raise
        return {"slug": slug, "status": "sleeping", "slept": True}

    def set_idle_policy(self, slug: str, enabled: bool) -> dict[str, Any]:
        container = self._get(slug)
        was_sleeping = self.idle.sleeping(slug)
        self.idle.set(slug, enabled=enabled)
        if not enabled and was_sleeping:
            self.start(slug)
        elif container.status == "running" or was_sleeping:
            port = int((container.labels or {}).get(LABEL_PORT) or 0)
            if port:
                self._sync_app_router("upsert", slug, upstream_host=instance.app_container_name(slug), port=port)
        return {"slug": slug, "sleep_when_idle": enabled}

    def _remove_tenant_egress_firewall(self, network_name: str, net_id: str) -> None:
        if not net_id:
            return
        bridge = f"br-{net_id[:12]}"
        cmds = (
            f"for cidr in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16 100.64.0.0/10; do "
            f"  iptables -D DOCKER-USER -i {bridge} -d $cidr -j DROP 2>/dev/null || true; "
            f"done; "
            f"iptables -D DOCKER-USER -i {bridge} -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT 2>/dev/null || true; "
            f"iptables -D INPUT -i {bridge} -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT 2>/dev/null || true; "
            f"iptables -D INPUT -i {bridge} -j DROP 2>/dev/null || true; "
            f"if command -v ip6tables >/dev/null 2>&1; then "
            f"  for cidr6 in fc00::/7 fe80::/10; do "
            f"    ip6tables -D DOCKER-USER -i {bridge} -d $cidr6 -j DROP 2>/dev/null || true; "
            f"  done; "
            f"  ip6tables -D INPUT -i {bridge} -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT 2>/dev/null || true; "
            f"  ip6tables -D INPUT -i {bridge} -j DROP 2>/dev/null || true; "
            f"fi"
        )
        try:
            self.client.containers.run(
                "alpine:3.20",
                command=["sh", "-c", cmds],
                network_mode="host",
                cap_add=["NET_ADMIN"],
                remove=True,
                detach=False,
            )
        except Exception as exc:
            logger.debug("Failed to clean up tenant egress firewall for %s: %s", network_name, exc)

    def _cleanup_tenant_network_if_unused(self, network_name: str) -> None:
        if not network_name or not network_name.startswith(instance.tenant_network_prefix()):
            return
        try:
            net = self.client.networks.get(network_name)
        except Exception:
            return
        try:
            if hasattr(net, "reload"):
                net.reload()
            attrs = getattr(net, "attrs", None) or {}
            containers = attrs.get("Containers") or {}
            non_router = [
                cid
                for cid, info in containers.items()
                if (info.get("Name") or "") not in set(instance.router_container_names())
            ]
            if non_router:
                return
            for router_name in instance.router_container_names():
                try:
                    router = self.client.containers.get(router_name)
                    net.disconnect(router, force=True)
                except Exception:
                    pass
            net_id = getattr(net, "id", "") or ""
            self._remove_tenant_egress_firewall(network_name, net_id)
            net.remove()
        except Exception as exc:
            logger.debug("Tenant network GC skipped for %s: %s", network_name, exc)

    def remove(self, slug: str, remove_image: bool = True) -> dict[str, Any]:
        """Remove the app container. Its database is left alone; see ``DatabaseProvisioner.cleanup``."""
        validate_slug(slug)
        image = None
        tenant_nets: list[str] = []
        try:
            container = self._get(slug)
            attrs = getattr(container, "attrs", None) or {}
            image = attrs.get("Config", {}).get("Image")
            nets = (attrs.get("NetworkSettings", {}) or {}).get("Networks") or {}
            tenant_nets = [n for n in nets if n.startswith(instance.tenant_network_prefix())]
        except LookupError:
            container = None
        gone = self._remove_container(instance.app_container_name(slug))
        if gone:
            self.idle.forget(slug)
        self._sync_app_router("delete", slug)
        for net_name in tenant_nets:
            self._cleanup_tenant_network_if_unused(net_name)
        if remove_image and image and image.startswith("agentcloud/app-"):
            try:
                self.client.images.remove(image, force=True)
            except Exception:
                pass
        return {"slug": slug, "removed": container is not None and gone, "failed": not gone}

    def logs(self, slug: str, tail: int = 200) -> str:
        return self._get(slug).logs(tail=max(1, min(tail, 5000)), timestamps=True).decode("utf-8", errors="replace")

    def follow_logs(self, slug: str, tail: int = 50) -> Iterator[bytes]:
        return self._get(slug).logs(stream=True, follow=True, tail=max(1, min(tail, 1000)), timestamps=True)

    def _sync_app_router(
        self,
        action: str,
        slug: str,
        *,
        upstream_host: str = "",
        port: int = 0,
        network: str = "",
    ) -> None:
        import os as _os
        import requests as _requests

        router_url = _os.environ.get("APP_ROUTER_CONTROL_URL", "http://app-router:8082").rstrip("/")
        token = _os.environ.get("APP_ROUTER_TOKEN") or self.settings.token
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        try:
            if action == "upsert":
                group = ""
                try:
                    group = (self.client.containers.get(instance.app_container_name(slug)).labels or {}).get(LABEL_DEPLOYMENT, "")
                except Exception:
                    pass
                _requests.put(
                    f"{router_url}/_router/routes/{slug}",
                    json={
                        "upstream_host": upstream_host,
                        "port": port,
                        "network": network,
                        "group": str(group or ""),
                        "sleep_when_idle": self.idle.enabled(slug),
                        "sleeping": self.idle.sleeping(slug),
                    },
                    headers=headers,
                    timeout=3,
                )
            elif action == "delete":
                _requests.delete(
                    f"{router_url}/_router/routes/{slug}",
                    headers=headers,
                    timeout=3,
                )
        except Exception:
            pass

    def list_apps(self) -> list[dict[str, Any]]:
        apps = []
        for c in instance.owned(self.client.containers.list(all=True, filters={"label": instance.label_filter(f"{LABEL_KIND}=app")})):
            labels = c.labels or {}
            nets = list(((c.attrs or {}).get("NetworkSettings", {}).get("Networks") or {}).keys())
            apps.append({
                "name": c.name,
                "slug": labels.get(LABEL_SLUG),
                "deployment_id": labels.get(LABEL_DEPLOYMENT),
                "port": int(labels.get(LABEL_PORT) or 0),
                "container_id": c.id,
                "network": nets[0] if nets else "",
                "status": "sleeping" if c.status != "running" and self.idle.sleeping(labels.get(LABEL_SLUG, "")) else c.status,
                "sleep_when_idle": self.idle.enabled(labels.get(LABEL_SLUG, "")),
                "url": self.settings.app_url(labels.get(LABEL_SLUG, "")),
            })
        return apps

    def _get(self, slug: str) -> Any:
        validate_slug(slug)
        try:
            return self.client.containers.get(instance.app_container_name(slug))
        except Exception as exc:
            raise LookupError(f"App '{slug}' not found") from exc

    def _remove_container(self, name: str) -> bool:
        """Whether the container is gone afterwards."""
        try:
            self.client.containers.get(name).remove(force=True)
        except docker.errors.NotFound:
            pass
        except Exception as exc:
            logger.warning("could not remove container %s: %s", name, exc)
            return False
        return True


def reconcile_orphans(client: Any, workspace_root: str | None) -> dict[str, Any]:
    """Startup cleanup: sandboxes, test and probe containers never outlive a docker-tester process.

    App containers are left alone (their restart policy keeps them up across reboots); the
    backend worker compares them with the database via ``GET /apps``.
    """
    removed_containers: list[str] = []
    for container in instance.owned(client.containers.list(all=True, filters={"label": instance.label_filter("agentcloud.managed=true")})):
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
    for network in instance.owned(client.networks.list(filters={"label": instance.label_filter("agentcloud.managed=true")})):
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

    apps = [c.name for c in instance.owned(client.containers.list(all=True, filters={"label": instance.label_filter(f"{LABEL_KIND}=app")}))]
    return {
        "removed_containers": removed_containers,
        "removed_networks": removed_networks,
        "removed_workspaces": removed_dirs,
        "adopted_apps": apps,
    }
