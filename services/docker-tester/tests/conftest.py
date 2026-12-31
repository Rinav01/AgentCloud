"""Pytest configuration and sys.path setup for sandbox tests."""

import os
import sys
from pathlib import Path

os.environ.setdefault("AGENTCLOUD_TEST_MODE", "1")
# URL config has no production defaults (fails loudly); tests pin an explicit one.
os.environ.setdefault("APPS_DOMAIN", "apps.example.com")
os.environ.setdefault("APPS_SCHEME", "https")

# Repo root on sys.path so the shared ``shared`` package resolves (it is copied to /app in the image).
repo_root = Path(__file__).resolve().parents[3]
if str(repo_root) not in sys.path:
    sys.path.insert(0, str(repo_root))

# Add src to sys.path so tests can import sandbox directly
src_path = Path(__file__).parent.parent / "src"
if str(src_path) not in sys.path:
    sys.path.insert(0, str(src_path))
