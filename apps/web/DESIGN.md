# AgentCloud Application Design System (`apps/web`)

## 1. Visual Direction

Authenticated AgentCloud screens follow **Operate** mode: **Linear clarity**, **Vercel technical precision**, and **Raycast interaction speed**. No decorative glassmorphism, no gradient text, no generic KPI card bloat, and no oversized marketing heroes inside workspaces.

## 2. Color & Surface Hierarchy

All colors are Tailwind v4 theme tokens declared in `app/globals.css` (`@theme`). **Use the token utilities, never arbitrary hex classes** (`bg-surface`, not `bg-[#111216]`). Tokens work with every color utility and opacity modifier (`border-line`, `text-ai`, `bg-brand/40`).

| Utility suffix | Hex | Role |
| :--- | :--- | :--- |
| `canvas` | `#09090b` | Tier 0: page background |
| `sidebar` | `#0c0c0e` | Persistent left navigation rail |
| `sunken` | `#0d0e12` | Wells inside surfaces: code blocks, diffs, inset panels |
| `surface` | `#111216` | Tier 1: cards, tables, inspector panes |
| `raised` | `#14151b` | Hovered rows, nested panels |
| `elevated` | `#181920` | Tier 2: modals, popovers, active pills |
| `line-subtle` | `#1e2029` | Inner dividers and section hairlines |
| `line` | `#24262f` | Default `1px` border |
| `line-hover` | `#3b3e4c` | Hover / focus border |
| `fg`, `fg-secondary`, `fg-tertiary`, `fg-disabled` | `#fafafa` → `#52525b` | Text ladder (zinc 50/400/500/600 also acceptable) |

> Avoid `text-muted`/`bg-muted`: those are shadcn mappings (`--muted: #181920`), not text colors.

### Accent & Status Vocabulary

- **Primary action / focus (`brand`, `brand-strong`, `brand-stronger`):** Indigo `#6366f1`, hover `#4f46e5`. Reserved for the primary CTA, focus rings and active selection. One primary button per view.
- **Semantic statuses (never decorative):**
  - **Live / Healthy / Pass (`success`):** `#34d399` text tone on dark
  - **Action Required / Gate (`warning`):** Amber `#f59e0b`
  - **Failed / Destructive (`danger`):** Rose `#f43f5e`
  - **Active Build / Progress (`info`):** Blue `#60a5fa`
  - **AI Agent / Remediation (`ai`):** Indigo `#818cf8`
- Status dots, icon tiles and window "traffic lights" are **not** a place for accent color. If it doesn't communicate state, it's zinc.

## 3. Typography & Spacing

- **Fonts:** `Inter` (`--font-sans`), `Plus Jakarta Sans` (`--font-heading`), `JetBrains Mono` (`--font-mono`, used strictly for SHAs, URLs, ports, timestamps, and log output).
- **Fixed Scale (`1.125–1.2` ratio):** `11px` compact badges/counters, `12px` labels/table headers, `13px` dense list rows, `14px` body, `16px` section headings, `20–24px` page titles.
- **Tabular Numerals:** Always apply `tabular-nums` on counts, percentages, durations, timestamps, ports, and telemetry metrics.
- **Hierarchy Rules:** No decorative eyebrows/kickers above page headings. Use full borders or leading status dots/icons for selection—never one-sided accent bars (`border-l-2`) on rounded containers.
- **Minimum size:** nothing below `11px`. Exempt only dense diagrams and telemetry (`components/services/`, `components/graphics/`, `components/observability/`, `WizardTopologySvg`).
- **4px Grid & Radii:** `6px` (`rounded-md`) micro controls/pills, `8px` (`rounded-lg`) buttons/inputs, `12px` (`rounded-xl`) cards/panels/modals.

## 4. Motion & Interaction Contract (`emil-design-eng` + `lib/motion-engine`)

- **Zero animation on frequent keyboard actions:** `⌘K` Command Palette and `?` Keyboard Shortcuts toggle at `0ms` (`instant` on `ModalSurface`).
- **Explicit transition properties:** Never use `transition-all`. Specify exact properties (`transition-colors`, `transition-[width]`, `transition-[border-color,background-color]`).
- **Easing Curves:** `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` for enters/exits; `--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1)` for morphs; `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1)` for drawers. Never use `ease-in` for UI interactions.
- **Timings & Exits:** Occasional UI animations stay `140–250ms`; exits run faster than enters; entries start from `scale >= 0.95` + `opacity: 0` (never `scale(0)`).
- **Tactile Press & Touch-Safe Hover:** Buttons scale to `0.97` on `:active`. Hover lift classes are gated behind `@media (hover: hover) and (pointer: fine)`.
- **Origin-Aware Popovers & Tooltips:** Popovers scale from their trigger anchor. Tooltips delay `300ms` on initial hover and open instantaneously (`data-instant="true"`) when moving across adjacent controls.
- **Reduced Motion:** `MotionEngineProvider` wraps `<MotionConfig reducedMotion="user">` and disables non-essential movement cleanly.

## 5. Locked Dashboard Architecture (Option B)

**Split Master-Detail Operations Console (`/projects`):**
- Persistent collapsible desktop sidebar (`AppShell`) + compact `44px` contextual top bar.
- Single-row compact page header with inline clickable status counts (`Total`, `Live`, `Active`, `Attention`).
- 2-column split on desktop (`lg:grid-cols-12`): filterable/sortable FLIP-animated deployment list (`7 cols`) paired with a sticky Live Project Inspector (`5 cols`) surfacing stage progress, plain-language diagnosis, HTTPS URL copy, and 1-click actions. Stacks cleanly on tablet/mobile.

## 6. Persuade Mode (`/`, `/features/*`, `/about`, auth)

Marketing pages share primitives in `components/marketing/` and must not hand-roll layout:

- **`Section`** — container (`max-w-6xl`, `px-5 sm:px-8`) plus vertical rhythm (`py-20 sm:py-28`, `compact` for strips). `divided` adds a `line-subtle` hairline between sections instead of boxing each one.
- **`SectionHeader`** — left-aligned title + lede, optional right-side action. **No eyebrows/kickers**, no centered "badge / H2 / subtitle" stacks.
- **`ProductFrame`** — neutral window chrome (zinc dots) for product UI shown on marketing pages.
- **`MarketingFooter`** — the only footer on public pages.
- **CTAs** use `ButtonLink` (`components/ui/Button.tsx`) at `size="xl"`; never a styled `<Link>`.
- **Auth screens** (`/login`, `/signup`, `/forgot-password`, `/reset-password`) use `components/auth/AuthShell` (`AuthShell`, `AuthAlert`, `PasswordToggle`, `AuthLink`, `AuthDivider`) with the shared `Input` and `Button`. They follow the marketing look, not Operate mode: the landing grid backdrop and top bar, a dashed `corner-tick` form card with a Geist Pixel title (pass `highlight` for the gradient phrase), `variant="pixel"` submit buttons, `pixel-outline` for secondary actions and `GithubSignInButton`, and `AUTH_INPUT_CLASS` on inputs for square corners. From `lg` up, `AuthBrandPanel` shows the brand mark and an example deploy in a `ProductFrame` (labelled "Example"); it is `aria-hidden`, outside `<main>`, pauses while the tab is hidden, and parks on the final step under reduced motion.

**Type scale** (theme tokens; registered with `tailwind-merge` in `lib/utils.ts`): `text-display` 56px, `text-h1` 40px, `text-h2` 28px, `text-h3` 20px, body `text-base`/`text-lg`. Headings are Plus Jakarta 600, sentence case, `text-balance`.

**Composition rules**
- One idea and one artifact per section. Hierarchy comes from space and type, not from nested bordered cards. Max radius `rounded-xl`; no `shadow-2xl` cards.
- Mono is for code, hashes, URLs and numbers only, never for labels or headings.
- Motion: content entrances are one-shot (≤300ms, `--ease-out`); no tilt, no scroll cues. Brand motion is part of the identity and stays: the pulsing `AgentCloudLogo` backdrop with scroll parallax in the hero, the animated stage diagrams (`components/landing/StageDiagram.tsx`), the bento connector pulses, gauges and lifecycle track, and the ambient footer logo. Every loop must stop under `useMotionEngine().reducedMotion`, and any auto-advancing timer runs only while its section is in view.
- 3D (three.js): only the landing page's brand mark (`components/landing/hero3d/`). With WebGL it lives in a fixed full-viewport layer behind the content and moves between per-section poses: tag a section with `data-scene-pose="<name>"` and add the pose to `poses.ts` (position, scale, layer spread, cumulative yaw, opacity). Poses are derived from scroll position every frame, so the choreography reverses and repeats however often the visitor scrolls. Place poses in empty areas or behind opaque panels, never under body text at more than ~0.25 opacity. Plain three.js with named imports (no React Three Fiber, which registers the whole library); loaded with `next/dynamic({ ssr: false })` so only `/` fetches it (~140 KB gzip). The 2D `AgentCloudLogo` renders first and stays as the fallback for reduced motion, no WebGL, Save-Data, render errors and lost contexts. The render loop pauses while the tab is hidden. Keep the canvas `pointer-events: none` and dimmed so the headline stays legible.
- Launch-page patterns (YC dev-tool style): `AnnouncementPill` above a headline for one real, shipped change; tabbed code examples (`FixExamples`); a dense linked capability grid (`CapabilityGrid`); `CtaBand` closing secondary pages; the footer wordmark sits behind the footer content so the page height (and the 3D finale pose) is unchanged. Honesty rules: no customer logos, testimonials, usage numbers, star counts or "Backed by" badges unless they are real and sourced; examples are labelled as examples; no CLI or OAuth buttons the product does not support end to end.
- SVG transform origins inside `motion` elements are fractions of the element's own box (`originX: 0.5`), not pixel coordinates: motion uses `transform-box: fill-box`.

**Copy rules**
- Sentence case everywhere. Plain verbs. Say what happens, not how impressive it is.
- No stacked jargon ("cgroup jail", "enclave", "AI SWE", "sealed"). Name the user benefit, then the mechanism if needed.
- **Every number or guarantee must be traceable to code or config.** Current sources: repair attempts → `apps/backend/orchestrator.py`; sandbox limits → `services/docker-tester/src/sandbox/config.py`; frameworks → `services/repo-scanner/analyzer/backend_detector.py`; release hash → `compute_workspace_artifact_hash` (hashes the tested workspace, not a container image).
