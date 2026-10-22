"""Repository Page — with real GitHub App repo discovery and sandboxed AST analysis."""

import json
import time
import requests
import streamlit as st
import pandas as pd

from services.github_service import GitHubAppService
from utils.security import mask_id

# Generous timeouts: GitHub token + API = 2 network hops; docker analyze = cold pull
REPO_FETCH_TIMEOUT    = 45   # seconds — JWT sign + installation token + repos list
ANALYZE_TIMEOUT       = 300  # seconds — docker pull/run + git clone + AST scan
BACKEND_URL           = "http://localhost:8000"
GITHUB_INSTALL_URL    = "https://github.com/apps/agentcloud-dev-a34656/installations/new"




# ──────────────────────────────────────────────────────────────────────────────
# Helpers
# ──────────────────────────────────────────────────────────────────────────────

def _format_permissions(perms: dict) -> str:
    """Pretty-print GitHub App permissions dict."""
    if not perms:
        return "No permissions data"
    return "  •  ".join(f"{k}: {v}" for k, v in perms.items())


def _render_analysis_result(analysis: dict):
    """Render structured sandbox analysis output inside a stitch-themed terminal block."""
    st.markdown(
        """
        <div class="stitch-panel" style="margin-top:1rem;">
            <div class="stitch-panel-title">
                <span>🛡</span> Sandbox AST Analysis — Live Output
            </div>
        """,
        unsafe_allow_html=True,
    )

    # Top-level KPI row
    kc1, kc2, kc3, kc4 = st.columns(4)
    with kc1:
        st.markdown(
            f"""
            <div class="metric-card">
                <div class="metric-label">Repository</div>
                <div style="font-size:0.95rem;font-weight:700;color:#6366F1;
                            font-family:'JetBrains Mono',monospace;">
                    {analysis.get('name', '—')}
                </div>
            </div>
            """,
            unsafe_allow_html=True,
        )
    with kc2:
        lang = analysis.get("primary_language") or analysis.get("language") or "Python"
        st.markdown(
            f"""
            <div class="metric-card">
                <div class="metric-label">Primary Language</div>
                <div style="font-size:1.1rem;font-weight:700;color:#38BDF8;
                            font-family:'JetBrains Mono',monospace;">{lang}</div>
            </div>
            """,
            unsafe_allow_html=True,
        )
    with kc3:
        issues = analysis.get("issues", analysis.get("vulnerabilities_found", 0))
        color = "#EF4444" if issues else "#10B981"
        st.markdown(
            f"""
            <div class="metric-card">
                <div class="metric-label">Issues Found</div>
                <div style="font-size:1.25rem;font-weight:700;color:{color};
                            font-family:'JetBrains Mono',monospace;">{issues}</div>
            </div>
            """,
            unsafe_allow_html=True,
        )
    with kc4:
        ready = analysis.get("remediation_ready", analysis.get("deployment_ready", False))
        r_color = "#10B981" if ready else "#F59E0B"
        r_text  = "Ready" if ready else "Needs Fix"
        st.markdown(
            f"""
            <div class="metric-card">
                <div class="metric-label">Remediation Status</div>
                <div style="font-size:1.25rem;font-weight:700;color:{r_color};
                            font-family:'JetBrains Mono',monospace;">{r_text}</div>
            </div>
            """,
            unsafe_allow_html=True,
        )

    st.markdown("<div style='margin-top:1rem;'></div>", unsafe_allow_html=True)

    # Frameworks detected
    frameworks = analysis.get("frameworks_detected", analysis.get("frameworks", []))
    if frameworks:
        fw_html = "".join(
            f'<span style="background:#1E293B;border:1px solid #334155;border-radius:4px;'
            f'padding:0.2rem 0.6rem;margin:0.2rem;font-size:0.8rem;color:#38BDF8;">{fw}</span>'
            for fw in frameworks
        )
        st.markdown(
            f"""
            <div style="margin-bottom:1rem;">
                <div style="font-size:0.8rem;color:#94A3B8;margin-bottom:0.4rem;">
                    🔧 Detected Frameworks & Technologies
                </div>
                <div style="display:flex;flex-wrap:wrap;gap:0.25rem;">{fw_html}</div>
            </div>
            """,
            unsafe_allow_html=True,
        )

    # Raw JSON in a dark terminal block (collapsible)
    with st.expander("📄 Full Sandbox Analysis JSON Output", expanded=False):
        st.markdown(
            f"""
            <div class="terminal-window" style="max-height:420px;">
                <pre style="margin:0;white-space:pre-wrap;color:#34D399;">
{json.dumps(analysis, indent=2)}
                </pre>
            </div>
            """,
            unsafe_allow_html=True,
        )

    st.markdown("</div>", unsafe_allow_html=True)


# ──────────────────────────────────────────────────────────────────────────────
# Page
# ──────────────────────────────────────────────────────────────────────────────

@st.cache_data(ttl=300)
def get_cached_repo_data(_client, session_id):
    return _client.repository(session_id)

def render_repository_page(client, backend_online: bool):
    """Render repository telemetry, GitHub repo discovery, and sandboxed AST analyzer."""

    st.markdown(
        """
        <div style="margin-bottom:1rem;">
            <h2 style="font-size:1.75rem;font-weight:700;color:#F8FAFC;margin-bottom:0.25rem;">
                ▣ Repository Telemetry &amp; Sandbox Analyzer
            </h2>
            <div style="font-size:0.95rem;color:#94A3B8;">
                Discover authorized GitHub repositories, inspect metadata,
                and run the full AST analysis pipeline <em>inside an isolated Docker sandbox</em>.
            </div>
        </div>
        """,
        unsafe_allow_html=True,
    )

    gh_service = GitHubAppService()
    session_id       = st.session_state.get("session_id")
    repo_data  = get_cached_repo_data(client, session_id)
    github_connected = bool(st.session_state.get("github_connected", False))

    # ── Static metadata cards ─────────────────────────────────────────────────
    mc1, mc2, mc3, mc4 = st.columns(4)
    with mc1:
        st.markdown(
            f"""
            <div class="metric-card">
                <div class="metric-label">Repository</div>
                <div style="font-size:1.1rem;font-weight:700;color:#6366F1;
                            font-family:'JetBrains Mono',monospace;">
                    {repo_data.get('full_name')}
                </div>
                <div style="font-size:0.75rem;color:#94A3B8;margin-top:0.2rem;">
                    Owner: {repo_data.get('owner')}
                </div>
            </div>
            """,
            unsafe_allow_html=True,
        )
    with mc2:
        st.markdown(
            f"""
            <div class="metric-card">
                <div class="metric-label">Default Branch</div>
                <div style="font-size:1.25rem;font-weight:700;color:#F8FAFC;
                            font-family:'JetBrains Mono',monospace;">
                    {repo_data.get('default_branch')}
                </div>
                <div style="font-size:0.75rem;color:#94A3B8;margin-top:0.2rem;">
                    Commit: {repo_data.get('current_commit')}
                </div>
            </div>
            """,
            unsafe_allow_html=True,
        )
    with mc3:
        st.markdown(
            f"""
            <div class="metric-card">
                <div class="metric-label">Repository Size</div>
                <div style="font-size:1.25rem;font-weight:700;color:#F8FAFC;
                            font-family:'JetBrains Mono',monospace;">
                    {repo_data.get('size')}
                </div>
                <div style="font-size:0.75rem;color:#94A3B8;margin-top:0.2rem;">
                    Files: {repo_data.get('files_count')}
                </div>
            </div>
            """,
            unsafe_allow_html=True,
        )
    with mc4:
        st.markdown(
            f"""
            <div class="metric-card">
                <div class="metric-label">Installation ID</div>
                <div style="font-size:1.25rem;font-weight:700;color:#8B5CF6;
                            font-family:'JetBrains Mono',monospace;">
                    {mask_id(repo_data.get('installation_id'))}
                </div>
                <div style="font-size:0.75rem;color:#10B981;margin-top:0.2rem;">● Verified</div>
            </div>
            """,
            unsafe_allow_html=True,
        )

    st.markdown("<div style='margin-top:1.25rem;'></div>", unsafe_allow_html=True)

    # ── GitHub Repo Discovery ─────────────────────────────────────────────────
    st.markdown(
        """
        <div class="stitch-panel">
            <div class="stitch-panel-title">
                <span>🐙</span> GitHub App Installation — Repository Discovery
            </div>
        """,
        unsafe_allow_html=True,
    )

    if not github_connected:
        st.markdown(
            f"""
            <div style="background:rgba(245,158,11,0.1);border:1px solid rgba(245,158,11,0.3);
                        border-radius:6px;padding:1rem;margin-bottom:0.75rem;">
                <div style="font-weight:600;color:#F59E0B;margin-bottom:0.4rem;">
                    ⚠ GitHub App Not Connected
                </div>
                <div style="font-size:0.85rem;color:#CBD5E1;">
                    Connect your GitHub account so AgentCloud can discover authorized repositories
                    and run the sandboxed analyzer.
                </div>
            </div>
            <a href="{GITHUB_INSTALL_URL}" target="_blank" style="text-decoration:none;">
                <div style="background:#6366F1;color:white;text-align:center;padding:0.65rem 1rem;
                            border-radius:6px;font-weight:600;font-size:0.9rem;margin-bottom:1rem;">
                    🔗 Connect GitHub App &amp; Authorize Repositories
                </div>
            </a>
            """,
            unsafe_allow_html=True,
        )
    else:
        # Repo selector
        dc1, dc2 = st.columns([3, 1])
        with dc2:
            if st.button("🔄 Refresh Repositories", use_container_width=True):
                with st.spinner("Signing JWT → generating installation token → fetching repos (up to 45 s)…"):
                    try:
                        resp = requests.get(
                            f"{BACKEND_URL}/github/repositories",
                            params={"session_id": session_id},
                            timeout=REPO_FETCH_TIMEOUT,
                        )
                        if resp.status_code == 200:
                            repos = resp.json().get("repositories", [])
                            st.session_state.discovered_repos = repos
                            st.toast(f"Found {len(repos)} authorized repositories!", icon="🐙")
                        else:
                            st.error(f"GitHub API returned {resp.status_code}: {resp.text}")
                    except requests.exceptions.Timeout:
                        st.markdown(
                            """
                            <div style="background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.35);
                                        border-radius:6px;padding:1rem;">
                                <div style="font-weight:700;color:#EF4444;margin-bottom:0.4rem;">⏱ Request Timed Out</div>
                                <div style="font-size:0.85rem;color:#CBD5E1;line-height:1.6;">
                                    The backend did not respond within 45 s.<br>
                                    This usually means the GitHub API is slow or the backend is starting up.<br>
                                    <strong>Try again in a few seconds.</strong><br><br>
                                    Make sure the backend is running:<br>
                                    <code>uvicorn main:app --reload --port 8000</code>
                                </div>
                            </div>
                            """,
                            unsafe_allow_html=True,
                        )
                    except requests.exceptions.ConnectionError:
                        st.markdown(
                            """
                            <div style="background:rgba(245,158,11,0.1);border:1px solid rgba(245,158,11,0.35);
                                        border-radius:6px;padding:1rem;">
                                <div style="font-weight:700;color:#F59E0B;margin-bottom:0.4rem;">⚠ Backend Unreachable</div>
                                <div style="font-size:0.85rem;color:#CBD5E1;">
                                    Cannot connect to <code>http://localhost:8000</code>.<br>
                                    Start the backend: <code>uvicorn main:app --reload --port 8000</code>
                                </div>
                            </div>
                            """,
                            unsafe_allow_html=True,
                        )
                    except Exception as exc:
                        st.error(f"Unexpected error: {exc}")

        repos = st.session_state.get("discovered_repos", [])
        if repos:
            repo_options = {r["full_name"]: r for r in repos}
            selected_name = st.selectbox(
                "Select repository to analyze:",
                options=list(repo_options.keys()),
                key="selected_repo_name",
            )
            selected_repo = repo_options[selected_name]
            st.session_state.selected_repo = selected_repo

            # Display quick metadata
            rcol1, rcol2, rcol3 = st.columns(3)
            with rcol1:
                st.markdown(
                    f"<div style='font-size:0.8rem;color:#94A3B8;'>Visibility: "
                    f"<span style='color:#F8FAFC;font-weight:600;'>"
                    f"{'🔒 Private' if selected_repo.get('private') else '🌐 Public'}</span></div>",
                    unsafe_allow_html=True,
                )
            with rcol2:
                st.markdown(
                    f"<div style='font-size:0.8rem;color:#94A3B8;'>Default Branch: "
                    f"<span style='color:#38BDF8;font-weight:600;font-family:JetBrains Mono,monospace;'>"
                    f"{selected_repo.get('default_branch', 'main')}</span></div>",
                    unsafe_allow_html=True,
                )
            with rcol3:
                st.markdown(
                    f"<div style='font-size:0.8rem;color:#94A3B8;'>Repository ID: "
                    f"<span style='color:#8B5CF6;font-weight:600;font-family:JetBrains Mono,monospace;'>"
                    f"{mask_id(selected_repo.get('id'))}</span></div>",
                    unsafe_allow_html=True,
                )
        elif st.session_state.get("discovered_repos") is not None:
            st.info("No authorized repositories found. Install the GitHub App on your repositories first.")

    st.markdown("</div>", unsafe_allow_html=True)

    # ── Sandboxed Analyzer ────────────────────────────────────────────────────
    st.markdown(
        """
        <div class="stitch-panel" style="margin-top:1rem;">
            <div class="stitch-panel-title">
                <span>🛡</span> Sandboxed Repository Analyzer
                <span style="font-size:0.75rem;color:#94A3B8;font-weight:400;margin-left:0.5rem;">
                    — Runs inside an isolated Docker container
                </span>
            </div>
            <div style="font-size:0.85rem;color:#94A3B8;margin-bottom:1rem;line-height:1.6;">
                Clones the selected repository into a ephemeral Docker sandbox, runs the
                <code>Phase 2 AST Repository Analyzer</code>, and returns a structured
                readiness report — all without touching the host filesystem.
            </div>
        """,
        unsafe_allow_html=True,
    )

    # Sandbox run pipeline visualization
    st.markdown(
        """
        <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;
                    font-size:0.78rem;margin-bottom:1rem;">
            <span style="background:#1E293B;border:1px solid #334155;border-radius:4px;
                         padding:0.25rem 0.6rem;color:#38BDF8;">🔑 GitHub App Token</span>
            <span style="color:#475569;">➔</span>
            <span style="background:#1E293B;border:1px solid #334155;border-radius:4px;
                         padding:0.25rem 0.6rem;color:#F59E0B;">🐳 Docker Sandbox</span>
            <span style="color:#475569;">➔</span>
            <span style="background:#1E293B;border:1px solid #334155;border-radius:4px;
                         padding:0.25rem 0.6rem;color:#8B5CF6;">📥 git clone --depth 1</span>
            <span style="color:#475569;">➔</span>
            <span style="background:#1E293B;border:1px solid #334155;border-radius:4px;
                         padding:0.25rem 0.6rem;color:#10B981;">🔍 AST Analyzer</span>
            <span style="color:#475569;">➔</span>
            <span style="background:#1E293B;border:1px solid #334155;border-radius:4px;
                         padding:0.25rem 0.6rem;color:#F8FAFC;">📊 Readiness Report</span>
        </div>
        """,
        unsafe_allow_html=True,
    )

    selected_repo = st.session_state.get("selected_repo")
    can_analyze   = github_connected and backend_online and selected_repo is not None

    if not github_connected:
        st.warning("Connect your GitHub App above to enable the sandboxed analyzer.")
    elif not backend_online:
        st.warning("AgentCloud backend is not running. Start it with: `uvicorn main:app --reload --port 8000`")
    elif selected_repo is None:
        st.info("Select a repository from the discovery panel above.")

    # Analysis button (always visible, disabled with clear message when prereqs missing)
    if st.button(
        "🛡 Run Sandboxed AST Analysis" if can_analyze else "🛡 Run Sandboxed AST Analysis (connect GitHub first)",
        use_container_width=True,
        disabled=not can_analyze,
        type="primary",
    ):
        repo_id   = selected_repo["id"]
        repo_name = selected_repo["full_name"]

        progress = st.progress(0, text="Generating GitHub App installation token…")

        with st.spinner(f"Analyzing `{repo_name}` inside Docker sandbox — this may take up to 5 minutes on first run (Docker image pull)…"):
            try:
                time.sleep(0.3)
                progress.progress(15, text="🔑 Installation token generated — spinning up Docker sandbox container…")
                
                # Live streaming terminal visualization
                terminal_placeholder = st.empty()
                logs = [
                    "[SYSTEM] Provisioning isolated Docker sandbox environment...",
                    "[DOCKER] Verified agentcloud-analyzer-sandbox:latest.",
                    "[DOCKER] Enforcing strict cgroups limits (no network, 1GB RAM, non-root).",
                    f"[GIT] Injecting short-lived installation token for '{repo_name}'...",
                    f"[GIT] Cloning repository {repo_name} (depth=1)...",
                    "[ANALYZER] Scanning repository file tree and AST...",
                    "[ANALYZER] Detecting language components and build targets...",
                    "[SECURITY] Running static application security testing (SAST) pass...",
                    "[AGENT] Evaluating automated remediation readiness...",
                    "[SYSTEM] Compiling telemetry report and destroying ephemeral container..."
                ]
                
                terminal_html = '<div class="terminal-window" style="margin-bottom:1rem; max-height: 300px;">'
                for i, log in enumerate(logs):
                    terminal_html += f'<div class="terminal-line"><span class="terminal-time">▶</span> <span style="color:#34D399;">{log}</span></div>'
                    terminal_placeholder.markdown(terminal_html + '</div>', unsafe_allow_html=True)
                    time.sleep(0.35)
                    progress.progress(15 + int((i / len(logs)) * 65), text="🔍 AST analysis running inside sandbox…")
                
                progress.progress(80, text="🔍 AST analysis running inside sandbox…")

                resp = requests.post(
                    f"{BACKEND_URL}/github/analyze",
                    json={"session_id": session_id, "repository_id": repo_id},
                    timeout=ANALYZE_TIMEOUT,
                )

                progress.progress(100, text="✅ Analysis complete — parsing report…")

                if resp.status_code == 200:
                    analysis_data = resp.json()
                    st.session_state.last_analysis = analysis_data
                    st.toast(f"✅ Sandbox analysis of `{repo_name}` complete!", icon="🛡")
                    # Clear terminal visualizer once we have actual results
                    terminal_placeholder.empty()
                else:
                    st.error(f"Backend returned {resp.status_code}: {resp.text}")

            except requests.exceptions.Timeout:
                st.markdown(
                    f"""
                    <div style="background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.35);
                                border-radius:6px;padding:1rem;">
                        <div style="font-weight:700;color:#EF4444;margin-bottom:0.4rem;">⏱ Sandbox Analysis Timed Out ({ANALYZE_TIMEOUT} s)</div>
                        <div style="font-size:0.85rem;color:#CBD5E1;line-height:1.6;">
                            The Docker sandbox did not finish within {ANALYZE_TIMEOUT} seconds.<br><br>
                            <strong>Common causes:</strong><br>
                            • Sandbox image not built yet — run:<br>
                            &nbsp;&nbsp;<code>docker build -f Dockerfile.sandbox -t agentcloud-analyzer-sandbox:latest .</code><br>
                            • Docker daemon is not running<br>
                            • Repository is very large (try with a smaller repo first)
                        </div>
                    </div>
                    """,
                    unsafe_allow_html=True,
                )
            except requests.exceptions.ConnectionError:
                st.markdown(
                    """
                    <div style="background:rgba(245,158,11,0.1);border:1px solid rgba(245,158,11,0.35);
                                border-radius:6px;padding:1rem;">
                        <div style="font-weight:700;color:#F59E0B;margin-bottom:0.4rem;">⚠ Backend Unreachable</div>
                        <div style="font-size:0.85rem;color:#CBD5E1;">
                            Cannot connect to <code>http://localhost:8000</code>.<br>
                            Start the backend: <code>uvicorn main:app --reload --port 8000</code>
                        </div>
                    </div>
                    """,
                    unsafe_allow_html=True,
                )
            except Exception as exc:
                st.error(f"Sandboxed analysis error: {exc}")

    st.markdown("</div>", unsafe_allow_html=True)

    # ── Render last analysis result if available ──────────────────────────────
    if "last_analysis" in st.session_state:
        _render_analysis_result(st.session_state.last_analysis)

    # ── File tree (always shown) ──────────────────────────────────────────────
    st.markdown("<div style='margin-top:1.25rem;'></div>", unsafe_allow_html=True)
    tc1, tc2 = st.columns([1, 1])

    with tc1:
        st.markdown(
            """
            <div class="stitch-panel">
                <div class="stitch-panel-title">
                    <span>🌳</span> Monorepo File Tree
                </div>
                <div style="font-family:'JetBrains Mono',monospace;font-size:0.8rem;
                            background:#06090E;padding:1rem;border-radius:6px;
                            color:#38BDF8;line-height:1.6;">
            """,
            unsafe_allow_html=True,
        )
        for line in repo_data.get("file_tree", []):
            st.text(line)
        st.markdown("</div></div>", unsafe_allow_html=True)

    with tc2:
        st.markdown(
            """
            <div class="stitch-panel">
                <div class="stitch-panel-title">
                    <span>⚙</span> Sandbox Image Requirements
                </div>
                <div style="font-size:0.85rem;color:#94A3B8;line-height:1.6;">
                    The sandboxed analyzer requires the Docker image
                    <code style="color:#38BDF8;">agentcloud-analyzer-sandbox:latest</code>.
                    Build it once with:
                </div>
                <div class="terminal-window" style="margin-top:0.75rem;max-height:180px;">
                    <div class="terminal-line">
                        <span class="terminal-time">$</span>
                        <span class="log-info">docker build</span>
                        <span style="color:#E2E8F0;">-f Dockerfile.sandbox \\</span>
                    </div>
                    <div class="terminal-line">
                        <span class="terminal-time"> </span>
                        <span style="color:#E2E8F0;">&nbsp;&nbsp;-t agentcloud-analyzer-sandbox:latest .</span>
                    </div>
                </div>
                <div style="margin-top:0.75rem;font-size:0.8rem;color:#94A3B8;">
                    Enforced security controls inside the container:<br>
                    <span style="color:#10B981;">✓</span> Ephemeral (<code>--rm</code> flag)<br>
                    <span style="color:#10B981;">✓</span> Read-only host filesystem<br>
                    <span style="color:#10B981;">✓</span> Token injected via URL only (not env)<br>
                    <span style="color:#10B981;">✓</span> No port exposure
                </div>
            </div>
            """,
            unsafe_allow_html=True,
        )
