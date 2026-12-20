import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { authApi } from "@/lib/api/authApi";
import {
  GithubSignInButton,
  githubLoginErrorMessage,
  githubLoginUrl,
} from "@/components/auth/GithubSignInButton";

describe("GithubSignInButton", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders nothing when Sign in with GitHub is not configured", async () => {
    const spy = vi.spyOn(authApi, "getGithubLoginConfig").mockResolvedValue({ enabled: false });
    render(<GithubSignInButton next="/projects" />);
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(screen.queryByTestId("github-sign-in")).toBeNull();
  });

  it("renders nothing when the config request fails", async () => {
    const spy = vi.spyOn(authApi, "getGithubLoginConfig").mockRejectedValue(new Error("offline"));
    render(<GithubSignInButton />);
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(screen.queryByTestId("github-sign-in")).toBeNull();
  });

  it("links to the backend login route with the next path when enabled", async () => {
    vi.spyOn(authApi, "getGithubLoginConfig").mockResolvedValue({ enabled: true });
    render(<GithubSignInButton next="/projects/abc" label="Sign up with GitHub" />);
    const link = await screen.findByTestId("github-sign-in");
    expect(link).toHaveTextContent("Sign up with GitHub");
    expect(link.getAttribute("href")).toMatch(/\/api\/auth\/github\/login\?next=%2Fprojects%2Fabc$/);
  });
});

describe("GitHub login helpers", () => {
  it("builds the login URL without a query when next is empty", () => {
    expect(githubLoginUrl()).toMatch(/\/api\/auth\/github\/login$/);
  });

  it("maps backend error codes to friendly messages", () => {
    expect(githubLoginErrorMessage(null)).toBe("");
    expect(githubLoginErrorMessage("access_denied")).toBe("GitHub sign-in was cancelled.");
    expect(githubLoginErrorMessage("link_required")).toMatch(/Sign in with your password/);
    expect(githubLoginErrorMessage("something_new")).toBe("GitHub sign-in failed. Please try again.");
  });
});
