"""Unit tests for builder OOM/Prisma static checks, streaming build logs, and DatabaseProvisioner."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from unittest.mock import MagicMock

SRC = Path(__file__).resolve().parents[2] / "src"
if str(SRC) not in sys.path:
    sys.path.insert(0, str(SRC))

from app_runtime import DatabaseProvisioner, mask_url_password  # noqa: E402
from builder import ImageBuilder, validate_dockerfile_prisma_order  # noqa: E402
from settings import TesterSettings  # noqa: E402


def test_validate_dockerfile_prisma_order_catches_install_before_copy_prisma(tmp_path: Path):
    (tmp_path / "package.json").write_text(json.dumps({"scripts": {"postinstall": "prisma generate"}}))
    (tmp_path / "prisma").mkdir()
    (tmp_path / "prisma" / "schema.prisma").write_text("datasource db { provider = \"postgresql\" }\n")
    df = tmp_path / "Dockerfile"
    df.write_text("FROM node:22-alpine\nCOPY package*.json ./\nRUN npm ci\nCOPY . .\n")

    err = validate_dockerfile_prisma_order(df, tmp_path)
    assert err is not None
    assert "prisma generate" in err

    # Fixing with --ignore-scripts or copying prisma/ passes check
    df.write_text("FROM node:22-alpine\nCOPY package*.json ./\nRUN npm ci --ignore-scripts\nCOPY . .\nRUN npx prisma generate\n")
    assert validate_dockerfile_prisma_order(df, tmp_path) is None


def test_builder_detects_oom_exit_137_and_streams_logs(tmp_path: Path):
    df = tmp_path / "Dockerfile"
    df.write_text("FROM node:22-alpine\nRUN npm run build\n")

    fake_client = MagicMock()
    fake_client.api.build.return_value = [
        {"stream": "Step 1/2 : FROM node:22-alpine\n"},
        {"stream": "Step 2/2 : RUN npm run build\n"},
        {"error": "The command '/bin/sh -c npm run build' returned a non-zero code: 137"},
    ]

    builder = ImageBuilder(lambda: fake_client, TesterSettings())
    res = builder.build(
        repo_root=tmp_path,
        context=".",
        dockerfile="Dockerfile",
        tag="agentcloud/app-123:abc",
        log_key="sbx-oom",
        low_memory_mode=True,
    )
    assert res["success"] is False
    assert res["exit_code"] == 137
    assert res["oom_killed"] is True
    assert res["build_step"] == "Step 2/2"

    stream = builder.get_build_logs("sbx-oom", offset=0)
    assert stream["done"] is True
    assert len(stream["lines"]) >= 3

    # Verify low_memory_mode forwarded reduced worker args
    kwargs = fake_client.api.build.call_args.kwargs
    assert kwargs["buildargs"]["NEXT_BUILD_WORKERS"] == "1"


def test_database_provisioner_creates_and_cleans_resources_with_masked_url():
    fake_client = MagicMock()
    fake_net = MagicMock()
    fake_net.name = "agc-db-dep123"
    fake_client.networks.get.side_effect = Exception("not found")
    fake_client.networks.create.return_value = fake_net
    fake_client.volumes.get.side_effect = Exception("not found")

    fake_cnt = MagicMock()
    fake_cnt.exec_run.return_value = MagicMock(exit_code=0, output=b"accepting connections")
    fake_client.containers.run.return_value = fake_cnt

    prov = DatabaseProvisioner(lambda: fake_client, TesterSettings())
    info = prov.provision("dep-123", db_name="app")

    assert info["container_name"] == "agentcloud-db-dep123"
    assert info["network_name"] == "agc-db-dep123"
    assert info["volume_name"] == "agc-pgdata-dep123"
    assert ":5432/app" in info["database_url"]
    assert "***" in info["masked_url"]
    assert mask_url_password(info["database_url"]) == info["masked_url"]

    fake_client.networks.get.side_effect = None
    fake_client.volumes.get.side_effect = None
    cleaned = prov.cleanup("dep-123")
    assert cleaned["removed_network"] is True
    assert cleaned["removed_volume"] is True


def _db_client(*, volume: bool, container=None):
    client = MagicMock()
    client.networks.get.return_value.name = "agc-db-dep123"
    if not volume:
        client.volumes.get.side_effect = Exception("not found")
    if container is None:
        client.containers.get.side_effect = Exception("not found")
    else:
        client.containers.get.return_value = container
    started = MagicMock()
    started.exec_run.return_value = MagicMock(exit_code=0, output=b"")
    client.containers.run.return_value = started
    return client, started


def test_provision_reuses_running_database_without_changing_its_password():
    existing = MagicMock(status="running", attrs={"Config": {"Env": ["POSTGRES_PASSWORD=keepme"]}})
    existing.exec_run.return_value = MagicMock(exit_code=0, output=b"")
    client, _ = _db_client(volume=True, container=existing)

    info = DatabaseProvisioner(lambda: client, TesterSettings()).provision("dep-123")

    assert ":keepme@" in info["database_url"]
    assert info["created"] is False
    existing.remove.assert_not_called()
    client.containers.run.assert_not_called()


def test_provision_resets_password_when_only_the_volume_survives():
    client, started = _db_client(volume=True)
    info = DatabaseProvisioner(lambda: client, TesterSettings()).provision("dep-123")

    password = info["database_url"].split(":")[2].split("@")[0]
    commands = [call.args[0] for call in started.exec_run.call_args_list]
    assert any(cmd[0] == "psql" and f"PASSWORD '{password}'" in cmd[-1] for cmd in commands)
    assert info["created"] is False
    client.volumes.create.assert_not_called()


def test_failed_startup_never_deletes_a_preexisting_volume(monkeypatch):
    client, started = _db_client(volume=True)
    prov = DatabaseProvisioner(lambda: client, TesterSettings())
    monkeypatch.setattr(prov, "_wait_ready", lambda *a, **k: "boom")
    try:
        prov.provision("dep-123")
        raise AssertionError("expected a failure")
    except RuntimeError as exc:
        assert "boom" in str(exc)
    started.remove.assert_called_once()
    client.volumes.get.return_value.remove.assert_not_called()


def _migrate(run=None, *, output=b"ok", exit_code=0, **kwargs):
    client = MagicMock()
    container = MagicMock()
    container.wait.return_value = {"StatusCode": exit_code}
    container.logs.return_value = output
    client.containers.run.return_value = container
    if run is not None:
        client.containers.run.side_effect = run
    result = DatabaseProvisioner(lambda: client, TesterSettings()).migrate(
        deployment_id="dep-1", image="agentcloud/app-x:1", database_url="postgresql://u:p@db:5432/app", **kwargs
    )
    script = client.containers.run.call_args.kwargs["command"][-1]
    return result, script


def test_migrate_never_accepts_data_loss_and_seeds_only_when_asked():
    result, script = _migrate(run_seed=False)
    assert result["migrated"] is True
    assert "accept-data-loss" not in script
    assert "seed" not in script
    assert "db seed" in _migrate(run_seed=True)[1]


def test_migrate_reports_failure_and_skip():
    assert _migrate(exit_code=1)[0]["migrated"] is False

    def no_shell(*a, **k):
        raise RuntimeError('exec: "sh": executable file not found in $PATH')

    skipped, _ = _migrate(no_shell)
    assert skipped["skipped"] is True and skipped["migrated"] is False


def _run_migrate_script(tmp_path: Path, *, npx: str, migrations: bool, schema: bool = True):
    """Run the real shell script against a fake npx that records its arguments."""
    import os
    import subprocess

    _, script = _migrate(run_seed=False)
    if schema:
        (tmp_path / "prisma").mkdir()
        (tmp_path / "prisma" / "schema.prisma").write_text("")
    if migrations:
        (tmp_path / "prisma" / "migrations" / "1_init").mkdir(parents=True)
        (tmp_path / "prisma" / "migrations" / "1_init" / "migration.sql").write_text("")
    bindir = tmp_path / "bin"
    bindir.mkdir()
    fake = bindir / "npx"
    fake.write_text(f'#!/bin/sh\necho "$@" >> {tmp_path}/calls\n{npx}\n')
    fake.chmod(0o755)
    proc = subprocess.run(
        ["sh", "-c", script], cwd=tmp_path, capture_output=True, text=True,
        env={**os.environ, "PATH": f"{bindir}:{os.environ['PATH']}"},
    )
    calls = (tmp_path / "calls").read_text() if (tmp_path / "calls").exists() else ""
    return proc, calls


def test_migrate_script_with_migrations_fails_without_falling_back(tmp_path: Path):
    proc, calls = _run_migrate_script(tmp_path, npx='case "$*" in *deploy*) exit 1;; esac', migrations=True)
    assert proc.returncode != 0
    assert "migrate deploy" in calls and "db push" not in calls


def test_migrate_script_pushes_schema_when_there_are_no_migrations(tmp_path: Path):
    proc, calls = _run_migrate_script(tmp_path, npx="exit 0", migrations=False)
    assert proc.returncode == 0
    assert "db push" in calls and "migrate deploy" not in calls


def test_migrate_script_skips_without_prisma(tmp_path: Path):
    (tmp_path / "a").mkdir()
    (tmp_path / "b").mkdir()
    no_cli, _ = _run_migrate_script(tmp_path / "a", npx="exit 1", migrations=False)
    assert no_cli.returncode == 0 and "AGENTCLOUD_MIGRATION_SKIPPED" in no_cli.stdout
    no_schema, calls = _run_migrate_script(tmp_path / "b", npx="exit 0", migrations=False, schema=False)
    assert no_schema.returncode == 0 and calls == ""


def test_cleanup_reports_what_is_left_but_not_what_never_existed():
    import docker.errors

    client = MagicMock()
    client.containers.get.side_effect = docker.errors.NotFound("no container")
    client.volumes.get.return_value.remove.side_effect = docker.errors.APIError("volume is in use")
    report = DatabaseProvisioner(lambda: client, TesterSettings()).cleanup("dep-123")
    assert report["failed"] == ["volume"]
    assert report["removed_volume"] is False and report["removed_network"] is True
