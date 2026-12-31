#!/usr/bin/env python3
"""
demo_hindsight.py
-----------------
Reproducible 60-second CLI demo for AgentCloud + Hindsight Persistent Memory.
Runs 5 realistic failing deployments against the dedicated `agentcloud-demo` bank.

Usage:
  ./agent/bin/python scripts/demo_hindsight.py --reset
  ./agent/bin/python scripts/demo_hindsight.py --memory-off
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from dotenv import load_dotenv

REPO_ROOT = Path(__file__).resolve().parents[1]
load_dotenv(REPO_ROOT / ".env")
sys.path.insert(0, str(REPO_ROOT))
sys.path.insert(0, str(REPO_ROOT / "apps" / "backend"))

from apps.backend.hindsight_memory import HindsightMemoryService  # noqa: E402
from apps.backend.memory_demo import run_seeded_demo_sequence  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser(description="Run AgentCloud Hindsight 5-deploy learning demo.")
    parser.add_argument("--reset", action="store_true", help="Reset the dedicated demo bank before running.")
    parser.add_argument("--memory-off", action="store_true", help="Run with Hindsight memory disabled (baseline).")
    args = parser.parse_args()

    svc = HindsightMemoryService()
    mode = "OFF (Baseline)" if args.memory_off else "ON (Hindsight Learning)"
    print(f"\n=== AgentCloud + Hindsight Demo | Mode: {mode} | Bank: {svc.bank_id_for(demo=True)} ===\n")

    res = run_seeded_demo_sequence(
        memory_service=svc,
        reset_first=args.reset,
        memory_enabled=not args.memory_off,
    )
    for d in res["deploys"]:
        tag = f"RECALLED({d['recalled_count']})" if d["used_memory"] else "COLD_START"
        print(
            f"Deploy #{d['deploy_index']} | {d['project_id']:22s} | {d['error_class']:20s} | "
            f"{tag:12s} | tools={d['tool_calls']} retries={d['retries']} time={d['duration_sec']}s"
        )
        for c in d["citations"]:
            print(f"   -> Cited: {c}")
    print("\nDone.")


if __name__ == "__main__":
    main()
