import sys
from pathlib import Path
from unittest import mock

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from agent.llm_providers import GeminiProvider, OpenAIProvider  # noqa: E402


def _bare(cls):
    return cls.__new__(cls)


@pytest.mark.parametrize("cls", [GeminiProvider, OpenAIProvider])
def test_504_is_retried_even_when_call_is_slow(cls):
    calls = {"n": 0}

    def action():
        calls["n"] += 1
        if calls["n"] < 3:
            raise RuntimeError("504 DEADLINE_EXCEEDED")
        return "ok"

    with mock.patch("agent.llm_providers.time.sleep"):
        assert _bare(cls)._execute_with_retry(action) == "ok"
    assert calls["n"] == 3


def test_non_transient_error_not_retried():
    calls = {"n": 0}

    def action():
        calls["n"] += 1
        raise ValueError("bad request")

    with pytest.raises(ValueError):
        _bare(OpenAIProvider)._execute_with_retry(action)
    assert calls["n"] == 1
