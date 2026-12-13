import time
from pathlib import Path

import jwt

from config import settings


def load_private_key() -> str:
    """GitHub App private key from GITHUB_PRIVATE_KEY (PEM contents) or GITHUB_PRIVATE_KEY_PATH."""
    if settings.GITHUB_PRIVATE_KEY:
        # Env files often store the PEM with literal "\n" sequences.
        return settings.GITHUB_PRIVATE_KEY.replace("\\n", "\n")

    if not settings.GITHUB_PRIVATE_KEY_PATH:
        raise ValueError("Set GITHUB_PRIVATE_KEY or GITHUB_PRIVATE_KEY_PATH")

    private_key_path = Path(settings.GITHUB_PRIVATE_KEY_PATH)

    # Resolve relative to current working directory or backend source directory
    if not private_key_path.is_absolute():
        candidates = [
            Path.cwd() / private_key_path,
            Path(__file__).resolve().parent / private_key_path,
            Path(__file__).resolve().parent / ".." / ".." / private_key_path,
        ]
        for candidate in candidates:
            if candidate.exists():
                private_key_path = candidate
                break
        else:
            private_key_path = candidates[0]

    if not private_key_path.exists():
        raise FileNotFoundError(f"GitHub App private key file not found (checked: {private_key_path})")

    return private_key_path.read_text(encoding="utf-8")


def generate_app_jwt() -> str:
    """
    Generate a JWT used to authenticate as the GitHub App.

    GitHub requires:
    - RS256 signing
    - iss = GitHub App ID
    - iat slightly in the past to tolerate clock drift
    - exp <= 10 minutes from iat
    """
    now = int(time.time())

    payload = {
        "iat": now - 60,
        "exp": now + 540,
        "iss": str(settings.GITHUB_APP_ID),
    }

    return jwt.encode(payload, load_private_key(), algorithm="RS256")
