import asyncio
import hmac
import logging
import os
import secrets
import sys
import uuid
from pathlib import Path
from urllib.parse import urlencode, urlsplit

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request, Response
from fastapi import Path as PathParam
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
    get_repository_branches,
    get_user_installation_ids,
)
import repo_access
from rate_limit import rate_limited, rate_limited_ip
from sandbox_cloner import SandboxedRepositoryAnalyzer
from session_auth import (
    clear_session_cookies,
    extract_session_token,
    get_current_session,
    require_admin,
    set_session_cookies,
)
from stores import SessionRecord
from deployment_routes import router as deployment_router
from sandbox_routes import router as sandbox_router
try:
    from apps.backend.routers.abuse_routes import router as abuse_router
    from apps.backend.routers.account_routes import router as account_router
    from apps.backend.routers.admin_routes import router as admin_router
    from apps.backend.routers.auth_routes import router as auth_router
    from apps.backend.routers.project_routes import router as project_router
    from apps.backend.routers.repository_routes import router as repository_router
    from apps.backend.routers.user_routes import router as user_router
    from apps.backend.routers.webhook_routes import router as webhook_router, webhooks_root_router
except ImportError:
    from routers.abuse_routes import router as abuse_router
    from routers.account_routes import router as account_router
    from routers.admin_routes import router as admin_router
    from routers.auth_routes import router as auth_router
    from routers.project_routes import router as project_router
    from routers.repository_routes import router as repository_router
    from routers.user_routes import router as user_router
    from routers.webhook_routes import router as webhook_router, webhooks_root_router

from remediation_routes import router as remediation_router
from memory_routes import router as memory_router

configure_logging(settings.LOG_LEVEL)
logger = logging.getLogger("agentcloud.backend.main")

if settings.is_production:
    if not settings.JWT_SECRET_KEY or settings.JWT_SECRET_KEY == "agentcloud-default-jwt-secret-key-change-in-production":
        raise RuntimeError("FATAL: JWT_SECRET_KEY must be configured with a secure random secret in production.")
    if len(settings.JWT_SECRET_KEY) < 32:
        raise RuntimeError("FATAL: JWT_SECRET_KEY must be at least 32 characters long in production.")

STATE_COOKIE = "__Host-agentcloud_oauth_state" if settings.is_production else "agentcloud_oauth_state"
CSRF_COOKIE = "__Host-agentcloud_csrf" if settings.is_production else "agentcloud_csrf"

_CONTROL_PLANE_ORIGINS = {
    f"https://{settings.CONTROL_PLANE_HOST}",
    *settings.CORS_ALLOWED_ORIGINS,
}
if not settings.is_production:
    _CONTROL_PLANE_ORIGINS.update({
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:8000",
        "http://127.0.0.1:8000",
        "http://localhost:8501",
        "http://127.0.0.1:8501",
    })

app = FastAPI(
    title="AgentCloud Backend",
    docs_url=None if settings.is_production else "/docs",
    redoc_url=None if settings.is_production else "/redoc",
    openapi_url=None if settings.is_production else "/openapi.json",
)

if settings.is_production:
    from starlette.middleware.trustedhost import TrustedHostMiddleware
    _allowed_hosts = [
        settings.CONTROL_PLANE_HOST,
        "backend",
        "localhost",
        "127.0.0.1",
    ]
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=_allowed_hosts)

app.add_middleware(
    CORSMiddleware,
    allow_origins=sorted(_CONTROL_PLANE_ORIGINS),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=[
        "Authorization",
        "Content-Type",
        "X-CSRF-Token",
        "X-Requested-With",
        "X-Request-ID",
        "X-AgentCloud-Impersonate-ReadOnly",
    ],
    expose_headers=["X-Request-ID"],
)


def _is_app_host(hostname: str) -> bool:
    h = (hostname or "").split(":")[0].strip().lower().rstrip(".")
    if not h or h == settings.CONTROL_PLANE_HOST.lower():
        return False
    return h.endswith(f".{settings.APPS_DOMAIN.lower()}")


@app.middleware("http")
async def control_plane_origin_and_csrf_guard(request: Request, call_next):
    """Reject oversized bodies, state-changing requests from app origins, and enforce CSRF on cookie-auth requests."""
    max_body = int(os.getenv("MAX_REQUEST_BODY_BYTES", str(2 * 1024 * 1024)))
    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > max_body:
                return JSONResponse(status_code=413, content={"detail": "Request payload too large"})
        except ValueError:
            return JSONResponse(status_code=400, content={"detail": "Invalid Content-Length header"})

    if (
        request.headers.get("x-agentcloud-impersonate-readonly") == "1"
        and request.method.upper() not in {"GET", "HEAD", "OPTIONS"}
        and request.url.path not in {"/api/admin/impersonate/stop", "/api/auth/logout"}
    ):
        return JSONResponse(
            status_code=403,
            content={"detail": "Mutations are blocked during read-only support view"},
        )

    _csrf_exempt_auth_paths = {
        "/api/auth/login",
        "/api/auth/register",
        "/api/auth/forgot-password",
        "/api/auth/reset-password",
        "/auth/session",
    }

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
            ref_parts = urlsplit(referer)
            ref_host = ref_parts.hostname or ""
            if _is_app_host(ref_host):
                return JSONResponse(status_code=403, content={"detail": "Requests from deployed app origins are forbidden"})
            if not origin:
                ref_origin = f"{ref_parts.scheme}://{ref_parts.netloc}".rstrip("/")
                if ref_origin and ref_origin not in _CONTROL_PLANE_ORIGINS:
                    return JSONResponse(status_code=403, content={"detail": "Forbidden referer for control-plane endpoint"})

        has_bearer = request.headers.get("authorization", "").lower().startswith("bearer ")
        has_session_cookie = bool(
            request.cookies.get("__Host-agentcloud_session_token")
            or request.cookies.get("agentcloud_session_token")
        )
        if has_session_cookie and not has_bearer and request.url.path not in _csrf_exempt_auth_paths:
            cookie_csrf = request.cookies.get(CSRF_COOKIE) or ""
            header_csrf = request.headers.get("x-csrf-token") or ""
            if not cookie_csrf or not header_csrf or not _hmac.compare_digest(cookie_csrf, header_csrf):
                return JSONResponse(status_code=403, content={"detail": "Missing or invalid CSRF token"})

    return await call_next(request)


@app.middleware("http")
async def request_id_and_metrics_middleware(request: Request, call_next):
    """Outermost middleware: propagate X-Request-ID and record Prometheus HTTP metrics."""
    import hmac as _hmac
    import re as _re
    import time as _time
    from observability_metrics import (
        dec_in_flight,
        inc_in_flight,
        record_http_request,
        reset_request_id,
        set_request_id,
    )

    incoming = (request.headers.get("x-request-id") or "").strip()
    req_id = incoming if _re.fullmatch(r"[A-Za-z0-9._-]{1,64}", incoming) else uuid.uuid4().hex[:16]
    request.state.request_id = req_id
    token = set_request_id(req_id)
    start = _time.perf_counter()
    inc_in_flight()
    status_code = 500
    try:
        response = await call_next(request)
        status_code = response.status_code
        response.headers["X-Request-ID"] = req_id
        return response
    finally:
        dec_in_flight()
        duration = _time.perf_counter() - start
        route = request.scope.get("route")
        path_template = getattr(route, "path", None) or "unmatched"
        record_http_request(request.method, path_template, status_code, duration)
        reset_request_id(token)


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
        secure=settings.is_production,
    )
    return resp
app.include_router(deployment_router)
app.include_router(sandbox_router)
app.include_router(auth_router)
app.include_router(admin_router)
app.include_router(user_router)
app.include_router(account_router)
app.include_router(abuse_router)
app.include_router(project_router)
app.include_router(repository_router)
app.include_router(remediation_router)
app.include_router(memory_router)
app.include_router(webhook_router)
app.include_router(webhooks_root_router)


@app.on_event("startup")
async def _validate_startup_config():
    settings.validate_production_secrets()
    # Fail closed if guardrails package is missing from the runtime image
    try:
        from guardrails.policy_engine import default_policy_engine  # noqa: F401
        from guardrails.secret_redactor import scrub_secrets  # noqa: F401
    except ImportError as exc:
        if settings.is_production:
            raise RuntimeError("guardrails package is required in production") from exc
        logger.warning("guardrails package not importable in non-production mode: %s", exc)
    import asyncio
    from routing_diagnostics import periodic_self_check_loop

    # Make memory failures visible in the log at boot (and create the workspace bank if missing).
    from hindsight_memory import default_memory_service
    from env_validation import is_test_mode as _is_test_mode

    if not _is_test_mode():
        await asyncio.get_running_loop().run_in_executor(None, default_memory_service.startup_check)
    logger.info("Public app URLs: %s (APPS_SCHEME=%s APPS_DOMAIN=%s)", settings.get_app_url("example"), settings.APPS_SCHEME, settings.APPS_DOMAIN)

    asyncio.create_task(periodic_self_check_loop(300))

    from env_validation import is_test_mode

    if not settings.USE_CELERY and not is_test_mode():
        try:
            from services.runtime_reconciler import (
                periodic_runtime_reconcile_loop,
                recover_interrupted_in_flight_deployments_async,
            )
            from services.alerting import periodic_alert_loop
        except ImportError:
            from apps.backend.services.alerting import periodic_alert_loop
            from apps.backend.services.runtime_reconciler import (
                periodic_runtime_reconcile_loop,
                recover_interrupted_in_flight_deployments_async,
            )

        asyncio.create_task(recover_interrupted_in_flight_deployments_async())
        asyncio.create_task(periodic_runtime_reconcile_loop(60))
        asyncio.create_task(periodic_alert_loop())


@app.exception_handler(Exception)
async def unhandled_error(request: Request, exc: Exception):
    """Generic message to clients; details only in server logs with secret redaction."""
    from observability_metrics import get_request_id

    request_id = getattr(request.state, "request_id", None) or get_request_id() or uuid.uuid4().hex[:12]
    try:
        from guardrails.secret_redactor import scrub_secrets
        redacted_exc = scrub_secrets(str(exc))
    except Exception:
        redacted_exc = f"<{type(exc).__name__}: secret redactor unavailable>"
    logger.error("unhandled error: %s", redacted_exc, extra={"request_id": request_id, "path": request.url.path})
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal server error", "request_id": request_id},
        headers={"X-Request-ID": request_id},
    )


# ---------------------------------------------------------------------------
# Health
# ---------------------------------------------------------------------------

@app.get("/")
def root():
    return {"service": "AgentCloud Backend", "status": "running"}


@app.get("/healthz")
def healthz():
    return {"status": "ok"}


@app.get("/metrics")
def prometheus_metrics(request: Request):
    """Prometheus text exposition endpoint (protected in production via METRICS_TOKEN or admin session)."""
    import hmac as _hmac
    from fastapi.responses import PlainTextResponse
    from observability_metrics import render_prometheus_metrics
    from session_auth import COOKIE_NAME, LEGACY_COOKIE_NAME, _resolve_session_from_token

    expected_token = (getattr(settings, "METRICS_TOKEN", "") or "").strip()
    auth_header = (request.headers.get("authorization") or "").strip()
    bearer = auth_header[7:].strip() if auth_header.lower().startswith("bearer ") else ""
    header_token = (request.headers.get("x-metrics-token") or "").strip()
    provided_token = bearer or header_token

    authorized = False
    if expected_token and provided_token and _hmac.compare_digest(expected_token, provided_token):
        authorized = True
    elif not settings.is_production and not expected_token:
        authorized = True
    else:
        cookie_tok = (
            bearer
            or request.cookies.get(COOKIE_NAME)
            or request.cookies.get(LEGACY_COOKIE_NAME)
            or ""
        ).strip()
        if cookie_tok:
            sess = _resolve_session_from_token(cookie_tok, get_session_store())
            if sess and (getattr(sess, "role", "") or "").lower() == "admin":
                authorized = True

    if not authorized:
        return JSONResponse(status_code=401, content={"detail": "Metrics access unauthorized"})

    body = render_prometheus_metrics(get_deployment_store())
    return PlainTextResponse(body, media_type="text/plain; version=0.0.4; charset=utf-8")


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

GITHUB_SETUP_RETURN_PATH = "/projects/new"


def _github_setup_return_url() -> str:
    """Where the GitHub App flow returns: the deploy page, which reads ``login_code`` / ``reason``.

    ``FRONTEND_URL`` is documented as the site origin, so a bare origin gets ``/projects/new``;
    an explicit path (older configs) is kept as is.
    """
    frontend_url = (os.getenv("FRONTEND_URL") or settings.FRONTEND_URL or "http://localhost:3000").strip()
    parts = urlsplit(frontend_url)
    if parts.scheme and parts.netloc and parts.path in ("", "/") and not parts.query:
        return f"{parts.scheme}://{parts.netloc}{GITHUB_SETUP_RETURN_PATH}"
    return frontend_url


def _frontend_redirect(**params: str) -> RedirectResponse:
    frontend_url = _github_setup_return_url()
    separator = "&" if "?" in frontend_url else "?"
    response = RedirectResponse(url=f"{frontend_url}{separator}{urlencode(params)}", status_code=302)
    response.delete_cookie(STATE_COOKIE)
    return response


def _with_state_cookie(url: str, state: str) -> RedirectResponse:
    response = RedirectResponse(url=url, status_code=302)
    response.set_cookie(
        STATE_COOKIE, state, max_age=600, httponly=True, samesite="lax", path="/", secure=settings.is_production
    )
    return response


def _bound_user_id_from_request(request: Request) -> str | None:
    """If the caller is already signed into a local User session, return their user UUID string."""
    try:
        from session_auth import COOKIE_NAME, LEGACY_COOKIE_NAME, _resolve_session_from_token

        auth = request.headers.get("authorization", "")
        token = auth[7:].strip() if auth.lower().startswith("bearer ") else ""
        if not token:
            token = (request.cookies.get(COOKIE_NAME) or request.cookies.get(LEGACY_COOKIE_NAME) or "").strip()
        if not token:
            return None
        sess = _resolve_session_from_token(token, get_session_store())
        if sess and getattr(sess, "owner_key", "").startswith("user:"):
            return sess.owner_key.split(":", 1)[1]
    except Exception:
        pass
    return None


@app.get("/github/install")
def github_install(request: Request, reclaim: bool = False):
    """Start the install flow with a signed, single-use CSRF state persisted in Postgres."""
    install_url = (settings.GITHUB_APP_INSTALL_URL or "").strip()
    if not install_url or "your-app-slug" in install_url:
        return _frontend_redirect(github_connected="false", reason="github_app_not_configured")
    from github_linking import create_oauth_state

    state = create_oauth_state(
        get_database(),
        user_id=_bound_user_id_from_request(request),
        reclaim=bool(reclaim),
    )
    return _with_state_cookie(f"{install_url}?{urlencode({'state': state})}", state)


@app.get("/github/login")
def github_login(request: Request, reclaim: bool = False):
    """For users whose account already has the app installed: plain OAuth sign-in."""
    if not settings.oauth_enabled:
        raise HTTPException(status_code=503, detail="GitHub OAuth is not configured")
    from github_linking import create_oauth_state

    state = create_oauth_state(
        get_database(),
        user_id=_bound_user_id_from_request(request),
        reclaim=bool(reclaim),
    )
    query = urlencode({
        "client_id": settings.GITHUB_CLIENT_ID,
        "state": state,
    })
    return _with_state_cookie(f"{settings.GITHUB_WEB_URL}/login/oauth/authorize?{query}", state)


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

    Requires OAuth user authorization (``code`` -> ``GET /user/installations``) and a valid
    single-use ``state`` nonce; never trusts query-string ``installation_id``.
    """
    from github_auth import get_authenticated_user_installations, get_verified_primary_email
    from github_linking import (
        consume_oauth_state,
        create_oauth_state,
        is_reclaim_state,
        resolve_or_link_github_user,
        upsert_github_connections,
    )

    try:
        if not settings.oauth_enabled:
            logger.error("github setup refused: OAuth must be configured")
            return _frontend_redirect(github_connected="false", reason="oauth_not_configured")

        state_ok, bound_user_id = consume_oauth_state(get_database(), state, request.cookies.get(STATE_COOKIE))
        if not state_ok:
            logger.warning("github setup rejected: bad or replayed state")
            return _frontend_redirect(github_connected="false", reason="state_mismatch")
        reclaim_requested = is_reclaim_state(state)

        if not code:
            if request.cookies.get("agentcloud_oauth_retry") == "1":
                resp = _frontend_redirect(github_connected="false", reason="missing_code")
                resp.delete_cookie("agentcloud_oauth_retry", path="/")
                return resp
            fresh_state = create_oauth_state(
                get_database(),
                user_id=bound_user_id or _bound_user_id_from_request(request),
                reclaim=reclaim_requested,
            )
            query = urlencode({
                "client_id": settings.GITHUB_CLIENT_ID,
                "state": fresh_state,
            })
            resp = _with_state_cookie(f"{settings.GITHUB_WEB_URL}/login/oauth/authorize?{query}", fresh_state)
            resp.set_cookie(
                "agentcloud_oauth_retry",
                "1",
                max_age=300,
                httponly=True,
                samesite="lax",
                path="/",
                secure=settings.is_production,
            )
            return resp

        user_token = await exchange_oauth_code(code)
        gh_user = await get_authenticated_user(user_token)
        gh_user_id = int(gh_user["id"])
        gh_login = str(gh_user.get("login") or f"gh-{gh_user_id}")
        gh_verified_email = await get_verified_primary_email(user_token)

        installations = await get_authenticated_user_installations(user_token)
        accessible_ids = {int(i["id"]) for i in installations}

        if installation_id is None:
            if not accessible_ids:
                return _frontend_redirect(github_connected="false", reason="app_not_installed")
            installation_id = min(accessible_ids)
        elif installation_id not in accessible_ids:
            logger.warning("github setup rejected: installation not accessible", extra={"github_user_id": gh_user_id})
            return _frontend_redirect(github_connected="false", reason="installation_not_accessible")

        if not bound_user_id:
            bound_user_id = _bound_user_id_from_request(request)

        linked_user, needs_password_link = resolve_or_link_github_user(
            get_database(),
            github_user_id=gh_user_id,
            github_login=gh_login,
            github_verified_email=gh_verified_email,
            bound_user_id=bound_user_id,
            allow_reclaim=reclaim_requested,
        )
        if needs_password_link or linked_user is None:
            return _frontend_redirect(github_connected="false", reason="link_confirmation_required")

        upsert_github_connections(
            get_database(),
            user_id=linked_user.id,
            github_user_id=gh_user_id,
            installations=installations,
            user_token=user_token,
        )

        await get_installation_token(installation_id)
        login_code, _ = sessions.create(
            installation_id,
            gh_user_id,
            gh_login,
            owner_key_override=f"user:{linked_user.id}",
        )

        # The URL carries a single-use, 2-minute login code, never the session token itself.
        resp = _frontend_redirect(github_connected="true", login_code=login_code)
        resp.delete_cookie("agentcloud_oauth_retry", path="/")
        return resp
    except ValueError as exc:
        logger.warning("GitHub link rejected: %s", exc)
        return _frontend_redirect(github_connected="false", reason="github_already_linked")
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
    response: Response,
    sessions=Depends(get_session_store),
):
    redeemed = sessions.redeem_login_code(body.login_code)
    if redeemed is None:
        raise HTTPException(status_code=401, detail="Invalid or expired login code")
    token, record = redeemed
    try:
        from session_lifecycle import session_lifecycle

        session_lifecycle.register_new_session(
            record.owner_key,
            sid=record.id,
            session_store=sessions,
        )
    except Exception:
        pass
    set_session_cookies(response, token)
    return {
        "session_token": token,
        "access_token": token,
        "token_type": "bearer",
        "session_id": record.id,
        "expires_at": record.expires_at,
        "github_login": record.github_login,
        "installation_id": record.installation_id,
    }


@app.post("/api/sessions/new")
def start_fresh_session(
    response: Response,
    session: SessionRecord = Depends(get_current_session),
    sessions=Depends(get_session_store),
):
    """Close the user's previous sessions and issue a rotated session cookie. Deployments are unaffected."""
    from session_lifecycle import session_lifecycle

    if hasattr(sessions, "revoke_all_for_owner"):
        sessions.revoke_all_for_owner(session.owner_key)

    fresh_token, rec = sessions.create_direct(
        owner_key=session.owner_key,
        role=session.role,
        installation_id=session.installation_id,
        github_user_id=session.github_user_id,
        github_login=session.github_login,
    )
    summary = session_lifecycle.register_new_session(
        session.owner_key,
        sid=rec.id,
        session_store=sessions,
    )
    set_session_cookies(response, fresh_token)
    return {**summary, "session_id": rec.id, "access_token": fresh_token, "token_type": "bearer"}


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
def logout(
    request: Request,
    response: Response,
    authorization: str = Header(default=""),
    sessions=Depends(get_session_store),
):
    token = extract_session_token(request, authorization)
    if not token:
        raise HTTPException(
            status_code=401,
            detail="Missing session token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    existing = sessions.get(token)
    sessions.revoke(token)
    try:
        from session_lifecycle import session_lifecycle
        if existing is not None:
            session_lifecycle.close_sid(existing.id, existing.owner_key)
        else:
            from core.security import decode_access_token
            payload = decode_access_token(token)
            if payload and payload.get("sub") and not payload.get("purpose"):
                owner_key = f"user:{payload['sub']}"
                sid = payload.get("sid")
                if sid:
                    session_lifecycle.close_sid(str(sid), owner_key)
                else:
                    session_lifecycle.revoke_all_for_owner(owner_key)
    except Exception:
        pass
    clear_session_cookies(response)


@app.get("/github/repositories")
async def github_repositories(session: SessionRecord = Depends(get_current_session)):
    if not session.installation_id or session.installation_id <= 0:
        return {"repositories": [], "connected": False}
    try:
        repositories = await get_installation_repositories(session.installation_id)
        repositories = await repo_access.filter_readable(session, session.installation_id, repositories, get_database())
    except Exception:
        logger.warning("Repository discovery unavailable for installation %s", session.installation_id)
        return {"repositories": [], "connected": False}
    return {"repositories": [format_repository(repo) for repo in repositories], "connected": True}


@app.get("/github/repositories/{repository_id}/branches")
async def github_repository_branches(
    repository_id: int = PathParam(..., gt=0),
    session: SessionRecord = Depends(get_current_session),
):
    """Branches of one repository from the session's installation, default branch first.

    Only repositories this person may read on GitHub are answered (404 otherwise).
    """
    if not session.installation_id or session.installation_id <= 0:
        return {"branches": [], "default_branch": None, "truncated": False, "connected": False}
    try:
        repo = await get_installation_repository(session.installation_id, repository_id)
        if not repo or not await repo_access.can_read(session, session.installation_id, repo, get_database()):
            raise HTTPException(status_code=404, detail="This repository isn't available through your GitHub connection")
        names, truncated = await get_repository_branches(session.installation_id, repo["full_name"])
    except HTTPException:
        raise
    except GitHubError:
        logger.warning("Branch listing unavailable for installation %s", session.installation_id)
        raise HTTPException(status_code=502, detail="Couldn't load branches from GitHub. Please try again.")
    default = repo.get("default_branch")
    branches = ([default] if default else []) + [n for n in names if n != default]
    return {"branches": branches, "default_branch": default, "truncated": truncated, "connected": True}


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
        if repo and not await repo_access.can_read(session, session.installation_id, repo, get_database()):
            repo = None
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
