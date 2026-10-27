import base64
import json

import pytest

from fakes import FakeProvider, ok
from sandbox.exceptions import SandboxNotFoundError
from sandbox.manager import SandboxManager
from settings import TesterSettings
from workspaces import REPO_DIR, WorkspaceError, WorkspaceService, git_auth_env, scrub

# Deliberately not a real token format — use a string that no scanner
# would mistake for a live credential.
TOKEN = "fake-installation-token-for-testing-only"


def git_handler(argv, kwargs):
    if argv[:2] == ["git", "clone"]:
        return ok()
    if argv[-2:] == ["rev-parse", "HEAD"]:
        return ok("abc123def\n")
    if argv[:2] == ["python", "/opt/agentcloud/analyzer/repository_analyzer.py"]:
        return ok(json.dumps({"repository_name": "repo"}))
    if "status" in argv:
        return ok(" M app.py\x00?? Dockerfile\x00D  old.txt\x00R  new.py\x00orig.py\x00")
    return ok()


@pytest.fixture
def service(tmp_path):
    providers = []

    def factory():
        p = FakeProvider(tmp_path, git_handler)
        providers.append(p)
        return p

    manager = SandboxManager(provider_factory=factory)
    svc = WorkspaceService(manager, TesterSettings(sandbox_image="agentcloud-analyzer-sandbox:test", sandbox_run_as_user="1000:1000"))
    svc.providers = providers
    return svc


def create(service):
    return service.create("org/repo", "https://github.com/org/repo.git", "main", TOKEN)


def test_clone_uses_one_shot_credentials_and_isolates_network(service):
    result = create(service)
    provider = service.providers[0]
    assert result == {"sandbox_id": provider.sandbox_id, "commit_sha": "abc123def"}
    assert provider.config.base_image == "agentcloud-analyzer-sandbox:test"
    assert provider.config.setup_commands == []
    assert provider.config.run_as_user == "1000:1000"

    clone_argv, clone_kwargs = provider.calls[0]
    assert clone_argv == ["git", "clone", "--depth", "1", "--single-branch", "--branch", "main", "--", "https://github.com/org/repo.git", REPO_DIR]
    assert all(TOKEN not in arg for arg in clone_argv)
    header = clone_kwargs["environment"]["GIT_CONFIG_VALUE_0"]
    assert base64.b64decode(header.split()[-1]).decode() == f"x-access-token:{TOKEN}"
    # Later git calls carry no credentials, and the remote is reset to the plain URL.
    assert all("environment" not in kw for _, kw in provider.calls[1:])
    assert ["git", "-C", REPO_DIR, "remote", "set-url", "origin", "https://github.com/org/repo.git"] in [c for c, _ in provider.calls]
    assert provider.isolated


@pytest.mark.parametrize("full_name,url,ref", [
    ("org/repo", "https://evil.example/org/repo.git", None),
    ("org/repo", "https://github.com/other/repo.git", None),
    ("org/repo", "https://" + "x-access-token:abc@github.com/org/repo.git", None),
    ("bad name", "https://github.com/bad name.git", None),
    ("org/repo", "https://github.com/org/repo.git", "--upload-pack=evil"),
    ("org/repo", "https://github.com/org/repo.git", "a/../b"),
])
def test_clone_request_validation(service, full_name, url, ref):
    with pytest.raises(WorkspaceError):
        service.create(full_name, url, ref, TOKEN)
    assert service.manager.active_sandboxes_count == 0


def test_failed_clone_destroys_sandbox_and_scrubs_token(tmp_path):
    def failing(argv, kwargs):
        if argv[:2] == ["git", "clone"]:
            err_msg = "fatal: could not read from https://" + f"x-access-token:{TOKEN}@github.com"
            return ok(exit_code=128, stderr=err_msg)
        return ok()

    manager = SandboxManager(provider_factory=lambda: FakeProvider(tmp_path, failing))
    svc = WorkspaceService(manager, TesterSettings())
    with pytest.raises(WorkspaceError) as err:
        svc.create("org/repo", "https://github.com/org/repo.git", None, TOKEN)
    assert TOKEN not in str(err.value)
    assert manager.active_sandboxes_count == 0


def test_unknown_sandbox_ids_are_rejected(service):
    for call in (
        lambda: service.analyze("sbx-cnt-anything"),
        lambda: service.exec("postgres", ["ls"]),
        lambda: service.read_file("sbx-nope", "a.txt"),
        lambda: service.delete("sbx-nope"),
    ):
        with pytest.raises(SandboxNotFoundError):
            call()


def test_analyze_returns_json(service):
    sid = create(service)["sandbox_id"]
    assert service.analyze(sid) == {"repository_name": "repo"}


def test_exec_is_argv_only_and_bounded(service):
    sid = create(service)["sandbox_id"]
    out = service.exec(sid, ["ls", "-la"], timeout=5000)
    assert out["exit_code"] == 0
    argv, kwargs = service.providers[0].calls[-1]
    assert argv == ["ls", "-la"] and kwargs["workdir"] == REPO_DIR
    with pytest.raises(WorkspaceError):
        service.exec(sid, [])
    with pytest.raises(WorkspaceError):
        service.exec(sid, ["ls"], workdir="/etc")
    with pytest.raises(WorkspaceError):
        service.exec(sid, ["ls"], workdir="/workspace/../etc")


def test_file_read_write_and_traversal_checks(service):
    sid = create(service)["sandbox_id"]
    service.write_file(sid, "src/app.py", "print('hi')\n")
    assert service.read_file(sid, "src/app.py")["content"] == "print('hi')\n"
    assert service.delete_file(sid, "src/app.py")["deleted"] is True
    for bad in ("../secret", "/etc/passwd", "src/../../x", ".git/config"):
        with pytest.raises(WorkspaceError):
            service.write_file(sid, bad, "x")
    with pytest.raises(WorkspaceError):
        service.read_file(sid, "../../etc/passwd")
    with pytest.raises(WorkspaceError):
        service.write_file(sid, "big.bin", "x" * 1_000_001)


def test_changes_parses_porcelain(service):
    sid = create(service)["sandbox_id"]
    root = service.manager.get_workspace_path(sid) / "repository"
    (root / "app.py").write_text("v2")
    (root / "Dockerfile").write_text("FROM python")
    (root / "new.py").write_text("n")
    changes = {c["path"]: c for c in service.changes(sid)}
    assert changes["app.py"]["status"] == "modified" and changes["app.py"]["content"] == "v2"
    assert changes["Dockerfile"]["status"] == "added"
    assert changes["old.txt"] == {"path": "old.txt", "status": "deleted", "content": None}
    assert changes["orig.py"]["status"] == "deleted" and changes["new.py"]["status"] == "added"


def test_git_auth_env_and_scrub():
    env = git_auth_env("tok", "github.com")
    assert env["GIT_CONFIG_KEY_0"] == "http.https://github.com/.extraheader"
    assert env["GIT_TERMINAL_PROMPT"] == "0"
    sample = "x " + "ghs_" + "abcdef and https://" + "x-access-token:zzz@github.com"
    assert scrub(sample) == "x [REDACTED] and https://[REDACTED]@github.com"
