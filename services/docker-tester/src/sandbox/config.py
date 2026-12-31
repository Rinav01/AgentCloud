"""SandboxConfig: Single source of truth for sandbox limits and security configuration."""

import re
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


_MEMORY_REGEX = re.compile(r"^(\d+)([bBkKmMgG]?)$")

_UNIT_MULTIPLIERS = {
    "": 1,
    "b": 1,
    "k": 1024,
    "m": 1024 * 1024,
    "g": 1024 * 1024 * 1024,
}


def parse_memory_to_bytes(value: str | int) -> int:
    """Parse memory string (e.g., '512m', '1g', '1024k', 536870912) into integer bytes.
    
    Raises:
        ValueError: If the format is invalid or parsed bytes <= 0.
    """
    if isinstance(value, int):
        if value <= 0:
            raise ValueError(f"Memory limit in bytes must be positive, got {value}")
        return value

    if not isinstance(value, str):
        raise ValueError(f"Memory limit must be str or int, got {type(value).__name__}")

    raw = value.strip().lower()
    match = _MEMORY_REGEX.match(raw)
    if not match:
        raise ValueError(
            f"Invalid memory limit format '{value}'. Expected formats like '512m', '1g', '1024k' or byte integer."
        )

    number_str, unit = match.groups()
    number = int(number_str)
    if number <= 0:
        raise ValueError(f"Memory limit must be positive, got {value}")

    multiplier = _UNIT_MULTIPLIERS.get(unit, 1)
    return number * multiplier


class SandboxConfig(BaseModel):
    """Configuration model and limit definitions for sandbox environments.
    
    This is the single source of truth for all sandbox limits. No resource limits
    or security flags may be hardcoded anywhere else in the codebase.
    """
    model_config = ConfigDict(extra="forbid", frozen=True)

    cpu_limit: float = Field(
        default=1.0,
        gt=0.0,
        description="CPU limit in cores (e.g., 0.5, 1.0, 2.0). Must be > 0."
    )
    memory_limit: str | int = Field(
        default="512m",
        description="Memory limit as string ('512m', '1g', '256k') or positive byte integer."
    )
    pids_limit: int = Field(
        default=100,
        gt=0,
        description="Maximum simultaneous processes/threads allowed. Must be > 0."
    )
    execution_timeout_seconds: int = Field(
        default=30,
        gt=0,
        description="Maximum execution time in seconds before a command is killed. Must be > 0."
    )
    network_policy: Literal["none", "restricted_egress", "controlled"] = Field(
        default="restricted_egress",
        description="Network isolation policy for the sandbox container."
    )
    egress_allowlist: list[str] = Field(
        default_factory=lambda: [
            "pypi.org",
            "files.pythonhosted.org",
            "registry.npmjs.org",
            "github.com",
            "objects.githubusercontent.com",
        ],
        description="Domains allowed when network_policy is restricted_egress.",
    )
    egress_proxy_url: str | None = Field(
        default=None,
        description="Optional egress allowlist HTTP proxy URL; enforces internal=True Docker network when configured.",
    )
    max_concurrent_sandboxes: int = Field(
        default=5,
        gt=0,
        description="Maximum concurrent active sandboxes allowed across the manager."
    )
    base_image: str = Field(
        default="python:3.11-slim",
        min_length=1,
        description="Base container image used to spawn the sandbox."
    )
    workspace_root: str | None = Field(
        default=None,
        description="Optional custom host directory for sandbox workspaces (defaults to system temp)."
    )
    allow_privileged: bool = Field(
        default=False,
        description="Security boundary flag: must never be True."
    )
    setup_commands: list[str] = Field(
        default_factory=list,
        description=(
            "Shell commands to run sequentially immediately upon sandbox creation. Empty by default: "
            "the analyzer sandbox image already ships git and the analyzer."
        )
    )
    run_as_user: str | None = Field(
        default=None,
        description=(
            "Optional 'uid:gid' the sandbox container runs as. The docker-tester sets this to its own uid so "
            "workspace files stay readable/removable by the service without root."
        )
    )

    @field_validator("memory_limit")
    @classmethod
    def validate_memory_limit(cls, v: str | int) -> str | int:
        # Validates that memory can be parsed to positive bytes
        parse_memory_to_bytes(v)
        return v

    @model_validator(mode="after")
    def validate_security_invariants(self) -> "SandboxConfig":
        if self.allow_privileged:
            raise ValueError("Privileged containers are strictly prohibited in sandbox configurations.")
        return self

    @property
    def memory_limit_bytes(self) -> int:
        """Returns the memory limit in integer bytes."""
        return parse_memory_to_bytes(self.memory_limit)

    @property
    def memory_limit_str(self) -> str:
        """Returns the normalized string representation of the memory limit for Docker."""
        if isinstance(self.memory_limit, str):
            return self.memory_limit.strip().lower()
        return f"{self.memory_limit}b"

    @property
    def nano_cpus(self) -> int:
        """Returns the CPU limit in Docker nano_cpus (1 core = 1e9 nano_cpus)."""
        return int(self.cpu_limit * 1_000_000_000)
