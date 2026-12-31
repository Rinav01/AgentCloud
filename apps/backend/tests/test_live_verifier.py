"""Unit tests for public reachability failure classification and A/B verification."""

from __future__ import annotations

import socket
import ssl
import sys
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from live_verifier import classify_reachability_failure  # noqa: E402


def test_classify_reachability_failures():
    assert classify_reachability_failure(exc=httpx.ReadTimeout("timeout"))["cause"] == "timeout"
    assert classify_reachability_failure(exc=ssl.SSLError("cert invalid"))["cause"] == "certificate"
    assert classify_reachability_failure(exc=socket.gaierror("Name or service not known"))["cause"] == "dns"
    assert classify_reachability_failure(status_code=530, body_snippet="Error 1033 Argo Tunnel error")["cause"] == "tunnel"
    assert classify_reachability_failure(status_code=502, headers={"X-AgentCloud-Request-Id": "abc123"})["cause"] == "router"
    assert classify_reachability_failure(status_code=500)["cause"] == "app_5xx"
