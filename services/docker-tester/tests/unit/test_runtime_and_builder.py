import time
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from app_runtime import AppDeployer, AppRuntimeConfig, AppTester, reconcile_orphans, validate_env, validate_slug
from builder import BuildRequestError, ImageBuilder
from sandbox.observability.store import ObservabilityStore
from settings import TesterSettings

SETTINGS = TesterSettings(
    apps_domain="apps.example.com", apps_scheme="https", test_timeout_seconds=3, build_timeout_seconds=2,
)


# -- runtime config -----------------------------------------------------------

def test_app_runtime_config_hardening():
    kwargs = AppRuntimeConfig.from_settings(SETTINGS).container_kwargs()
    assert kwargs["security_opt"] == ["no-new-privileges:true"]
    assert kwargs["privileged"] is False
    assert kwargs["cap_drop"] == ["ALL"]
    assert kwargs["user"] == "10001:10001"
    assert kwargs["restart_policy"] == {"Name": "on-failure"}
    assert kwargs["mem_limit"] == 1024 * 1024 * 1024
    assert kwargs["pids_limit"] == 256
    assert "restart_policy" not in AppRuntimeConfig(restart_policy="no").container_kwargs()


def test_validation_helpers():
    assert validate_slug("demo-abc123") == "demo-abc123"
    for bad in ("Demo", "-x", "x-", "a" * 64, "xn--abc", "a.b", ""):
        with pytest.raises(ValueError):
            validate_slug(bad)
    with pytest.raises(ValueError):
        validate_env({"BAD-KEY": "x"})


# -- deploy -------------------------------------------------------------------

def fake_container(name, labels, status="running"):
    return SimpleNamespace(id=f"id-{name}", name=name, labels=labels, status=status, attrs={"Config": {"Image": "agentcloud/app-d1:abc"}}, remove=MagicMock())


def test_deploy_runs_hardened_container_without_edge_labels():
    client = MagicMock()
    client.containers.get.side_effect = Exception("missing")
    client.containers.run.return_value = SimpleNamespace(id="cid")
    deployer = AppDeployer(lambda: client, SETTINGS)

    result = deployer.deploy(slug="demo-abc123", image="agentcloud/app-d1:abc", port=8000, env={"API_KEY": "v"}, deployment_id="d1")
    assert result["url"] == "https://demo-abc123.apps.example.com"
    assert result["container_id"] == "cid"
    assert result["container_name"] == "app-demo-abc123"
    assert result["port"] == 8000
    assert result["network"].startswith("agentcloud-tenant-")
    assert result["resources"] == {"cpu_limit": 1.0, "memory_limit": "1g", "pids_limit": 256}

    kwargs = client.containers.run.call_args.kwargs
    assert kwargs["name"] == "app-demo-abc123"
    assert kwargs["network"].startswith("agentcloud-tenant-")
    assert kwargs["environment"]["API_KEY"] == "v"
    assert "--dns-result-order=ipv4first" in kwargs["environment"]["NODE_OPTIONS"]
    assert kwargs["security_opt"] == ["no-new-privileges:true"]
    labels = kwargs["labels"]
    # The only edge is app-router, fed by the router control API: no Traefik labels, no second URL builder.
    assert not [k for k in labels if k.startswith("traefik.")]
    assert labels["agentcloud.app.slug"] == "demo-abc123" and labels["agentcloud.app.port"] == "8000"
    assert "volumes" not in kwargs  # never the Docker socket


def test_deploy_isolates_tenant_network_when_tenant_id_supplied():
    client = MagicMock()
    client.networks.get.side_effect = Exception("not found")
    client.containers.get.side_effect = Exception("missing")
    client.containers.run.return_value = SimpleNamespace(id="cid2")
    deployer = AppDeployer(lambda: client, SETTINGS)

    res = deployer.deploy(
        slug="tenant-app",
        image="agentcloud/app-d1:abc",
        port=8000,
        env={},
        deployment_id="d2",
        tenant_id="user:42",
    )
    assert res["network"].startswith("agentcloud-tenant-")
    assert client.containers.run.call_args.kwargs["network"] == res["network"]
    assert client.containers.run.call_args.kwargs["labels"]["agentcloud.tenant"] == "user:42"


def test_tenant_networks_keep_icc_on_so_router_can_reach_apps():
    client = MagicMock()
    client.networks.get.side_effect = Exception("not found")
    client.containers.get.side_effect = Exception("missing")
    client.containers.run.return_value = SimpleNamespace(id="cid")
    AppDeployer(lambda: client, SETTINGS).deploy(slug="icc-app", image="agentcloud/app-d1:abc", port=8000, env={}, deployment_id="d1")
    assert client.networks.create.call_args.kwargs["options"] == {"com.docker.network.bridge.enable_icc": "true"}


def test_repair_networks_recreates_icc_off_network_and_reattaches_members():
    client = MagicMock()
    app = fake_container("app-a", {"agentcloud.app.slug": "a", "agentcloud.app.port": "3000"})
    app.attrs = {"NetworkSettings": {"Networks": {"agentcloud-tenant-x": {"Aliases": ["app-a", "id-app-a"]}}}}
    router = SimpleNamespace(id="rid", name="agentcloud-app-router-1", reload=MagicMock(), attrs={"NetworkSettings": {"Networks": {"agentcloud-tenant-x": {"Aliases": []}}}})
    client.containers.list.return_value = [app]
    client.containers.get.side_effect = lambda n: {"app-a": app, "agentcloud-app-router-1": router, "id-app-a": app, "rid": router}[n]
    net = MagicMock(attrs={"Options": {"com.docker.network.bridge.enable_icc": "false"}, "Labels": {"agentcloud.managed": "true"}, "Containers": {"id-app-a": {}, "rid": {}}})
    net.name, net.id = "agentcloud-tenant-x", "netid"
    client.networks.get.return_value = net
    new_net = MagicMock()
    client.networks.create.return_value = new_net

    report = AppDeployer(lambda: client, SETTINGS).repair_networks()

    assert report["healed_networks"] == ["agentcloud-tenant-x"]
    assert client.networks.create.call_args.kwargs["options"] == {"com.docker.network.bridge.enable_icc": "true"}
    net.remove.assert_called_once()
    assert new_net.connect.call_count == 2  # app + router re-attached


def test_app_url_comes_from_the_single_builder_and_fails_loudly_when_unset():
    from shared.public_url import PublicUrlConfigError
    assert SETTINGS.app_url("demo-abc123") == "https://demo-abc123.apps.example.com"
    with pytest.raises(PublicUrlConfigError):
        TesterSettings.from_env({})
    with pytest.raises(ValueError):
        SETTINGS.app_url("api")  # reserved


def test_reconcile_removes_sandboxes_and_keeps_apps(tmp_path):
    (tmp_path / "sbx-orphan").mkdir()
    sandbox = fake_container("sbx-cnt-sbx-1", {"agentcloud.managed": "true", "agentcloud.sandbox.id": "sbx-1"})
    test = fake_container("agc-test-1", {"agentcloud.managed": "true", "agentcloud.kind": "test"})
    app = fake_container("app-a", {"agentcloud.managed": "true", "agentcloud.kind": "app"})
    net = SimpleNamespace(name="sbx-net-sbx-1", remove=MagicMock())
    client = MagicMock()
    client.containers.list.side_effect = [[sandbox, test, app], [app]]
    client.networks.list.return_value = [net]

    report = reconcile_orphans(client, str(tmp_path))
    assert report["removed_containers"] == ["sbx-cnt-sbx-1", "agc-test-1"]
    assert report["adopted_apps"] == ["app-a"]
    assert report["removed_workspaces"] == ["sbx-orphan"]
    app.remove.assert_not_called()
    net.remove.assert_called_once()


# -- test runner -----------------------------------------------------------------

class FakeContainer:
    def __init__(self, name, statuses, attrs=None, logs=b"", exit_code=0):
        self.name = name
        self._statuses = list(statuses)
        self.status = self._statuses[0]
        self.attrs = attrs or {"State": {"ExitCode": exit_code}}
        self._logs = logs
        self.removed = False

    def reload(self):
        if len(self._statuses) > 1:
            self._statuses.pop(0)
        self.status = self._statuses[0]

    def logs(self, **kwargs):
        return self._logs

    def remove(self, force=False):
        self.removed = True

    def kill(self):
        pass


def make_tester(app, probe):
    client = MagicMock()
    client.networks.create.return_value = SimpleNamespace(name="agc-test-x", remove=MagicMock())
    client.containers.run.side_effect = [app, probe]
    return AppTester(lambda: client, SETTINGS), client


def test_app_test_passes_when_probe_gets_http_response(monkeypatch):
    monkeypatch.setattr(time, "sleep", lambda s: None)
    app = FakeContainer("agc-test-x", ["running"], attrs={"State": {}}, logs=b"Uvicorn running")
    probe = FakeContainer("agc-probe-x", ["running", "exited"], logs=b'{"port": 8000, "status": 200}\n')
    tester, client = make_tester(app, probe)

    result = tester.run(image="agentcloud/app-d1:abc", env={"A": "b"}, port=8000, deployment_id="d1")
    assert result["passed"] and result["port"] == 8000
    assert "Uvicorn running" in result["logs"]
    app_kwargs = client.containers.run.call_args_list[0].kwargs
    assert app_kwargs["network"] == "agc-test-x"
    assert "restart_policy" not in app_kwargs
    assert client.networks.create.call_args.kwargs["internal"] is True
    assert app.removed and probe.removed  # always destroyed


def test_app_test_fails_fast_when_container_crashes(monkeypatch):
    monkeypatch.setattr(time, "sleep", lambda s: None)
    app = FakeContainer("agc-test-x", ["exited"], attrs={"State": {"ExitCode": 1}}, logs=b"Traceback: ImportError")
    probe = FakeContainer("agc-probe-x", ["running"])
    tester, _ = make_tester(app, probe)

    result = tester.run(image="agentcloud/app-d1:abc")
    assert result["passed"] is False
    assert "exited with code 1" in result["failure_reason"]
    assert "ImportError" in result["logs"]
    assert app.removed and probe.removed


# -- builder -----------------------------------------------------------------------

def make_repo(tmp_path, dockerfile=True):
    repo = tmp_path / "repository"
    (repo / "api").mkdir(parents=True)
    if dockerfile:
        (repo / "api" / "Dockerfile").write_text("FROM python:3.11-slim\n")
    return repo


def test_build_streams_logs_into_observability_store(tmp_path):
    store = ObservabilityStore()
    client = MagicMock()
    client.api.build.return_value = iter([{"stream": "Step 1/2 : FROM python\n"}, {"aux": {"ID": "sha256:abc"}}, {"stream": "Successfully built\n"}])
    builder = ImageBuilder(lambda: client, SETTINGS, store)

    result = builder.build(repo_root=make_repo(tmp_path), context="api", dockerfile="Dockerfile", tag="agentcloud/app-d1:abc", log_key="sbx-1")
    assert result["success"] and result["image_id"] == "sha256:abc"
    kwargs = client.api.build.call_args.kwargs
    assert kwargs["dockerfile"] == "Dockerfile" and kwargs["path"].endswith("api")
    assert kwargs["container_limits"]["memory"] == 4 * 1024 ** 3
    assert [e.service for e in store.get_logs("sbx-1")] == ["build", "build"]


def test_build_reports_errors_and_missing_dockerfile(tmp_path):
    client = MagicMock()
    client.api.build.return_value = iter([{"stream": "Step 1\n"}, {"error": "RUN pip install failed"}])
    builder = ImageBuilder(lambda: client, SETTINGS)
    repo = make_repo(tmp_path)
    failed = builder.build(repo_root=repo, context="api", dockerfile="Dockerfile", tag="agentcloud/app-d1:abc", log_key="k")
    assert failed["success"] is False and "pip install failed" in failed["failure_reason"]

    missing = builder.build(repo_root=repo, context=".", dockerfile="Dockerfile", tag="agentcloud/app-d1:abc", log_key="k")
    assert missing["success"] is False and "No Dockerfile" in missing["failure_reason"]


def test_build_timeout_and_path_validation(tmp_path):
    def slow(**kwargs):
        time.sleep(5)
        yield {"stream": "never"}

    client = MagicMock()
    client.api.build.side_effect = slow
    builder = ImageBuilder(lambda: client, SETTINGS)
    repo = make_repo(tmp_path)
    started = time.monotonic()
    result = builder.build(repo_root=repo, context="api", dockerfile="Dockerfile", tag="agentcloud/app-d1:abc", log_key="k")
    assert result["success"] is False and "timeout" in result["failure_reason"]
    assert time.monotonic() - started < 4.5

    with pytest.raises(BuildRequestError):
        builder.build(repo_root=repo, context="../..", dockerfile="Dockerfile", tag="agentcloud/app-d1:abc", log_key="k")
    with pytest.raises(BuildRequestError):
        builder.build(repo_root=repo, context="api", dockerfile="Dockerfile", tag="evil/image:latest", log_key="k")


def test_deploy_blue_green_replaces_existing_and_renames():
    old_container = MagicMock()
    new_container = MagicMock()
    new_container.id = "new-cid"
    new_container.status = "running"
    new_container.attrs = {"NetworkSettings": {"Networks": {"agentcloud-apps": {"IPAddress": "127.0.0.1"}}}}
    new_container.exec_run.return_value = MagicMock(exit_code=0)

    client = MagicMock()

    def get_side_effect(name):
        if name == "app-demo":
            return old_container
        raise Exception("missing")

    client.containers.get.side_effect = get_side_effect
    client.containers.run.return_value = new_container

    res = AppDeployer(lambda: client, SETTINGS).deploy(
        slug="demo", image="agentcloud/app-d1:v2", port=8000, env={}, deployment_id="d2"
    )
    assert res["container_id"] == "new-cid"
    assert res["container_name"] == "app-demo"
    assert client.containers.run.call_args.kwargs["name"] == "app-demo-next"
    old_container.remove.assert_called_once_with(force=True)
    new_container.rename.assert_called_once_with("app-demo")


def test_deploy_blue_green_rolls_back_on_unhealthy_next():
    old_container = MagicMock()
    failed_next = MagicMock()
    failed_next.status = "exited"
    failed_next.attrs = {"State": {"ExitCode": 1}}

    client = MagicMock()

    def get_side_effect(name):
        if name == "app-demo":
            return old_container
        raise Exception("missing")

    client.containers.get.side_effect = get_side_effect
    client.containers.run.return_value = failed_next

    with pytest.raises(RuntimeError, match="exited early|failed startup check"):
        AppDeployer(lambda: client, SETTINGS).deploy(
            slug="demo", image="agentcloud/app-d1:bad", port=8000, env={}, deployment_id="d3"
        )
    failed_next.remove.assert_called_once_with(force=True)
    old_container.remove.assert_not_called()


def test_prebuild_check_rejects_unignored_node_modules_and_allows_ignored(tmp_path):
    from builder import ImageBuilder

    (tmp_path / "Dockerfile").write_text("FROM node:22-alpine\nCOPY . .\n")
    (tmp_path / "node_modules").mkdir()
    (tmp_path / "node_modules" / "x.js").write_text("module.exports = 1;")

    client = MagicMock()
    res_fail = ImageBuilder(lambda: client, SETTINGS).build(
        repo_root=tmp_path, context=".", dockerfile="Dockerfile", tag="agentcloud/app-d1:v1", log_key="sbx-1"
    )
    assert res_fail["success"] is False
    assert "node_modules" in res_fail["failure_reason"]
    assert ".dockerignore" in res_fail["failure_reason"]
    client.api.build.assert_not_called()

    # Now add valid .dockerignore excluding node_modules -> prebuild check passes and calls docker build
    (tmp_path / ".dockerignore").write_text("node_modules\n.env\n")
    client.api.build.return_value = iter([{"stream": "Successfully built abc\n"}, {"aux": {"ID": "img-1"}}])
    res_ok = ImageBuilder(lambda: client, SETTINGS).build(
        repo_root=tmp_path, context=".", dockerfile="Dockerfile", tag="agentcloud/app-d1:v1", log_key="sbx-1"
    )
    assert res_ok["success"] is True
    assert client.api.build.called


def test_app_tester_never_injects_host_gateway_and_reports_unreachable_db():
    from app_runtime import AppTester, mask_url_password, rewrite_container_urls

    raw_env = {"DATABASE_URL": "postgres://postgres:mysecret99@localhost:5433/appdb"}
    rewritten, metadata, needs_gw = rewrite_container_urls(raw_env)
    assert needs_gw is False
    assert raw_env["DATABASE_URL"] == "postgres://postgres:mysecret99@localhost:5433/appdb"
    assert rewritten["DATABASE_URL"] == "postgres://postgres:mysecret99@localhost:5433/appdb"
    assert metadata == []
    assert mask_url_password(raw_env["DATABASE_URL"]) == "postgres://postgres:***@localhost:5433/appdb"

    # Simulate DB TCP probe failing cleanly before HTTP probe
    db_probe_cnt = MagicMock()
    db_probe_cnt.status = "exited"
    db_probe_cnt.attrs = {"State": {"ExitCode": 1}}
    db_probe_cnt.logs.return_value = b'{"ok": false, "key": "DATABASE_URL", "host": "localhost", "port": 5433, "errno": 111}\n'

    client = MagicMock()
    client.containers.list.return_value = []
    net = MagicMock()
    net.name = "agc-test-x"
    client.networks.create.return_value = net
    client.containers.run.return_value = db_probe_cnt

    res = AppTester(lambda: client, SETTINGS).run(image="agentcloud/app-d1:v1", env=raw_env, port=3000, deployment_id="d1")
    assert res["passed"] is False
    assert res["failure_reason"] == "Cannot reach Postgres at localhost:5433"
    assert "mysecret99" not in res["logs"]
    assert "extra_hosts" not in client.containers.run.call_args.kwargs
