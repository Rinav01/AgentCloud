'use client';

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import type { ProcessBubbleInput } from './svgChartUtils';

/* ============================================================================
   1. Packet Event Bus (Drives animated glowing packets on SystemTopologyMap)
   ============================================================================ */

export type PacketPhase = 'github' | 'analyzer' | 'agent' | 'sandbox' | 'deploy' | 'api';

export interface PacketEmitEvent {
  route: string[];
  phase: PacketPhase;
  label?: string;
}

type PacketListener = (event: PacketEmitEvent) => void;
const packetListeners = new Set<PacketListener>();

export function emitServicePacket(
  route: string[],
  phase: PacketPhase = 'api',
  label = ''
): void {
  const evt: PacketEmitEvent = { route, phase, label };
  packetListeners.forEach((listener) => {
    try {
      listener(evt);
    } catch {
      // Ignore listener errors
    }
  });
}

export function subscribeServicePackets(listener: PacketListener): () => void {
  packetListeners.add(listener);
  return () => {
    packetListeners.delete(listener);
  };
}

/* ============================================================================
   2. Rich Demo Datasets (Ported from agentcloud-demo_(1).html)
   ============================================================================ */

export interface DemoRepoItem {
  id: number;
  name: string;
  full_name: string;
  html_url: string;
  default_branch: string;
  private: boolean;
  description: string;
  language: string;
  stars: number;
  updated_at: string;
}

export const DEMO_REPOS: DemoRepoItem[] = [
  {
    id: 100,
    name: 'demo-fastapi',
    full_name: 'agentcloud/demo-fastapi',
    html_url: 'https://github.com/agentcloud/demo-fastapi',
    default_branch: 'main',
    private: false,
    description: 'Prepared YC Demo: FastAPI service with /healthz — builds and deploys reliably in seconds',
    language: 'Python',
    stars: 120,
    updated_at: '2026-12-01T12:00:00Z',
  },
  {
    id: 101,
    name: 'tasktrack',
    full_name: 'acme/tasktrack',
    html_url: 'https://github.com/acme/tasktrack',
    default_branch: 'main',
    private: false,
    description: 'React + FastAPI task tracker with PostgreSQL',
    language: 'TypeScript',
    stars: 42,
    updated_at: '2026-04-12T14:22:00Z',
  },
  {
    id: 102,
    name: 'noteflow-api',
    full_name: 'acme/noteflow-api',
    html_url: 'https://github.com/acme/noteflow-api',
    default_branch: 'main',
    private: true,
    description: 'Markdown sync service — Express + Prisma',
    language: 'TypeScript',
    stars: 8,
    updated_at: '2026-04-10T09:11:00Z',
  },
  {
    id: 103,
    name: 'demo-broken',
    full_name: 'agentcloud/demo-broken',
    html_url: 'https://github.com/agentcloud/demo-broken',
    default_branch: 'main',
    private: false,
    description: 'Failure & Auto-Remediation Demo: starts with failing /healthz, auto-repairs, and recovers to LIVE',
    language: 'Python',
    stars: 19,
    updated_at: '2026-12-01T10:00:00Z',
  },
];

export interface ScannerIssueItem {
  severity: 'error' | 'warning' | 'info';
  component: string;
  message: string;
  remediation: string;
}

export interface ScannerComponentInfo {
  framework: string;
  language: string;
  confidence: number;
  path: string;
  port: number;
  build_cmd?: string;
  start_cmd: string;
  evidence: {
    dependencies: string[];
    config_files: string[];
    folder_names: string[];
    source_files: string[];
  };
}

export interface ScannerAnalysisResult {
  classification: string;
  readiness_score: number;
  components: {
    frontend: ScannerComponentInfo;
    backend: ScannerComponentInfo;
  };
  infrastructure: {
    has_dockerfile: boolean;
    has_docker_compose: boolean;
    has_nginx_config: boolean;
    database: string;
    migration_tool: string;
  };
  environment_variables: {
    key: string;
    source: string;
    required: boolean;
    has_default: boolean;
  }[];
  issues: ScannerIssueItem[];
}

export const DEMO_ANALYSIS_BEFORE: ScannerAnalysisResult = {
  classification: 'Full-Stack Web Application',
  readiness_score: 58,
  components: {
    frontend: {
      framework: 'React (Vite)',
      language: 'TypeScript',
      confidence: 0.94,
      path: 'frontend/',
      port: 5173,
      build_cmd: 'npm run build',
      start_cmd: 'npm run preview -- --host 0.0.0.0 --port 5173',
      evidence: {
        dependencies: ['react', 'react-dom', 'vite', '@vitejs/plugin-react', 'axios'],
        config_files: ['frontend/vite.config.ts', 'frontend/tsconfig.json'],
        folder_names: ['frontend/src', 'frontend/public'],
        source_files: ['frontend/src/App.tsx', 'frontend/src/main.tsx'],
      },
    },
    backend: {
      framework: 'FastAPI',
      language: 'Python',
      confidence: 0.96,
      path: 'backend/',
      port: 8000,
      start_cmd: 'uvicorn app.main:app --host 0.0.0.0 --port 8000',
      evidence: {
        dependencies: ['fastapi', 'uvicorn', 'sqlalchemy', 'psycopg2-binary', 'pydantic'],
        config_files: ['backend/requirements.txt', 'backend/alembic.ini'],
        folder_names: ['backend/app', 'backend/migrations'],
        source_files: ['backend/app/main.py', 'backend/app/models.py', 'backend/app/routes.py'],
      },
    },
  },
  infrastructure: {
    has_dockerfile: false,
    has_docker_compose: false,
    has_nginx_config: false,
    database: 'PostgreSQL',
    migration_tool: 'Alembic',
  },
  environment_variables: [
    { key: 'DATABASE_URL', source: 'backend/app/config.py', required: true, has_default: false },
    { key: 'JWT_SECRET', source: 'backend/app/auth.py', required: true, has_default: false },
    { key: 'CORS_ORIGINS', source: 'backend/app/main.py', required: false, has_default: true },
    { key: 'VITE_API_URL', source: 'frontend/src/api.ts', required: true, has_default: false },
  ],
  issues: [
    {
      severity: 'error',
      component: 'infrastructure',
      message: 'No Dockerfile found for backend service (backend/)',
      remediation: 'Generate multi-stage Python 3.11 Dockerfile exposing port 8000',
    },
    {
      severity: 'error',
      component: 'infrastructure',
      message: 'No Dockerfile found for frontend service (frontend/)',
      remediation: 'Generate Node 20 build stage + nginx runtime Dockerfile',
    },
    {
      severity: 'error',
      component: 'infrastructure',
      message: 'No docker-compose.yml present to wire frontend, backend, and PostgreSQL',
      remediation: 'Synthesize docker-compose.yml with healthchecks and shared network',
    },
    {
      severity: 'warning',
      component: 'backend',
      message: 'CORS middleware allows localhost:3000 only; Vite runs on :5173',
      remediation: 'Read allowed origins from CORS_ORIGINS env var with safe defaults',
    },
    {
      severity: 'warning',
      component: 'environment',
      message: 'No .env.example documenting DATABASE_URL, JWT_SECRET, VITE_API_URL',
      remediation: 'Create .env.example with placeholder values',
    },
    {
      severity: 'info',
      component: 'backend',
      message: 'GET /health endpoint not detected — sandbox probe will fall back to GET /',
      remediation: 'Add lightweight @app.get("/health") returning {"status":"ok"}',
    },
  ],
};

export const DEMO_ANALYSIS_AFTER: ScannerAnalysisResult = {
  ...DEMO_ANALYSIS_BEFORE,
  readiness_score: 94,
  infrastructure: {
    has_dockerfile: true,
    has_docker_compose: true,
    has_nginx_config: true,
    database: 'PostgreSQL',
    migration_tool: 'Alembic',
  },
  issues: [
    {
      severity: 'info',
      component: 'environment',
      message: 'JWT_SECRET uses development default; set a strong secret before production traffic',
      remediation: 'Provide JWT_SECRET via deployment environment settings',
    },
  ],
};

export interface RemediationToolCallStep {
  step: number;
  tool:
  | 'list_files'
  | 'read_file'
  | 'search_files'
  | 'write_file'
  | 'modify_file'
  | 'delete_file'
  | 'run_command'
  | 'git_diff'
  | 'run_analyzer';
  args: Record<string, unknown>;
  result_summary: string;
}

export const DEMO_TOOL_CALLS: RemediationToolCallStep[] = [
  {
    step: 1,
    tool: 'list_files',
    args: { directory: '.' },
    result_summary: '18 files across frontend/, backend/, README.md',
  },
  {
    step: 2,
    tool: 'read_file',
    args: { path: 'backend/requirements.txt' },
    result_summary: 'fastapi==0.110.0, uvicorn[standard], sqlalchemy, psycopg2-binary, alembic',
  },
  {
    step: 3,
    tool: 'read_file',
    args: { path: 'backend/app/main.py' },
    result_summary: 'FastAPI app; hardcoded allow_origins=["http://localhost:3000"]; no /health route',
  },
  {
    step: 4,
    tool: 'read_file',
    args: { path: 'frontend/package.json' },
    result_summary: 'vite 5.2, react 18.3, scripts: dev, build, preview',
  },
  {
    step: 5,
    tool: 'search_files',
    args: { pattern: 'VITE_API_URL', directory: 'frontend' },
    result_summary: 'frontend/src/api.ts:4 — import.meta.env.VITE_API_URL',
  },
  {
    step: 6,
    tool: 'modify_file',
    args: {
      path: 'backend/app/main.py',
      old_text: 'allow_origins=["http://localhost:3000"]',
      new_text: 'allow_origins=os.getenv("CORS_ORIGINS", "*").split(",")',
    },
    result_summary: 'Updated CORS origin list + added @app.get("/health")',
  },
  {
    step: 7,
    tool: 'write_file',
    args: { path: 'backend/Dockerfile' },
    result_summary: 'Wrote 22 lines (python:3.11-slim, non-root appuser, uvicorn :8000)',
  },
  {
    step: 8,
    tool: 'write_file',
    args: { path: 'frontend/Dockerfile' },
    result_summary: 'Wrote 26 lines (node:20-alpine build -> nginx:1.27-alpine runtime :80)',
  },
  {
    step: 9,
    tool: 'write_file',
    args: { path: 'frontend/nginx.conf' },
    result_summary: 'Wrote SPA try_files + /api reverse proxy to backend:8000',
  },
  {
    step: 10,
    tool: 'write_file',
    args: { path: 'docker-compose.yml' },
    result_summary: 'Wrote 48 lines (db postgres:16-alpine, backend, frontend with healthchecks)',
  },
  {
    step: 11,
    tool: 'write_file',
    args: { path: '.env.example' },
    result_summary: 'Wrote documented defaults for DATABASE_URL, JWT_SECRET, CORS_ORIGINS, VITE_API_URL',
  },
  {
    step: 12,
    tool: 'run_command',
    args: { cmd: 'python3 -m py_compile backend/app/main.py' },
    result_summary: 'exit_code=0 (0.18s)',
  },
  {
    step: 13,
    tool: 'run_analyzer',
    args: {},
    result_summary: 'Readiness score improved 58 -> 94 (1 info remaining)',
  },
  {
    step: 14,
    tool: 'git_diff',
    args: {},
    result_summary: '5 files changed, 134 insertions(+), 2 deletions(-)',
  },
  {
    step: 15,
    tool: 'run_command',
    args: { cmd: 'git status --short' },
    result_summary: 'M backend/app/main.py, ?? backend/Dockerfile, ?? frontend/Dockerfile, ?? docker-compose.yml',
  },
];

export const DEMO_GIT_DIFF = `diff --git a/backend/app/main.py b/backend/app/main.py
index 41a9c02..8f31d9e 100644
--- a/backend/app/main.py
+++ b/backend/app/main.py
@@ -1,14 +1,21 @@
+import os
 from fastapi import FastAPI
 from fastapi.middleware.cors import CORSMiddleware
 from app.routes import router

 app = FastAPI(title="TaskTrack API")

 app.add_middleware(
     CORSMiddleware,
-    allow_origins=["http://localhost:3000"],
+    allow_origins=os.getenv("CORS_ORIGINS", "*").split(","),
     allow_credentials=True,
     allow_methods=["*"],
     allow_headers=["*"],
 )

+@app.get("/health")
+def health_check():
+    return {"status": "ok", "service": "tasktrack-api"}
+
 app.include_router(router, prefix="/api")
diff --git a/backend/Dockerfile b/backend/Dockerfile
new file mode 100644
--- /dev/null
+++ b/backend/Dockerfile
@@ -0,0 +1,18 @@
+FROM python:3.11-slim
+WORKDIR /app
+RUN adduser --disabled-password --gecos "" appuser
+COPY requirements.txt .
+RUN pip install --no-cache-dir -r requirements.txt
+COPY . .
+USER appuser
+EXPOSE 8000
+HEALTHCHECK --interval=5s --timeout=3s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health')"
+CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
diff --git a/frontend/Dockerfile b/frontend/Dockerfile
new file mode 100644
--- /dev/null
+++ b/frontend/Dockerfile
@@ -0,0 +1,14 @@
+FROM node:20-alpine AS build
+WORKDIR /app
+COPY package*.json ./
+RUN npm ci
+COPY . .
+RUN npm run build
+
+FROM nginx:1.27-alpine
+COPY nginx.conf /etc/nginx/conf.d/default.conf
+COPY --from=build /app/dist /usr/share/nginx/html
+EXPOSE 80
diff --git a/docker-compose.yml b/docker-compose.yml
new file mode 100644
--- /dev/null
+++ b/docker-compose.yml
@@ -0,0 +1,31 @@
+services:
+  db:
+    image: postgres:16-alpine
+    environment:
+      POSTGRES_USER: app
+      POSTGRES_PASSWORD: secret
+      POSTGRES_DB: tasktrack
+    healthcheck:
+      test: ["CMD-SHELL", "pg_isready -U app -d tasktrack"]
+      interval: 3s
+      timeout: 3s
+      retries: 5
+  backend:
+    build: ./backend
+    environment:
+      DATABASE_URL: postgresql://app:secret@db:5432/tasktrack
+      CORS_ORIGINS: http://localhost:8080
+    ports:
+      - "8000:8000"
+    depends_on:
+      db:
+        condition: service_healthy
+  frontend:
+    build: ./frontend
+    ports:
+      - "8080:80"
+    depends_on:
+      - backend`;

export interface SandboxMetricSample {
  t: number;
  state: string;
  cpu: number;
  mem_mb: number;
  mem_pct: number;
  pids: number;
  net_rx_kb: number;
  net_tx_kb: number;
}

export const DEMO_SANDBOX_TIMELINE: SandboxMetricSample[] = [
  { t: 0, state: 'CREATED', cpu: 2.1, mem_mb: 28, mem_pct: 5.5, pids: 2, net_rx_kb: 0, net_tx_kb: 0 },
  { t: 1, state: 'PREPARING', cpu: 18.4, mem_mb: 64, mem_pct: 12.5, pids: 5, net_rx_kb: 420, net_tx_kb: 38 },
  { t: 2, state: 'BUILDING', cpu: 64.2, mem_mb: 198, mem_pct: 38.7, pids: 11, net_rx_kb: 4820, net_tx_kb: 190 },
  { t: 3, state: 'BUILDING', cpu: 78.9, mem_mb: 264, mem_pct: 51.6, pids: 14, net_rx_kb: 9640, net_tx_kb: 310 },
  { t: 4, state: 'STARTING', cpu: 41.0, mem_mb: 232, mem_pct: 45.3, pids: 8, net_rx_kb: 9710, net_tx_kb: 340 },
  { t: 5, state: 'HEALTH_CHECK', cpu: 22.7, mem_mb: 218, mem_pct: 42.6, pids: 7, net_rx_kb: 9740, net_tx_kb: 356 },
  { t: 6, state: 'FUNCTIONAL_TEST', cpu: 34.5, mem_mb: 229, mem_pct: 44.7, pids: 8, net_rx_kb: 9890, net_tx_kb: 412 },
  { t: 7, state: 'COLLECTING', cpu: 14.2, mem_mb: 215, mem_pct: 42.0, pids: 6, net_rx_kb: 9910, net_tx_kb: 430 },
  { t: 8, state: 'RUNNING', cpu: 9.8, mem_mb: 212, mem_pct: 41.4, pids: 6, net_rx_kb: 9924, net_tx_kb: 445 },
];

export const DEMO_SANDBOX_LOGS: string[] = [
  '[00:00.1] sandbox a9f3c1e204b7 created (image=agentcloud-sandbox:latest, net=none, mem=512m, cpus=1.0)',
  '[00:00.6] cloning https://github.com/acme/tasktrack (branch=main, depth=1) -> /workspace/repo',
  '[00:01.4] applying remediation patch set (5 files modified/created)',
  '[00:02.1] installing backend dependencies from backend/requirements.txt ...',
  '[00:03.5]Successfully installed fastapi-0.110.0 uvicorn-0.29.0 sqlalchemy-2.0.29 pydantic-2.7.0',
  '[00:04.1] starting uvicorn app.main:app --host 0.0.0.0 --port 8000',
  '[00:04.7] INFO:     Started server process [42]',
  '[00:04.8] INFO:     Uvicorn running on http://0.0.0.0:8000 (Press CTRL+C to quit)',
  '[00:05.2] probe GET http://127.0.0.1:8000/health -> 200 OK (11.4 ms) {"status":"ok","service":"tasktrack-api"}',
  '[00:06.0] functional check GET /api/tasks -> 200 OK (18.2 ms) []',
  '[00:06.6] functional check POST /api/tasks {"title":"Verify sandbox"} -> 201 Created (22.9 ms)',
  '[00:07.3] all health & functional probes passed; sandbox marked HEALTHY',
];

export const DEMO_SANDBOX_PROCESSES: ProcessBubbleInput[] = [
  {
    pid: 1,
    name: 'sh',
    cmd: '/bin/sh -c sleep 1800',
    cpu: 0.1,
    mem_mb: 4,
    state: 'S',
  },
  {
    pid: 19,
    name: 'git',
    cmd: 'git clone --depth 1 https://github.com/acme/tasktrack',
    cpu: 0.4,
    mem_mb: 18,
    state: 'S',
  },
  {
    pid: 27,
    name: 'python3',
    cmd: 'python3 /opt/analyzer/repository_analyzer.py /workspace/repo',
    cpu: 2.2,
    mem_mb: 52,
    state: 'S',
  },
  {
    pid: 42,
    name: 'uvicorn',
    cmd: 'uvicorn app.main:app --host 0.0.0.0 --port 8000',
    cpu: 6.8,
    mem_mb: 118,
    state: 'R',
  },
  {
    pid: 58,
    name: 'node',
    cmd: 'node /workspace/repo/frontend/node_modules/.bin/vite preview --port 5173',
    cpu: 3.1,
    mem_mb: 76,
    state: 'S',
  },
];

export interface SecurityIsolationControl {
  key: string;
  label: string;
  detail: string;
  active: boolean;
}

export const DEMO_SECURITY_CONTROLS: SecurityIsolationControl[] = [
  {
    key: 'network_isolated',
    label: 'Network isolated',
    detail: '--network none after clone',
    active: true,
  },
  {
    key: 'non_root_user',
    label: 'Unprivileged',
    detail: 'cap-drop ALL, non-root UID',
    active: true,
  },
  {
    key: 'no_docker_socket',
    label: 'No Docker socket',
    detail: 'Zero host daemon access',
    active: true,
  },
  {
    key: 'resource_limits',
    label: 'CPU, memory, PID caps',
    detail: '1 vCPU · 512 MB · 64 PIDs',
    active: true,
  },
  {
    key: 'ephemeral_filesystem',
    label: 'Workspace only',
    detail: 'Tmpfs root + /workspace mount',
    active: true,
  },
  {
    key: 'auto_cleanup',
    label: 'Kill on timeout',
    detail: 'Hard 30m TTL reaper',
    active: true,
  },
];

export const DEMO_USER_ACTIONS: string[] = [
  'Set a production JWT_SECRET in your environment settings before sharing the live link.',
  'Optional: connect a managed PostgreSQL instance if you want data to persist across container restarts.',
];

/* ============================================================================
   3. Shared Service Simulation Context (Supports both /services and Embedded Views)
   ============================================================================ */

export type ServiceTabId =
  | 'overview'
  | 'github'
  | 'scanner'
  | 'sandbox'
  | 'remediation'
  | 'deployment';

interface ServiceSimContextValue {
  mode: 'demo' | 'live';
  setMode: (mode: 'demo' | 'live') => void;
  activeTab: ServiceTabId;
  setActiveTab: (tab: ServiceTabId) => void;
  githubConnected: boolean;
  setGithubConnected: (connected: boolean) => void;
  selectedRepo: DemoRepoItem;
  setSelectedRepo: (repo: DemoRepoItem) => void;
  remediated: boolean;
  setRemediated: (remediated: boolean) => void;
  guidedStep: number; // -1 = inactive, 0..4 = active guided step
  startGuidedTour: () => void;
  stopGuidedTour: () => void;
  nextGuidedStep: () => void;
}

const ServiceSimContext = createContext<ServiceSimContextValue | null>(null);

export const GUIDED_TOUR_STEPS: {
  tab: ServiceTabId;
  title: string;
  caption: string;
  packetRoute: string[];
  packetPhase: PacketPhase;
  packetLabel: string;
}[] = [
    {
      tab: 'github',
      title: 'Step 1 of 5 · GitHub App Handshake',
      caption:
        'AgentCloud exchanges a short-lived RS256 JWT for a repository-scoped Installation Token and lists your repositories.',
      packetRoute: ['web', 'api', 'github', 'api', 'web'],
      packetPhase: 'github',
      packetLabel: 'GitHub token + repos',
    },
    {
      tab: 'scanner',
      title: 'Step 2 of 5 · Repository Scanner DAG',
      caption:
        'Inside an ephemeral sandbox, the 9-stage AST & heuristic scanner detects React + FastAPI, scores readiness at 58/100, and flags missing Dockerfiles.',
      packetRoute: ['web', 'api', 'sandbox', 'github', 'sandbox', 'analyzer', 'api', 'web'],
      packetPhase: 'analyzer',
      packetLabel: 'Analyze repo (score 58)',
    },
    {
      tab: 'remediation',
      title: 'Step 3 of 5 · Autonomous Remediation Agent',
      caption:
        'Gemini 2.5 Pro executes a 15-step tool loop inside the sandbox—synthesizing Dockerfiles, nginx.conf, and docker-compose.yml to lift readiness from 58 to 94.',
      packetRoute: ['web', 'api', 'agent', 'llm', 'agent', 'sandbox', 'analyzer', 'agent', 'api', 'web'],
      packetPhase: 'agent',
      packetLabel: '15 tool calls · 58 -> 94',
    },
    {
      tab: 'sandbox',
      title: 'Step 4 of 5 · Isolated Sandbox Tester',
      caption:
        'The patched container is built and booted under 6-point kernel isolation while live CPU, memory, PID bubbles, and HTTP /health probes are verified.',
      packetRoute: ['web', 'api', 'tester', 'runtime', 'tester', 'api', 'web'],
      packetPhase: 'sandbox',
      packetLabel: 'Build + health probe 200 OK',
    },
    {
      tab: 'deployment',
      title: 'Step 5 of 5 · Orchestration & Final Deployment',
      caption:
        'All 7 state-machine gates pass verification and the container is promoted to a live HTTPS endpoint.',
      packetRoute: ['web', 'api', 'sandbox', 'analyzer', 'agent', 'llm', 'tester', 'runtime', 'api', 'web'],
      packetPhase: 'deploy',
      packetLabel: 'LIVE -> :8080',
    },
  ];

export function ServiceSimProvider({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = useState<'demo' | 'live'>('demo');
  const [activeTab, setActiveTab] = useState<ServiceTabId>('overview');
  const [githubConnected, setGithubConnected] = useState<boolean>(true);
  const [selectedRepo, setSelectedRepo] = useState<DemoRepoItem>(DEMO_REPOS[0]);
  const [remediated, setRemediated] = useState<boolean>(false);
  const [guidedStep, setGuidedStep] = useState<number>(-1);

  const applyGuidedStep = useCallback((stepIdx: number) => {
    const step = GUIDED_TOUR_STEPS[stepIdx];
    if (!step) {
      setGuidedStep(-1);
      return;
    }
    setGuidedStep(stepIdx);
    setActiveTab(step.tab);
    if (stepIdx >= 0) setGithubConnected(true);
    if (stepIdx === 1) setRemediated(false);
    if (stepIdx >= 2) setRemediated(true);
    emitServicePacket(step.packetRoute, step.packetPhase, step.packetLabel);
  }, []);

  const startGuidedTour = useCallback(() => {
    setMode('demo');
    applyGuidedStep(0);
  }, [applyGuidedStep]);

  const stopGuidedTour = useCallback(() => {
    setGuidedStep(-1);
  }, []);

  const nextGuidedStep = useCallback(() => {
    if (guidedStep < 0) return;
    if (guidedStep + 1 >= GUIDED_TOUR_STEPS.length) {
      setGuidedStep(-1);
    } else {
      applyGuidedStep(guidedStep + 1);
    }
  }, [guidedStep, applyGuidedStep]);

  // Auto-advance guided tour every 7.5s if active
  useEffect(() => {
    if (guidedStep < 0) return;
    const timer = setTimeout(() => {
      if (guidedStep + 1 < GUIDED_TOUR_STEPS.length) {
        applyGuidedStep(guidedStep + 1);
      } else {
        setGuidedStep(-1);
      }
    }, 7500);
    return () => clearTimeout(timer);
  }, [guidedStep, applyGuidedStep]);

  return (
    <ServiceSimContext.Provider
      value={{
        mode,
        setMode,
        activeTab,
        setActiveTab,
        githubConnected,
        setGithubConnected,
        selectedRepo,
        setSelectedRepo,
        remediated,
        setRemediated,
        guidedStep,
        startGuidedTour,
        stopGuidedTour,
        nextGuidedStep,
      }}
    >
      {children}
    </ServiceSimContext.Provider>
  );
}

export function useServiceSim() {
  const ctx = useContext(ServiceSimContext);
  if (!ctx) {
    // Provide a safe fallback when components are embedded outside /services
    return {
      mode: 'demo' as const,
      setMode: () => { },
      activeTab: 'overview' as ServiceTabId,
      setActiveTab: () => { },
      githubConnected: true,
      setGithubConnected: () => { },
      selectedRepo: DEMO_REPOS[0],
      setSelectedRepo: () => { },
      remediated: true,
      setRemediated: () => { },
      guidedStep: -1,
      startGuidedTour: () => { },
      stopGuidedTour: () => { },
      nextGuidedStep: () => { },
    };
  }
  return ctx;
}

