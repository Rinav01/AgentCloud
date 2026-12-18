import React from "react";
import { act, fireEvent, render as rtlRender, screen, waitFor, within } from "@testing-library/react";
import { TestQueryProvider } from "../testUtils";

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: TestQueryProvider });
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DeploymentLivePreview, {
  LOAD_TIMEOUT_MS,
  clearClientPreflightCache,
  validatePreviewUrl,
} from "@/components/deployment/DeploymentLivePreview";
import ProjectsPage from "@/app/(workspace)/projects/page";
import { ToastProvider } from "@/components/ui/ToastProvider";
import { MotionEngineProvider } from "@/lib/motion-engine";
import {
  deploymentsApi,
  type PreviewPreflightResult,
} from "@/lib/api/deploymentsApi";
import { projectsApi } from "@/lib/api/projectsApi";
import { preferencesApi } from "@/lib/api/preferencesApi";
import type { Project } from "@/lib/api/types";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
  }),
  usePathname: () => "/projects",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/lib/api/projectsApi", () => ({
  projectsApi: {
    list: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock("@/lib/api/preferencesApi", () => ({
  preferencesApi: {
    getPreferences: vi.fn(),
    updatePreferences: vi.fn(() =>
      Promise.resolve({
        onboarding_dismissed: true,
        projects_sort: "updated",
        projects_filter: "All",
        dismissed_tips: [],
      })
    ),
    listNotifications: vi.fn(() =>
      Promise.resolve({ notifications: [], unread_count: 0 })
    ),
  },
}));

vi.mock("@/lib/api/deploymentsApi", () => ({
  deploymentsApi: {
    start: vi.fn(() => Promise.resolve({})),
    redeploy: vi.fn(),
    getPreviewPreflight: vi.fn(),
  },
}));

function makePreflight(
  overrides: Partial<PreviewPreflightResult> = {}
): PreviewPreflightResult {
  return {
    deployment_id: "dep-1",
    url: "https://alpha.example.com/",
    final_url: "https://alpha.example.com/",
    status: "allowed",
    embeddable: true,
    reason: "embed_allowed",
    detail: "The deployment permits embedded iframe previews.",
    http_status: 200,
    x_frame_options: null,
    frame_ancestors: null,
    checked_at: "2026-12-14T12:00:00+00:00",
    cached: false,
    ...overrides,
  };
}

describe("validatePreviewUrl", () => {
  it("accepts https and http cross-origin URLs", () => {
    const httpsRes = validatePreviewUrl(
      "https://app.example.com/dashboard",
      "https://agentcloud.local"
    );
    expect(httpsRes.isValid).toBe(true);
    if (httpsRes.isValid) {
      expect(httpsRes.href).toBe("https://app.example.com/dashboard");
      expect(httpsRes.displayHost).toBe("app.example.com/dashboard");
      expect(httpsRes.isSameOrigin).toBe(false);
    }

    const httpRes = validatePreviewUrl(
      "http://127.0.0.1:8080/",
      "http://localhost:3000"
    );
    expect(httpRes.isValid).toBe(true);
    if (httpRes.isValid) {
      expect(httpRes.displayHost).toBe("127.0.0.1:8080");
      expect(httpRes.isSameOrigin).toBe(false);
    }
  });

  it("rejects javascript:, malformed URLs, credentials, and flags same-origin URLs", () => {
    expect(validatePreviewUrl("javascript:alert(1)").isValid).toBe(false);
    expect(validatePreviewUrl("not a url").isValid).toBe(false);
    expect(
      validatePreviewUrl("https://user:pass@app.example.com").isValid
    ).toBe(false);
    expect(validatePreviewUrl("").isValid).toBe(false);

    const sameOriginRes = validatePreviewUrl(
      "https://agentcloud.local/projects",
      "https://agentcloud.local"
    );
    expect(sameOriginRes.isValid).toBe(true);
    if (sameOriginRes.isValid) {
      expect(sameOriginRes.isSameOrigin).toBe(true);
    }
  });
});

describe("DeploymentLivePreview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearClientPreflightCache();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders a sandboxed 1280x800 scaled iframe when preflight allows embedding", async () => {
    vi.mocked(deploymentsApi.getPreviewPreflight).mockResolvedValue(
      makePreflight()
    );

    render(
      <DeploymentLivePreview
        projectId="proj-1"
        deploymentId="dep-1"
        projectName="alpha-app"
        url="https://alpha.example.com"
        status="Deployed"
        state="LIVE"
      />
    );

    expect(screen.getByTestId("preview-shimmer")).toBeInTheDocument();

    const iframe = await screen.findByTitle("Live homepage preview of alpha-app");
    expect(iframe).toBeInTheDocument();
    expect(iframe).toHaveAttribute("src", "https://alpha.example.com/");
    expect(iframe).toHaveAttribute("sandbox", "allow-scripts allow-same-origin");
    expect(iframe).toHaveAttribute("referrerPolicy", "no-referrer");
    expect(iframe).toHaveStyle({ width: "1280px", height: "800px" });
    expect(iframe.style.transform).toContain("scale(");

    fireEvent.load(iframe);
    expect(screen.queryByTestId("preview-shimmer")).not.toBeInTheDocument();

    const newTabLink = screen.getByLabelText("Open deployment in new tab");
    expect(newTabLink).toHaveAttribute("href", "https://alpha.example.com/");
    expect(newTabLink).toHaveAttribute("target", "_blank");
    expect(newTabLink).toHaveAttribute("rel", "noopener noreferrer");

    fireEvent.click(screen.getByRole("button", { name: "Reload preview" }));
    await waitFor(() => {
      expect(deploymentsApi.getPreviewPreflight).toHaveBeenCalledWith("dep-1", {
        refresh: true,
      });
    });
  });

  it("renders polished blocked fallback without mounting any iframe when headers forbid embedding", async () => {
    vi.mocked(deploymentsApi.getPreviewPreflight).mockResolvedValue(
      makePreflight({
        deployment_id: "dep-paypal",
        url: "https://paypal-1d62f7.kiitroboticsociety.in/",
        final_url: "https://paypal-1d62f7.kiitroboticsociety.in/",
        status: "blocked",
        embeddable: false,
        reason: "x_frame_options_deny",
        detail:
          "The deployed application sets X-Frame-Options: DENY and forbids embedded previews.",
        x_frame_options: "DENY",
      })
    );

    render(
      <DeploymentLivePreview
        projectId="proj-paypal"
        deploymentId="dep-paypal"
        projectName="paypal"
        url="https://paypal-1d62f7.kiitroboticsociety.in/"
        status="Deployed"
        state="LIVE"
      />
    );

    const blocked = await screen.findByTestId("preview-blocked");
    expect(blocked).toBeInTheDocument();
    expect(document.querySelectorAll("iframe")).toHaveLength(0);
    expect(blocked).toHaveTextContent(
      /Embedded preview blocked by application policy/i
    );
    expect(blocked).toHaveTextContent("X-Frame-Options: DENY");
    expect(
      within(blocked).getByRole("link", { name: /Open in New Tab/i })
    ).toHaveAttribute("href", "https://paypal-1d62f7.kiitroboticsociety.in/");
  });

  it("renders graceful fallback when preflight returns unknown or fails", async () => {
    vi.mocked(deploymentsApi.getPreviewPreflight).mockResolvedValueOnce(
      makePreflight({
        status: "unknown",
        embeddable: false,
        reason: "timeout",
        detail: "Timed out checking deployment response headers.",
      })
    );

    const { rerender } = render(
      <DeploymentLivePreview
        projectId="proj-unknown"
        deploymentId="dep-unknown"
        projectName="slow-app"
        url="https://slow.example.com"
        status="Deployed"
        state="LIVE"
      />
    );

    const fallback = await screen.findByTestId("preview-fallback");
    expect(document.querySelectorAll("iframe")).toHaveLength(0);
    expect(fallback).toHaveTextContent(/Timed out checking deployment response headers/i);
    expect(
      within(fallback).getByRole("button", { name: /Retry Check/i })
    ).toBeInTheDocument();

    vi.mocked(deploymentsApi.getPreviewPreflight).mockRejectedValueOnce(
      new Error("Network error")
    );
    rerender(
      <DeploymentLivePreview
        projectId="proj-err"
        deploymentId="dep-err"
        projectName="err-app"
        url="https://err.example.com"
        status="Deployed"
        state="LIVE"
      />
    );

    const netFallback = await screen.findByTestId("preview-fallback");
    expect(document.querySelectorAll("iframe")).toHaveLength(0);
    expect(netFallback).toHaveTextContent(/Preview status could not be verified/i);
  });

  it("shows fallback with Open in New Tab and Retry on iframe timeout", async () => {
    vi.useFakeTimers();
    vi.mocked(deploymentsApi.getPreviewPreflight).mockResolvedValue(
      makePreflight({
        deployment_id: "dep-slow-frame",
        url: "https://slow-frame.example.com/",
        final_url: "https://slow-frame.example.com/",
      })
    );

    render(
      <DeploymentLivePreview
        projectId="proj-timeout"
        deploymentId="dep-slow-frame"
        projectName="slow-frame"
        url="https://slow-frame.example.com"
        status="Deployed"
        state="LIVE"
      />
    );

    // Flush preflight promise inside act so ScaledIframeStage mounts
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByTestId("preview-shimmer")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(LOAD_TIMEOUT_MS + 50);
    });
    expect(screen.getByTestId("preview-fallback")).toBeInTheDocument();
  });

  it("renders unavailable fallback with zero iframes for non-deployed or same-origin URLs without calling preflight", () => {
    const { rerender } = render(
      <DeploymentLivePreview
        projectId="proj-build"
        deploymentId="dep-build"
        projectName="building-app"
        url="https://building.example.com"
        status="Processing"
        state="BUILDING"
      />
    );

    expect(deploymentsApi.getPreviewPreflight).not.toHaveBeenCalled();
    expect(screen.queryByTitle(/Live homepage preview/i)).not.toBeInTheDocument();
    expect(screen.getByTestId("preview-unavailable")).toHaveTextContent(
      /once this deployment is live/i
    );

    rerender(
      <DeploymentLivePreview
        projectId="proj-self"
        deploymentId="dep-self"
        projectName="self-app"
        url={`${window.location.origin}/projects`}
        status="Deployed"
        state="LIVE"
      />
    );

    expect(deploymentsApi.getPreviewPreflight).not.toHaveBeenCalled();
    expect(screen.queryByTitle(/Live homepage preview/i)).not.toBeInTheDocument();
    expect(screen.getByTestId("preview-unavailable")).toHaveTextContent(
      /Preview unavailable for this deployment URL/i
    );
  });
});

describe("ProjectsPage Master-Detail & Preflight Integration", () => {
  const sampleProjects: Project[] = [
    {
      id: "p1",
      name: "youth-watchtower-pact",
      description: "Allowed app",
      status: "Deployed",
      updated: "12/12/2026",
      repo: "github.com/a34656/youth-watchtower-pact",
      deployment_id: "dep-1",
      url: "https://watchtower.example.com",
      state: "LIVE",
    },
    {
      id: "p2",
      name: "paypal",
      description: "Blocked app",
      status: "Deployed",
      updated: "11/12/2026",
      repo: "github.com/a34656/paypal",
      deployment_id: "dep-2",
      url: "https://paypal.example.com",
      state: "LIVE",
    },
    {
      id: "p3",
      name: "gamma-worker",
      description: "Gamma build",
      status: "Processing",
      updated: "10/12/2026",
      repo: "github.com/org/gamma-worker",
      deployment_id: "dep-3",
      url: null,
      state: "BUILDING",
    },
    {
      id: "p4",
      name: "stopped-app",
      description: "Exited container",
      status: "Stopped",
      updated: "09/12/2026",
      repo: "github.com/org/stopped-app",
      deployment_id: "dep-4",
      url: "https://stopped.example.com",
      state: "STOPPED",
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    clearClientPreflightCache();
    vi.mocked(projectsApi.list).mockResolvedValue(sampleProjects);
    vi.mocked(preferencesApi.getPreferences).mockResolvedValue({
      onboarding_dismissed: true,
      projects_sort: "updated",
      projects_filter: "All",
      dismissed_tips: [],
    });
    vi.mocked(deploymentsApi.getPreviewPreflight).mockImplementation(async (id) => {
      if (id === "dep-2") {
        return makePreflight({
          deployment_id: "dep-2",
          url: "https://paypal.example.com/",
          final_url: "https://paypal.example.com/",
          status: "blocked",
          embeddable: false,
          reason: "x_frame_options_deny",
          x_frame_options: "DENY",
        });
      }
      return makePreflight({
        deployment_id: id,
        url: "https://watchtower.example.com/",
        final_url: "https://watchtower.example.com/",
        status: "allowed",
        embeddable: true,
      });
    });
  });

  it("checks preflight only for the selected project and shows blocked fallback for paypal", async () => {
    render(
      <MotionEngineProvider>
        <ToastProvider>
          <ProjectsPage />
        </ToastProvider>
      </MotionEngineProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId("projects-table-header")).toBeInTheDocument();
    });

    // Only checked selected deployment dep-1, never all projects simultaneously
    await waitFor(() => {
      expect(deploymentsApi.getPreviewPreflight).toHaveBeenCalledTimes(1);
    });
    expect(deploymentsApi.getPreviewPreflight).toHaveBeenCalledWith("dep-1", {
      refresh: false,
    });

    const initialIframes = document.querySelectorAll("iframe");
    expect(initialIframes).toHaveLength(1);
    expect(initialIframes[0]).toHaveAttribute(
      "src",
      "https://watchtower.example.com/"
    );

    // Existing Inspector actions remain intact
    const inspector = screen.getByTestId("project-inspector");
    expect(inspector).toHaveTextContent("Pipeline & Logs");
    expect(inspector).toHaveTextContent("AI Fixes");
    expect(inspector).toHaveTextContent("Live & Health");
    expect(inspector).toHaveTextContent("Settings & Env");
    expect(inspector).toHaveTextContent("Redeploy");
    expect(inspector).toHaveTextContent("Delete");

    const openLiveAppLink = within(inspector).getByRole("link", {
      name: /Open Live App/i,
    });
    expect(openLiveAppLink).toHaveAttribute(
      "href",
      "https://watchtower.example.com/"
    );
    expect(openLiveAppLink).toHaveAttribute("target", "_blank");
    expect(openLiveAppLink).toHaveAttribute("rel", "noopener noreferrer");

    // Selecting blocked paypal project swaps to blocked card with zero iframes
    fireEvent.click(screen.getByText("paypal"));
    await waitFor(() => {
      expect(screen.getByTestId("preview-blocked")).toBeInTheDocument();
    });
    expect(document.querySelectorAll("iframe")).toHaveLength(0);
    expect(deploymentsApi.getPreviewPreflight).toHaveBeenCalledTimes(2);

    // Selecting non-deployed project removes iframe and shows unavailable fallback without extra call
    fireEvent.click(screen.getByText("gamma-worker"));
    expect(document.querySelectorAll("iframe")).toHaveLength(0);
    expect(screen.getByTestId("preview-unavailable")).toBeInTheDocument();
    expect(deploymentsApi.getPreviewPreflight).toHaveBeenCalledTimes(2);

    // Selecting Stopped project shows STOPPED badge, Start Container CTA, and zero iframes/preflight
    fireEvent.click(screen.getByText("stopped-app"));
    expect(document.querySelectorAll("iframe")).toHaveLength(0);
    expect(screen.getByTestId("preview-unavailable")).toHaveTextContent(/STOPPED/i);
    expect(deploymentsApi.getPreviewPreflight).toHaveBeenCalledTimes(2);

    const startBtn = screen.getByRole("button", { name: "Start stopped-app" });
    expect(startBtn).toHaveTextContent("Start Container");
    fireEvent.click(startBtn);
    await waitFor(() => {
      expect(deploymentsApi.start).toHaveBeenCalledWith("dep-4");
    });
  });
});
