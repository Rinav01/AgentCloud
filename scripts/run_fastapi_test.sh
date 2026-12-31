#!/usr/bin/env bash
# =============================================================================
# run_fastapi_test.sh
# AgentCloud E2E Deployment Test — tiangolo/full-stack-fastapi-template
#
# Usage (from the AgentCloud project root):
#   bash scripts/run_fastapi_test.sh
#   bash scripts/run_fastapi_test.sh --skip-cleanup
#   bash scripts/run_fastapi_test.sh --verbose
#   bash scripts/run_fastapi_test.sh --diff-file /tmp/my.diff
#
# All flags are forwarded to scripts/test_fastapi_template.py
# =============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

PYTHON="${ROOT}/agent/bin/python"

# ── Sanity checks ─────────────────────────────────────────────────────────────
if [[ ! -x "${PYTHON}" ]]; then
  echo "[ERROR] Python venv not found at: ${PYTHON}"
  echo "        Make sure you are in the AgentCloud project root."
  exit 1
fi

# ── Force Gemini (can be overridden by the caller before sourcing) ─────────────
export LLM_PROVIDER="${LLM_PROVIDER:-gemini}"
export GEMINI_MODEL="${GEMINI_MODEL:-gemini-4-carbon}"

echo ""
echo "============================================================"
echo "  AgentCloud E2E Test Runner"
echo "  Python : ${PYTHON}"
echo "  LLM    : ${LLM_PROVIDER} / ${GEMINI_MODEL}"
echo "============================================================"
echo ""

cd "${ROOT}"

exec "${PYTHON}" scripts/test_fastapi_template.py "$@"

