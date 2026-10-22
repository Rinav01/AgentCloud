# AgentCloud Web

A React front end for AgentCloud that shows the whole pipeline as pictures instead of text. Every API call animates along a live map of the system, the analyzer's work is drawn as a pipeline, the AI agent's tool calls replay around an orbit, and sandboxes stream live charts.

It sits next to the existing Streamlit app (`apps/frontend`). Nothing in the backend has to change.

## Run it

```bash
cd apps/web
npm install
cp .env.example .env.local   # optional: change BACKEND_URL or the GitHub App link
npm run dev                  # http://localhost:5173
```

Then start the backend as usual (`uvicorn main:app --reload --port 8000` in `apps/backend`). Set `FRONTEND_URL=http://localhost:5173` in `apps/backend/.env` so GitHub sends you back to this app after you install the GitHub App.

The backend has no CORS middleware, so the browser calls `/api/*` and Vite forwards those requests to `BACKEND_URL` (see `vite.config.ts`). In production, the nginx config in this folder does the same job.

## Live and Demo modes

The switch at the bottom of the sidebar picks the data source.

- **Live** talks to `apps/backend` through `src/api/http.ts`.
- **Demo** needs no backend. It replays a realistic run from `src/api/demo/`. The analysis and diff in it are **real output from `services/repo-scanner`**, run on a small React + FastAPI + Postgres sample repo, both before and after the agent's fixes.

For presentations:

- **Present** (or "Play the guided demo") runs the whole journey hands-free, with one caption per scene. Keys: Space pauses, ← and → change scene, Esc exits.
- `?demo=1` in the URL forces demo mode.
- `npm run build:demo` produces a build that opens in demo mode, ready for any static host.

## What each screen uses

| Screen | Backend endpoints | Visuals |
|---|---|---|
| How it works | `GET /` | Live system map; packets follow every request |
| Connect GitHub | GitHub App install → `/github/setup` redirect, `GET /github/token` | Handshake diagram |
| Choose a repo | `GET /github/repositories` | Repository tiles |
| Inspect | `POST /github/analyze` | Analyzer pipeline, readiness dial, evidence sunburst, issue board (AI can fix / needs you), infrastructure and env tiles |
| AI fixes | `POST /remediate/{id}`, `/status`, `/result`, `/changes` | Agent orbit with scrubbable tool-call replay, before/after dial, diff viewer, "waiting on you" cards |
| Deploy | `POST /deployments`, `GET /deployments/{id}` | State-machine line, time-per-stage chart, test verdict, live app preview |
| Sandbox monitor | `/sandboxes/{id}`, `/metrics?history`, `/processes`, `/logs`, `/timeline`, `/security`, `/events` (SSE) | Live CPU, memory and process charts, lifecycle ribbon, isolation shield, process bubbles, log tape |

Limits of the current backend, which the UI shows honestly in Live mode:

- The AI fixes screen needs the id of an existing sandbox container that already has the repo at `/workspace/repository`. The backend doesn't create one for you yet.
- docker-tester's `/test` and `/deploy` endpoints are placeholders, so the Deploy screen shows whatever they return.

## Layout

```
src/
  api/
    types.ts        TypeScript mirrors of the backend's Pydantic models
    client.ts       AgentCloudApi interface (the only thing screens depend on)
    http.ts         Live client
    trace.ts        Trace bus that drives the system map animations
    demo/           Demo client, real analyzer fixtures, scripted agent run
  state/store.tsx   Session, selected repo, analysis, deployment and remediation polling
  pages/            One file per screen
  viz/              The visual components: SystemMap, AnalyzerPipeline, Gauge,
                    EvidenceSunburst, AgentOrbit, DiffViewer, LiveChart, SandboxParts, DeployParts
  demo/Presenter.tsx  Guided autoplay
  lib/              Hash router, diff parser, formatting
  styles.css        Design tokens (light and dark) and all component styles
```

## Extending it

- **A new backend endpoint:** add the method to `AgentCloudApi` in `client.ts`, implement it in `http.ts` (and `demo/demoApi.ts` so demo mode keeps working), then call it from a page or the store. Give the call a trace route, e.g. `["web", "api", "tester"]`, and the system map animates it automatically.
- **A backend model change:** update `api/types.ts` first, and the compiler will point at every screen that needs to follow.
- **A new screen:** add a route in `lib/router.ts`, a page in `pages/`, and register it in `App.tsx`. The sidebar numbering comes from `step`.
- **Colors:** each subsystem keeps one hue across the app (analyzer blue, sandbox teal, agent violet, deploy magenta). They're defined once in `styles.css`, with separate light and dark values that were checked for colorblind safety. Status colors (ok, warn, error) always come with an icon.

## Docker

```bash
docker build -t agentcloud-web apps/web
docker run -p 8080:80 -e BACKEND_URL=http://host.docker.internal:8000 agentcloud-web
```

## Dependencies

React 19, d3 (`d3-scale`, `d3-shape`, `d3-hierarchy`) for chart geometry, and `react-icons` for framework and tool logos. All charts are hand-drawn SVG, with no chart library.
