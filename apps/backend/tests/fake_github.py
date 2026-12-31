"""A small stand-in for GitHub, so repository access can be tested without the network."""
from __future__ import annotations

from unittest.mock import patch

from config import settings
from github_auth import GitHubError


class _Response:
    def __init__(self, data):
        self._data = data

    def json(self):
        return self._data


class FakeGitHub:
    """Installation ``i`` sees ``repos[i]`` and every public repository.

    ``permissions[(full_name, login)]`` is what GitHub answers about a person. Unknown repositories
    are 404, unless ``everything_public`` is set.
    """

    def __init__(self, everything_public: bool = False):
        self.everything_public = everything_public
        self.repos: dict[int, list[dict]] = {}
        self.users: dict[int, str] = {}
        self.permissions: dict[tuple[str, str], str] = {}
        self.broken_paths: set[str] = set()
        self.down = False
        self.calls: list[str] = []
        self.tokens_minted: list[int] = []

    @staticmethod
    def repo(repo_id: int, full_name: str, private: bool = True) -> dict:
        return {
            "id": repo_id, "name": full_name.split("/")[1], "full_name": full_name, "private": private,
            "html_url": f"https://github.com/{full_name}", "clone_url": f"https://github.com/{full_name}.git",
            "default_branch": "main",
        }

    async def token(self, installation_id):
        return self.sync_token(installation_id)

    def sync_token(self, installation_id, **kwargs):
        if self.down:
            raise GitHubError("GitHub request failed: ConnectTimeout")
        self.tokens_minted.append(installation_id)
        return {"token": f"ghs_{installation_id}", "expires_at": "2099-01-01T00:00:00Z"}

    def call(self, method, url, headers=None, **kwargs):
        path = url.removeprefix(settings.GITHUB_API_URL)
        self.calls.append(path)
        installation = int((headers or {})["Authorization"].rsplit("_", 1)[1])
        if self.down or path in self.broken_paths:
            raise GitHubError("GitHub request failed: ConnectTimeout")
        if path == "/installation/repositories":
            return _Response({"repositories": self.repos.get(installation, [])})
        if path.startswith("/user/"):
            user_id = int(path.split("/")[2])
            if user_id in self.users:
                return _Response({"id": user_id, "login": self.users[user_id]})
        elif path.startswith("/repositories/"):
            repo = next((r for r in self.repos.get(installation, []) if r["id"] == int(path.split("/")[2])), None)
            if repo:
                return _Response(repo)
        elif path.startswith("/repos/"):
            owner, name, *rest = path.removeprefix("/repos/").split("/")
            full_name = f"{owner}/{name}"
            visible = self.repos.get(installation, []) + [r for rs in self.repos.values() for r in rs if not r["private"]]
            repo = next((r for r in visible if r["full_name"].lower() == full_name.lower()), None)
            if repo is None and self.everything_public:
                repo = self.repo(abs(hash(full_name)) % 10**9, full_name, private=False)
            if repo and not rest:
                return _Response(repo)
            if repo and rest[0] == "collaborators":
                login = rest[1]
                user_id = next((i for i, known in self.users.items() if known == login), 0)
                level = self.permissions.get((repo["full_name"], login), "none")
                return _Response({"permission": level, "user": {"id": user_id, "login": login}})
        raise GitHubError(f"GitHub API returned 404 for {method} {url}", 404)

    def patches(self):
        return [
            patch("github_auth._call", self.call),
            patch("github_auth.get_installation_token", self.token),
            patch("github_auth.fetch_installation_token", self.sync_token),
            patch("deployment_routes.get_installation_token", self.token),
            patch("main.get_installation_token", self.token),
        ]

    def start(self, testcase) -> None:
        """Use in a unittest ``setUp``; undone with the test."""
        for p in self.patches():
            p.start()
            testcase.addCleanup(p.stop)
