"""test_deployment_db_models.py
------------------------------
Unit & integration tests for:
1. Member 3: Deployment, RemediationAttempt, DeploymentEvent database models.
2. Member 3/4: Database OCC enforcement in SyncSqlAlchemyDeploymentStore.
3. Member 4: Celery task dispatch and fallback in start_orchestration.
"""

import sys
import unittest
import uuid
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import MagicMock, patch

from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

try:
    from apps.backend.db.base import Base
    from apps.backend.models.deployment import Deployment, DeploymentEvent, RemediationAttempt
    from apps.backend.models.project import Project
    from apps.backend.models.user import User
    from apps.backend.deployment_state import (
        ConcurrencyConflictError,
        DeploymentState,
        InvalidStateTransitionError,
    )
    from apps.backend.deployment_db_store import SyncSqlAlchemyDeploymentStore
except ImportError:
    from db.base import Base
    from models.deployment import Deployment, DeploymentEvent, RemediationAttempt
    from models.project import Project
    from models.user import User
    from deployment_state import (
        ConcurrencyConflictError,
        DeploymentState,
        InvalidStateTransitionError,
    )
    from deployment_db_store import SyncSqlAlchemyDeploymentStore


class DeploymentDbModelsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = create_engine("sqlite:///:memory:", echo=False)
        cls.tables = [
            User.__table__,
            Project.__table__,
            Deployment.__table__,
            RemediationAttempt.__table__,
            DeploymentEvent.__table__,
        ]
        for tbl in cls.tables:
            seen_indexes = set()
            for idx in list(tbl.indexes):
                if idx.name in seen_indexes:
                    tbl.indexes.remove(idx)
                else:
                    seen_indexes.add(idx.name)
        Base.metadata.create_all(bind=cls.engine, tables=cls.tables)
        cls.SessionLocal = sessionmaker(bind=cls.engine)

    @classmethod
    def tearDownClass(cls):
        Base.metadata.drop_all(bind=cls.engine, tables=cls.tables)

    def setUp(self):
        self.session: Session = self.SessionLocal()

    def tearDown(self):
        self.session.rollback()
        self.session.close()

    def test_create_deployment_model_and_relationships(self):
        user = User(
            id=uuid.uuid4(),
            email="deployer@example.com",
            username="deployer",
        )
        project = Project(
            id=uuid.uuid4(),
            user_id=user.id,
            name="Test Deployment Project",
            slug=f"test-deploy-{uuid.uuid4().hex[:6]}",
        )
        self.session.add(user)
        self.session.add(project)
        self.session.commit()

        deployment = Deployment(
            id=uuid.uuid4(),
            project_id=project.id,
            repository_info={"name": "my-app", "clone_url": "https://github.com/org/app.git"},
            state=DeploymentState.QUEUED.value,
            version=1,
            initial_commit_sha="c0ffee123",
            requires_manual_approval=True,
        )
        attempt = RemediationAttempt(
            id=uuid.uuid4(),
            deployment_id=deployment.id,
            attempt_number=1,
            git_diff="--- a/file\n+++ b/file",
            files_modified=["file.py"],
            status="RESOLVED",
        )
        event = DeploymentEvent(
            id=uuid.uuid4(),
            deployment_id=deployment.id,
            state=DeploymentState.QUEUED.value,
            version=1,
            event_type="ENQUEUED",
            payload={"source": "api"},
        )
        self.session.add(deployment)
        self.session.add(attempt)
        self.session.add(event)
        self.session.commit()

        # Verify retrieval and relationships
        loaded = self.session.query(Deployment).filter_by(id=deployment.id).one()
        self.assertEqual(loaded.state, DeploymentState.QUEUED.value)
        self.assertEqual(loaded.version, 1)
        self.assertEqual(loaded.initial_commit_sha, "c0ffee123")
        self.assertTrue(loaded.requires_manual_approval)
        self.assertEqual(len(loaded.remediation_history), 1)
        self.assertEqual(loaded.remediation_history[0].git_diff, "--- a/file\n+++ b/file")
        self.assertEqual(len(loaded.events), 1)
        self.assertEqual(loaded.events[0].event_type, "ENQUEUED")
        self.assertEqual(loaded.project.name, "Test Deployment Project")

    def test_sync_sqlalchemy_deployment_store_lifecycle_and_occ(self):
        store = SyncSqlAlchemyDeploymentStore(self.session)
        repo_data = {"name": "sample-repo", "clone_url": "https://github.com/org/sample"}
        
        # 1. Create
        record = store.create(repository=repo_data, initial_commit_sha="sha001")
        self.assertIsNotNone(record.id)
        self.assertEqual(record.state, DeploymentState.QUEUED)
        self.assertEqual(record.version, 1)

        # 2. Legal transition
        record2 = store.transition(
            deployment_id=record.id,
            target_state=DeploymentState.SCANNING,
            expected_version=1,
        )
        self.assertEqual(record2.state, DeploymentState.SCANNING)
        self.assertEqual(record2.version, 2)

        # 3. OCC conflict on stale version
        with self.assertRaises(ConcurrencyConflictError):
            store.transition(
                deployment_id=record.id,
                target_state=DeploymentState.SCAN_COMPLETED,
                expected_version=1,  # Stale: actual version is now 2
            )

        # 4. Invalid transition state
        with self.assertRaises(InvalidStateTransitionError):
            store.transition(
                deployment_id=record.id,
                target_state=DeploymentState.RUNNING,  # Not allowed from SCANNING
                expected_version=2,
            )

        # 5. Successive legal transition
        record3 = store.transition(
            deployment_id=record.id,
            target_state=DeploymentState.SCAN_COMPLETED,
            expected_version=2,
        )
        self.assertEqual(record3.state, DeploymentState.SCAN_COMPLETED)
        self.assertEqual(record3.version, 3)

        # 6. Verify audit events recorded in database
        loaded_events = self.session.query(DeploymentEvent).filter_by(
            deployment_id=uuid.UUID(record.id)
        ).all()
        self.assertGreaterEqual(len(loaded_events), 3)


class DeploymentRoutesWorkerTests(unittest.TestCase):
    @patch("config.settings.USE_CELERY", True)
    @patch("tasks.run_deployment_pipeline.delay")
    def test_start_orchestration_dispatches_to_celery_when_enabled(self, mock_celery_delay):
        from starlette.testclient import TestClient
        from main import app
        from db import Database
        from dependencies import get_deployment_store, get_session_store
        from deployment_store_sql import PostgresDeploymentStore
        from stores import SqlSessionStore
        from tests.fake_github import FakeGitHub

        FakeGitHub(everything_public=True).start(self)
        db = Database("sqlite://")
        db.create_all()
        sessions = SqlSessionStore(db)
        sql_store = PostgresDeploymentStore(db)
        code, _ = sessions.create(installation_id=101, github_user_id=501, github_login="worker-tester")
        token, _ = sessions.redeem_login_code(code)
        app.dependency_overrides[get_session_store] = lambda: sessions
        app.dependency_overrides[get_deployment_store] = lambda: sql_store
        try:
            client = TestClient(app)
            payload = {
                "repository": {"name": "celery-test", "clone_url": "https://github.com/org/celery-test.git"},
                "access_token": "token_test_123",
                "target_revision": "rev_celery",
                "require_manual_approval": False,
            }
            response = client.post(
                "/deployments/orchestrate",
                json=payload,
                headers={"Authorization": f"Bearer {token}"},
            )
            self.assertEqual(response.status_code, 202)
            mock_celery_delay.assert_called_once()
            args = mock_celery_delay.call_args[0]
            # args: (deployment_id, repository, access_token=None, target_revision, require_manual_approval)
            self.assertEqual(args[1]["name"], "celery-test")
            self.assertIsNone(args[2])
            self.assertEqual(args[3], "rev_celery")
            self.assertFalse(args[4])
        finally:
            app.dependency_overrides.clear()


class SqlDurableDeploymentStoreTests(unittest.TestCase):
    def test_sql_durable_store_owner_scoping_occ_and_artifacts(self):
        from db import Database
        from adapters.contracts import TestResult
        try:
            from apps.backend.deployment_db_store import SqlDurableDeploymentStore
            from apps.backend.deployment_state import DeploymentState as DS, ConcurrencyConflictError as CCE, RemediationAttemptRecord as RAR
        except ImportError:
            from deployment_db_store import SqlDurableDeploymentStore
            from deployment_state import DeploymentState as DS, ConcurrencyConflictError as CCE, RemediationAttemptRecord as RAR

        db = Database("sqlite://")
        Base.metadata.create_all(db.engine)
        store = SqlDurableDeploymentStore(db)

        rec1 = store.create({"name": "app-one"}, owner_key="user:10")
        rec2 = store.create({"name": "app-two"}, owner_key="user:20")
        self.assertEqual([r.id for r in store.list_for_owner("user:10")], [rec1.id])
        self.assertEqual(len(store.list_all()), 2)

        # Update test result and record remediation attempt
        tr = TestResult(passed=True, exit_code=0, stdout="ok", stderr="")
        updated = store.update_fields(rec1.id, last_test_result=tr, requires_manual_approval=True)
        self.assertTrue(updated.last_test_result.passed)
        self.assertTrue(updated.requires_manual_approval)

        store.record_remediation_attempt(
            rec1.id,
            RAR(attempt_number=1, git_diff="+EXPOSE 8000", files_modified=["Dockerfile"]),
        )
        loaded = store.get(rec1.id)
        self.assertEqual(len(loaded.remediation_history), 1)
        self.assertEqual(loaded.remediation_history[0].files_modified, ["Dockerfile"])

        # OCC check
        store.transition(rec1.id, DS.SCANNING, expected_version=1)
        with self.assertRaises(CCE):
            store.transition(rec1.id, DS.SCAN_COMPLETED, expected_version=1)

        store.delete(rec2.id)
        self.assertIsNone(store.get(rec2.id))
