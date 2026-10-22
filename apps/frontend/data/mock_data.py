"""Mock data provider for AgentCloud Streamlit UI fallback and presentation mode."""

def get_demo_pipeline_stages():
    """Return the 10-stage horizontal hero pipeline data."""
    return [
        {
            "id": "01",
            "name": "Auth",
            "subtitle": "GitHub App",
            "status": "SUCCESS",
            "duration": "182 ms",
            "detail": "App ID authenticated & verified via JWT"
        },
        {
            "id": "02",
            "name": "Token",
            "subtitle": "Installation",
            "status": "SUCCESS",
            "duration": "43 ms",
            "detail": "Short-lived token generated (1h expiry)"
        },
        {
            "id": "03",
            "name": "Repository",
            "subtitle": "Clone & Scan",
            "status": "SUCCESS",
            "duration": "1.4 sec",
            "detail": "AgentCloud repo cloned to isolated host target"
        },
        {
            "id": "04",
            "name": "Sandbox",
            "subtitle": "Docker Container",
            "status": "SUCCESS",
            "duration": "680 ms",
            "detail": "Container sbx-cnt-a91bc83f ready (isolated net)"
        },
        {
            "id": "05",
            "name": "Agent",
            "subtitle": "Autonomous Fix",
            "status": "SUCCESS",
            "duration": "12.8 sec",
            "detail": "Remediation agent analyzed AST & AST diff"
        },
        {
            "id": "06",
            "name": "Modify",
            "subtitle": "7 Files Changed",
            "status": "SUCCESS",
            "duration": "2.1 sec",
            "detail": "Applied fixes to backend & docker-tester"
        },
        {
            "id": "07",
            "name": "Testing",
            "subtitle": "pytest Suite",
            "status": "SUCCESS",
            "duration": "18.4 sec",
            "detail": "39/42 unit & integration tests passed"
        },
        {
            "id": "08",
            "name": "Validation",
            "subtitle": "Security Gate",
            "status": "SUCCESS",
            "duration": "410 ms",
            "detail": "No credentials exposed; zero escape flags"
        },
        {
            "id": "09",
            "name": "Commit",
            "subtitle": "SHA b91ca42",
            "status": "SUCCESS",
            "duration": "120 ms",
            "detail": "Signed commit created: 'fix(sandbox): remediate DoS'"
        },
        {
            "id": "10",
            "name": "Push",
            "subtitle": "GitHub Origin",
            "status": "SUCCESS",
            "duration": "890 ms",
            "detail": "Pushed to branch fix/sandbox-security-remediation"
        },
    ]

def get_demo_kpis():
    """Return top level overview metrics."""
    return {
        "execution_time": "37.2 sec",
        "execution_time_trend": "-18%",
        "test_pass_rate": "92.8%",
        "test_pass_trend": "+4.2%",
        "files_modified": 7,
        "files_modified_trend": "+2",
        "git_push_status": "SUCCESS"
    }

def get_demo_github_auth():
    """Return GitHub App authentication details."""
    return {
        "app_id": "****1234",
        "installation_id": "****8F21",
        "app_name": "agentcloud-dev-a34656",
        "authenticated_at": "10:31:02",
        "expires_at": "11:31:02 (in 54m)",
        "api_response_time": "182 ms",
        "token_masked": "gh-app-••••••••",
        "permissions": [
            {"permission": "Contents", "access": "Read/Write"},
            {"permission": "Metadata", "access": "Read"},
            {"permission": "Pull Requests", "access": "Read/Write"},
            {"permission": "Issues", "access": "Read"},
            {"permission": "Actions", "access": "Read"},
        ]
    }

def get_demo_repository():
    """Return repository details."""
    return {
        "full_name": "AgentCloud/AgentCloud",
        "owner": "AgentCloud",
        "name": "AgentCloud",
        "default_branch": "main",
        "current_commit": "a83f91c",
        "size": "14.2 MB",
        "files_count": 84,
        "last_commit_msg": "feat: add docker-tester observability endpoint",
        "installation_id": "****8F21",
        "file_tree": [
            "apps/",
            "├── backend/ (FastAPI control plane)",
            "│   ├── main.py",
            "│   ├── github_auth.py",
            "│   ├── sandbox_routes.py",
            "│   └── remediation_routes.py",
            "└── frontend/ (Streamlit control plane)",
            "    └── app.py",
            "services/",
            "├── repo-scanner/ (Phase 2 AST analyzer)",
            "└── docker-tester/ (Phase 1 sandbox execution)",
            "    └── src/sandbox/docker_provider.py",
            "scripts/",
            "└── run_all_tests.sh",
            "Dockerfile.sandbox"
        ]
    }

def get_demo_sandbox():
    """Return active sandbox details."""
    return {
        "sandbox_id": "sbx-a91bc83f12ef",
        "container_id": "cnt-7f8e9a2b",
        "image": "agentcloud-sandbox:latest",
        "cpu_limit": "2.0 Cores (200,000 nano_cpus)",
        "memory_limit": "2048 MB (2.0 GB)",
        "pids_limit": 100,
        "network_policy": "internal (bridge enable_icc=false)",
        "working_dir": "/workspace",
        "timeout": "300 sec",
        "status": "RUNNING",
        "start_time": "10:31:06",
        "exit_code": 0,
        "security_features": [
            {"name": "Filesystem Isolation", "active": True, "detail": "Isolated host dir mapped to /workspace"},
            {"name": "Resource Limits", "active": True, "detail": "Enforced nano_cpus, memory & pids limits"},
            {"name": "Execution Timeout", "active": True, "detail": "Thread-pool forced process termination"},
            {"name": "Restricted Network", "active": True, "detail": "Internal bridge; no inter-container chatter"},
            {"name": "Non-root Execution", "active": True, "detail": "privileged=False, no-new-privileges:true"},
            {"name": "Temporary Workspace", "active": True, "detail": "Idempotent host workspace cleanup"},
            {"name": "Path Traversal Protection", "active": True, "detail": "Strict relative_to check on upload"}
        ],
        "available_tech": [
            {"name": "gVisor (runsc)", "status": "Available / Supported"},
            {"name": "Firecracker MicroVM", "status": "Available / Supported"},
            {"name": "Kata Containers", "status": "Available / Supported"},
            {"name": "Wasmtime / WebAssembly", "status": "Available / Supported"}
        ]
    }

def get_demo_agent_execution():
    """Return active agent execution details."""
    return {
        "execution_id": "exec-994827a1",
        "agent_id": "agent-remediation-v3",
        "task": "Remediate container DoS resource vulnerability & test runner timeout",
        "start_time": "10:31:12",
        "end_time": "10:31:45",
        "duration": "33.0 sec",
        "files_analyzed": 18,
        "files_modified": 7,
        "commands_executed": 12,
        "test_status": "PASSED (39/42)",
        "timeline": [
            {"time": "10:31:02", "step": "Repository cloned", "status": "COMPLETED"},
            {"time": "10:31:04", "step": "Repository scanned & dependencies detected", "status": "COMPLETED"},
            {"time": "10:31:08", "step": "Docker sandbox created & isolated", "status": "COMPLETED"},
            {"time": "10:31:10", "step": "Docker image built and Agent initiated inside", "status": "COMPLETED"},
            {"time": "10:31:11", "step": "Agent checked for Dockerfile (Not found)", "status": "COMPLETED"},
            {"time": "10:31:12", "step": "Agent created Dockerfile inside sandbox environment", "status": "COMPLETED"},
            {"time": "10:31:14", "step": "Remediation Agent initialized", "status": "COMPLETED"},
            {"time": "10:31:18", "step": "AST diff & security vulnerabilities analyzed", "status": "COMPLETED"},
            {"time": "10:31:25", "step": "Code modifications generated & applied", "status": "COMPLETED"},
            {"time": "10:31:34", "step": "Automated test suite started in sandbox", "status": "COMPLETED"},
            {"time": "10:31:42", "step": "Tests validated & pass criteria met", "status": "COMPLETED"},
            {"time": "10:31:45", "step": "Git commit & push to GitHub origin", "status": "COMPLETED"}
        ]
    }

def get_demo_testing():
    """Return test execution breakdown."""
    return {
        "total": 42,
        "passed": 39,
        "failed": 2,
        "skipped": 1,
        "pass_rate": 92.8,
        "duration": "18.4s",
        "suites": [
            {"suite": "Backend", "path": "apps/backend/tests", "total": 12, "passed": 12, "failed": 0, "duration": "4.2s"},
            {"suite": "Repo Scanner", "path": "services/repo-scanner/tests", "total": 8, "passed": 7, "failed": 1, "duration": "2.1s"},
            {"suite": "Docker Tester Unit", "path": "services/docker-tester/tests/unit", "total": 15, "passed": 14, "failed": 1, "duration": "6.3s"},
            {"suite": "Docker Sandbox Core", "path": "services/docker-tester/src/sandbox", "total": 7, "passed": 6, "failed": 0, "duration": "5.8s"},
        ],
        "terminal_output": """[INFO]  ===================================================
[INFO]  Backend -- apps/backend/tests
[INFO]  ===================================================
[INFO]  Python : /usr/bin/python3
[INFO]  Target : tests
[PASS]  Backend -- all 12 tests passed (4.2s)

[INFO]  ===================================================
[INFO]  Repo-scanner -- services/repo-scanner/tests
[INFO]  ===================================================
[PASS]  7 passed, 1 failed (2.1s) -- test_ast_visitor.py:L45 assertion warning

[INFO]  ===================================================
[INFO]  Docker-tester -- unit tests
[INFO]  ===================================================
[PASS]  14 passed, 1 failed (6.3s)

[INFO]  ===================================================
[INFO]  TEST SUMMARY
[PASS]  Suites passed : 4/4
[PASS]  Total Test Pass Rate : 92.8%"""
    }

def get_demo_git_ops():
    """Return Git operations details."""
    return {
        "repository": "AgentCloud/AgentCloud",
        "branch": "fix/sandbox-security-remediation",
        "before_commit": "a83f91c",
        "after_commit": "b91ca42",
        "files_changed_count": 7,
        "insertions": 214,
        "deletions": 73,
        "commit_message": "fix(sandbox): remediate container resource DoS & enforce timeout boundaries",
        "push_status": "SUCCESS",
        "changed_files": [
            {"path": "apps/backend/main.py", "status": "MODIFIED", "diff": "@@ -21,6 +21,12 @@\n+ from sandbox_routes import router as sandbox_router\n+ app.include_router(sandbox_router)"},
            {"path": "services/docker-tester/src/sandbox/docker_provider.py", "status": "MODIFIED", "diff": "@@ -104,4 +104,8 @@\n+ driver_opts = {'com.docker.network.bridge.enable_icc': 'false'}\n+ mem_limit=config.memory_limit_bytes"},
            {"path": "services/repo-scanner/agent/remediation_agent.py", "status": "ADDED", "diff": "@@ -0,0 +1,142 @@\n+ class RemediationOrchestrator:\n+     def remediate(self, issues, analysis):\n+         ..."},
            {"path": "Dockerfile.sandbox", "status": "MODIFIED", "diff": "@@ -1,5 +1,8 @@\n- FROM python:3.10-slim\n+ FROM python:3.11-slim\n+ RUN useradd -m -u 1000 sandboxuser"},
        ]
    }

def get_demo_logs():
    """Return log entries for execution log viewer."""
    return [
        {"time": "10:31:02", "level": "INFO", "service": "GITHUB", "msg": "Starting GitHub App authentication workflow"},
        {"time": "10:31:03", "level": "INFO", "service": "GITHUB", "msg": "Signing JWT with GitHub App Private Key (App ID ****1234)"},
        {"time": "10:31:03", "level": "SUCCESS", "service": "GITHUB", "msg": "Installation token generated successfully (expires in 3600s)"},
        {"time": "10:31:04", "level": "INFO", "service": "SCANNER", "msg": "Cloning target repository AgentCloud/AgentCloud"},
        {"time": "10:31:05", "level": "SUCCESS", "service": "SCANNER", "msg": "Repository cloned to temporary workspace /tmp/agentcloud_sandboxes"},
        {"time": "10:31:06", "level": "INFO", "service": "SANDBOX", "msg": "Provisioning Docker sandbox container sbx-cnt-a91bc83f"},
        {"time": "10:31:07", "level": "INFO", "service": "SANDBOX", "msg": "Applying resource limits: 200m CPU, 2048MB Mem, 100 PIDs"},
        {"time": "10:31:08", "level": "SUCCESS", "service": "SANDBOX", "msg": "Docker container active & internal bridge network attached"},
        {"time": "10:31:09", "level": "INFO", "service": "AGENT", "msg": "Building Docker image and launching Agent inside container"},
        {"time": "10:31:10", "level": "WARN", "service": "AGENT", "msg": "Scanning workspace... Dockerfile not found."},
        {"time": "10:31:11", "level": "SUCCESS", "service": "AGENT", "msg": "Successfully created new Dockerfile inside the sandbox environment"},
        {"time": "10:31:12", "level": "INFO", "service": "AGENT", "msg": "Autonomous Remediation Agent v3 started"},
        {"time": "10:31:18", "level": "INFO", "service": "AGENT", "msg": "Analyzed AST tree. Identified 3 security remediation targets"},
        {"time": "10:31:25", "level": "SUCCESS", "service": "AGENT", "msg": "Modified 7 files in sandbox workspace"},
        {"time": "10:31:34", "level": "INFO", "service": "TESTER", "msg": "Executing pytest test runner in sandbox environment"},
        {"time": "10:31:42", "level": "SUCCESS", "service": "TESTER", "msg": "Test suite completed: 39/42 tests passed (92.8%)"},
        {"time": "10:31:45", "level": "INFO", "service": "GIT", "msg": "Creating signed git commit (SHA b91ca42)"},
        {"time": "10:31:47", "level": "SUCCESS", "service": "GIT", "msg": "Changes successfully pushed to GitHub origin branch fix/sandbox-security-remediation"},
    ]
