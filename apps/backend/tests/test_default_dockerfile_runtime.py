"""Generated Dockerfiles must start as the non-root, capability-less user app containers run as."""
import pytest

from deployment_services import _build_default_dockerfile


def _node(pkg: str = "{}", **kwargs) -> str:
    return _build_default_dockerfile(
        {}, is_node=True, pkg_text=pkg, include_database_url=False, include_session_secret=False, **kwargs
    )


def _python(framework: str, **kwargs) -> str:
    return _build_default_dockerfile({"framework": framework}, is_node=False, **kwargs)


def test_static_spa_nginx_runs_unprivileged_on_the_exposed_port():
    df = _node('{"devDependencies": {"vite": "6"}}', port=3000)
    assert "pid /tmp/nginx.pid;" in df
    assert "client_body_temp_path /tmp/client_body;" in df
    assert "listen 3000;" in df and "EXPOSE 3000" in df
    assert "try_files $uri $uri/ /index.html;" in df
    assert "<<" not in df  # the image builder has no heredoc support


def test_pnpm_is_cached_where_the_runtime_user_can_read_it():
    df = _node(package_manager="pnpm", start_command="pnpm start")
    assert df.index("ENV COREPACK_HOME=/opt/corepack") < df.index("pnpm install")


def test_next_cache_is_writable_by_the_runtime_user():
    df = _node('{"dependencies": {"next": "15"}}', has_nextjs=True)
    assert "chown -R 10001:10001 .next" in df


@pytest.mark.parametrize(
    "framework, server", [("flask", "gunicorn"), ("django", "gunicorn"), ("fastapi", "uvicorn")]
)
def test_python_default_start_installs_the_server_it_runs(framework, server):
    df = _python(framework)
    assert f"pip install --no-cache-dir {server}" in df
    assert f"exec {server}" in df


def test_python_detected_start_command_is_left_alone():
    df = _python("flask", start_command="python serve.py")
    assert 'CMD ["sh", "-c", "python serve.py"]' in df
    assert "pip install --no-cache-dir gunicorn" not in df
