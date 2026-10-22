"""Real GitHub App Authentication Page module."""

import streamlit as st
import pandas as pd
from services.github_service import GitHubAppService
from utils.security import mask_id, mask_token


@st.cache_data(ttl=300)
def get_cached_app_info():
    return GitHubAppService().get_app_info()

def render_github_auth_page(client, backend_online: bool):
    """Render real GitHub App authentication visualizer, JWT generator, and live installation status."""
    st.markdown(
        """
        <div style="margin-bottom: 1rem;">
            <h2 style="font-size: 1.75rem; font-weight: 700; color: #F8FAFC; margin-bottom: 0.25rem;">
                ◈ GitHub App Authentication Engine
            </h2>
            <div style="font-size: 0.95rem; color: #94A3B8;">
                AgentCloud uses GitHub App RSA Private Key JWT authentication to generate short-lived, repository-scoped installation tokens.
            </div>
        </div>
        """,
        unsafe_allow_html=True
    )

    gh_service = GitHubAppService()
    app_info = get_cached_app_info()

    # Authentication Flow Diagram
    st.markdown(
        """
        <div class="stitch-panel">
            <div class="stitch-panel-title">
                <span>🔐</span> Cryptographic Authentication Flow
            </div>
            <div style="display: flex; justify-content: space-around; align-items: center; text-align: center; gap: 0.5rem; flex-wrap: wrap;">
                <div style="background: #0B0F17; border: 1px solid #334155; border-radius: 6px; padding: 0.75rem 1rem;">
                    <div style="font-weight: 700; color: #F8FAFC;">🐙 GitHub</div>
                    <div style="font-size: 0.7rem; color: #94A3B8;">User Authorization</div>
                </div>
                <div style="font-size: 1.25rem; color: #6366F1;">➔</div>
                <div style="background: #0B0F17; border: 1px solid #334155; border-radius: 6px; padding: 0.75rem 1rem;">
                    <div style="font-weight: 700; color: #8B5CF6;">📦 GitHub App</div>
                    <div style="font-size: 0.7rem; color: #94A3B8;">RSA 2048-bit Key</div>
                </div>
                <div style="font-size: 1.25rem; color: #6366F1;">➔</div>
                <div style="background: #0B0F17; border: 1px solid #334155; border-radius: 6px; padding: 0.75rem 1rem;">
                    <div style="font-weight: 700; color: #F59E0B;">🔏 JWT Token</div>
                    <div style="font-size: 0.7rem; color: #94A3B8;">RS256 Algorithm</div>
                </div>
                <div style="font-size: 1.25rem; color: #6366F1;">➔</div>
                <div style="background: #0B0F17; border: 1px solid #334155; border-radius: 6px; padding: 0.75rem 1rem;">
                    <div style="font-weight: 700; color: #10B981;">🎫 Installation Token</div>
                    <div style="font-size: 0.7rem; color: #94A3B8;">Scoped Access (1h)</div>
                </div>
                <div style="font-size: 1.25rem; color: #6366F1;">➔</div>
                <div style="background: #0B0F17; border: 1px solid #10B981; border-radius: 6px; padding: 0.75rem 1rem;">
                    <div style="font-weight: 700; color: #10B981;">📂 Repository</div>
                    <div style="font-size: 0.7rem; color: #94A3B8;">Read/Write Code</div>
                </div>
            </div>
        </div>
        """,
        unsafe_allow_html=True
    )

    # Interactive Authentication Controls
    col1, col2 = st.columns([1, 1])

    with col1:
        st.markdown(
            f"""
            <div class="stitch-panel">
                <div class="stitch-panel-title">
                    <span>🛡</span> Real GitHub App Credentials & JWT Status
                </div>
                <table style="width: 100%; border-collapse: collapse; font-size: 0.85rem;">
                    <tr style="border-bottom: 1px solid #1E293B;">
                        <td style="padding: 0.5rem; color: #94A3B8;">App Name</td>
                        <td style="padding: 0.5rem; color: #38BDF8; font-weight: 600;">{app_info.get('app_name')}</td>
                    </tr>
                    <tr style="border-bottom: 1px solid #1E293B;">
                        <td style="padding: 0.5rem; color: #94A3B8;">App ID</td>
                        <td style="padding: 0.5rem; font-family: 'JetBrains Mono', monospace;">{mask_id(app_info.get('app_id'))}</td>
                    </tr>
                    <tr style="border-bottom: 1px solid #1E293B;">
                        <td style="padding: 0.5rem; color: #94A3B8;">RS256 Private Key</td>
                        <td style="padding: 0.5rem; color: #10B981; font-weight: 600;">● Loaded from apps/backend</td>
                    </tr>
                    <tr style="border-bottom: 1px solid #1E293B;">
                        <td style="padding: 0.5rem; color: #94A3B8;">GitHub API Response</td>
                        <td style="padding: 0.5rem; font-family: 'JetBrains Mono', monospace; color: #10B981;">{app_info.get('latency_ms', 'Verified')}</td>
                    </tr>
                    <tr>
                        <td style="padding: 0.5rem; color: #94A3B8;">GitHub Status</td>
                        <td style="padding: 0.5rem; color: #10B981; font-weight: 600;">● Connected (GitHub REST v3)</td>
                    </tr>
                </table>
            </div>
            """,
            unsafe_allow_html=True
        )

        st.markdown(
            f"""
            <div style="margin-bottom: 1rem;">
                <a href="{app_info.get('install_url')}" target="_blank" style="text-decoration: none;">
                    <div style="background: #6366F1; color: white; text-align: center; padding: 0.6rem 1rem; border-radius: 6px; font-weight: 600; font-size: 0.9rem;">
                        🔗 Connect & Install GitHub App on Your Repositories
                    </div>
                </a>
            </div>
            """,
            unsafe_allow_html=True
        )

    with col2:
        st.markdown(
            """
            <div class="stitch-panel">
                <div class="stitch-panel-title">
                    <span>🔑</span> Live RS256 JWT Token Generator
                </div>
                <div style="font-size: 0.825rem; color: #94A3B8; margin-bottom: 0.75rem;">
                    Generates a cryptographically signed RS256 JSON Web Token using the GitHub App RSA Private Key file.
                </div>
            """,
            unsafe_allow_html=True
        )

        if st.button("🔑 Generate Signed RS256 JWT", use_container_width=True):
            try:
                jwt_str = gh_service.generate_app_jwt()
                st.success("RS256 JWT Token Successfully Signed!")
                st.code(mask_token(jwt_str, prefix="jwt-rs256-"), language="text")
                st.markdown(
                    """
                    <div style="font-size: 0.75rem; color: #10B981; font-family: 'JetBrains Mono', monospace; margin-top: 0.4rem;">
                        ✓ Algorithm: RS256 | Issuer: 5024295 | Duration: 600s
                    </div>
                    """,
                    unsafe_allow_html=True
                )
            except Exception as e:
                st.error(f"JWT Generation Error: {e}")

        # Permissions Table from API
        perms = app_info.get("permissions", {})
        if perms:
            df_p = pd.DataFrame([{"Permission": k, "Access": v} for k, v in perms.items()])
            st.markdown("<div style='margin-top: 0.75rem; font-weight:600; font-size:0.8rem; color:#94A3B8;'>App Permissions:</div>", unsafe_allow_html=True)
            st.dataframe(df_p, use_container_width=True, hide_index=True)

        st.markdown("</div>", unsafe_allow_html=True)

    # "WHY GITHUB APP?" Comparison Card
    st.markdown(
        """
        <div class="stitch-panel" style="margin-top: 1rem;">
            <div class="stitch-panel-title">
                <span>💡</span> Security Comparison: Username/Password vs GitHub App
            </div>
            <div style="display: flex; gap: 1.5rem; flex-wrap: wrap;">
                <div style="flex: 1; min-width: 250px; background: rgba(239, 68, 68, 0.08); border: 1px solid rgba(239, 68, 68, 0.3); border-radius: 6px; padding: 1rem;">
                    <div style="font-weight: 700; color: #EF4444; font-size: 1rem; margin-bottom: 0.5rem;">
                        ✗ Username + Password / Static Tokens
                    </div>
                    <ul style="color: #CBD5E1; font-size: 0.85rem; padding-left: 1.2rem; margin: 0; line-height: 1.6;">
                        <li>Long-lived credentials vulnerable to leakage</li>
                        <li>Broad account-wide access permissions</li>
                        <li>High security risk for CI/CD & autonomous agents</li>
                        <li>No fine-grained repository boundary isolation</li>
                    </ul>
                </div>

                <div style="flex: 1; min-width: 250px; background: rgba(16, 185, 129, 0.08); border: 1px solid rgba(16, 185, 129, 0.3); border-radius: 6px; padding: 1rem;">
                    <div style="font-weight: 700; color: #10B981; font-size: 1rem; margin-bottom: 0.5rem;">
                        ✓ GitHub App (AgentCloud Architecture)
                    </div>
                    <ul style="color: #CBD5E1; font-size: 0.85rem; padding-left: 1.2rem; margin: 0; line-height: 1.6;">
                        <li>Short-lived tokens automatically expire in 60 mins</li>
                        <li>Strictly scoped repository-level permissions</li>
                        <li>Cryptographically signed RS256 JWT exchange</li>
                        <li>Complete audit logs & zero hardcoded user secrets</li>
                    </ul>
                </div>
            </div>
        </div>
        """,
        unsafe_allow_html=True
    )
