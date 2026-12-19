"""Detect relative imports that only resolve on case-insensitive filesystems (macOS/Windows).

Self-contained (stdlib only) so ``SANDBOX_SCRIPT`` can be executed inside the Linux sandbox
without writing any file into the user's repository.
"""

from __future__ import annotations

import inspect
import json
import os
import re
import sys

_SKIP_DIRS = {"node_modules", ".git", "dist", "build", ".next", ".venv", "venv", "__pycache__", ".output"}
_SOURCE_EXTS = (".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".vue", ".svelte", ".css", ".scss", ".sass", ".less")
_RESOLVE_EXTS = ("", ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".json", ".vue", ".svelte", ".css", ".scss", ".sass", ".less")
_IMPORT_RE = re.compile(
    r"""(?:\bimport\s+(?:[^'"()]*?\sfrom\s+)?|\bexport\s+[^'"()]*?\sfrom\s+|\brequire\(\s*|\bimport\(\s*|@import\s+(?:url\()?\s*)(['"])(\.{1,2}/[^'"]+)\1"""
)


def _dir_entries(cache: dict, path: str) -> list[str]:
    if path not in cache:
        try:
            cache[path] = os.listdir(path)
        except OSError:
            cache[path] = []
    return cache[path]


def _resolve_exact_and_loose(base: str, spec: str, cache: dict) -> tuple[bool, str | None]:
    """Walk ``spec`` under ``base``. Returns (exists_exactly, case_insensitive_match_or_None)."""
    rel_parts = os.path.normpath(spec).split("/")
    cur = base
    exact = True
    corrected: list[str] = []
    for seg in rel_parts:
        if seg in ("", "."):
            continue
        if seg == "..":
            cur = os.path.dirname(cur)
            corrected.append("..")
            continue
        entries = _dir_entries(cache, cur)
        if seg in entries:
            cur = os.path.join(cur, seg)
            corrected.append(seg)
            continue
        loose = [e for e in entries if e.lower() == seg.lower()]
        if loose:
            exact = False
            cur = os.path.join(cur, loose[0])
            corrected.append(loose[0])
            continue
        return False, None
    return exact, "/".join(corrected)


def find_case_mismatches(root: str, max_issues: int = 50) -> list[dict]:
    cache: dict = {}
    issues: list[dict] = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in _SKIP_DIRS]
        for fname in filenames:
            if not fname.endswith(_SOURCE_EXTS):
                continue
            fpath = os.path.join(dirpath, fname)
            try:
                with open(fpath, "r", encoding="utf-8", errors="replace") as fh:
                    lines = fh.read().splitlines()
            except OSError:
                continue
            for lineno, line in enumerate(lines, 1):
                for m in _IMPORT_RE.finditer(line):
                    spec = m.group(2).split("?")[0].split("#")[0]
                    # Exact resolution (with extension guessing); if any candidate resolves exactly, fine.
                    candidates = [spec + ext for ext in _RESOLVE_EXTS] + [spec.rstrip("/") + "/index" + ext for ext in _RESOLVE_EXTS[1:]]
                    best_loose = None
                    resolved = False
                    for cand in candidates:
                        exact, loose = _resolve_exact_and_loose(dirpath, cand, cache)
                        if exact and loose is not None:
                            resolved = True
                            break
                        if loose is not None and best_loose is None:
                            best_loose = loose
                    if resolved or best_loose is None:
                        continue
                    issues.append({
                        "file": os.path.relpath(fpath, root).replace(os.sep, "/"),
                        "line": lineno,
                        "import": m.group(2),
                        "suggested": best_loose if best_loose.startswith(".") else "./" + best_loose,
                    })
                    if len(issues) >= max_issues:
                        return issues
    return issues


# Source executed inside the sandbox: python3 -c "<SANDBOX_SCRIPT>" <root>
SANDBOX_SCRIPT = (
    "import json, os, re, sys\n"
    + inspect.getsource(sys.modules[__name__]).split("from __future__ import annotations\n", 1)[1]
    .split("import inspect\n", 1)[1]
    .split("# Source executed inside the sandbox", 1)[0]
    .replace("import json\nimport os\nimport re\nimport sys\n", "")
    + "\nprint(json.dumps(find_case_mismatches(sys.argv[1])))\n"
) if "__file__" in globals() else ""


def case_issue_dicts(mismatches: list[dict]) -> list[dict]:
    out = []
    for i, mm in enumerate(mismatches):
        out.append({
            "id": f"CASE_SENSITIVE_IMPORT_{i}",
            "severity": "error",
            "deployment_blocking": True,
            "component": "source",
            "file": mm["file"],
            "line": mm["line"],
            "message": (
                f"Case-sensitive path mismatch in {mm['file']}:{mm['line']}: import '{mm['import']}' only "
                f"resolves on case-insensitive systems (Windows/macOS). On Linux it must be '{mm['suggested']}'. "
                "Fix the import (or rename the file/folder with git mv) so the casing matches exactly."
            ),
        })
    return out


if __name__ == "__main__":
    print(json.dumps(find_case_mismatches(sys.argv[1] if len(sys.argv) > 1 else ".")))
