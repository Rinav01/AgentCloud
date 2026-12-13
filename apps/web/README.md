# AgentCloud Web App (`apps/web`)

The AgentCloud Web App is the primary Next.js web application for the AgentCloud platform. It provides developers and platform engineers with a unified interface for project onboarding, static code analysis (AST scanning), automated sandbox verification, AI-driven remediation diff inspection, container lifecycle management, and real-time observability.

The frontend is built on a dark-zinc design system (`#09090b` / `#121215`) with bespoke SVG graphics, mathematical chart engines, and hardware-accelerated animations—eschewing heavy third-party charting libraries in favor of zero-dependency, mathematically calculated SVG visualizers.

---

## Tech Stack

- **Framework**: [Next.js 15](https://nextjs.org/) (App Router, React 19)
- **Styling**: Tailwind CSS v4 (`globals.css`) with custom CSS keyframe animations
- **Animation**: [motion/react](https://motion.dev/) (Framer Motion) + Native CSS Keyframes + Canvas & `requestAnimationFrame` SVG path math
- **Icons**: Lucide React
- **Language**: TypeScript (strict mode, 100% clean `npx tsc --noEmit`)
- **Testing**: Vitest & Testing Library (`npm test -- --run`, 13 test suites / 66 passing tests)

---

## Page Catalog & Visual Architecture

The frontend contains distinct page archetypes organized into developer workflows, project execution cockpits, platform administration, and onboarding:

```text
apps/web/app/
├── (Marketing & Showcase)
│   ├── page.tsx                          # Platform Landing & Hero Visualizer
│   ├── features/page.tsx                 # Architecture & Feature Deep-Dive Workbench
│   ├── services/page.tsx                 # Interactive Multi-Service Topology Simulator
│   └── about/page.tsx                    # System Architecture & Philosophy
├── (Project Management)
│   ├── projects/page.tsx                 # Projects Catalog with SVG Readiness Gauges
│   └── projects/new/page.tsx             # 3-Step Project Onboarding & GitHub Handshake
├── (Project Workspace Cockpit)
│   └── projects/[id]/
│       ├── page.tsx                      # Adaptive Workspace: Setup Flow vs Live Observability
│       ├── deploy/page.tsx               # 7-Stage Pipeline Orchestrator & Live SSE Logs
│       ├── fixes/page.tsx                # Autonomous AI Remediation Studio & Git Diff Viewer
│       ├── settings/page.tsx             # AES Secrets Vault & Governance Gates
│       └── live/page.tsx                 # Live Deployment Confirmation & Public Endpoint Router
├── (Administration & Telemetry)
│   ├── admin/page.tsx                    # Multi-Tenant Host Infrastructure Control Plane
│   └── metrics/page.tsx                  # Dedicated Host Hardware & Cgroup Telemetry (Admin Only)
└── (Authentication)
    ├── login/page.tsx                    # Session Authentication with Guest Developer Bypass
    ├── signup/page.tsx                   # Developer Registration Flow
    ├── forgot-password/page.tsx          # Password Reset Dispatch
    └── reset-password/page.tsx           # Token Verification & Password Update
```

### 1. Platform Landing (`/`)
- **Purpose**: High-conversion developer landing page highlighting AgentCloud's automated sandbox and autonomous remediation capabilities.
- **Visual Layout**: Dark-zinc viewport with radial gradient backdrops, hero value proposition, interactive multi-tab code execution snippet viewer, live statistic counters, and quick CTA buttons.
- **Animations**:
  - `PageTransition` wrapper providing smooth initial route mount (`opacity: [0, 1]`, `y: [5, 0]`).
  - Staggered entrance variants on hero headers and feature cards via `motion.div`.
  - Floating pill badges with subtle breathing animations (`animate-service-breathe`).
- **SVG & Visual Elements**:
  - Mounts `HeroTopologyGraphic` (`components/graphics/HeroTopologyGraphic.tsx`): A 920×440 responsive SVG network diagram illustrating multi-lane data flow from Git Commit through AST Scanner, Sandbox Enclave, to Public Edge. Features flowing bezier packet lines, linear gradient beams (`#beamCyan`, `#beamBlue`, `#beamPurple`), active ping dots, and dynamic packet lane transitions.

### 2. Architecture & Feature Deep-Dive Workbench (`/features`)
- **Purpose**: Interactive technical breakdown explaining the four operational pillars of the AgentCloud execution engine.
- **Visual Layout**: 4-card interactive grid with expandable architecture diagrams, telemetry parameters, and security isolation guarantees.
- **Animations**: In-view trigger animations (`whileInView`) that stagger card presentations, accompanied by synchronized continuous internal SVG animations.
- **SVG & Visual Elements**:
  - `AstScannerGraphic` (`components/graphics/AstScannerGraphic.tsx`): Synthesizes an abstract syntax tree (AST) with animated `motion.path` branch links, laser scanning horizontal sweep (`scanSweep`), and pulsating syntax node tokens.
  - `SandboxEnclaveGraphic` (`components/graphics/SandboxEnclaveGraphic.tsx`): Isometric 3D Docker container cube with dashed flowing bounding wires (`strokeDashoffset: [0, -48]`), cgroup resource limit grids, and egress particle emitters.
  - `RemediationLoopGraphic` (`components/graphics/RemediationLoopGraphic.tsx`): Autonomous SWE repair orbital loop featuring rotating planetary gear SVG rings (`rotate: 360`), bidirectional diff feedback arcs, and pulsating verification status badges.
  - `GatekeeperDigestGraphic` (`components/graphics/GatekeeperDigestGraphic.tsx`): Cryptographic SHA-256 digest vault with sliding signature lock gates, laser beam packet transfers (`cx: [44, 88]`), and tamper-proof verification shields.

### 3. Interactive Multi-Service Topology Simulator (`/services`)
- **Purpose**: Live simulation canvas modeling event bus communications between 7 distributed backend subsystems (Auth, Ingestion, AST Analysis, Sandbox Enclave, Test Verification, Orchestrator, Traefik Edge).
- **Visual Layout**: Full-width interactive SVG canvas with zoom/pan controls, real-time message event log, and subsystem state inspector drawers.
- **Animations**: Hardware-accelerated `requestAnimationFrame` particle engine mapping packet travel along cubic bezier curves (`pathEl.getPointAtLength(u * len)`) with glowing cyan/purple trail drops.
- **SVG & Visual Elements**:
  - Mounts `SystemTopologyMap` (`components/services/SystemTopologyMap.tsx`): 1200×600 SVG topological canvas utilizing SVG glow filters (`#sysmapGlow`), cubic bezier connector lines (`M... C...`), state-driven node status badges, and travelling packet circles.

### 4. Projects Catalog (`/projects`)
- **Purpose**: Project index displaying all repositories configured under the developer's organization, with quick health, readiness, and deployment triggers.
- **Visual Layout**: Filterable grid with search bar, status pills (`All`, `Active`, `Blocked`, `Live`), repository metadata badges (branch, commit SHA, port), and quick navigation actions.
- **Animations**: Card hover lift transitions, skeleton loading shimmer (`shimmerWave`), and animated progress score transitions.
- **SVG & Visual Elements**:
  - `SemiCircleGauge`: Bespoke 180° SVG arc meter displaying production readiness scores (0–100%) with `#dashboardGlow` gradient arc fills, threshold markers (red/amber/emerald), and needle indicator.

### 5. Project Onboarding Wizard (`/projects/new`)
- **Purpose**: 3-stage onboarding workflow connecting GitHub repositories, analyzing repository branch structure, and dispatching initial AST scans.
- **Visual Layout**: Progressive multi-step wizard with repository picker, branch selector, and initial container scan trigger.
- **Animations**: Slide-fade step transitions (`AnimatePresence`), form validation shakes, and spinning progress indicators.
- **SVG & Visual Elements**:
  - `GithubHandshakeWire` (`components/services/GithubHandshakeWire.tsx`): Interactive OAuth token exchange wire with traveling packet dots (`animate-service-wire`) and dual-node GitHub-to-AgentCloud connection graphics.

### 6. Project Workspace Cockpit (`/projects/[id]`)
- **Purpose**: Adaptive dual-state project dashboard tailored to deployment lifecycle status:
  - **Pre-Deployment / Setup Mode (`DRAFT` / `FAILED` / `SCANNING`)**: Shows `RepositoryScannerView` with AST scan breakdown, security vulnerabilities, missing dependencies, and recommended remediation patches.
  - **Post-Deployment Mode (`RUNNING` / `LIVE`)**: **Observability-First Design**. The entire setup and 7-stage deployment pipeline are collapsed behind dedicated action buttons. The screen immediately displays live container telemetry: health probe latency, CPU & memory usage curves, active container processes, kernel isolation controls, and live container logs.
- **Visual Layout**: Top navigation bar with project state badges, collapsible pipeline progress rail, split-view metrics & logs dashboard, and quick action bar (`Redeploy`, `View Live`, `Stop`).
- **Animations**: Real-time telemetry sparkline updates, breathing health status indicators (`animate-service-breathe`), sliding drawer transitions for AST issue details.
- **SVG & Visual Elements**:
  - `RepositoryScannerDAG` (`components/services/RepositoryScannerDAG.tsx`): 9-stage animated Directed Acyclic Graph (DAG) visualizing AST analysis phases with traveling dash flow connectors (`animate-service-flow`).
  - `ReadinessGauge`: 240° SVG arc meter with ghost delta tracks and threshold coloring.
  - `EvidenceSunburst`: D3-style multi-tiered radial partition partition chart constructed via `buildSunburstArcPath` displaying AST issue breakdown across security, performance, dependencies, and build categories.
  - `SandboxVitalsDashboard` (`components/services/SandboxVitalsDashboard.tsx`):
    - Monotone cubic bezier area and line charts (`buildMonotoneAreaAndLine`) for CPU % and Memory RSS (MB) metrics.
    - Circle-packed process bubbles (`packProcessBubbles`) mapping container PIDs to proportional area circles with hover tooltips.
    - 8-stage striped `LifecycleRibbon` rendering container state transitions.
    - 6-point hexagonal kernel isolation shield representing cgroup, seccomp, and namespaces status.

### 7. Sandbox & Deployment Pipeline (`/projects/[id]/deploy`)
- **Purpose**: Real-time deployment orchestration console with live streaming Server-Sent Events (SSE).
- **Visual Layout**: Vertical 7-stage orchestration rail, test result summary tiles, and live ANSI terminal console with auto-scroll.
- **Animations**: Pulsing active stage indicator, animated stage connection lines, typing cursor blink in ANSI terminal, and progress bar sweeps.
- **SVG & Visual Elements**:
  - `DeploymentOrchestrationView` (`components/services/DeploymentOrchestrationView.tsx`): 7-stop SVG stage rail with state-dependent node icons, timing waterfall bars, and canvas particle confetti burst on pipeline completion.
  - `AnsiTerminal` (`components/sandbox/AnsiTerminal.tsx`): Monospace terminal emulator with custom color-coded ANSI escape sequence parsing and sticky scroll lock.

### 8. AI Fixes & Remediation Studio (`/projects/[id]/fixes`)
- **Purpose**: Autonomous SWE repair workspace reviewing AI-proposed code patches, AST fixes, and test validation runs.
- **Visual Layout**: Side-by-side git diff viewer, patch acceptance action panel, and interactive tool invocation console.
- **Animations**: Rotating tool planetary orbit canvas, pulsing beam connections, and patch application transitions.
- **SVG & Visual Elements**:
  - `RemediationOrbitStudio` (`components/services/RemediationOrbitStudio.tsx`): 9-tool trigonometric planetary orbit canvas (`Math.cos(ang) * r`, `Math.sin(ang) * r`), radial glowing agent core, animated tool invocation beams (`animate-service-beam`), and unified git diff viewer.

### 9. Settings & Secrets Vault (`/projects/[id]/settings`)
- **Purpose**: Security vault and policy governance center managing encrypted environment variables, deployment branch triggers, container resource limits, and manual approval gates.
- **Visual Layout**: Tabbed settings form with encrypted secrets table, toggle switches, and danger zone actions.
- **Interaction**: Saving secrets or triggering a redeploy automatically navigates to the `/projects/[id]/live` confirmation screen upon container transition to `RUNNING`.
- **Animations**: Smooth toggle switches, secret reveal/hide animations, and floating toast notifications.

### 10. Live Deployment Confirmation (`/projects/[id]/live`)
- **Purpose**: Post-deployment celebration and public edge routing confirmation screen.
- **Visual Layout**: Celebration hero banner, live URL display box with 1-click clipboard copy and external open actions, Traefik ingress route schematic, and container health probe latency card.
- **Animations**:
  - High-energy canvas confetti burst (`ConfettiBurst`) on initial load.
  - Pulsing emerald live beacon (`animate-ping`).
  - Glowing border highlight around the public application link card.
- **SVG & Visual Elements**: Traefik edge reverse-proxy topology icon and SSL security lock indicator.

### 11. Platform Administration & Telemetry (`/admin` and `/metrics`)
- **Purpose**: Host infrastructure monitoring and multi-tenant container management.
- **Visual Layout**: Server host hardware statistics (CPU cores, RAM usage, disk I/O, network bandwidth), active container table, and Docker daemon socket status.
- **Access Control**: `/metrics` route is restricted to platform administrators with client-side role validation.
- **SVG & Visual Elements**:
  - `ServerObservabilityDashboard` (`components/observability/ServerObservabilityDashboard.tsx`): Monotone area charts tracking 60-second sliding host metrics, cgroup saturation meters, and Docker container process tables.

### 12. Authentication Suite (`/login`, `/signup`, `/forgot-password`, `/reset-password`)
- **Purpose**: Secure credential authentication, account registration, and password recovery.
- **Visual Layout**: Centered dark-zinc card with subtle border gradients, password visibility toggle, error alert banners, and a convenient **"Guest Developer Bypass"** trigger for local testing.
- **Animations**: Form focus ring transitions, input error shakes, and button loading spinners.

---

## Animation Engine & Interaction Design

The frontend implements a multi-tier animation architecture ensuring high frame-rate performance (60+ FPS) without CPU bottlenecks:

### Tier 1: Hardware-Accelerated CSS Keyframes (`app/globals.css`)
Global CSS keyframes optimized for GPU compositing (`transform` and `opacity` only):

| Keyframe Name | Property Transition | Visual Effect & Usage |
|---|---|---|
| `scanSweep` | `transform: translateX(-100%)` → `translateX(100%)` | Linear laser scan line across AST code blocks and scanner graphics |
| `dashFlow` | `stroke-dashoffset: 0` → `-48` | Infinite wire flow representing active network packet transfer |
| `packetPulse` | `transform: scale(1)` → `scale(1.4)`, `opacity: 1` → `0` | Expanding radial beacon indicating live node telemetry |
| `loopOrbit` | `transform: rotate(0deg)` → `rotate(360deg)` | Continuous 360° rotation for planetary tool orbits and repair cycles |
| `shimmerWave` | `transform: translateX(-100%)` → `translateX(100%)` | Diagonal highlight shimmer for skeleton loaders and progress bars |

#### Custom Tailwind Utility Animation Classes
- `.animate-service-wire`: Continuous line dash animation (`dashFlow 2s linear infinite`).
- `.animate-service-flow`: Slower continuous stream animation (`dashFlow 3.5s linear infinite`).
- `.animate-service-beam`: Fast traveling packet beam (`dashFlow 1.2s linear infinite`).
- `.animate-service-breathe`: Subtle scaling opacity pulse (`1` ↔ `0.6`) for live status dots.
- `.animate-service-ping`: Radial expansion ping effect (`packetPulse 1.8s ease-out infinite`).
- `.animate-service-scan`: Horizontal scanning sweep (`scanSweep 2.4s ease-in-out infinite`).
- `.animate-service-stripes`: Diagonal barber-pole pattern shift for active progress ribbons.
- `.animate-service-confetti`: Particle gravity and rotation trajectory for deployment celebration.

### Tier 2: Framer Motion (`motion/react`)
Used for stateful UI transitions, route mounting, and interactive gesture handling:
- **`PageTransition`**: Universal route wrapper with staggered enter/exit transitions (`opacity: [0, 1]`, `y: [5, 0]`, `duration: 0.2s`).
- **Interactive Morphing**: `layoutId` transitions on active tab highlights and sliding drawer panels.
- **Declarative SVG Path Animations**: `motion.path` and `motion.circle` utilizing `pathLength: [0, 1]` for progressive line drawing and continuous stroke scaling.

### Tier 3: Real-Time Canvas & `requestAnimationFrame` Particle Engines
Used in `SystemTopologyMap.tsx` and `ConfettiBurst.tsx`:
- Traces traveling packets along cubic bezier curves by calculating arc positions:
  $$\vec{p}(t) = \text{pathEl.getPointAtLength}(u \cdot L), \quad u \in [0, 1]$$
- Emits canvas particle confetti with simulated gravity, drag coefficient, and rotational spin without blocking the main React render loop.

---

## SVG Visualization Engine & Mathematical Graphics

All charts and architecture diagrams in AgentCloud are implemented as native SVG primitives without bulky chart libraries (e.g., Chart.js, Recharts). The mathematical functions are encapsulated in `lib/services/svgChartUtils.ts`:

### 1. Monotone Cubic Bezier Area & Line Splines (`buildMonotoneAreaAndLine`)
Generates smooth, aesthetically pleasing curves through discrete time-series metric points (CPU %, Memory MB) without overshooting local extrema:
- Computes Fritsch-Carlson monotonic cubic tangents ($m_k$).
- Calculates control points $(x_{1k}, y_{1k})$ and $(x_{2k}, y_{2k})$ for each segment:
  $$C(t) = (1-t)^3 P_0 + 3(1-t)^2 t C_1 + 3(1-t) t^2 C_2 + t^3 P_1$$
- Outputs both an SVG line path (`stroke`) and a closed polygon path filled with a vertical linear gradient (`#cpuGrad`, `#memGrad`).

### 2. Radial Sunburst Partitioning (`buildSunburstArcPath`)
Constructs D3-style multi-tiered annular sector paths for the AST Issue Sunburst chart:
- Converts polar coordinates $(r, \theta)$ to Cartesian coordinates $(x, y)$:
  $$x = x_0 + r \cos(\theta), \quad y = y_0 + r \sin(\theta)$$
- Handles large-arc flags ($> 180^\circ$) and inner/outer radius boundaries to construct continuous SVG arc paths (`M... A... L... A... Z`).

### 3. Circle-Packed Process Hierarchy (`packProcessBubbles`)
Computes 2D circle-packing layouts for container process hierarchies based on PID memory footprints:
- Sorts processes by memory consumption.
- Arranges nodes radially around a central anchor using Archimedean spiral progression, resolving boundary overlaps through iterative collision relaxation.
- Renders glowing bubble circles with PID labels and interactive tooltip inspection.

### 4. Trigonometric Arc Gauges (`SemiCircleGauge` & `ReadinessGauge`)
Renders circular and semi-circular dial meters (180° and 240° sweeps):
- Computes start and end arc coordinates based on percentage values.
- Renders background ghost tracks alongside active colored gradient arcs with threshold coloring:
  - **Red / Danger**: $< 50\%$ readiness
  - **Amber / Warning**: $50\% - 79\%$ readiness
  - **Emerald / Optimal**: $\ge 80\%$ readiness

---

## Directory Structure

```text
apps/web/
├── app/
│   ├── layout.tsx                # Root HTML layout with fonts and metadata
│   ├── globals.css               # Tailwind CSS v4, dark theme & custom keyframes
│   ├── page.tsx                  # Platform Landing page
│   ├── features/page.tsx         # Architecture & Feature deep-dive
│   ├── services/page.tsx         # Interactive topology map simulator
│   ├── about/page.tsx            # About & platform overview
│   ├── projects/
│   │   ├── page.tsx              # Projects catalog with SVG gauges
│   │   ├── new/page.tsx          # 3-step project onboarding
│   │   └── [id]/
│   │       ├── page.tsx          # Workspace: AST setup vs Observability
│   │       ├── deploy/page.tsx   # Live SSE deployment pipeline
│   │       ├── fixes/page.tsx    # AI remediation studio & git diff
│   │       ├── settings/page.tsx # Secrets vault & governance
│   │       └── live/page.tsx     # Deployment confirmation & live URL
│   ├── admin/page.tsx            # Multi-tenant host infrastructure management
│   ├── metrics/page.tsx          # Platform host telemetry (Admin restricted)
│   ├── login/page.tsx            # User login & guest bypass
│   ├── signup/page.tsx           # User registration
│   ├── forgot-password/page.tsx  # Password reset request
│   └── reset-password/page.tsx   # Password reset execution
├── components/
│   ├── graphics/                 # Bespoke SVG visualizers (AstScanner, SandboxEnclave, HeroTopology, ...)
│   ├── services/                 # Complex SVG charts (SandboxVitals, RepositoryScannerDAG, Sunburst, Orbit)
│   ├── scanner/                  # RepositoryScannerView & issue inspection drawers
│   ├── sandbox/                  # SandboxTesterView, AnsiTerminal
│   ├── deployment/               # ProjectWorkspaceHeader, FinalDeploymentView, stage rail
│   ├── observability/            # ServerObservabilityDashboard
│   ├── settings/                 # Encrypted secrets table & policy forms
│   ├── remediation/              # Diff viewer & patch inspection
│   ├── layout/                   # Navbar, PageTransition, Footer
│   ├── ui/                       # Base buttons, dialogs, badges, inputs
│   └── skeletons/                # Animated skeleton loaders
├── lib/
│   ├── api/                      # Typed clients: deploymentsApi, servicesApi, observabilityApi, authApi
│   ├── hooks/                    # useDeploymentStream (SSE live updates)
│   └── services/                 # svgChartUtils.ts, simulation data stores
├── middleware.ts                 # Session validation & route protection
└── __tests__/                    # Vitest suites (66 tests across 13 files)
```

---

## Environment Variables

Configure `apps/web/.env.local`:

```bash
# Backend REST & SSE API endpoint
NEXT_PUBLIC_BACKEND_URL=https://agentcloud.kiitroboticsociety.in

# Public application deployment domain & routing
NEXT_PUBLIC_APPS_DOMAIN=agentcloud.kiitroboticsociety.in
NEXT_PUBLIC_APPS_SCHEME=https
NEXT_PUBLIC_APPS_ROUTING_MODE=path-prefix

# Optional telemetry polling interval (ms)
NEXT_PUBLIC_METRICS_POLL_INTERVAL=4000
```

---

## Getting Started

### Prerequisites

- Node.js 18+ or 20+
- `npm` or `pnpm`

### Installation & Local Development

1. Navigate to the web app directory:
   ```bash
   cd apps/web
   ```

2. Install dependencies:
   ```bash
   npm install
   ```

3. Start the Next.js development server:
   ```bash
   npm run dev
   ```

4. Open [http://localhost:3000](http://localhost:3000) in your browser.

### Available Scripts

| Command | Action |
|---------|--------|
| `npm run dev` | Launch Next.js development server on port 3000 |
| `npm run build` | Compile optimized production build |
| `npm run start` | Start production server |
| `npm run lint` | Execute Next.js and ESLint static checks |
| `npm test -- --run` | Run the complete Vitest test suite (66 tests) |
| `npx tsc --noEmit` | Validate TypeScript strict type correctness (0 errors) |
