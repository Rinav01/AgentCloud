"""Shared-token authentication for every docker-tester endpoint except liveness."""

from __future__ import annotations

import hmac

from fastapi import Header, HTTPException, Request

from settings import TesterSettings


def get_settings(request: Request) -> TesterSettings:
    return request.app.state.settings


def require_service_token(request: Request, authorization: str = Header(default="")) -> None:
    settings = get_settings(request)
    if not settings.token:
        if settings.allow_unauthenticated:
            return
        raise HTTPException(status_code=503, detail="DOCKER_TESTER_TOKEN is not configured")
    scheme, _, value = authorization.partition(" ")
    if scheme.lower() != "bearer" or not hmac.compare_digest(value.strip(), settings.token):
        raise HTTPException(status_code=401, detail="Invalid service token", headers={"WWW-Authenticate": "Bearer"})
