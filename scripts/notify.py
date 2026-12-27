#!/usr/bin/env python3
"""Send one operator message to the webhook and/or email address set in the env files.

    python scripts/notify.py "Title" "Message"
    python scripts/notify.py --test       # send a test message
    python scripts/notify.py --where      # say where messages would go, without sending

Settings (the same ones the backend's runtime alerts use): ALERT_WEBHOOK_URL (Slack or Discord),
ALERT_EMAIL_TO with SMTP_HOST, SMTP_PORT, SMTP_FROM, SMTP_USERNAME, SMTP_PASSWORD, SMTP_USE_TLS.

It does not import the backend, so it still works when a release has broken the backend. It never prints
the webhook address, which is a secret. Exit code: 0 delivered everywhere, 1 a delivery failed,
3 nothing is configured.
"""

from __future__ import annotations

import json
import os
import smtplib
import ssl
import sys
from email.message import EmailMessage
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from shared.env_files import files_for, merged_values  # noqa: E402

TIMEOUT = 10.0


def read_settings() -> dict[str, str]:
    os.environ.setdefault("AGENTCLOUD_MODE", "prod")
    return {**merged_values(files_for()), **os.environ}


def destinations(cfg: dict[str, str]) -> list[str]:
    found = []
    if cfg.get("ALERT_WEBHOOK_URL", "").strip():
        found.append("webhook")
    if cfg.get("ALERT_EMAIL_TO", "").strip() and cfg.get("SMTP_HOST", "").strip():
        found.append("email")
    return found


def webhook_payload(host: str, text: str) -> dict:
    if host in ("discord.com", "discordapp.com") or host.endswith(".discord.com"):
        return {"content": text[:1900], "allowed_mentions": {"parse": []}}
    # Slack: escaping stops a commit title from mentioning a whole channel.
    return {"text": text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")}


def send_webhook(url: str, title: str, message: str) -> None:
    parsed = urlparse(url.strip())
    if parsed.scheme != "https" or not parsed.hostname:
        raise ValueError("ALERT_WEBHOOK_URL must start with https://")
    body = json.dumps(webhook_payload(parsed.hostname.lower(), f"[AgentCloud] {title}\n{message}")).encode()
    # Discord refuses Python's default User-Agent.
    headers = {"Content-Type": "application/json", "User-Agent": "AgentCloud-Alerts/1.0"}
    with urlopen(Request(url.strip(), data=body, headers=headers, method="POST"), timeout=TIMEOUT):
        pass


def send_email(cfg: dict[str, str], title: str, message: str) -> None:
    mail = EmailMessage()
    mail["Subject"] = f"[AgentCloud] {title}"
    mail["From"] = cfg.get("SMTP_FROM") or "alerts@agentcloud.local"
    mail["To"] = cfg["ALERT_EMAIL_TO"].strip()
    mail.set_content(message)
    with smtplib.SMTP(cfg["SMTP_HOST"].strip(), int(cfg.get("SMTP_PORT") or 587), timeout=TIMEOUT) as server:
        if (cfg.get("SMTP_USE_TLS") or "true").strip().lower() in ("1", "true", "yes", "on"):
            server.starttls(context=ssl.create_default_context())
        if cfg.get("SMTP_USERNAME") and cfg.get("SMTP_PASSWORD"):
            server.login(cfg["SMTP_USERNAME"].strip(), cfg["SMTP_PASSWORD"])
        server.send_message(mail)


def main(argv: list[str]) -> int:
    if argv == ["--test"]:
        title, message = "Test message", "Deploy alerts are working."
    elif argv == ["--where"]:
        title = message = ""
    elif len(argv) == 2:
        title, message = " ".join(argv[0].split()), argv[1]
    else:
        print(__doc__, file=sys.stderr)
        return 2

    cfg = read_settings()
    targets = destinations(cfg)
    if argv == ["--where"]:
        print(" and ".join(targets) or "off")
        return 0
    if not targets:
        print("no alert sent: set ALERT_WEBHOOK_URL, or ALERT_EMAIL_TO and SMTP_HOST", file=sys.stderr)
        return 3
    failed = False
    for target in targets:
        try:
            if target == "webhook":
                send_webhook(cfg["ALERT_WEBHOOK_URL"], title, message)
            else:
                send_email(cfg, title, message)
            print(f"alert sent by {target}", file=sys.stderr)
        except Exception as exc:  # an alert must never break the caller
            # Only the kind of error and HTTP status: the full text can contain the webhook address.
            detail = getattr(exc, "code", None) or getattr(exc, "smtp_code", None) or ""
            print(f"alert by {target} failed: {type(exc).__name__} {detail}".rstrip(), file=sys.stderr)
            failed = True
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
