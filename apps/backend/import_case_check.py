"""Detect relative imports that only resolve on case-insensitive filesystems (macOS/Windows).

Self-contained (stdlib only) so ``SANDBOX_SCRIPT`` can be executed inside the Linux sandbox
without writing any file into the user's repository.
"""

from __future__ import annotations

import inspect
import json
import os
import re
import subprocess
import sys

_SKIP_DIRS = {"node_modules", ".git", "dist", "build", ".next", ".venv", "venv", "__pycache__", ".output"}
_SOURCE_EXTS = (".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".vue", ".svelte", ".css", ".scss", ".sass", ".less")
_RESOLVE_EXTS = ("", ".js", ".jsx", ".ts", ".tsx", ".d.ts", ".mjs", ".cjs", ".json", ".vue", ".svelte", ".css", ".scss", ".sass", ".less")
# TypeScript imports "./x.js" for a file that is "./x.ts" on disk.
_TS_TWINS = {".js": (".ts", ".tsx", ".d.ts"), ".jsx": (".tsx",), ".mjs": (".mts",), ".cjs": (".cts",)}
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
        if len(loose) == 1:
            exact = False
            cur = os.path.join(cur, loose[0])
            corrected.append(loose[0])
            continue
        return False, None
    return exact, "/".join(corrected)


def _ignored_by_git(root: str, paths: list[str]) -> bool:
    """True when the repository's own ignore rules would exclude one of ``paths``."""
    try:
        res = subprocess.run(
            ["git", "-c", "safe.directory=*", "-C", root, "check-ignore", "--no-index", "--", *paths],
            capture_output=True,
            timeout=10,
        )
    except (OSError, subprocess.SubprocessError):
        return False
    return res.returncode == 0


def _candidates(fname: str, spec: str) -> list[str]:
    """Files that ``spec`` may stand for when ``fname`` imports it."""
    stem, ext = os.path.splitext(spec)
    found = [spec + e for e in _RESOLVE_EXTS] + [stem + e for e in _TS_TWINS.get(ext, ())]
    if fname.endswith((".scss", ".sass")):  # partials: "./x" is "./_x.scss"
        folder, _, name = spec.rpartition("/")
        found += [f"{folder}/_{name}{e}" for e in ("", ".scss", ".sass", ".css")]
    return found + [spec.rstrip("/") + "/index" + e for e in _RESOLVE_EXTS[1:]]


def _corrected(spec: str, on_disk: str) -> str:
    """``spec`` with the letter case of ``on_disk``, still written the way the author wrote it."""
    want = os.path.normpath(spec).split("/")
    have = on_disk.split("/")[: len(want)]
    last, name = want[-1], have[-1]
    if name.startswith("_") and not last.startswith("_"):
        name = name[1:]
    if name[: len(last)].lower() != last.lower():  # "./x.js" for "x.ts": keep the written extension
        stem, ext = os.path.splitext(last)
        name = name[: len(stem)] + ext
    have[-1] = name[: len(last)]
    fixed = "/".join(have)
    return fixed if have[0] == ".." else "./" + fixed


def scan_imports(root: str, max_issues: int = 50, max_missing: int = 20) -> list[dict]:
    """Relative imports that will not resolve on Linux: wrong letter case, or no file at all.

    Each kind has its own limit, so missing files cannot hide wrong letter case.
    """
    cache: dict = {}
    issues: list[dict] = []
    wrong_case = missing = 0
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
                if line.lstrip().startswith(("//", "*", "/*")):
                    continue
                for m in _IMPORT_RE.finditer(line):
                    spec = m.group(2).split("?")[0].split("#")[0]
                    # Exact resolution (with extension guessing); if any candidate resolves exactly, fine.
                    best_loose = None
                    resolved = False
                    for cand in _candidates(fname, spec):
                        exact, loose = _resolve_exact_and_loose(dirpath, cand, cache)
                        if exact and loose is not None:
                            resolved = True
                            break
                        if loose is not None and best_loose is None:
                            best_loose = loose
                    if resolved:
                        continue
                    issue = {
                        "file": os.path.relpath(fpath, root).replace(os.sep, "/"),
                        "line": lineno,
                        "import": m.group(2),
                    }
                    if best_loose is None:
                        # Build output (".next/types/...") does not exist before the build.
                        if missing >= max_missing or _SKIP_DIRS.intersection(spec.split("/")):
                            continue
                        missing += 1
                        spec_ext = os.path.splitext(spec)[1]
                        target = os.path.normpath(os.path.join(dirpath, spec))
                        guesses = [target] if spec_ext else [target + e for e in (".js", ".jsx", ".ts", ".tsx")]
                        issue["missing"] = True
                        issue["ignored"] = _ignored_by_git(root, guesses)
                    else:
                        wrong_case += 1
                        issue["suggested"] = _corrected(spec, best_loose) + m.group(2)[len(spec):]
                    issues.append(issue)
                    if wrong_case >= max_issues:
                        return issues
    return issues


def find_case_mismatches(root: str, max_issues: int = 50) -> list[dict]:
    return scan_imports(root, max_issues, max_missing=0)


def fix_case_mismatches(root: str) -> list[dict]:
    """Rewrite wrong-case import paths in the build checkout. Returns the applied changes."""
    fixed = []
    for issue in find_case_mismatches(root, max_issues=500):
        path = os.path.join(root, issue["file"])
        with open(path, "rb") as fh:
            lines = fh.read().split(b"\n")
        idx = issue["line"] - 1
        old, new = issue["import"], issue["suggested"]
        for quote in ('"', "'"):
            needle = (quote + old + quote).encode()
            if idx < len(lines) and needle in lines[idx]:
                lines[idx] = lines[idx].replace(needle, (quote + new + quote).encode())
                with open(path, "wb") as fh:
                    fh.write(b"\n".join(lines))
                fixed.append(issue)
                break
    return fixed


# Source executed inside the sandbox: python3 -c "<SANDBOX_SCRIPT>" <root> [--fix]
SANDBOX_SCRIPT = (
    "import json, os, re, subprocess, sys\n"
    + inspect.getsource(sys.modules[__name__]).split("from __future__ import annotations\n", 1)[1]
    .split("import inspect\n", 1)[1]
    .split("# Source executed inside the sandbox", 1)[0]
    .replace("import json\nimport os\nimport re\nimport subprocess\nimport sys\n", "")
    + "\nrun = fix_case_mismatches if '--fix' in sys.argv[2:] else scan_imports\nprint(json.dumps(run(sys.argv[1])))\n"
) if "__file__" in globals() else ""


def case_issue_dicts(mismatches: list[dict]) -> list[dict]:
    """Readiness warnings for the results of ``scan_imports``."""
    out = []
    for i, mm in enumerate(mismatches):
        where = f"{mm['file']}:{mm['line']}"
        if mm.get("missing"):
            why = (
                "your .gitignore excludes it, so it was never committed"
                if mm.get("ignored")
                else "no such file is in the repository"
            )
            issue_id = f"MISSING_IMPORT_{i}"
            message = (
                f"Missing file: {where} imports '{mm['import']}', but {why}. "
                "If the build includes this file it will fail. Commit the file or remove the import."
            )
        else:
            issue_id = f"CASE_SENSITIVE_IMPORT_{i}"
            message = (
                f"Case-sensitive path mismatch in {where}: import '{mm['import']}' only resolves on "
                f"Windows/macOS. AgentCloud corrects it to '{mm['suggested']}' in its build copy; "
                "fix it in your repository too."
            )
        out.append({
            "id": issue_id,
            "severity": "warning",
            "deployment_blocking": False,
            "component": "source",
            "file": mm["file"],
            "line": mm["line"],
            "message": message,
        })
    return out


if __name__ == "__main__":
    print(json.dumps(scan_imports(sys.argv[1] if len(sys.argv) > 1 else ".")))
