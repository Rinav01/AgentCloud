import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api/client";
import { toFriendlyError } from "@/lib/errors/friendlyError";

describe("toFriendlyError", () => {
  it("maps network fetch failures to a connection retry message", () => {
    const res = toFriendlyError(new ApiError("Failed to fetch", 0));
    expect(res.title).toContain("Can't reach");
    expect(res.actionLabel).toBe("Retry");
  });

  it("maps 401 unauthorized errors to session expiration", () => {
    const res = toFriendlyError(new ApiError("Session has been revoked", 401));
    expect(res.title).toContain("session expired");
    expect(res.actionLabel).toBe("Sign in");
  });

  it("maps 403 read-only support view errors clearly", () => {
    const res = toFriendlyError(
      new ApiError("Mutations are blocked during read-only support view", 403)
    );
    expect(res.title).toContain("Read-only support view");
  });

  it("maps 502 container errors to safe retry advice", () => {
    const res = toFriendlyError(new ApiError("Could not remove the app container", 502));
    expect(res.title).toContain("Runtime temporarily unavailable");
    expect(res.actionLabel).toBe("Retry");
  });

  it("maps github_already_linked errors to Transfer GitHub action", () => {
    const res = toFriendlyError(new Error("github_already_linked"));
    expect(res.title).toContain("GitHub account linked elsewhere");
    expect(res.actionLabel).toBe("Transfer GitHub");
  });
});
