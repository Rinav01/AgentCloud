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
