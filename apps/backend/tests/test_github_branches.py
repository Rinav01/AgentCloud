"""Branch listing for the deploy wizard's branch picker.

GET /github/repositories/{id}/branches lists branches only for repositories the
session's GitHub installation can see, default branch first, read-only.
"""
import asyncio

import pytest

import github_auth
import main
from github_auth import GitHubError
from tests.test_api import REPO, api, login  # noqa: F401  (fixture reuse)


def _patch_repo(monkeypatch, repo=REPO):
    async def fake_repo(installation_id, repository_id):
        return repo if repository_id == repo["id"] else None

    monkeypatch.setattr(main, "get_installation_repository", fake_repo)


def test_lists_branches_default_first(api, monkeypatch):  # noqa: F811
    _patch_repo(monkeypatch)
    seen = {}

    async def fake_branches(installation_id, full_name):
        seen.update(installation_id=installation_id, full_name=full_name)
        return ["develop", "feature/login", "main"], False

    monkeypatch.setattr(main, "get_repository_branches", fake_branches)
    resp = api.client.get(f"/github/repositories/{REPO['id']}/branches", headers=login(api))

    assert resp.status_code == 200
    body = resp.json()
    assert body["branches"] == ["main", "develop", "feature/login"]
    assert body["default_branch"] == "main"
    assert body["truncated"] is False and body["connected"] is True
    assert seen == {"installation_id": 7, "full_name": REPO["full_name"]}


def test_truncated_list_still_includes_default(api, monkeypatch):  # noqa: F811
    _patch_repo(monkeypatch)

    async def fake_branches(installation_id, full_name):
        return [f"b{i:03d}" for i in range(300)], True

    monkeypatch.setattr(main, "get_repository_branches", fake_branches)
    body = api.client.get(f"/github/repositories/{REPO['id']}/branches", headers=login(api)).json()
    assert body["truncated"] is True
    assert body["branches"][0] == "main"


def test_repository_outside_installation_is_404(api, monkeypatch):  # noqa: F811
    _patch_repo(monkeypatch)

    async def must_not_call(*a, **k):
        raise AssertionError("branches must not be fetched for a repo outside the installation")

    monkeypatch.setattr(main, "get_repository_branches", must_not_call)
    resp = api.client.get("/github/repositories/999999/branches", headers=login(api))
    assert resp.status_code == 404


def test_no_installation_reports_not_connected(api, monkeypatch):  # noqa: F811
    async def must_not_call(*a, **k):
        raise AssertionError("GitHub must not be called without an installation")

    monkeypatch.setattr(main, "get_installation_repository", must_not_call)
    resp = api.client.get(f"/github/repositories/{REPO['id']}/branches", headers=login(api, installation_id=0))
    assert resp.status_code == 200
    assert resp.json() == {"branches": [], "default_branch": None, "truncated": False, "connected": False}


def test_github_failure_is_502_with_plain_message(api, monkeypatch):  # noqa: F811
    _patch_repo(monkeypatch)

    async def failing(installation_id, full_name):
        raise GitHubError("GitHub API returned 500 for GET https://api.github.com/repos/x/branches")

    monkeypatch.setattr(main, "get_repository_branches", failing)
    resp = api.client.get(f"/github/repositories/{REPO['id']}/branches", headers=login(api))
    assert resp.status_code == 502
    assert resp.json()["detail"] == "Couldn't load branches from GitHub. Please try again."


def test_requires_a_session(api):  # noqa: F811
    assert api.client.get(f"/github/repositories/{REPO['id']}/branches").status_code == 401


def test_rejects_non_positive_ids(api):  # noqa: F811
    assert api.client.get("/github/repositories/0/branches", headers=login(api)).status_code == 422


# -- the GitHub helper itself -------------------------------------------------------

class _Resp:
    def __init__(self, data):
        self._data = data

    def json(self):
        return self._data


@pytest.fixture
def fake_branch_api(monkeypatch):
    calls = []
    pages = {}

    async def token(installation_id):
        return {"token": "ghs_test"}

    def fake_call(method, url, **kwargs):
        calls.append({"method": method, "url": url, "params": kwargs.get("params")})
        return _Resp(pages.get(kwargs["params"]["page"], []))

    monkeypatch.setattr(github_auth, "get_installation_token", token)
    monkeypatch.setattr(github_auth, "_call", fake_call)
    return calls, pages


def test_helper_reads_pages_until_a_short_one(fake_branch_api):
    calls, pages = fake_branch_api
    pages[1] = [{"name": f"a{i}"} for i in range(100)]
    pages[2] = [{"name": "last"}]
    names, truncated = asyncio.run(github_auth.get_repository_branches(7, "octo/demo"))
    assert len(names) == 101 and names[-1] == "last"
    assert truncated is False
    assert [c["params"]["page"] for c in calls] == [1, 2]
    assert all(c["method"] == "GET" and c["url"].endswith("/repos/octo/demo/branches") for c in calls)


def test_helper_stops_at_max_pages_and_flags_truncation(fake_branch_api):
    calls, pages = fake_branch_api
    for p in (1, 2, 3, 4):
        pages[p] = [{"name": f"p{p}-{i}"} for i in range(100)]
    names, truncated = asyncio.run(github_auth.get_repository_branches(7, "octo/demo", max_pages=3))
    assert len(names) == 300 and truncated is True
    assert len(calls) == 3
