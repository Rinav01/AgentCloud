"""scripts/notify.py: message formats, failures, and keeping the webhook address out of the output."""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path
from urllib.error import HTTPError

import pytest

from services import alerting

ROOT = Path(__file__).resolve().parents[3]
DISCORD = "https://discord.com/api/webhooks/1/not-a-real-token"
SLACK = "https://hooks.slack.com/services/not-a-real-token"


@pytest.fixture
def notify(monkeypatch):
    spec = importlib.util.spec_from_file_location("notify_script", ROOT / "scripts/notify.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.cfg, module.sent = {}, []
    monkeypatch.setattr(module, "read_settings", lambda: module.cfg)

    class Response:
        __enter__ = lambda self: self
        __exit__ = lambda self, *exc: None

    monkeypatch.setattr(module, "urlopen", lambda req, timeout: module.sent.append(req) or Response())
    return module


def test_discord_and_slack_each_get_their_own_format(notify):
    notify.cfg["ALERT_WEBHOOK_URL"] = DISCORD
    assert notify.main(["Title", "@everyone hi"]) == 0
    body = json.loads(notify.sent[0].data)
    assert body == {"content": "[AgentCloud] Title\n@everyone hi", "allowed_mentions": {"parse": []}}
    assert not notify.sent[0].get_header("User-agent").startswith("Python")

    notify.cfg["ALERT_WEBHOOK_URL"] = SLACK
    assert notify.main(["Title", "<!channel> hi"]) == 0
    assert json.loads(notify.sent[1].data) == {"text": "[AgentCloud] Title\n&lt;!channel&gt; hi"}


def test_nothing_configured(notify, capsys):
    assert notify.main(["--test"]) == 3
    assert notify.main(["--where"]) == 0
    assert capsys.readouterr().out.strip() == "off"
    assert notify.sent == []


def test_failure_does_not_print_the_webhook_address(notify, monkeypatch, capsys):
    notify.cfg["ALERT_WEBHOOK_URL"] = DISCORD

    def refuse(req, timeout):
        raise HTTPError(req.full_url, 404, f"bad {req.full_url}", {}, None)

    monkeypatch.setattr(notify, "urlopen", refuse)
    assert notify.main(["--test"]) == 1
    out = capsys.readouterr()
    assert "HTTPError 404" in out.err and "not-a-real-token" not in out.err + out.out


def test_plain_http_webhook_is_refused(notify):
    notify.cfg["ALERT_WEBHOOK_URL"] = "http://example.com/hook"
    assert notify.main(["--test"]) == 1
    assert notify.sent == []


def test_email_uses_tls_and_a_one_line_subject(notify, monkeypatch):
    steps = []

    class Smtp:
        def __init__(self, host, port, timeout): steps.append((host, port))
        __enter__ = lambda self: self
        __exit__ = lambda self, *exc: None
        def starttls(self, context): steps.append("tls")
        def login(self, user, password): steps.append("login")
        def send_message(self, mail): steps.append((mail["Subject"], mail["To"]))

    monkeypatch.setattr(notify.smtplib, "SMTP", Smtp)
    notify.cfg.update(SMTP_HOST="mail.example.com", ALERT_EMAIL_TO="ops@example.com", SMTP_USERNAME="u", SMTP_PASSWORD="p")
    assert notify.main(["Two\nlines", "body"]) == 0
    assert steps == [("mail.example.com", 587), "tls", "login", ("[AgentCloud] Two lines", "ops@example.com")]


def test_runtime_alerts_also_use_discords_format(monkeypatch):
    sent = []

    class Opener:
        def open(self, req, timeout):
            sent.append(json.loads(req.data))
            raise OSError("stop here")

    monkeypatch.setattr(alerting, "validate_webhook_url", lambda url: url)
    monkeypatch.setattr(alerting, "build_opener", lambda *handlers: Opener())
    alerting.send_webhook_alert(DISCORD, "CPU", "high")
    alerting.send_webhook_alert(SLACK, "CPU", "high")
    assert sent[0]["content"] == "[AgentCloud Alert] CPU: high" and "text" not in sent[0]
    assert sent[1]["text"] == "[AgentCloud Alert] CPU: high"
