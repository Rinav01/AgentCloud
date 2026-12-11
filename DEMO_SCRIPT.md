# AgentCloud — YC Demo Script (~2.5 Minutes)

Reliable click-by-click demo flow using prepared deterministic demo repositories (`agentcloud/demo-fastapi` and `agentcloud/demo-broken`) so zero flaky external GitHub/DNS state is needed.

---

## Pre-Flight (30s before presenting)

1. Start stack: `./run.sh`
2. Open `http://localhost:3000` in Chromium.
3. Verify the API pill in the top bar reads **API Healthy** (live `/healthz` check).

---

## Minute 0:00 – 0:25 · Landing & Signup

1. Show Landing page:
   - Point out the headline *"Ship Any GitHub Repo With Self-Healing Deploys"* and the **7-Step Autonomous Deployment Pipeline** visual (`Connect GitHub → Select Repo → Readiness Check → Configure Secrets → Deploy → Live (2xx Verified) → Monitor & Auto-Heal`).
2. Click **Deploy your first repo** (or sign up via `/signup` -> auto-lands on `/projects`).

---

## Minute 0:25 – 1:15 · Zero Preselection + Happy Deploy + Real Health Gate

1. Click **New Project** -> `/projects/new`.
2. Click **Try Demo Repositories**.
3. Call out: **No repository is preselected** (`No repository selected` + disabled `Continue` button prevents accidental wrong-repo deploys).
4. Select **`agentcloud/demo-fastapi`** -> **Continue** -> **Continue to Runtime** -> **Review Configuration** -> **Initialize & Scan Repository**.
5. Point out the 7-step guided flow, real stage transitions (`CLONING -> INSTALLING -> BUILDING -> DEPLOYING -> HEALTH_CHECKING -> LIVE`), and live streaming logs + elapsed counter.
6. Emphasize: **Status only promotes to `LIVE` after an actual HTTP 200 OK `/healthz` response.**
7. Click **Open Application** to show the real running FastAPI demo page served from its live `127.0.0.1:<port>` process.

---

## Minute 1:15 – 1:55 · Encrypted User Secrets (AES-256-GCM) & Reload Persistence

1. Open **4. Settings & Secrets** (`/projects/<id>/settings`).
2. Highlight:
   - Internal platform secrets (`SESSION_SECRET`, `JWT_SECRET_KEY`, etc.) are **never** asked from the developer — they are CSPRNG auto-generated server-side.
   - Enter **`DATABASE_URL`** -> paste value (e.g. `postgresql://demo:pass@localhost:5432/yc9876`) -> click **Save Variable**.
   - Show the value immediately masks to **`••••9876`** with **Edit / Replace** and **Delete**, and **no plaintext reveal** or plaintext network payload.
3. Reload the browser (`F5`) — **masked value persists cleanly** across reloads and future deployments of the same project.

---

## Minute 1:55 – 2:30 · Automatic Failure Diagnosis & Self-Healing Remediation

1. Click **New Session** in the navbar (demonstrating single-active-session enforcement & clean state reset) -> lands cleanly on `/projects/new` with no repo selected.
2. Click **Try Demo Repositories** -> select **`agentcloud/demo-broken`** -> launch pipeline.
3. Explain what happens live:
   - Initial `/healthz` probe fails -> pipeline enters **`FAILED`**.
   - Autonomous remediation locks onto the deployment, diagnoses the broken health handler, synthesizes the unified diff patching `server.py`, rebuilds, redeploys, re-probes `/healthz` (HTTP 200), and promotes to **`LIVE`**.
4. Open **3. AI Fixes & Diff** (`/projects/<id>/fixes`) to show the **Remediation Attempts Timeline** (`Attempt #1`, diagnosis, patched file `server.py`, and final `LIVE` outcome) plus the manual **Run remediation** control.

