"""Whose AI memory a deployment may use, and what must be masked before anything is sent there.

Memory is off until a person turns it on in their profile, and every person has their own.
"""

from __future__ import annotations

import uuid
from typing import Any

try:
    from apps.backend.models.user import User
except ImportError:
    from models.user import User

import dependencies

PREFERENCE = "ai_memory"
# Shorter values ("true", "3000") are not secrets, and masking them would garble the text.
_MIN_SECRET_LENGTH = 6


def memory_owner(owner_key: str | None) -> str | None:
    """The id of the person who started the deployment, if they turned AI memory on."""
    if not (owner_key or "").startswith("user:"):
        return None
    try:
        user_id = uuid.UUID(owner_key.removeprefix("user:"))
    except ValueError:
        return None
    with dependencies.get_database().session() as s:
        user = s.get(User, user_id)
        if user is None or (user.preferences or {}).get(PREFERENCE) is not True:
            return None
    return str(user_id)


def project_name(deployment: Any) -> str:
    return (deployment.repository or {}).get("full_name") or deployment.id


def mask_app_secrets(deployment_id: str, texts: dict[str, Any]) -> dict[str, Any]:
    """Replace the app's own secret values, which no general pattern can recognise."""
    values = dependencies.get_secret_store().get_all(deployment_id).values()
    # Longest first, so a secret that contains another one is replaced completely.
    secrets = sorted({v for v in values if len(v) >= _MIN_SECRET_LENGTH}, key=len, reverse=True)

    def mask(text: Any) -> Any:
        if isinstance(text, str):
            for secret in secrets:
                text = text.replace(secret, "[REDACTED]")
        return text

    return {key: mask(text) for key, text in texts.items()}
