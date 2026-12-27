# Declutter audit: from New Project to Live App

**Date:** 2026-12-26
**Scope:** `/projects/new` (all four steps) and every deployment tab after it: Overview, Pipeline & Logs, AI Fixes, Secrets & Settings, Live App.
**Method:** 20 screens, each captured at desktop 1440×900 (full page and above the fold) and mobile 390×844, against the local dev stack. Deployment and GitHub responses were mocked in the browser, so no real deployment was created. Counts come from the capture script's measurements, not estimates. Screenshots are in [`2026-12-26-flow-declutter/`](2026-12-26-flow-declutter/).
**Follows:** [`2026-12-26-project-flow-ux-audit.md`](2026-12-26-project-flow-ux-audit.md). That audit fixed honesty, safety, wording and accessibility. This one is about density: too much on each page, and the same things shown several times.

> The orange "Cache disabled" / red "1 Issue" pill bottom-left in the screenshots is the Next.js dev indicator. It does not ship and is not part of this audit.

---

## 1. Summary

You were right: the pages need decluttering. Problems are not individual bad components. Each component is reasonable alone, but they are all shown at once, so every page tells the story three or four times.

### Before numbers (desktop, measured)

| Screen | Page height | Top-level cards | Buttons & links | CSS animations |
|---|---|---|---|---|
| Wizard step 1, connected | 1,487 px (1.7 screens) | 5 | 21 | 3 |
| Wizard step 1, two folders | 1,908 px | 6 | 29 | 3 |
| Overview, scanning | 2,448 px | 8 | 24 | 9 |
| Overview, needs secrets | 3,236 px (3.6 screens) | 10 | 39 | — |
| Overview, awaiting sign-off | 2,529 px | 9 | 30 | — |
| Overview, failed | 3,388 px (3.8 screens) | 17 | 35 | — |
| Overview, live | 1,506 px | 4 | 22 | — |
| Live App tab | 1,757 px | — | 30 | — |

**Mobile:** Overview reaches 5,294 px with secrets missing and 5,850 px when failed, which is about 7 phone screens. On the Live tab, the repository name appears 9 times and the live URL 3 times.

### The five changes that matter most

1. **One progress display per page.** Overview currently shows progress in up to six places: the header stepper, its dotted line, the sticky action bar, the hero meter with its picture, "Deployment in progress", and the scanner's 9-stage graph. They also use three different step counts (4, 7 and 9). Keep the header stepper and drop the rest.
2. **One primary action per state.** With secrets missing, five buttons do the same job. When a run fails, there are three "Retry Deployment" buttons plus "Repair & Retry Pipeline" and "Run remediation". Keep one primary button, in the action bar.
3. **Move expert and demo panels off Overview.**
   - Hindsight Memory, with its "Run 5-Deploy Demo", "Reset Demo" and "Switch Memory OFF" controls, appears in every state, including live.
   - The full repository scanner (9-stage graph, gauge, sunburst, "Animate Scan Wave") sits under everything.
   - Both belong behind a details control or on their own tab.
4. **Show the failure in one place.** When a run fails, the whole AI-fix workspace is drawn on Overview and again on the AI Fixes tab. On Overview, show a short failure summary that links to AI Fixes.
5. **Fix the contradictions before trimming.** Several cards disagree with the page they sit on:
   - "All Secrets Ready" while two secrets are missing.
   - "Ready to Deploy" on a failed run.
   - "Clean Build — No Code Changes Required" on a failed build.
   - "Deployment in progress" while paused or failed.
   - "Fix database" offered for a missing Python package.

   Decluttering removes most of these cards anyway. Any that stay must be made truthful.

**Estimated effect:** Overview goes from 8–17 cards to 3–4 and from 2,400–3,400 px to about one screen in most states. Wizard step 1 puts the repository picker above the fold (it currently starts at about 970 px, below the 900 px fold).

---

## 2. Rules for the whole flow

Use these to judge every later change:

1. **One progress indicator per page.** The shared header stepper is that indicator. Nothing else on the page restates the stage.
2. **One primary action per state.** It lives in one predictable place (the action bar under the tabs). Other places may link to it but don't repeat it as a button.
3. **Each fact once per page.** The URL, repository, branch, commit and status each appear once.
4. **Illustrations only where they explain something the text doesn't.** Decorative scenes come off working pages. Reduced motion is already handled well: every CSS animation stops under `prefers-reduced-motion`, so keep that.
5. **Expert detail behind "Details".** Scanner internals, telemetry, tool traces, the memory bank and container IDs are for people who look for them.
6. **Never show a card whose claim the current state contradicts.** If a card can't be correct in every state, it is shown only in the states where it is.
7. **No demo or simulation controls in the product.** No demo buttons and nothing labelled "Simulate".

---

## 3. Page by page

Severity: **P1** misleads or blocks the user's next step; **P2** clutter that slows every visit; **P3** polish.

### 3.1 Wizard step 1: Choose repository

Screens: [`01` not connected](2026-12-26-flow-declutter/01-wizard-step1-not-connected-desktop-full.png), [`02` connected](2026-12-26-flow-declutter/02-wizard-step1-connected-desktop-full.png), [`03` two folders](2026-12-26-flow-declutter/03-wizard-step1-dual-desktop-full.png), [`02` above the fold](2026-12-26-flow-declutter/02-wizard-step1-connected-desktop-fold.png).

**What this page is for:** pick a repository.

| # | Sev | What the user sees | Cause | Recommendation |
|---|---|---|---|---|
| W1 | P1 | The repository picker, the only thing to do here, starts at about 970 px, below the fold. Above it are an intro, a "how it works" strip, the stepper, the GitHub handshake card and the layout choice. | Order in `app/(workspace)/projects/new/page.tsx` and `steps/RepositoryStep.tsx` | Order the page as: title, stepper, GitHub status line, repository picker. Nothing else above the picker. |
| W2 | P1 | The top card is a protocol diagram: "Short-Lived RS256 JWT → Scoped Installation Token Handshake", `HANDSHAKE_PENDING` and endpoint paths. A first-time user can't act on any of it. | `components/services/GithubHandshakeWire.tsx` (361 lines, animated) | Replace it with one status line: "GitHub: connected as *audit-user* · Change" or "Connect GitHub". The diagram can move to the docs. |
| W3 | P1 | The real disconnect button is labelled **"Simulate Disconnect"**. It actually disconnects. | `GithubHandshakeWire.tsx:154` | Rename it "Disconnect GitHub" and put it in the status line's menu. |
| W4 | P2 | The process is explained three times before you start: the how-it-works strip, the 4-step stepper, and the animated topology picture with its own summary rows. | `projects/new/page.tsx`, `WizardTopologySvg.tsx` (358 lines) | Keep the stepper. Remove the strip. Remove the topology picture from step 1; it repeats the footer summary. |
| W5 | P2 | "Connect GitHub App" appears twice, and so do the disconnect controls. | `GithubHandshakeWire.tsx` + `RepositoryStep.tsx` | One connect button, in the status line. |
| W6 | P2 | "Repository layout" (one folder or two) is asked before the repository is chosen. With two folders the page grows to 1,908 px and 29 controls. | `RepositoryStep.tsx` | Choose the repository first. Show "This repository has a separate frontend and backend" as a link that opens the second picker. |
| W7 | P3 | The intro ends with a double full stop: "live..". | `projects/new/page.tsx` | Fix the copy. |
| W8 | P3 | Three ways to start something new: "New Session" and "New Project" in the top bar, and "New Deployment" in the sidebar. | `components/layout/Navbar.tsx`, sidebar | Keep one "New project". "New Session" is unclear to a new user; rename or remove it. |

**Target content:** title → stepper → GitHub status line → repository picker (search plus list) → optional second-folder link → footer with Back/Next.

### 3.2 Wizard steps 2–4: Branch & folders, Safety, Review

Screens: [`04` step 2](2026-12-26-flow-declutter/04-wizard-step2-desktop-full.png), [`05` step 3](2026-12-26-flow-declutter/05-wizard-step3-desktop-full.png), [`06` step 4](2026-12-26-flow-declutter/06-wizard-step4-desktop-full.png).

These are the cleanest pages in the flow: about one screen each, with 3 cards and 12–15 controls.

| # | Sev | What the user sees | Cause | Recommendation |
|---|---|---|---|---|
| W9 | P2 | The topology picture repeats the review table on step 4 and the selections on step 2. | `WizardTopologySvg.tsx` | Remove it from the wizard entirely (see W4). |
| W10 | P2 | Step 4 describes the four stages twice: a strip and a "What happens" box. | `steps/ReviewStep.tsx` | Keep the "What happens" box. |
| W11 | P3 | Step 3 is one checkbox (manual sign-off) on a page of its own. | `steps/SafetyStep.tsx` | Fold it into Review as a toggle. The wizard becomes 3 steps. This changes the wizard e2e specs and `wizardState` step indices; see §5. |

### 3.3 Overview tab

Screens:
- [`10` scanning](2026-12-26-flow-declutter/10-overview-scanning-desktop-full.png), [`11` testing](2026-12-26-flow-declutter/11-overview-testing-desktop-full.png);
- [`12` needs secrets](2026-12-26-flow-declutter/12-overview-needs-secrets-desktop-full.png);
- [`13` awaiting sign-off](2026-12-26-flow-declutter/13-overview-awaiting-signoff-desktop-full.png), [`14` sign-off dialog, mobile](2026-12-26-flow-declutter/14-overview-signoff-dialog-mobile-full.png);
- [`15` failed](2026-12-26-flow-declutter/15-overview-failed-desktop-full.png), [`16` live](2026-12-26-flow-declutter/16-overview-live-desktop-full.png).

**What this page is for:** where is my deployment, and what do I do next?

This is where most of the clutter is. `app/(workspace)/projects/[id]/page.tsx` stacks, in order:
1. `NextActionBar`;
2. `DeploymentProgressHero`;
3. `PipelineActivityCard`;
4. `DatabaseFixPanel`;
5. `RemediationAgentView` (when failed);
6. `MemoryPanel` (always);
7. then either `LiveScanSummary` with `FinalDeploymentView`, or the full `RepositoryScannerView`.

The page is wrapped by `ProjectWorkspaceHeader`, which has its own stepper.

**Progress and status**

| # | Sev | What the user sees | Cause | Recommendation |
|---|---|---|---|---|
| O1 | P1 | Progress in up to six places at once: the header's 4-stage cards, the dotted progress line above them, the sticky action bar, the hero's % meter plus picture, "Deployment in progress", and the scanner's 9-stage graph. | `ProjectWorkspaceHeader.tsx`, `NextActionBar.tsx`, `DeploymentProgressHero.tsx`, `PipelineActivityCard.tsx`, `RepositoryScannerView.tsx` | Keep the header's 4 stage cards. Remove the dotted line above them, the hero meter and the hero picture. Remove `PipelineActivityCard` from Overview, since the Pipeline tab has the logs. |
| O2 | P1 | Three different step counts: 4 (header), "Step 4 of 7" (secrets form), and 9 (scanner). | Secrets copy in `useGuidedSecrets`/hero, `RepositoryScannerView.tsx` | One model: the 4 stages. Drop "of 7" and move the 9-stage graph behind Details on the scan view. |
| O3 | P1 | "Deployment in progress" shows while the deployment is paused waiting for you, and while it's failed. | `PipelineActivityCard.tsx` | Resolved by O1 (removed). If kept, show it only while something is running. |
| O4 | P2 | "Latest:" shows an internal line: "Connected to real-time deployment stream for dep-audit-01". | `PipelineActivityCard.tsx` | Resolved by O1. Never show connection housekeeping as the latest event. |

**Actions**

| # | Sev | What the user sees | Cause | Recommendation |
|---|---|---|---|---|
| O5 | P1 | **Needs secrets:** five buttons for one job: "Configure App Secrets" ×2, "Manage Secrets", "Provide Required Secrets", "Save Secrets & Continue". "Skip Database" appears twice. 39 controls on the page. | Hero, action bar, `DatabaseFixPanel.tsx`, `RepositoryScannerView.tsx` | Keep the inline form with "Save & continue" as the one primary action. The action bar names the step and scrolls to the form. Remove the scanner's "Manage Secrets". |
| O6 | P1 | **Failed:** "Retry Deployment" ×3, plus "Repair & Retry Pipeline" and "Run remediation". It's unclear how they differ. | Action bar, hero, what-to-do-next card, `RemediationAgentView.tsx`, scanner | One "Retry" in the action bar, plus one "Try an AI fix" link that goes to AI Fixes. |
| O7 | P1 | "What to do next" offers **Fix database** for `ModuleNotFoundError: No module named 'stripe'`. | The failure card maps every failure class to the same buttons | Show only actions that match the failure class. For `DEPENDENCY_MISSING`, suggest "Add *stripe* to requirements.txt" or "Try an AI fix". |
| O8 | P2 | **Live:** "Open Live App" appears 3 times (header, hero, URL card). | `ProjectWorkspaceHeader.tsx`, `DeploymentProgressHero.tsx`, `FinalDeploymentView.tsx` | Keep the header button. The hero becomes a one-line "Live at *url*". |

**Contradictions**

| # | Sev | What the user sees | Cause | Recommendation |
|---|---|---|---|---|
| O9 | P1 | The scanner says **"All Secrets Ready" / "No required secrets pending"** while the page asks for two missing secrets. On a failed run it says **"Ready to Deploy"**. | `RepositoryScannerView.tsx` reads the scan result only, not the deployment's secret status or state | Removing the scanner from Overview resolves it (O12). Wherever the scanner remains, derive these cards from the deployment, not only the scan. |
| O10 | P1 | **"Clean Build — No Code Changes Required. All pre-deployment verification gates passed"** on a failed build. | Empty state of the diff panel in `RemediationAgentView.tsx` | The empty state for a failed run: "No fix has been proposed yet." |
| O11 | P2 | **Scanning:** the readiness gauge shows 0 "Not ready" next to "Scan queued". | `RepositoryScannerView.tsx` | Don't show a score until the scan has finished. |

**Panels that don't belong on Overview**

| # | Sev | What the user sees | Cause | Recommendation |
|---|---|---|---|---|
| O12 | P1 | The full Repository Scanner is shown under everything in every non-live state: classification cards, the "9-stage heuristic & AST analyzer pipeline" graph, "Zero LLM tokens · Deterministic sandbox execution", "Animate Scan Wave", the readiness gauge, the evidence sunburst and the findings list. | `RepositoryScannerView.tsx` (1,057 lines) | On Overview, use the compact one-line `LiveScanSummary` that the live state already uses ("Code scan results · 0 blocking · 2 warnings · View details") in every state. The full view opens from there. |
| O13 | P1 | **Hindsight Persistent Memory** appears in every state, including live, with "Run 5-Deploy Demo", "Reset Demo", "Switch Memory OFF", "Viewing: Workspace Bank" and `bank=agentcloud-workspace-dev (unavailable)`. | `MemoryPanel.tsx`, rendered unconditionally at `projects/[id]/page.tsx:294` | Remove it from Overview. Demo controls belong in an admin or dev page, not the product. If memory helped a fix, say so in one line on AI Fixes ("Used a fix that worked on 2 earlier deployments"). |
| O14 | P1 | **Failed:** the entire AI-fix workspace is drawn on Overview: agent card, 4-stage strip, attempts timeline, audit stream, diff studio with "Open Pull Request". It is identical to the AI Fixes tab. 17 cards, 3,388 px. | `projects/[id]/page.tsx:264-268` renders `RemediationAgentView`, and `fixes/page.tsx` renders it too | Overview shows one failure card (what failed, in plain words, plus Retry and "See AI fix"). The workspace lives only on AI Fixes. |
| O15 | P2 | Findings are titled by machine code, for example `DOCKERFILE_NO_HEALTHCHECK` or `LOCALHOST_URL_DATABASE_URL`; the plain message is only in the expanded detail. (The screenshots show "W1"/"W2" because those were the mock's ids.) | `RepositoryScannerView.tsx:893` renders `issue.id` as the heading, with `issue.message` below | Use `message` as the heading and show the id as a small tag. |
| O16 | P2 | A decorative scene beside every hero (a topology "packet" picture with a "1-CLICK RECOVERY" or "PAUSED HERE" node) repeats the stage the header already shows. | `DeploymentStageCanvas.tsx` (883 lines), used on Overview, Settings and Live | Remove it from Overview, Settings and Live (rule 4). |

**Live state details**

| # | Sev | What the user sees | Cause | Recommendation |
|---|---|---|---|---|
| O17 | P2 | **"Confidence: 0%"** under the backend component when the scan didn't give a confidence. | `FinalDeploymentView.tsx:416` defaults a missing value to 0 | Hide the line when the value is missing. Drop it altogether from Overview. |
| O18 | P2 | The live URL card repeats facts from the header: repository name, commit, health, framework and port. | `FinalDeploymentView.tsx` | On Overview: a one-line "Live at *url* · healthy". The full card stays on the Live tab. |

**Mobile**

| # | Sev | What the user sees | Cause | Recommendation |
|---|---|---|---|---|
| O19 | P2 | The "Why is this paused?" popover hangs past the right edge on a phone. This is the only horizontal overflow the capture found. | `NextActionBar.tsx:39` popover placement | Anchor it to the right, or open it below at full width under 640 px. |
| O20 | P2 | Overview is about 7 phone screens long when secrets are missing or the run failed. | Everything above | Resolved by O1, O12, O13 and O14. |

**Target content for Overview (every state):**
1. The header (name, status, one primary button such as "Open live app" when live) and the 4 stage cards.
2. The action bar: one sentence about what's happening, and the one primary action.
3. One state card:
   - running: "Building and testing…", with a link to the logs;
   - needs secrets: the secrets form;
   - awaiting sign-off: what will go live, with Approve and Cancel;
   - failed: the failure in plain words, with Retry and "See AI fix";
   - live: "Live at *url*".
4. The one-line scan summary with "View details".

That's 3–4 cards, about one screen.

### 3.4 Pipeline & Logs tab

Screens: [`20` running](2026-12-26-flow-declutter/20-pipeline-running-desktop-full.png), [`21` live](2026-12-26-flow-declutter/21-pipeline-live-desktop-full.png).

**What this page is for:** the logs, and stopping or restarting the run.

| # | Sev | What the user sees | Cause | Recommendation |
|---|---|---|---|---|
| PL1 | P1 | **Hydration error** in the browser on this tab (desktop running, mobile running and mobile live): "Hydration failed because the server rendered text didn't match the client". React rebuilds the whole tree on the client. | Not identified yet. `useElapsedSeconds` is safe (it starts at 0 and ticks in an effect). The capture's error text is cut off before the differing text. | Reproduce with the browser console open on `/projects/<id>/pipeline` while the run is TESTING, read the full diff React prints, and fix the component that renders a time or random value during render. |
| PL2 | P2 | **Live:** the tab repeats the whole Live tab: the "is live in production" card, the "Live Production Deployment" card with "Open Application" and container stats, and the runtime log. "Open Live Application" and "Open Application" appear on one page. | `pipeline/page.tsx` renders `FinalDeploymentView` | Pipeline shows the build log, then a "Runtime log" section. The live URL card stays on the Live tab only. |
| PL3 | P2 | An illustration card, "Ephemeral Enclave Lifecycle · Streaming live container build & health probe telemetry", with an animated cube between the status and the log. | `SandboxTesterView.tsx` | Remove the illustration. The "512 MB memory" sentence can go in Technical details. |
| PL4 | P2 | "Technical Telemetry & Stream Diagnostics · Live Stream: DISCONNECTED" sits at the top as the second item. "DISCONNECTED" looks alarming even when the page works through polling. | `TechnicalDetailsDrawer.tsx` | Move it under the log. Show the connection badge only when it affects the user ("Live updates paused — refreshing every few seconds"). |
| PL5 | P3 | Running: the console's only line is the same connection housekeeping message as O4. | Stream bootstrap message | Don't write connection messages into the build log. |
| PL6 | P3 | "Deployment Pipeline Completed · 7/7 stages verified" (live) adds a fourth stage count. | Pipeline summary card | Use the 4 stages, or remove the card; the header already shows all stages done. |

### 3.5 AI Fixes tab

Screen: [`30` failed](2026-12-26-flow-declutter/30-fixes-failed-desktop-full.png).

**What this page is for:** what went wrong, and what the AI did or can do about it. This is the right home for `RemediationAgentView`. The page needs ordering, not removal.

| # | Sev | What the user sees | Cause | Recommendation |
|---|---|---|---|---|
| F1 | P1 | "Clean Build — No Code Changes Required" while the build failed (same as O10). | `RemediationAgentView.tsx` | See O10. |
| F2 | P2 | Before any attempt, the page shows four empty panels: the attempts timeline ("No remediation runs recorded yet"), the audit stream ("Standby"), the diff ("Modified files (0)"), and the 4-stage strip ("0 tool calls · 0 files modified"). | `RemediationAgentView.tsx` | Before the first attempt, show only the diagnosis plus one button: "Try an AI fix". Show the timeline, stream and diff once an attempt exists. |
| F3 | P2 | "Open Pull Request" is shown, styled as active, with zero modified files. | Diff toolbar | Hide it until there's a patch. Opening PRs is disabled by policy anyway. |
| F4 | P3 | A decorative "before/after file" illustration next to the agent card. | `RemediationAgentView.tsx` | Remove it. |
| F5 | P3 | The diagnosis appears three times: the red card, the "Diagnosis & Evidence" stage, and the agent description. | `RemediationAgentView.tsx` | Keep the red card. |

### 3.6 Secrets & Settings tab

Screens: [`40` live](2026-12-26-flow-declutter/40-settings-live-desktop-full.png), [`41` needs secrets](2026-12-26-flow-declutter/41-settings-needs-secrets-desktop-full.png).

This page is already in reasonable shape: one column, clear sections, and a danger zone at the bottom.

| # | Sev | What the user sees | Cause | Recommendation |
|---|---|---|---|---|
| S1 | P2 | The top third of the page is a hero with a vault illustration (APP_SECRET → lock → AES-256-GCM) and a "View Live Link Confirmation" button, before the secrets list. 25 of the page's 29 controls are above the fold, but the useful ones are pushed down. | `components/settings/SecretsVaultHero.tsx` | Replace it with one line under the section title: "Stored encrypted. Values are never shown again after you save." Remove the button, which links away from the page's job. |
| S2 | P3 | "General configuration" shows two read-only fields that look editable (workspace name, repository). | `GeneralSection.tsx` | Show them as plain text, not inputs. |
| S3 | P3 | The danger zone heading runs together as "DangerZone". | `DangerZone.tsx` | Fix the copy and spacing. |

### 3.7 Live App tab

Screens: [`50` live](2026-12-26-flow-declutter/50-live-app-desktop-full.png), [`51` previous version still live](2026-12-26-flow-declutter/51-live-previous-version-desktop-full.png).

**What this page is for:** open the app, see whether it's healthy, and stop or redeploy it.

| # | Sev | What the user sees | Cause | Recommendation |
|---|---|---|---|---|
| L1 | P1 | **The health and usage cards always say good things.** "HEALTHY (0 Restarts)" is fixed text. "Normal load" and "Optimal memory ceiling" are fixed captions, shown even at 0.0% CPU and 0.0 MB, which more likely means no data. | `FinalDeploymentView.tsx:699`, `:712`, `:723` | Derive health from the health check, restart count from the runtime, and captions from the numbers. Show "No data yet" when there is none. |
| L2 | P2 | The URL is shown 3 times and there are 4 ways to open the app: the header "Open Live App", "Open Live Application" (green), "Open Application" (purple), and the clickable URL. The repository name appears 9 times on the page. | Header, hero, "Verified live endpoint" card and `FinalDeploymentView` | One URL row with Open and Copy, under one heading. |
| L3 | P2 | Two hero blocks say the same thing: "audit-org/shop-api is live!" and "Live Production Deployment · Running · HTTP 2xx Health Verified". | `live/page.tsx` + `FinalDeploymentView.tsx` | Merge them into one block: status, URL, health, then stats. |
| L4 | P2 | "Deployment Pipeline Completed · 7/7 stages verified" and "Technical details" appear here too. | Shared with Pipeline | Remove both from Live; they belong on Pipeline. |
| L5 | P3 | The container ID shown is made up when the runtime didn't report one (`agentcloud-<slug>`). | `FinalDeploymentView.tsx:101-105` | Show "Not reported" when there is no real ID. |

**Target content for Live:** status line → URL row (Open, Copy) → health and usage (truthful) → Stop and Redeploy → runtime log.

---

## 4. Technical findings

| # | Sev | Finding | Where | Fix |
|---|---|---|---|---|
| T1 | P1 | Hydration error on the Pipeline tab (see PL1). | `projects/[id]/pipeline` | Find the server/client mismatch. Add an e2e assertion that the page has no `pageerror`. |
| T2 | P1 | Demo and simulation controls ship in the product: Memory's "Run 5-Deploy Demo" and "Reset Demo", and "Simulate Disconnect". | `MemoryPanel.tsx`, `GithubHandshakeWire.tsx` | Remove them, or gate them behind an admin flag. |
| T3 | P1 | Status cards compute from only part of the data, so they contradict the page (O9, O10, O11, L1). | Scanner, remediation and final views | Each card takes the deployment state as input and renders nothing when it can't be right. Add tests per state. |
| T4 | P2 | Very large components that mix several jobs make decluttering harder: `RepositoryScannerView` 1,057 lines, `RemediationAgentView` 924, `DeploymentStageCanvas` 883, `FinalDeploymentView` 837. | `components/` | Split each along the lines in §3 when that batch is done (summary vs. details). Don't split them in advance. |
| T5 | P2 | The same view is mounted on two tabs, so two copies keep running. `RemediationAgentView` is on Overview and AI Fixes; `FinalDeploymentView` is on Overview, Pipeline and Live. | Tab pages | One home per view (O14, PL2, L3). |
| T6 | P3 | Animation cost: Overview while scanning runs 9 CSS animations, plus the animated SVG scenes. Reduced motion is handled correctly (all stop). | Scanner, stage canvas | Most go away with O12 and O16. |
| T7 | P2 | **Signup page, outside this flow but found while capturing:** errors show as "Failed to execute 'text' on 'Response': body stream already read". The API client reads the error body twice. | `lib/api/client.ts` (about lines 194–196: `res.json()` then `res.text()`) | Read the body once (`text()`, then try `JSON.parse`). |
| T8 | P2 | **Signup page:** a 422 validation error is shown as "[object Object]". | Error formatting for FastAPI `detail` arrays | Join the `detail[].msg` values. |

**Checked and dropped:** while GitHub wasn't connected, the header showed "Sign In". That came from my mock, which returned 401 for the repository list. The real backend returns `200 {connected:false}` (`apps/backend/main.py:738-744`), so it isn't a product problem.

**Needs checking against real data:**
- The header and URL card show "Branch a91f4c2e7b". `deployedBranch` (`lib/deployment/revision.ts:24`) prefers `initial_commit_sha`. In the mock that field held a commit hash. If the backend stores a branch name there, this is fine; if it stores a commit, the label is wrong. This relates to the logged clone-ref-order item.

---

## 5. Fix plan

Each batch is one branch and keeps current behaviour except for what it removes. Remove before reshaping: deleting panels is low-risk and shows what the reshaped pages need.

| Batch | Contents | Findings | Tests |
|---|---|---|---|
| **D1: Truthfulness** (done, branch `fix/d1-truthfulness`) | Fix contradicting cards: the scanner's secrets/readiness cards follow deployment state, the diff empty state, failure-specific actions, the score hidden until the scan is done, real health/usage captions, no made-up container ID, Confidence hidden when missing, "Simulate Disconnect" renamed. | O7, O9, O10, O11, O17, L1, L5, W3 | Unit tests per state for each card (FAILED, AWAITING_SECRETS, SCANNING, LIVE). |
| **D2: Overview declutter** (done, branch `feat/d2-overview-declutter`) | Remove `MemoryPanel`, `PipelineActivityCard`, the full scanner (use `LiveScanSummary` in all states), the inline `RemediationAgentView` (replaced by a failure card), and the stage canvas and hero meter. | O1–O6, O8, O12–O14, O16, O18, O20 | Update the Overview page tests and `e2e/responsive-ux.spec.ts`. Re-run the capture script: target ≤ 4 cards and ≤ 1.3 screens in every state. |
| **D3: One action per state** (done, branch `feat/d3-one-action`) | The action bar owns the primary action. Remove duplicate buttons from hero, scanner and failure card. | O5, O6, O8 | Test: exactly one primary button per state (query by role and name). |
| **D4: Wizard step 1** (done, branch `feat/d4-wizard-step1`; diagrams kept by agreement, see note below) | Status line instead of the handshake card. Picker first. Remove the how-it-works strip and the topology picture. Layout choice after the repository. Fix the copy. | W1, W2, W4–W7, W9, W10 | Update the wizard e2e specs and `wizardState` tests only if the order of fields changes. Target: picker above the fold at 1440×900. |
| **D5: Pipeline, Live, Fixes, Settings** (done, branch `feat/d5-tabs`; see result below) | Pipeline: build log and runtime log, no live card. Live: one hero and one URL row. Fixes: empty panels hidden before the first attempt, PR button hidden. Settings: the vault hero becomes one line. | PL2–PL6, L2–L4, F2–F5, S1–S3 | Update the page tests. Re-run the capture: Live URL shown once, repository name ≤ 2 times. |
| **D6: Technical** (done, branch `feat/d6-technical`; see result below) | The hydration error, the mobile popover, and the signup error display. | T1, O19, T7, T8 | e2e: no `pageerror` on any tab; no horizontal overflow at 390 px; unit tests for the client's error parsing. |
| **D7 (optional): Three-step wizard** (done, branch `feat/d7-three-step-wizard`; see result below) | Fold Safety into Review. | W11 | Wizard reducer tests (step indices), wizard e2e specs, the URL step param if one exists. |
| **Later** | Move demo controls to an admin page; split the four big components along summary/details lines as each batch touches them. | T2, T4 | — |

**D2 result (re-captured with the same mocks, desktop 1440×900):**

| Overview state | Height before → after | Cards before → after | Controls before → after |
|---|---|---|---|
| Scanning | 2,448 → 900 px | 8 → 3 | 24 → 13 |
| Needs secrets | 3,236 → 1,563 px (the secrets form itself) | 10 → 5 | 39 → 26 |
| Awaiting sign-off | 2,529 → 900 px | 9 → 4 | 30 → 18 |
| Failed | 3,388 → 1,052 px | 17 → 5 | 35 → 16 |
| Live | 1,506 → 900 px | 4 → 3 | 22 → 15 |

On mobile, the longest Overview went from 5,850 px (failed) to 2,422 px (needs secrets). D3 fixed the sticky bar's "Retry Deployment", which used to navigate to AI Fixes instead of retrying.

**D4 note: diagrams.** The live topology diagram stays beside the form: it reacts to each choice and its rows jump to steps. The GitHub connection diagram was rewritten in plain words and now appears while connecting, with the success notice, and behind "How the GitHub connection works", instead of as a permanent card. Rule for the remaining batches: keep a diagram that reacts to the user or shows something happening now; move one that only loops or repeats the page behind a link. Result: step 1 fits one desktop screen (1,487 → 900 px) with the picker at the top. Still open: in the two-repository diagram the backend node's label overflows its box.

**D5 result (desktop 1440×900, same mocks):**

| Tab, state | Height before → after | Cards | Controls | Live URL shown | Repo name shown |
|---|---|---|---|---|---|
| Pipeline, live | 1,822 → 1,078 px | 4 → 3 | 27 → 21 | 3 → 1 | 9 → 5 |
| AI Fixes, failed (no attempt yet) | 1,357 → 900 px | 10 → 3 | 19 → 13 | — | 3 → 3 |
| Settings, live | 1,530 → 1,326 px | 6 → 6 | 29 → 26 | — | 3 → 5 |
| Live App | 1,757 → 1,097 px | 5 → 3 | 30 → 18 | 3 → 1 | 9 → 5 |
| Live App, previous version still live | 1,823 → 1,159 px | 5 → 3 | 29 → 19 | 1 → 1 | 6 → 5 |

On mobile, Pipeline (live) went from 3,139 to 1,518 px and Live from 2,938 to 1,892 px.

- **Pipeline:** the build log and the app's runtime log now live here. There's no live card, and "All stages passed" replaces "7/7 stages verified". The connection notice is gone from the build log; "Technical details" sits below the logs and shows a badge only when live updates fail.
- **Live:** one hero, one address row with Copy, health and usage, and Stop / Redeploy. The caption no longer offers a rollback it doesn't do. The log is linked to Pipeline & Logs.
- **AI Fixes:** before the first attempt, only the diagnosis and the fix button show. The timeline, audit stream and diff appear once there is activity, and "Open Pull Request" appears only when there is a change. The "Attempt 1 of 3" and "0 insertions, 0 deletions" chips no longer appear before any attempt has run. The diagnosis now appears once (F5).
- **Settings:** the header is one line. The "View Live Link Confirmation" / "Continue to Deploy Pipeline" button is gone, and so is any way to approve or start a deployment from Settings. Read-only name and repository are plain text. "Danger zone" is in sentence case.
- **Diagrams (rule from D4):** kept where they react or show activity. The sandbox picture shows only while a build or test runs. The AI-fix loop shows only while a fix runs. The vault shows only while secrets are missing, with its "N needed" count. The Live latency diagram stays, because it shows the real port and response time.
- **Targets:** the Live URL target (once) is met. The repository-name target (≤ 2) is not: 4 of the 5 are in the shared header and top bar, which no batch has slimmed yet. On Settings the count rose from 3 to 5 because the read-only repository is now text the capture can count, where before it sat in an input.
- **Noted for D6:** small headings in the heading font look tightly spaced in headless Chromium (global `letter-spacing: -0.02em` on `h1–h6`). `e2e/agentcloud.spec.ts:78` still expects "PROJECTS & DEPLOYMENTS", which has been gone since `60ba99c`.

**D6 result:**

- **T1 / PL1, hydration error:** found. `useDeploymentStream` built its first-render connection status from a `typeof window` check, so the server rendered "disconnected" and the browser "connecting". Before D5 the drawer's collapsed badge printed that status ("Live Stream: …"), and React threw. D5 moved the text inside the drawer, which hid the error (24 loads of Pipeline & Logs in a row, no error) without fixing it. The check is gone, and a test renders the hook on the server and in the browser and compares the two. `e2e/responsive-ux.spec.ts` now fails on any `pageerror` across the whole flow.
- **O19, popover on a phone:** `HelpTip` (used by all three help tips) moves its popover back on screen when it opens. In the browser at 390 px it now spans 94–382 px in all three paused states, with no horizontal overflow. Desktop placement is unchanged.
- **T7, "body stream already read":** the API client reads an error body once (`text()`, then `JSON.parse`). A non-JSON error page now gives "Request failed with status 502" instead of that message.
- **T8, "[object Object]":** a FastAPI 422 list becomes readable text, e.g. "password: String should have at least 8 characters". Object-shaped details with a `message` are handled too.
- **Also:** `e2e/agentcloud.spec.ts` looked for "PROJECTS & DEPLOYMENTS", which is gone. It now checks for the "Projects" heading.
- **Not changed:** small headings in the heading font look tightly kerned in headless Chromium screenshots. The CSS is only `letter-spacing: -0.02em`, so this is probably font rendering in the headless browser. It needs a look in a normal browser before any change.

**D7 result:** the wizard has three steps: Choose repo, Branch & folders, Review & launch. The sign-off checkbox ("Ask me to approve before it goes live", on by default) moved from its own Safety step into Review, between the summary and "What happens", and changing it updates step 4 of that list in place. `SafetyStep.tsx` is deleted. A draft saved by the four-step wizard at step 3 or 4 opens on Review; this was checked in the browser with both. Review is 968 px tall at desktop size (960 before) and has no horizontal overflow at 390 px, and the flow is one click and one screen shorter. Tests cover the toggle reaching the request (`require_manual_approval`) and the draft mapping. Both e2e flows in `agentcloud.spec.ts` no longer click "Review Configuration".

**Recommended order:** D1 first, because it is small and stops the page from contradicting itself. Then D2, which has the biggest visible effect. Then D3, D4, D5, D6. Re-run the capture script after each batch, so the numbers in §1 become the before/after record.

---

## Appendix: how the screens were captured

- **Script:** a Playwright script in the session scratchpad, not the repository. It signed up one throwaway local user (`declutter_audit_1798265810236@example.com`, still in the local dev database) and mocked the deployment, GitHub and secrets responses in the browser with `page.route`.
- **Mock deployment:**
  - `audit-org/shop-api`, FastAPI on port 8000 with PostgreSQL;
  - two scan warnings;
  - the failure is `ModuleNotFoundError: No module named 'stripe'` (`DEPENDENCY_MISSING`);
  - the missing secrets are `STRIPE_SECRET_KEY` and `SMTP_PASSWORD`.
- **No real deployment or GitHub call was made.**
- **Measured per screen:** page height, top-level cards, buttons and links (total and above the fold), large SVGs, SVG and CSS animations (with and without reduced motion), word count, how often each key fact appears, headings, horizontal overflow, and console errors.
