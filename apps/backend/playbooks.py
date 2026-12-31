"""Deterministic remediation playbooks and repository database-need detection."""

from __future__ import annotations

from dataclasses import dataclass, field
import json
import logging
import re
import subprocess
from typing import Any

logger = logging.getLogger("agentcloud.playbooks")

try:
    from failure_classifier import FailureClass
except ImportError:
    from apps.backend.failure_classifier import FailureClass


_ALPINE_OR_OLD_NODE_FROM_RE = re.compile(
    r"^(\s*FROM\s+(?:--platform=\S+\s+)?)(node):([0-9]+(?:\.[0-9]+)?|lts|current)(?:-alpine[^\s]*|-slim[^\s]*|[^\s]*)",
    re.IGNORECASE | re.MULTILINE,
)
_APK_LINE_RE = re.compile(
    r"^(\s*RUN\s+)apk\s+(?:--no-cache\s+)?add\s+(?:--no-cache\s+)?(.+)$",
    re.IGNORECASE | re.MULTILINE,
)
_NPM_CI_RE = re.compile(r"\bnpm\s+ci\b([^\n&;|]*)")

_REQUIRED_DOCKERIGNORE_ENTRIES = ("node_modules", "dist", ".next", ".git", ".env*")

_NATIVE_BINARY_MAP: tuple[tuple[re.Pattern[str], str, str], ...] = (
    (re.compile(r"lightningcss", re.IGNORECASE), "lightningcss", "lightningcss-linux-x64-{libc}"),
    (re.compile(r"@rollup/rollup-|rollup", re.IGNORECASE), "rollup", "@rollup/rollup-linux-x64-{libc}"),
    (re.compile(r"@tailwindcss/oxide", re.IGNORECASE), "@tailwindcss/oxide", "@tailwindcss/oxide-linux-x64-{libc}"),
    (re.compile(r"@swc/core", re.IGNORECASE), "@swc/core", "@swc/core-linux-x64-{libc}"),
    (re.compile(r"esbuild", re.IGNORECASE), "esbuild", "@esbuild/linux-x64"),
    (re.compile(r"sharp", re.IGNORECASE), "sharp", "sharp"),
)


@dataclass(frozen=True)
class PlaybookContext:
    failure_class: FailureClass
    failure_summary: str
    logs_text: str = ""
    dockerfile_path: str = "Dockerfile"
    dockerignore_path: str = ".dockerignore"
    attempted_rungs: frozenset[tuple[str, str]] = field(default_factory=frozenset)
    builder_output_dirs: tuple[str, ...] = ()


@dataclass(frozen=True)
class NodeRuntimeSpec:
    runtime: str  # "node_ssr" | "static_spa" | "node_server"
    output_dir: str
    start_command: str
    is_static_spa: bool
    framework_label: str


@dataclass(frozen=True)
class PackageManagerSelection:
    package_manager: str  # "npm" | "bun" | "pnpm" | "yarn"
    lockfile: str | None
    healthy: bool
    reason: str


@dataclass(frozen=True)
class PlaybookPatch:
    rung_id: str
    file_updates: dict[str, str]
    diagnosis: str
    warning: str | None = None


@dataclass(frozen=True)
class PlaybookDecision:
    patch: PlaybookPatch | None
    requires_llm: bool
    rung_id: str | None = None
    preflight_result: str | None = None
    skipped_reasons: tuple[str, ...] = ()


@dataclass(frozen=True)
class LockfileHealthResult:
    healthy: bool
    in_sync: bool
    has_linux_native_entries: bool
    missing_from_lock: tuple[str, ...]
    missing_linux_parents: tuple[str, ...]
    reason: str


@dataclass(frozen=True)
class LockfilePreflightResult:
    skip_to_rung_4: bool
    native_parents: tuple[str, ...]
    missing_linux_parents: tuple[str, ...]
    message: str
    rung_order: tuple[Any, ...]


def _replace_apk_with_apt(text: str) -> tuple[str, bool]:
    changed = False

    pkg_map = {
        "build-base": "build-essential",
        "postgresql-dev": "libpq-dev",
        "cairo-dev": "libcairo2-dev",
        "pango-dev": "libpango1.0-dev",
        "jpeg-dev": "libjpeg-dev",
        "giflib-dev": "libgif-dev",
        "zlib-dev": "zlib1g-dev",
        "vips-dev": "libvips-dev",
        "pkgconfig": "pkg-config",
        "openssl-dev": "libssl-dev",
        "sqlite-dev": "libsqlite3-dev",
    }
    known_same = frozenset({
        "python3", "make", "g++", "gcc", "git", "curl", "bash",
        "ca-certificates", "openssl", "ffmpeg", "chromium", "sqlite",
        "tzdata", "nodejs", "npm", "yarn", "jq", "unzip", "tar", "gzip",
        "wget", "openssh-client",
    })
    strip_pkgs = frozenset({"libc6-compat", "musl-dev", "linux-headers"})

    def _repl(match: re.Match[str]) -> str:
        nonlocal changed
        changed = True
        prefix, raw_pkgs = match.group(1), match.group(2)
        tokens = [
            t
            for t in raw_pkgs.split()
            if not t.startswith("-") and t not in strip_pkgs
        ]
        mapped: list[str] = []
        unmapped: list[str] = []
        for t in tokens:
            if t in pkg_map:
                mapped.append(pkg_map[t])
            elif t in known_same:
                mapped.append(t)
            else:
                mapped.append(t)
                unmapped.append(t)
        if not mapped:
            return "# (removed alpine-only packages)"
        comment = f" # unmapped alpine package: {', '.join(unmapped)}" if unmapped else ""
        return (
            f"{prefix}apt-get update && apt-get install -y --no-install-recommends "
            f"{' '.join(mapped)} && rm -rf /var/lib/apt/lists/*{comment}"
        )

    out = _APK_LINE_RE.sub(_repl, text)
    return out, changed


def _detect_all_native_parents(repo_files: dict[str, str], text: str) -> list[tuple[str, str]]:
    """Return deduplicated (parent_pkg, native_tpl) for every native parent in lockfile, package.json, or logs."""
    found: list[tuple[str, str]] = []
    seen_parents: set[str] = set()

    lock_raw = repo_files.get("package-lock.json") or ""
    lock_keys_text = ""
    if lock_raw:
        try:
            lock = json.loads(lock_raw)
            pkgs = lock.get("packages") or {}
            deps = lock.get("dependencies") or {}
            lock_keys_text = "\n".join(list(pkgs.keys()) + list(deps.keys()))
        except Exception:
            lock_keys_text = lock_raw

    pkg_raw = repo_files.get("package.json") or ""
    combined = f"{text or ''}\n{lock_keys_text}\n{pkg_raw}"

    for pattern, parent, native_tpl in _NATIVE_BINARY_MAP:
        if parent not in seen_parents and pattern.search(combined):
            seen_parents.add(parent)
            found.append((parent, native_tpl))
    return found


def _builder_stage_uses_alpine(df: str) -> bool:
    """Determine if the Node builder stage (not a later nginx:alpine runtime stage) uses Alpine."""
    stages: list[tuple[str, list[str]]] = []
    cur_from = ""
    cur_lines: list[str] = []
    for ln in (df or "").splitlines():
        if ln.strip().upper().startswith("FROM "):
            if cur_from or cur_lines:
                stages.append((cur_from, cur_lines))
            cur_from = ln.strip()
            cur_lines = []
        else:
            cur_lines.append(ln)
    if cur_from or cur_lines:
        stages.append((cur_from, cur_lines))

    if not stages:
        return False

    for from_ln, body in stages:
        body_low = "\n".join(body).lower()
        if any(tok in body_low for tok in ("npm ci", "npm install", "npm run build", "vite build", "next build")):
            return "-alpine" in from_ln.lower()
    return "-alpine" in stages[0][0].lower()


# First version of each parent that ships linux-x64 binaries as the packages checked below.
# Older releases (e.g. rollup 2 in Create React App) have none, so their absence means nothing.
_NATIVE_SINCE: dict[str, tuple[int, int, int]] = {
    "rollup": (4, 0, 0),
    "esbuild": (0, 15, 18),
    "sharp": (0, 33, 0),
}


def _predates_native_packages(parent: str, pkgs: dict[str, Any], deps: dict[str, Any]) -> bool:
    """True only when every locked version of `parent` is known to be older than its native packages."""
    since = _NATIVE_SINCE.get(parent)
    if not since:
        return False
    entries = [v for k, v in pkgs.items() if k == f"node_modules/{parent}" or k.endswith(f"/node_modules/{parent}")]
    if not entries:
        # bun.lock keys packages by name, with "name@version" as the first item of each value.
        entries = [
            {"version": str(v[0]).rsplit("@", 1)[-1]}
            for k, v in pkgs.items()
            if (k == parent or k.endswith(f"/{parent}")) and isinstance(v, list) and v
            and str(v[0]).rsplit("@", 1)[0] == parent
        ]
    entries = entries or ([deps[parent]] if parent in deps else [])
    versions = []
    for entry in entries:
        match = re.match(r"(\d+)\.(\d+)\.(\d+)", str((entry or {}).get("version") or ""))
        if not match:
            return False
        versions.append(tuple(int(part) for part in match.groups()))
    return bool(versions) and all(v < since for v in versions)


def preflight_native_lockfile(
    repo_files: dict[str, str],
    *,
    lock_path: str = "package-lock.json",
) -> LockfilePreflightResult:
    """Check if package-lock.json references native parents without matching linux-x64 optional entries."""
    lock_raw = repo_files.get(lock_path) or repo_files.get("package-lock.json") or ""
    if not lock_raw:
        return LockfilePreflightResult(
            skip_to_rung_4=False,
            native_parents=(),
            missing_linux_parents=(),
            message=f"preflight: no lockfile found at '{lock_path}'; using full ladder (1->2->3->4)",
            rung_order=_NATIVE_LADDER,
        )

    parse_note = ""
    all_keys: list[str] = []
    deps: dict[str, Any] = {}
    pkgs: dict[str, Any] = {}
    try:
        cleaned_json = re.sub(r",(\s*[}\]])", r"\1", lock_raw)
        lock = json.loads(cleaned_json)
        pkgs = lock.get("packages") or {}
        deps = lock.get("dependencies") or {}
        all_keys = [k.lower() for k in list(pkgs.keys()) + list(deps.keys())]
        all_keys_joined = "\n".join(all_keys)
    except Exception as exc:
        logger.warning("preflight_native_lockfile: JSON parse failed for '%s': %s; falling back to text scan", lock_path, exc)
        parse_note = f" (JSON parse fallback on '{lock_path}': {type(exc).__name__}: {exc})"
        all_keys_joined = lock_raw.lower()
        all_keys = []

    parent_checks: tuple[tuple[str, tuple[str, ...]], ...] = (
        ("lightningcss", ("lightningcss-linux-x64-",)),
        ("@tailwindcss/oxide", ("@tailwindcss/oxide-linux-x64-",)),
        ("rollup", ("@rollup/rollup-linux-x64-",)),
        ("esbuild", ("@esbuild/linux-x64",)),
        ("@swc/core", ("@swc/core-linux-x64-",)),
        ("sharp", ("@img/sharp-linux-x64", "@img/sharp-linuxmusl-x64")),
    )

    native_parents: list[str] = []
    missing_linux: list[str] = []
    for parent, linux_markers in parent_checks:
        if all_keys:
            has_parent = (
                f"node_modules/{parent}" in all_keys
                or parent in all_keys
                or parent in deps
                or any(k.endswith(f"/{parent}") for k in all_keys)
            )
        else:
            has_parent = f'"node_modules/{parent}"' in all_keys_joined or f'"{parent}"' in all_keys_joined
        if has_parent and not _predates_native_packages(parent, pkgs, deps):
            native_parents.append(parent)
            if not any(marker in all_keys_joined for marker in linux_markers):
                missing_linux.append(parent)

    if missing_linux:
        return LockfilePreflightResult(
            skip_to_rung_4=True,
            native_parents=tuple(native_parents),
            missing_linux_parents=tuple(missing_linux),
            message=(
                f"preflight: '{lock_path}' references native parent(s) [{', '.join(missing_linux)}] "
                f"with no matching linux-x64 optional entries{parse_note} -> skipping rungs 1-2, starting at rung 4 then rung 3"
            ),
            rung_order=(_rung_4_pin_native_binary_nosave, _rung_3_in_container_lockfile_regen),
        )

    return LockfilePreflightResult(
        skip_to_rung_4=False,
        native_parents=tuple(native_parents),
        missing_linux_parents=tuple(missing_linux),
        message=(
            f"preflight: '{lock_path}' check passed (parents={native_parents or ['none']}, "
            f"missing_linux={missing_linux or ['none']}){parse_note} -> using full ladder (1->2->3->4)"
        ),
        rung_order=_NATIVE_LADDER,
    )


def _parse_dockerfile_instructions(df: str) -> list[tuple[int, int, str]]:
    """Parse a Dockerfile into (start_line_idx, end_line_idx_exclusive, joined_instruction)."""
    lines = (df or "").splitlines()
    instructions: list[tuple[int, int, str]] = []
    i = 0
    while i < len(lines):
        stripped = lines[i].strip()
        if not stripped or stripped.startswith("#"):
            i += 1
            continue
        start = i
        parts = [lines[i].rstrip()]
        while parts[-1].endswith("\\") and i + 1 < len(lines):
            parts[-1] = parts[-1][:-1].rstrip()
            i += 1
            parts.append(lines[i].strip())
        instructions.append((start, i + 1, " ".join(p for p in parts if p)))
        i += 1
    return instructions


def _validate_shell_syntax(df: str) -> tuple[bool, str]:
    """Run `sh -n` on every shell-form RUN instruction in a Dockerfile."""
    for _, _, instr in _parse_dockerfile_instructions(df):
        if not instr.upper().startswith("RUN "):
            continue
        cmd = instr[4:].strip()
        if not cmd or cmd.startswith("["):
            continue
        try:
            proc = subprocess.run(
                ["sh", "-n"],
                input=cmd,
                capture_output=True,
                text=True,
                timeout=5,
            )
            if proc.returncode != 0:
                err = (proc.stderr or proc.stdout or f"exit {proc.returncode}").strip()
                return False, f"sh -n failed on '{cmd[:80]}': {err}"
        except Exception as exc:
            return False, f"sh -n error: {exc}"
    return True, ""


def _lockfile_has_package_entry(lock_raw: str, pkg_name: str) -> bool:
    """Return True only if pkg_name is an actual installed entry in package-lock.json (not merely optionalDependencies)."""
    if not lock_raw:
        return False
    low_pkg = pkg_name.lower()
    try:
        lock = json.loads(lock_raw)
        pkgs = lock.get("packages") or {}
        if any(k.lower() == f"node_modules/{low_pkg}" or k.lower().endswith(f"/node_modules/{low_pkg}") for k in pkgs):
            return True
        deps = lock.get("dependencies") or {}
        if any(k.lower() == low_pkg for k in deps):
            return True
        return False
    except Exception:
        low_raw = lock_raw.lower()
        return f'"node_modules/{low_pkg}"' in low_raw


def check_lockfile_health(
    repo_files: dict[str, str],
    *,
    lock_path: str = "package-lock.json",
    pkg_path: str = "package.json",
) -> LockfileHealthResult:
    """Check (1) package.json <-> package-lock.json sync and (2) linux-x64 native binary entries."""
    pkg_raw = repo_files.get(pkg_path) or repo_files.get("package.json") or ""
    lock_raw = repo_files.get(lock_path) or repo_files.get("package-lock.json") or ""

    if not pkg_raw:
        return LockfileHealthResult(
            healthy=True,
            in_sync=True,
            has_linux_native_entries=True,
            missing_from_lock=(),
            missing_linux_parents=(),
            reason="no package.json found",
        )
    if not lock_raw:
        return LockfileHealthResult(
            healthy=False,
            in_sync=False,
            has_linux_native_entries=False,
            missing_from_lock=("(no package-lock.json)",),
            missing_linux_parents=(),
            reason="no package-lock.json committed",
        )

    missing_from_lock: list[str] = []
    in_sync = True
    try:
        pkg = json.loads(pkg_raw)
        lock = json.loads(lock_raw)
        pkgs = lock.get("packages") or {}
        root_entry = pkgs.get("") or {}
        lock_deps = lock.get("dependencies") or {}
        for sec in ("dependencies", "devDependencies", "optionalDependencies"):
            sec_deps = pkg.get(sec) or {}
            root_sec = root_entry.get(sec) or {}
            for dep_name in sec_deps:
                in_root = dep_name in root_sec or dep_name in (root_entry.get("dependencies") or {})
                in_pkgs = f"node_modules/{dep_name}" in pkgs or dep_name in lock_deps
                if not (in_root or in_pkgs):
                    missing_from_lock.append(dep_name)
        if missing_from_lock:
            in_sync = False
    except Exception:
        pass

    pf = preflight_native_lockfile(repo_files, lock_path=lock_path)
    has_linux = len(pf.missing_linux_parents) == 0
    healthy = in_sync and has_linux

    reasons: list[str] = []
    if not in_sync:
        reasons.append(f"out of sync with package.json (missing: {', '.join(missing_from_lock[:5])})")
    if not has_linux:
        reasons.append(f"missing linux-x64 optional entries for: {', '.join(pf.missing_linux_parents)}")
    reason = "; ".join(reasons) if reasons else "lockfile is in sync and includes linux-x64 optional entries"

    return LockfileHealthResult(
        healthy=healthy,
        in_sync=in_sync,
        has_linux_native_entries=has_linux,
        missing_from_lock=tuple(missing_from_lock),
        missing_linux_parents=pf.missing_linux_parents,
        reason=reason,
    )


def detect_node_runtime_and_output(
    comp: dict[str, Any] | None,
    pkg_text: str = "",
    repo_files: dict[str, str] | None = None,
) -> NodeRuntimeSpec:
    """Detect whether a Node project is SSR (TanStack Start/Nitro/Next/Remix/Nuxt/Astro) or static SPA."""
    comp = comp or {}
    fw = str(comp.get("framework") or "").lower()
    all_deps: set[str] = set()
    scripts: dict[str, str] = {}
    if pkg_text:
        try:
            pkg = json.loads(pkg_text)
            for sec in ("dependencies", "devDependencies", "optionalDependencies"):
                all_deps.update(str(k).lower() for k in (pkg.get(sec) or {}).keys())
            scripts = {str(k).lower(): str(v).lower() for k, v in (pkg.get("scripts") or {}).items()}
        except Exception:
            pass

    start_script = scripts.get("start", "")
    build_script = scripts.get("build", "")
    files = repo_files or {}

    # 1. TanStack Start / Nitro / Nuxt -> Node SSR (.output/server/index.mjs)
    if (
        "@tanstack/react-start" in all_deps
        or "@tanstack/start" in all_deps
        or "nitropack" in all_deps
        or "nitro" in all_deps
        or "nuxt" in all_deps
        or ".output/server/index.mjs" in start_script
    ):
        label = "tanstack-start" if any(d.startswith("@tanstack/") for d in all_deps) else ("nuxt" if "nuxt" in all_deps else "nitro")
        return NodeRuntimeSpec(
            runtime="node_ssr",
            output_dir=".output",
            start_command="node .output/server/index.mjs",
            is_static_spa=False,
            framework_label=label,
        )

    # 2. Next.js
    if "next" in all_deps or fw == "nextjs":
        return NodeRuntimeSpec(
            runtime="node_ssr",
            output_dir=".next",
            start_command="npm run start",
            is_static_spa=False,
            framework_label="nextjs",
        )

    # 3. Remix / React Router v7 SSR
    if "@remix-run/node" in all_deps or "@remix-run/serve" in all_deps or "@react-router/serve" in all_deps:
        return NodeRuntimeSpec(
            runtime="node_ssr",
            output_dir="build",
            start_command="npm run start",
            is_static_spa=False,
            framework_label="remix",
        )

    # 4. Astro SSR with Node adapter
    if "astro" in all_deps and "@astrojs/node" in all_deps:
        return NodeRuntimeSpec(
            runtime="node_ssr",
            output_dir="dist",
            start_command="node ./dist/server/entry.mjs",
            is_static_spa=False,
            framework_label="astro-ssr",
        )

    # 5. Create React App (static build/ output)
    if "react-scripts" in all_deps or "react-scripts build" in build_script:
        return NodeRuntimeSpec(
            runtime="static_spa",
            output_dir="build",
            start_command="",
            is_static_spa=True,
            framework_label="cra",
        )

    # 6. Plain Vite / React / Vue / Angular / Svelte SPA
    if fw in ("react", "vite", "vue", "angular", "svelte") or "vite" in all_deps:
        return NodeRuntimeSpec(
            runtime="static_spa",
            output_dir="dist",
            start_command="",
            is_static_spa=True,
            framework_label=fw or "vite",
        )

    return NodeRuntimeSpec(
        runtime="node_server",
        output_dir="",
        start_command="",
        is_static_spa=False,
        framework_label=fw or "node",
    )


def select_package_manager(
    repo_files: dict[str, str],
    *,
    git_recent_lockfile: str | None = None,
    lock_prefix: str = "",
) -> PackageManagerSelection:
    """Choose the active package manager when multiple lockfiles exist."""
    def _get(name: str) -> str:
        p = f"{lock_prefix}/{name}" if lock_prefix else name
        return repo_files.get(p) or repo_files.get(name) or ""

    has_bun = bool(_get("bun.lock") or _get("bun.lockb"))
    bun_file = "bun.lock" if _get("bun.lock") else ("bun.lockb" if _get("bun.lockb") else None)
    has_pnpm = bool(_get("pnpm-lock.yaml"))
    has_yarn = bool(_get("yarn.lock"))
    has_npm = bool(_get("package-lock.json"))

    pkg_raw = _get("package.json")
    pkg_mgr_field = ""
    if pkg_raw:
        try:
            pkg_mgr_field = str(json.loads(pkg_raw).get("packageManager") or "").lower()
        except Exception:
            pass

    if pkg_mgr_field.startswith("bun@") and has_bun:
        return PackageManagerSelection("bun", bun_file, True, f"packageManager={pkg_mgr_field} with {bun_file}")
    if pkg_mgr_field.startswith("pnpm@") and has_pnpm:
        return PackageManagerSelection("pnpm", "pnpm-lock.yaml", True, f"packageManager={pkg_mgr_field}")
    if pkg_mgr_field.startswith("yarn@") and has_yarn:
        return PackageManagerSelection("yarn", "yarn.lock", True, f"packageManager={pkg_mgr_field}")
    if pkg_mgr_field.startswith("npm@") and has_npm:
        lh = check_lockfile_health(repo_files, lock_path=f"{lock_prefix}/package-lock.json" if lock_prefix else "package-lock.json")
        return PackageManagerSelection("npm", "package-lock.json", lh.healthy, f"packageManager={pkg_mgr_field}; {lh.reason}")

    # Check git-most-recent lockfile if provided
    if git_recent_lockfile:
        base = git_recent_lockfile.rsplit("/", 1)[-1]
        if base in ("bun.lock", "bun.lockb") and has_bun:
            return PackageManagerSelection("bun", base, True, f"most recently updated lockfile in git ({base})")
        if base == "pnpm-lock.yaml" and has_pnpm:
            return PackageManagerSelection("pnpm", base, True, f"most recently updated lockfile in git ({base})")
        if base == "yarn.lock" and has_yarn:
            return PackageManagerSelection("yarn", base, True, f"most recently updated lockfile in git ({base})")

    # If both package-lock.json and bun.lock exist, check if package-lock.json is stale/unhealthy
    bun_healthy = True
    if bun_file == "bun.lock":
        bun_pf = preflight_native_lockfile(repo_files, lock_path=f"{lock_prefix}/bun.lock" if lock_prefix else "bun.lock")
        if bun_pf.missing_linux_parents:
            bun_healthy = False

    if has_npm:
        lh = check_lockfile_health(repo_files, lock_path=f"{lock_prefix}/package-lock.json" if lock_prefix else "package-lock.json")
        if not lh.healthy and has_bun:
            return PackageManagerSelection(
                "bun",
                bun_file,
                bun_healthy,
                f"package-lock.json is stale/unhealthy ({lh.reason}); chose {bun_file} instead",
            )
        if not lh.healthy and has_pnpm:
            return PackageManagerSelection("pnpm", "pnpm-lock.yaml", True, f"package-lock.json unhealthy ({lh.reason}); chose pnpm-lock.yaml")
        if not lh.healthy and has_yarn:
            return PackageManagerSelection("yarn", "yarn.lock", True, f"package-lock.json unhealthy ({lh.reason}); chose yarn.lock")
        return PackageManagerSelection("npm", "package-lock.json", lh.healthy, f"package-lock.json: {lh.reason}")

    if has_bun:
        return PackageManagerSelection("bun", bun_file, bun_healthy, f"detected {bun_file}")
    if has_pnpm:
        return PackageManagerSelection("pnpm", "pnpm-lock.yaml", True, "detected pnpm-lock.yaml")
    if has_yarn:
        return PackageManagerSelection("yarn", "yarn.lock", True, "detected yarn.lock")
    return PackageManagerSelection("npm", None, False, "no lockfile found; using npm install --include=optional")


def _extract_pkg_version(parent_pkg: str, repo_files: dict[str, str], logs_text: str) -> str | None:
    # 1. Check `npm ls` style output in logs: `lightningcss@1.29.2`
    m_log = re.search(rf"{re.escape(parent_pkg)}@(\d+\.\d+\.\d+)", logs_text or "")
    if m_log:
        return m_log.group(1)

    # 2. Check package-lock.json
    lock_raw = repo_files.get("package-lock.json") or ""
    if lock_raw:
        try:
            lock = json.loads(lock_raw)
            pkgs = lock.get("packages") or {}
            node_mod = pkgs.get(f"node_modules/{parent_pkg}") or {}
            if isinstance(node_mod, dict) and node_mod.get("version"):
                return str(node_mod["version"])
            deps = lock.get("dependencies") or {}
            if isinstance(deps.get(parent_pkg), dict) and deps[parent_pkg].get("version"):
                return str(deps[parent_pkg]["version"])
        except Exception:
            pass

    # 3. Check package.json
    pkg_raw = repo_files.get("package.json") or ""
    if pkg_raw:
        try:
            pkg = json.loads(pkg_raw)
            for sec in ("dependencies", "devDependencies", "optionalDependencies"):
                ver = (pkg.get(sec) or {}).get(parent_pkg)
                if isinstance(ver, str):
                    clean = re.sub(r"^[\^~>=<=\s]+", "", ver).strip()
                    if re.match(r"^\d+\.\d+\.\d+", clean):
                        return clean
        except Exception:
            pass
    return None


def _rung_1_slim_and_npm11(repo_files: dict[str, str], ctx: PlaybookContext) -> PlaybookPatch | None:
    df = repo_files.get(ctx.dockerfile_path) or ""
    if not df:
        return None
    patched = df
    reasons: list[str] = []

    # Switch -alpine or Node < 20 base images to node:22-slim (Node >= 20.17 required by npm@11.6.0)
    def _upgrade_from(m: re.Match[str]) -> str:
        prefix, img, ver = m.group(1), m.group(2), m.group(3)
        full_tok = m.group(0)
        is_alpine = "-alpine" in full_tok.lower()
        major = 22
        try:
            major = int(ver.split(".")[0])
        except ValueError:
            major = 22
        if is_alpine or major < 20:
            target_major = 22 if major < 20 else major
            return f"{prefix}{img}:{target_major}-slim"
        return full_tok

    new_df = _ALPINE_OR_OLD_NODE_FROM_RE.sub(_upgrade_from, patched)
    if new_df != patched:
        patched = new_df
        reasons.append("switched base image to Debian -slim (glibc, Node >= 20)")

    patched_apt, apt_changed = _replace_apk_with_apt(patched)
    if apt_changed:
        patched = patched_apt
        reasons.append("converted apk add to apt-get")

    # Add `RUN npm install -g npm@11.6.0` before the install step if missing
    if "npm@11.6.0" not in patched and ("npm ci" in patched or "npm install" in patched):
        lines = patched.splitlines()
        install_idx = next(
            (i for i, ln in enumerate(lines) if "npm ci" in ln or "npm install" in ln),
            None,
        )
        if install_idx is not None:
            lines.insert(install_idx, "RUN npm install -g npm@11.6.0")
            patched = "\n".join(lines) + ("\n" if df.endswith("\n") else "")
            reasons.append("upgraded npm to 11.6.0")

    # Ensure npm ci preserves lockfile and includes optional dependencies
    if "npm ci" in patched and "--include=optional" not in patched:
        patched = _NPM_CI_RE.sub(r"npm ci --include=optional --no-audit --no-fund\1", patched)
        reasons.append("enabled --include=optional on npm ci")

    # Add cheap diagnostic `RUN npm ls <pkg> || true` after install layer
    parents_info = _detect_all_native_parents(repo_files, f"{ctx.failure_summary}\n{ctx.logs_text}")
    if parents_info:
        parent_pkg, _ = parents_info[0]
        diag_cmd = f"RUN npm ls {parent_pkg} || true"
        if diag_cmd not in patched and ("npm ci" in patched or "npm install" in patched):
            lines = patched.splitlines()
            install_idx = next(
                (i for i, ln in enumerate(lines) if "npm ci" in ln or ("npm install" in ln and "-g npm@" not in ln)),
                None,
            )
            if install_idx is not None:
                lines.insert(install_idx + 1, diag_cmd)
                patched = "\n".join(lines) + ("\n" if df.endswith("\n") else "")
                reasons.append(f"added diagnostic npm ls {parent_pkg}")

    if patched == df:
        return None
    return PlaybookPatch(
        rung_id="rung_1_slim_and_npm11",
        file_updates={ctx.dockerfile_path: patched},
        diagnosis="; ".join(reasons) or "applied -slim + npm@11.6.0 + --include=optional",
    )


def _rung_2_dockerignore_and_copy_order(repo_files: dict[str, str], ctx: PlaybookContext) -> PlaybookPatch | None:
    updates: dict[str, str] = {}
    reasons: list[str] = []

    # 1. Create or repair .dockerignore
    di = repo_files.get(ctx.dockerignore_path) or ""
    existing_lines = [ln.strip() for ln in di.splitlines() if ln.strip()]
    missing = [e for e in _REQUIRED_DOCKERIGNORE_ENTRIES if e not in existing_lines]
    if missing or not di.strip():
        merged = list(existing_lines) + missing
        updates[ctx.dockerignore_path] = "\n".join(merged) + "\n"
        reasons.append(f"repaired {ctx.dockerignore_path} (excluded {', '.join(missing)})")

    # 2. Reorder Dockerfile so COPY package*.json + install runs BEFORE COPY . .
    df = repo_files.get(ctx.dockerfile_path) or ""
    if df:
        lines = df.splitlines()
        copy_all_idx = next(
            (i for i, ln in enumerate(lines) if re.match(r"^\s*COPY\s+\.\s+\.", ln)),
            None,
        )
        install_idx = next(
            (i for i, ln in enumerate(lines) if ("npm ci" in ln or ("npm install" in ln and "-g npm@" not in ln))),
            None,
        )
        if copy_all_idx is not None and install_idx is not None and copy_all_idx < install_idx:
            install_line = lines.pop(install_idx)
            # Re-find copy_all_idx (unchanged since copy_all_idx < install_idx)
            lines.insert(copy_all_idx, "COPY package.json package-lock.json* yarn.lock* pnpm-lock.yaml* ./")
            lines.insert(copy_all_idx + 1, install_line)
            new_df = "\n".join(lines) + ("\n" if df.endswith("\n") else "")
            if new_df != df:
                updates[ctx.dockerfile_path] = new_df
                reasons.append("reordered Dockerfile to install dependencies before COPY . .")

    if not updates:
        return None
    return PlaybookPatch(
        rung_id="rung_2_dockerignore_and_copy_order",
        file_updates=updates,
        diagnosis="; ".join(reasons),
    )


def _rung_3_in_container_lockfile_regen(repo_files: dict[str, str], ctx: PlaybookContext) -> PlaybookPatch | None:
    df = repo_files.get(ctx.dockerfile_path) or ""
    if not df:
        return None
    lines = df.splitlines()
    instructions = _parse_dockerfile_instructions(df)
    target_span: tuple[int, int] | None = None
    for start, end, instr in instructions:
        if not instr.upper().startswith("RUN "):
            continue
        cmd = instr[4:].strip()
        if "npm ci" in cmd or ("npm install" in cmd and "-g npm@" not in cmd and "--no-save" not in cmd):
            target_span = (start, end)
            break
    if target_span is None:
        return None

    start, end = target_span
    replacement_line = "RUN rm -f package-lock.json && npm install --include=optional --no-audit --no-fund"
    if "\n".join(lines[start:end]).strip() == replacement_line:
        return None
    new_lines = lines[:start] + [replacement_line] + lines[end:]
    patched = "\n".join(new_lines) + ("\n" if df.endswith("\n") else "")
    return PlaybookPatch(
        rung_id="rung_3_in_container_lockfile_regen",
        file_updates={ctx.dockerfile_path: patched},
        diagnosis="replaced dependency-install RUN instruction with clean in-container lockfile regeneration",
        warning="Lockfile regenerated in-container; dependency versions may differ from your committed lockfile.",
    )


def _rung_4_pin_native_binary_nosave(repo_files: dict[str, str], ctx: PlaybookContext) -> PlaybookPatch | None:
    df = repo_files.get(ctx.dockerfile_path) or ""
    if not df:
        return None
    combined_logs = f"{ctx.failure_summary}\n{ctx.logs_text}"
    parents = _detect_all_native_parents(repo_files, combined_logs)
    if not parents:
        return None
    is_alpine = _builder_stage_uses_alpine(df)
    libc = "musl" if is_alpine else "gnu"
    lock_raw = repo_files.get("package-lock.json") or ""

    specs: list[str] = []
    for parent_pkg, native_tpl in parents:
        if parent_pkg == "sharp" and libc == "musl":
            native_pkg = "@img/sharp-linuxmusl-x64"
        else:
            native_pkg = native_tpl.format(libc=libc)
        if native_pkg in df:
            continue
        # Only skip if lockfile actually has the installed node_modules/<native_pkg> entry
        # AND the failure logs aren't explicitly reporting that exact binary missing.
        explicitly_missing_in_log = (
            native_pkg.lower() in combined_logs.lower()
            or native_pkg.replace("-linux-", ".linux-").lower() in combined_logs.lower()
        )
        if not explicitly_missing_in_log and _lockfile_has_package_entry(lock_raw, native_pkg):
            continue
        ver = _extract_pkg_version(parent_pkg, repo_files, ctx.logs_text)
        specs.append(f"{native_pkg}@{ver}" if ver else native_pkg)

    if not specs:
        return None

    lines = df.splitlines()
    combined_low = combined_logs.lower()
    failed_during_install = (
        "edgesout" in combined_low
        or ("npm ci" in combined_low and "npm run build" not in combined_low and "vite build" not in combined_low)
        or ("npm install" in combined_low and "npm run build" not in combined_low and "vite build" not in combined_low)
    )
    joined_specs = " ".join(specs)
    pin_cmd = f"RUN npm install --no-save --include=optional {joined_specs}"

    if failed_during_install:
        install_idx = next(
            (i for i, ln in enumerate(lines) if "npm ci" in ln or ("npm install" in ln and "-g npm@" not in ln and "--no-save" not in ln)),
            None,
        )
        if install_idx is not None:
            if "npm@11.6.0" not in df:
                lines.insert(install_idx, "RUN npm install -g npm@11.6.0")
                install_idx += 1
            lines.insert(install_idx, pin_cmd)
            patched = "\n".join(lines) + ("\n" if df.endswith("\n") else "")
            return PlaybookPatch(
                rung_id="rung_4_pin_native_binary_nosave",
                file_updates={ctx.dockerfile_path: patched},
                diagnosis=f"pinned {joined_specs} before failing install step in Dockerfile",
            )

    build_idx = next(
        (i for i, ln in enumerate(lines) if "npm run build" in ln or "vite build" in ln or "next build" in ln),
        None,
    )
    if build_idx is None:
        return None
    lines.insert(build_idx, pin_cmd)
    patched = "\n".join(lines) + ("\n" if df.endswith("\n") else "")
    return PlaybookPatch(
        rung_id="rung_4_pin_native_binary_nosave",
        file_updates={ctx.dockerfile_path: patched},
        diagnosis=f"pinned {joined_specs} via npm install --no-save --include=optional in Dockerfile",
    )


def _rung_fix_build_output_dir(repo_files: dict[str, str], ctx: PlaybookContext) -> PlaybookPatch | None:
    """Repair BUILD_OUTPUT_DIR_MISSING by switching nginx->Node SSR (.output) or fixing COPY output dir."""
    df = repo_files.get(ctx.dockerfile_path) or ""
    if not df:
        return None
    pkg_text = repo_files.get("package.json") or ""
    rt = detect_node_runtime_and_output({}, pkg_text, repo_files)
    builder_dirs = set(ctx.builder_output_dirs or ())

    # Case 1: SSR output (.output/server/index.mjs) -> replace nginx static final stage with Node 22 runtime
    if rt.output_dir == ".output" or ".output" in builder_dirs or ".output/server/index.mjs" in builder_dirs:
        lines = df.splitlines()
        nginx_idx = next(
            (i for i, ln in enumerate(lines) if re.match(r"^\s*FROM\s+nginx", ln, re.IGNORECASE)),
            None,
        )
        if nginx_idx is not None:
            new_final_stage = [
                "FROM node:22-slim",
                "WORKDIR /app",
                "COPY --from=builder /app/.output ./.output",
                "ENV NODE_ENV=production",
                "ENV PORT=3000",
                "ENV HOST=0.0.0.0",
                'ENV HOSTNAME="0.0.0.0"',
                "EXPOSE 3000",
                'CMD ["node", ".output/server/index.mjs"]',
            ]
            patched = "\n".join(lines[:nginx_idx] + new_final_stage) + "\n"
            if patched != df:
                return PlaybookPatch(
                    rung_id="rung_fix_build_output_dir",
                    file_updates={ctx.dockerfile_path: patched},
                    diagnosis="switched final stage from nginx:alpine to node:22-slim serving .output/server/index.mjs",
                )

    # Case 2: Static SPA with different output directory (e.g. build or out instead of dist)
    target_dir = None
    for candidate in ("build", "out", "dist", ".output/public"):
        if candidate in builder_dirs:
            target_dir = candidate
            break
    if not target_dir and rt.output_dir and rt.output_dir != "dist":
        target_dir = rt.output_dir
    if target_dir:
        patched = re.sub(
            r"(COPY\s+--from=\S+\s+/app/)(?:dist|build|out)(\s+)",
            rf"\g<1>{target_dir}\g<2>",
            df,
        )
        if patched != df:
            return PlaybookPatch(
                rung_id="rung_fix_build_output_dir",
                file_updates={ctx.dockerfile_path: patched},
                diagnosis=f"updated COPY --from=builder output directory to /app/{target_dir}",
            )
    return None


def _rung_upgrade_node_for_npm(repo_files: dict[str, str], ctx: PlaybookContext) -> PlaybookPatch | None:
    df = repo_files.get(ctx.dockerfile_path) or ""
    if not df:
        return None
    patched = _ALPINE_OR_OLD_NODE_FROM_RE.sub(r"\1\2:22-slim", df)
    if patched == df:
        return None
    return PlaybookPatch(
        rung_id="rung_upgrade_node_22_slim",
        file_updates={ctx.dockerfile_path: patched},
        diagnosis="upgraded Node base image to node:22-slim for npm@11.6.0 engine compatibility",
    )


_NATIVE_LADDER = (
    _rung_1_slim_and_npm11,
    _rung_2_dockerignore_and_copy_order,
    _rung_3_in_container_lockfile_regen,
    _rung_4_pin_native_binary_nosave,
)

PLAYBOOK_REGISTRY: dict[FailureClass, tuple[Any, ...]] = {
    FailureClass.NATIVE_BINARY_MISMATCH: _NATIVE_LADDER,
    FailureClass.PACKAGE_MANAGER_INTERNAL_ERROR: _NATIVE_LADDER,
    FailureClass.LOCKFILE_ERROR: (_rung_3_in_container_lockfile_regen,),
    FailureClass.BUILD_OUTPUT_DIR_MISSING: (_rung_fix_build_output_dir,),
    FailureClass.NPM_ENGINE_MISMATCH: (_rung_upgrade_node_for_npm,),
}


def select_playbook_step(
    repo_files: dict[str, str],
    ctx: PlaybookContext,
) -> PlaybookDecision:
    """Select the next untried deterministic rung for the failure category, or fall back to LLM."""
    preflight_msg: str | None = None
    if ctx.failure_class == FailureClass.NATIVE_BINARY_MISMATCH:
        df_dir = ctx.dockerfile_path.rsplit("/", 1)[0] if "/" in ctx.dockerfile_path else ""
        lock_path = f"{df_dir}/package-lock.json" if df_dir else "package-lock.json"
        preflight = preflight_native_lockfile(repo_files, lock_path=lock_path)
        rungs = preflight.rung_order
        preflight_msg = preflight.message
    else:
        rungs = PLAYBOOK_REGISTRY.get(ctx.failure_class, ())

    skipped_reasons: list[str] = []
    for rung_fn in rungs:
        # Derive rung_id deterministically from function name (strip leading _)
        rung_id = rung_fn.__name__.lstrip("_")
        if (ctx.failure_class.value, rung_id) in ctx.attempted_rungs:
            continue
        patch = rung_fn(repo_files, ctx)
        if patch is None:
            skipped_reasons.append(f"{rung_id}: no-op (not applicable or already satisfied)")
            continue
        # Validate shell syntax on any patched Dockerfile before accepting
        if ctx.dockerfile_path in patch.file_updates:
            ok, err = _validate_shell_syntax(patch.file_updates[ctx.dockerfile_path])
            if not ok:
                logger.warning("Playbook %s rejected by sh -n syntax check: %s", rung_id, err)
                skipped_reasons.append(f"{rung_id}: rejected ({err})")
                continue
        return PlaybookDecision(
            patch=patch,
            requires_llm=False,
            rung_id=patch.rung_id,
            preflight_result=preflight_msg,
            skipped_reasons=tuple(skipped_reasons),
        )
    # Deterministic rungs exhausted (or none defined for this category) -> hand to LLM
    return PlaybookDecision(
        patch=None,
        requires_llm=True,
        rung_id=None,
        preflight_result=preflight_msg,
        skipped_reasons=tuple(skipped_reasons),
    )


# ---------------------------------------------------------------------------
# Database & Session Secret Detection (none | external-configured | needs-provision | ambiguous)
# ---------------------------------------------------------------------------

_DB_ENV_KEYS = ("DATABASE_URL", "POSTGRES_URL", "POSTGRES_HOST", "MONGODB_URI", "REDIS_URL")
_ORM_DEPS = (
    "prisma",
    "@prisma/client",
    "pg",
    "postgres",
    "mysql2",
    "mongoose",
    "typeorm",
    "sequelize",
    "drizzle-orm",
    "sqlalchemy",
    "psycopg2",
    "asyncpg",
    "pymongo",
)


def detect_database_need(
    analysis: dict[str, Any] | None = None,
    repo_files: dict[str, str] | None = None,
) -> str:
    """Classify repository database need as: none | external-configured | needs-provision | ambiguous."""
    files = repo_files or {}
    an = analysis or {}

    # 1. Explicit user/analysis DB mode
    db_mode = an.get("_db_mode")
    if db_mode == "external":
        return "external-configured"
    if db_mode == "provisioned":
        return "needs-provision"

    # 2. Scanner database detection
    if (an.get("database") or {}).get("detected"):
        return "ambiguous"

    # 3. Prisma schema
    if any(p.endswith("schema.prisma") for p in files):
        return "needs-provision"

    # 4. Docker Compose DB services
    for name in ("docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml"):
        dc = (files.get(name) or "").lower()
        if any(svc in dc for svc in ("postgres", "mysql", "mongo", "redis")):
            return "needs-provision"

    # 5. ORM / driver dependencies in package.json or requirements.txt
    pkg_raw = (files.get("package.json") or "").lower()
    req_raw = (files.get("requirements.txt") or "").lower()
    if any(f'"{dep}"' in pkg_raw for dep in _ORM_DEPS) or any(dep in req_raw for dep in _ORM_DEPS):
        return "ambiguous"

    # 6. .env / .env.example keys or code usage
    env_text = "\n".join(
        files.get(k) or "" for k in (".env", ".env.example", ".env.local") if k in files
    )
    if any(k in env_text for k in _DB_ENV_KEYS):
        if re.search(r"^DATABASE_URL=.+", files.get(".env") or "", re.MULTILINE):
            return "external-configured"
        return "ambiguous"

    req_vars = [
        str(v.get("key") or "")
        for v in (an.get("environment") or {}).get("required_variables", [])
        if isinstance(v, dict)
    ]
    if any(k in _DB_ENV_KEYS for k in req_vars):
        return "ambiguous"

    return "none"


def detect_session_secret_need(
    analysis: dict[str, Any] | None = None,
    repo_files: dict[str, str] | None = None,
) -> bool:
    """Return True only if the repository explicitly references SESSION_SECRET."""
    files = repo_files or {}
    an = analysis or {}
    req_vars = [
        str(v.get("key") or "")
        for v in (an.get("environment") or {}).get("required_variables", [])
        if isinstance(v, dict)
    ]
    if "SESSION_SECRET" in req_vars:
        return True
    for content in files.values():
        if "SESSION_SECRET" in (content or ""):
            return True
    return False
