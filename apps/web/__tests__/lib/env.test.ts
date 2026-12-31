import { describe, it, expect } from "vitest";
import { validateFrontendEnv } from "../../lib/env";

describe("Frontend Zod env validation (lib/env.ts)", () => {
  it("accepts valid same-origin and explicit backend URLs", () => {
    const emptyBackend = validateFrontendEnv({
      NEXT_PUBLIC_BACKEND_URL: "",
      NEXT_PUBLIC_APPS_DOMAIN: "localhost",
    });
    expect(emptyBackend.NEXT_PUBLIC_APPS_DOMAIN).toBe("localhost");

    const explicitBackend = validateFrontendEnv({
      NEXT_PUBLIC_BACKEND_URL: "http://localhost:8000",
      NEXT_PUBLIC_APPS_DOMAIN: "example.com",
    });
    expect(explicitBackend.NEXT_PUBLIC_BACKEND_URL).toBe("http://localhost:8000");
  });

  it("throws a clear actionable error when NEXT_PUBLIC_BACKEND_URL lacks protocol", () => {
    expect(() =>
      validateFrontendEnv({
        NEXT_PUBLIC_BACKEND_URL: "localhost:8000",
        NEXT_PUBLIC_APPS_DOMAIN: "localhost",
      })
    ).toThrowError(/NEXT_PUBLIC_BACKEND_URL must start with http:\/\//);
  });
});

