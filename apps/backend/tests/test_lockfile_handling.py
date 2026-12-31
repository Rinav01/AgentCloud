"""A healthy committed lockfile must never be thrown away on a wrong guess."""
import json

import pytest

from deployment_services import _build_default_dockerfile, _should_try_lockfile_first
from playbooks import _validate_shell_syntax, check_lockfile_health, select_package_manager

PKG = json.dumps({"name": "a", "dependencies": {"react-scripts": "5.0.1"}, "scripts": {"build": "react-scripts build"}})


def _lock(name: str, version: str) -> str:
    return json.dumps({"lockfileVersion": 3, "packages": {
        "": {"dependencies": {"react-scripts": "5.0.1"}},
        "node_modules/react-scripts": {"version": "5.0.1"},
        f"node_modules/{name}": {"version": version},
    }})


@pytest.mark.parametrize("name, version, healthy", [
    ("rollup", "2.79.1", True), ("rollup", "3.29.4", True), ("rollup", "4.0.0", False),
    ("esbuild", "0.14.54", True), ("esbuild", "0.15.18", False),
    ("sharp", "0.32.6", True), ("sharp", "0.33.0", False),
])
def test_linux_binaries_are_only_required_from_the_version_that_ships_them(name, version, healthy):
    files = {"package.json": PKG, "package-lock.json": _lock(name, version)}
    assert check_lockfile_health(files).healthy is healthy


def _df(**kwargs) -> str:
    return _build_default_dockerfile(
        {}, is_node=True, pkg_text=kwargs.pop("pkg_text", PKG), include_database_url=False,
        include_session_secret=False, lockfile_healthy=False, **kwargs
    )


@pytest.mark.parametrize("has_prisma", [False, True])
def test_suspect_lockfile_is_used_first_and_regenerated_only_on_failure(has_prisma):
    df = _df(lockfile_try_first=True, has_prisma=has_prisma)
    assert "npm ci --include=optional" in df
    assert "npm run build || (" in df
    assert "RUN rm -f package-lock.json" not in df
    build_step = next(line for line in df.splitlines() if line.startswith("RUN npm run build || ("))
    assert ("npx --no-install prisma generate" in build_step) is has_prisma
    ok, err = _validate_shell_syntax(df)
    assert ok, err


def test_bun_lockfile_with_old_rollup_is_healthy():
    lock = json.dumps({"lockfileVersion": 1, "packages": {"rollup": ["rollup@2.79.1", "", {}, "sha"]}})
    assert select_package_manager({"package.json": PKG, "bun.lock": lock}).healthy


@pytest.mark.parametrize("build_script, in_sync, try_first", [
    (True, True, True), (True, False, True), (False, False, True), (False, True, False),
])
def test_when_a_flagged_lockfile_is_tried_first(build_script, in_sync, try_first):
    deps = {"react-scripts": "5.0.1"} if in_sync else {"react-scripts": "5.0.1", "left-pad": "1.3.0"}
    pkg = json.dumps({"dependencies": deps, "scripts": {"build": "x"} if build_script else {}})
    files = {"package.json": pkg, "package-lock.json": _lock("rollup", "4.0.0")}
    assert _should_try_lockfile_first(files, select_package_manager(files)) is try_first


def test_no_lockfile_means_nothing_to_try():
    files = {"package.json": PKG}
    assert _should_try_lockfile_first(files, select_package_manager(files)) is False


def test_bun_suspect_lockfile_is_used_first():
    df = _df(lockfile_try_first=True, package_manager="bun")
    assert "bun install --frozen-lockfile || (" in df and "bun run build || (" in df
    ok, err = _validate_shell_syntax(df)
    assert ok, err


@pytest.mark.parametrize("package_manager, install", [("npm", "npm ci"), ("bun", "bun install --frozen-lockfile")])
def test_healthy_lockfile_falls_back_only_when_install_fails(package_manager, install):
    df = _build_default_dockerfile(
        {}, is_node=True, pkg_text=PKG, include_database_url=False, include_session_secret=False,
        lockfile_healthy=True, lockfile_try_first=True, package_manager=package_manager,
    )
    assert install in df and "Install failed with the committed lockfile" in df
    assert "Build failed with the committed lockfile" not in df
    ok, err = _validate_shell_syntax(df)
    assert ok, err


@pytest.mark.parametrize("package_manager, lockfile", [("pnpm", "pnpm-lock.yaml"), ("yarn", "yarn.lock")])
def test_pnpm_and_yarn_lockfiles_are_regenerated_when_install_fails(package_manager, lockfile):
    files = {"package.json": PKG, lockfile: "x"}
    assert _should_try_lockfile_first(files, select_package_manager(files)) is True
    df = _df(lockfile_try_first=True, package_manager=package_manager)
    assert f"{package_manager} install --frozen-lockfile || (" in df
    assert f"rm -rf node_modules {lockfile}" in df
    ok, err = _validate_shell_syntax(df)
    assert ok, err


@pytest.mark.parametrize("has_prisma", [False, True])
def test_openssl_is_installed_only_for_prisma_apps(has_prisma):
    assert ("openssl" in _df(has_prisma=has_prisma)) is has_prisma


@pytest.mark.parametrize("try_first", [False, True])
def test_pnpm_runs_dependency_build_scripts(try_first):
    df = _df(lockfile_try_first=try_first, package_manager="pnpm")
    assert df.index("dangerously_allow_all_builds=true") < df.index("pnpm install")


@pytest.mark.parametrize("pkg, pinned", [
    (PKG, True),
    ('{"dependencies": {"react-scripts": "5.0.1", "typescript": "4.9.5"}, "scripts": {"build": "x"}}', False),
    ('{"devDependencies": {"vite": "6"}, "scripts": {"build": "x"}}', False),
])
def test_react_scripts_apps_without_typescript_are_held_to_a_version_it_supports(pkg, pinned):
    df = _build_default_dockerfile({}, is_node=True, pkg_text=pkg, include_database_url=False, include_session_secret=False)
    assert ("typescript@4.9.5" in df) is pinned
    ok, err = _validate_shell_syntax(df)
    assert ok, err


@pytest.mark.parametrize("start_command", [None, "npm start", "npm run start"])
def test_bun_apps_are_not_started_with_npm(start_command):
    df = _build_default_dockerfile(
        {}, is_node=True, pkg_text='{"scripts": {"start": "node s.js"}}', package_manager="bun",
        start_command=start_command, include_database_url=False, include_session_secret=False,
    )
    assert 'CMD ["sh", "-c", "bun run start"]' in df
