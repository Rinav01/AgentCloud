"""Which AgentCloud stack this docker-tester belongs to, so stacks sharing one Docker daemon never
touch each other's containers, networks or volumes.

``AGENTCLOUD_INSTANCE`` empty (the default) is production and keeps every historical name and
filter unchanged. A non-empty value (``dev``) labels everything this process creates with
``agentcloud.instance=<value>``, prefixes the names that could otherwise collide (app, database
and tenant resources) and scopes every list/cleanup call to its own label.

Production also ignores anything labelled with another instance, so a dev stack's resources are
invisible to production's cleanup and listings, and the other way round.
"""

from __future__ import annotations

import os
import re
from typing import Any, Iterable

LABEL_MANAGED = "agentcloud.managed"
LABEL_INSTANCE = "agentcloud.instance"
_INSTANCE_RE = re.compile(r"^[a-z][a-z0-9]{0,15}$")
_PROD_ROUTER_NAMES = ("agentcloud-app-router-1", "app-router")


def current() -> str:
    """The instance name ('' for production). Read on each call so tests can set the env."""
    value = (os.environ.get("AGENTCLOUD_INSTANCE") or "").strip().lower()
    if value and not _INSTANCE_RE.match(value):
        raise ValueError(f"AGENTCLOUD_INSTANCE must match {_INSTANCE_RE.pattern}, got {value!r}")
    return value


def managed_labels() -> dict[str, str]:
    """Base labels for every resource docker-tester creates."""
    inst = current()
    labels = {LABEL_MANAGED: "true"}
    if inst:
        labels[LABEL_INSTANCE] = inst
    return labels


def scoped(name: str) -> str:
    """Prefix a resource name with the instance (production names are unchanged)."""
    inst = current()
    return f"{inst}-{name}" if inst else name


def label_filter(*labels: str) -> list[str]:
    """Docker ``label`` filter list, narrowed to this instance when one is set."""
    inst = current()
    out = list(labels)
    if inst:
        out.append(f"{LABEL_INSTANCE}={inst}")
    return out


def owns(labels: dict[str, Any] | None) -> bool:
    """True when a resource with these labels belongs to this instance.

    Production owns everything without an instance label (all historical resources)."""
    return ((labels or {}).get(LABEL_INSTANCE) or "") == current()


def owned(resources: Iterable[Any]) -> list[Any]:
    """Keep only containers/networks owned by this instance (works for both object types)."""
    out = []
    for res in resources:
        labels = getattr(res, "labels", None)
        if labels is None:
            labels = ((getattr(res, "attrs", None) or {}).get("Labels")) or {}
        if owns(labels):
            out.append(res)
    return out


def tenant_network_prefix() -> str:
    return scoped("agentcloud-tenant-")


def app_container_name(slug: str) -> str:
    return scoped(f"app-{slug}")


def router_container_names() -> tuple[str, ...]:
    """Names under which this stack's app-router container may be found."""
    explicit = (os.environ.get("APP_ROUTER_CONTAINER") or "").strip()
    inst = current()
    if explicit:
        return (explicit,) if inst else (explicit, *(n for n in _PROD_ROUTER_NAMES if n != explicit))
    if inst:
        return (f"agentcloud-{inst}-app-router-1",)
    return _PROD_ROUTER_NAMES
