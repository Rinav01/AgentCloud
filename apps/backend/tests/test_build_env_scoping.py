import os
import subprocess
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from deployment_services import _build_default_dockerfile, _build_inline_run_env  # noqa: E402
from import_case_check import SANDBOX_SCRIPT, case_issue_dicts, find_case_mismatches  # noqa: E402
from secret_catalog import detect_public_secret_vars  # noqa: E402


def test_public_values_not_overridden_by_placeholder():
    env = _build_inline_run_env(["VITE_FIREBASE_API_KEY", "SERVER_PORT"], skip_keys={"VITE_FIREBASE_API_KEY"})
    assert "VITE_FIREBASE_API_KEY" not in env
    assert 'SERVER_PORT="build-placeholder-value"' in env


def test_spa_dockerfile_uses_real_public_value_and_has_guard():
    df = _build_default_dockerfile(
        {"framework": "vite"},
        is_node=True,
        extra_env={"VITE_FIREBASE_API_KEY": "AIzaREAL"},
        build_env_keys=["VITE_FIREBASE_API_KEY", "VITE_OPENAI_API_KEY"],
        pkg_text='{"scripts":{"build":"vite build"},"devDependencies":{"vite":"^7"}}',
    )
    assert 'ENV VITE_FIREBASE_API_KEY="AIzaREAL"' in df
    run_build = [l for l in df.splitlines() if "npm run build" in l][0]
    assert "VITE_FIREBASE_API_KEY" not in run_build
    assert 'VITE_OPENAI_API_KEY="build-placeholder-value"' in run_build
    assert "BUILD:GUARD" in df


def test_public_secret_detection():
    found = {i["key"] for i in detect_public_secret_vars({
        "VITE_OPENAI_API_KEY": "sk-abcdefghijklmnopqrstuvwxyz123456",
        "VITE_FIREBASE_API_KEY": "AIzaSyBI-aR8ZDt9sw0Y9Mn8hRHrXLFWzR-f9qk",
        "NEXT_PUBLIC_SITE_URL": "https://x.dev",
        "DATABASE_URL": "postgres://x",
    })}
    assert found == {"VITE_OPENAI_API_KEY"}


def test_case_mismatch_detected(tmp_path):
    (tmp_path / "src" / "Styles").mkdir(parents=True)
    (tmp_path / "src" / "Styles" / "global.css").write_text("a{}")
    (tmp_path / "src" / "main.jsx").write_text('import "./styles/global.css";\nimport App from "./App";\n')
    (tmp_path / "src" / "App.jsx").write_text("export default 1")
    (tmp_path / "src" / "ok.jsx").write_text('import "./Styles/global.css";\n')
    mm = find_case_mismatches(str(tmp_path))
    assert [(m["file"], m["suggested"]) for m in mm] == [("src/main.jsx", "./Styles/global.css")]
    assert case_issue_dicts(mm)[0]["deployment_blocking"] is True
    out = subprocess.run([sys.executable, "-c", SANDBOX_SCRIPT, str(tmp_path)], capture_output=True, text=True)
    assert "Styles/global.css" in out.stdout
