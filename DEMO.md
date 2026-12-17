# AgentCloud + Hindsight Memory — 60–90 Second Demo Script

## Prerequisites
- `HINDSIGHT_API_KEY` and `HINDSIGHT_BASE_URL` (e.g. `https://api.hindsight.ai` or self-hosted `http://localhost:8888`) set in `.env`.
- Backend (`uvicorn main:app --port 8000`) and Frontend (`npm run dev` in `apps/web`) running, **or** run directly via CLI.

---

## Option A: UI Demo (60 seconds)
1. Open any project dashboard in AgentCloud and scroll to **Hindsight Persistent Memory**.
2. Click **Reset Demo** to wipe only the isolated `agentcloud-demo` bank (user banks stay untouched).
3. **(Baseline — Before)** Click **Switch Memory OFF**, then click **Run 5-Deploy Demo**.
   - **Expected:** All 5 deploys run generically without recall (`COLD_START`), taking 2–3 retries and ~15–24s each.
4. **(Learning — After)** Click **Switch Memory ON**, then click **Run 5-Deploy Demo** again.
   - **Expected:**
     - **Deploys #1–#3** (`acme/billing-api`, `acme/shop-web`, `acme/portal-ui`) start cold, fix the issues, and retain the verified fixes to Hindsight Cloud.
     - **Deploy #4** (`acme/checkout-app`, same `PORT_BIND_ERROR` on `nextjs`) recalls `acme/portal-ui`'s fix (`HOSTNAME=0.0.0.0`), resolves in **1 tool call / 0 retries (~3.9s)**, and cites the recalled memory.
     - **Deploy #5** (`acme/checkout-web-v2`, same `BUILD_COMMAND_ERROR` on `nextjs`) recalls `acme/shop-web`'s fix (`npx prisma generate`), resolves in **1 tool call / 0 retries (~3.9s)**, and cites it.
   - Point out the **Recalled from Hindsight** highlight box, the **Learning Curve** bars dropping from `3 retries / 24.5s` to `0 retries / ~3.9s`, and **Stored Memories by Project**.

---

## Option B: CLI Demo (30 seconds)
```bash
# Baseline (Memory OFF)
./agent/bin/python scripts/demo_hindsight.py --reset --memory-off

# Hindsight Learning (Memory ON)
./agent/bin/python scripts/demo_hindsight.py --reset
```
Expected ON output:
- Deploys #1–#3: `COLD_START | tools=3 retries=2-3`
- Deploys #4–#5: `RECALLED(...) | tools=1 retries=0` with `-> Cited: Recalled past Hindsight memory...`
