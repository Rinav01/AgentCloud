"""Import path correction: right suggestions, no false warnings, and an honest build log."""

from __future__ import annotations

import asyncio
import json
import types

import pytest

import deployment_services
from agent.sandbox_tools import SandboxTools
from import_case_check import SANDBOX_SCRIPT, fix_case_mismatches, scan_imports


def project(root, files):
    for name, text in files.items():
        (root / name).parent.mkdir(parents=True, exist_ok=True)
        (root / name).write_text(text)
    return str(root)


@pytest.mark.parametrize("written, on_disk, expected", [
    ("./Foo.js", "foo.ts", "./foo.js"),
    ("./Foo.js", "foo.tsx", "./foo.js"),
    ("./Foo.jsx", "foo.tsx", "./foo.jsx"),
    ("./Foo.js", "foo.js", "./foo.js"),
    ("./Foo", "foo.tsx", "./foo"),
    ("./Types", "types.d.ts", "./types"),
    ("./components", "Components/index.ts", "./Components"),
    ("../src/Lib/Util", "lib/util.ts", "../src/lib/util"),
    ("./Icon.svg?raw", "icon.svg", "./icon.svg?raw"),
    ("./.Config/x", ".config/x.ts", "./.config/x"),
])
def test_correction_keeps_the_way_the_import_was_written(tmp_path, written, on_disk, expected):
    root = project(tmp_path, {"src/main.ts": f'import x from "{written}";\n', f"src/{on_disk}": ""})
    assert [i["suggested"] for i in fix_case_mismatches(root)] == [expected]
    assert (tmp_path / "src/main.ts").read_text() == f'import x from "{expected}";\n'
    assert scan_imports(root) == [], "the corrected import must resolve"


@pytest.mark.parametrize("written, on_disk, expected", [
    ("./Variables", "_variables.scss", "./variables"),
    ("./Theme", "theme/_index.scss", "./theme"),
])
def test_sass_partials_are_corrected_without_the_underscore(tmp_path, written, on_disk, expected):
    root = project(tmp_path, {"main.scss": f'@import "{written}";\n', on_disk: ""})
    assert [i["suggested"] for i in fix_case_mismatches(root)] == [expected]
    assert scan_imports(root) == []


@pytest.mark.parametrize("files", [
    {"main.scss": '@import "./variables";', "_variables.scss": ""},
    {"main.scss": '@import "./theme";', "theme/_index.scss": ""},
    {"a.ts": 'import type { T } from "./types";', "types.d.ts": ""},
    {"a.ts": 'import type { T } from "./types.js";', "types.d.ts": ""},
    {"next-env.d.ts": 'import "./.next/types/routes.d.ts";'},
])
def test_valid_projects_get_no_warning(tmp_path, files):
    assert scan_imports(project(tmp_path, files)) == []


def test_an_underscore_file_is_only_a_match_in_sass(tmp_path):
    root = project(tmp_path, {"a.js": 'import "./util";', "_util.js": ""})
    assert [i.get("missing") for i in scan_imports(root)] == [True]


def test_missing_files_do_not_hide_wrong_case(tmp_path):
    root = project(tmp_path, {"a.js": "".join(f'import "./gone{i}";\n' for i in range(80)) + 'import "./Foo";\n', "foo.js": ""})
    issues = scan_imports(root)
    assert [i["suggested"] for i in issues if "suggested" in i] == ["./foo"]
    assert 0 < sum(1 for i in issues if i.get("missing")) <= 20


def test_script_fits_the_sandbox_argument_limit():
    assert len(SANDBOX_SCRIPT) < 8_192, "docker-tester refuses longer arguments (MAX_ARG_CHARS)"


@pytest.mark.parametrize("reply, expected", [
    ({"exit_code": 0, "stdout": json.dumps([{"file": "a.js", "line": 1, "import": "./foo", "suggested": "./Foo"}]) + "\n"},
     ["Corrected import case in a.js:1: './foo' -> './Foo'"]),
    ({"exit_code": 0, "stdout": "[]\n"}, []),
    ({"exit_code": 1, "stdout": "", "stderr": "Traceback\nPermissionError: read-only"}, ["PermissionError: read-only"]),
])
def test_build_log_reports_what_happened(monkeypatch, reply, expected):
    monkeypatch.setattr(SandboxTools, "_request", lambda self, method, path, **kwargs: reply)
    logs: list[str] = []
    services = types.SimpleNamespace(
        client=types.SimpleNamespace(base_url="http://sandbox.invalid"),
        _log=lambda deployment_id, message, level="INFO": logs.append(message),
    )
    fix = deployment_services.AgentCloudDeploymentServices._fix_import_case
    asyncio.run(fix(services, types.SimpleNamespace(id="d1"), "sbx-1"))
    assert len(logs) == len(expected)
    assert all(text in line for text, line in zip(expected, logs))
