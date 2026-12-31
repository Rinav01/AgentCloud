"""AI memory: off until a person turns it on, separate per person, and no secret leaves the server."""

import asyncio
import logging
import uuid
from types import SimpleNamespace

import pytest

import dependencies
import hindsight_memory
from ai_memory import memory_owner
from db import Database
from deployment import DeploymentOrchestrator, DeploymentStore
from deployment_services import AgentCloudDeploymentServices
from hindsight_memory import DeploymentMemoryRecord, HindsightMemoryService
from models.user import User
from stores import InMemoryRemediationJobStore, SqlSecretStore
from tests.test_account_data import PASSWORD, _delete, world  # noqa: F401
from tests.test_deployment import READY_ANALYSIS, PassingServices


class FakeHindsight:
    def __init__(self):
        self.banks, self.asked, self.delete_error = {}, [], None

    def create_bank(self, *, bank_id, **_):
        self.banks.setdefault(bank_id, [])

    def retain(self, *, bank_id, content, metadata, tags, **_):
        self.banks.setdefault(bank_id, []).append(
            SimpleNamespace(id="m", text=content, metadata=metadata, tags=tags, type="experience")
        )

    def recall(self, *, bank_id, query, **_):
        self.asked.append((bank_id, query))
        return SimpleNamespace(results=self.banks.get(bank_id, []))

    def delete_bank(self, *, bank_id):
        if self.delete_error:
            raise self.delete_error
        self.banks.pop(bank_id, None)

    @property
    def everything(self):
        return str([m.text for bank in self.banks.values() for m in bank]) + str(self.asked)


@pytest.fixture
def memory(monkeypatch):
    fake = FakeHindsight()
    service = HindsightMemoryService(client=fake, enabled=True, default_bank_id="bank")
    monkeypatch.setattr(hindsight_memory, "default_memory_service", service)
    return fake


@pytest.fixture
def db(monkeypatch):
    database = Database("sqlite://")
    database.create_all()
    secrets = SqlSecretStore(database, "k" * 32)
    monkeypatch.setattr(dependencies, "get_database", lambda: database)
    monkeypatch.setattr(dependencies, "get_secret_store", lambda: secrets)
    return database


def _user(db, name, preferences):
    uid = uuid.uuid4()
    with db.session() as s:
        s.add(User(id=uid, email=f"{name}@example.com", username=name, preferences=preferences))
        s.commit()
    return f"user:{uid}"


def _deploy(owner_key, *, build_command="make"):
    store = DeploymentStore()
    analysis = {**READY_ANALYSIS, "components": [{**READY_ANALYSIS["components"][0], "build_command": build_command}]}
    app = store.create({"name": "shop", "full_name": "org/shop"}, owner_key=owner_key)
    orchestrator = DeploymentOrchestrator(
        store, PassingServices(analysis), secrets=dependencies.get_secret_store(), remediation_jobs=InMemoryRemediationJobStore()
    )
    return app, orchestrator


def _run(owner_key):
    app, orchestrator = _deploy(owner_key)
    assert asyncio.run(orchestrator.run(app.id)).state == "RUNNING"


def _fail(owner_key, monkeypatch, summary="Missing module flask"):
    """Run the start of a real repair attempt: everything up to and including the memory lookup."""
    app, _ = _deploy(owner_key)
    app.sandbox_id = "sbx-1"

    class Stop(Exception):
        pass

    def stop(*_, **__):
        raise Stop

    services = AgentCloudDeploymentServices(SimpleNamespace(base_url="http://tester.invalid"))
    lines = []
    monkeypatch.setattr(services, "_log", lambda _id, line, *a, **k: lines.append(line))
    monkeypatch.setattr("playbooks.select_playbook_step", stop)
    try:
        asyncio.run(services.heal_failure_detailed(app, "build", summary))
    except Stop:
        pass
    return "\n".join(lines)


@pytest.mark.parametrize("preferences", [None, {}, {"ai_memory": False}, {"ai_memory": "yes"}])
def test_nothing_is_sent_unless_it_was_turned_on(memory, db, monkeypatch, preferences):
    owner = _user(db, "asha", preferences)
    _run(owner)
    _fail(owner, monkeypatch)
    assert memory.banks == {} and memory.asked == []


@pytest.mark.parametrize("owner", ["", "installation:7", "user:not-an-id", f"user:{uuid.uuid4()}"])
def test_nothing_is_sent_without_a_known_owner(memory, db, monkeypatch, owner):
    _run(owner)
    _fail(owner, monkeypatch)
    assert memory.banks == {} and memory.asked == []


def test_people_never_share_a_memory(memory, db, monkeypatch):
    asha, ravi = _user(db, "asha", {"ai_memory": True}), _user(db, "ravi", {"ai_memory": True})
    _run(asha)
    (bank,) = memory.banks
    assert bank == f"bank-{asha.removeprefix('user:')}"
    assert "org/shop" in memory.banks[bank][0].text

    assert "Recalled 1 past memory" in _fail(asha, monkeypatch)
    assert "Recalled" not in _fail(ravi, monkeypatch)
    assert [b for b, _ in memory.asked] == [bank, f"bank-{ravi.removeprefix('user:')}"]


def test_the_service_refuses_calls_without_an_owner(memory):
    service = hindsight_memory.default_memory_service
    assert service.retain_attempt(DeploymentMemoryRecord(project_id="p")) is False
    assert service.recall_for_failure(project_id="p").source == "disabled"
    assert memory.banks == {} and memory.asked == []


def test_the_apps_own_secrets_are_masked(memory, db, monkeypatch):
    owner = _user(db, "asha", {"ai_memory": True})
    secret = "plainlooking-value"  # no general pattern would recognise this
    monkeypatch.setattr(dependencies.get_secret_store(), "get_all", lambda _id: {"X": secret, "DEBUG": "true"})
    app, orchestrator = _deploy(owner, build_command=f"make KEY={secret}")
    asyncio.run(orchestrator.run(app.id))
    _fail(owner, monkeypatch, summary=f"login with {secret} was refused")
    assert memory.banks and memory.asked
    assert "[REDACTED]" in memory.everything
    assert secret not in memory.everything


def test_unreadable_secrets_mean_nothing_is_sent_and_it_is_logged(memory, db, monkeypatch, caplog):
    owner = _user(db, "asha", {"ai_memory": True})
    monkeypatch.setattr(dependencies, "get_secret_store", lambda s=dependencies.get_secret_store(): s)
    monkeypatch.setattr("ai_memory.mask_app_secrets", lambda *a: 1 / 0)
    with caplog.at_level(logging.WARNING):
        _run(owner)  # the deployment itself still succeeds
        _fail(owner, monkeypatch)
    assert memory.everything == "[][]"
    assert "could not save AI memory" in caplog.text and "recall skipped" in caplog.text


def _with_memory(world, memory):  # noqa: F811
    asha = world.user("asha")
    client = world.client(asha)
    assert client.patch("/api/users/me/preferences", json={"ai_memory": True}).status_code == 200
    assert memory_owner(f"user:{asha.id}") == str(asha.id)
    memory.banks = {f"bank-{asha.id}": ["mine"], "bank-other": ["theirs"]}
    return asha, client


def test_deleting_memory_touches_only_your_own(world, memory):  # noqa: F811
    _, client = _with_memory(world, memory)
    assert client.delete("/api/users/me/ai-memory").status_code == 204
    assert memory.banks == {"bank-other": ["theirs"]}


def test_deleting_the_account_deletes_its_memory(world, memory):  # noqa: F811
    _, client = _with_memory(world, memory)
    assert _delete(client).status_code == 200
    assert memory.banks == {"bank-other": ["theirs"]}


def test_the_account_stays_if_its_memory_cannot_be_deleted(world, memory):  # noqa: F811
    asha, client = _with_memory(world, memory)
    world.app(asha, "shop")
    memory.delete_error = RuntimeError("down")
    assert _delete(client, password=PASSWORD).status_code == 502
    assert world.exists(User, asha.id) and world.docker.removed == []


def test_memory_that_never_existed_counts_as_deleted(world, memory):  # noqa: F811
    _, client = _with_memory(world, memory)
    memory.delete_error = type("NotFound", (Exception,), {"status": 404})()
    assert client.delete("/api/users/me/ai-memory").status_code == 204
