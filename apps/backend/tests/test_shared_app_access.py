"""Apps made from an organisation's repository are shared with members who may read that repository."""
import asyncio
import uuid
from types import SimpleNamespace

import pytest

import repo_access
import session_auth
from models.project import Project
from routers import project_routes
from tests.test_api import api  # noqa: F401  (fixture reuse)
from tests.test_repo_access import MEMBER, OUTSIDER, github, orchestrate, sign_in  # noqa: F401  (fixture reuse)

COLLEAGUE = 1003


@pytest.fixture
def org(api, github):  # noqa: F811
    """MEMBER deployed org/secret. COLLEAGUE may read it too, OUTSIDER may not."""
    github.users[COLLEAGUE] = "colleague"
    github.permissions[("org/secret", "colleague")] = "read"
    people = {who: sign_in(api, who) for who in (MEMBER, COLLEAGUE, OUTSIDER)}
    resp = orchestrate(api, people[MEMBER], {"full_name": "org/secret", "id": 1})
    assert resp.status_code == 202, resp.text
    repo_access.clear_cache()
    return SimpleNamespace(api=api, github=github, people=people, app=resp.json()["deployment_id"])


def listed(org, who):
    body = org.api.client.get("/deployments", headers=org.people[who]).json()
    return [d["id"] for d in body["deployments"]]


def opened(org, who):
    return org.api.client.get(f"/deployments/{org.app}/secrets", headers=org.people[who]).status_code


def forget(org):
    """Answers expire after a few minutes."""
    repo_access.clear_cache()


def test_only_members_who_may_read_the_repository_see_the_app(org):
    assert listed(org, MEMBER) == listed(org, COLLEAGUE) == [org.app]
    assert listed(org, OUTSIDER) == []


@pytest.mark.parametrize("method,path", [
    ("get", ""), ("get", "/status"), ("get", "/secrets"), ("post", "/cancel"), ("post", "/redeploy"),
    ("post", "/stop"), ("delete", ""),
])
def test_an_outsider_cannot_open_or_change_the_app(org, method, path):
    resp = getattr(org.api.client, method)(f"/deployments/{org.app}{path}", headers=org.people[OUTSIDER])
    assert resp.status_code == 404
    assert org.api.store.get(org.app) is not None


def test_losing_access_on_github_removes_the_app(org):
    assert opened(org, COLLEAGUE) == 200
    org.github.permissions.clear()
    forget(org)
    assert opened(org, COLLEAGUE) == 404
    assert opened(org, MEMBER) == 404  # GitHub clearly said no, also to the person who deployed it


@pytest.mark.parametrize("problem", ["down", "repository deleted"])
def test_without_an_answer_only_the_person_who_deployed_it_keeps_access(org, problem):
    if problem == "down":
        org.github.down = True
    else:
        org.github.repos.clear()
    assert opened(org, MEMBER) == 200
    assert opened(org, COLLEAGUE) == 404
    assert opened(org, OUTSIDER) == 404


def test_github_is_not_asked_again_right_after_a_failure(org, monkeypatch):
    attempts = []

    def down(*args, **kwargs):
        attempts.append(args)
        raise RuntimeError("down")

    monkeypatch.setattr("github_auth.fetch_installation_token", down)
    for _ in range(3):
        assert opened(org, MEMBER) == 200
    assert len(attempts) == 1


def test_the_frontend_repository_counts_too(org):
    record = {"full_name": "org/open", "frontend_repository": {"full_name": "org/secret"}}
    refs = repo_access.app_repositories(record)
    assert refs == ["org/open", "org/secret"]
    session = SimpleNamespace(owner_key="user:1002", github_user_id=OUTSIDER, installation_id=7)
    assert repo_access.may_use_app(session, 7, ["org/open"], deployed_it=False)
    assert not repo_access.may_use_app(session, 7, refs, deployed_it=False)
    assert not repo_access.may_use_app(session, 7, refs, deployed_it=True)


def test_an_admin_and_the_accounts_own_person_need_no_answer(org):
    org.github.down = True
    owner = sign_in(org.api, 1009, account_id=1009)
    assert org.api.client.get(f"/deployments/{org.app}/secrets", headers=owner).status_code == 200
    deployment = org.api.store.get(org.app)
    assert session_auth.owned_deployments(SimpleNamespace(is_admin=True), [deployment]) == [deployment]


def test_projects_follow_the_same_rule(org, monkeypatch):
    monkeypatch.setattr(repo_access, "get_database", lambda: org.api.db)

    def user_id(who):
        token = org.people[who]["Authorization"].split()[1]
        return uuid.UUID(org.api.sessions.get(token).owner_key.removeprefix("user:"))

    deployment = org.api.store.get(org.app)
    with org.api.db.session() as s:
        project = s.get(Project, uuid.UUID(deployment.project_id))
        s.expunge(project)
    row = SimpleNamespace(
        project_id=deployment.project_id, repository=deployment.repository, triggered_by_user_id=user_id(MEMBER)
    )

    def usable(who, rows=(row,), superuser=False):
        return project_routes._may_use_projects(user_id(who), [project], list(rows), superuser) == {project.id}

    assert usable(MEMBER) and usable(COLLEAGUE) and not usable(OUTSIDER)
    assert usable(COLLEAGUE, rows=()) and not usable(OUTSIDER, rows=())  # looked up by its GitHub id
    assert usable(OUTSIDER, superuser=True)


def test_project_routes_refuse_an_outsider(monkeypatch):
    """Every single-project route goes through one lookup, and it answers 404."""
    from fastapi import HTTPException

    project = SimpleNamespace(id=uuid.uuid4())

    class Result:
        def scalar_one_or_none(self):
            return project

        def scalars(self):
            return SimpleNamespace(all=lambda: [])

    class Db:
        async def execute(self, statement):
            return Result()

    async def linked(*args):
        return True

    monkeypatch.setattr("access_control.can_access_project_async", linked)
    user = SimpleNamespace(id=uuid.uuid4(), is_superuser=False)
    monkeypatch.setattr(project_routes, "_may_use_projects", lambda *a: {project.id})
    assert asyncio.run(project_routes._get_accessible_project(project.id, user, Db())) is project
    monkeypatch.setattr(project_routes, "_may_use_projects", lambda *a: set())
    with pytest.raises(HTTPException) as err:
        asyncio.run(project_routes._get_accessible_project(project.id, user, Db()))
    assert err.value.status_code == 404
