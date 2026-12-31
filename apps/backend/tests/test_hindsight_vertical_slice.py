"""Vertical slice test: retain failure fix -> recall on next similar deploy -> agent cites memory and fixes faster."""

from __future__ import annotations

import sys
from pathlib import Path
from types import SimpleNamespace

REPO_ROOT = Path(__file__).resolve().parents[3]
SCANNER_ROOT = REPO_ROOT / "services" / "repo-scanner"
for p in (str(REPO_ROOT), str(SCANNER_ROOT)):
    if p not in sys.path:
        sys.path.insert(0, p)

from agent.llm_providers import FunctionCall
from agent.remediation_agent import RemediationOrchestrator
from apps.backend.hindsight_memory import DeploymentMemoryRecord, HindsightMemoryService


class _PersistentFakeHindsight:
    """In-memory Hindsight bank store verifying retain -> recall cross-deploy transfer."""

    def __init__(self):
        self.banks: dict[str, list[dict]] = {}

    def create_bank(self, bank_id: str, **kwargs):
        self.banks.setdefault(bank_id, [])
        return SimpleNamespace(bank_id=bank_id)

    def retain(self, bank_id: str, content: str, tags=None, metadata=None, **kwargs):
        self.banks.setdefault(bank_id, []).append(
            {
                "id": f"mem-{len(self.banks[bank_id]) + 1}",
                "text": content,
                "tags": list(tags or []),
                "metadata": dict(metadata or {}),
                "type": "experience",
            }
        )
        return SimpleNamespace(success=True)

    def recall(self, bank_id: str, query: str, tags=None, tags_match="any", **kwargs):
        items = self.banks.get(bank_id, [])
        want = set(tags or [])
        matched = []
        for it in items:
            if not want or (want & set(it["tags"])):
                matched.append(SimpleNamespace(**it))
        return SimpleNamespace(results=matched)


class _ScriptedMemoryAwareProvider:
    """Simulates GeminiProvider changing behavior when recalled Hindsight memory is in the prompt."""

    def __init__(self):
        self.prompts_seen: list[str] = []
        self.messages: list[dict] = []
        self.model_name = "gemini-test"
        self._turn = 0

    def send_message(self, user_prompt: str, system_prompt: str = ""):
        self.prompts_seen.append(user_prompt)
        self.messages = [{"role": "user", "content": user_prompt}]
        self._turn = 1
        # If memory is present, immediately apply the known winning fix on turn 1
        if "Recalled Hindsight Memories" in user_prompt and "HOSTNAME=0.0.0.0" in user_prompt:
            return [
                FunctionCall(
                    id="0",
                    name="modify_file",
                    args={"path": "Dockerfile", "target": "ENV PORT=3000", "replacement": "ENV PORT=3000 HOSTNAME=0.0.0.0"},
                )
            ]
        # Without memory, agent first inspects files (extra turn)
        return [FunctionCall(id="0", name="list_files", args={"path": "."})]

    def send_tool_results(self, tool_results):
        self._turn += 1
        if "Recalled Hindsight Memories" in self.prompts_seen[-1]:
            self.messages.append(
                {
                    "role": "assistant",
                    "content": (
                        "Similar failure on project acme/portal was fixed by setting HOSTNAME=0.0.0.0; "
                        "applied that fix from recalled Hindsight memory on the first try."
                    ),
                }
            )
            return []
        if self._turn == 2:
            return [
                FunctionCall(
                    id="1",
                    name="modify_file",
                    args={"path": "Dockerfile", "target": "ENV PORT=3000", "replacement": "ENV PORT=3000 HOSTNAME=0.0.0.0"},
                )
            ]
        self.messages.append({"role": "assistant", "content": "Updated Dockerfile."})
        return []


class _FakeTools:
    def __init__(self):
        self.files = {"Dockerfile": "FROM node:22-slim\nENV PORT=3000\nCMD [\"npm\", \"start\"]\n"}

    def list_files(self, path="."):
        return ["Dockerfile", "package.json"]

    def modify_file(self, path: str, target: str, replacement: str):
        if target not in self.files.get(path, ""):
            raise RuntimeError("target not found")
        self.files[path] = self.files[path].replace(target, replacement, 1)
        return "ok"

    def git_diff(self):
        return "+ENV PORT=3000 HOSTNAME=0.0.0.0"

    def run_analyzer(self):
        return '{"readiness": {"blocking_count": 0, "issues": []}}'


def test_vertical_slice_retain_then_recall_changes_agent_behavior_and_cites_memory(monkeypatch):
    fake_hs = _PersistentFakeHindsight()
    mem = HindsightMemoryService(client=fake_hs, enabled=True)

    # 1. Retain a successful fix from Deploy 1 (acme/portal)
    retained = mem.retain_attempt(
        DeploymentMemoryRecord(
            project_id="acme/portal",
            framework="nextjs",
            runtime="node",
            platform="docker",
            outcome="success",
            error_class="PORT_BIND_ERROR",
            error_signature="Container listening on 127.0.0.1:3000 instead of 0.0.0.0",
            remediation_action="Set HOSTNAME=0.0.0.0 alongside PORT=3000 in Dockerfile",
            remediation_worked=True,
            duration_sec=14.2,
            retries=2,
        ),
        user_id="user-1",
    )
    assert retained is True

    # 2. Deploy 2 on a DIFFERENT project (acme/dashboard) with the same framework & error
    recall = mem.recall_for_failure(
        project_id="acme/dashboard",
        framework="nextjs",
        platform="docker",
        error_class="PORT_BIND_ERROR",
        error_summary="Healthcheck failed: connection refused on container port 3000",
        user_id="user-1",
        memory_enabled=True,
    )
    assert recall.source == "hindsight"
    assert len(recall.memories) == 1
    assert recall.memories[0].worked is True

    # Run RemediationOrchestrator WITH recalled memory
    provider_with_mem = _ScriptedMemoryAwareProvider()
    monkeypatch.setattr("agent.remediation_agent.get_provider", lambda: provider_with_mem)

    issue = {
        "id": "PORT_BIND_ERROR",
        "message": "Container failed health check on port 3000",
        "deployment_blocking": True,
        "resolution": {"agent_allowed": True, "target_path": "Dockerfile"},
    }
    analysis = {"repository_name": "acme/dashboard", "application_type": "frontend", "components": [{"type": "frontend", "framework": "nextjs"}]}

    orch_mem = RemediationOrchestrator("sbx-2", tools=_FakeTools(), max_attempts=1)
    res_mem = orch_mem.remediate([issue], analysis, recalled_memories_block=recall.format_for_prompt())

    assert len(res_mem.tool_calls) == 1  # Fixed on first tool call without extra discovery turn
    assert res_mem.memory_citations
    assert "acme/portal" in res_mem.memory_citations[0]

    # 3. Compare with Memory OFF: no recall, extra discovery turn, no citations
    recall_off = mem.recall_for_failure(
        project_id="acme/dashboard",
        framework="nextjs",
        user_id="user-1",
        memory_enabled=False,
    )
    assert recall_off.source == "disabled"
    provider_no_mem = _ScriptedMemoryAwareProvider()
    monkeypatch.setattr("agent.remediation_agent.get_provider", lambda: provider_no_mem)

    orch_no_mem = RemediationOrchestrator("sbx-3", tools=_FakeTools(), max_attempts=1)
    res_no_mem = orch_no_mem.remediate([issue], analysis, recalled_memories_block=recall_off.format_for_prompt() or None)

    assert len(res_no_mem.tool_calls) == 2  # Needed discovery + modify
    assert res_no_mem.memory_citations == []
