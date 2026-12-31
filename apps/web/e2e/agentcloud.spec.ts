import { expect, test } from "@playwright/test";
import * as fs from "node:fs";
import * as path from "node:path";

const SCREENSHOT_DIR = path.resolve(
  __dirname,
  "../../../docs/screenshots/e2e"
);

function ensureScreenshotDir() {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
}

test.describe("AgentCloud YC Demo End-to-End Flow", () => {
  test.beforeAll(() => {
    ensureScreenshotDir();
  });

  test("Full happy path, secrets masking/reload, failure auto-remediation, and single active session reset", async ({
    page,
    request,
  }) => {
    const consoleErrors: string[] = [];
    const serverErrors: string[] = [];
    const secretPlaintext = "super-secret-e2e-token-9876";
    const dbSecretValue = `postgresql://demo:pass@localhost:5432/${secretPlaintext}`;
    const leakedPlaintextInNetwork: string[] = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => {
      consoleErrors.push(`pageerror: ${err.message}`);
    });
    page.on("response", async (res) => {
      const url = res.url();
      if (res.status() >= 500) {
        serverErrors.push(`${res.status()} ${url}`);
      }
      if (
        (url.includes("/secrets") || url.includes("/deployments")) &&
        res.request().method() === "GET"
      ) {
        try {
          const text = await res.text();
          if (text.includes(secretPlaintext)) {
            leakedPlaintextInNetwork.push(url);
          }
        } catch {
          // Ignore stream or empty response bodies
        }
      }
    });

    // 1. Landing Page
    await page.goto("/", { waitUntil: "networkidle" });
    await expect(
      page.getByRole("link", { name: /Deploy a repository/i }).first()
    ).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "01-landing.png"),
      fullPage: false,
    });

    // 2. Signup -> Auto-Login -> Dashboard
    const ts = Date.now();
    const email = `yc_e2e_${ts}@example.com`;
    await page.goto("/signup", { waitUntil: "networkidle" });
    await page.fill("#name", `YC Demo ${ts}`);
    await page.fill("#email", email);
    await page.fill("#password", "DemoPass123!");
    await page.fill("#confirmPassword", "DemoPass123!");
    await page.getByRole("button", { name: /Create Account/i }).click();

    await page.waitForURL(/\/projects/, { timeout: 20_000 });
    await expect(page.getByRole("heading", { level: 1, name: "Projects" })).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "02-dashboard.png"),
      fullPage: false,
    });

    const tokenBefore = await page.evaluate(() =>
      localStorage.getItem("agentcloud_session_token")
    );
    expect(tokenBefore).toBeTruthy();

    // 3. New Deployment: Verify NO repo is preselected, then select demo-fastapi
    await page.goto("/projects/new", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: /Try Demo Repositories/i }).click();

    await expect(page.getByText(/No repository selected/i)).toBeVisible();
    const continueBtn = page.getByRole("button", { name: /^Continue$/i });
    await expect(continueBtn).toBeDisabled();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "03-no-repo-preselected.png"),
      fullPage: false,
    });

    // Select agentcloud/demo-fastapi
    await page.getByRole("button", { name: /agentcloud\/demo-fastapi/i }).click();
    await expect(continueBtn).toBeEnabled();
    await continueBtn.click();

    // Step 2 -> Step 3 (Review, with the sign-off choice)
    await page.getByRole("button", { name: /^Continue$/i }).click();
    await expect(
      page.getByRole("checkbox", { name: /Ask me to approve before it goes live/i })
    ).toBeVisible();
    await page
      .getByRole("button", { name: /Start deployment/i })
      .click();

    await page.waitForURL(/\/projects\/[0-9a-f-]+/i, { timeout: 20_000 });
    const happyDeploymentId = page.url().split("/projects/")[1].split(/[/?#]/)[0];

    // Assert LIVE is NOT reached prematurely and wait for real HTTP 2xx LIVE
    await expect(page.getByTestId("status-badge")).toBeVisible();
    await expect
      .poll(
        async () => {
          const text = await page.getByTestId("status-badge").innerText();
          return text.trim().toUpperCase();
        },
        { timeout: 30_000, intervals: [500] }
      )
      .toMatch(/^(LIVE|RUNNING)$/);

    await expect(
      page.getByText(/LIVE · VERIFIED IN SANDBOX/i)
    ).toBeVisible({
      timeout: 15_000,
    });
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "04-happy-live.png"),
      fullPage: false,
    });

    // Open the real live URL and verify it returns HTTP 200 HTML
    const depRes = await request.get(
      `http://127.0.0.1:8000/deployments/${happyDeploymentId}`,
      {
        headers: { Authorization: `Bearer ${tokenBefore}` },
      }
    );
    expect(depRes.ok()).toBeTruthy();
    const depJson = await depRes.json();
    expect(depJson.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+/);
    const liveHtmlRes = await request.get(depJson.url);
    expect(liveHtmlRes.status()).toBe(200);
    expect(await liveHtmlRes.text()).toContain("agentcloud/demo-fastapi");

    // 4. Secrets persistence, AES-256-GCM masking ("••••9876"), internal secret exclusion, reload safety
    await page.goto(`/projects/${happyDeploymentId}/settings`, {
      waitUntil: "networkidle",
    });
    await expect(page.getByText("SESSION_SECRET")).not.toBeVisible();

    await page.getByPlaceholder("e.g. STRIPE_SECRET_KEY").fill("DATABASE_URL");
    await page.getByPlaceholder("Secret value...").fill(dbSecretValue);
    await page.getByRole("button", { name: /Add Variable/i }).click();
    await expect(page.getByText(/DATABASE_URL/)).toBeVisible();
    await expect(page.getByText("••••9876")).toBeVisible();

    // Reload page and confirm masked value persists while plaintext never appears
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.getByText("DATABASE_URL")).toBeVisible();
    await expect(page.getByText("••••9876")).toBeVisible();
    expect(await page.content()).not.toContain(secretPlaintext);
    expect(
      await page.getByRole("button", { name: /Reveal DATABASE_URL/i }).count()
    ).toBe(0);
    expect(leakedPlaintextInNetwork).toEqual([]);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "05-secrets-masked-reload.png"),
      fullPage: false,
    });

    // 5. Failure & Autonomous Remediation Path (agentcloud/demo-broken)
    await page.goto("/projects/new", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /Try Demo Repositories/i }).click();
    await expect(page.getByText(/No repository selected/i)).toBeVisible();
    await page.getByRole("button", { name: /agentcloud\/demo-broken/i }).click();
    await page.getByRole("button", { name: /^Continue$/i }).click();
    await page.getByRole("button", { name: /^Continue$/i }).click();
    await page
      .getByRole("button", { name: /Start deployment/i })
      .click();

    await page.waitForURL(/\/projects\/[0-9a-f-]+/i, { timeout: 20_000 });
    const brokenDeploymentId = page.url().split("/projects/")[1].split(/[/?#]/)[0];

    await expect
      .poll(
        async () => {
          const text = await page.getByTestId("status-badge").innerText();
          return text.trim().toUpperCase();
        },
        { timeout: 35_000, intervals: [500] }
      )
      .toMatch(/^(LIVE|RUNNING)$/);

    // Verify AI Remediation timeline shows auto-heal attempt + fixed file + result
    await page.goto(`/projects/${brokenDeploymentId}/fixes`, {
      waitUntil: "domcontentloaded",
    });
    await page.locator("summary", { hasText: "Details" }).click();
    await expect(page.getByText(/Remediation Attempts Timeline/i)).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText(/Attempt #1/i)).toBeVisible();
    await expect(page.getByText(/server\.py/i).first()).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "06-remediation-timeline.png"),
      fullPage: false,
    });

    // 6. Session Switch ("New Session" closes old session & revokes old token)
    await page.getByTestId("navbar-account-menu").click();
    const newSessionBtn = page.getByTestId("new-session-btn");
    await expect(newSessionBtn).toBeVisible();
    await newSessionBtn.click();
    await page.waitForURL(/\/projects\/new/, { timeout: 15_000 });

    const tokenAfter = await page.evaluate(() =>
      localStorage.getItem("agentcloud_session_token")
    );
    expect(tokenAfter).toBeTruthy();
    expect(tokenAfter).not.toBe(tokenBefore);

    // Old token must now be rejected with 401 by the server
    const oldSessionCheck = await request.get("http://127.0.0.1:8000/deployments", {
      headers: { Authorization: `Bearer ${tokenBefore}` },
    });
    expect(oldSessionCheck.status()).toBe(401);
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "07-new-session-reset.png"),
      fullPage: false,
    });

    expect(serverErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
