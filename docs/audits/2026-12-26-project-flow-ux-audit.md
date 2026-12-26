# Project flow UI/UX audit: `/projects/new` to a live app

**Date:** 2026-12-26 · **Scope:** the deploy wizard (`/projects/new`) and the five project tabs: Overview, Pipeline & Logs, AI Fixes, Secrets & Settings, Live App.

**Method:** I read the page and component code and checked it against the API client and the backend routes. I did not click through the pages in a browser and took no screenshots. Every finding cites the code it comes from. Spacing, contrast and mobile layout should be checked by eye in a separate pass.

---

## Progress (updated 2026-12-26; clarity, silent-errors and plain-language/accessibility batches uncommitted on `ux/clarity`)

| Item | Status |
|---|---|
| P0 #1 Settings skipped the approval gate | **Fixed.** The button only navigates. Scanner and AI Fixes approvals also go through review |
| P0 #2 Approval not tied to what was reviewed | **Fixed.** Approvals carry a repairs fingerprint or build digest; the server rejects mismatches (`APPROVAL_PROOF_ENFORCED` refuses missing proof, off by default) |
| P0 #3 Made-up healthy values | **Fixed.** Live tab, sandbox view, scanner (no more default "Express/Node at 95%" with invented files), Overview banner and sign-off checklist show only reported data or "Not reported" |
| P0 #4 Wizard fields thrown away | **Fixed (removed).** Project Name, Description and Runtime Preset are gone; the review step shows the name taken from the repo and says the stack is detected automatically |
| P1 #11 Validation only at the end | **Fixed.** Each step checks its own fields: repo URL in step 1, branch and folders in step 2. Errors appear next to the field (`aria-invalid`, linked hints), focus moves to the first problem, the stepper can't skip an invalid step, and launch errors appear next to the button |
| P0 #5 Settings that don't save, false "saved" | **Fixed.** Fake toggles replaced by read-only facts. Rename is offered only where it can save, and failures are shown. Failed secret deletes are reported and the row is restored |
| P1 #7 Silent failures | **Fixed.** Every failure the user caused or waits on now says so. Overview and Settings tell "couldn't load" (with Try again) apart from "not found"; a failed refresh no longer turns an open project into "not found". The wizard reports a failed repository list (with Try again) and a failed Disconnect. Settings reports secrets that couldn't load instead of an empty list. The scanner reports failed re-scans and database skips. Copy buttons say when the clipboard is blocked. The memory panel says when it's unreachable. Remaining silent catches are deliberate fallbacks (URL and JSON parsing, CSRF bootstrap, best-effort log history, the token-expiry label) |
| BLOCKED approvals (found during the work) | **Fixed.** Only "waiting for sign-off" is approvable; security findings, failed tests and missing builds are refused |
| Real pipeline ignores unfixable blocking issues (found during the work) | **Warn-only:** logged and shown in the scanner. A hold is pending a decision based on real numbers |
| P1 #6 Branch shown is the repo default | **Fixed.** Header, progress hero, Live, live card and sign-off dialog show the branch picked in the wizard, or "Default branch"; never a guessed "main". The commit line shows the scanned SHA instead of the branch name |
| P1 #8 "is live!" after a failed deploy | **Fixed.** When only the previous version runs, the Live tab says so ("didn't go live" / "being deployed" / "waiting for you"), links to the right place, shows the previous version's address, and hides health and branch from the new build |
| P1 #9 Confetti every visit | **Fixed.** Once per deployment per browser, only when that deployment itself is live. The Live tab no longer shows two live cards |
| P1 #10 Settings navigates by itself | **Fixed.** A "Your app is live → View it" banner and links in the secrets message replace the redirects |
| P1 #12 Overview and Pipeline look alike | **Fixed.** Overview: status, next action, latest log line, and a short live card. Pipeline & Logs: a one-line status strip (Cancel/Retry, link to Overview when you need to act) above the logs and runtime controls |
| P1 #13 "Connected" from old database repos | **Fixed.** Only a GitHub installation or a fresh login sets the badge |
| P1 #14 Raw GitHub reason codes | **Fixed.** Each reason maps to a plain sentence with a next step; unknown codes get a generic one |
| P1 #15 Developer wording on Not Found | **Fixed.** "This project doesn't exist or was deleted." |
| Live card invented "200 OK" (found during the work) | **Fixed.** Shows "not reported" for health and port when nothing was reported |
| P2 Jargon | **Fixed.** Status text for all 26 states, the wizard, scanner, sandbox, secrets, settings and live views use plain words ("Scanning code", "Preparing a safe test environment", "Encrypted secrets", "Approve this exact build"). Technical terms remain only in the technical details drawer, logs and the decorative illustrations (which screen readers skip). A test fails if jargon returns to the status text |
| P2 Same panel three times | **Fixed.** Shown once, on Step 4, and its last line follows the sign-off setting |
| P2 Raw state names | **Fixed.** Sandbox view, remediation panel, live card and project preview show plain state labels |
| P2 Timer | **Fixed** (clarity batch): "12m 34s" |
| P2 Initialize button | **Fixed.** "Start deployment" everywhere, including the e2e spec |
| P2 Branch free text | **Fixed** (`ux/branch-picker`). New read-only `GET /github/repositories/{id}/branches` lists branches of repositories in the session's installation (404 otherwise), default first. Step 2 shows a dropdown with a "Type a branch name…" option, and falls back to the text box for pasted URLs, demo repos, load failures and branches not in the list |
| P2 Refreshing loses the wizard | **Fixed.** Draft kept in sessionStorage (no secrets, validated on load) until the deployment is created or a fresh session starts |
| A11y Labels | **Fixed.** Every field in the flow has a linked label or an aria-label |
| A11y Approval dialog | **Fixed.** Dialog role, aria-modal and Escape (honesty batch), plus a focus trap that returns focus on close (`useFocusTrap`, opt-in on `ModalSurface`) |
| A11y Small text and contrast | **Fixed.** 229 uses of 10–11px text raised to 12px; `text-zinc-500` (3.8–4.1:1, fails AA) replaced by `text-zinc-400` (7.1–7.8:1) in 33 flow files. Remaining `zinc-600` is decorative or disabled |
| A11y Colour-only status | **Fixed.** 30 status dots are aria-hidden next to their text; step trackers speak each step's status |
| A11y Live updates | **Fixed.** A status region announces the headline once per state change. The old region wrapped the whole card, including a timer that ticked every second |
| Hero "HTTP 2xx Healthy" (found during the work) | **Fixed.** Says "Health check passed" only when one was reported |
| Technical #1 Three ways of loading data | **Fixed** (`refactor/data-loading`). Overview, Settings and Live read one shared record through `useProjectRecord` (React Query; the live stream patches the same cache; falls back to the project row only when there is no deployment). The extra 2.5 s and 3.5 s polls and the manual copies are gone. "Not found" still needs both lookups to say so; any other failure shows Try again; a failed refresh keeps the page and toasts once. Overview and Settings share one secrets query (`useDeploymentSecretsQuery`), so their missing-secrets counts can't disagree. The scanner and final view still show what the scan detected (`scan_report`), which is a separate fact |
| Technical #3 Copied logic | **Fixed.** `lib/deployment/projectRecord.ts`: `projectFromDeployment`, `deploymentFromProject`, `detectedPort`, `sandboxIdFor`, used by Overview, Settings, Live, Deploy, the progress hero and the final view |
| Technical #2 Very large page components | **Fixed** (`refactor/page-splits`, pure moves: same screens, copy, labels and test IDs). Wizard 1,093 → 164 lines: `lib/projects/wizardState.ts` (reducer with typed actions, selectors, draft restore/save), `useGithubConnection`, `buildOrchestrateRequest` (pure, unit-tested) and one component per step. Overview 852 → 348: `useGuidedSecrets` plus sections in `components/deployment/overview/`. Settings 657 → 243: sections in `components/settings/` and `lib/settings/secretRows.ts`. Overview is still above the ~300 target; what remains is the page's own wiring (record, stream, stage-change reloads) |
| Everything else | Open |

---

## The short version

The flow looks polished and explains itself well. Its biggest problem is **trust**: in several places the UI says something happened, or shows a value, that the backend never confirmed.

| Area | Rating | Why |
|---|---|---|
| Visual polish and guidance | Good | Consistent dark theme, step-by-step wizard, "what happens next" panels |
| Honesty of what's shown | **Poor** | Made-up health values, hardcoded "0 blocking issues", "saved" shown when nothing saved |
| Safety controls | **Poor** | The manual approval gate can be skipped from Settings without the review dialog |
| Plain language | Fair | Heavy jargon: AST, SHA-256, AES-256-GCM, SSE, cgroups, ingress |
| Accessibility | Poor | Labels not linked to inputs, the modal isn't announced as a dialog, lots of 10–11px text |
| Code structure | Fair | Three different ways of loading data, very large page files, logic copied between tabs |

---

## How the flow works today

```
/projects/new
  Step 1  Connect GitHub · choose single or dual repo · pick repo
  Step 2  Name · branch · folders · description
  Step 3  Runtime preset · "require manual sign-off" toggle
  Step 4  Review → "Initialize & Scan Repository"
        │  POST /deployments/orchestrate
        ▼
/projects/{id}               Overview: hero, live console, secrets form, AI fixes, scanner
/projects/{id}/deploy        Pipeline & Logs: hero again, sandbox view, final view
/projects/{id}/fixes         AI Fixes
/projects/{id}/settings      Secrets & Settings
/projects/{id}/live          Live App: confirmation, confetti, URL
```

---

## P0: fix first (wrong or unsafe behaviour)

### 1. The Settings page skips the manual approval gate
**Plain terms:** On Settings, the **Continue to Deploy Pipeline** button quietly approves the deployment for you. It never shows the sign-off dialog you asked for in the wizard.

**Technical:** `settings/page.tsx` `handleDeployAndConfirm` calls `deploymentsApi.approve(id, "operator")` and then `start(id)`. It ignores both results (`.catch(() => null)`). It sends no `artifact_hash`. The backend compares the hash only when one is sent (`deployment_routes.py` around line 1342), so the approval goes through.

**Fix:** Make the button only navigate, or have it open `GatekeeperModal`. Never call `approve` from Settings.

### 2. The approval dialog's hash check does nothing
**Plain terms:** The sign-off dialog shows a "digest" and asks you to check it. Your approval isn't tied to that digest. You can also approve while the digest still reads "Awaiting verified artifact digest".

**Technical:** `GatekeeperModal.handleApprove` sends only `{ approver }`. `deploymentsApi.approve` has no `artifact_hash` parameter. **Approve & Deploy** stays enabled when `artifactHash` is empty.

**Fix:** Send `artifact_hash: artifactHash` in the request. Disable Approve until a hash exists. Consider having the backend require the hash when a deployment is in `AWAITING_APPROVAL`.

### 3. Made-up "healthy" values are shown as real
**Plain terms:** If the system doesn't know your app's health, the page shows "HTTP 200 OK", "Healthy" and port 3000 anyway. After a deploy finishes, a "0 blocking issues" banner always appears, even if the scan found problems.

**Technical:**
- `live/page.tsx`: `probe_status || "HTTP 200 OK"`, `probe_latency_ms ?? "Healthy"`, `containerId || "ctr-live"`, `port || 3000`.
- `[id]/page.tsx:807`: the string "Analysis completed · 0 blocking issues" is hardcoded.
- `SandboxTesterView.tsx:169`: also falls back to "HTTP 200 OK".
- `RepositoryScannerView.tsx:175,207`: falls back to port 3000.

**Fix:** Show "Unknown" or "Not checked yet" in neutral styling. Build the banner from the real `scan_report`.

### 4. Three wizard fields are thrown away
**Plain terms:** The wizard asks for a **Project Name**, a **Description** and a **Runtime Preset** (Auto, FastAPI, Next.js, Dockerfile). None of them reach the server. Your project is named after the repo whatever you type, and the preset you pick has no effect.

**Technical:** `projects/new/page.tsx` `handleCreate` sends `repository`, `target_revision`, `architecture`, the folders and `require_manual_approval`. It never sends `projectName`, `description` or `frameworkPreset`, and `OrchestrateOptions` has no fields for them. Later pages work out the name from `repository.name`.

**Fix:** Either add these fields to the orchestrate contract and the backend, or remove them from the wizard. A field that does nothing is worse than no field.

### 5. Settings that don't save, and false "saved" messages
**Plain terms:**
- **Deploy automatically on push** and **Require manual sign-off** look like real switches, but they reset when you reload. "Deploy on push" starts switched on even though webhooks are off.
- **Save** on General Configuration always says "Workspace configuration saved", even when saving failed.

**Technical:**
- `branchPolicy`, `autoDeployPush` and `requireManualGate` are local `useState` and are never sent anywhere.
- `handleSaveGeneral` swallows the PATCH error (`.catch(() => null)`) and then shows the success message. It sends `/api/projects/{id}` using the deployment's ID.
- After a reload, the name field is filled from the repository again.

**Fix:** Connect the toggles to real settings or remove them. Show the PATCH error. Confirm which ID the project endpoint expects.

---

## P1: confusing or misleading

| # | What the user sees | Cause (technical) | Fix |
|---|---|---|---|
| 6 | The branch shown everywhere is the repo's **default** branch, not the one picked in the wizard | `DeploymentRecord` has no `target_revision`. Header, hero, Live and the approval dialog all use `repository.default_branch \|\| "main"` | Return and display the deployed branch |
| 7 | Retry, Cancel, delete secret and copy do nothing visible when they fail | 35 silent `catch {}` or `.catch(() => null)` blocks in the flow. Overview and Deploy `onRetry`/`onCancel` include the comment "Handled via inline remediation view", which isn't true for Cancel | Show an error toast or inline message every time |
| 8 | "🎉 *repo* is live!" with confetti while the **new** deploy has failed (the old version still serving) | `live/page.tsx` shows the success card when `isPreviousRevisionLive`. The banner prints the raw state and says "until cutover completes", which won't happen after a failure | Use separate copy for "old version live, new one failed". Only celebrate on the first transition to live |
| 9 | Confetti plays every time you open the Live tab | `celebrate` starts as `true` on every mount | Celebrate once per deployment, remembered in `sessionStorage` |
| 10 | Settings takes you to another page by itself while you're editing | The polling effect calls `router.push('/live')` when the state becomes RUNNING. Saving secrets also redirects | Show a "Your app is live → View" banner instead |
| 11 | A missing project name is only reported on Step 4, at the top of the page, far from the button | Step 2's **Continue** doesn't validate. Errors appear in one banner above the stepper | Validate each step and show the error next to the field and button |
| 12 | Overview and Pipeline & Logs look much the same | Both show the progress hero, sandbox view, final view and approval dialog, with copied Retry/Cancel code | Give each tab one job: Overview = status and next action, Pipeline = logs |
| 13 | "Connected" GitHub badge when only old database repos exist | `loadRepositories` sets `isConnectedGithub = true` when the database list isn't empty | Base the badge only on `whoami.installation_id` |
| 14 | GitHub errors read like "GitHub connection failed: oauth not configured" | The `reason` code is printed with underscores replaced by spaces | Map each reason to a plain sentence and a next step |
| 15 | "Project Not Found … or the development server restarted" | Developer wording on a page users see | "This project doesn't exist or was deleted." |

---

## P2: plain-language and polish (non-technical view)

- **Jargon.** In this flow alone: "AST" appears 25 times, "Gatekeeper" 18, "AES-256" 8, "SSE" 8, "512 MB" 6, "ingress" 6, "SHA-256" 5, "cgroup" 3. The help text targets students and hackathon users, but the copy reads like an infrastructure console.
  - Suggested wording: "Auto-Detect (AST)" → "Detect automatically"; "Approve the SHA-256 digest" → "Approve this exact build"; "AES-256-GCM encrypted app vault" → "Encrypted secrets"; "Live Build & Sandbox Stream" → "Build log".
  - Keep the technical terms inside the existing Technical details drawer.
- **The same panel three times.** "What happens when you click Initialize" appears on steps 2, 3 and 4. Show it once, on Step 4.
- **Raw state names.** Users see `AWAITING_APPROVAL` and `FAILED` in the Live banner and in Settings help text. Use `describeDeploymentState` everywhere.
- **Timer.** It shows "754s". Show "12m 34s".
- **The Initialize button.** It says "Initialize & Scan Repository", but the panel above says "click Initialize". Pick one name, for example **Start deployment**, and use it everywhere.
- **Branch.** Branch is a free-text box. The repos are already loaded, so offer the repo's branches in a dropdown.
- **Refreshing loses the wizard.** All wizard state is cleared on load (`localStorage.removeItem("agentcloud_wizard_draft")`). Keep a draft until the deployment is created.

---

## Accessibility

- **Labels aren't linked to inputs.** There is 1 `htmlFor` for 31 `<input>`s in the flow. Screen readers announce the fields without names, and clicking a label doesn't focus its field. Add `id`/`htmlFor`, or put the input inside the label.
- **The approval dialog isn't announced as a dialog.** `GatekeeperModal` doesn't pass `role="dialog"` or `aria-modal` to `ModalSurface`, which also has no Escape-to-close and no focus trap. This is the most important decision in the flow, so it matters most here.
- **Small text.** There are 228 uses of `text-[9px]`, `text-[10px]` and `text-[11px]` in the flow, often in zinc-400/500 on a near-black background. Body and helper text should be at least 12px, with contrast checked against WCAG AA.
- **Colour-only status.** Pulsing dots (blue = running, rose = failed) have no text or `aria-label`.
- **Live updates.** State changes from the stream aren't announced. Add an `aria-live="polite"` region for the headline status.

---

## Technical and architecture findings

1. **Three different ways of loading data for the same record.**
   - Overview uses manual `useState`, plus `useDeploymentQuery` polling every 2.5 s, plus SSE. Every stream state change also triggers a full `loadData()`.
   - Deploy, Fixes and Live use React Query and SSE.
   - Settings uses manual state, plus polling every 3.5 s, plus SSE.

   The tabs can disagree. For example, Overview counts missing secrets from `/secrets` and Deploy counts them from `scan_report`. Standardise on React Query, with SSE updating the query cache.
2. **Very large page components.** `projects/new/page.tsx` is 1,100 lines with about 30 `useState`s, and `[id]/page.tsx` is 915 lines. Split each wizard step into its own component, and move the wizard state into a reducer or form library so each step can be validated.
3. **Copied logic.** The "project from deployment" mapping, port detection and sandbox-ID building are repeated in Overview, Settings, Live and Deploy. Move them into `lib/deployment/`.
4. **`access_token: "dummy-token"`** is sent by `deploymentsApi.orchestrate` when no token is given. It's harmless if the backend ignores it, but it's confusing. Remove it or document it.
5. **Fixes tab fallback state.** It uses `fallback: "AWAITING_APPROVAL"`, so while loading it can briefly look as if approval is needed. It also has no loading skeleton apart from the Suspense fallback.

---

## Suggested order of work

1. **Safety (P0 #1 and #2):** remove `approve` from Settings, send `artifact_hash` from the dialog, and disable Approve until a hash exists. About ½ day.
2. **Honesty (P0 #3, #5 and P1 #7):** remove made-up values, show real save and error results, and remove or connect the fake toggles. About 1 day.
3. **Wizard (P0 #4 and P1 #11):** send or remove name, description and preset, and add per-step validation. About 1 day, plus backend work if the fields are kept.
4. **Clarity (P1 #6, #8–10, #12):** show the deployed branch, fix the failed-deploy copy, stop the automatic redirects, and give each tab one job.
5. **Plain language and accessibility (P2 and Accessibility).**
6. **Refactor (Technical #1–3):** one way of loading data, smaller components.

Items 1–3 have clear pass/fail tests, so each should come with a unit test, for example "Settings never calls approve" and "the Live page never shows a value the API didn't return".
