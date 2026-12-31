# Repository Scanner Service

The **Repository Scanner** (`services/repo-scanner`) is AgentCloud's static codebase analyzer. It inspects local folders or cloned git repositories to automatically discover tech stacks, backend and frontend frameworks, package managers, Docker manifests, build scripts, and environment configurations.

---

## Key Features

- **Multi-Framework Backend Detection**:
  - **Python**: Detects `FastAPI`, `Flask`, and `Django` from `requirements.txt`, `pyproject.toml`, and `Pipfile`.
  - **Node.js**: Detects `Express`, `NestJS`, and `Koa` from `package.json`.
- **Modern Frontend Detection**:
  - Detects `React`, `Next.js`, `Vue`, `Angular`, and `Svelte` from dependencies in `package.json`.
  - Identifies package managers (`pnpm`, `yarn`, `bun`, `npm`) based on lockfiles (`pnpm-lock.yaml`, `yarn.lock`, `bun.lockb`).
  - Extracts build and start commands (`package.json -> scripts.build`, `scripts.start`).
- **Docker & Compose Detection**:
  - Scans for `Dockerfile`, `docker-compose.yml`, and `docker-compose.yaml` throughout the repository tree.
- **Environment & Configuration Discovery**:
  - Discovers `.env`, `.env.example`, and `.env.sample` files.
- **Deep Inspection Engine (`analyzer/`)**:
  - **Framework & Component Detection**: Classifies backend, frontend, worker, and CLI components with confidence metrics (`ComponentClassifier`, `BackendDetector`, `FrontendDetector`).
  - **Database Discovery**: Discovers PostgreSQL, MySQL, SQLite, MongoDB, Redis, and ORM configs (`DatabaseDetector`).
  - **Environment & Secrets Audit**: Scans `.env`, `.env.example`, and code usages to identify required environment variables and missing secrets (`EnvironmentDetector`).
  - **Infrastructure Detection**: Finds `Dockerfile`, `docker-compose.yml`, Helm charts, and CI/CD workflows (`InfrastructureDetector`).
  - **Readiness Rules Engine**: Validates deployment readiness, emits blocking vs non-blocking issues, and marks remediable targets (`ReadinessEngine`).
- **AI Remediation Agent (`agent/`)**:
  - **Multi-Provider LLM Integration**: Pluggable support for Gemini, Groq (Llama-3), and OpenAI API providers (`llm_providers.py`).
  - **Sandbox Tools**: Safely inspects files, edits code, creates Dockerfiles, executes validation commands, and calculates unified git diffs directly in the container (`sandbox_tools.py`).
- **Ephemeral Workspace Management (`WorkspaceManager`)**:
  - Provides temporary, UUID-isolated workspace directories for safely cloning and inspecting repositories.
- **CLI & Programmatic APIs**:
  - Can be invoked directly as a Python CLI module or integrated into FastAPI backends and Docker sandboxes.

---

## Architecture & Data Flow

```mermaid
graph TD
    A[Cloned Workspace / Sandbox Workspace] --> B[EvidenceCollector]
    B --> C[ComponentClassifier & Detectors]
    C --> D[DatabaseDetector & EnvironmentDetector]
    D --> E[InfrastructureDetector]
    E --> F[ReadinessEngine]
    F --> G[DeploymentReadinessAnalysis Schema]
    G -->|Identifies Blocking Issues| H[RemediationAgent]
    H -->|Executes Tools in Sandbox| I[SandboxTools: read, write, run, git_diff]
    I -->|Fixes Code/Configs| A
```

---

## Output Schema (`DeploymentReadinessAnalysis`)

The analysis produces a strongly-typed Pydantic model (`DeploymentReadinessAnalysis`):

```json
{
  "repository_name": "sample-project",
  "repository_type": "single_project",
  "application_type": "full_stack",
  "languages": ["python", "typescript"],
  "components": [
    {
      "type": "backend",
      "root": "apps/backend",
      "framework": "FastAPI",
      "language": "python",
      "package_manager": "pip",
      "confidence": 0.95
    },
    {
      "type": "frontend",
      "root": "apps/web",
      "framework": "Next.js",
      "language": "typescript",
      "package_manager": "pnpm",
      "confidence": 0.98
    }
  ],
  "database": {
    "detected": true,
    "primary_database": "postgresql",
    "orm": "sqlalchemy"
  },
  "environment": {
    "has_env_file": false,
    "has_env_example": true,
    "required_variables": ["DATABASE_URL", "JWT_SECRET_KEY"],
    "missing_secrets": ["DATABASE_URL"]
  },
  "infrastructure": {
    "has_dockerfile": true,
    "has_compose": false
  },
  "readiness": {
    "deployment_ready": false,
    "status": "blocked",
    "blocking_count": 1,
    "warning_count": 0,
    "issues": [
      {
        "id": "MISSING_ENV_SECRET",
        "severity": "error",
        "deployment_blocking": true,
        "component": "backend",
        "message": "Missing required environment configuration: DATABASE_URL",
        "resolution": {
          "type": "auto_generate",
          "agent_allowed": true,
          "target_path": ".env"
        }
      }
    ]
  }
}
```

---

## Component Reference

### 1. `analyzer.repository_analyzer.RepositoryAnalyzer`
The master orchestrator that triggers sub-analyzers and compiles the aggregate `DeploymentReadinessAnalysis` output.

```python
from pathlib import Path
from analyzer.repository_analyzer import RepositoryAnalyzer

analyzer = RepositoryAnalyzer(Path("/path/to/repo"))
analysis = analyzer.analyze()

print(f"Repository: {analysis.repository_name}")
print(f"Deployment Ready: {analysis.readiness.deployment_ready}")
print(f"Blocking Issues: {analysis.readiness.blocking_count}")
```

### 2. `agent.remediation_agent.RemediationAgent`
The autonomous agent responsible for diagnosing readiness issues, invoking LLMs, executing tool actions, and generating code diffs.

```python
from agent.remediation_agent import RemediationAgent
from agent.sandbox_tools import SandboxTools

tools = SandboxTools(sandbox_id="sbx-123", container_id="...")
agent = RemediationAgent(tools=tools, provider="gemini")
result = agent.remediate_repository(analysis)
```

### 3. `workspace.manager.WorkspaceManager`
Helper class for provisioning and safely tearing down temporary workspaces.

```python
from workspace.manager import WorkspaceManager

# Create a temporary workspace in temp directory
workspace_path = WorkspaceManager.create_workspace()
print("Workspace created at:", workspace_path)

try:
    # Clone repository or extract files into workspace_path
    ...
finally:
    # Safely remove workspace and all contents
    WorkspaceManager.cleanup(workspace_path)
```

---

## CLI Usage

You can run the analyzer directly from the command line on any directory:

```bash
# Analyze current directory
python -m analyzer.repository_analyzer .

# Analyze specific repository folder
python -m analyzer.repository_analyzer /path/to/target/repository
```
