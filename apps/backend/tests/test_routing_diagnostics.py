"""Unit tests for wildcard routing self-check layer classification."""

from __future__ import annotations

import socket
import ssl
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from routing_diagnostics import _classify_wildcard_probe  # noqa: E402


def test_classify_wildcard_probe_layers():
    ok = _classify_wildcard_probe(
        status_code=404,
        headers={"X-AgentCloud-Request-Id": "req123"},
        body="This app doesn't exist or is not running",
    )
    assert ok["ok"] is True
    assert ok["layer"] == "ok"

    assert _classify_wildcard_probe(exc=socket.gaierror("not known"))["layer"] == "dns_missing"
    assert _classify_wildcard_probe(exc=ssl.SSLError("bad cert"))["layer"] == "certificate_error"
    assert _classify_wildcard_probe(status_code=530, body="Error 1033")["layer"] == "tunnel_down"
    assert _classify_wildcard_probe(status_code=502)["layer"] == "router_down"
    assert _classify_wildcard_probe(status_code=200)["layer"] == "wrong_service_port"
