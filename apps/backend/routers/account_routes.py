"""Download or delete everything AgentCloud stores about the signed-in person."""

from __future__ import annotations

import asyncio
import logging
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

try:
    from apps.backend.core.dependencies import get_current_user
    from apps.backend.core.security import verify_password
    from apps.backend.models.user import User
except ImportError:
    from core.dependencies import get_current_user
    from core.security import verify_password
    from models.user import User

import dependencies
from account_data import account_apps, app_summary, delete_account_records, export_account, is_last_admin
from ai_memory import PREFERENCE
from deployment import IN_FLIGHT_STATES
from rate_limit import enforce_email_rate_limit

logger = logging.getLogger("agentcloud.backend.account")

router = APIRouter(prefix="/api/users/me", tags=["Account"])

_BUILDING = {state.value for state in IN_FLIGHT_STATES}


class DeleteAccountRequest(BaseModel):
    password: str = Field(default="", max_length=200, repr=False)
    username: str = Field(default="", max_length=200)
    app_ids: list[str] = Field(max_length=1000, description="The apps that were shown as going to be deleted")


def _blocked(database: Any, user: User, own: list[Any]) -> str | None:
    if is_last_admin(database, user):
        return "You are the only administrator. Make someone else an administrator first."
    building = [app_summary(r)["name"] for r in own if r.state in _BUILDING]
    if building:
        return f"A build is still running ({', '.join(building)}). Wait for it to finish or cancel it first."
    return None


@router.delete("/ai-memory", status_code=204, summary="Delete everything the AI remembers for the current user")
def delete_my_ai_memory(current_user: Annotated[User, Depends(get_current_user)]) -> None:
    _delete_ai_memory(current_user)


def _delete_ai_memory(user: User) -> None:
    from hindsight_memory import default_memory_service

    try:
        default_memory_service.delete_user_memory(str(user.id))
    except Exception as exc:
        logger.warning("could not delete AI memory: %s", type(exc).__name__)
        raise HTTPException(
            status_code=502, detail="The AI memory service did not delete your memory. Try again later."
        ) from exc


@router.get("/export", summary="Download everything stored about the current user")
def export_my_data(current_user: Annotated[User, Depends(get_current_user)]) -> JSONResponse:
    return JSONResponse(
        export_account(dependencies.get_database(), current_user),
        headers={
            "Content-Disposition": 'attachment; filename="agentcloud-data.json"',
            "Cache-Control": "no-store",
        },
    )


@router.get("/deletion-preview", summary="What deleting the account would remove")
def deletion_preview(current_user: Annotated[User, Depends(get_current_user)]) -> dict[str, Any]:
    database = dependencies.get_database()
    apps = account_apps(database, current_user.id)
    return {
        "apps": [app_summary(r) for r in apps.own],
        "shared_apps": [app_summary(r) for r in apps.shared],
        "blocked_reason": _blocked(database, current_user, apps.own),
        "confirm_with": "password" if current_user.hashed_password else "username",
    }


@router.post("/delete", summary="Delete the current user's account, apps and databases")
async def delete_my_account(
    body: DeleteAccountRequest,
    request: Request,
    response: Response,
    current_user: Annotated[User, Depends(get_current_user)],
) -> dict[str, Any]:
    from audit_logger import record_security_audit_event
    from deployment_routes import teardown_deployment_by_id
    from session_auth import clear_session_cookies, extract_session_token
    from session_lifecycle import session_lifecycle

    enforce_email_rate_limit(str(current_user.id), name="delete_account", limit=lambda: 5, window_seconds=900)
    if current_user.hashed_password:
        if not await asyncio.to_thread(verify_password, body.password, current_user.hashed_password):
            raise HTTPException(status_code=400, detail="That password is not correct")
    elif body.username.strip() != current_user.username:
        raise HTTPException(status_code=400, detail="That is not your username")

    database = dependencies.get_database()
    user_id = current_user.id
    apps = await asyncio.to_thread(account_apps, database, user_id)
    blocked = await asyncio.to_thread(_blocked, database, current_user, apps.own)
    if blocked:
        raise HTTPException(status_code=409, detail=blocked)
    if {str(r.id) for r in apps.own} - set(body.app_ids):
        raise HTTPException(status_code=409, detail="Your apps changed since you opened this. Check the list again.")

    # The preference is only stored once someone has used the switch. Others never had anything saved.
    if PREFERENCE in (current_user.preferences or {}):
        await asyncio.to_thread(_delete_ai_memory, current_user)

    orchestrator = dependencies.build_orchestrator()
    for done, row in enumerate(apps.own):
        try:
            await teardown_deployment_by_id(str(row.id), row.slug, orchestrator, strict=True)
        except HTTPException as exc:
            raise HTTPException(
                status_code=502,
                detail=(
                    f"Could not remove {app_summary(row)['name']}, so your account was kept. "
                    f"{done} of {len(apps.own)} apps were removed. Try again in a few minutes."
                ),
            ) from exc

    if (await asyncio.to_thread(account_apps, database, user_id)).own:
        raise HTTPException(status_code=409, detail="A new app was started meanwhile, so your account was kept.")
    projects = {str(r.project_id) for r in apps.own if r.project_id}
    await asyncio.to_thread(delete_account_records, database, user_id, projects)

    token = extract_session_token(request)
    if token:
        dependencies.get_session_store().revoke(token)
    session_lifecycle.revoke_all_for_owner(f"user:{user_id}")
    clear_session_cookies(response)
    record_security_audit_event(
        action="account.deleted",
        policy_decision="ALLOW",
        user_id=str(user_id),
        details={"apps_removed": len(apps.own), "shared_apps_kept": len(apps.shared)},
        database=database,
    )
    logger.info("account deleted", extra={"apps_removed": len(apps.own)})
    return {"deleted": True, "apps_removed": len(apps.own)}
