"""AgentCloud Streamlit Telemetry & Control Plane Application Entrypoint."""

import sys
from pathlib import Path
import subprocess
import socket
import time
import streamlit as st

# Ensure frontend root is on sys.path
frontend_dir = Path(__file__).resolve().parent
if str(frontend_dir) not in sys.path:
    sys.path.insert(0, str(frontend_dir))

from utils.styles import inject_stitch_styles
from services.backend_client import BackendClient, BackendError
from components.sidebar import render_sidebar
from components.header import render_header

from pages_modules.overview import render_overview_page
from pages_modules.github_auth import render_github_auth_page
from pages_modules.repository import render_repository_page
from pages_modules.deployments import render_deployments_page
from pages_modules.sandbox import render_sandbox_page
from pages_modules.agent_execution import render_agent_execution_page
from pages_modules.testing import render_testing_page
from pages_modules.git_operations import render_git_operations_page
from pages_modules.metrics import render_metrics_page
from pages_modules.execution_logs import render_execution_logs_page
from pages_modules.architecture import render_architecture_page


@st.cache_resource
def start_services():
    """Auto-start the FastAPI backend and Docker Tester if they're not already running."""
    # In Docker or container environments, services are orchestrated externally
    if Path("/.dockerenv").exists() or Path("/app").exists():
        return []

    services_to_start = []
    try:
        log_dir = Path(__file__).resolve().parents[2] / "logs"
        log_dir.mkdir(exist_ok=True)
        
        backend_log = open(log_dir / "backend.log", "w")
        backend_dir = Path(__file__).resolve().parents[2] / "apps" / "backend"
        services_to_start.append(
            subprocess.Popen(
                [sys.executable, "-m", "uvicorn", "main:app", "--port", "8000"],
                cwd=str(backend_dir),
                stdout=backend_log,
                stderr=subprocess.STDOUT
            )
        )
                
        # 2. Check if docker-tester port 9999 is free
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            if s.connect_ex(('localhost', 9999)) != 0:
                tester_log = open(log_dir / "docker_tester.log", "w")
                tester_dir = Path(__file__).resolve().parents[2] / "services" / "docker-tester" / "src"
                services_to_start.append(
                    subprocess.Popen(
                        [sys.executable, "-m", "uvicorn", "api:app", "--port", "9999"],
                        cwd=str(tester_dir),
                        stdout=tester_log,
                        stderr=subprocess.STDOUT
                    )
                )
                
        if services_to_start:
            # Give them a second to boot up
            time.sleep(2)
    except Exception:
        pass
        
    return services_to_start

def main():
    # 0. Start backend and tester automatically
    start_services()

    # 1. Page Configuration
    st.set_page_config(
        page_title="AgentCloud Telemetry & Control Plane",
        page_icon="🚀",
        layout="wide",
        initial_sidebar_state="expanded"
    )

    # 2. Inject Stitch obsidian dark theme CSS
    inject_stitch_styles()

    # 3. Session State Initialization
    if "backend_client" not in st.session_state:
        st.session_state.backend_client = BackendClient()

    client: BackendClient = st.session_state.backend_client
    client.token = st.session_state.get("session_id")

    # Check backend API health
    health_info = client.health()
    backend_online = health_info.get("online", False)
    st.session_state.backend_online = backend_online
    sandbox_active = bool(st.session_state.get("sandbox_active", False))

    # Handle the redirect back from GitHub: a single-use login code is exchanged for a
    # bearer session token, which lives only in server-side session state.
    query_params = st.query_params
    if query_params.get("github_connected") == "true" and query_params.get("login_code"):
        try:
            session = client.exchange_login_code(query_params.get("login_code"))
            st.session_state.github_connected = True
            st.session_state.session_id = session["session_token"]
            st.session_state.github_login = session.get("github_login")
            st.toast("✅ GitHub Account Connected Successfully!", icon="🐙")
        except BackendError as exc:
            st.toast(f"GitHub connection failed: {exc}", icon="⚠️")
        st.query_params.clear()
    elif query_params.get("github_connected") == "false":
        st.toast(f"GitHub connection failed ({query_params.get('reason', 'unknown')})", icon="⚠️")
        st.query_params.clear()

    # 4. Render Sidebar Navigation & System Status
    github_connected = bool(st.session_state.get("github_connected", False))
    render_sidebar(backend_online=backend_online, sandbox_active=sandbox_active, github_connected=github_connected)

    # 5. Render Top Header
    render_header(backend_online=backend_online)

    # 6. Page Routing
    current_page = st.session_state.get("current_page", "overview")

    # Guardrails
    has_repo = bool(st.session_state.get("current_repository"))
    if current_page not in ["overview", "github_auth", "repository"] and not has_repo:
        st.warning("🔒 Please select a repository first to access the operational pipeline.")
        current_page = "overview"
        st.session_state.current_page = "overview"

    if current_page == "overview":
        render_overview_page(client, backend_online)
    elif current_page == "github_auth":
        render_github_auth_page(client, backend_online)
    elif current_page == "repository":
        render_repository_page(client, backend_online)
    elif current_page == "deployments":
        render_deployments_page(client, backend_online)
    elif current_page == "sandbox":
        render_sandbox_page(client, backend_online)
    elif current_page == "agent_execution":
        render_agent_execution_page(client, backend_online)
    elif current_page == "testing":
        render_testing_page(client, backend_online)
    elif current_page == "git_ops":
        render_git_operations_page(client, backend_online)
    elif current_page == "metrics":
        render_metrics_page(client, backend_online)
    elif current_page == "execution_logs":
        render_execution_logs_page(client, backend_online)
    elif current_page == "architecture":
        render_architecture_page(client, backend_online)
    else:
        render_overview_page(client, backend_online)


if __name__ == "__main__":
    main()
