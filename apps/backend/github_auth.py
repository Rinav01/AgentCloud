import asyncio
import logging
import socket
from typing import Any

import requests
import requests.packages.urllib3.util.connection as urllib3_cn


def allowed_gai_family():
    return socket.AF_INET
urllib3_cn.allowed_gai_family = allowed_gai_family

from config import settings
from github_app import generate_app_jwt

logger = logging.getLogger("agentcloud.backend.github")


class GitHubError(RuntimeError):
    """A GitHub API call failed. The message is safe to log (no tokens)."""

    def __init__(self, message: str = "", status: int | None = None) -> None:
        super().__init__(message)
        self.status = status  # HTTP status, or None when GitHub didn't answer


def _headers(token: str, scheme: str = "Bearer") -> dict[str, str]:
    return {
        "Authorization": f"{scheme} {token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": settings.GITHUB_API_VERSION,
    }


def _call(method: str, url: str, **kwargs: Any) -> requests.Response:
    kwargs.setdefault("timeout", 30.0)
    try:
        res = requests.request(method, url, **kwargs)
    except requests.RequestException as e:
        raise GitHubError(f"GitHub request failed: {type(e).__name__}") from e
    if res.status_code >= 400:
        logger.warning("github api error", extra={"status": res.status_code, "path": url.split("github.com", 1)[-1]})
        raise GitHubError(f"GitHub API returned {res.status_code} for {method} {url.split('?')[0]}", res.status_code)
    return res


# ---------------------------------------------------------------------------
# App / installation auth
# ---------------------------------------------------------------------------

def fetch_installation_token(installation_id: int, **kwargs: Any) -> dict:
    url = f"{settings.GITHUB_API_URL}/app/installations/{installation_id}/access_tokens"
    return _call("POST", url, headers=_headers(generate_app_jwt()), **kwargs).json()


async def get_installation_token(
    installation_id: int,
) -> dict:
    return await asyncio.to_thread(fetch_installation_token, installation_id)


async def get_installation_repositories(
    installation_id: int,
) -> list:
    access_token = (await get_installation_token(installation_id))["token"]
    url = f"{settings.GITHUB_API_URL}/installation/repositories"

    def _fetch():
        repos: list[dict] = []
        for page in range(1, 11):
            data = _call("GET", url, headers=_headers(access_token), params={"per_page": 100, "page": page}).json()
            batch = data.get("repositories", [])
            repos.extend(batch)
            if len(batch) < 100:
                break
        return repos

    return await asyncio.to_thread(_fetch)


async def get_repository_branches(
    installation_id: int,
    full_name: str,
    max_pages: int = 3,
) -> tuple[list[str], bool]:
    """Branch names of a repository the installation can see, read-only.

    Returns (names, truncated). At most ``max_pages`` pages of 100 are read;
    ``truncated`` is True when the last page was full, so there may be more.
    Listing branches needs only the Metadata permission every installation has.
    """
    access_token = (await get_installation_token(installation_id))["token"]
    url = f"{settings.GITHUB_API_URL}/repos/{full_name}/branches"

    def _fetch() -> tuple[list[str], bool]:
        names: list[str] = []
        for page in range(1, max_pages + 1):
            batch = _call("GET", url, headers=_headers(access_token), params={"per_page": 100, "page": page}).json()
            if not isinstance(batch, list):
                break
            names.extend(str(b["name"]) for b in batch if isinstance(b, dict) and b.get("name"))
            if len(batch) < 100:
                return names, False
        return names, True

    return await asyncio.to_thread(_fetch)


async def get_installation_repository(installation_id: int, repository_id: int) -> dict | None:
    repositories = await get_installation_repositories(installation_id)
    return next((repo for repo in repositories if repo["id"] == repository_id), None)


def format_repository(repo: dict) -> dict:
    return {
        "id": repo["id"],
        "name": repo["name"],
        "full_name": repo["full_name"],
        "private": repo["private"],
        "html_url": repo["html_url"],
        "clone_url": repo["clone_url"],
        "default_branch": repo.get("default_branch"),
    }


# ---------------------------------------------------------------------------
# User authorization (OAuth during installation)
# ---------------------------------------------------------------------------

async def exchange_oauth_code(
    code: str,
    *,
    client_id: str | None = None,
    client_secret: str | None = None,
    redirect_uri: str | None = None,
) -> str:
    """Exchange the ``code`` GitHub appends to the callback URL for a user access token.

    Omitted credentials (``None``) mean the repository-access GitHub App's. "Sign in with GitHub" passes the
    login app's; an empty value there is an error, never a silent switch to the repository-access app.
    """
    resolved_id = settings.GITHUB_CLIENT_ID if client_id is None else client_id
    resolved_secret = settings.GITHUB_CLIENT_SECRET if client_secret is None else client_secret
    if not resolved_id or not resolved_secret:
        raise GitHubError("OAuth client credentials are not configured")
    data = {
        "client_id": resolved_id,
        "client_secret": resolved_secret,
        "code": code,
    }
    if redirect_uri:
        data["redirect_uri"] = redirect_uri

    def _exchange():
        res = _call(
            "POST",
            f"{settings.GITHUB_WEB_URL}/login/oauth/access_token",
            headers={"Accept": "application/json"},
            data=data,
        ).json()
        if "access_token" not in res:
            raise GitHubError(f"OAuth code exchange failed: {res.get('error', 'unknown_error')}")
        return res["access_token"]

    return await asyncio.to_thread(_exchange)


async def get_authenticated_user(user_token: str) -> dict:
    def _fetch():
        return _call("GET", f"{settings.GITHUB_API_URL}/user", headers=_headers(user_token)).json()

    return await asyncio.to_thread(_fetch)


async def get_authenticated_user_installations(user_token: str) -> list[dict[str, Any]]:
    """Return full installation objects of *this* app accessible to the user (GET /user/installations)."""

    def _fetch():
        out: list[dict[str, Any]] = []
        for page in range(1, 11):
            data = _call(
                "GET",
                f"{settings.GITHUB_API_URL}/user/installations",
                headers=_headers(user_token),
                params={"per_page": 100, "page": page},
            ).json()
            batch = data.get("installations", [])
            out.extend(batch)
            if len(batch) < 100:
                break
        return out

    return await asyncio.to_thread(_fetch)


async def get_user_installation_ids(user_token: str) -> set[int]:
    """Installations of *this* app the user can access (GET /user/installations)."""
    installations = await get_authenticated_user_installations(user_token)
    return {int(i["id"]) for i in installations}


async def get_verified_primary_email(user_token: str) -> str | None:
    """Return the user's primary verified email from GET /user/emails, or None."""

    def _fetch():
        try:
            emails = _call("GET", f"{settings.GITHUB_API_URL}/user/emails", headers=_headers(user_token)).json()
        except GitHubError:
            return None
        if not isinstance(emails, list):
            return None
        for entry in emails:
            if entry.get("primary") and entry.get("verified") and entry.get("email"):
                return str(entry["email"]).strip().lower()
        for entry in emails:
            if entry.get("verified") and entry.get("email"):
                return str(entry["email"]).strip().lower()
        return None

    return await asyncio.to_thread(_fetch)


# ---------------------------------------------------------------------------
# Pull requests (optional "open-pr" feature)
# ---------------------------------------------------------------------------

async def open_pull_request(
    installation_id: int,
    full_name: str,
    base_branch: str,
    base_sha: str,
    branch: str,
    changes: list[dict],
    title: str,
    body: str,
) -> dict:
    """Commit ``changes`` ([{path, status, content}]) on ``branch`` via the Git Data API and open a PR.

    Needs the GitHub App permissions contents:write and pull_requests:write.
    """
    token = (await get_installation_token(installation_id))["token"]
    api = f"{settings.GITHUB_API_URL}/repos/{full_name}"

    def _run():
        h = _headers(token)
        base_commit = _call("GET", f"{api}/git/commits/{base_sha}", headers=h).json()
        tree = []
        for change in changes:
            entry = {"path": change["path"], "mode": "100644", "type": "blob"}
            if change["status"] == "deleted":
                entry["sha"] = None
            else:
                entry["content"] = change["content"]
            tree.append(entry)
        new_tree = _call("POST", f"{api}/git/trees", headers=h, json={"base_tree": base_commit["tree"]["sha"], "tree": tree}).json()
        commit = _call(
            "POST",
            f"{api}/git/commits",
            headers=h,
            json={"message": title, "tree": new_tree["sha"], "parents": [base_sha]},
        ).json()
        _call("POST", f"{api}/git/refs", headers=h, json={"ref": f"refs/heads/{branch}", "sha": commit["sha"]})
        pr = _call(
            "POST",
            f"{api}/pulls",
            headers=h,
            json={"title": title, "head": branch, "base": base_branch, "body": body},
        ).json()
        return {"number": pr["number"], "html_url": pr["html_url"], "branch": branch}

    return await asyncio.to_thread(_run)
