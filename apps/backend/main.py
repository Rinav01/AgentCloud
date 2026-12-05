import asyncio
import hmac
import logging
import os
import secrets
import sys
import uuid
from pathlib import Path
from urllib.parse import urlencode

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, RedirectResponse
from pydantic import BaseModel

# Add services/repo-scanner to sys.path so the remediation agent package can be imported.
repo_scanner_path = Path(__file__).resolve().parents[2] / "services" / "repo-scanner"
if str(repo_scanner_path) not in sys.path:
    sys.path.insert(0, str(repo_scanner_path))

from config import settings
from logging_config import configure_logging
from dependencies import get_database, get_deployment_store, get_docker_tester, get_session_store
from docker_tester_client import DockerTesterClient, DockerTesterError
from github_auth import (
    GitHubError,
    exchange_oauth_code,
    format_repository,
    get_authenticated_user,
    get_installation_repositories,
    get_installation_repository,
    get_installation_token,
    get_user_installation_ids,
)
from rate_limit import rate_limited, rate_limited_ip
from sandbox_cloner import SandboxedRepositoryAnalyzer
from session_auth import bearer_token, get_current_session, require_admin
from stores import SessionRecord
from deployment_routes import router as deployment_router
from sandbox_routes import router as sandbox_router
try:
    from apps.backend.routers.admin_routes import router as admin_router
    from apps.backend.routers.auth_routes import router as auth_router
    from apps.backend.routers.project_routes import router as project_router
    from apps.backend.routers.repository_routes import router as repository_router
    from apps.backend.routers.user_routes import router as user_router
    from apps.backend.routers.webhook_routes import router as webhook_router
except ImportError:
    from routers.admin_routes import router as admin_router
    from routers.auth_routes import router as auth_router
    from routers.project_routes import router as project_router
    from routers.repository_routes import router as repository_router
    from routers.user_routes import router as user_router
    from routers.webhook_routes import router as webhook_router

from remediation_routes import router as remediation_router

configure_logging(settings.LOG_LEVEL)
logger = logging.getLogger("agentcloud.backend.main")

if settings.is_production:
    if not settings.JWT_SECRET_KEY or settings.JWT_SECRET_KEY == "agentcloud-default-jwt-secret-key-change-in-production":
        raise RuntimeError("FATAL: JWT_SECRET_KEY must be configured with a secure random secret in production.")
    if len(settings.JWT_SECRET_KEY) < 32:
        raise RuntimeError("FATAL: JWT_SECRET_KEY must be at least 32 characters long in production.")

STATE_COOKIE = "__Host-agentcloud_oauth_state" if settings.COOKIE_SECURE else "agentcloud_oauth_state"
CSRF_COOKIE = "__Host-agentcloud_csrf" if settings.COOKIE_SECURE else "agentcloud_csrf"

_CONTROL_PLANE_ORIGINS = {
    f"https://{settings.CONTROL_PLANE_HOST}",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
    "http://localhost:8501",
    "http://127.0.0.1:8501",
    *settings.CORS_ALLOWED_ORIGINS,
}

app = FastAPI(title="AgentCloud Backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=sorted(_CONTROL_PLANE_ORIGINS),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-CSRF-Token", "X-Requested-With"],
)


def _is_app_host(hostname: str) -> bool:
    h = (hostname or "").split(":")[0].strip().lower().rstrip(".")
    if not h or h == settings.CONTROL_PLANE_HOST.lower():
        return False
    return h.endswith(f".{settings.APPS_DOMAIN.lower()}")


@app.middleware("http")
async def control_plane_origin_and_csrf_guard(request: Request, call_next):
    """Reject state-changing requests from app origins and enforce CSRF on cookie-auth requests."""
    if request.method in {"POST", "PUT", "PATCH", "DELETE"} and not request.url.path.startswith("/webhooks"):
        from urllib.parse import urlsplit
        import hmac as _hmac

        origin = (request.headers.get("origin") or "").strip()
        referer = (request.headers.get("referer") or "").strip()

        if origin:
            orig_host = urlsplit(origin).hostname or ""
            if _is_app_host(orig_host) or origin.rstrip("/") not in _CONTROL_PLANE_ORIGINS:
                return JSONResponse(status_code=403, content={"detail": "Forbidden origin for control-plane endpoint"})

        if referer:
            ref_host = urlsplit(referer).hostname or ""
            if _is_app_host(ref_host):
                return JSONResponse(status_code=403, content={"detail": "Requests from deployed app origins are forbidden"})

        has_bearer = request.headers.get("authorization", "").lower().startswith("bearer ")
        has_session_cookie = bool(
            request.cookies.get("__Host-agentcloud_session_token")
            or request.cookies.get("agentcloud_session_token")
        )
        if has_session_cookie and not has_bearer:
            cookie_csrf = request.cookies.get(CSRF_COOKIE) or ""
            header_csrf = request.headers.get("x-csrf-token") or ""
            if not cookie_csrf or not header_csrf or not _hmac.compare_digest(cookie_csrf, header_csrf):
                return JSONResponse(status_code=403, content={"detail": "Missing or invalid CSRF token"})

    return await call_next(request)


@app.get("/auth/csrf")
def issue_csrf_token(request: Request):
    token = request.cookies.get(CSRF_COOKIE) or secrets.token_urlsafe(32)
    resp = JSONResponse({"csrf_token": token})
    resp.set_cookie(
        CSRF_COOKIE,
        token,
        max_age=86400,
        httponly=False,
        samesite="lax",
        path="/",
        secure=settings.COOKIE_SECURE,
    )
    return resp
app.include_router(deployment_router)
app.include_router(sandbox_router)
app.include_router(auth_router)
app.include_router(admin_router)
app.include_router(user_router)
app.include_router(project_router)
app.include_router(repository_router)
app.include_router(remediation_router)
app.include_router(webhook_router)


@app.on_event("startup")
async def _validate_startup_config():
    settings.validate_production_secrets()
    import asyncio
    from routing_diagnostics import periodic_self_check_loop

    asyncio.create_task(periodic_self_check_loop(300))


@app.exception_handler(Exception)
async def unhandled_error(request: Request, exc: Exception):
    """Generic message to clients; details only in server logs with secret redaction."""
    request_id = uuid.uuid4().hex[:12]
    try:
        from guardrails.secret_redactor import scrub_secrets
        redacted_exc = scrub_secrets(str(exc))
    except Exception:
        redacted_exc = str(exc)
    logger.error("unhandled error: %s", redacted_exc, extra={"request_id": request_id, "path": request.url.path})
    return JSONResponse(status_code=500, content={"detail": "Internal server error", "request_id": request_id})


# ---------------------------------------------------------------------------
# Health
# ---------------------------------------------------------------------------

@app.get("/")
def root():
    return {"service": "AgentCloud Backend", "status": "running"}


@app.get("/healthz")
def healthz():
    return {"status": "ok"}


@app.get("/readyz")
def readyz():
    checks: dict[str, str] = {}
    try:
        get_database().ping()
        checks["database"] = "ok"
    except Exception:
        checks["database"] = "unavailable"
    try:
        import redis

        redis.Redis.from_url(settings.REDIS_URL, socket_connect_timeout=1, socket_timeout=1).ping()
        checks["redis"] = "ok"
    except Exception:
        checks["redis"] = "unavailable"
    try:
        get_docker_tester().ready()
        checks["docker_tester"] = "ok"
    except Exception:
        checks["docker_tester"] = "unavailable"
    ok = all(v == "ok" for v in checks.values())
    return JSONResponse(status_code=200 if ok else 503, content={"status": "ready" if ok else "degraded", "checks": checks})


# ---------------------------------------------------------------------------
# GitHub connection (App installation + user authorization)
# ---------------------------------------------------------------------------

def _frontend_redirect(**params: str) -> RedirectResponse:
    frontend_url = os.getenv("FRONTEND_URL") or settings.FRONTEND_URL or "http://localhost:3000/projects/new"
    separator = "&" if "?" in frontend_url else "?"
    response = RedirectResponse(url=f"{frontend_url}{separator}{urlencode(params)}", status_code=302)
    response.delete_cookie(STATE_COOKIE)
    return response


def _with_state_cookie(url: str, state: str) -> RedirectResponse:
    response = RedirectResponse(url=url, status_code=302)
    response.set_cookie(
        STATE_COOKIE, state, max_age=600, httponly=True, samesite="lax", path="/", secure=settings.COOKIE_SECURE
    )
    return response


@app.get("/github/install")
def github_install():
    """Start the install flow with a CSRF state the callback must echo back."""
    if not settings.GITHUB_APP_INSTALL_URL:
        raise HTTPException(status_code=503, detail="GITHUB_APP_INSTALL_URL / GITHUB_APP_NAME not configured")
    state = secrets.token_urlsafe(24)
    return _with_state_cookie(f"{settings.GITHUB_APP_INSTALL_URL}?{urlencode({'state': state})}", state)


@app.get("/github/login")
def github_login():
    """For users whose account already has the app installed: plain OAuth sign-in."""
    if not settings.oauth_enabled:
        raise HTTPException(status_code=503, detail="GitHub OAuth is not configured")
    state = secrets.token_urlsafe(24)
    query = urlencode({
        "client_id": settings.GITHUB_CLIENT_ID,
        "redirect_uri": f"{settings.BACKEND_URL}/github/callback",
        "state": state,
    })
    return _with_state_cookie(f"{settings.GITHUB_WEB_URL}/login/oauth/authorize?{query}", state)


def _state_ok(request: Request, state: str | None, required: bool) -> bool:
    expected = request.cookies.get(STATE_COOKIE)
    if not state or not expected:
        return not required
    return hmac.compare_digest(state, expected)


@app.get("/github/setup")
@app.get("/github/callback")
async def github_setup(
    request: Request,
    installation_id: int | None = None,
    setup_action: str | None = None,
    code: str | None = None,
    state: str | None = None,
    sessions=Depends(get_session_store),
):
    """GitHub redirects here after installing the app (setup URL) or authorizing it (callback URL).

    With OAuth configured we exchange ``code`` for a user token and only create a session if
    that user can access the installation (``GET /user/installations``). Without OAuth (local
    development only) we fall back to checking that the installation belongs to this app.
    """
    try:
        if settings.oauth_enabled:
            if not _state_ok(request, state, required=True):
                logger.warning("github setup rejected: bad state")
                return _frontend_redirect(github_connected="false", reason="state_mismatch")
            if not code:
                return _frontend_redirect(github_connected="false", reason="missing_code")
            user_token = await exchange_oauth_code(code)
            user = await get_authenticated_user(user_token)
            accessible = await get_user_installation_ids(user_token)
            if installation_id is None:
                if not accessible:
                    return _frontend_redirect(github_connected="false", reason="app_not_installed")
                installation_id = min(accessible)
            elif installation_id not in accessible:
                logger.warning("github setup rejected: installation not accessible", extra={"github_user_id": user.get("id")})
                return _frontend_redirect(github_connected="false", reason="installation_not_accessible")
            await get_installation_token(installation_id)
            login_code, _ = sessions.create(installation_id, int(user["id"]), user.get("login"))
        else:
            if settings.is_production:
                logger.error("github setup refused: OAuth must be configured in production")
                return _frontend_redirect(github_connected="false", reason="oauth_not_configured")
            if installation_id is None or not _state_ok(request, state, required=False):
                return _frontend_redirect(github_connected="false", reason="invalid_request")
            # Verify the installation belongs to our GitHub App by minting a token for it.
            await get_installation_token(installation_id)
            login_code, _ = sessions.create(installation_id)

        # The URL carries a single-use, 2-minute login code, never the session token itself.
        return _frontend_redirect(github_connected="true", login_code=login_code)
    except Exception:
        logger.exception("GitHub setup error")
        return _frontend_redirect(github_connected="false", reason="github_error")


class LoginCodeExchange(BaseModel):
    login_code: str


@app.post(
    "/auth/session",
    dependencies=[Depends(rate_limited_ip("auth", lambda: settings.RATE_LIMIT_AUTH_PER_MINUTE, window_seconds=60))],
)
def create_session(
    body: LoginCodeExchange,
    sessions=Depends(get_session_store),
    sql_store=Depends(get_deployment_store),
):
    redeemed = sessions.redeem_login_code(body.login_code)
    if redeemed is None:
        raise HTTPException(status_code=401, detail="Invalid or expired login code")
    token, record = redeemed
    try:
        from session_lifecycle import session_lifecycle
        from deployment_events import event_broker
        from deployment_routes import deployment_store

        session_lifecycle.register_new_session(
            record.owner_key,
            sid=record.id,
            session_store=sessions,
            deployment_store=deployment_store,
            sql_store=sql_store,
            event_broker=event_broker,
        )
    except Exception:
        pass
    return {
        "session_token": token,
        "token_type": "bearer",
        "session_id": record.id,
        "expires_at": record.expires_at,
        "github_login": record.github_login,
        "installation_id": record.installation_id,
    }


@app.post("/api/sessions/new")
def start_fresh_session(
    session: SessionRecord = Depends(get_current_session),
    sessions=Depends(get_session_store),
    sql_store=Depends(get_deployment_store),
):
    """Close previous active sessions for the user, cancel running jobs/streams, and return a fresh session token."""
    from core.security import create_access_token
    from session_lifecycle import session_lifecycle
    from deployment_events import event_broker
    from deployment_routes import deployment_store

    new_sid = str(uuid.uuid4())
    summary = session_lifecycle.register_new_session(
        session.owner_key,
        sid=new_sid,
        session_store=sessions,
        deployment_store=deployment_store,
        sql_store=sql_store,
        event_broker=event_broker,
    )
    if session.owner_key.startswith("user:") and "-" in session.owner_key:
        user_sub = session.owner_key.split(":", 1)[1]
        token = create_access_token(
            subject=user_sub,
            extra_claims={"role": session.role, "sid": new_sid},
        )
        return {**summary, "access_token": token, "token_type": "bearer"}
    code, rec = sessions.create(session.installation_id, session.github_user_id, session.github_login)
    redeemed = sessions.redeem_login_code(code)
    if redeemed:
        opaque, rec = redeemed
        session_lifecycle.register_new_session(
            rec.owner_key,
            sid=rec.id,
            session_store=sessions,
            deployment_store=deployment_store,
            sql_store=sql_store,
            event_broker=event_broker,
        )
        return {**summary, "session_id": rec.id, "access_token": opaque, "token_type": "bearer"}
    return summary


@app.get("/auth/me")
def whoami(session: SessionRecord = Depends(get_current_session)):
    return {
        "github_login": session.github_login,
        "installation_id": session.installation_id,
        "expires_at": session.expires_at,
        "verified_user": session.github_user_id is not None,
        "role": session.role,
        "owner_key": session.owner_key,
    }


@app.post("/auth/logout", status_code=204)
def logout(token: str = Depends(bearer_token), sessions=Depends(get_session_store)):
    existing = sessions.get(token)
    sessions.revoke(token)
    if existing is not None:
        try:
            from session_lifecycle import session_lifecycle
            session_lifecycle.close_sid(existing.id, existing.owner_key)
        except Exception:
            pass


@app.get("/github/repositories")
async def github_repositories(session: SessionRecord = Depends(get_current_session)):
    if not session.installation_id or session.installation_id <= 0:
        return {"repositories": [], "connected": False}
    try:
        repositories = await get_installation_repositories(session.installation_id)
    except Exception:
        logger.warning("Repository discovery unavailable for installation %s", session.installation_id)
        return {"repositories": [], "connected": False}
    return {"repositories": [format_repository(repo) for repo in repositories], "connected": True}


@app.get("/github/token")
async def github_token(session: SessionRecord = Depends(get_current_session)):
    if not session.installation_id or session.installation_id <= 0:
        return {"expires_at": None, "token_generated": False, "connected": False}
    try:
        token_data = await get_installation_token(session.installation_id)
    except Exception:
        logger.warning("GitHub token unavailable for installation %s", session.installation_id)
        return {"expires_at": None, "token_generated": False, "connected": False}
    return {"expires_at": token_data["expires_at"], "token_generated": True, "connected": True}


class AnalyzeRequest(BaseModel):
    repository_id: int


@app.post("/github/analyze", dependencies=[Depends(rate_limited("analyze", lambda: settings.RATE_LIMIT_DEPLOYMENTS_PER_HOUR))])
async def analyze_repository(
    request: AnalyzeRequest,
    session: SessionRecord = Depends(get_current_session),
    client: DockerTesterClient = Depends(get_docker_tester),
):
    try:
        repo = await get_installation_repository(session.installation_id, request.repository_id)
    except GitHubError:
        logger.exception("Analysis error")
        raise HTTPException(status_code=502, detail="Unable to reach GitHub")
    if not repo:
        raise HTTPException(status_code=404, detail="Repository not found in this installation")

    try:
        token = (await get_installation_token(session.installation_id))["token"]
        analyzer = SandboxedRepositoryAnalyzer(client, repo["full_name"], repo["clone_url"], token, repo.get("default_branch"))
        return await asyncio.to_thread(analyzer.analyze)
    except (DockerTesterError, GitHubError):
        logger.exception("Analysis error")
        raise HTTPException(status_code=500, detail="Failed to analyze repository")


# -- Server & Deployment Observability --------------------------------------

@app.get("/observability/server")
async def get_server_observability(
    history: bool = Query(default=True),
    limit: int = Query(default=60, ge=1, le=200),
    _admin: SessionRecord = Depends(require_admin),
    client: DockerTesterClient = Depends(get_docker_tester),
):
    """Proxy live and historical server + multi-component deployment telemetry (admin only)."""
    try:
        return await asyncio.to_thread(client.server_metrics, history, limit)
    except DockerTesterError as exc:
        logger.warning("Failed to proxy server metrics: %s", exc)
        raise HTTPException(status_code=502, detail="Server observability metrics unavailable")


@app.get("/observability/components/{name}/processes")
async def get_component_processes(
    name: str,
    _admin: SessionRecord = Depends(require_admin),
    client: DockerTesterClient = Depends(get_docker_tester),
):
    """Fetch live process info inside a specific deployment or platform container (admin only)."""
    try:
        return await asyncio.to_thread(client.component_processes, name)
    except DockerTesterError as exc:
        raise HTTPException(status_code=502, detail="Component processes unavailable")
