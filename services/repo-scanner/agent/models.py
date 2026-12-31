"""
models.py
---------
Pydantic models for the Phase 3 AI Remediation Agent results.

RemediationResult     — returned after a full remediation run
UserActionRequest     — compiled when agent_allowed=False issues exist
AgentToolCall         — log entry for each tool the agent invoked
RemediationStatus     — current state of an in-progress remediation job
"""

from __future__ import annotations

from enum import Enum
from typing import Optional, Any
from pydantic import BaseModel, Field


class ToolCallLog(BaseModel):
    """One tool invocation recorded during the agent loop."""
    sequence: int
    tool_name: str
    arguments: dict[str, Any] = Field(default_factory=dict)
    result_summary: str = ""
    success: bool = True


class UserActionRequest(BaseModel):
    """
    Compiled for issues where agent_allowed=False.
    These require the user to supply secrets or make an infrastructure choice.
    """
    issue_id: str
    message: str
    actions: list[str] = Field(default_factory=list)
    description: Optional[str] = None


class RemediationStatus(str, Enum):
    PENDING = "pending"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"
    BLOCKED_BY_USER = "blocked_by_user"


class RemediationResult(BaseModel):
    """
    Top-level result returned after the AI remediation agent finishes.

    Attributes
    ----------
    sandbox_id          Identifies which sandbox was used.
    status              Terminal state of the remediation run.
    attempt             Which circuit-breaker attempt this was (1–3).
    issues_resolved     List of issue IDs the agent resolved.
    issues_skipped      Issues with agent_allowed=False → user_actions required.
    user_actions        UserActionRequest objects for user-blocked issues.
    tool_calls          Full ordered audit log of every tool the agent invoked.
    files_changed       List of file paths modified / created / deleted.
    git_diff            Unified diff of all sandbox changes (for Phase 4 diff viewer).
    post_analysis       Fresh ReadinessOutput after remediation (from run_analyzer).
    error               Error message if status=FAILED.
    """
    sandbox_id: str
    status: RemediationStatus
    attempt: int = 1
    issues_resolved: list[str] = Field(default_factory=list)
    issues_skipped: list[str] = Field(default_factory=list)
    user_actions: list[UserActionRequest] = Field(default_factory=list)
    tool_calls: list[ToolCallLog] = Field(default_factory=list)
    files_changed: list[str] = Field(default_factory=list)
    git_diff: str = ""
    post_analysis: Optional[dict[str, Any]] = None
    error: Optional[str] = None
    agent_summary: Optional[str] = None
    memory_citations: list[str] = Field(default_factory=list)
