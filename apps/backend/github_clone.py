import base64
import os
import re
import subprocess
from pathlib import Path
from urllib.parse import urlparse

_ALLOWED_GITHUB_REPO_RE = re.compile(
    r"^https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+(?:\.git)?$"
)


def validate_clone_url(repo_url: str) -> str:
    """Validate that repo_url is a clean HTTPS GitHub repository URL."""
    clean_url = (repo_url or "").strip().rstrip("/")
    if not clean_url or clean_url.startswith("-"):
        raise ValueError("Invalid repository clone URL")
    parsed = urlparse(clean_url)
    if parsed.scheme != "https" or parsed.hostname != "github.com":
        raise ValueError("Only https://github.com repository URLs are permitted")
    if parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise ValueError("Repository clone URL must not contain credentials, queries, or fragments")
    if not _ALLOWED_GITHUB_REPO_RE.match(clean_url) or ".." in parsed.path:
        raise ValueError("Invalid GitHub repository URL format")
    return clean_url


def clone_private_repo(repo_url: str, destination: Path, access_token: str | dict):
    if isinstance(access_token, dict):
        token_str = str(access_token.get("token", "") or "").strip()
    else:
        token_str = str(access_token or "").strip()

    clean_url = validate_clone_url(repo_url)

    env = dict(os.environ)
    env["GIT_TERMINAL_PROMPT"] = "0"
    env["GIT_ALLOW_PROTOCOL"] = "https"

    if token_str:
        basic = base64.b64encode(f"x-access-token:{token_str}".encode("utf-8")).decode("ascii")
        env["GIT_CONFIG_COUNT"] = "1"
        env["GIT_CONFIG_KEY_0"] = "http.https://github.com/.extraheader"
        env["GIT_CONFIG_VALUE_0"] = f"AUTHORIZATION: basic {basic}"

    command = [
        "git",
        "-c",
        "protocol.file.allow=never",
        "-c",
        "protocol.ext.allow=never",
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "core.symlinks=false",
        "clone",
        "--depth",
        "1",
        "--single-branch",
        "--",
        clean_url,
        str(destination),
    ]

    result = subprocess.run(command, capture_output=True, text=True, timeout=120, env=env)

    if result.returncode != 0:
        stderr = result.stderr or ""
        if token_str:
            stderr = stderr.replace(token_str, "[REDACTED]")
        raise RuntimeError(f"Failed to clone repository:\n{stderr}")

    return destination
