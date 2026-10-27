"""Real GitHub App Authentication & API Integration Service."""

import os
import time
from pathlib import Path
from typing import Any, Optional
import httpx
import jwt

from frontend_config import connect_github_url

GITHUB_API_URL = "https://api.github.com"
GITHUB_API_VERSION = "2022-11-28"

# Resolve backend directory where .env and private key file reside
PROJECT_ROOT = Path(__file__).resolve().parents[3]
BACKEND_DIR = PROJECT_ROOT / "apps" / "backend"


class GitHubAppService:
    """Service to handle real GitHub App JWT signing, installation tokens, and API requests."""

    def __init__(self):
        # All values come exclusively from environment variables — never hardcoded.
        # Set GITHUB_APP_ID, GITHUB_APP_NAME, and GITHUB_PRIVATE_KEY_PATH in .env.
        self.app_id = os.getenv("GITHUB_APP_ID", "")
        self.app_name = os.getenv("GITHUB_APP_NAME", "")
        self.private_key_path = self._resolve_private_key_path()

    def _resolve_private_key_path(self) -> Optional[Path]:
        """Locate the RSA private key file. Set GITHUB_PRIVATE_KEY_PATH in .env."""
        env_key_name = os.getenv("GITHUB_PRIVATE_KEY_PATH", "")
        candidates = [
            BACKEND_DIR / env_key_name if env_key_name else None,
            PROJECT_ROOT / env_key_name if env_key_name else None,
            Path(env_key_name) if env_key_name else None,
        ]
        for candidate in candidates:
            if candidate and candidate.exists():
                return candidate
        return None

    def generate_app_jwt(self) -> str:
        """Generate a cryptographically signed RS256 JWT using the GitHub App Private Key."""
        env_key = os.getenv("GITHUB_PRIVATE_KEY", "")
        if env_key:
            private_key = env_key.replace("\\n", "\n")
        elif self.private_key_path and self.private_key_path.exists():
            private_key = self.private_key_path.read_text(encoding="utf-8")
        else:
            raise FileNotFoundError("GitHub App private key not found (set GITHUB_PRIVATE_KEY or GITHUB_PRIVATE_KEY_PATH in .env)")

        now = int(time.time())
        payload = {
            "iat": now - 60,
            "exp": now + 540,  # 9 minutes
            "iss": str(self.app_id),
        }

        token = jwt.encode(payload, private_key, algorithm="RS256")
        return token

    def get_app_info(self) -> dict[str, Any]:
        """Fetch metadata for the authenticated GitHub App directly from GitHub API."""
        try:
            jwt_token = self.generate_app_jwt()
            headers = {
                "Authorization": f"Bearer {jwt_token}",
                "Accept": "application/vnd.github+json",
                "X-GitHub-Api-Version": GITHUB_API_VERSION,
            }
            start_time = time.monotonic()
            res = httpx.get(f"{GITHUB_API_URL}/app", headers=headers, timeout=10.0)
            duration_ms = round((time.monotonic() - start_time) * 1000, 1)

            if res.status_code == 200:
                data = res.json()
                return {
                    "authenticated": True,
                    "app_id": str(data.get("id", self.app_id)),
                    "app_name": data.get("name", self.app_name),
                    "slug": data.get("slug", self.app_name),
                    "owner": data.get("owner", {}).get("login", "AgentCloud"),
                    "html_url": data.get("html_url", f"https://github.com/apps/{self.app_name}"),
                    "install_url": connect_github_url(),
                    "permissions": data.get("permissions", {}),
                    "events": data.get("events", []),
                    "created_at": data.get("created_at"),
                    "latency_ms": f"{duration_ms} ms",
                    "jwt_generated": True,
                }
        except Exception as e:
            return {
                "authenticated": False,
                "error": str(e),
                "app_id": self.app_id,
                "app_name": self.app_name,
                "install_url": connect_github_url(),
                "jwt_generated": False,
            }

        return {
            "authenticated": False,
            "app_id": self.app_id,
            "app_name": self.app_name,
            "install_url": connect_github_url(),
            "jwt_generated": False,
        }

    def list_installations(self) -> list[dict[str, Any]]:
        """List all GitHub App installations."""
        try:
            jwt_token = self.generate_app_jwt()
            headers = {
                "Authorization": f"Bearer {jwt_token}",
                "Accept": "application/vnd.github+json",
                "X-GitHub-Api-Version": GITHUB_API_VERSION,
            }
            res = httpx.get(f"{GITHUB_API_URL}/app/installations", headers=headers, timeout=10.0)
            if res.status_code == 200:
                return res.json()
        except Exception:
            pass
        return []

    def get_installation_access_token(self, installation_id: int) -> dict[str, Any]:
        """Generate a short-lived 60-minute installation access token for a specific installation."""
        try:
            jwt_token = self.generate_app_jwt()
            headers = {
                "Authorization": f"Bearer {jwt_token}",
                "Accept": "application/vnd.github+json",
                "X-GitHub-Api-Version": GITHUB_API_VERSION,
            }
            url = f"{GITHUB_API_URL}/app/installations/{installation_id}/access_tokens"
            res = httpx.post(url, headers=headers, timeout=10.0)
            if res.status_code in (200, 201):
                return res.json()
        except Exception as e:
            return {"error": str(e)}
        return {}

    def get_installation_repositories(self, installation_id: int) -> list[dict[str, Any]]:
        """Fetch repositories authorized for the given installation."""
        token_info = self.get_installation_access_token(installation_id)
        token = token_info.get("token")
        if not token:
            return []

        headers = {
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": GITHUB_API_VERSION,
        }
        try:
            res = httpx.get(f"{GITHUB_API_URL}/installation/repositories", headers=headers, timeout=10.0)
            if res.status_code == 200:
                return res.json().get("repositories", [])
        except Exception:
            pass
        return []
