"""Administrators start with their own projects; everyone's list is a separate, labelled choice."""

from tests.test_account_data import world  # noqa: F401


def _list(world, person, **params):  # noqa: F811
    resp = world.client(person).get("/api/projects", params=params)
    return resp.status_code, {p["name"]: (p["owner_name"], p["owned_by_me"]) for p in resp.json()} if resp.is_success else None


def _people(world):  # noqa: F811
    root, asha = world.user("root", admin=True), world.user("asha")
    world.app(root, "console")
    world.app(asha, "shop", repo_id=2)
    return root, asha


def test_an_administrator_sees_only_their_own_projects_by_default(world):  # noqa: F811
    root, _ = _people(world)
    assert _list(world, root) == (200, {"console": ("root", True)})


def test_everyone_names_the_owners(world):  # noqa: F811
    root, asha = _people(world)
    world.connect(asha, 77)
    world.app(asha, "team-app", installation=77, repo_id=3)
    assert _list(world, root, everyone=True) == (
        200, {"console": ("root", True), "shop": ("asha", False), "team-app": ("asha", False)},
    )


def test_other_people_see_no_change_and_cannot_ask_for_everyone(world):  # noqa: F811
    _, asha = _people(world)
    assert _list(world, asha) == (200, {"shop": (None, None)})
    assert _list(world, asha, everyone=True) == (403, None)


def test_an_administrator_can_still_open_someone_elses_project(world):  # noqa: F811
    root, _ = _people(world)
    client = world.client(root)
    other = next(p for p in client.get("/api/projects?everyone=true").json() if p["name"] == "shop")
    assert client.get(f"/api/projects/{other['id']}").status_code == 200


def test_the_users_table_counts_projects_deployed_through_github(world):  # noqa: F811
    root, asha = _people(world)
    world.connect(root, 77)
    world.app(root, "team-app", installation=77, repo_id=3)
    world.app(root, "team-site", installation=77, repo_id=4, state="FAILED")
    client = world.client(root)

    rows = {u["name"]: (u["projects"], u["deployments_running"]) for u in client.get("/api/admin/users").json()["users"]}
    assert rows == {"root": (3, 2), "asha": (1, 1)}


def test_the_support_view_lists_the_same_projects_as_the_count(world):  # noqa: F811
    root, asha = _people(world)
    world.connect(asha, 77)
    world.app(asha, "team-app", installation=77, repo_id=3)
    view = world.client(root).get(f"/api/admin/users/{asha.id}/projects").json()
    assert {p["name"] for p in view["projects"]} == {"shop", "team-app"}
