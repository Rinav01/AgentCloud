# Live Demo Script (~2.5 Minutes)

Deterministic click-by-click walkthrough using built-in demo repositories (`agentcloud/demo-fastapi` and `agentcloud/demo-broken`)—no external GitHub or DNS setup required.

## Table of Contents

- [Pre-Flight Check](#pre-flight-check)
- [0:00 – 0:25 · Landing & Signup](#000--025--landing--signup)
- [0:25 – 1:15 · Zero Preselection & Real Health Gate](#025--115--zero-preselection--real-health-gate)
- [1:15 – 1:55 · Encrypted User Secrets (AES-256-GCM)](#115--155--encrypted-user-secrets-aes-256-gcm)
- [1:55 – 2:30 · Autonomous Self-Healing Remediation](#155--230--autonomous-self-healing-remediation)
- [Related Documentation](#related-documentation)

---

## Pre-Flight Check

1. Start stack: `scripts/dev.sh up`
2. Open `http://localhost:3100`.
3. Confirm the top-bar status pill reads **API Healthy** (live `/healthz` check).

---

## 0:00 – 0:25 · Landing & Signup

1. Highlight the 7-Step Autonomous Deployment Pipeline on the landing page (`Connect GitHub → Select Repo → Readiness Check → Configure Secrets → Deploy → Live (2xx Verified) → Monitor & Auto-Heal`).
2. Click **Deploy your first repo** (or sign up at `/signup` to land on `/projects`).

---

## 0:25 – 1:15 · Zero Preselection & Real Health Gate

1. Click **New Project** → `/projects/new` → **Try Demo Repositories**.
2. Point out that **no repository is preselected** (`Continue` stays disabled until explicit selection).
3. Select **`agentcloud/demo-fastapi`** → walk through Runtime & Review → **Initialize & Scan Repository**.
4. Watch real-time SSE stage transitions (`CLONING → INSTALLING → BUILDING → DEPLOYING → HEALTH_CHECKING → LIVE`) and emphasize that `LIVE` only activates after an actual HTTP 200 `/healthz` check.
5. Click **Open Application** to view the live FastAPI demo service.

---

## 1:15 – 1:55 · Encrypted User Secrets (AES-256-GCM)

1. Open **Settings & Secrets** (`/projects/<id>/settings`).
2. Note that internal platform keys (`JWT_SECRET_KEY`, `SESSION_SECRET`) are auto-generated server-side and never requested from users.
3. Add `DATABASE_URL` (e.g., `postgresql://demo:pass@localhost:5432/demo9876`) → **Save Variable**.
4. Show instant masking (`••••9876`) with **Edit / Replace** and **Delete** (zero plaintext reveal), then reload the page (`F5`) to show persistence.

---

## 1:55 – 2:30 · Autonomous Self-Healing Remediation

1. Click **New Session** in the navbar (demonstrates single-active-session enforcement & clean state reset).
2. Select **`agentcloud/demo-broken`** and launch the pipeline.
3. Initial `/healthz` fails → pipeline enters `FAILED` → AI remediation locks the deployment, diagnoses the broken handler, patches `server.py`, rebuilds, re-probes `/healthz` (HTTP 200), and promotes to `LIVE`.
4. Open **AI Fixes & Diff** (`/projects/<id>/fixes`) to inspect the remediation timeline and unified diff.

---

## Related Documentation

- [README](../../README.md)
- [Orchestration & Remediation Guide](orchestration.md)
- [Back to Top](#live-demo-script-25-minutes)
