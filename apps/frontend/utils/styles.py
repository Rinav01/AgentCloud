"""CSS styling for AgentCloud Streamlit Control Plane (Stitch design system)."""

import streamlit as st

STITCH_CSS = """
<style>
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap');

/* Base reset & typography */
html, body, [class*="css"] {
    font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif !important;
    color: #F8FAFC !important;
    background-color: #0B0F17 !important;
}

/* Hide default streamlit chrome */
#MainMenu {visibility: hidden;}
footer {visibility: hidden;}
.stDeployButton {display:none;}
header {background-color: transparent !important;}

/* Main App Container */
.main .block-container {
    padding-top: 1.5rem !important;
    padding-bottom: 3rem !important;
    max-width: 95% !important;
}

/* Sidebar styling */
[data-testid="stSidebar"] {
    background-color: #111827 !important;
    border-right: 1px solid #1E293B !important;
}

[data-testid="stSidebar"] [data-testid="stMarkdownContainer"] {
    color: #F8FAFC !important;
}

/* Top Header Bar */
.agentcloud-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    background-color: #111827;
    border: 1px solid #1E293B;
    border-radius: 8px;
    padding: 0.75rem 1.25rem;
    margin-bottom: 1.5rem;
}

.header-title {
    font-size: 1.25rem;
    font-weight: 700;
    color: #F8FAFC;
    letter-spacing: -0.02em;
    display: flex;
    align-items: center;
    gap: 0.5rem;
}

.header-badges {
    display: flex;
    align-items: center;
    gap: 0.75rem;
}

/* Status Badges */
.badge {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    padding: 0.25rem 0.65rem;
    border-radius: 9999px;
    font-size: 0.75rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
}

.badge-real {
    background: rgba(16, 185, 129, 0.15);
    color: #10B981;
    border: 1px solid rgba(16, 185, 129, 0.3);
}

.badge-demo {
    background: rgba(245, 158, 11, 0.15);
    color: #F59E0B;
    border: 1px solid rgba(245, 158, 11, 0.3);
}

.badge-presentation {
    background: rgba(99, 102, 241, 0.15);
    color: #8B5CF6;
    border: 1px solid rgba(139, 92, 246, 0.3);
}

/* Metric Cards */
.metric-card {
    background-color: #111827;
    border: 1px solid #1E293B;
    border-radius: 8px;
    padding: 1rem 1.25rem;
    box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.3);
    transition: transform 0.15s ease, border-color 0.15s ease;
}

.metric-card:hover {
    border-color: #6366F1;
}

.metric-label {
    font-size: 0.8rem;
    font-weight: 500;
    color: #94A3B8;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    margin-bottom: 0.25rem;
}

.metric-value {
    font-size: 1.75rem;
    font-weight: 700;
    color: #F8FAFC;
    font-family: 'JetBrains Mono', monospace !important;
}

.metric-trend {
    font-size: 0.8rem;
    font-weight: 600;
    margin-top: 0.25rem;
}

.trend-up { color: #10B981; }
.trend-down { color: #6366F1; }
.trend-warn { color: #F59E0B; }

/* Panels & Cards */
.stitch-panel {
    background-color: #111827;
    border: 1px solid #1E293B;
    border-radius: 8px;
    padding: 1.25rem;
    margin-bottom: 1.25rem;
}

.stitch-panel-title {
    font-size: 1rem;
    font-weight: 600;
    color: #F8FAFC;
    margin-bottom: 1rem;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    border-bottom: 1px solid #1E293B;
    padding-bottom: 0.5rem;
}

/* Horizontal Pipeline */
.pipeline-container {
    display: flex;
    gap: 0.5rem;
    overflow-x: auto;
    padding: 0.5rem 0 1rem 0;
}

.pipeline-node {
    flex: 1;
    min-width: 105px;
    background: #111827;
    border: 1px solid #1E293B;
    border-radius: 6px;
    padding: 0.65rem;
    font-size: 0.75rem;
    position: relative;
}

.pipeline-node.status-success {
    border-color: rgba(16, 185, 129, 0.6);
    box-shadow: 0 0 8px rgba(16, 185, 129, 0.15);
}

.pipeline-node.status-running {
    border-color: rgba(99, 102, 241, 0.8);
    background: rgba(99, 102, 241, 0.08);
    box-shadow: 0 0 10px rgba(99, 102, 241, 0.25);
}

.pipeline-node.status-warning {
    border-color: rgba(245, 158, 11, 0.6);
}

.pipeline-node.status-failed {
    border-color: rgba(239, 68, 68, 0.6);
}

.pipeline-node.status-pending {
    border-color: #1E293B;
    opacity: 0.6;
}

.pipeline-step-num {
    font-family: 'JetBrains Mono', monospace;
    font-size: 0.65rem;
    color: #94A3B8;
    font-weight: 700;
}

.pipeline-step-title {
    font-weight: 600;
    color: #F8FAFC;
    font-size: 0.8rem;
    margin: 0.2rem 0;
    white-space: nowrap;
}

.pipeline-step-status {
    font-weight: 600;
    font-size: 0.7rem;
}

.pipeline-step-time {
    font-family: 'JetBrains Mono', monospace;
    font-size: 0.65rem;
    color: #64748B;
    margin-top: 0.2rem;
}

/* Terminal View */
.terminal-window {
    background-color: #06090E;
    border: 1px solid #1E293B;
    border-radius: 6px;
    padding: 1rem;
    font-family: 'JetBrains Mono', monospace;
    font-size: 0.825rem;
    line-height: 1.5;
    color: #E2E8F0;
    max-height: 400px;
    overflow-y: auto;
}

.terminal-line {
    display: flex;
    gap: 0.75rem;
    margin-bottom: 0.25rem;
}

.terminal-time { color: #64748B; }
.log-info { color: #38BDF8; }
.log-success { color: #34D399; }
.log-warn { color: #FBBF24; }
.log-error { color: #F87171; font-weight: 600; }

/* Custom Streamlit Buttons */
.stButton > button {
    background-color: #6366F1 !important;
    color: #FFFFFF !important;
    border: none !important;
    border-radius: 6px !important;
    font-weight: 600 !important;
    padding: 0.4rem 1rem !important;
    transition: background-color 0.2s ease, transform 0.1s ease !important;
}

.stButton > button:hover {
    background-color: #4F46E5 !important;
}

.stButton > button:active {
    transform: scale(0.98);
}

/* Secondary Button override */
.secondary-btn .stButton > button {
    background-color: #1E293B !important;
    color: #F8FAFC !important;
    border: 1px solid #334155 !important;
}

.secondary-btn .stButton > button:hover {
    background-color: #334155 !important;
}

/* Data table styling */
div[data-testid="stTable"] {
    background-color: #111827 !important;
    border-radius: 6px;
}

table {
    color: #F8FAFC !important;
}

th {
    background-color: #1E293B !important;
    color: #94A3B8 !important;
    font-weight: 600 !important;
}

/* Inputs styling */
.stTextInput > div > div > input,
.stSelectbox > div > div > div {
    background-color: #111827 !important;
    color: #F8FAFC !important;
    border: 1px solid #1E293B !important;
    border-radius: 6px !important;
}

/* Sidebar status box */
.sidebar-status-box {
    background-color: #0B0F17;
    border: 1px solid #1E293B;
    border-radius: 6px;
    padding: 0.75rem;
    margin-top: 1.5rem;
    font-size: 0.75rem;
}

.sidebar-status-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 0.4rem;
}

.status-dot {
    height: 8px;
    width: 8px;
    border-radius: 50%;
    display: inline-block;
    margin-right: 0.3rem;
}

.dot-green { background-color: #10B981; box-shadow: 0 0 6px #10B981; }
.dot-amber { background-color: #F59E0B; box-shadow: 0 0 6px #F59E0B; }
.dot-red { background-color: #EF4444; box-shadow: 0 0 6px #EF4444; }

</style>
"""

def inject_stitch_styles():
    """Inject Stitch dark design system styles into the Streamlit app."""
    css = STITCH_CSS
    
    if st.session_state.get("presentation_mode", False):
        css += """
        <style>
        [data-testid="stSidebar"] { display: none !important; }
        [data-testid="collapsedControl"] { display: none !important; }
        </style>
        """
        
    st.markdown(css, unsafe_allow_html=True)
