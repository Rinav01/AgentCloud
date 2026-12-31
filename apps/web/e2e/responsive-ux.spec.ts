import { expect, test } from "@playwright/test";
import * as fs from "node:fs";
import * as path from "node:path";

const ARTIFACT_SCREENSHOT_DIR =
  process.env.UX_SCREENSHOT_DIR ||
  path.resolve(__dirname, "../../../docs/screenshots/ux-upgrade");

test.describe("Responsive Deployment Flow UX & Animated SVG Telemetry", () => {
  test.beforeAll(() => {
    fs.mkdirSync(ARTIFACT_SCREENSHOT_DIR, { recursive: true });
  });

  test("Desktop (1440x900) & Mobile (390x844) viewports render bespoke SVG scenes, stage navigation, and zero horizontal overflow", async ({
    page,
  }) => {
    const depId = "dep-ux-showcase-01";
    let currentState = "BUILDING";
    // Uncaught errors on any page, including React hydration errors (audit T1).
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(`${page.url()}: ${err.message}`));

    // Intercept client API calls for deterministic multi-stage UX & responsive verification
    await page.route("**/api/projects", async (route) => {
      if (route.request().method() === "GET") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify([
            {
              id: depId,
              deployment_id: depId,
              name: "demo-fastapi",
              description: "Production FastAPI microservice with async health probes",
              status: "Deployed",
              state: "LIVE",
              updated: "Just now",
              repo: "github.com/agentcloud/demo-fastapi",
              url: "https://demo-fastapi.apps.agentcloud.dev",
            },
            {
              id: "dep-ux-healing-02",
              deployment_id: "dep-ux-healing-02",
              name: "checkout-worker",
              description: "Order queue service undergoing autonomous port repair",
              status: "Processing",
              state: "REMEDIATING",
              updated: "1m ago",
              repo: "github.com/agentcloud/checkout-worker",
            },
          ]),
        });
        return;
      }
      await route.continue();
    });

    await page.route(`**/deployments/${depId}/stream`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body: `event: SNAPSHOT\ndata: ${JSON.stringify({ state: currentState })}\n\n`,
      });
    });

    await page.route(`**/deployments/${depId}`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: depId,
          slug: "demo-fastapi",
          state: currentState,
          version: 3,
          initial_commit_sha: "a91f4c2e",
          approved_artifact_hash:
            "sha256:7f83b1657ff1fc53b92dc18148a1d65dfc2d4b1fa3d677284addd200126d9069",
          sandbox_id: "sbx-cnt-a91f4c",
          url:
            currentState === "LIVE"
              ? "https://demo-fastapi.apps.agentcloud.dev"
              : null,
          created_at: new Date(Date.now() - 24_000).toISOString(),
          repository: {
            id: 101,
            full_name: "agentcloud/demo-fastapi",
            name: "demo-fastapi",
            default_branch: "main",
          },
          scan_report: {
            repository_name: "agentcloud/demo-fastapi",
            commit_sha: "a91f4c2e",
            deployment_ready: true,
            blocking_count: 0,
            warning_count: 0,
            issues: [],
            raw_analysis: {
              components: [
                {
                  name: "FastAPI Service",
                  type: "backend",
                  framework: "FastAPI",
                  language: "Python 3.12",
                  port: 8000,
                  entry_point: "app/main.py",
                },
              ],
              database: {
                detected: true,
                type: "PostgreSQL 16",
              },
              environment: {
                required_variables: ["DATABASE_URL", "STRIPE_SECRET_KEY"],
                missing_variables: [],
              },
            },
          },
          last_test_result: {
            passed: currentState === "LIVE" || currentState === "AWAITING_APPROVAL",
            exit_code: 0,
            stdout:
              "14:02:11 [SANDBOX:INIT] Allocated 512MB cgroup container\n14:02:14 [BUILD] Installed Python wheels in 2.4s\n14:02:17 [PROBE] GET /healthz -> 200 OK (9.2ms)",
            stderr: "",
            duration_ms: 4200,
            port: 8000,
            probe_status: "HTTP 200 OK",
            probe_status_code: 200,
            probe_latency_ms: 9.2,
          },
          deployment_handle: {
            deployment_id: depId,
            artifact_hash: "sha256:7f83b1657ff1fc53",
            container_id: "agentcloud-demo-fastapi-01",
            port: 8000,
            url: "https://demo-fastapi.apps.agentcloud.dev",
            health_status: "HEALTHY",
          },
          remediation_timeline: [
            {
              attempt: 1,
              failed_stage: "TESTING",
              failure_class: "PORT_MISMATCH",
              short_root_cause: "Uvicorn bound to 127.0.0.1 instead of 0.0.0.0",
              action: "Updated Dockerfile CMD host binding to 0.0.0.0:8000",
              files_changed: ["Dockerfile", "server.py"],
              result: "succeeded",
              outcome: "succeeded",
              duration_sec: 3.4,
            },
          ],
        }),
      });
    });

    await page.route(`**/deployments/${depId}/secrets`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          keys: ["DATABASE_URL", "STRIPE_SECRET_KEY"],
          missing: [],
          items: [
            {
              key: "DATABASE_URL",
              masked_value: "••••5432",
              description: "Primary PostgreSQL connection URI",
            },
            {
              key: "STRIPE_SECRET_KEY",
              masked_value: "••••9921",
              description: "Stripe billing webhook & API key",
            },
          ],
        }),
      });
    });

    await page.route(`**/deployments/${depId}/logs**`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "text/plain",
        body: "14:02:11 INFO Spawning isolated 512MB container sandbox\n14:02:15 INFO Building image layers (Python 3.12-slim)\n14:02:18 PASS HTTP 200 OK on /healthz (9.2ms)",
      });
    });

    await page.route(`**/remediate/${depId}/**`, async (route) => {
      const url = route.request().url();
      if (url.endsWith("/changes")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            deployment_id: depId,
            state: currentState,
            summary: {
              files_added: 1,
              files_modified: 1,
              files_deleted: 0,
              total_insertions: 9,
              total_deletions: 2,
            },
            changes: [
              {
                file_path: "Dockerfile",
                change_type: "modified",
                insertions: 7,
                deletions: 1,
                diff: "@@ -1,4 +1,10 @@\n FROM python:3.12-slim\n WORKDIR /app\n COPY . .\n-CMD [\"uvicorn\", \"server:app\", \"--host\", \"127.0.0.1\"]\n+EXPOSE 8000\n+CMD [\"uvicorn\", \"server:app\", \"--host\", \"0.0.0.0\", \"--port\", \"8000\"]",
              },
              {
                file_path: "server.py",
                change_type: "modified",
                insertions: 2,
                deletions: 1,
                diff: "@@ -12,3 +12,4 @@\n-app.run(host='127.0.0.1', port=3000)\n+app.run(host='0.0.0.0', port=8000)",
              },
            ],
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          status: "SUCCESS",
          attempt: 1,
          files_changed: ["Dockerfile", "server.py"],
          git_diff: "+EXPOSE 8000",
          tool_calls: [
            {
              tool: "inspect_logs",
              arguments: { tail: 50 },
              output: "Detected loopback bind 127.0.0.1 on container startup",
              timestamp: "14:02:12",
            },
            {
              tool: "patch_file",
              arguments: { path: "Dockerfile" },
              output: "Bound uvicorn to 0.0.0.0:8000 and re-tested /healthz",
              timestamp: "14:02:15",
            },
          ],
          issues_resolved: ["LOOPBACK_BIND"],
          issues_skipped: [],
        }),
      });
    });

    // Sign up to establish real session cookie for Next.js middleware
    const ts = Date.now();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/signup", { waitUntil: "networkidle" });
    await page.fill("#name", `UX Verifier ${ts}`);
    await page.fill("#email", `ux_resp_${ts}@example.com`);
    await page.fill("#password", "DemoPass123!");
    await page.fill("#confirmPassword", "DemoPass123!");
    await page.getByRole("button", { name: /Create Account/i }).click();
    await page.waitForURL(/\/projects/, { timeout: 20_000 });

    // 1. Projects Catalog (Desktop, Tablet & Mobile) with Option B Master-Detail Inspector
    await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
    await expect(page.getByText("demo-fastapi")).toBeVisible();
    await expect(page.getByRole("list", { name: "Projects" })).toBeVisible();
    await page.screenshot({
      path: path.join(
        ARTIFACT_SCREENSHOT_DIR,
        "01-projects-catalog-desktop.png"
      ),
      fullPage: false,
    });

    await page.setViewportSize({ width: 768, height: 1024 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      )
    ).toBe(false);

    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      )
    ).toBe(false);
    await page.screenshot({
      path: path.join(
        ARTIFACT_SCREENSHOT_DIR,
        "02-projects-catalog-mobile.png"
      ),
      fullPage: false,
    });

    // Test Mobile Navbar Hamburger Drawer
    const mobileToggle = page.getByRole("button", {
      name: "Toggle navigation menu",
    });
    await mobileToggle.click();
    await expect(
      page.getByRole("navigation", { name: "Mobile navigation" })
    ).toBeVisible();
    await page.waitForTimeout(260);
    await page.screenshot({
      path: path.join(ARTIFACT_SCREENSHOT_DIR, "03-mobile-navbar-drawer.png"),
      fullPage: false,
    });
    await mobileToggle.click();
    await page.waitForTimeout(220);

    // 2. New Project Wizard: Dual-Repo & Mono-Repo Live SVG Blueprint (Desktop & Mobile)
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/projects/new", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: /Try Demo Repositories/i }).click();
    // The separate-frontend choice is an opt-in link after the picker (declutter D4).
    await page.getByRole("button", { name: /My frontend is in a separate repository/i }).click();
    await expect(page.getByTestId("wizard-topology-blueprint")).toBeVisible();
    await page
      .getByRole("button", { name: /agentcloud\/demo-fastapi/i })
      .first()
      .click();
    await page.screenshot({
      path: path.join(ARTIFACT_SCREENSHOT_DIR, "04-wizard-dual-svg-desktop.png"),
      fullPage: false,
    });

    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      )
    ).toBe(false);
    await page.screenshot({
      path: path.join(ARTIFACT_SCREENSHOT_DIR, "05-wizard-mobile.png"),
      fullPage: false,
    });

    // 3. BUILDING state. Overview owns status and the next action (state card + one-line scan
    // summary under Details, no stage picture); Logs owns logs (status strip + technical drawer).
    currentState = "BUILDING";
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/projects/${depId}`, { waitUntil: "networkidle" });
    await expect(page.getByTestId("deployment-progress-hero")).toBeVisible();
    await expect(page.getByTestId("scan-summary")).toBeHidden();
    await expect(page.locator('[data-testid^="stage-canvas-"]')).toHaveCount(0);
    await page.goto(`/projects/${depId}/deploy`, { waitUntil: "networkidle" });
    await expect(page.getByTestId("pipeline-status-strip")).toBeVisible();
    await expect(page.getByTestId("deployment-progress-hero")).toHaveCount(0);
    await expect(page.getByTestId("technical-details-drawer")).toBeVisible();
    await page.screenshot({
      path: path.join(
        ARTIFACT_SCREENSHOT_DIR,
        "06-deploy-building-desktop.png"
      ),
      fullPage: false,
    });

    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      )
    ).toBe(false);
    await page.screenshot({
      path: path.join(ARTIFACT_SCREENSHOT_DIR, "07-deploy-building-mobile.png"),
      fullPage: false,
    });

    // 4. Tab navigation: AI fixes appears when there are fixes; attempts are under Details
    currentState = "AWAITING_APPROVAL";
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload({ waitUntil: "networkidle" });
    await page
      .getByRole("link", { name: /AI fixes/i })
      .click();
    await page.waitForURL(new RegExp(`/projects/${depId}/fixes`), {
      timeout: 15_000,
    });
    await page.locator("summary", { hasText: "Details" }).click();
    await expect(page.getByText(/Attempt #1 of 3/i)).toBeVisible();
    await page.screenshot({
      path: path.join(ARTIFACT_SCREENSHOT_DIR, "08-ai-fixes-desktop.png"),
      fullPage: false,
    });

    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      )
    ).toBe(false);

    // 5. Secrets & Settings Vault (Desktop & Mobile)
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/projects/${depId}/settings`, {
      waitUntil: "networkidle",
    });
    // Nothing is missing in this mock, so the vault picture (which shows "N needed")
    // stays hidden and the header is one line (declutter D5).
    await expect(page.getByTestId("secrets-vault-hero")).toHaveCount(0);
    await expect(page.getByTestId("stage-canvas-secrets-vault")).toHaveCount(0);
    await expect(page.getByText("••••5432")).toBeVisible();
    await page.screenshot({
      path: path.join(ARTIFACT_SCREENSHOT_DIR, "09-secrets-vault-desktop.png"),
      fullPage: false,
    });

    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      )
    ).toBe(false);
    await page.screenshot({
      path: path.join(ARTIFACT_SCREENSHOT_DIR, "10-secrets-vault-mobile.png"),
      fullPage: false,
    });

    // 6. Live Production Endpoint Confirmation with Animated Live Ingress SVG
    currentState = "LIVE";
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/projects/${depId}/live`, { waitUntil: "networkidle" });
    await expect(
      page.getByTestId("deployment-confirmation-card")
    ).toBeVisible();
    await expect(page.getByTestId("stage-canvas-live-ingress")).toHaveCount(0);
    await page.screenshot({
      path: path.join(ARTIFACT_SCREENSHOT_DIR, "11-live-ingress-desktop.png"),
      fullPage: false,
    });

    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      )
    ).toBe(false);
    await page.screenshot({
      path: path.join(ARTIFACT_SCREENSHOT_DIR, "12-live-ingress-mobile.png"),
      fullPage: false,
    });

    expect(pageErrors).toEqual([]);
  });
});
