"""Layered environment files shared by the backend, the shell scripts, Make and Docker Compose.

    .env              values both environments share (API URLs, limits, AI keys)
    .env.dev          dev only: localhost URLs, dev ports, dev GitHub App, dev database
    .env.prod         production only: domain, production GitHub App, production database

``AGENTCLOUD_MODE`` (``dev`` | ``prod``) picks the overlay. ``scripts/dev.sh`` sets ``dev``;
``scripts/run-backend.sh``, ``scripts/restart-edge.sh`` and ``make prod-*`` set ``prod``.

Precedence, highest first: variables already in the process environment, then ``.env.<mode>``, then
``.env``. With no mode, or no overlay file, only ``.env`` is read, exactly as before the split.
``AGENTCLOUD_ENV_FILE`` replaces the base file; the overlay is looked up next to it.

Command line, for shell scripts and Make (no third-party imports unless values are read):

    python shared/env_files.py files           # one path per line, base first
    python shared/env_files.py compose-files   # comma-separated, for COMPOSE_ENV_FILES
    python shared/env_files.py exports         # `export KEY='value'` lines; shell values win
    python shared/env_files.py get KEY         # merged value of one key (empty if unset)
"""

from __future__ import annotations

import os
import shlex
import sys
from collections.abc import MutableMapping
from pathlib import Path

MODE_VAR = "AGENTCLOUD_MODE"
BASE_FILE_VAR = "AGENTCLOUD_ENV_FILE"
MODES = ("dev", "prod")
REPO_ROOT = Path(__file__).resolve().parents[1]


def resolve_mode(environ: MutableMapping[str, str] | None = None) -> str | None:
    """Return ``dev``, ``prod`` or ``None``; raise on anything else so a typo never loads the wrong file."""
    env = os.environ if environ is None else environ
    raw = (env.get(MODE_VAR) or "").strip().lower()
    if not raw:
        return None
    if raw not in MODES:
        raise ValueError(f"{MODE_VAR}={raw!r} is not one of {', '.join(MODES)}")
    return raw


def env_files(
    root: Path | str = REPO_ROOT,
    mode: str | None = None,
    base: Path | str | None = None,
) -> list[Path]:
    """Existing env files in load order (base first, overlay last)."""
    base_path = Path(base) if base else Path(root) / ".env"
    candidates = [base_path]
    if mode:
        if mode not in MODES:
            raise ValueError(f"unknown mode {mode!r}")
        candidates.append(base_path.with_name(f"{base_path.name}.{mode}"))
    return [p for p in candidates if p.is_file()]


def merged_values(files: list[Path]) -> dict[str, str]:
    """Parse ``files`` with python-dotenv (the backend's parser); later files win."""
    from dotenv import dotenv_values

    merged: dict[str, str] = {}
    for path in files:
        for key, value in dotenv_values(path).items():
            if value is not None:
                merged[key] = value
    return merged


def files_for(environ: MutableMapping[str, str] | None = None, root: Path | str = REPO_ROOT) -> list[Path]:
    env = os.environ if environ is None else environ
    return env_files(root, resolve_mode(env), env.get(BASE_FILE_VAR) or None)


def load_layered_env(
    root: Path | str = REPO_ROOT,
    environ: MutableMapping[str, str] | None = None,
) -> list[Path]:
    """Load the env files into ``environ`` without overriding values already set. Returns the files read."""
    env = os.environ if environ is None else environ
    files = files_for(env, root)
    for key, value in merged_values(files).items():
        if key not in env:
            env[key] = value
    return files


def _main(argv: list[str]) -> int:
    cmd = argv[1] if len(argv) > 1 else ""
    try:
        files = files_for()
    except ValueError as exc:
        print(f"env_files: {exc}", file=sys.stderr)
        return 2
    if cmd == "files":
        print("\n".join(str(p) for p in files))
    elif cmd == "compose-files":
        print(",".join(str(p) for p in files))
    elif cmd == "exports":
        for key, value in merged_values(files).items():
            if key not in os.environ:
                print(f"export {key}={shlex.quote(value)}")
    elif cmd == "get" and len(argv) == 3:
        key = argv[2]
        print(os.environ.get(key) or merged_values(files).get(key, ""))
    else:
        print(__doc__.strip().split("Command line")[1], file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(_main(sys.argv))
