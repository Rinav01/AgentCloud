# AgentCloud Product Context

## What AgentCloud Does

AgentCloud is an AI-powered cloud deployment platform for applications built by humans or AI coding agents. It handles the full path from source repository to verified HTTPS production endpoint:

- **GitHub Repository Integration:** Connects GitHub App installations or public GitHub URLs, with repository/branch selection and monorepo or dual-repo support.
- **Repository Analysis & Framework Detection:** AST/static scanning detects runtime frameworks (FastAPI, Next.js, Node, Go, etc.), ports, build commands, and database needs (with optional DB skip for stateless apps).
- **Isolated Sandbox Execution:** Clones, builds, provisions databases when needed, and verifies HTTP health inside isolated Docker sandboxes with real-time resource telemetry.
- **Autonomous AI Debugging & Code Repair:** Diagnoses build/runtime failures, inspects logs and files via tool calls, proposes minimal diffs, and re-tests inside the sandbox.
- **Human Sign-Off & Orchestration:** Pauses at optional secret-configuration or SHA-256 artifact gatekeeper sign-off before deploying containers.
- **Live Routing, Health & Monitoring:** Routes live app subdomains via Cloudflare / App Router, tracks uptime and HTTP health probes, and provides platform admin audit & sandbox management.

## Primary Users & Modes

- **Primary Users:** Student/hackathon teams deploying repositories for the first time, veteran engineers managing multi-service apps, and platform administrators triaging containers, routes, and security audit chains.
- **UX Modes:**
  - **Operate:** Authenticated consoles (`/projects`, `/projects/new`, `/projects/[id]/*`, `/admin`, `/profile`, `/status`). High scanability, restrained dark-zinc surfaces, explicit next actions, and low-latency interactions.
  - **Read:** Documentation and onboarding index (`/docs`). Clear scannable structure with task-based navigation.
  - **Persuade:** Public landing and marketing pages (`/`, `/features/*`, `/about`). Managed separately from product consoles.
