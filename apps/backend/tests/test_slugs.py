"""Unit tests for slug validation, reserved names, 24h cooldown, and live-URL env auto-setting."""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from slugs import (  # noqa: E402
    SlugRegistry,
    apply_live_url_env_vars,
    generate_repo_slug,
    validate_custom_slug,
)


def test_validate_custom_slug_rules():
    assert validate_custom_slug("my-app-123")[0] is True
    assert validate_custom_slug("a" * 63)[0] is True
    assert validate_custom_slug("a" * 64)[0] is False
    assert validate_custom_slug("MyApp")[0] is False
    assert validate_custom_slug("-bad")[0] is False
    assert validate_custom_slug("xn--punycode")[0] is False
    assert validate_custom_slug("agentcloud")[0] is False
    assert validate_custom_slug("www")[0] is False
    assert validate_custom_slug("api")[0] is False
    assert validate_custom_slug("internal")[0] is False
    assert validate_custom_slug("app-internal")[0] is False


def test_generate_repo_slug_has_6_char_suffix_and_respects_63_char_limit():
    s = generate_repo_slug("A" * 100)
    assert len(s) <= 63
    assert s.endswith(s.split("-")[-1])
    assert len(s.split("-")[-1]) == 6
    assert validate_custom_slug(s)[0] is True


def test_slug_registry_24h_cooldown():
    reg = SlugRegistry()
    assert reg.check_availability("demo-abc123")[0] is True
    reg.mark_deleted("demo-abc123", cooldown_seconds=3600)
    ok, reason = reg.check_availability("demo-abc123")
    assert ok is False
    assert "cool-down" in (reason or "")


def test_apply_live_url_env_vars_auto_sets_and_warns():
    env = {
        "AEGIS_APP_ORIGIN": "http://localhost:3000",
        "NEXTAUTH_URL": "",
        "PUBLIC_URL": "https://custom.example.com",
        "DATABASE_URL": "postgresql://localhost:5432/db",
        "PAYPAL_BASE_URL": "https://api-m.sandbox.paypal.com",
    }
    updated, auto_set, warnings = apply_live_url_env_vars(
        env,
        "https://paypal-213c02.kiitroboticsociety.in",
        user_explicit_keys={"PUBLIC_URL"},
        discovered_keys=["APP_URL"],
    )
    assert updated["AEGIS_APP_ORIGIN"] == "https://paypal-213c02.kiitroboticsociety.in"
    assert updated["NEXTAUTH_URL"] == "https://paypal-213c02.kiitroboticsociety.in"
    assert updated["APP_URL"] == "https://paypal-213c02.kiitroboticsociety.in"
    assert updated["PUBLIC_URL"] == "https://custom.example.com"  # never overwritten
    assert updated["DATABASE_URL"] == "postgresql://localhost:5432/db"
    assert updated["PAYPAL_BASE_URL"] == "https://api-m.sandbox.paypal.com"
    assert set(auto_set) == {"AEGIS_APP_ORIGIN", "APP_URL", "NEXTAUTH_URL"}
    assert len(warnings) == 1 and "PUBLIC_URL" in warnings[0]
