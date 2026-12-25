import time

import jwt

from config import settings

try:
    from env_validation import resolve_private_key_path
except ImportError:
    from apps.backend.env_validation import resolve_private_key_path


def load_private_key() -> str:
    """GitHub App private key from GITHUB_PRIVATE_KEY (PEM contents) or GITHUB_PRIVATE_KEY_PATH.

    Errors name the variable and the file path only, never key material.
    """
    if settings.GITHUB_PRIVATE_KEY:
        # Env files often store the PEM with literal "\n" sequences.
        return settings.GITHUB_PRIVATE_KEY.replace("\\n", "\n")

    if not settings.GITHUB_PRIVATE_KEY_PATH:
        raise ValueError("Set GITHUB_PRIVATE_KEY or GITHUB_PRIVATE_KEY_PATH")

    private_key_path = resolve_private_key_path(settings.GITHUB_PRIVATE_KEY_PATH)
    if not private_key_path.exists():
        raise FileNotFoundError(f"GitHub App private key file not found (checked: {private_key_path})")

    try:
        key = private_key_path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as exc:
        raise ValueError(
            f"GitHub App private key file could not be read (GITHUB_PRIVATE_KEY_PATH={private_key_path}: "
            f"{type(exc).__name__})"
        ) from None
    if "PRIVATE KEY" not in key:
        raise ValueError(f"GITHUB_PRIVATE_KEY_PATH file is not a PEM private key ({private_key_path})")
    return key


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
