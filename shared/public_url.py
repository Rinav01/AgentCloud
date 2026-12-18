"""Single source of truth for public app URLs and slug rules.

Every public app URL in AgentCloud -- DB writes, API responses, logs, router rules,
UI links -- MUST come from :func:`build_public_url`. There are deliberately no
fallback hostnames, ports or schemes: if configuration is missing the process
refuses to start (:func:`load_public_url_config`).

    https://<slug>.<APPS_DOMAIN>      one DNS label deep, no port, no path prefix
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass
from typing import Mapping

SLUG_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")
DOMAIN_RE = re.compile(r"^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$|^localhost$")
VALID_SCHEMES = ("http", "https")

# Hostnames that must never be handed to a tenant app (control plane, API, infra).
RESERVED_SLUGS = frozenset({"agentcloud", "www", "api", "apps", "traefik", "admin"})


class PublicUrlConfigError(RuntimeError):
    """APPS_DOMAIN / APPS_SCHEME missing or malformed."""


@dataclass(frozen=True)
class PublicUrlConfig:
    scheme: str
    domain: str


def load_public_url_config(env: Mapping[str, str] | None = None) -> PublicUrlConfig:
    """Read APPS_SCHEME / APPS_DOMAIN. Raises :class:`PublicUrlConfigError` -- never guesses."""
    env = os.environ if env is None else env
    scheme = (env.get("APPS_SCHEME") or "").strip().lower()
    domain = (env.get("APPS_DOMAIN") or "").strip().lower().strip(".")
    missing = [n for n, v in (("APPS_SCHEME", scheme), ("APPS_DOMAIN", domain)) if not v]
    if missing:
        raise PublicUrlConfigError(
            f"{' and '.join(missing)} must be set (e.g. APPS_SCHEME=https APPS_DOMAIN=example.com); "
            "there is no default so URLs can never silently diverge."
        )
    if scheme not in VALID_SCHEMES:
        raise PublicUrlConfigError(f"APPS_SCHEME must be one of {VALID_SCHEMES}, got {scheme!r}")
    if not DOMAIN_RE.match(domain):
        raise PublicUrlConfigError(
            f"APPS_DOMAIN must be a bare hostname (no scheme, port or path), got {domain!r}"
        )
    return PublicUrlConfig(scheme=scheme, domain=domain)


def validate_slug(slug: str, *, extra_reserved: frozenset[str] | set[str] = frozenset()) -> str:
    """DNS-safe label: lowercase [a-z0-9-], 1-63 chars, no edge dashes, not punycode, not reserved."""
    s = slug or ""
    if not SLUG_RE.match(s) or s.startswith("xn--"):
        raise ValueError("slug must be lowercase letters, digits and dashes (max 63 chars, not xn--)")
    if s in RESERVED_SLUGS or s in extra_reserved:
        raise ValueError(f"slug '{s}' is reserved")
    return s


def build_public_url(slug: str, config: PublicUrlConfig | None = None) -> str:
    """The one and only URL builder: ``{APPS_SCHEME}://{slug}.{APPS_DOMAIN}``."""
    cfg = config or load_public_url_config()
    validate_slug(slug)
    return f"{cfg.scheme}://{slug}.{cfg.domain}"


def public_host(slug: str, config: PublicUrlConfig | None = None) -> str:
    """Host header the edge router matches for ``slug`` (same inputs as the URL)."""
    cfg = config or load_public_url_config()
    validate_slug(slug)
    return f"{slug}.{cfg.domain}"
