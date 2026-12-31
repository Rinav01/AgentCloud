import sys
from pathlib import Path
from celery import Celery

# Ensure backend directory is in sys.path
backend_dir = Path(__file__).resolve().parent
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))

from config import settings

# Initialize Celery app
celery_app = Celery(
    "agentcloud_worker",
    broker=settings.REDIS_URL,
    backend=settings.REDIS_URL,
    include=["tasks"]
)

celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="UTC",
    enable_utc=True,
    # A worker that dies mid-task leaves the message unacknowledged so it is redelivered;
    # the orchestrator then sees the interrupted state and records it instead of losing it.
    task_acks_late=True,
    task_reject_on_worker_lost=True,
    task_track_started=True,
    task_soft_time_limit=1800,
    task_time_limit=2100,
    worker_prefetch_multiplier=1,
    broker_transport_options={"visibility_timeout": 7200},
    result_expires=86400,
    beat_schedule={
        "reconcile-apps": {"task": "reconcile_apps", "schedule": 120.0},
        "evaluate-runtime-alerts": {"task": "evaluate_runtime_alerts", "schedule": 60.0},
    },
)

if __name__ == "__main__":
    celery_app.start()
