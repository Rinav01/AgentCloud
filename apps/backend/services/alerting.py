"""Alert dispatcher, warning evaluator, metric retention, and LLM telemetry logging."""

from __future__ import annotations

import asyncio
import ipaddress
import json
import logging
import smtplib
import socket
import ssl
import time
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from typing import Any
from urllib.parse import urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener

from sqlalchemy import delete

from config import settings
from dependencies import get_database

try:
    from apps.backend.models.observability import AlertEvent, LlmUsageLog, MetricSample
except ImportError:
    from models.observability import AlertEvent, LlmUsageLog, MetricSample

logger = logging.getLogger("agentcloud.backend.alerting")

# Sweeps run every minute; without a longer cooldown one unhealthy app would send an email a minute.
_ALERT_COOLDOWN_SECONDS = 1800.0
_SWEEP_INTERVAL_SECONDS = 60
_RETENTION = timedelta(days=7)
_last_alert_at: dict[tuple[str, str], float] = {}


class _NoRedirectHandler(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def validate_webhook_url(webhook_url: str) -> str:
    """Reject non-HTTP(S) schemes and private/loopback/link-local SSRF targets."""
    cleaned = (webhook_url or "").strip()
    parsed = urlparse(cleaned)
    allowed_schemes = ("https",) if settings.is_production else ("https", "http")
    if parsed.scheme not in allowed_schemes or not parsed.hostname:
        raise ValueError("Webhook URL must use an allowed HTTP(S) scheme with a valid host")
    host = parsed.hostname.lower()
    if host in {"localhost", "metadata.google.internal"} or host.endswith(".local"):
        raise ValueError("Webhook URL host is not permitted")
    try:
        infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80), type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise ValueError(f"Webhook host could not be resolved: {exc}") from exc
    for _, _, _, _, sockaddr in infos:
        ip = ipaddress.ip_address(sockaddr[0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved or ip.is_unspecified:
            raise ValueError(f"Webhook URL resolves to forbidden non-public IP: {ip}")
    return cleaned


def send_webhook_alert(webhook_url: str, title: str, message: str, details: dict[str, Any] | None = None) -> bool:
    """Deliver JSON alert payload to Slack/Discord/generic webhook."""
    if not webhook_url:
        return False
    try:
        safe_url = validate_webhook_url(webhook_url)
    except ValueError as exc:
        logger.warning("Blocked unsafe alert webhook URL: %s", exc)
        return False
    text = f"[AgentCloud Alert] {title}: {message}"
    payload = {
        "text": text,
        "title": title,
        "message": message,
        "details": details or {},
    }
    host = (urlparse(safe_url).hostname or "").lower()
    if host in {"discord.com", "discordapp.com"} or host.endswith(".discord.com"):
        payload = {"content": text[:1900], "allowed_mentions": {"parse": []}}
    req = Request(
        safe_url,
        data=json.dumps(payload).encode("utf-8"),
        # Discord refuses Python's default User-Agent.
        headers={"Content-Type": "application/json", "User-Agent": "AgentCloud-Alerts/1.0"},
        method="POST",
    )
    try:
        opener = build_opener(_NoRedirectHandler)
        with opener.open(req, timeout=5.0) as resp:
            return 200 <= resp.status < 400
    except Exception as exc:
        logger.warning("Alert webhook delivery failed: %s", exc)
        return False


def send_email_alert(to_email: str, subject: str, body: str) -> bool:
    """Deliver SMTP email alert when SMTP_HOST is configured."""
    smtp_host = getattr(settings, "SMTP_HOST", "") or ""
    if not smtp_host or not to_email:
        return False
    msg = EmailMessage()
    msg["Subject"] = f"[AgentCloud] {subject}"
    msg["From"] = getattr(settings, "SMTP_FROM", "alerts@agentcloud.local")
    msg["To"] = to_email
    msg.set_content(body)
    try:
        smtp_port = int(getattr(settings, "SMTP_PORT", 587) or 587)
        smtp_user = (getattr(settings, "SMTP_USERNAME", "") or "").strip()
        smtp_pass = getattr(settings, "SMTP_PASSWORD", "") or ""
        use_tls = bool(getattr(settings, "SMTP_USE_TLS", True))
        with smtplib.SMTP(smtp_host, smtp_port, timeout=5.0) as server:
            server.ehlo()
            if use_tls:
                server.starttls(context=ssl.create_default_context())
                server.ehlo()
            if smtp_user and smtp_pass:
                server.login(smtp_user, smtp_pass)
            server.send_message(msg)
        return True
    except Exception as exc:
        logger.warning("Email alert delivery failed: %s", exc)
        return False


def record_and_dispatch_alert(
    target_id: str,
    resource: str,
    message: str,
    *,
    current_value: float = 0.0,
    limit_value: float = 0.0,
    severity: str = "warning",
    database=None,
) -> AlertEvent | None:
    """Persist an AlertEvent and notify configured channels with cooldown deduplication."""
    now = time.monotonic()
    key = (target_id, resource)
    last = _last_alert_at.get(key)
    # monotonic() is relative to boot, so a missing entry must mean "never alerted" rather than 0.0
    if last is not None and (now - last) < _ALERT_COOLDOWN_SECONDS:
        return None
    _last_alert_at[key] = now

    ev = AlertEvent(
        target_id=target_id,
        resource=resource,
        severity=severity,
        message=message,
        current_value=current_value,
        limit_value=limit_value,
    )
    try:
        db = database or get_database()
        with db.session() as s:
            s.add(ev)
            s.commit()
            s.refresh(ev)
    except Exception as exc:
        logger.debug("Skipping alert DB persistence: %s", exc)

    webhook_url = getattr(settings, "ALERT_WEBHOOK_URL", "") or ""
    if webhook_url:
        send_webhook_alert(
            webhook_url,
            f"{severity.upper()} on {target_id} ({resource})",
            message,
            {"current": current_value, "limit": limit_value},
        )
    alert_email = getattr(settings, "ALERT_EMAIL_TO", "") or ""
    if alert_email:
        send_email_alert(alert_email, f"{severity.upper()}: {target_id} {resource}", message)

    try:
        from observability_metrics import record_alert_dispatched

        record_alert_dispatched(severity, resource)
    except Exception:
        pass

    return ev


def evaluate_and_record_sample(
    target_id: str,
    cpu_percent: float,
    memory_mb: float,
    pids: int,
    probe_latency_ms: float | None = None,
    probe_ok: bool = True,
    *,
    cpu_limit_pct: float = 85.0,
    memory_limit_mb: float = 512.0,
    database=None,
) -> list[AlertEvent]:
    """Persist a metric sample and emit alerts if thresholds are breached."""
    sample = MetricSample(
        target_id=target_id,
        cpu_percent=cpu_percent,
        memory_mb=memory_mb,
        pids=pids,
        probe_latency_ms=probe_latency_ms,
        probe_ok=probe_ok,
    )
    try:
        db = database or get_database()
        with db.session() as s:
            s.add(sample)
            s.commit()
    except Exception as exc:
        logger.debug("Skipping metric sample persistence: %s", exc)

    emitted: list[AlertEvent] = []
    if cpu_percent >= cpu_limit_pct:
        ev = record_and_dispatch_alert(
            target_id,
            "cpu",
            f"CPU saturation at {cpu_percent:.1f}% (>= {cpu_limit_pct:.0f}%)",
            current_value=cpu_percent,
            limit_value=cpu_limit_pct,
            database=database,
        )
        if ev:
            emitted.append(ev)

    mem_pct = (memory_mb / max(1.0, memory_limit_mb)) * 100.0
    if mem_pct >= 85.0:
        ev = record_and_dispatch_alert(
            target_id,
            "memory",
            f"Memory at {memory_mb:.1f} MB ({mem_pct:.1f}% >= 85%)",
            current_value=mem_pct,
            limit_value=85.0,
            database=database,
        )
        if ev:
            emitted.append(ev)

    if not probe_ok:
        ev = record_and_dispatch_alert(
            target_id,
            "health_probe",
            "HTTP health probe failed for live container",
            current_value=0.0,
            limit_value=200.0,
            severity="critical",
            database=database,
        )
        if ev:
            emitted.append(ev)

    return emitted


def record_llm_usage(
    deployment_id: str,
    model: str,
    prompt_tokens: int,
    completion_tokens: int,
    estimated_cost_usd: float,
    *,
    database=None,
) -> None:
    try:
        db = database or get_database()
        with db.session() as s:
            s.add(
                LlmUsageLog(
                    deployment_id=deployment_id,
                    model=model,
                    prompt_tokens=prompt_tokens,
                    completion_tokens=completion_tokens,
                    estimated_cost_usd=estimated_cost_usd,
                )
            )
            s.commit()
    except Exception as exc:
        logger.debug("Skipping LLM usage persistence: %s", exc)


def run_scheduled_alert_sweep(
    *,
    deployment_store=None,
    docker_tester=None,
    database=None,
) -> dict[str, Any]:
    """Evaluate runtime metrics for all active RUNNING/LIVE deployments on a schedule."""
    from dependencies import get_deployment_store, get_docker_tester
    from deployment import DeploymentState

    store = deployment_store or get_deployment_store()
    client = docker_tester or get_docker_tester()
    report = {"checked": 0, "alerts_emitted": 0, "errors": 0}

    active = store.list_by_state({DeploymentState.RUNNING, DeploymentState.LIVE})
    try:
        asleep = {a.get("deployment_id") for a in client.list_apps() if a.get("status") == "sleeping"}
    except Exception as exc:
        logger.warning("Could not list apps for the alert sweep: %s", exc)
        asleep = set()
    for dep in active:
        # A sleeping app is stopped on purpose: nothing to measure or warn about.
        if dep.id in asleep:
            continue
        report["checked"] += 1
        repo_name = None
        if getattr(dep, "repository", None):
            repo_name = dep.repository.get("full_name") or dep.repository.get("name")
        try:
            hist = client.app_metrics_history(dep.id, repo_name=repo_name)
            if not hist:
                continue
            latest = hist[-1]
            emitted = evaluate_and_record_sample(
                dep.id,
                float(latest.get("cpu") or 0.0),
                float(latest.get("mem_mb") or 0.0),
                int(latest.get("pids") or 0),
                probe_latency_ms=latest.get("probe_latency_ms"),
                probe_ok=bool(latest.get("probe_ok", True)),
                memory_limit_mb=float(latest.get("mem_limit_mb") or 512.0),
                database=database,
            )
            report["alerts_emitted"] += len(emitted)
        except Exception as exc:
            report["errors"] += 1
            logger.warning("Scheduled alert sweep failed for '%s': %s", dep.id, exc)

    _purge_old_records(database)
    return report


def _purge_old_records(database=None) -> None:
    """Drop usage samples and alerts past the retention period that the legal page promises."""
    cutoff = datetime.now(timezone.utc) - _RETENTION
    try:
        with (database or get_database()).session() as s:
            s.execute(delete(MetricSample).where(MetricSample.recorded_at < cutoff))
            s.execute(delete(AlertEvent).where(AlertEvent.created_at < cutoff))
            s.commit()
    except Exception as exc:
        logger.warning("Metric and alert cleanup failed: %s", exc)


def delete_app_records(deployment_id: str, database=None) -> None:
    """Remove the usage, alert and AI usage records of one deleted app."""
    with (database or get_database()).session() as s:
        s.execute(delete(MetricSample).where(MetricSample.target_id == deployment_id))
        s.execute(delete(AlertEvent).where(AlertEvent.target_id == deployment_id))
        s.execute(delete(LlmUsageLog).where(LlmUsageLog.deployment_id == deployment_id))
        s.commit()


async def periodic_alert_loop(interval_seconds: int = _SWEEP_INTERVAL_SECONDS) -> None:
    """Run the alert sweep inside the backend when there is no Celery beat to schedule it."""
    while True:
        await asyncio.sleep(interval_seconds)
        try:
            await asyncio.to_thread(run_scheduled_alert_sweep)
        except Exception as exc:
            logger.warning("Alert sweep failed: %s", exc)

