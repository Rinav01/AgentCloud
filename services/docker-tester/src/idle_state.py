"""Which apps may sleep when idle, and which are asleep now.

Docker labels can't change after a container is created, so this lives in a small file beside
the sandbox workspaces (a persisted volume). Without a workspace root it is kept in memory.
"""

from __future__ import annotations

import json
import logging
import threading
from pathlib import Path

logger = logging.getLogger("agentcloud.docker_tester.idle")


class IdleState:
    def __init__(self, workspace_root: str | None = None) -> None:
        self._path = Path(workspace_root) / "idle-sleep.json" if workspace_root else None
        self._lock = threading.Lock()
        self._apps: dict[str, dict[str, bool]] = {}
        if self._path and self._path.is_file():
            try:
                self._apps = json.loads(self._path.read_text(encoding="utf-8"))
            except (OSError, ValueError) as exc:
                logger.warning("could not read %s: %s", self._path, exc)

    def enabled(self, slug: str) -> bool:
        return bool(self._apps.get(slug, {}).get("enabled"))

    def sleeping(self, slug: str) -> bool:
        return bool(self._apps.get(slug, {}).get("sleeping"))

    def set(self, slug: str, **flags: bool) -> None:
        with self._lock:
            entry = {**self._apps.get(slug, {}), **flags}
            if any(entry.values()):
                self._apps[slug] = entry
            else:
                self._apps.pop(slug, None)
            self._save()

    def forget(self, slug: str) -> None:
        with self._lock:
            if self._apps.pop(slug, None) is not None:
                self._save()

    def _save(self) -> None:
        if not self._path:
            return
        try:
            self._path.parent.mkdir(parents=True, exist_ok=True)
            temp = self._path.with_suffix(".tmp")
            temp.write_text(json.dumps(self._apps), encoding="utf-8")
            temp.replace(self._path)
        except OSError as exc:
            logger.warning("could not save %s: %s", self._path, exc)
