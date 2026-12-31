"""An installation sees every repository of an organisation; a member may only use their own."""
import uuid

import pytest

import deployment_routes
import github_auth
import main
import repo_access
from models.github_connection import GitHubConnection
from models.user import User
from tests.fake_github import FakeGitHub
from tests.test_api import api  # noqa: F401  (fixture reuse)

INSTALLATION = 7
MEMBER, OUTSIDER = 1001, 1002
REAL_CAN_READ = repo_access.can_read


@pytest.fixture
def github(api, monkeypatch):  # noqa: F811
    # The shared fixture lets everybody read everything; this file tests the real check.
    monkeypatch.setattr(repo_access, "can_read", REAL_CAN_READ)
    monkeypatch.setattr(deployment_routes, "get_installation_repository", github_auth.get_installation_repository)
    fake = FakeGitHub()
    fake.repos[INSTALLATION] = [
        fake.repo(1, "org/secret"),
        fake.repo(2, "org/open", private=False),
        fake.repo(3, "org/other-secret"),
    ]
    fake.users = {MEMBER: "member", OUTSIDER: "outsider"}
    fake.permissions = {("org/secret", "member"): "read"}
    patches = fake.patches()
    for p in patches:
        p.start()

    async def no_pipeline(*a, **k):
        return None

    monkeypatch.setattr(deployment_routes, "_run_pipeline_background", no_pipeline)
    monkeypatch.setattr("session_auth.get_database", lambda: api.db)
    repo_access.clear_cache()
    yield fake
    for p in patches:
        p.stop()
    repo_access.clear_cache()


def sign_in(ns, github_user_id, installation_id=INSTALLATION, account_id=555, username=None):
    user_id = uuid.uuid4()
    with ns.db.session() as s:
        s.add(User(id=user_id, email=f"{user_id}@x.test", username=username or str(user_id), is_active=True))
        s.flush()
        s.add(GitHubConnection(
            user_id=user_id, github_user_id=github_user_id, installation_id=installation_id,
            account_login="org", account_id=account_id, account_type="Organization",
        ))
        s.commit()
    code, _ = ns.sessions.create(installation_id, github_user_id, "whatever", owner_key_override=f"user:{user_id}")
    token, _ = ns.sessions.redeem_login_code(code)
    return {"Authorization": f"Bearer {token}"}


def names(ns, headers):
    return [r["full_name"] for r in ns.client.get("/github/repositories", headers=headers).json()["repositories"]]


def orchestrate(ns, headers, repository, **extra):
    body = {"repository": repository, "access_token": "dummy-token", **extra}
    return ns.client.post("/deployments/orchestrate", json=body, headers=headers)


def test_list_shows_only_what_the_person_may_read(api, github):  # noqa: F811
    assert names(api, sign_in(api, MEMBER)) == ["org/secret", "org/open"]
    assert names(api, sign_in(api, OUTSIDER)) == ["org/open"]


def test_the_installations_own_account_sees_everything(api, github):  # noqa: F811
    headers = sign_in(api, OUTSIDER, account_id=OUTSIDER)
    assert names(api, headers) == ["org/secret", "org/open", "org/other-secret"]


def test_an_agentcloud_username_is_never_used_as_a_github_login(api, github):  # noqa: F811
    assert names(api, sign_in(api, OUTSIDER, username="member")) == ["org/open"]


def test_an_error_from_github_hides_the_repository(api, github):  # noqa: F811
    github.broken_paths.add("/repos/org/secret/collaborators/member/permission")
    assert names(api, sign_in(api, MEMBER)) == ["org/open"]
    github.broken_paths.clear()  # errors aren't remembered
    assert names(api, sign_in(api, MEMBER)) == ["org/secret", "org/open"]


def test_answers_are_remembered_per_person(api, github):  # noqa: F811
    member = sign_in(api, MEMBER)
    names(api, member)
    before = sum("collaborators" in c for c in github.calls)
    names(api, member)
    assert sum("collaborators" in c for c in github.calls) == before
    assert names(api, sign_in(api, OUTSIDER)) == ["org/open"]


@pytest.mark.parametrize("person,status", [(MEMBER, 200), (OUTSIDER, 404)])
def test_branches(api, github, monkeypatch, person, status):  # noqa: F811
    async def branches(*a):
        return ["main"], False

    monkeypatch.setattr(main, "get_repository_branches", branches)
    assert api.client.get("/github/repositories/1/branches", headers=sign_in(api, person)).status_code == status


def test_analysis_is_refused_without_access(api, github):  # noqa: F811
    resp = api.client.post("/github/analyze", json={"repository_id": 1}, headers=sign_in(api, OUTSIDER))
    assert resp.status_code == 404
    api.tester.create_workspace.assert_not_called()


@pytest.mark.parametrize("person,status", [(MEMBER, 202), (OUTSIDER, 404)])
def test_create_deployment(api, github, person, status):  # noqa: F811
    resp = api.client.post("/deployments", json={"repository_id": 1}, headers=sign_in(api, person))
    assert resp.status_code == status


@pytest.mark.parametrize("repository", [
    {"full_name": "org/secret"},  # no id
    {"full_name": "org/secret", "id": 1},
    {"full_name": "org/secret", "id": 2},  # the id of a repository they may read
    {"full_name": "org/secret", "id": "x"},
    {"name": "x", "clone_url": "https://github.com/org/secret.git"},
    {"full_name": "org/open", "frontend_repository": {"full_name": "org/secret"}},  # hidden in the record
])
def test_orchestrate_refuses_a_repository_the_person_cannot_read(api, github, repository):  # noqa: F811
    resp = orchestrate(api, sign_in(api, OUTSIDER), repository)
    assert resp.status_code == 403
    assert api.store.list_all() == []


def test_orchestrate_checks_the_frontend_repository(api, github):  # noqa: F811
    resp = orchestrate(
        api, sign_in(api, OUTSIDER), {"full_name": "org/open"}, frontend_repository={"full_name": "org/secret"}
    )
    assert resp.status_code == 403


def test_orchestrate_checks_even_with_an_own_token(api, github):  # noqa: F811
    """The first clone would use that token, but every redeploy uses the installation's."""
    headers = sign_in(api, OUTSIDER)
    assert orchestrate(api, headers, {"full_name": "org/secret"}, access_token="ghp_junk").status_code == 403


def test_orchestrate_stores_githubs_details_not_the_submitted_ones(api, github):  # noqa: F811
    resp = orchestrate(api, sign_in(api, MEMBER), {
        "full_name": "org/secret", "clone_url": "https://github.com/org/other-secret.git", "id": 3, "_access_token": "t",
    })
    assert resp.status_code == 202, resp.text
    stored = api.store.get(resp.json()["deployment_id"]).repository
    assert (stored["id"], stored["clone_url"]) == (1, "https://github.com/org/secret.git")
    assert "_access_token" not in stored
    without_id = orchestrate(api, sign_in(api, MEMBER), {"full_name": "org/secret"}).json()["deployment_id"]
    assert "id" not in api.store.get(without_id).repository
    assert "default_branch" not in stored  # it would override the chosen branch when cloning


def test_orchestrate_allows_public_repositories_outside_the_installation(api, github):  # noqa: F811
    github.repos[99] = [github.repo(50, "someone/public", private=False), github.repo(51, "someone/private")]
    headers = sign_in(api, OUTSIDER)
    assert orchestrate(api, headers, {"full_name": "someone/public"}).status_code == 202
    assert orchestrate(api, headers, {"full_name": "someone/private"}).status_code == 403


def test_orchestrate_says_try_again_when_github_does_not_answer(api, github):  # noqa: F811
    github.broken_paths.add("/repos/org/secret")
    assert orchestrate(api, sign_in(api, MEMBER), {"full_name": "org/secret"}).status_code == 502
    assert api.store.list_all() == []


@pytest.mark.parametrize("full_name", ["org/..", "../org", "org/secret/collaborators", "org/a?b", "secret", ""])
def test_names_that_are_not_a_repository_never_reach_github(api, github, full_name):  # noqa: F811
    import asyncio

    with pytest.raises(repo_access.RepositoryNotAccessible):
        asyncio.run(repo_access.resolve_repository(None, INSTALLATION, {"full_name": full_name}))
    assert github.calls == []


def test_api_errors_carry_the_status(monkeypatch):
    class Reply:
        status_code = 404

    monkeypatch.setattr(github_auth.requests, "request", lambda *a, **k: Reply())
    with pytest.raises(github_auth.GitHubError) as err:
        github_auth._call("GET", "https://api.github.com/repos/a/b")
    assert err.value.status == 404
