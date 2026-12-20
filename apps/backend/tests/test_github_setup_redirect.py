"""The GitHub App flow must return to the deploy page, which reads login_code / reason."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

import main
from config import settings


@pytest.mark.parametrize(
    "frontend_url, expected",
    [
        ("http://localhost:3100", "http://localhost:3100/projects/new"),
        ("https://cloud.example.com/", "https://cloud.example.com/projects/new"),
        ("https://cloud.example.com/projects/new", "https://cloud.example.com/projects/new"),
        ("https://cloud.example.com/custom/return", "https://cloud.example.com/custom/return"),
    ],
)
def test_setup_return_url(monkeypatch, frontend_url, expected):
    monkeypatch.delenv("FRONTEND_URL", raising=False)
    monkeypatch.setattr(settings, "FRONTEND_URL", frontend_url)
    assert main._github_setup_return_url() == expected


def test_install_without_app_config_returns_to_deploy_page(monkeypatch):
    monkeypatch.delenv("FRONTEND_URL", raising=False)
    monkeypatch.setattr(settings, "FRONTEND_URL", "http://localhost:3100")
    monkeypatch.setattr(settings, "GITHUB_APP_INSTALL_URL", None)
    res = TestClient(main.app, follow_redirects=False).get("/github/install")
    assert res.status_code == 302
    assert res.headers["location"] == (
        "http://localhost:3100/projects/new?github_connected=false&reason=github_app_not_configured"
    )
