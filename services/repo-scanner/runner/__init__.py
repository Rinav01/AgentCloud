"""Runner package — deterministic build-and-run executor for repo sandboxes."""
from .runner import RepoRunner, RunResult, StepResult, detect_commands

__all__ = ["RepoRunner", "RunResult", "StepResult", "detect_commands"]
