"""Which repositories a person may use through a GitHub installation.

An installation token can read every repository the GitHub App was given, so in an organisation it
sees more than most members do. Before a repository is listed, analysed or deployed, GitHub is asked
what this person may do with it. Anything other than a clear "yes" from GitHub counts as "no".

Apps made from an organisation's repository are shared with the members who may read it
(``may_use_app``). There, when GitHub can't answer, the person who deployed the app keeps access.
"""

from __future__ import annotations

import asyncio
import logging
import re
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Any

import github_auth
from config import settings
from dependencies import get_database
from github_auth import GitHubError

logger = logging.getLogger("agentcloud.backend.repo_access")

CACHE_SECONDS = 300
RETRY_SECONDS = 30  # after GitHub couldn't answer
TIMEOUT_SECONDS = 10.0
MAX_CACHE_ENTRIES = 20_000
MAX_PARALLEL_CHECKS = 8
_READ_LEVELS = frozenset({"read", "triage", "write", "maintain", "admin"})
_FULL_NAME_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9._-]+")


class RepositoryNotAccessible(Exception):
    """The repository doesn't exist, or this person may not read it. Callers must not say which."""


@dataclass(frozen=True)
class GitHubIdentity:
    """The person's GitHub account, and the account the installation belongs to."""

    github_user_id: int
    account_id: int | None = None


_cache: dict[tuple, tuple[Any, float]] = {}
_cache_lock = threading.Lock()


def clear_cache() -> None:
    with _cache_lock:
        _cache.clear()


def _cache_get(key: tuple) -> Any:
    with _cache_lock:
        value, expires = _cache.get(key, (None, 0.0))
        return value if expires > time.monotonic() else None


def _cache_put(key: tuple, value: Any, seconds: float = CACHE_SECONDS) -> None:
    with _cache_lock:
        if len(_cache) >= MAX_CACHE_ENTRIES:
            _cache.clear()
        _cache[key] = (value, time.monotonic() + seconds)


def github_identity(session: Any, installation_id: int, db: Any = None) -> GitHubIdentity | None:
    """The GitHub account that linked this installation to the signed-in user.

    Only ids that GitHub itself confirmed at sign-in are used. ``session.github_login`` is not: for a
    password sign-in it holds the AgentCloud username, which anyone can choose.
    """
    try:
        user_id = uuid.UUID(str(getattr(session, "owner_key", "") or "").removeprefix("user:"))
    except ValueError:
        user_id = None
    if user_id is not None:
        try:
            from apps.backend.models.github_connection import GitHubConnection
        except ImportError:
            from models.github_connection import GitHubConnection
        from sqlalchemy import select

        with (db or get_database()).session() as s:
            row = s.execute(
                select(GitHubConnection.github_user_id, GitHubConnection.account_id).where(
                    GitHubConnection.user_id == user_id,
                    GitHubConnection.installation_id == int(installation_id),
                    GitHubConnection.is_active.is_(True),
                )
            ).first()
        return GitHubIdentity(int(row[0]), int(row[1])) if row else None
    github_user_id = getattr(session, "github_user_id", None)
    if github_user_id and int(getattr(session, "installation_id", 0) or 0) == int(installation_id):
        return GitHubIdentity(int(github_user_id))
    return None


def _login_for(github_user_id: int, token: str) -> str:
    """Current login of a GitHub account id (people can rename their account)."""
    key = ("login", github_user_id)
    login = _cache_get(key)
    if login is None:
        url = f"{settings.GITHUB_API_URL}/user/{github_user_id}"
        user = github_auth._call("GET", url, headers=github_auth._headers(token), timeout=TIMEOUT_SECONDS).json()
        if int(user.get("id") or 0) != github_user_id or not user.get("login"):
            raise GitHubError("GitHub returned a different account")
        login = str(user["login"])
        _cache_put(key, login)
    return login


def _can_read(repo: dict[str, Any], identity: GitHubIdentity | None, installation_id: int, token: str) -> bool:
    if repo.get("private") is False:
        return True
    if identity is None:
        return False
    if identity.account_id is not None and identity.account_id == identity.github_user_id:
        return True  # the person's own GitHub account
    key = ("repo", int(installation_id), int(repo["id"]), identity.github_user_id)
    allowed = _cache_get(key)
    if allowed is None:
        login = _login_for(identity.github_user_id, token)
        url = f"{settings.GITHUB_API_URL}/repos/{repo['full_name']}/collaborators/{login}/permission"
        data = github_auth._call("GET", url, headers=github_auth._headers(token), timeout=TIMEOUT_SECONDS).json()
        same_person = int((data.get("user") or {}).get("id") or 0) == identity.github_user_id
        allowed = same_person and data.get("permission") in _READ_LEVELS
        _cache_put(key, allowed)
    return allowed


async def filter_readable(
    session: Any, installation_id: int, repositories: list[dict[str, Any]], db: Any = None
) -> list[dict[str, Any]]:
    """The repositories from ``repositories`` that this person may read, in the same order."""
    if all(repo.get("private") is False for repo in repositories):
        return list(repositories)
    identity = await asyncio.to_thread(github_identity, session, installation_id, db)
    token = (await github_auth.get_installation_token(installation_id))["token"]
    gate = asyncio.Semaphore(MAX_PARALLEL_CHECKS)

    async def check(repo: dict[str, Any]) -> bool:
        async with gate:
            try:
                return await asyncio.to_thread(_can_read, repo, identity, installation_id, token)
            except Exception as exc:
                logger.warning("repository access check failed for installation %s: %s", installation_id, type(exc).__name__)
                return False

    allowed = await asyncio.gather(*(check(repo) for repo in repositories))
    return [repo for repo, ok in zip(repositories, allowed) if ok]


async def can_read(session: Any, installation_id: int, repo: dict[str, Any], db: Any = None) -> bool:
    return bool(await filter_readable(session, installation_id, [repo], db))


async def resolve_repository(
    session: Any, installation_id: int, requested: dict[str, Any], db: Any = None
) -> dict[str, Any]:
    """GitHub's own record of a requested repository, if this person may read it.

    Works for repositories of the installation and for any public one. Raises
    ``RepositoryNotAccessible`` for the rest, and ``GitHubError`` when GitHub can't answer.
    """
    full_name = str(requested.get("full_name") or "").strip()
    if full_name.split("/")[-1] in {".", ".."} or not _FULL_NAME_RE.fullmatch(full_name):
        raise RepositoryNotAccessible
    token = (await github_auth.get_installation_token(installation_id))["token"]
    url = f"{settings.GITHUB_API_URL}/repos/{full_name}"
    try:
        repo = (
            await asyncio.to_thread(github_auth._call, "GET", url, headers=github_auth._headers(token))
        ).json()
    except GitHubError as exc:
        if exc.status in (403, 404, 451):
            raise RepositoryNotAccessible from exc
        raise
    if not await can_read(session, installation_id, repo, db):
        raise RepositoryNotAccessible
    return github_auth.format_repository(repo)


def app_repositories(record: Any) -> list[str | int]:
    """The repositories an app is made of, from its stored ``repository`` record."""
    if not isinstance(record, dict):
        return [""]
    parts = [record]
    if isinstance(record.get("frontend_repository"), dict):
        parts.append(record["frontend_repository"])
    return [str(part.get("full_name") or "") for part in parts]


def _stored_repository(installation_id: int, ref: str | int, token: str) -> dict[str, Any]:
    key = ("meta", installation_id, ref)
    repo = _cache_get(key)
    if repo is None:
        if isinstance(ref, int):
            path = f"/repositories/{ref}"
        elif _FULL_NAME_RE.fullmatch(ref) and ref.split("/")[-1] not in {".", ".."}:
            path = f"/repos/{ref}"
        else:
            raise GitHubError("not a repository name")
        url = f"{settings.GITHUB_API_URL}{path}"
        data = github_auth._call("GET", url, headers=github_auth._headers(token), timeout=TIMEOUT_SECONDS).json()
        repo = {k: data[k] for k in ("id", "full_name", "private")}
        _cache_put(key, repo)
    return repo


def _may_read_stored(identity: GitHubIdentity, installation_id: int, ref: str | int) -> bool | None:
    """GitHub's answer, or None when there is none (GitHub is down, or the repository is gone)."""
    failed = ("failed", installation_id, identity.github_user_id, ref)
    if _cache_get(failed):
        return None
    try:
        token_key = ("token", installation_id)
        token = _cache_get(token_key)
        if token is None:
            token = github_auth.fetch_installation_token(installation_id, timeout=TIMEOUT_SECONDS)["token"]
            _cache_put(token_key, token)
        return _can_read(_stored_repository(installation_id, ref, token), identity, installation_id, token)
    except Exception as exc:
        logger.warning("app access check failed for installation %s: %s", installation_id, type(exc).__name__)
        _cache_put(failed, True, RETRY_SECONDS)
        return None


def may_use_app(
    session: Any, installation_id: int, repositories: list[str | int], *, deployed_it: bool, db: Any = None
) -> bool:
    """May this person use an app shared through an installation? Call it for linked members only.

    It can wait for GitHub, so async code must run it in a thread.
    """
    identity = github_identity(session, installation_id, db)
    if identity is None:
        return deployed_it
    if identity.account_id is not None and identity.account_id == identity.github_user_id:
        return True  # the person's own GitHub account
    answers = [_may_read_stored(identity, int(installation_id), ref) for ref in dict.fromkeys(repositories)]
    if any(answer is False for answer in answers):
        return False
    return deployed_it or (bool(answers) and all(answers))


def prepare(session: Any, apps: list[tuple[int, list[str | int]]], db: Any = None) -> None:
    """Ask GitHub about many apps at once, so that checking them one by one afterwards is quick."""
    identities = {inst: github_identity(session, inst, db) for inst in {int(i) for i, _ in apps}}
    questions = {
        (identities[int(inst)], int(inst), ref)
        for inst, refs in apps
        for ref in refs
        if (who := identities[int(inst)]) is not None and who.account_id != who.github_user_id
    }
    if questions:
        with ThreadPoolExecutor(MAX_PARALLEL_CHECKS) as pool:
            list(pool.map(lambda q: _may_read_stored(*q), questions))
