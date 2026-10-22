import type { Repository, ToolCallLog, UserActionRequest } from "../types";

export const DEMO_SESSION = "demo-session-7c1f";
export const DEMO_SANDBOX = "sbx-7f3a9c21e0b4";

export const DEMO_REPOS: Repository[] = [
  repo(918274, "tasktrack", "kiit-major/tasktrack", true, "main"),
  repo(918275, "campus-events", "kiit-major/campus-events", false, "main"),
  repo(918276, "ml-notes-api", "kiit-major/ml-notes-api", true, "develop"),
  repo(918277, "portfolio-site", "rinav/portfolio-site", false, "main"),
  repo(918278, "attendance-bot", "rohan/attendance-bot", true, "master"),
];

function repo(id: number, name: string, full: string, priv: boolean, branch: string): Repository {
  return {
    id,
    name,
    full_name: full,
    private: priv,
    html_url: `https://github.com/${full}`,
    clone_url: `https://github.com/${full}.git`,
    default_branch: branch,
  };
}

/** What the Gemini remediation agent does on the sample repo, step by step. */
export const DEMO_TOOL_CALLS: ToolCallLog[] = [
  t("list_files", { path: "." }, "18 entries: backend/, frontend/, README.md, .gitignore"),
  t("read_file", { path: "backend/requirements.txt" }, "fastapi, uvicorn, sqlalchemy, psycopg2-binary, alembic, pyjwt, redis"),
  t("read_file", { path: "backend/app/main.py" }, "FastAPI app `app` in app/main.py, /health route"),
  t("search_files", { pattern: "os\\.(getenv|environ)", file_pattern: "*.py" }, "3 matches: DATABASE_URL, JWT_SECRET, REDIS_URL"),
  t("read_file", { path: "frontend/package.json" }, "Vite + React 18, build: vite build"),
  t("write_file", { path: "backend/Dockerfile" }, "Wrote 12 lines"),
  t("write_file", { path: "backend/.dockerignore" }, "Wrote 7 lines"),
  t("write_file", { path: "frontend/Dockerfile" }, "Wrote 12 lines (multi-stage, nginx serve)"),
  t("write_file", { path: "frontend/.dockerignore" }, "Wrote 7 lines"),
  t("run_command", { command: "python -c \"import ast;ast.parse(open('backend/app/main.py').read())\"" }, "exit 0"),
  t("write_file", { path: "docker-compose.yml" }, "Wrote 23 lines: backend, frontend, db, redis"),
  t("write_file", { path: ".env.example" }, "Wrote 3 placeholder variables"),
  t("write_file", { path: ".dockerignore" }, "Wrote 7 lines"),
  t("git_diff", {}, "8 files changed, 76 insertions"),
  t("run_analyzer", {}, "4 issues left: 2 blocking (need secrets from you)"),
];

function t(tool_name: string, args: Record<string, unknown>, result_summary: string): ToolCallLog {
  return { sequence: 0, tool_name, arguments: args, result_summary, success: true };
}
DEMO_TOOL_CALLS.forEach((c, i) => (c.sequence = i + 1));

export const DEMO_USER_ACTIONS: UserActionRequest[] = [
  {
    issue_id: "DATABASE_URL_MISSING",
    message: "A PostgreSQL database is used but DATABASE_URL is not provided.",
    actions: ["Provide a managed PostgreSQL connection string", "Or let AgentCloud provision a database"],
    description: "The agent never invents credentials.",
  },
  {
    issue_id: "SECRET_MISSING_JWT_SECRET",
    message: "Secret environment variable 'JWT_SECRET' is required but not provided.",
    actions: ["Add JWT_SECRET to this deployment's secrets"],
    description: null,
  },
];

/** Log lines the sandbox emits, keyed by the phase it is in. */
export const DEMO_LOGS: Record<string, string[]> = {
  PREPARING: [
    "Creating isolated network sbx-net-sbx-7f3a9c21e0b4 (icc disabled)",
    "Starting container from agentcloud-analyzer-sandbox:latest",
    "Limits applied: 1.0 CPU, 1g memory, 100 pids",
  ],
  BUILDING: [
    "Step 1/9 : FROM python:3.11-slim",
    "Step 4/9 : RUN pip install --no-cache-dir -r requirements.txt",
    "Collecting fastapi==0.115.4",
    "Collecting sqlalchemy==2.0.36",
    "Successfully installed 31 packages",
    "Step 9/9 : CMD [\"uvicorn\", \"app.main:app\", \"--host\", \"0.0.0.0\"]",
    "Successfully tagged agentcloud/app-tasktrack:3f9e2a1",
  ],
  HEALTH_CHECK: [
    "INFO:     Started server process [7]",
    "INFO:     Waiting for application startup.",
    "INFO:     Application startup complete.",
    "INFO:     Uvicorn running on http://0.0.0.0:8000",
    "INFO:     127.0.0.1 - \"GET /health HTTP/1.1\" 200 OK",
  ],
  FUNCTIONAL_TEST: [
    "Running smoke tests against http://app:8000",
    "GET /health ... 200 (11 ms)",
    "GET /docs ... 200 (24 ms)",
    "WARN: GET /tasks returned 503 until DATABASE_URL is set",
    "3 checks, 2 passed, 1 skipped",
  ],
  RUNNING: ["Routing tasktrack.apps.agentcloud.dev to container app-tasktrack", "INFO:     \"GET / HTTP/1.1\" 200 OK"],
};

export const DEMO_PROCESSES = [
  { command: "sh -c trap 'exit 0' TERM INT; sleep infinity & wait", base: 0.1, mem: 1.2 },
  { command: "sleep infinity", base: 0.0, mem: 0.4 },
  { command: "uvicorn app.main:app --host 0.0.0.0 --port 8000", base: 6, mem: 58 },
  { command: "python -m pip install -r requirements.txt", base: 38, mem: 94 },
  { command: "git clone --depth 1 https://github.com/kiit-major/tasktrack.git", base: 12, mem: 22 },
  { command: "python /opt/agentcloud/analyzer/repository_analyzer.py /workspace/repository", base: 18, mem: 41 },
];
