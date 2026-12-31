#!/usr/bin/env bash
# =============================================================================
# deploy_pair.sh
# AgentCloud Repository Deployment Wrapper (Monorepo & Multi-Repo)
#
# Features:
#   • Asks whether the project is a Monorepo or Multi-Repo.
#   • Clones and automatically analyzes the repository for required environment
#     variables (.env.example, .env.sample, source code os.getenv / process.env).
#   • Interactively prompts for required keys, database connection strings, and
#     secrets that are omitted from GitHub.
#   • Automatically provisions AgentCloud PostgreSQL/Redis defaults or accepts
#     external database URLs.
#   • Runs autonomous AI repair inside sandboxes, reviews diff, and deploys.
#
# Usage:
#   # Interactive (asks architecture and analyzes required env keys):
#   bash scripts/deploy_pair.sh
#
#   # Monorepo with preloaded env:
#   bash scripts/deploy_pair.sh --monorepo https://github.com/org/fullstack-app \
#                               --backend-dir backend \
#                               --frontend-dir frontend \
#                               --env-file /path/to/.env
#
#   # Multi-repo:
#   bash scripts/deploy_pair.sh --backend  https://github.com/org/api  \
#                               --frontend https://github.com/org/web  \
#                               --verbose
#
# All flags are forwarded to scripts/deploy_pair.py
# =============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

PYTHON="${ROOT}/agent/bin/python"

# ── Sanity checks ─────────────────────────────────────────────────────────────
if [[ ! -x "${PYTHON}" ]]; then
  echo ""
  echo "  [ERROR] Python venv not found at: ${PYTHON}"
  echo "          Run this from the AgentCloud project root."
  exit 1
fi

# ── Environment ───────────────────────────────────────────────────────────────
# Source .env if present (non-overriding)
if [[ -f "${ROOT}/.env" ]]; then
  set -o allexport
  # shellcheck disable=SC1090
  source <(grep -E '^[A-Z_]+=.*' "${ROOT}/.env" | grep -v '^#')
  set +o allexport
fi

export LLM_PROVIDER="${LLM_PROVIDER:-gemini}"
export GEMINI_MODEL="${GEMINI_MODEL:-gemini-4-carbon}"
export PYTHONPATH="${ROOT}/services/repo-scanner:${ROOT}/services/docker-tester/src:${PYTHONPATH:-}"

echo ""
echo "============================================================"
echo "  AgentCloud — Repository Deployment Tool"
echo "  Python  : ${PYTHON}"
echo "  LLM     : ${LLM_PROVIDER} / ${GEMINI_MODEL}"
echo "============================================================"
echo ""

# ── Interactive Architecture Check (Monorepo vs Multi-repo) ──────────────────
# Check if repo flags or help were already passed as command-line arguments
HAS_REPO_FLAG=false
for arg in "$@"; do
  case "$arg" in
    --backend|--frontend|--monorepo|--repo|-h|--help)
      HAS_REPO_FLAG=true
      break
      ;;
  esac
done

PROMPT_ARGS=()

if [[ "$HAS_REPO_FLAG" == "false" ]]; then
  echo "  Select repository architecture:"
  echo "    [1] Monorepo   — Single repository containing both frontend & backend"
  echo "    [2] Multi-Repo — Separate repositories for frontend and backend"
  echo ""
  read -r -p "  Is your project a monorepo or multi-repo? [1/2] (Default: 2): " REPO_TYPE
  REPO_TYPE="${REPO_TYPE:-2}"

  if [[ "$REPO_TYPE" == "1" || "$REPO_TYPE" =~ ^[Mm]ono ]]; then
    echo ""
    read -r -p "  Enter Monorepo URL or local path: " MONO_URL
    while [[ -z "${MONO_URL}" ]]; do
      echo "  [ERROR] Monorepo URL cannot be empty."
      read -r -p "  Enter Monorepo URL or local path: " MONO_URL
    done

    read -r -p "  Backend subdirectory/path [Default: backend, '.' for root]: " BE_DIR
    BE_DIR="${BE_DIR:-backend}"

    read -r -p "  Frontend subdirectory/path [Default: frontend, '.' for root]: " FE_DIR
    FE_DIR="${FE_DIR:-frontend}"

    PROMPT_ARGS+=(
      "--monorepo" "${MONO_URL}"
      "--backend-dir" "${BE_DIR}"
      "--frontend-dir" "${FE_DIR}"
    )
  else
    echo ""
    read -r -p "  Backend repository URL or path: " BE_URL
    while [[ -z "${BE_URL}" ]]; do
      echo "  [ERROR] Backend URL cannot be empty."
      read -r -p "  Backend repository URL or path: " BE_URL
    done

    read -r -p "  Frontend repository URL or path: " FE_URL
    while [[ -z "${FE_URL}" ]]; do
      echo "  [ERROR] Frontend URL cannot be empty."
      read -r -p "  Frontend repository URL or path: " FE_URL
    done

    PROMPT_ARGS+=(
      "--backend" "${BE_URL}"
      "--frontend" "${FE_URL}"
    )
  fi
fi

cd "${ROOT}"
exec "${PYTHON}" scripts/deploy_pair.py "$@" "${PROMPT_ARGS[@]}"


