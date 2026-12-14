# AgentCloud Application Design System (`apps/web`)

## 1. Visual Direction

Authenticated AgentCloud screens follow **Operate** mode: **Linear clarity**, **Vercel technical precision**, and **Raycast interaction speed**. No decorative glassmorphism, no gradient text, no generic KPI card bloat, and no oversized marketing heroes inside workspaces.

## 2. Color & Surface Hierarchy

| Token | Hex | Role |
| :--- | :--- | :--- |
| `--bg-canvas` | `#09090b` | Tier 0: Application background canvas |
| `--sidebar` | `#0c0c0e` | Persistent left navigation rail |
| `--bg-surface` | `#111216` | Tier 1: Primary cards, tables, inspector panes |
| `--bg-elevated` | `#181920` | Tier 2: Modals, popovers, active navigation pills, raised rows |
| `--border-default` | `#24262f` | Standard `1px` structural border |
| `--border-hover` | `#3b3e4c` | Interactive hover border |
| `--border-subtle` | `rgba(255,255,255,0.06)` | Inset top highlights & fine hairlines |

### Accent & Status Vocabulary

- **Primary Action / Focus Ring:** Brand Indigo (`#6366f1` / `bg-indigo-500`, focus `rgba(99, 102, 241, 0.65)`). Reserved for primary CTAs and active selection only.
- **Semantic Statuses (never decorative):**
  - **Live / Healthy / Pass (`--status-success`):** Emerald `#10b981`
  - **Action Required / Gate / Warning (`--status-warning`):** Amber `#f59e0b`
  - **Failed / Error / Destructive (`--status-error`):** Rose `#f43f5e`
  - **Active Build / Progress (`--status-progress`):** Blue `#60a5fa`
  - **AI Agent / Remediation (`--status-ai`):** Indigo `#818cf8`

## 3. Typography & Spacing

- **Fonts:** `Inter` (`--font-sans`), `Plus Jakarta Sans` (`--font-heading`), `JetBrains Mono` (`--font-mono`, used strictly for SHAs, URLs, ports, timestamps, and log output).
- **Fixed Scale (`1.125–1.2` ratio):** `11px` compact badges/counters, `12px` labels/table headers, `13px` dense list rows, `14px` body, `16px` section headings, `20–24px` page titles.
- **Tabular Numerals:** Always apply `tabular-nums` on counts, percentages, durations, timestamps, ports, and telemetry metrics.
- **Hierarchy Rules:** No decorative eyebrows/kickers above page headings. Use full borders or leading status dots/icons for selection—never one-sided accent bars (`border-l-2`) on rounded containers.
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
