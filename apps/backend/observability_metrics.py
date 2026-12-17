"""Request-ID context propagation and in-process Prometheus exposition metrics."""

from __future__ import annotations

from contextvars import ContextVar, Token
from threading import Lock
from typing import Any

request_id_var: ContextVar[str] = ContextVar("agentcloud_request_id", default="")

_METRICS_LOCK = Lock()
_HTTP_REQUESTS_TOTAL: dict[tuple[str, str, str], int] = {}
_HTTP_DURATION_SUM: dict[tuple[str, str], float] = {}
_HTTP_DURATION_COUNT: dict[tuple[str, str], int] = {}
_HTTP_IN_FLIGHT = 0
_ALERTS_DISPATCHED_TOTAL: dict[tuple[str, str], int] = {}


def get_request_id() -> str:
    return request_id_var.get()


def set_request_id(value: str) -> Token[str]:
    return request_id_var.set(value)


def reset_request_id(token: Token[str]) -> None:
    request_id_var.reset(token)


def inc_in_flight() -> None:
    global _HTTP_IN_FLIGHT
    with _METRICS_LOCK:
        _HTTP_IN_FLIGHT += 1


def dec_in_flight() -> None:
    global _HTTP_IN_FLIGHT
    with _METRICS_LOCK:
        _HTTP_IN_FLIGHT = max(0, _HTTP_IN_FLIGHT - 1)


def record_http_request(
    method: str,
    path_template: str,
    status_code: int,
    duration_seconds: float,
) -> None:
    m = (method or "GET").upper()
    p = path_template or "unmatched"
    s = str(int(status_code))
    dur = max(0.0, float(duration_seconds))
    with _METRICS_LOCK:
        req_key = (m, p, s)
        _HTTP_REQUESTS_TOTAL[req_key] = _HTTP_REQUESTS_TOTAL.get(req_key, 0) + 1
        lat_key = (m, p)
        _HTTP_DURATION_SUM[lat_key] = _HTTP_DURATION_SUM.get(lat_key, 0.0) + dur
        _HTTP_DURATION_COUNT[lat_key] = _HTTP_DURATION_COUNT.get(lat_key, 0) + 1


def record_alert_dispatched(severity: str, resource: str) -> None:
    sev = (severity or "warning").lower()
    res = (resource or "unknown").lower()
    with _METRICS_LOCK:
        key = (sev, res)
        _ALERTS_DISPATCHED_TOTAL[key] = _ALERTS_DISPATCHED_TOTAL.get(key, 0) + 1


def _esc_label(value: str) -> str:
    return value.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n")


def render_prometheus_metrics(deployment_store: Any = None) -> str:
    lines: list[str] = []

    with _METRICS_LOCK:
        req_items = sorted(_HTTP_REQUESTS_TOTAL.items())
        dur_sum_items = dict(_HTTP_DURATION_SUM)
        dur_cnt_items = sorted(_HTTP_DURATION_COUNT.items())
        in_flight = _HTTP_IN_FLIGHT
        alert_items = sorted(_ALERTS_DISPATCHED_TOTAL.items())

    lines.append("# HELP agentcloud_http_requests_total Total HTTP requests handled by the control plane.")
    lines.append("# TYPE agentcloud_http_requests_total counter")
    for (method, path, status), count in req_items:
        lines.append(
            f'agentcloud_http_requests_total{{method="{_esc_label(method)}",path="{_esc_label(path)}",status="{_esc_label(status)}"}} {count}'
        )

    lines.append("# HELP agentcloud_http_request_duration_seconds_sum Total HTTP request latency in seconds.")
    lines.append("# TYPE agentcloud_http_request_duration_seconds_sum counter")
    for (method, path), count in dur_cnt_items:
        total_sec = dur_sum_items.get((method, path), 0.0)
        lines.append(
            f'agentcloud_http_request_duration_seconds_sum{{method="{_esc_label(method)}",path="{_esc_label(path)}"}} {total_sec:.6f}'
        )

    lines.append("# HELP agentcloud_http_request_duration_seconds_count Total timed HTTP requests.")
    lines.append("# TYPE agentcloud_http_request_duration_seconds_count counter")
    for (method, path), count in dur_cnt_items:
        lines.append(
            f'agentcloud_http_request_duration_seconds_count{{method="{_esc_label(method)}",path="{_esc_label(path)}"}} {count}'
        )

    lines.append("# HELP agentcloud_http_requests_in_flight Current in-flight HTTP requests.")
    lines.append("# TYPE agentcloud_http_requests_in_flight gauge")
    lines.append(f"agentcloud_http_requests_in_flight {in_flight}")

    lines.append("# HELP agentcloud_alerts_dispatched_total Total runtime alerts dispatched.")
    lines.append("# TYPE agentcloud_alerts_dispatched_total counter")
    for (sev, res), count in alert_items:
        lines.append(
            f'agentcloud_alerts_dispatched_total{{severity="{_esc_label(sev)}",resource="{_esc_label(res)}"}} {count}'
        )

    lines.append("# HELP agentcloud_deployments_by_state Current count of deployments grouped by state.")
    lines.append("# TYPE agentcloud_deployments_by_state gauge")
    state_counts: dict[str, int] = {}
    if deployment_store is not None:
        try:
            for dep in deployment_store.list_all():
                st = getattr(getattr(dep, "state", None), "value", None) or str(getattr(dep, "state", "UNKNOWN"))
                state_counts[st] = state_counts.get(st, 0) + 1
        except Exception:
            pass
    for st, count in sorted(state_counts.items()):
        lines.append(f'agentcloud_deployments_by_state{{state="{_esc_label(st)}"}} {count}')

    return "\n".join(lines) + "\n"
