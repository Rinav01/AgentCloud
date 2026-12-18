"""Hands pipeline work to the Celery worker (or runs it in-process when PIPELINE_EXECUTOR=inline)."""

from __future__ import annotations

import asyncio
import logging
import os
import sys
import threading

from config import settings

logger = logging.getLogger("agentcloud.backend.pipeline_queue")


class PipelineQueue:
    def __init__(self, executor: str = "celery") -> None:
        self.executor = executor
        self._task_ids: dict[str, str] = {}
        self._lock = threading.RLock()

    @staticmethod
    def _get_redis():
        from env_validation import is_test_mode

        if is_test_mode():
            return None
        try:
            import redis
            if not settings.REDIS_URL:
                return None
            return redis.Redis.from_url(settings.REDIS_URL, decode_responses=True, socket_connect_timeout=1)
        except Exception:
            return None

    def _record_task_id(self, deployment_id: str, task_id: str | None) -> None:
        if not task_id:
            return
        with self._lock:
            self._task_ids[deployment_id] = task_id
        r = self._get_redis()
        if r is not None:
            try:
                r.setex(f"agentcloud:deployment_task:{deployment_id}", 3600, task_id)
            except Exception:
                pass

    def _pop_task_id(self, deployment_id: str) -> str | None:
        with self._lock:
            tid = self._task_ids.pop(deployment_id, None)
        r = self._get_redis()
        if r is not None:
            try:
                if not tid:
                    tid = r.get(f"agentcloud:deployment_task:{deployment_id}")
                r.delete(f"agentcloud:deployment_task:{deployment_id}")
            except Exception:
                pass
        return tid

    def enqueue_run(self, deployment_id: str) -> None:
        """Only the deployment ID crosses the queue; the worker mints its own GitHub token."""
        if self.executor == "inline":
            threading.Thread(target=self._run_inline, args=(deployment_id,), daemon=True).start()
            return
        from worker import celery_app

        async_res = celery_app.send_task("run_deployment_pipeline", args=[deployment_id])
        self._record_task_id(deployment_id, getattr(async_res, "id", None))

    def enqueue_retry_test(self, deployment_id: str) -> None:
        if self.executor == "inline":
            threading.Thread(target=self._run_retry_inline, args=(deployment_id,), daemon=True).start()
            return
        from worker import celery_app

        async_res = celery_app.send_task("retry_deployment_test", args=[deployment_id])
        self._record_task_id(deployment_id, getattr(async_res, "id", None))

    def enqueue_remediation(self, deployment_id: str) -> None:
        if self.executor == "inline":
            threading.Thread(target=self._run_remediation_inline, args=(deployment_id,), daemon=True).start()
            return
        from worker import celery_app

        async_res = celery_app.send_task("run_deployment_remediation", args=[deployment_id])
        self._record_task_id(deployment_id, getattr(async_res, "id", None))

    def revoke(self, deployment_id: str) -> bool:
        task_id = self._pop_task_id(deployment_id)
        if not task_id or self.executor == "inline":
            return False
        try:
            from worker import celery_app
            celery_app.control.revoke(task_id, terminate=True)
            return True
        except Exception as exc:
            logger.warning("Failed to revoke Celery task %s for %s: %s", task_id, deployment_id, exc)
            return False

    @staticmethod
    def _run_inline(deployment_id: str) -> None:
        from dependencies import build_orchestrator

        try:
            asyncio.run(build_orchestrator().run(deployment_id))
        except Exception:
            logger.exception("inline pipeline failed", extra={"deployment_id": deployment_id})

    @staticmethod
    def _run_retry_inline(deployment_id: str) -> None:
        from dependencies import build_orchestrator

        try:
            asyncio.run(build_orchestrator().retry_from_last_good_image(deployment_id))
        except Exception:
            logger.exception("inline retry-test failed", extra={"deployment_id": deployment_id})

    @staticmethod
    def _run_remediation_inline(deployment_id: str) -> None:
        from dependencies import build_orchestrator

        try:
            asyncio.run(build_orchestrator().trigger_remediation(deployment_id))
        except Exception:
            logger.exception("inline remediation failed", extra={"deployment_id": deployment_id})


_queue = PipelineQueue(settings.PIPELINE_EXECUTOR)


def get_pipeline_queue() -> PipelineQueue:
    return _queue
