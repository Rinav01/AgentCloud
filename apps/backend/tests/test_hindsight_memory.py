"""Unit tests for HindsightMemoryService: redaction, bank isolation, timeouts, ranking, and Memory ON/OFF."""

from __future__ import annotations

import time
from types import SimpleNamespace

from apps.backend.hindsight_memory import (
    DeploymentMemoryRecord,
    HindsightMemoryService,
    redact_memory_data,
    redact_memory_text,
    truncate_log_excerpt,
)


def test_redaction_covers_all_required_secret_types():
    sample = "\n".join(
        [
            "gh_classic=ghp_1234567890abcdefghijklmnopqr",
            "gh_pat=github_pat_11ABCDEFG_1234567890abcdefghijklmnop",
            "groq=gsk_1234567890abcdefghijklmnop",
            "openai=sk-proj-1234567890abcdefghijklmnopqrstuvwxyz",
            "stripe_live=sk_live_1234567890abcdefghij",
            "stripe_test=rk_test_1234567890abcdefghij",
            "DATABASE_URL=postgresql://admin:Sup3rS3cretPass@db.example.com:5432/app",
            "MY_APP_SECRET=very-secret-value-99",
            "PORT=3000",
        ]
    )
    redacted = redact_memory_text(sample)

    assert "ghp_1234567890" not in redacted
    assert "github_pat_11ABCDEFG" not in redacted
    assert "gsk_1234567890" not in redacted
    assert "sk-proj-1234567890" not in redacted
    assert "sk_live_1234567890" not in redacted
    assert "rk_test_1234567890" not in redacted
    assert "Sup3rS3cretPass" not in redacted
    assert "very-secret-value-99" not in redacted
    # Non-secret config remains intact
    assert "PORT=3000" in redacted

    cfg = redact_memory_data({"port": 3000, "api_key": "sk-123456", "db_url": "postgresql://u:pw@h:5432/d"})
    assert cfg["port"] == 3000
    assert cfg["api_key"] == "[REDACTED]"
    assert "pw" not in cfg["db_url"]


def test_truncate_log_excerpt_preserves_head_and_tail():
    long_log = "START_LINE\n" + ("middle noise line\n" * 200) + "FATAL: Error: Cannot find module 'lightningcss'"
    excerpt = truncate_log_excerpt(long_log, max_chars=400)
    assert len(excerpt) <= 420
    assert "START_LINE" in excerpt
    assert "Cannot find module 'lightningcss'" in excerpt
    assert "truncated" in excerpt


def test_demo_bank_is_isolated_from_user_banks():
    svc = HindsightMemoryService(
        default_bank_id="agentcloud-workspace",
        demo_bank_id="agentcloud-demo",
        api_key="dummy",
    )
    assert svc.bank_id_for(user_id="alice", demo=False) == "agentcloud-workspace-alice"
    assert svc.bank_id_for(user_id="alice", demo=True) == "agentcloud-demo"
    assert svc.bank_id_for(user_id=None, demo=True) == "agentcloud-demo"


class _FakeHindsightClient:
    def __init__(self, *, delay_sec: float = 0.0, raise_on_call: bool = False):
        self.delay_sec = delay_sec
        self.raise_on_call = raise_on_call
        self.created_banks: list[str] = []
        self.retained: list[dict] = []
        self.recalled: list[dict] = []

    def create_bank(self, **kwargs):
        if self.delay_sec:
            time.sleep(self.delay_sec)
        if self.raise_on_call:
            raise RuntimeError("Hindsight down")
        self.created_banks.append(kwargs["bank_id"])
        return SimpleNamespace(bank_id=kwargs["bank_id"])

    def retain(self, **kwargs):
        if self.delay_sec:
            time.sleep(self.delay_sec)
        if self.raise_on_call:
            raise RuntimeError("Hindsight retain error")
        self.retained.append(kwargs)
        return SimpleNamespace(success=True)

    def recall(self, **kwargs):
        if self.delay_sec:
            time.sleep(self.delay_sec)
        if self.raise_on_call:
            raise RuntimeError("Hindsight recall error")
        self.recalled.append(kwargs)
        return SimpleNamespace(
            results=[
                SimpleNamespace(
                    id="m-fail",
                    type="experience",
                    text="Remediation attempted (FAILED): deleted package-lock.json",
                    tags=["project:other/app", "framework:nextjs", "worked:false"],
                    metadata={"project_id": "other/app", "remediation_worked": "false"},
                ),
                SimpleNamespace(
                    id="m-win-cross",
                    type="experience",
                    text="Remediation attempted (SUCCEEDED): switched node:22-alpine to node:22-slim",
                    tags=["project:other/app", "framework:nextjs", "worked:true"],
                    metadata={"project_id": "other/app", "remediation_worked": "true"},
                ),
                SimpleNamespace(
                    id="m-win-same",
                    type="experience",
                    text="Remediation attempted (SUCCEEDED): set PORT=3000 and HOSTNAME=0.0.0.0",
                    tags=["project:acme/web", "framework:nextjs", "worked:true"],
                    metadata={"project_id": "acme/web", "remediation_worked": "true"},
                ),
            ]
        )


def test_memory_off_skips_recall_and_retain():
    fake = _FakeHindsightClient()
    svc = HindsightMemoryService(client=fake, enabled=True)

    rec = DeploymentMemoryRecord(project_id="acme/web", framework="nextjs", outcome="failure")
    assert svc.retain_attempt(rec, memory_enabled=False) is False
    res = svc.recall_for_failure(user_id="u1", project_id="acme/web", framework="nextjs", memory_enabled=False)
    assert res.source == "disabled"
    assert res.memories == []
    assert fake.retained == []
    assert fake.recalled == []


def test_timeout_and_error_degrade_gracefully():
    slow = _FakeHindsightClient(delay_sec=0.5)
    svc_slow = HindsightMemoryService(client=slow, timeout_seconds=0.05, enabled=True)
    res_slow = svc_slow.recall_for_failure(user_id="u1", project_id="acme/web", framework="nextjs")
    assert res_slow.source == "unavailable"
    assert res_slow.memories == []
    assert "timed out" in (res_slow.error or "")

    broken = _FakeHindsightClient(raise_on_call=True)
    svc_broken = HindsightMemoryService(client=broken, enabled=True)
    assert svc_broken.retain_attempt(DeploymentMemoryRecord(project_id="acme/web"), user_id="u1") is False
    res_broken = svc_broken.recall_for_failure(user_id="u1", project_id="acme/web")
    assert res_broken.source == "unavailable"


def test_recall_ranks_worked_same_project_first_and_formats_prompt():
    fake = _FakeHindsightClient()
    svc = HindsightMemoryService(client=fake, enabled=True)

    res = svc.recall_for_failure(user_id="u1", project_id="acme/web", framework="nextjs", error_class="PORT_ERROR")
    assert res.source == "hindsight"
    assert [m.memory_id for m in res.memories] == ["m-win-same", "m-win-cross", "m-fail"]

    prompt_block = res.format_for_prompt()
    assert "[WORKED] (same-project)" in prompt_block
    assert "[WORKED] (cross-project)" in prompt_block
    assert "[FAILED BEFORE]" in prompt_block
    assert "explicitly state in your final summary which past memories you used" in prompt_block
