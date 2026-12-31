"""Public form for reporting an app that is hosted here."""

from __future__ import annotations

import logging
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, EmailStr, Field
from sqlalchemy import select

try:
    from apps.backend.models.user import User
except ImportError:
    from models.user import User

import dependencies
from audit_logger import record_security_audit_event
from notifications import create_notification
from rate_limit import _enforce_rate_limit, get_rate_limiter, rate_limited_ip

logger = logging.getLogger("agentcloud.backend.abuse")

router = APIRouter(prefix="/api/abuse-reports", tags=["Abuse"])


class AbuseReport(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    app: str = Field(min_length=3, max_length=300, description="Address of the reported app")
    reason: Literal["phishing", "malware", "illegal", "copyright", "privacy", "other"]
    details: str = Field(min_length=10, max_length=3000)
    contact: EmailStr | None = None
    request_id: str = Field(default="", max_length=100)


def _overall_limit(rl=Depends(get_rate_limiter)) -> None:
    """Many addresses together must not be able to flood the administrators' bell menu."""
    _enforce_rate_limit(rl, "abuse-report:all", lambda: 60, 3600)


@router.post(
    "",
    status_code=202,
    summary="Report a hosted app",
    dependencies=[Depends(rate_limited_ip("abuse-report", lambda: 5, window_seconds=3600)), Depends(_overall_limit)],
)
def report_abuse(report: AbuseReport) -> dict[str, bool]:
    database = dependencies.get_database()
    # The audit log can never be changed, so the reporter's address only goes to the administrators.
    entry = record_security_audit_event(
        action="abuse.reported",
        policy_decision="REVIEW",
        details=report.model_dump(exclude={"contact"}),
        database=database,
    )
    lines = [f"App: {report.app}", f"Reason: {report.reason}", report.details]
    if report.contact:
        lines.append(f"Reply to: {report.contact}")
    if report.request_id:
        lines.append(f"Request ID: {report.request_id}")
    with database.session() as s:
        admins = s.scalars(select(User.id).where(User.is_superuser.is_(True), User.is_active.is_(True))).all()
    delivered = [
        create_notification(
            database, user_id=str(admin), kind="warning", title="Abuse report", body="\n".join(lines), href="/admin"
        )
        for admin in admins
    ]
    if not any(delivered) and "id" not in entry:
        logger.error("an abuse report could not be saved")
        raise HTTPException(status_code=503, detail="Your report could not be saved. Please try again later.")
    return {"received": True}
